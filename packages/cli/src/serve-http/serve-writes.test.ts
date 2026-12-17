import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createBearerToken,
  hashBearerToken,
  serializeBearerTokens,
} from '@ecclium/mcp-churchtools-core';
import type { HttpTransportOptions } from '@ecclium/mcp-churchtools-core/http';
import {
  createHttpApp,
  type HttpApp,
  type HttpListenOptions,
  mcpPath,
} from '@ecclium/mcp-churchtools-server/http';
import {
  createChurchToolsDouble,
  doubleOrigin,
  makeCanaries,
  type MockedHttpTransport,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { exitCodes } from '../exit-codes.js';
import { warningText } from '../messages/index.js';
import { createOutput } from '../output/index.js';
import { runQueue } from '../queue/queue.js';
import { runServeHttp, type ServeHttpHost } from './serve.js';
import { tokensText, writingText } from './texts.js';

// Writes over HTTP at the real server (ADR 0029, ADR 0073): the start of
// `ecclium serve-http` with every folder a server that writes needs, the
// double of ChurchTools with a wiki in memory, and a binding that builds
// the application without a port, so that the requests reach it in
// process. The one test over a real socket lives in
// tests/http-listen.test.mts. Every token comes into being at run time.

type Json = Readonly<Record<string, unknown>>;

const now = Date.UTC(2026, 10, 28, 12);
const clock = Object.freeze({ now: Object.freeze(() => now) });
const canary = makeCanaries();
const tool = 'ct_wiki_page_append_section';
const guid = '00000000-0000-4000-8000-0000000000d1';
const json = {
  headers: {
    'content-type': 'application/json',
    date: new Date(now).toUTCString(),
  },
};

const base = mkdtempSync(join(tmpdir(), 'ecclium-serve-writes-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

let made = 0;
const privateDir = (name: string): string => {
  made += 1;
  const path = join(base, `${name}-${String(made)}`);
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
};
const privateFile = (path: string, text: string): string => {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
};

const writer = createBearerToken();
const second = createBearerToken();
const reader = createBearerToken();

/** A page of the wiki of the double. */
interface FakePage {
  version: number;
  text: string;
}

/** The folders, files and wiki one installation keeps across starts. */
interface Installation {
  readonly environment: Readonly<Record<string, string>>;
  readonly stopDir: string;
  readonly page: FakePage;
}

// The folders and files of one installation, as an operator sets them up
// for a server over HTTP that writes to the wiki.
const install = (
  extra: Readonly<Record<string, string>> = {},
): Installation => {
  const folder = privateDir('case');
  const state = privateDir('state');
  const keys = privateDir('keys');
  const stopDir = privateDir('stop');
  const entry = (
    name: string,
    token: string,
    scopes: readonly ('read' | 'write')[],
  ) => ({
    name,
    sha256: hashBearerToken(token),
    scopes,
    createdAt: '2026-11-27',
    expiresAt: '2027-05-26',
  });
  const environment = {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: privateFile(
      join(folder, 'ct-token'),
      `${canary.token.value}\n`,
    ),
    ECCLIUM_STATE_DIR: state,
    ECCLIUM_HTTP_TOKENS_FILE: privateFile(
      join(folder, 'http-tokens.yaml'),
      serializeBearerTokens([
        entry('writer', writer, ['read', 'write']),
        entry('second', second, ['read', 'write']),
        entry('reader', reader, ['read']),
      ]),
    ),
    ECCLIUM_READ_ONLY: 'false',
    ECCLIUM_TOOLSETS: 'wiki',
    ECCLIUM_KEYS_DIR: keys,
    ECCLIUM_KILL_SWITCH_DIR: stopDir,
    // Keys made from seeds instead of written out, so that no secret
    // scanner reads them as leaked ones.
    ECCLIUM_MARKER_KEY_FILE: privateFile(
      join(folder, 'marker-key'),
      `${createHash('sha256').update('serve-writes').digest('hex')}\n`,
    ),
    // JSON is YAML, so the loader of the policy reads it as it is.
    ECCLIUM_POLICY_FILE: privateFile(
      join(folder, 'policy.json'),
      JSON.stringify({
        schema: 'policy.v1',
        interactive: { inquiriesTo: 'Sekretariat' },
      }),
    ),
    ...extra,
  };
  return { environment, stopDir, page: { version: 3, text: '# Dienstplan' } };
};

const pagePath = `/api/wiki/categories/7/pages/${guid}`;

// Answers the reads and writes of the one page of the wiki from its state,
// for as many calls as a test makes. A write changes the page when it
// arrives and answers `patchDelayMs` later.
const serveWiki = (
  double: MockedHttpTransport,
  page: FakePage,
  patchDelayMs = 0,
): void => {
  double
    .intercept({ path: '/api/permissions/global', method: 'GET' })
    .reply(
      200,
      JSON.stringify({
        data: {
          churchwiki: {
            view: true,
            'view category': [7],
            'edit category': [7],
          },
        },
      }),
      json,
    )
    .persist();
  double
    .intercept({ path: '/api/wiki/categories', method: 'GET' })
    .reply(200, JSON.stringify({ data: [{ id: 7, name: 'Berichte' }] }), json)
    .persist();
  double
    .intercept({ path: pagePath, method: 'GET' })
    .reply(() => ({
      statusCode: 200,
      data: JSON.stringify({
        data: {
          title: 'Dienstplan',
          isMarkdown: true,
          version: page.version,
          text: page.text,
          wikiCategory: { id: 7 },
        },
      }),
      responseOptions: json,
    }))
    .persist();
  const write = double
    .intercept({ path: pagePath, method: 'PATCH' })
    .reply((opts) => {
      const body =
        typeof opts.body === 'string'
          ? opts.body
          : Buffer.from(opts.body as Uint8Array).toString('utf8');
      page.text = (JSON.parse(body) as { text: string }).text;
      page.version += 1;
      return { statusCode: 200, data: '{}', responseOptions: json };
    });
  // A delay of 0 holds the answer for good in the mock of undici.
  if (patchDelayMs > 0) write.delay(patchDelayMs);
  write.persist();
};

const doubles: MockedHttpTransport[] = [];
afterEach(async () => {
  await Promise.all(
    doubles.splice(0).map((double) => double.close().catch(() => undefined)),
  );
});

// The writes every double of a test sent.
const patches = (): number =>
  doubles
    .flatMap((double) => double.calls())
    .filter(({ method }) => method === 'PATCH').length;

const transportFor =
  (page: FakePage, patchDelayMs = 0) =>
  (settings: HttpTransportOptions): MockedHttpTransport['transport'] => {
    const double = createChurchToolsDouble({
      token: settings.token,
      origin: settings.origin,
      logger: settings.logger,
    });
    serveWiki(double, page, patchDelayMs);
    doubles.push(double);
    return double.transport;
  };

// One start of the server over the folders of an installation, with a
// process that only records and a binding without a port.
const start = (installation: Installation, patchDelayMs = 0) => {
  const text: string[] = [];
  const writeSync = (
    _fd: number,
    buffer: Uint8Array,
    offset?: number,
    length?: number,
  ): number => {
    const from = offset ?? 0;
    const to = from + (length ?? buffer.length - from);
    text.push(Buffer.from(buffer).subarray(from, to).toString('utf8'));
    return to - from;
  };
  const signals = new Map<string, () => void>();
  const host: ServeHttpHost = Object.freeze({
    onSignal: (signal: 'SIGINT' | 'SIGTERM', listener: () => void) => {
      signals.set(signal, listener);
      return () => {
        signals.delete(signal);
      };
    },
    onFault: () => () => undefined,
    exit: vi.fn(),
  });
  let bind: (app: HttpApp) => void = () => undefined;
  const bound = new Promise<HttpApp>((resolve) => {
    bind = resolve;
  });
  const listened: HttpListenOptions[] = [];
  const run = runServeHttp({
    environment: installation.environment,
    execArgv: [],
    output: createOutput({ writeSync }),
    writeSync,
    clock,
    host,
    createTransport: transportFor(installation.page, patchDelayMs),
    listen: (settings) => {
      listened.push(settings);
      const app = createHttpApp(settings);
      bind(app);
      return Promise.resolve(
        Object.freeze({
          address: '127.0.0.1',
          port: settings.port,
          close: () => app.close(),
        }),
      );
    },
  });
  const lines = (): readonly string[] =>
    text
      .join('')
      .split('\n')
      .filter((line) => line !== '');
  const audit = (): readonly Json[] =>
    lines()
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Json)
      .filter((line) => line['type'] === 'tool_call');
  return {
    run,
    bound,
    listened,
    audit,
    notices: () => lines().filter((line) => !line.startsWith('{')),
    stop: async (): Promise<number> => {
      signals.get('SIGTERM')?.();
      return run;
    },
  };
};

const post = (
  app: HttpApp,
  token: string,
  body: Json,
  headers: Readonly<Record<string, string>>,
): Promise<Response> =>
  app.fetch(
    new Request(`http://127.0.0.1:8765${mcpPath}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:8765',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    { localPort: 8765 },
  );

const resultOf = async (response: Response): Promise<Json> => {
  expect(response.status).toBe(200);
  const body = (await response.json()) as Json;
  return (body['result'] ?? body) as Json;
};

// A request of the 2025 era, as claude.ai sends it, without a session and
// so without the capabilities of the client.
const legacy = async (
  app: HttpApp,
  token: string,
  method: string,
  params: Json = {},
  headers: Readonly<Record<string, string>> = {},
): Promise<Json> =>
  resultOf(
    await post(
      app,
      token,
      { jsonrpc: '2.0', id: 7, method, params },
      { 'mcp-protocol-version': '2025-11-25', ...headers },
    ),
  );

// A call of the 2026 era with elicitation in form mode in its envelope,
// as Claude Code sends it, and with what it answers to a question.
const modern = async (
  app: HttpApp,
  token: string,
  args: Json,
  extra: Json = {},
): Promise<Json> =>
  resultOf(
    await post(
      app,
      token,
      {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'test-client',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
          },
          ...extra,
        },
      },
      {
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
    ),
  );

const section = (text: string): Json => ({
  categoryId: 7,
  guid,
  section: text,
  baseVersion: 3,
});

const yes = {
  inputResponses: {
    bestaetigung: { action: 'accept', content: { bestaetigen: true } },
  },
};
const no = {
  inputResponses: {
    bestaetigung: { action: 'accept', content: { bestaetigen: false } },
  },
};

const names = (listed: Json): readonly unknown[] =>
  (listed['tools'] as readonly Json[]).map((entry) => entry['name']);

describe('ecclium serve-http with writes', () => {
  it('offers the write tools to a token with write, never ct_write_confirm by default, and says how it confirms', async () => {
    const installation = install();
    const session = start(installation);
    const app = await session.bound;
    expect(session.listened[0]).toMatchObject({ readOnly: false });
    expect(session.listened[0]?.requestStateKey).toHaveLength(32);
    expect(session.notices()).toEqual(
      expect.arrayContaining([
        warningText('writes_enabled'),
        tokensText(3, 2, false),
        writingText('elicitation-or-queue'),
      ]),
    );
    const written = names(await legacy(app, writer, 'tools/list'));
    expect(written).toContain(tool);
    expect(written).not.toContain('ct_write_confirm');
    expect(names(await legacy(app, reader, 'tools/list'))).not.toContain(tool);
    // A token with read only gets 403 for a write tool, and nothing is
    // planned or written (ADR 0074).
    const refused = await post(
      app,
      reader,
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: tool, arguments: section('Nur lesend') },
      },
      { 'mcp-protocol-version': '2025-11-25' },
    );
    expect(refused.status).toBe(403);
    expect(session.audit().at(-1)).toMatchObject({
      actor: { kind: 'user', id: 'bearer:reader' },
      errorCode: 'permission',
    });
    expect(installation.page.version).toBe(3);
    await expect(session.stop()).resolves.toBe(exitCodes.terminated);
  });

  // The day keys past their retention go at the start, also while the
  // server only reads, so that keys of an earlier start that wrote still
  // go in time (ADR 0031).
  it('destroys the day keys past their retention at the start, also while the server only reads', async () => {
    const installation = install({ ECCLIUM_READ_ONLY: 'true' });
    const folder = join(
      installation.environment['ECCLIUM_KEYS_DIR'] ?? '',
      'snapshot',
    );
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    const old = privateFile(
      join(folder, 'default.2026-10-01.key'),
      Buffer.alloc(32).toString('latin1'),
    );
    const recent = privateFile(
      join(folder, 'default.2026-11-27.key'),
      Buffer.alloc(32).toString('latin1'),
    );
    const session = start(installation);
    await session.bound;
    await vi.waitFor(() => {
      expect(existsSync(old)).toBe(false);
    });
    expect(existsSync(recent)).toBe(true);
    await session.stop();
  });

  // A write whose snapshot cannot be kept is never sent (ADR 0031), so a
  // folder of snapshots that cannot be used stops the start before the
  // port, as over stdio.
  it('does not start when the folder of the snapshots cannot be used: 78, and binds nothing', async () => {
    const installation = install();
    writeFileSync(
      join(installation.environment['ECCLIUM_STATE_DIR'] ?? '', 'snapshots'),
      '',
    );
    const session = start(installation);
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
    expect(session.notices().at(-1)).toContain('Snapshot');
  });

  it('offers ct_write_confirm only with echo-allowed, with a warning at the start', async () => {
    const session = start(
      install({ ECCLIUM_WRITE_CONFIRMATION: 'echo-allowed' }),
    );
    const app = await session.bound;
    expect(session.notices()).toEqual(
      expect.arrayContaining([
        warningText('echo_over_http'),
        writingText('echo-allowed'),
      ]),
    );
    expect(names(await legacy(app, writer, 'tools/list'))).toContain(
      'ct_write_confirm',
    );
    await session.stop();
  });

  it('queues the write of a client of the 2025 era, and ecclium queue approves it with the environment of the server', async () => {
    const installation = install();
    const session = start(installation);
    const app = await session.bound;
    // Neither a header nor a parameter makes the call unattended.
    const queued = await legacy(
      app,
      writer,
      'tools/call',
      {
        name: tool,
        arguments: section('Über HTTP'),
        _meta: { mode: 'unattended' },
      },
      { 'x-ecclium-mode': 'unattended' },
    );
    expect(queued['isError']).toBeUndefined();
    const content = queued['structuredContent'] as Json;
    expect(content['state']).toBe('queued');
    expect(patches()).toBe(0);
    expect(session.audit()).toEqual([
      expect.objectContaining({
        actor: { kind: 'user', id: 'bearer:writer' },
        mode: 'interactive',
        tool,
        writeState: 'queued',
      }),
    ]);
    await session.stop();

    const stdout: string[] = [];
    const stderr: string[] = [];
    // The check value as the operator reads it with `queue show`.
    const shown: string[] = [];
    await runQueue({
      environment: installation.environment,
      execArgv: [],
      action: 'show',
      queueId: String(content['queueId']),
      output: {
        stdout: (line) => shown.push(line) > 0,
        stderr: () => true,
      },
      writeSync: (_fd, _buffer, _offset, length) => length,
      createTransport: transportFor(installation.page),
      clock,
    });
    const check = shown
      .find((line) => line.startsWith('Prüfwert: '))
      ?.slice('Prüfwert: '.length);
    expect(check).toMatch(/^[0-9a-f]{16}$/);
    const code = await runQueue({
      environment: installation.environment,
      execArgv: [],
      action: 'approve',
      queueId: String(content['queueId']),
      ...(check === undefined ? {} : { confirm: check }),
      isTerminal: () => true,
      output: {
        stdout: (line) => stdout.push(line) > 0,
        stderr: (line) => stderr.push(line) > 0,
      },
      writeSync: (_fd, _buffer, _offset, length) => length,
      createTransport: transportFor(installation.page),
      clock,
    });
    expect(stderr).toEqual([]);
    expect(code).toBe(exitCodes.ok);
    expect(stdout[0]).toContain('Freigegeben');
    // The command closed its transport; the page shows the one write.
    expect(installation.page.version).toBe(4);
    expect(installation.page.text).toContain('Über HTTP');
  });

  it('asks a client of the 2026 era and writes after a yes, over two requests without a session', async () => {
    const installation = install();
    const session = start(installation);
    const app = await session.bound;
    const asked = await modern(app, writer, section('Mit Rückfrage'));
    expect(asked['resultType']).toBe('input_required');
    expect(typeof asked['requestState']).toBe('string');
    expect(patches()).toBe(0);
    const written = await modern(app, writer, section('Mit Rückfrage'), {
      ...yes,
      requestState: asked['requestState'],
    });
    expect(written['isError']).toBeUndefined();
    expect(written['structuredContent']).toMatchObject({ state: 'verified' });
    expect(patches()).toBe(1);
    expect(installation.page.text).toContain('Mit Rückfrage');
    expect(session.audit().at(-1)).toMatchObject({
      actor: { kind: 'user', id: 'bearer:writer' },
      confirmation: 'elicitation',
      writeState: 'verified',
    });
    await session.stop();
  });

  // The close waits for a call on its way before it closes the transport
  // and the audit file, so that the line of a write that may have landed
  // reaches the file (ADR 0073).
  it('waits at SIGTERM for a write on its way, and its line reaches the audit file', async () => {
    const installation = install();
    const session = start(installation, 300);
    const app = await session.bound;
    const asked = await modern(app, writer, section('Beim Beenden'));
    const writing = modern(app, writer, section('Beim Beenden'), {
      ...yes,
      requestState: asked['requestState'],
    });
    while (patches() === 0) await new Promise((done) => setTimeout(done, 5));
    const stopped = session.stop();
    // The close ends the request in process at once; its answer does not
    // matter here, only the line in the file.
    await writing.catch(() => undefined);
    expect(await stopped).toBe(exitCodes.terminated);
    const auditDir = join(
      installation.environment['ECCLIUM_STATE_DIR'] as string,
      'audit',
    );
    const filed = readdirSync(auditDir, { recursive: true })
      .map((name) => join(auditDir, String(name)))
      .filter((path) => path.endsWith('.jsonl'))
      .flatMap((path) => readFileSync(path, 'utf8').split('\n'))
      .filter((line) => line.includes('"tool_call"'))
      .map((line) => JSON.parse(line) as Json);
    // The write ran to its end after its request closed (ADR 0029).
    expect(filed.map((line) => line['writeState'])).toEqual([
      'planned',
      'started',
      'verified',
    ]);
  });

  it('writes nothing after a no', async () => {
    const session = start(install());
    const app = await session.bound;
    const asked = await modern(app, writer, section('Nein'));
    const refused = await modern(app, writer, section('Nein'), {
      ...no,
      requestState: asked['requestState'],
    });
    expect(refused['isError']).toBe(true);
    expect(patches()).toBe(0);
    await session.stop();
  });

  it('counts no requestState of another start, beside it or after a restart with the same folders', async () => {
    const installation = install();
    const first = start(installation);
    const other = start(installation);
    const [one, two] = await Promise.all([first.bound, other.bound]);
    // Each start drew a key of its own.
    expect(
      Buffer.from(first.listened[0]?.requestStateKey ?? []).equals(
        Buffer.from(other.listened[0]?.requestStateKey ?? []),
      ),
    ).toBe(false);
    const asked = await modern(one, writer, section('Zwei Prozesse'));
    const answer = { ...yes, requestState: asked['requestState'] };
    const beside = await post(
      two,
      writer,
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: section('Zwei Prozesse'),
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'test-client',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
          },
          ...answer,
        },
      },
      {
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
    );
    const refusedBeside = (await beside.json()) as Json;
    expect(refusedBeside['error']).toMatchObject({ code: -32602 });
    expect(patches()).toBe(0);
    await other.stop();
    await first.stop();

    const restarted = start(installation);
    const again = await restarted.bound;
    const afterRestart = await post(
      again,
      writer,
      {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: section('Zwei Prozesse'),
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'test-client',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
          },
          ...answer,
        },
      },
      {
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
    );
    expect(((await afterRestart.json()) as Json)['error']).toMatchObject({
      code: -32602,
    });
    expect(installation.page.version).toBe(3);
    await restarted.stop();
  });

  it('stops writing while writes-off lies in the folder of the kill switches, without a restart', async () => {
    const installation = install();
    const session = start(installation);
    const app = await session.bound;
    const off = join(installation.stopDir, 'writes-off');
    writeFileSync(off, '');
    const halted = await modern(app, writer, section('Angehalten'));
    expect(halted['isError']).toBe(true);
    expect(session.audit().at(-1)).toMatchObject({
      outcome: 'denied',
      writeState: 'denied',
    });
    rmSync(off);
    const asked = await modern(app, writer, section('Angehalten'));
    expect(asked['resultType']).toBe('input_required');
    expect(patches()).toBe(0);
    await session.stop();
  });

  it('keeps at most 20 open plans of one actor, and another actor still plans', async () => {
    const session = start(install());
    const app = await session.bound;
    for (let index = 0; index < 20; index += 1) {
      const asked = await modern(app, writer, section(`Plan ${String(index)}`));
      expect(asked['resultType']).toBe('input_required');
    }
    const full = await modern(app, writer, section('Plan 20'));
    expect(full['isError']).toBe(true);
    expect(session.audit().at(-1)).toMatchObject({
      actor: { kind: 'user', id: 'bearer:writer' },
      outcome: 'denied',
      errorCode: 'policy_denied',
    });
    const other = await modern(app, second, section('Plan 0'));
    expect(other['resultType']).toBe('input_required');
    expect(patches()).toBe(0);
    await session.stop();
  });

  it('keeps at most 20 waiting entries of one token in the queue, and another token still queues', async () => {
    const installation = install();
    const session = start(installation);
    const app = await session.bound;
    const write = (token: string, text: string) =>
      legacy(app, token, 'tools/call', {
        name: tool,
        arguments: section(text),
      });
    for (let index = 0; index < 20; index += 1) {
      const queued = await write(writer, `Eintrag ${String(index)}`);
      expect((queued['structuredContent'] as Json)['state']).toBe('queued');
    }
    const full = await write(writer, 'Eintrag 20');
    expect(full['isError']).toBe(true);
    expect(JSON.stringify(full['content'])).toContain(
      'Too many of your writes wait for the approval of the operator',
    );
    expect(session.audit().at(-1)).toMatchObject({
      actor: { kind: 'user', id: 'bearer:writer' },
      outcome: 'denied',
      errorCode: 'policy_denied',
    });
    const other = await write(second, 'Eintrag 0');
    expect((other['structuredContent'] as Json)['state']).toBe('queued');
    expect(session.audit().at(-1)).toMatchObject({
      actor: { kind: 'user', id: 'bearer:second' },
      writeState: 'queued',
    });
    // 21 entries of the one tenant, each file opening with its token.
    const queueDir = join(
      installation.environment['ECCLIUM_STATE_DIR'] as string,
      'queue',
    );
    const files = readdirSync(queueDir).flatMap((dayName) =>
      readdirSync(join(queueDir, dayName)).map((name) =>
        join(queueDir, dayName, name),
      ),
    );
    expect(files).toHaveLength(21);
    expect(
      files.every((file) => file.split('/').at(-1)?.startsWith('default.')),
    ).toBe(true);
    const owners = files.map(
      (file) => readFileSync(file, 'latin1').split('\n')[0],
    );
    expect(
      owners.filter((line) => line?.includes('bearer:writer')),
    ).toHaveLength(20);
    expect(
      owners.filter((line) => line?.includes('bearer:second')),
    ).toHaveLength(1);
    expect(patches()).toBe(0);
    await session.stop();
  });
});
