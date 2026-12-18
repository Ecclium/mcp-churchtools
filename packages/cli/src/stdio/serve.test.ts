import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { type EccliumConfig, loadConfig } from '@ecclium/mcp-churchtools-core';
import {
  firstKeptSnapshotDay,
  snapshotRetentionDays,
} from '@ecclium/mcp-churchtools-core/composition';
import {
  assertNoCanary,
  createChurchToolsDouble,
  doubleOrigin,
  makeCanaries,
  type MockedHttpTransport,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import type { ExitCode } from '../exit-codes.js';
import type { WriteSyncFn } from '../send.js';
import { createStdioCatalog } from './catalog.js';
import {
  closeDeadlineMs,
  serve,
  type ServeOptions,
  type ServeReplacements,
  type StdioHost,
  untilNextDay,
} from './serve.js';

// The second stage of the start over stdio in process: the real stderr
// writer, logger, audit, pipeline and server, with a fake writeSync in
// place of fd 2, streams in memory in place of stdin and stdout, the test
// double of ChurchTools in place of an instance and a fake process for
// signals, exceptions and the exit. The real process is the subject of a
// test with a child process, because package tests start none. Canaries
// stand in the token, in both names and in the e-mail address.

type Json = Readonly<Record<string, unknown>>;

/** Reads a value along a path of keys, undefined where the path ends. */
const at = (value: unknown, ...path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (current, key) =>
      typeof current === 'object' && current !== null
        ? (current as Readonly<Record<string | number, unknown>>)[key]
        : undefined,
    value,
  );

const canary = makeCanaries();
const [firstName = '', lastName = ''] = canary.name.cores;
const allCanaries = [canary.token, canary.email, canary.name];
const maskedEmail = `${canary.email.value.charAt(0)}***@example.org`;

// A key file for the level strict, with a key made from a seed instead of
// written out, so that no secret scanner reads it as a leaked one.
const keyFolder = mkdtempSync(join(tmpdir(), 'ecclium-serve-'));
const keyFile = join(keyFolder, 'pseudonym-key');
writeFileSync(
  keyFile,
  `${createHash('sha256').update('serve').digest('hex')}\n`,
  { mode: 0o600 },
);
chmodSync(keyFile, 0o600);
afterAll(() => {
  rmSync(keyFolder, { recursive: true, force: true });
});

/** The configuration of the test, at the level of the log given. */
const configAt = (
  level: EccliumConfig['logLevel'],
  strict = false,
): EccliumConfig => {
  const loaded = loadConfig({
    environment: {
      ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
      ECCLIUM_CHURCHTOOLS_TOKEN: canary.token.value,
      ECCLIUM_LOG_LEVEL: level,
      ...(strict
        ? { ECCLIUM_REDACTION: 'strict', ECCLIUM_PSEUDONYM_KEY_FILE: keyFile }
        : {}),
    },
    transport: 'stdio',
  });
  if (!loaded.ok) throw new Error('the configuration of the test is invalid');
  return loaded.config;
};
const config = configAt('info');

const json = { headers: { 'content-type': 'application/json' } };

const open: MockedHttpTransport[] = [];
afterEach(async () => {
  // Before the real timers, so that the stub of setTimeout does not put
  // the fake one back.
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // The end of the connection closes the transport already; a second
  // close may fail, which says nothing here.
  await Promise.all(
    open.splice(0).map((double) => double.close().catch(() => undefined)),
  );
});

/** A process that records what the start does with it. */
const fakeHost = () => {
  const signals = new Map<string, () => void>();
  const crashes = new Map<string, (value: unknown) => void>();
  const exitCodes: ExitCode[] = [];
  const exits: ExitCode[] = [];
  const host: StdioHost = Object.freeze({
    onSignal: (signal: 'SIGINT' | 'SIGTERM', listener: () => void) => {
      signals.set(signal, listener);
    },
    onUncaughtException: (listener: (error: unknown) => void) => {
      crashes.set('uncaught', listener);
    },
    onUnhandledRejection: (listener: (reason: unknown) => void) => {
      crashes.set('rejection', listener);
    },
    setExitCode: (code: ExitCode) => {
      exitCodes.push(code);
    },
    exit: (code: ExitCode) => {
      exits.push(code);
    },
  });
  return { host, signals, crashes, exitCodes, exits };
};

const decoder = new TextDecoder();

const setup = (
  options: {
    readonly afterTornLine?: boolean;
    readonly answer?: boolean;
    readonly failTransport?: boolean;
    readonly failSignal?: boolean;
    readonly logLevel?: EccliumConfig['logLevel'];
    readonly auditFile?: ServeOptions['auditFile'];
    readonly config?: EccliumConfig;
  } = {},
) => {
  const configured =
    options.config ??
    (options.logLevel === undefined ? config : configAt(options.logLevel));
  const bytes: number[] = [];
  const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
    expect(fd).toBe(2);
    for (const byte of buffer.subarray(offset, offset + length)) {
      bytes.push(byte);
    }
    return length;
  };
  const agents: string[] = [];
  const createTransport: NonNullable<ServeReplacements['createTransport']> = (
    settings,
  ) => {
    agents.push(settings.userAgent);
    if (options.failTransport === true) throw new Error(canary.token.value);
    // The logger of the start, so that the lines of the transport reach
    // the fake fd 2 as well.
    const double = createChurchToolsDouble({
      token: settings.token,
      origin: settings.origin,
      logger: settings.logger,
    });
    open.push(double);
    if (options.answer === true) {
      double
        .intercept({
          path: '/api/whoami?only_allow_authenticated=true',
          method: 'GET',
        })
        .reply(
          200,
          JSON.stringify({
            data: {
              id: 7,
              guid: '00000000-0000-0000-0000-000000000007',
              firstName,
              lastName,
              email: canary.email.value,
            },
          }),
          json,
        );
      double
        .intercept({ path: '/api/permissions/global', method: 'GET' })
        .reply(
          200,
          JSON.stringify({ data: { churchwiki: { view: true } } }),
          json,
        );
    }
    return double.transport;
  };
  const input = new PassThrough();
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk: Buffer) => {
    written += chunk.toString('utf8');
  });
  const fake = fakeHost();
  const host: StdioHost =
    options.failSignal === true
      ? Object.freeze({
          ...fake.host,
          onSignal: () => {
            throw new Error(canary.token.value);
          },
        })
      : fake.host;
  const code = serve({
    config: configured,
    catalog: createStdioCatalog(configured),
    afterTornLine: options.afterTornLine ?? false,
    writeSync,
    createTransport,
    input,
    output,
    host,
    ...(options.auditFile === undefined
      ? {}
      : { auditFile: options.auditFile }),
  });
  const stderr = (): string => decoder.decode(new Uint8Array(bytes));
  /** Every line on the fake fd 2 so far, parsed. */
  const lines = (): readonly Json[] =>
    stderr()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Json);
  const events = (): readonly unknown[] => lines().map((line) => line['event']);
  const received = (): readonly Json[] =>
    written
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line) as Json);
  return {
    ...fake,
    code,
    agents,
    input,
    received,
    stderr,
    lines,
    events,
    send: (message: Json): void => {
      input.write(`${JSON.stringify(message)}\n`);
    },
    reply: async (id: number): Promise<Json> => {
      let found: Json | undefined;
      await vi.waitFor(() => {
        found = received().find((message) => message['id'] === id);
        expect(found).toBeDefined();
      });
      return found ?? {};
    },
    /** Waits until the end of the connection has written its event. */
    ended: async (): Promise<Json> => {
      let found: Json | undefined;
      await vi.waitFor(() => {
        found = lines().find((line) => line['event'] === 'stdio_closed');
        expect(found).toBeDefined();
      });
      return found ?? {};
    },
  };
};

const initialize: Json = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  },
};

// Code without comments, so that a word in a comment counts for nothing.
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const anchorOfFake = {
  file: 'audit-2026-10-23-055230-4242-1.jsonl',
  seq: 1,
  hash: 'a'.repeat(64),
};

// The anchor the fake reports when it closes, as the writer does.
const closingAnchorOfFake = { ...anchorOfFake, final: true };

/**
 * An audit file in memory that records its lines and, when it closes, the
 * events on stderr up to then, as `seen` gives them, and reports a fixed
 * anchor when it has a line.
 */
const fakeAuditFile = (failed = 0) => {
  const lines: string[] = [];
  const events: unknown[][] = [];
  const state = {
    seen: (): unknown[] => [],
    sweep: { deleted: 0, kept: 0, complete: true },
  };
  const sweeps: unknown[][] = [];
  const ticks: number[] = [];
  const listeners: Parameters<
    NonNullable<ServeOptions['auditFile']>['attach']
  >[0][] = [];
  const file: NonNullable<ServeOptions['auditFile']> = {
    write: (line) => {
      lines.push(line);
      return true;
    },
    ready: () => true,
    anchor: () => undefined,
    sync: () => true,
    close: () => {
      events.push(state.seen().filter((event) => event !== undefined));
      if (lines.length > 0) {
        for (const listener of listeners) {
          listener.anchor(closingAnchorOfFake);
        }
      }
    },
    attach: (listener) => {
      listeners.push(listener);
      return true;
    },
    sweep: () => {
      sweeps.push(state.seen().filter((event) => event !== undefined));
      for (const listener of listeners) listener.swept(state.sweep);
    },
    tick: () => {
      ticks.push(1);
    },
    counts: () => ({
      written: lines.length,
      failed,
      partial: 0,
      rejected: 0,
      reopened: 0,
      closed: events.length > 0,
    }),
  };
  return { file, lines, events, state, sweeps, ticks };
};

describe('the second stage with an audit file', () => {
  it('writes each audit line into the file and closes it before the last line', async () => {
    const audit = fakeAuditFile(3);
    const session = setup({ answer: true, auditFile: audit.file });
    audit.state.seen = () => [...session.events()];
    session.send(initialize);
    await session.reply(1);
    session.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    session.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'ct_whoami', arguments: {} },
    });
    await session.reply(2);
    session.input.end();
    await session.ended();
    // The copy on stderr is the line in the file without the ID of the
    // person the result names, which stays in the file (ADR 0028).
    const copies = session
      .stderr()
      .split('\n')
      .filter((line) => line.startsWith('{"v":1,'));
    expect(audit.lines).toHaveLength(1);
    expect(audit.lines[0]).toContain('"objectRefs":["person:');
    expect(copies).toEqual(
      audit.lines.map((line) =>
        line.replace(/"objectRefs":\[[^\]]*\]/u, '"objectRefs":[]'),
      ),
    );
    expect(session.stderr()).not.toContain('person:');
    const events = session.events().filter((event) => event !== undefined);
    expect(events.slice(-3)).toEqual([
      'audit_file_closed',
      'audit_chain_anchor',
      'stdio_closed',
    ]);
    expect(
      session.lines().find((line) => line['event'] === 'audit_file_closed'),
    ).toMatchObject({ level: 'info', count: 3 });
    // The anchor of the chain stands on stderr with all three fields.
    expect(
      session.lines().find((line) => line['event'] === 'audit_chain_anchor'),
    ).toMatchObject({ level: 'info', ...anchorOfFake });
    // Closed once, after audit_file_closed and before stdio_closed.
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]?.at(-1)).toBe('audit_file_closed');
  });

  it('closes the file after a signal, before the last line', async () => {
    const audit = fakeAuditFile();
    const session = setup({ auditFile: audit.file });
    audit.state.seen = () => [...session.events()];
    session.signals.get('SIGTERM')?.();
    await session.ended();
    expect(session.events()).toEqual([
      'process_sigterm',
      'audit_file_closed',
      'stdio_closed',
    ]);
    expect(audit.events).toEqual([['process_sigterm', 'audit_file_closed']]);
  });

  it('closes the file when the start fails after the writer', () => {
    const audit = fakeAuditFile();
    const session = setup({ failTransport: true, auditFile: audit.file });
    expect(session.code).toBe(70);
    expect(audit.events).toHaveLength(1);
  });

  it('sweeps the folder at the start and logs what it deleted and kept', () => {
    const audit = fakeAuditFile();
    audit.state.sweep = { deleted: 3, kept: 1, complete: true };
    const session = setup({ auditFile: audit.file });
    expect(audit.sweeps).toHaveLength(1);
    expect(
      session
        .lines()
        .filter((line) => String(line['event']).startsWith('audit_files')),
    ).toEqual([
      expect.objectContaining({
        level: 'info',
        event: 'audit_files_deleted',
        count: 3,
      }),
      expect.objectContaining({
        level: 'warn',
        event: 'audit_files_not_deleted',
        count: 1,
      }),
    ]);
  });

  it('warns without a count for a sweep that could not see the folder, and says nothing after an empty one', () => {
    const blind = fakeAuditFile();
    blind.state.sweep = { deleted: 0, kept: 0, complete: false };
    const warned = setup({ auditFile: blind.file });
    expect(
      warned
        .lines()
        .filter((line) => String(line['event']).startsWith('audit_files')),
    ).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'audit_files_not_deleted',
      },
    ]);
    const quiet = setup({ auditFile: fakeAuditFile().file });
    expect(
      quiet.events().filter((event) => String(event).startsWith('audit_files')),
    ).toEqual([]);
  });

  it('starts the file of each new UTC day by a timer that holds nothing', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const timers = vi.fn(globalThis.setTimeout);
    vi.stubGlobal('setTimeout', timers);
    const audit = fakeAuditFile();
    setup({ auditFile: audit.file });
    // One second after midnight.
    expect(timers.mock.calls.at(-1)?.[1]).toBe(61_000);
    const timer = timers.mock.results.at(-1);
    if (timer?.type !== 'return') throw new Error('no timer armed');
    expect(timer.value.hasRef()).toBe(false);
    vi.advanceTimersByTime(60_999);
    expect(audit.ticks).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(audit.ticks).toEqual([1]);
    // Then at least once an hour, so that a sleep delays it by an hour at
    // most.
    expect(timers.mock.calls.at(-1)?.[1]).toBe(3_600_000);
    vi.advanceTimersByTime(3_600_000);
    expect(audit.ticks).toEqual([1, 1]);
  });

  it('arms the timer again when tick throws', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const audit = fakeAuditFile();
    const failing = {
      ...audit.file,
      tick: () => {
        audit.ticks.push(1);
        throw new Error('tick');
      },
    };
    setup({ auditFile: failing });
    expect(() => vi.advanceTimersByTime(61_000)).toThrow('tick');
    expect(audit.ticks).toEqual([1]);
    // The next look comes all the same.
    expect(() => vi.advanceTimersByTime(3_600_000)).toThrow('tick');
    expect(audit.ticks).toEqual([1, 1]);
  });

  it('stops the timer of the day when the connection ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const audit = fakeAuditFile();
    const session = setup({ auditFile: audit.file });
    session.input.end();
    for (
      let turn = 0;
      turn < 1000 && session.exitCodes.length === 0;
      turn += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(audit.events).toHaveLength(1);
    vi.advanceTimersByTime(2 * 86_400_000);
    expect(audit.ticks).toEqual([]);
  });

  it('writes no audit_file_closed without a file', async () => {
    const session = setup();
    session.signals.get('SIGTERM')?.();
    await session.ended();
    expect(session.events()).toEqual(['process_sigterm', 'stdio_closed']);
  });
});

// The day keys of the snapshots past their retention (ADR 0031): the start
// and the timer of the day destroy them in the folder of keys that the
// first stage prepared, here a real folder with day keys of a few days.
describe('the second stage with a folder of keys', () => {
  /** A folder of keys with a folder snapshot that holds keys of these days. */
  const keysWith = (days: readonly string[]): string => {
    const folder = mkdtempSync(join(keyFolder, 'keys-'));
    chmodSync(folder, 0o700);
    const snapshot = join(folder, 'snapshot');
    mkdirSync(snapshot, { mode: 0o700 });
    chmodSync(snapshot, 0o700);
    for (const day of days) {
      const file = join(snapshot, `default.${day}.key`);
      writeFileSync(file, createHash('sha256').update(day).digest('hex'), {
        mode: 0o600,
      });
      chmodSync(file, 0o600);
    }
    return folder;
  };
  const left = (folder: string): string[] =>
    readdirSync(join(folder, 'snapshot'));
  const dayKeyLines = (session: ReturnType<typeof setup>) =>
    session
      .lines()
      .filter((line) => String(line['event']).startsWith('day_keys_'));
  // The destruction answers through a promise; setImmediate is not faked.
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('destroys the keys before the 30 days at the start and once on each new UTC day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const folder = keysWith(['2026-09-22', '2026-09-23', '2026-10-23']);
    const session = setup({ config: { ...config, keysDir: folder } });
    expect(session.code).toBeUndefined();
    await settle();
    // The key of 23 September stays through 23 October, its 30th day.
    expect(left(folder)).toEqual([
      'default.2026-09-23.key',
      'default.2026-10-23.key',
    ]);
    expect(dayKeyLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'day_keys_destroyed',
        count: 1,
      },
    ]);
    vi.advanceTimersByTime(61_000);
    await settle();
    expect(left(folder)).toEqual(['default.2026-10-23.key']);
    expect(dayKeyLines(session)).toHaveLength(2);
    // The next look on the same day destroys nothing more and says nothing.
    vi.advanceTimersByTime(3_600_000);
    await settle();
    expect(dayKeyLines(session)).toHaveLength(2);
    assertNoCanary(session.stderr(), allCanaries, 'stderr');
    expect(session.stderr()).not.toContain(folder);
  });

  it('says nothing when no key is past its retention', async () => {
    const session = setup({
      config: { ...config, keysDir: keysWith([]) },
    });
    await settle();
    expect(dayKeyLines(session)).toEqual([]);
    session.input.end();
    await session.ended();
  });

  it('warns without a path when the keys cannot be destroyed, and tries again within the hour', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folder = keysWith(['2026-09-01']);
    // A folder that others may read is no folder of day keys.
    chmodSync(join(folder, 'snapshot'), 0o755);
    const session = setup({ config: { ...config, keysDir: folder } });
    await settle();
    expect(dayKeyLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'day_keys_not_destroyed',
      },
    ]);
    expect(session.stderr()).not.toContain(folder);
    chmodSync(join(folder, 'snapshot'), 0o700);
    vi.advanceTimersByTime(3_600_000);
    await settle();
    expect(left(folder)).toEqual([]);
    expect(dayKeyLines(session).at(-1)).toMatchObject({
      level: 'info',
      event: 'day_keys_destroyed',
      count: 1,
    });
  });

  it('warns and destroys nothing when the clock gives no day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // 30 days before this time lie in the year 10000, which has no day of
    // the short form of ISO 8601.
    vi.setSystemTime(Date.UTC(10_000, 2, 1));
    const folder = keysWith(['2026-09-01']);
    const session = setup({ config: { ...config, keysDir: folder } });
    await settle();
    expect(dayKeyLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'day_keys_not_destroyed',
      },
    ]);
    expect(left(folder)).toEqual(['default.2026-09-01.key']);
  });

  it('arms one timer for the audit file and the keys, which ticks the file and destroys the keys', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const timers = vi.fn(globalThis.setTimeout);
    vi.stubGlobal('setTimeout', timers);
    const folder = keysWith(['2026-09-23']);
    const audit = fakeAuditFile();
    const failing = {
      ...audit.file,
      tick: () => {
        audit.ticks.push(1);
        throw new Error('tick');
      },
    };
    setup({ config: { ...config, keysDir: folder }, auditFile: failing });
    expect(
      timers.mock.calls.filter(([, delay]) => delay === 61_000),
    ).toHaveLength(1);
    await settle();
    expect(left(folder)).toEqual(['default.2026-09-23.key']);
    // A tick that throws keeps neither the keys nor the next look.
    expect(() => vi.advanceTimersByTime(61_000)).toThrow('tick');
    await settle();
    expect(audit.ticks).toEqual([1]);
    expect(left(folder)).toEqual([]);
    expect(timers.mock.calls.at(-1)?.[1]).toBe(3_600_000);
  });

  it('stops the timer of the day keys when the connection ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const folder = keysWith(['2026-09-23']);
    const session = setup({ config: { ...config, keysDir: folder } });
    session.input.end();
    for (
      let turn = 0;
      turn < 1000 && session.exitCodes.length === 0;
      turn += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    vi.advanceTimersByTime(2 * 86_400_000);
    await settle();
    expect(left(folder)).toEqual(['default.2026-09-23.key']);
  });
});

// The snapshots of writes (ADR 0031): with them, the start and the timer
// of the day remove the records past their retention from the folder of
// state through their keeper, which destroys the day keys of the same days,
// and the lines count records. Real folders with a record and a day key
// for each of a few days.
describe('the second stage with snapshots', () => {
  const eventOf = (index: number): string =>
    `11111111-2222-4333-8444-${String(index).padStart(12, '0')}`;
  const privateFolder = (path: string): string => {
    mkdirSync(path, { mode: 0o700 });
    chmodSync(path, 0o700);
    return path;
  };
  const privateFile = (path: string, text: string): void => {
    writeFileSync(path, text, { mode: 0o600 });
    chmodSync(path, 0o600);
  };
  /** A folder of state and one of keys with a record and a key per day. */
  const foldersWith = (days: readonly string[]) => {
    const stateDir = mkdtempSync(join(keyFolder, 'state-'));
    chmodSync(stateDir, 0o700);
    const keysDir = mkdtempSync(join(keyFolder, 'keys-'));
    chmodSync(keysDir, 0o700);
    const records = privateFolder(join(stateDir, 'snapshots'));
    const keys = privateFolder(join(keysDir, 'snapshot'));
    days.forEach((day, index) => {
      privateFile(
        join(
          privateFolder(join(records, day)),
          `default.${eventOf(index)}.before.snapshot`,
        ),
        'sealed',
      );
      privateFile(
        join(keys, `default.${day}.key`),
        createHash('sha256').update(day).digest('hex'),
      );
    });
    return { stateDir, keysDir, records, keys };
  };
  type Folders = ReturnType<typeof foldersWith>;
  /** The configuration of a server that writes with snapshots. */
  const writing = (folders: Folders): EccliumConfig => ({
    ...config,
    readOnly: false,
    snapshots: true,
    stateDir: folders.stateDir,
    keysDir: folders.keysDir,
  });
  const retentionLines = (session: ReturnType<typeof setup>) =>
    session
      .lines()
      .filter((line) => /^(?:snapshots|day_keys)_/.test(String(line['event'])));
  // Records first, then keys, each through a promise; setImmediate is not
  // faked.
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('removes the records with their day keys before the 30 days at the start and once on each new UTC day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const folders = foldersWith(['2026-09-22', '2026-09-23', '2026-10-23']);
    const session = setup({ config: writing(folders) });
    expect(session.code).toBeUndefined();
    await settle();
    // The snapshot of 23 September stays through 23 October, its 30th day.
    expect(readdirSync(folders.records)).toEqual(['2026-09-23', '2026-10-23']);
    expect(readdirSync(folders.keys)).toEqual([
      'default.2026-09-23.key',
      'default.2026-10-23.key',
    ]);
    // One line counts the records, one the day keys.
    expect(retentionLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'snapshots_deleted',
        count: 1,
      },
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'day_keys_destroyed',
        count: 1,
      },
    ]);
    vi.advanceTimersByTime(61_000);
    await settle();
    expect(readdirSync(folders.records)).toEqual(['2026-10-23']);
    expect(readdirSync(folders.keys)).toEqual(['default.2026-10-23.key']);
    expect(retentionLines(session)).toHaveLength(4);
    // The next look on the same day removes nothing more and says nothing.
    vi.advanceTimersByTime(3_600_000);
    await settle();
    expect(retentionLines(session)).toHaveLength(4);
    assertNoCanary(session.stderr(), allCanaries, 'stderr');
    expect(session.stderr()).not.toContain(folders.stateDir);
    expect(session.stderr()).not.toContain(folders.keysDir);
  });

  it('warns without a path when the records cannot be removed, destroys the day keys all the same and tries again within the hour', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folders = foldersWith(['2026-09-01']);
    // A folder that others may read is no folder of snapshots.
    chmodSync(folders.records, 0o755);
    const session = setup({ config: writing(folders) });
    await settle();
    expect(retentionLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'day_keys_destroyed',
        count: 1,
      },
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'snapshots_not_deleted',
      },
    ]);
    // Without its day key the record that stayed opens no more.
    expect(readdirSync(folders.keys)).toEqual([]);
    expect(readdirSync(folders.records)).toEqual(['2026-09-01']);
    expect(session.stderr()).not.toContain(folders.stateDir);
    chmodSync(folders.records, 0o700);
    vi.advanceTimersByTime(3_600_000);
    await settle();
    expect(readdirSync(folders.records)).toEqual([]);
    expect(retentionLines(session).at(-1)).toMatchObject({
      level: 'info',
      event: 'snapshots_deleted',
      count: 1,
    });
  });

  it('warns and removes nothing when the clock gives no day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // 30 days before this time lie in the year 10000, which has no day of
    // the short form of ISO 8601.
    vi.setSystemTime(Date.UTC(10_000, 2, 1));
    const folders = foldersWith(['2026-09-01']);
    const session = setup({ config: writing(folders) });
    await settle();
    expect(retentionLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'snapshots_not_deleted',
      },
    ]);
    expect(readdirSync(folders.records)).toEqual(['2026-09-01']);
    expect(readdirSync(folders.keys)).toEqual(['default.2026-09-01.key']);
  });

  // Without snapshots in the pipeline, as while the server only reads or
  // keeps none, those of an earlier run that wrote go all the same.
  it.each([
    ['while the server only reads', { readOnly: true }],
    ['while the snapshots are off', { snapshots: false }],
  ])('removes the records with their day keys %s', async (_, change) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folders = foldersWith(['2026-09-01']);
    const session = setup({
      config: { ...writing(folders), ...change },
    });
    await settle();
    expect(retentionLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'snapshots_deleted',
        count: 1,
      },
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'day_keys_destroyed',
        count: 1,
      },
    ]);
    expect(readdirSync(folders.keys)).toEqual([]);
    expect(readdirSync(folders.records)).toEqual([]);
  });

  // A day key whose record never came, as after a store that failed, or
  // a run that only reads and has no folder snapshots: the key goes, and
  // its line says so.
  it('says so when it destroys a day key without a record', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folders = foldersWith(['2026-09-01']);
    rmSync(folders.records, { recursive: true });
    const session = setup({
      config: { ...writing(folders), readOnly: true },
    });
    await settle();
    expect(retentionLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'day_keys_destroyed',
        count: 1,
      },
    ]);
    expect(readdirSync(folders.keys)).toEqual([]);
  });
});

// The queue of approvals (ADR 0031): the start and the timer of the day
// remove its entries past their retention of 14 days through its keeper,
// which destroys the day keys queue of the same days; without the folder
// of state the day keys alone go. Real folders with an entry and a day
// key for each of a few days.
describe('the second stage with the queue of approvals', () => {
  const idOf = (index: number): string =>
    `11111111-2222-4333-8444-${String(index).padStart(12, '0')}`;
  const privateFolder = (path: string): string => {
    mkdirSync(path, { mode: 0o700 });
    chmodSync(path, 0o700);
    return path;
  };
  const privateFile = (path: string, text: string): void => {
    writeFileSync(path, text, { mode: 0o600 });
    chmodSync(path, 0o600);
  };
  /** A folder of state and one of keys with an entry and a key per day. */
  const foldersWith = (days: readonly string[], entries = true) => {
    const stateDir = mkdtempSync(join(keyFolder, 'state-'));
    chmodSync(stateDir, 0o700);
    const keysDir = mkdtempSync(join(keyFolder, 'keys-'));
    chmodSync(keysDir, 0o700);
    const records = privateFolder(join(stateDir, 'queue'));
    const keys = privateFolder(join(keysDir, 'queue'));
    days.forEach((day, index) => {
      if (entries) {
        privateFile(
          join(
            privateFolder(join(records, day)),
            `default.${idOf(index)}.entry`,
          ),
          'sealed',
        );
      }
      privateFile(
        join(keys, `default.${day}.key`),
        createHash('sha256').update(day).digest('hex'),
      );
    });
    return { stateDir, keysDir, records, keys };
  };
  const queueLines = (session: ReturnType<typeof setup>) =>
    session
      .lines()
      .filter((line) => String(line['event']).startsWith('queue_'));
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('removes the entries with their day keys before the 14 days at the start and once on each new UTC day, also while it only reads', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 23, 59, 0));
    const folders = foldersWith(['2026-10-08', '2026-10-09', '2026-10-23']);
    const session = setup({
      config: {
        ...config,
        stateDir: folders.stateDir,
        keysDir: folders.keysDir,
      },
    });
    expect(session.code).toBeUndefined();
    await settle();
    // The entry of 9 October stays through 23 October, its 14th day.
    expect(readdirSync(folders.records)).toEqual(['2026-10-09', '2026-10-23']);
    expect(readdirSync(folders.keys)).toEqual([
      'default.2026-10-09.key',
      'default.2026-10-23.key',
    ]);
    expect(queueLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'queue_entries_deleted',
        count: 1,
      },
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'queue_day_keys_destroyed',
        count: 1,
      },
    ]);
    vi.advanceTimersByTime(61_000);
    await settle();
    expect(readdirSync(folders.records)).toEqual(['2026-10-23']);
    expect(readdirSync(folders.keys)).toEqual(['default.2026-10-23.key']);
    expect(queueLines(session)).toHaveLength(4);
    expect(session.stderr()).not.toContain(folders.stateDir);
    expect(session.stderr()).not.toContain(folders.keysDir);
  });

  it('destroys the day keys alone without the folder of state', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folders = foldersWith(['2026-10-01'], false);
    const session = setup({ config: { ...config, keysDir: folders.keysDir } });
    await settle();
    expect(readdirSync(folders.keys)).toEqual([]);
    expect(queueLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'queue_day_keys_destroyed',
        count: 1,
      },
    ]);
  });

  it('warns without a path when the entries cannot be removed, destroys the day keys all the same and tries again within the hour', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 23, 12, 0, 0));
    const folders = foldersWith(['2026-10-01']);
    chmodSync(folders.records, 0o755);
    const session = setup({
      config: {
        ...config,
        stateDir: folders.stateDir,
        keysDir: folders.keysDir,
      },
    });
    await settle();
    expect(queueLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'info',
        event: 'queue_day_keys_destroyed',
        count: 1,
      },
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'queue_not_purged',
      },
    ]);
    expect(session.stderr()).not.toContain(folders.stateDir);
    chmodSync(folders.records, 0o700);
    vi.advanceTimersByTime(3_600_000);
    await settle();
    expect(readdirSync(folders.records)).toEqual([]);
    expect(queueLines(session).at(-1)).toMatchObject({
      level: 'info',
      event: 'queue_entries_deleted',
      count: 1,
    });
  });

  it('warns and removes nothing when the clock gives no day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // 14 days before this time lie in the year 10000, which has no day of
    // the short form of ISO 8601.
    vi.setSystemTime(Date.UTC(10_000, 2, 1));
    const folders = foldersWith(['2026-10-01'], false);
    const session = setup({ config: { ...config, keysDir: folders.keysDir } });
    await settle();
    expect(queueLines(session)).toEqual([
      {
        ts: expect.any(String) as unknown,
        level: 'warn',
        event: 'queue_not_purged',
      },
    ]);
    expect(readdirSync(folders.keys)).toEqual(['default.2026-10-01.key']);
  });
});

describe('firstKeptSnapshotDay', () => {
  it('gives the day 30 days before the day of the time', () => {
    expect(snapshotRetentionDays).toBe(30);
    expect(firstKeptSnapshotDay(Date.UTC(2026, 10, 3, 12))).toBe('2026-10-04');
    expect(firstKeptSnapshotDay(Date.UTC(2026, 9, 23, 0, 0, 0))).toBe(
      '2026-09-23',
    );
    expect(firstKeptSnapshotDay(Date.UTC(2026, 9, 23, 23, 59, 59, 999))).toBe(
      '2026-09-23',
    );
    expect(firstKeptSnapshotDay(Date.UTC(2027, 2, 1))).toBe('2027-01-30');
  });

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Date.UTC(1970, 0, 15),
    Date.UTC(10_000, 1, 15),
    9e15,
  ])('gives no day for a time of %s', (now) => {
    expect(firstKeptSnapshotDay(now)).toBeUndefined();
  });
});

describe('untilNextDay', () => {
  it('waits until one second after the next UTC midnight', () => {
    expect(untilNextDay(Date.UTC(2026, 9, 23, 23, 59, 0))).toBe(61_000);
    expect(untilNextDay(Date.UTC(2026, 9, 23, 23, 0, 1))).toBe(3_600_000);
    expect(untilNextDay(-1)).toBe(1001);
  });

  it('waits at most an hour', () => {
    expect(untilNextDay(Date.UTC(2026, 9, 24))).toBe(3_600_000);
    expect(untilNextDay(Date.UTC(2026, 9, 24, 0, 0, 1))).toBe(3_600_000);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'waits an hour for a time of %s',
    (now) => {
      expect(untilNextDay(now)).toBe(3_600_000);
    },
  );
});

describe('the second stage of the start over stdio', () => {
  it('answers ct_whoami with the e-mail masked and writes no canary to stderr', async () => {
    const session = setup({ answer: true });
    expect(session.code).toBeUndefined();
    session.send(initialize);
    expect(at(await session.reply(1), 'result', 'serverInfo')).toEqual({
      name: 'ecclium-mcp-churchtools',
      version: '0.0.0',
    });
    session.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    session.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'ct_whoami', arguments: {} },
    });
    const result = at(await session.reply(2), 'result');
    expect(at(result, 'isError')).toBeUndefined();
    expect(at(result, 'structuredContent')).toEqual({
      id: 7,
      firstName,
      lastName,
      email: maskedEmail,
      rights: {
        status: 'known',
        modules: [{ module: 'churchwiki', rights: [{ right: 'view' }] }],
      },
    });
    expect(session.agents).toEqual(['Ecclium/0.0.0']);

    session.input.end();
    expect(at(await session.ended(), 'count')).toBe(0);
    // Every line on stderr is JSON, none holds a canary, the lines of the
    // transport name the tenant default, and the audit line the mode.
    const lines = session.lines();
    assertNoCanary(session.stderr(), allCanaries, 'stderr');
    expect(
      lines.filter((line) => line['event'] === 'http_response'),
    ).toHaveLength(2);
    for (const line of lines.filter(
      (entry) => entry['event'] === 'http_response',
    )) {
      expect(line['tenantId']).toBe('default');
    }
    expect(lines.filter((line) => line['type'] === 'tool_call')).toEqual([
      expect.objectContaining({
        tenantId: 'default',
        mode: 'interactive',
        tool: 'ct_whoami',
        outcome: 'ok',
      }),
    ]);
    expect(session.exitCodes).toEqual([0]);
    expect(session.exits).toEqual([]);
  });

  // In the level strict the account comes back with its pseudonym and
  // the first letter of its last name (ADR 0069).
  it('answers ct_whoami with a pseudonym in the level strict', async () => {
    const session = setup({ answer: true, config: configAt('info', true) });
    expect(session.code).toBeUndefined();
    session.send(initialize);
    await session.reply(1);
    session.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    session.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'ct_whoami', arguments: {} },
    });
    const result = at(await session.reply(2), 'result');
    expect(at(result, 'isError')).toBeUndefined();
    const content = at(result, 'structuredContent') as Json;
    expect(content['id']).toMatch(/^p1_[a-z2-7]{39}$/u);
    expect(content['lastName']).toBe(`${lastName.charAt(0)}.`);
    expect(content['firstName']).toBe(firstName);
    session.input.end();
    await session.ended();
    expect(session.stderr()).not.toContain(String(content['id']));
  });

  it('does not start in the level strict without a key', () => {
    const session = setup({
      config: { ...configAt('info', true), pseudonymKey: undefined },
    });
    expect(session.code).toBe(70);
    expect(session.events()).toContain('stdio_start_failed');
  });

  it('ends with 143 when SIGTERM came before the end of the connection', async () => {
    const session = setup();
    session.signals.get('SIGTERM')?.();
    await session.ended();
    expect(session.events()).toEqual(['process_sigterm', 'stdio_closed']);
    expect(session.exitCodes).toEqual([143]);
    expect(session.exits).toEqual([]);
  });

  // The level filters the lines of the server, the transport and the
  // pipeline, never the signal and the count of lost lines.
  it.each(['warn', 'error'] as const)(
    'writes the signal and the end also at the level %s',
    async (logLevel) => {
      const session = setup({ logLevel });
      session.signals.get('SIGTERM')?.();
      expect(at(await session.ended(), 'count')).toBe(0);
      expect(session.events()).toEqual(['process_sigterm', 'stdio_closed']);
      expect(session.exitCodes).toEqual([143]);
    },
  );

  it('ends with 130 after SIGINT and at once on a second signal', async () => {
    const session = setup();
    session.signals.get('SIGINT')?.();
    session.signals.get('SIGTERM')?.();
    expect(session.exits).toEqual([143]);
    await session.ended();
    expect(session.exitCodes).toEqual([130]);
    expect(session.events()).toEqual(['process_sigint', 'stdio_closed']);
  });

  // vi.waitFor would move the fake clock itself, so the test waits for
  // the exit code with turns of the event loop instead. The spy wraps the
  // fake setTimeout, so it comes after the fake timers.
  it('ends the process at the deadline when something still holds it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const timers = vi.fn(globalThis.setTimeout);
    vi.stubGlobal('setTimeout', timers);
    const session = setup();
    session.input.end();
    for (
      let turn = 0;
      turn < 1000 && session.exitCodes.length === 0;
      turn += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(session.exitCodes).toEqual([0]);
    // The deadline itself holds nothing: a clean end does not wait for it.
    // Found by its delay, since the end may arm other timers.
    const index = timers.mock.calls.findIndex(
      ([, delay]) => delay === closeDeadlineMs,
    );
    const deadline = timers.mock.results[index];
    if (deadline?.type !== 'return') throw new Error('no deadline armed');
    expect(deadline.value.hasRef()).toBe(false);
    vi.advanceTimersByTime(closeDeadlineMs - 1);
    expect(session.exits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(session.exits).toEqual([0]);
  });

  it.each([
    ['uncaught', 'process_uncaught_exception'],
    ['rejection', 'process_unhandled_rejection'],
  ])(
    'writes one fixed line for an %s exception and ends with 70',
    (kind, event) => {
      const session = setup();
      const thrown = new Error(canary.token.value, {
        cause: canary.email.value,
      });
      session.crashes.get(kind)?.(thrown);
      expect(session.exits).toEqual([70]);
      expect(session.lines()).toEqual([
        expect.objectContaining({ level: 'error', event, code: 'internal' }),
      ]);
      assertNoCanary(session.stderr(), allCanaries, 'stderr');
    },
  );

  // Once the stderr writer exists, no notice may follow: a failure of the
  // start becomes a line of the log.
  it('ends a start that fails after the writer with a fixed event and 70', () => {
    const session = setup({ failTransport: true });
    expect(session.code).toBe(70);
    expect(session.lines()).toEqual([
      expect.objectContaining({
        level: 'error',
        event: 'stdio_start_failed',
        code: 'internal',
      }),
    ]);
    assertNoCanary(session.stderr(), allCanaries, 'stderr');
    expect(session.signals.size).toBe(0);
  });

  // The server already reads stdin when a later step of the start fails;
  // it must not keep answering while the start reports 70.
  it('closes the server when the start fails after it began to read', async () => {
    const session = setup({ failSignal: true, answer: true });
    expect(session.code).toBe(70);
    expect(session.events()).toEqual(['stdio_start_failed']);
    assertNoCanary(session.stderr(), allCanaries, 'stderr');
    session.send(initialize);
    for (let turn = 0; turn < 50; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(session.received()).toEqual([]);
  });

  it('starts its first line on a line of its own after a torn notice', () => {
    const session = setup({ afterTornLine: true });
    session.crashes.get('uncaught')?.(new Error('x'));
    expect(session.stderr()).toMatch(/^\n\{/);
  });

  // The mode decides which tools may run. It is a literal of the start,
  // never a value from the configuration, an argument or a request.
  it('sets the mode only as the literal interactive', () => {
    const source = code(
      readFileSync(new URL('serve.ts', import.meta.url), 'utf8'),
    );
    expect(source.match(/\bmode\b/g)).toEqual(['mode']);
    expect(source).toContain("mode: 'interactive',");
  });
});
