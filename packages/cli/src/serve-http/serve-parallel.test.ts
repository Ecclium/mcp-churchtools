import { Buffer } from 'node:buffer';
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
import { performance } from 'node:perf_hooks';

import {
  createBearerToken,
  hashBearerToken,
  serializeBearerTokens,
} from '@ecclium/mcp-churchtools-core';
import type { HttpTransportOptions } from '@ecclium/mcp-churchtools-core/http';
import {
  createHttpApp,
  type HttpApp,
  mcpPath,
} from '@ecclium/mcp-churchtools-server/http';
import {
  createChurchToolsDouble,
  doubleOrigin,
  makeCanaries,
  type MockedHttpTransport,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { verifyAudit } from '../commands/audit-verify.js';
import { exitCodes } from '../exit-codes.js';
import { createOutput } from '../output/index.js';
import { runServeHttp, type ServeHttpHost } from './serve.js';

// Two principals at once over HTTP (ADR 0073). The audit file and the
// store of quotas write synchronously, and over HTTP the calls of several
// tokens run interleaved in one process. This test holds the three rules
// that rest on that while the calls of two tokens overlap: every line is
// in the audit file on the disk before its result leaves, the chain of the
// file stays whole, and the read budget counts every call exactly (ADR
// 0028, ADR 0063). The server is the real start of `ecclium serve-http`
// with its real audit file, store of quotas and file of the tokens in a
// temporary folder, the double of ChurchTools answers after a short wait,
// so that the calls overlap, and the requests reach the application in
// process. The one test over a real socket lives in
// tests/http-listen.test.mts. Every token comes into being at run time.

type Json = Readonly<Record<string, unknown>>;

const now = Date.UTC(2026, 11, 3, 12);
const day = new Date(now).toISOString().slice(0, 10);
const clock = Object.freeze({ now: Object.freeze(() => now) });
const canary = makeCanaries();
const tool = 'ct_persons_get';
// Below the 16 calls of each token, so that the count above the budget is
// proven too. The frozen clock never refills the bucket of the throttle
// (50 places at 300 per minute) and never ends a window of the rate limit
// (120 per minute and token); both stay far above these calls.
const budget = 12;
const callsPerToken = 16;
const answerDelayMs = 20;
const json = { headers: { 'content-type': 'application/json' } };

const base = mkdtempSync(join(tmpdir(), 'ecclium-serve-parallel-'));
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

const first = createBearerToken();
const second = createBearerToken();
const tokens = [
  { name: 'first', token: first },
  { name: 'second', token: second },
] as const;

// The folders and files of one installation that only reads, with the
// read budget of the policy below the calls of each token.
const install = (): {
  readonly environment: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly folder: string;
} => {
  const folder = privateDir('case');
  const stateDir = privateDir('state');
  const entry = (name: string, token: string) => ({
    name,
    sha256: hashBearerToken(token),
    scopes: ['read'] as const,
    createdAt: '2026-12-01',
    expiresAt: '2027-05-30',
  });
  return {
    folder,
    stateDir,
    environment: {
      ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
      ECCLIUM_CHURCHTOOLS_TOKEN_FILE: privateFile(
        join(folder, 'ct-token'),
        `${canary.token.value}\n`,
      ),
      ECCLIUM_STATE_DIR: stateDir,
      ECCLIUM_HTTP_TOKENS_FILE: privateFile(
        join(folder, 'http-tokens.yaml'),
        serializeBearerTokens(
          tokens.map(({ name, token }) => entry(name, token)),
        ),
      ),
      ECCLIUM_TOOLSETS: 'persons',
      // JSON is YAML, so the loader of the policy reads it as it is.
      ECCLIUM_POLICY_FILE: privateFile(
        join(folder, 'policy.json'),
        JSON.stringify({
          schema: 'policy.v1',
          interactive: { readBudgetPerDay: budget },
        }),
      ),
    },
  };
};

const doubles: MockedHttpTransport[] = [];
// When each read reached the double, with its person, to show that the
// server worked on calls of both tokens at once.
const arrivals: { readonly id: number; readonly at: number }[] = [];
afterEach(async () => {
  await Promise.all(
    doubles.splice(0).map((double) => double.close().catch(() => undefined)),
  );
});

// Answers every read of one person after a short wait, with the ID the
// request named, so that the line of each call is its own.
const personPath = /^\/api\/persons\/(\d+)$/v;
const transportFor = (
  settings: HttpTransportOptions,
): MockedHttpTransport['transport'] => {
  const double = createChurchToolsDouble({
    token: settings.token,
    origin: settings.origin,
    logger: settings.logger,
  });
  double
    .intercept({
      path: (path: string) => personPath.test(path.split('?')[0] ?? ''),
      method: 'GET',
    })
    .reply((opts) => {
      const id = Number(personPath.exec(opts.path.split('?')[0] ?? '')?.[1]);
      arrivals.push({ id, at: performance.now() });
      return {
        statusCode: 200,
        data: JSON.stringify({
          data: {
            id,
            firstName: 'Person',
            lastName: `P${String(id)}`,
            isArchived: false,
          },
        }),
        responseOptions: json,
      };
    })
    .delay(answerDelayMs)
    .persist();
  doubles.push(double);
  return double.transport;
};

// One start of the server over the folders of an installation, with a
// process that only records and a binding without a port.
const start = (environment: Readonly<Record<string, string>>) => {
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
  const run = runServeHttp({
    environment,
    execArgv: [],
    output: createOutput({ writeSync }),
    writeSync,
    clock,
    host,
    createTransport: transportFor,
    listen: (settings) => {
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
  return {
    bound,
    log: (): string => text.join(''),
    stop: async (): Promise<number> => {
      signals.get('SIGTERM')?.();
      return run;
    },
  };
};

// A call of the 2026 era, as Claude Code sends it, for one person.
const call = (
  app: HttpApp,
  token: string,
  personId: number,
): Promise<Response> =>
  app.fetch(
    new Request(`http://127.0.0.1:8765${mcpPath}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:8765',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: personId,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: { personId },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'test-client',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
    { localPort: 8765 },
  );

// The lines of the calls in the audit files, read anew from the disk, in
// the order of the files and of the lines in them.
const linesOnDisk = (stateDir: string): readonly Json[] => {
  const folder = join(stateDir, 'audit');
  return readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) =>
      readFileSync(join(folder, name), 'utf8')
        .split('\n')
        .filter((line) => line !== ''),
    )
    .map((line) => JSON.parse(line) as Json)
    .filter((line) => line['type'] === 'tool_call');
};

const actorOf = (line: Json): unknown => (line['actor'] as Json)['id'];

describe('ecclium serve-http with two principals at once', () => {
  it('writes each line before its result, keeps the chain whole and counts the read budget exactly', async () => {
    const installation = install();
    const { stateDir } = installation;
    const session = start(installation.environment);
    const app = await session.bound;

    // Alternating starts, every ID only once: the calls of both tokens
    // overlap while the double waits.
    const missing: string[] = [];
    const calls = Array.from({ length: callsPerToken }, (_, index) =>
      tokens.map(({ name, token }, which) => {
        const personId = 1000 * (which + 1) + index;
        return call(app, token, personId).then(async (response) => {
          // At the moment the result is there, its line must be in the
          // audit file already, also for a call the budget refused.
          const onDisk = linesOnDisk(stateDir).some(
            (line) =>
              actorOf(line) === `bearer:${name}` &&
              JSON.stringify(line['objectRefs']) ===
                JSON.stringify([`person:${String(personId)}`]),
          );
          if (!onDisk) missing.push(`${name}:${String(personId)}`);
          expect(response.status).toBe(200);
          const body = (await response.json()) as Json;
          return { name, result: body['result'] as Json };
        });
      }),
    ).flat();
    const results = await Promise.all(calls);
    expect(missing).toEqual([]);

    for (const { name } of tokens) {
      const mine = results.filter((entry) => entry.name === name);
      expect(mine).toHaveLength(callsPerToken);
      expect(
        mine.filter((entry) => entry.result['isError'] !== true),
      ).toHaveLength(budget);
      expect(
        mine.filter((entry) => entry.result['isError'] === true),
      ).toHaveLength(callsPerToken - budget);
    }

    const lines = linesOnDisk(stateDir);
    expect(lines).toHaveLength(2 * callsPerToken);
    for (const { name } of tokens) {
      const mine = lines.filter((line) => actorOf(line) === `bearer:${name}`);
      expect(mine.filter((line) => line['outcome'] === 'ok')).toHaveLength(
        budget,
      );
      expect(
        mine.filter((line) => line['errorCode'] === 'policy_denied'),
      ).toHaveLength(callsPerToken - budget);
    }
    // The lines of both tokens alternate more than once: run one after
    // the other, all of one token would stand before all of the other.
    // The server worked on the calls at once, not one after the other:
    // reads of both tokens reached ChurchTools within the wait of one.
    expect(arrivals).toHaveLength(2 * budget);
    const tokenOf = (id: number): number => Math.floor(id / 1000);
    expect(
      arrivals.some((one) =>
        arrivals.some(
          (other) =>
            tokenOf(one.id) !== tokenOf(other.id) &&
            Math.abs(one.at - other.at) < answerDelayMs,
        ),
      ),
    ).toBe(true);
    const switches = lines.filter(
      (line, index) =>
        index > 0 && actorOf(line) !== actorOf(lines[index - 1] ?? {}),
    ).length;
    expect(switches).toBeGreaterThan(1);

    // Every call counted once, also those above the budget (ADR 0063).
    expect(
      JSON.parse(
        readFileSync(join(stateDir, 'quota', `default-${day}.json`), 'utf8'),
      ),
    ).toMatchObject({
      counts: {
        'user:bearer:first': { special_reads: callsPerToken },
        'user:bearer:second': { special_reads: callsPerToken },
      },
    });

    await expect(session.stop()).resolves.toBe(exitCodes.terminated);

    // The chain of the file, and its anchor from the log of the server.
    const log = privateFile(
      join(installation.folder, 'server.log'),
      session.log(),
    );
    const stdout: string[] = [];
    const stderr: string[] = [];
    const capture = (
      fd: number,
      buffer: Uint8Array,
      offset?: number,
      length?: number,
    ): number => {
      const from = offset ?? 0;
      const to = from + (length ?? buffer.length - from);
      const text = Buffer.from(buffer).subarray(from, to).toString('utf8');
      (fd === 1 ? stdout : stderr).push(text);
      return to - from;
    };
    const code = verifyAudit({
      environment: { ECCLIUM_STATE_DIR: stateDir },
      logs: [log],
      output: createOutput({ writeSync: capture }),
      clock,
    });
    expect(stderr).toEqual([]);
    expect(code).toBe(exitCodes.ok);
    const report = stdout.join('');
    expect(report).toContain(
      `Ganze Zeilen geprüft: ${String(2 * callsPerToken)}`,
    );
    expect(report).toContain(
      'Dateien mit einem Anker aus dem Log: 1, davon passend 1',
    );
    expect(report).toContain(
      'Ergebnis: Die Ketten der Audit-Dateien sind ganz und passen zu den Ankern aus dem Log.',
    );
    // Room for a slow runner: the calls themselves take well under a second.
  }, 30_000);
});
