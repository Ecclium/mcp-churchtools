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
import { dirname, join } from 'node:path';

import {
  createBearerToken,
  hashBearerToken,
  loadConfig,
  readBearerLastUse,
  serializeBearerTokens,
} from '@ecclium/mcp-churchtools-core';
import { createFileQuotaStore } from '@ecclium/mcp-churchtools-core/composition';
import type { IsoDate } from '@ecclium/mcp-churchtools-plugin-api';
import {
  createHttpApp,
  type HttpApp,
  HttpBindError,
  type HttpListenOptions,
  mcpPath,
} from '@ecclium/mcp-churchtools-server/http';
import {
  assertNoCanary,
  createChurchToolsDouble,
  doubleOrigin,
  makeCanaries,
  type MockedHttpTransport,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { showAudit } from '../commands/audit-show.js';
import { verifyAudit } from '../commands/audit-verify.js';
import { exitCodes } from '../exit-codes.js';
import { problemText, startText, warningText } from '../messages/index.js';
import { createOutput } from '../output/index.js';
import { tokensFileText } from '../token/texts.js';
import {
  runServeHttp,
  type ServeHttpHost,
  type ServeHttpOptions,
} from './serve.js';
import {
  bindText,
  listeningText,
  metricsListeningText,
  serveHttpTexts,
  tokensText,
  writingText,
} from './texts.js';

// `ecclium serve-http` in process (ADR 0073, ADR 0074): the real start
// with its folders and files in the temporary folder, the double of
// ChurchTools, a fixed clock and a process that only records, and a
// binding that builds the application without a port, so that the
// requests reach it in process. The one test over a real socket lives in
// tests/http-listen.test.mts. Every token comes into being at run time.

type Json = Readonly<Record<string, unknown>>;

const now = Date.UTC(2026, 10, 27, 12);
const clock = Object.freeze({ now: Object.freeze(() => now) });
const canary = makeCanaries();

const base = mkdtempSync(join(tmpdir(), 'ecclium-serve-http-'));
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

const reader = createBearerToken();
const writer = createBearerToken();
const entry = (
  name: string,
  token: string,
  scopes: readonly ('read' | 'write')[],
  expiresAt = '2027-05-25',
) => ({
  name,
  sha256: hashBearerToken(token),
  scopes,
  createdAt: '2026-11-26',
  expiresAt,
});

const doubles: MockedHttpTransport[] = [];
afterEach(async () => {
  await Promise.all(
    doubles.splice(0).map((double) => double.close().catch(() => undefined)),
  );
});

const json = { headers: { 'content-type': 'application/json' } };

interface Setup {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly tokens?: string;
  readonly listen?: (options: HttpListenOptions) => Promise<never>;
  readonly holdClose?: Promise<void>;
  readonly state?: string;
  readonly extra?: Partial<ServeHttpOptions>;
  /** Another clock than the fixed one, for the window of /readyz. */
  readonly clock?: { readonly now: () => number };
}

/**
 * The folder of state, the file of the tokens and the token file of the
 * server, the output and the stderr writer, the process and the binding.
 */
const setup = (options: Setup = {}) => {
  const folder = privateDir('case');
  const state = options.state ?? privateDir('state');
  const tokensFile = privateFile(
    join(folder, 'http-tokens.yaml'),
    options.tokens ??
      serializeBearerTokens([
        entry('reader', reader, ['read']),
        entry('writer', writer, ['read', 'write']),
      ]),
  );
  const tokenFile = privateFile(
    join(folder, 'ct-token'),
    `${canary.token.value}\n`,
  );
  const environment = {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenFile,
    ECCLIUM_STATE_DIR: state,
    ECCLIUM_HTTP_TOKENS_FILE: tokensFile,
    ...options.environment,
  };
  const text: string[] = [];
  const writeSync = (
    _fd: number,
    buffer: Uint8Array,
    offset?: number,
    length?: number,
  ): number => {
    const start = offset ?? 0;
    const end = start + (length ?? buffer.length - start);
    text.push(Buffer.from(buffer).subarray(start, end).toString('utf8'));
    return end - start;
  };
  const output = createOutput({ writeSync });
  const signals = new Map<string, () => void>();
  const faults: ((kind: 'exception' | 'rejection', value: unknown) => void)[] =
    [];
  const exit = vi.fn();
  const host: ServeHttpHost = Object.freeze({
    onSignal: (signal: 'SIGINT' | 'SIGTERM', listener: () => void) => {
      signals.set(signal, listener);
      return () => {
        signals.delete(signal);
      };
    },
    onFault: (
      listener: (kind: 'exception' | 'rejection', value: unknown) => void,
    ) => {
      faults.push(listener);
      return () => {
        faults.splice(faults.indexOf(listener), 1);
      };
    },
    exit,
  });
  let bind: (app: HttpApp) => void = () => undefined;
  const bound = new Promise<HttpApp>((resolve) => {
    bind = resolve;
  });
  const listened: HttpListenOptions[] = [];
  let closes = 0;
  const run = runServeHttp({
    ...options.extra,
    environment,
    execArgv: [],
    output,
    writeSync,
    clock: options.clock ?? clock,
    host,
    createTransport: (settings) => {
      const double = createChurchToolsDouble({
        token: settings.token,
        origin: settings.origin,
        logger: settings.logger,
      });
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
              firstName: 'Max',
              lastName: 'Mustermann',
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
      doubles.push(double);
      return double.transport;
    },
    listen:
      options.listen ??
      ((settings) => {
        listened.push(settings);
        const app = createHttpApp(settings);
        bind(app);
        return Promise.resolve(
          Object.freeze({
            address: settings.host ?? '127.0.0.1',
            port: settings.port,
            ...(settings.metricsPort === undefined
              ? {}
              : {
                  metrics: Object.freeze({
                    address: settings.metricsHost ?? '127.0.0.1',
                    port: settings.metricsPort,
                  }),
                }),
            close: async () => {
              closes += 1;
              await options.holdClose;
              await app.close();
            },
          }),
        );
      }),
  });
  const lines = (): readonly string[] =>
    text
      .join('')
      .split('\n')
      .filter((line) => line !== '');
  const logLines = (): readonly Json[] =>
    lines()
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Json);
  return {
    run,
    bound,
    state,
    tokensFile,
    listened,
    closes: () => closes,
    exit,
    fault: (kind: 'exception' | 'rejection', value: unknown) => {
      for (const listener of faults) listener(kind, value);
    },
    signal: (name: 'SIGINT' | 'SIGTERM') => {
      signals.get(name)?.();
    },
    lines,
    logLines,
    notices: () => lines().filter((line) => !line.startsWith('{')),
    text: () => text.join(''),
  };
};

const ask = (
  app: HttpApp,
  token: string | undefined,
  method: string,
  params: Json = {},
): Promise<Response> =>
  app.fetch(
    new Request(`http://127.0.0.1:8765${mcpPath}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:8765',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
    }),
    { localPort: 8765 },
  );

describe('ecclium serve-http', () => {
  it('binds to loopback, signs a token in, audits its call with its actor, notes the day and ends with 143 after SIGTERM', async () => {
    const session = setup();
    const app = await session.bound;
    await vi.waitFor(() => {
      expect(session.notices().at(-1)).toBe(
        listeningText({ address: '127.0.0.1', port: 8765 }),
      );
    });
    const [settings] = session.listened;
    expect(settings).toMatchObject({
      host: '127.0.0.1',
      port: 8765,
      mode: 'interactive',
      readOnly: true,
      redaction: 'standard',
    });
    expect(settings?.allowedHosts).toBeUndefined();
    expect(session.notices()).toEqual([
      tokensText(2, 1, true),
      serveHttpTexts.readOnly,
      listeningText({ address: '127.0.0.1', port: 8765 }),
    ]);

    expect((await ask(app, undefined, 'tools/list')).status).toBe(401);
    expect((await ask(app, createBearerToken(), 'tools/list')).status).toBe(
      401,
    );
    const called = await ask(app, reader, 'tools/call', {
      name: 'ct_whoami',
      arguments: {},
    });
    expect(called.status).toBe(200);
    const audit = session
      .logLines()
      .filter((line) => line['type'] === 'tool_call');
    expect(audit).toEqual([
      expect.objectContaining({
        tenantId: 'default',
        actor: { kind: 'user', id: 'bearer:reader' },
        mode: 'interactive',
        tool: 'ct_whoami',
        outcome: 'ok',
      }),
    ]);
    // The line stands in the audit file as well, and the day of the use
    // in the folder of state.
    expect(readdirSync(join(session.state, 'audit')).length).toBe(1);
    const store = createFileQuotaStore({
      stateDir: session.state,
      clock,
      pid: 4242,
      host: 'example-host',
    });
    await expect(readBearerLastUse(store, 'reader')).resolves.toBe(
      '2026-11-27',
    );

    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
    expect(session.closes()).toBe(1);
    expect(session.exit).not.toHaveBeenCalled();
    const events = session
      .logLines()
      .map((line) => line['event'])
      .filter((event) => event !== undefined);
    // The count of lost lines of the audit file comes before its anchor,
    // which the close writes, and the end of the process is the last line.
    expect(events.slice(-3)).toEqual([
      'audit_file_closed',
      'audit_chain_anchor',
      'http_closed',
    ]);
    expect(events).toContain('process_sigterm');
    expect(session.notices()).toContain(serveHttpTexts.signal);
    // No token, no path of a file and no canary reaches stderr.
    for (const value of [reader, writer, session.tokensFile, session.state]) {
      expect(session.text()).not.toContain(value);
    }
    assertNoCanary(session.text(), [canary.token, canary.email], 'stderr');
  });

  // A file of the tokens that others may write, as the stand-in for one a
  // platform mounts with an owner and rights of its own (ADR 0038). The
  // loader opens the file up before it reads, so that the start already
  // meets it so.
  const openTokensUp = (sources: Parameters<typeof loadConfig>[0]) => {
    const path = sources.environment['ECCLIUM_HTTP_TOKENS_FILE'];
    if (path !== undefined) chmodSync(path, 0o666);
  };

  it('does not start strictly with a file of the tokens that others may write: 78, and binds nothing', async () => {
    const session = setup({
      extra: {
        load: (sources) => {
          openTokensUp(sources);
          return loadConfig(sources);
        },
      },
    });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
  });

  it('does not start strictly when others may write the folder of the file of the tokens: 78, a fixed text, and binds nothing', async () => {
    const session = setup({
      extra: {
        load: (sources) => {
          const path = sources.environment['ECCLIUM_HTTP_TOKENS_FILE'];
          if (path !== undefined) chmodSync(dirname(path), 0o777);
          return loadConfig(sources);
        },
      },
    });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
    expect(session.text()).toContain(
      tokensFileText('bearer_tokens_folder_unsafe'),
    );
  });

  // In the official image the start and every request read that file with
  // the relaxed check, and the start says so.
  it('reads a file of the tokens that others may write in the official image, at the start and for each request', async () => {
    const session = setup({
      environment: { ECCLIUM_SECRET_FILE_CHECK: 'relaxed' },
      extra: {
        load: (sources) => {
          openTokensUp(sources);
          return loadConfig({
            ...sources,
            imageMarkerFiles: {
              lstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100444 }),
            },
          });
        },
      },
    });
    const app = await session.bound;
    expect(session.notices()).toContain(
      warningText('secret_file_check_relaxed'),
    );
    const called = await ask(app, reader, 'tools/call', {
      name: 'ct_whoami',
      arguments: {},
    });
    expect(called.status).toBe(200);
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('ends with 130 after SIGINT, and a second signal ends the process at once', async () => {
    let release: () => void = () => undefined;
    const holdClose = new Promise<void>((resolve) => {
      release = resolve;
    });
    const session = setup({ holdClose });
    await session.bound;
    session.signal('SIGINT');
    session.signal('SIGINT');
    expect(session.exit).toHaveBeenCalledWith(exitCodes.interrupted);
    release();
    await expect(session.run).resolves.toBe(exitCodes.interrupted);
  });

  it('counts with the limits and the trusted proxies of the configuration', async () => {
    const session = setup({
      environment: {
        ECCLIUM_TRUSTED_PROXIES: '127.0.0.0/8',
        ECCLIUM_HTTP_REQUESTS_PER_MINUTE: '2',
        ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE: '1',
      },
    });
    const app = await session.bound;
    expect(session.listened[0]?.trustedProxies).toHaveLength(1);
    // Through the proxy on loopback, from two clients it names.
    const from = (token: string, client: string): Promise<Response> =>
      app.fetch(
        new Request(`http://127.0.0.1:8765${mcpPath}`, {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8765',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2025-11-25',
            authorization: `Bearer ${token}`,
            'x-forwarded-for': client,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }),
        }),
        { localPort: 8765, remoteAddress: '127.0.0.1' },
      );
    const stranger = createBearerToken();
    expect((await from(stranger, '198.51.100.7')).status).toBe(401);
    expect((await from(stranger, '198.51.100.7')).status).toBe(429);
    expect((await from(stranger, '198.51.100.8')).status).toBe(401);
    // A valid token passes from the client over its limit, twice a minute.
    expect((await from(reader, '198.51.100.7')).status).toBe(200);
    expect((await from(reader, '198.51.100.7')).status).toBe(200);
    expect((await from(reader, '198.51.100.7')).status).toBe(429);
    expect(session.logLines().map((line) => line['event'])).toEqual(
      expect.arrayContaining([
        'http_sign_ins_limited',
        'http_requests_limited',
      ]),
    );
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('writes each failed sign-in into the audit file, at most 60 a minute, without address or token, in a chain verify finds whole (ADR 0074)', async () => {
    const expired = createBearerToken();
    const session = setup({
      tokens: serializeBearerTokens([
        entry('reader', reader, ['read']),
        {
          ...entry('old-client', expired, ['read']),
          createdAt: '2026-06-01',
          expiresAt: '2026-11-26',
        },
      ]),
      environment: {
        ECCLIUM_TRUSTED_PROXIES: '127.0.0.0/8',
        ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE: '1000',
      },
    });
    const app = await session.bound;
    const from = (token: string | undefined): Promise<Response> =>
      app.fetch(
        new Request(`http://127.0.0.1:8765${mcpPath}`, {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8765',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2025-11-25',
            ...(token === undefined
              ? {}
              : { authorization: `Bearer ${token}` }),
            'x-forwarded-for': '198.51.100.7',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }),
        }),
        { localPort: 8765, remoteAddress: '127.0.0.1' },
      );
    const stranger = createBearerToken();
    expect((await from(stranger)).status).toBe(401);
    expect((await from(expired)).status).toBe(401);
    // No line for a request without a token, nor for a valid one.
    expect((await from(undefined)).status).toBe(401);
    expect((await from(reader)).status).toBe(200);
    for (let count = 0; count < 60; count += 1) {
      expect((await from(stranger)).status).toBe(401);
    }
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);

    const folder = join(session.state, 'audit');
    const [name] = readdirSync(folder);
    const file = readFileSync(join(folder, name ?? ''), 'utf8');
    const lines = file
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Json);
    const auth = lines.filter((line) => line['type'] === 'auth');
    expect(auth).toHaveLength(60);
    // Every line has exactly the fields of a failed sign-in in the file,
    // nothing more, such as an address or a name in another field.
    for (const line of auth) {
      expect(Object.keys(line).sort()).toEqual(
        [
          'v',
          'eventId',
          'ts',
          'type',
          'tenantId',
          'actor',
          'mode',
          'outcome',
          'objectRefs',
          'errorCode',
          'authReason',
          'durationMs',
          'seq',
          'prevHash',
        ].sort(),
      );
    }
    expect(auth.slice(0, 2)).toMatchObject([
      {
        type: 'auth',
        tenantId: 'default',
        actor: { kind: 'user', id: 'unauthenticated' },
        mode: 'interactive',
        outcome: 'denied',
        errorCode: 'auth',
        authReason: 'unknown',
        objectRefs: [],
        durationMs: 0,
        seq: 1,
      },
      {
        actor: { kind: 'user', id: 'bearer:old-client' },
        authReason: 'expired',
        seq: 2,
      },
    ]);
    // Each line goes to stderr as well, as every line of the audit.
    expect(
      session.logLines().filter((line) => line['type'] === 'auth'),
    ).toHaveLength(60);
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'audit_auth_lines_limited'),
    ).toHaveLength(1);
    // Neither the address nor a token, in the file or on stderr.
    for (const text of [file, session.text()]) {
      expect(text).not.toContain('198.51.100');
      for (const token of [stranger, expired, reader]) {
        expect(text).not.toContain(token);
        expect(text).not.toContain(token.slice(12, 40));
      }
    }

    const log = privateFile(
      join(privateDir('log'), 'stderr.log'),
      session.text(),
    );
    const output = (into: string[]) => ({
      stdout: (line: string) => into.push(line) > 0,
      stderr: (line: string) => into.push(line) > 0,
    });
    const verified: string[] = [];
    expect(
      verifyAudit({
        environment: { ECCLIUM_STATE_DIR: session.state },
        logs: [log],
        output: output(verified),
        clock,
      }),
    ).toBe(exitCodes.ok);
    expect(verified.at(-1)).toBe(
      'Ergebnis: Die Ketten der Audit-Dateien sind ganz und passen zu den Ankern aus dem Log.',
    );
    const shown: string[] = [];
    showAudit({
      environment: { ECCLIUM_STATE_DIR: session.state },
      output: output(shown),
    });
    expect(shown).toContain('  Abgewiesene Anmeldungen über HTTP: 60');
  });

  it('takes the address, the port and the allowed hosts of the configuration', async () => {
    const session = setup({
      environment: {
        ECCLIUM_HTTP_ADDRESS: '0.0.0.0',
        ECCLIUM_HTTP_PORT: '8443',
        ECCLIUM_ALLOWED_HOSTS: 'mcp.example.org:8443',
      },
    });
    await session.bound;
    expect(session.listened[0]).toMatchObject({
      host: '0.0.0.0',
      port: 8443,
      allowedHosts: [{ name: 'mcp.example.org', port: 8443 }],
    });
    await vi.waitFor(() => {
      expect(session.notices().at(-1)).toBe(
        listeningText({ address: '0.0.0.0', port: 8443 }),
      );
    });
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it.each([
    [
      'without the folder of state',
      { ECCLIUM_STATE_DIR: undefined },
      'http_state_dir_required',
      'ECCLIUM_STATE_DIR',
    ],
    [
      'without the file of the tokens and without the OAuth mode',
      { ECCLIUM_HTTP_TOKENS_FILE: undefined },
      'http_sign_in_required',
      'ECCLIUM_HTTP_TOKENS_FILE',
    ],
    [
      'to write without the folder of keys',
      { ECCLIUM_READ_ONLY: 'false' },
      'keys_dir_required',
      'ECCLIUM_KEYS_DIR',
    ],
    [
      'to write without the folder of the kill switches',
      { ECCLIUM_READ_ONLY: 'false', ECCLIUM_KEYS_DIR: privateDir('keys') },
      'http_kill_switch_dir_required',
      'ECCLIUM_KILL_SWITCH_DIR',
    ],
    [
      'with an address beyond loopback and no hosts',
      { ECCLIUM_HTTP_ADDRESS: '0.0.0.0' },
      'http_address_needs_allowed_hosts',
      'ECCLIUM_HTTP_ADDRESS',
    ],
    [
      'with the subject of stdio',
      { ECCLIUM_STDIO_SUBJECT: 'local-stdio' },
      'stdio_only',
      'ECCLIUM_STDIO_SUBJECT',
    ],
  ] as const)(
    'does not start %s: 78 with its problem, and binds nothing',
    async (_, environment, code, variable) => {
      const session = setup({ environment });
      await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
      expect(session.listened).toEqual([]);
      expect(session.logLines()).toEqual([]);
      // The problem comes first; a warning such as the one for writes may
      // follow it.
      expect(session.notices()[0]).toBe(problemText({ code, variable }));
    },
  );

  it('does not start with a file of the tokens that is no valid file, and opens no audit file', async () => {
    const session = setup({ tokens: 'version: [\n' });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
    expect(readdirSync(session.state)).toEqual([]);
    expect(session.notices()).toHaveLength(1);
  });

  it('starts with a file that holds no token of today, and says so', async () => {
    const session = setup({
      tokens: serializeBearerTokens([
        entry('reader', reader, ['read'], '2026-11-26'),
      ]),
    });
    const app = await session.bound;
    expect(session.notices()[0]).toBe(serveHttpTexts.noToken);
    expect((await ask(app, reader, 'tools/list')).status).toBe(401);
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('ends with 78 when the port is taken, and closes the audit file', async () => {
    const session = setup({
      listen: () => Promise.reject(new HttpBindError('listen', 'EADDRINUSE')),
    });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.notices()).toContain(bindText('listen', 'EADDRINUSE'));
    expect(session.logLines().map((line) => line['event'])).toContain(
      'audit_file_closed',
    );
  });

  it('ends with 70 and a fixed line when the binding fails otherwise', async () => {
    const session = setup({
      listen: () => Promise.reject(new Error(canary.token.value)),
    });
    await expect(session.run).resolves.toBe(exitCodes.internal);
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'http_start_failed'),
    ).toEqual([expect.objectContaining({ code: 'internal' })]);
    assertNoCanary(session.text(), [canary.token, canary.email], 'stderr');
  });

  it('removes the days of the last use past 365 days at the start, and keeps the others', async () => {
    const state = privateDir('state');
    const before = createFileQuotaStore({
      stateDir: state,
      clock,
      pid: 4242,
      host: 'example-host',
    });
    const { prepareQuotaFolder } =
      await import('@ecclium/mcp-churchtools-core/composition');
    expect(prepareQuotaFolder(state).ok).toBe(true);
    const tenant = 'default' as Parameters<typeof before.noteLastUse>[0];
    const { bearerLastUseKey } =
      await import('@ecclium/mcp-churchtools-plugin-api');
    await before.noteLastUse(
      tenant,
      bearerLastUseKey('reader'),
      '2025-11-26' as IsoDate,
    );
    await before.noteLastUse(
      tenant,
      bearerLastUseKey('writer'),
      '2025-11-27' as IsoDate,
    );
    const session = setup({ environment: { ECCLIUM_STATE_DIR: state } });
    await session.bound;
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'http_last_use_pruned'),
    ).toEqual([expect.objectContaining({ count: 1 })]);
    await expect(readBearerLastUse(before, 'reader')).resolves.toBeUndefined();
    await expect(readBearerLastUse(before, 'writer')).resolves.toBe(
      '2025-11-27',
    );
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });
});

describe('ecclium serve-http when a part fails', () => {
  it('ends with 69 when the proxy gives no tunnel, binds nothing and closes the audit file', async () => {
    const probe = vi.fn(() =>
      Promise.resolve({ ok: false as const, reason: 'refused' as const }),
    );
    const session = setup({
      environment: { ECCLIUM_EGRESS_PROXY: 'http://egress.example.org:3128' },
      extra: { probeProxy: probe },
    });
    await expect(session.run).resolves.toBe(exitCodes.unavailable);
    expect(probe).toHaveBeenCalledWith({
      proxy: 'http://egress.example.org:3128',
      origin: doubleOrigin,
    });
    expect(session.listened).toEqual([]);
    // The audit file was opened and closed again: its folder is there and
    // holds no file of a day, since no line was written.
    expect(readdirSync(join(session.state, 'audit'))).toEqual([]);
  });

  it('ends with 78 when the folder of the counters cannot be used, and binds nothing', async () => {
    const state = privateDir('state');
    // A folder quota that group and others may read is refused, here by
    // the check of the folder of state in the loader, before any file.
    mkdirSync(join(state, 'quota'), { mode: 0o755 });
    chmodSync(join(state, 'quota'), 0o755);
    const session = setup({ state });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
    expect(readdirSync(state)).toEqual(['quota']);
  });

  it('ends with 70 when the docs index cannot be read, and says so', async () => {
    const { DocsIndexError } =
      await import('@ecclium/mcp-churchtools-docs-index');
    const session = setup({
      environment: { ECCLIUM_TOOLSETS: 'docs' },
      extra: {
        readDocs: () => {
          throw new DocsIndexError('missing');
        },
      },
    });
    await expect(session.run).resolves.toBe(exitCodes.internal);
    expect(session.listened).toEqual([]);
    expect(session.notices()).toEqual([startText('docs_index')]);
  });

  it('writes a fixed line and ends the process with 70 for a fault nothing caught', async () => {
    const session = setup();
    await session.bound;
    session.fault('rejection', new Error(canary.token.value));
    expect(session.exit).toHaveBeenCalledWith(exitCodes.internal);
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'process_unhandled_rejection'),
    ).toEqual([expect.objectContaining({ code: 'internal' })]);
    assertNoCanary(session.text(), [canary.token], 'stderr');
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('warns and runs on when the days of the last use cannot be removed', async () => {
    const state = privateDir('state');
    const { prepareQuotaFolder } =
      await import('@ecclium/mcp-churchtools-core/composition');
    expect(prepareQuotaFolder(state).ok).toBe(true);
    // A file the store did not write: another tenant in it.
    privateFile(
      join(state, 'quota', 'default.last-use.json'),
      JSON.stringify({ v: 1, tenant: 'other-tenant', lastUse: {} }),
    );
    const session = setup({ state });
    await session.bound;
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'http_last_use_not_pruned'),
    ).toHaveLength(1);
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('closes at once when a signal came while it bound', async () => {
    let finish: () => void = () => undefined;
    const late = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let closed = 0;
    const session = setup({
      listen: async (settings) => {
        await late;
        return Object.freeze({
          address: settings.host ?? '127.0.0.1',
          port: settings.port,
          close: () => {
            closed += 1;
            return Promise.resolve();
          },
        }) as never;
      },
    });
    await vi.waitFor(() => {
      expect(session.notices()).toContain(serveHttpTexts.readOnly);
    });
    session.signal('SIGTERM');
    finish();
    await expect(session.run).resolves.toBe(exitCodes.terminated);
    expect(closed).toBe(1);
  });

  it('removes the days of the last use past 365 days on each new UTC day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const session = setup();
      await session.bound;
      const store = createFileQuotaStore({
        stateDir: session.state,
        clock,
        pid: 4242,
        host: 'example-host',
      });
      const { bearerLastUseKey } =
        await import('@ecclium/mcp-churchtools-plugin-api');
      await store.noteLastUse(
        'default' as Parameters<typeof store.noteLastUse>[0],
        bearerLastUseKey('reader'),
        '2025-01-01' as IsoDate,
      );
      // The timer looks at least every hour.
      await vi.advanceTimersByTimeAsync(3_600_000);
      await vi.waitFor(() => {
        expect(
          session
            .logLines()
            .filter((line) => line['event'] === 'http_last_use_pruned'),
        ).toHaveLength(1);
      });
      await expect(readBearerLastUse(store, 'reader')).resolves.toBeUndefined();
      session.signal('SIGTERM');
      await expect(session.run).resolves.toBe(exitCodes.terminated);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the health and the readiness of the server', () => {
  const get = (app: HttpApp, path: string): Promise<Response> =>
    app.fetch(
      new Request(`http://127.0.0.1:8765${path}`, {
        headers: { host: '127.0.0.1:8765' },
      }),
      { localPort: 8765 },
    );

  it('answers /healthz without ChurchTools and /readyz at most once a minute, without a line in the audit', async () => {
    const time = { now };
    // Frozen with its method, as the context of a request demands.
    const session = setup({
      clock: Object.freeze({ now: Object.freeze(() => time.now) }),
    });
    const app = await session.bound;
    const [double] = doubles;
    expect((await get(app, '/healthz')).status).toBe(200);
    expect(double?.calls()).toEqual([]);
    // The double answers the account once: ready, and kept for a minute.
    expect((await get(app, '/readyz')).status).toBe(200);
    expect((await get(app, '/readyz')).status).toBe(200);
    expect(double?.calls().map((call) => call.path)).toEqual(['/api/whoami']);
    time.now += 59_999;
    expect((await get(app, '/readyz')).status).toBe(200);
    // A minute after the probe it asks again, and the double has no answer
    // left: not ready.
    time.now += 1;
    expect((await get(app, '/readyz')).status).toBe(503);
    const events = session.logLines().map((line) => line['event']);
    expect(events.filter((event) => event === 'http_ready')).toHaveLength(1);
    expect(events.filter((event) => event === 'http_not_ready')).toHaveLength(
      1,
    );
    expect(events.indexOf('http_ready')).toBeLessThan(
      events.indexOf('http_not_ready'),
    );
    // The probe is no call of a tool: no line in the audit, nor its copy.
    expect(
      session.logLines().filter((line) => line['type'] !== undefined),
    ).toEqual([]);
    expect(session.text()).not.toContain(canary.email.value);
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
    const folder = join(session.state, 'audit');
    const lines = readdirSync(folder)
      .map((name) => readFileSync(join(folder, name), 'utf8'))
      .join('')
      .split('\n')
      .filter((line) => line !== '');
    expect(lines).toEqual([]);
  });
});

describe('the counters and the port for the metrics', () => {
  const countOf = (text: string, name: string, label: string): number =>
    Number(new RegExp(`^${name}\\{${label}\\} (\\d+)$`, 'm').exec(text)?.[1]);

  it('binds no port for the metrics without one in the configuration, and counts all the same', async () => {
    const session = setup();
    const app = await session.bound;
    expect(session.listened[0]?.metricsPort).toBeUndefined();
    expect(session.listened[0]?.metricsHost).toBeUndefined();
    const { metrics } = session.listened[0] ?? {};
    expect(
      (
        await ask(app, reader, 'tools/call', {
          name: 'ct_whoami',
          arguments: {},
        })
      ).status,
    ).toBe(200);
    expect((await ask(app, 'wrong', 'tools/list')).status).toBe(401);
    const text = metrics?.render(undefined) ?? '';
    expect(countOf(text, 'ecclium_http_tool_calls_total', 'result="ok"')).toBe(
      1,
    );
    expect(countOf(text, 'ecclium_http_requests_total', 'status="200"')).toBe(
      1,
    );
    expect(countOf(text, 'ecclium_http_requests_total', 'status="401"')).toBe(
      1,
    );
    expect(
      countOf(text, 'ecclium_http_sign_ins_refused_total', 'reason="form"'),
    ).toBe(1);
    // The refused sign-in wrote its line into the audit, and that counts.
    expect(
      countOf(text, 'ecclium_http_auth_lines_total', 'outcome="recorded"'),
    ).toBe(1);
    expect(session.notices().join('\n')).not.toContain('/metrics');
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('hands the port, address and hosts for the metrics to the binding and names them at the start', async () => {
    const session = setup({
      environment: {
        ECCLIUM_HTTP_METRICS_PORT: '9464',
        ECCLIUM_HTTP_METRICS_ADDRESS: '0.0.0.0',
        ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS: 'ecclium:9464',
      },
    });
    await session.bound;
    expect(session.listened[0]).toMatchObject({
      metricsPort: 9464,
      metricsHost: '0.0.0.0',
      metricsAllowedHosts: [{ name: 'ecclium', port: 9464 }],
    });
    await vi.waitFor(() => {
      expect(session.notices().at(-1)).toBe(
        metricsListeningText({ address: '0.0.0.0', port: 9464 }),
      );
    });
    session.signal('SIGTERM');
    await expect(session.run).resolves.toBe(exitCodes.terminated);
  });

  it('names the variables of the metrics when their port cannot bind', async () => {
    const session = setup({
      environment: { ECCLIUM_HTTP_METRICS_PORT: '9464' },
      listen: () =>
        Promise.reject(new HttpBindError('listen', 'EADDRINUSE', 'metrics')),
    });
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.notices()).toContain(
      bindText('listen', 'EADDRINUSE', 'metrics'),
    );
  });
});

describe('the texts of ecclium serve-http', () => {
  const texts = [
    ...Object.values(serveHttpTexts),
    tokensText(1, 0, true),
    tokensText(2, 1, true),
    tokensText(1_200, 3, true),
    tokensText(2, 1, false),
    tokensText(1_200, 3, false),
    tokensText(2, 0, false),
    writingText('elicitation-or-queue'),
    writingText('queue'),
    writingText('echo-allowed'),
    listeningText({ address: '127.0.0.1', port: 8765 }),
    listeningText({ address: '::1', port: 8765 }),
    bindText('address', undefined),
    bindText('allowed-hosts', undefined),
    bindText('port', undefined),
    bindText('listen', 'EADDRINUSE'),
    bindText('listen', 'EACCES'),
    bindText('listen', 'EADDRNOTAVAIL'),
    bindText('listen', undefined),
    metricsListeningText({ address: '127.0.0.1', port: 9464 }),
    metricsListeningText({ address: '::1', port: 9464 }),
    bindText('address', undefined, 'metrics'),
    bindText('allowed-hosts', undefined, 'metrics'),
    bindText('port', undefined, 'metrics'),
    bindText('listen', 'EADDRINUSE', 'metrics'),
    bindText('listen', 'EACCES', 'metrics'),
    bindText('listen', 'EADDRNOTAVAIL', 'metrics'),
    bindText('listen', undefined, 'metrics'),
  ];

  // Chapter 9 of brand/README.md, as for the other texts of the command
  // line: «Sie», ss, quotes «so», no em dash, numbers from 1000 up as
  // 4'096; a port in an address is no such number.
  it.each(texts)('follows the rules of the brand in %s', (text) => {
    const plain = text.replace(/https?:\/\/\S+/g, '');
    expect(plain.replace(/(?<=\d)'(?=\d{3})/g, '')).not.toMatch(
      /[ß—–!"„“”'‚‘’]/,
    );
    expect(plain).not.toMatch(/\d{4}/);
    expect(text.split('‹').length).toBe(text.split('›').length);
    expect(text).not.toMatch(/\b(du|dein|deine|dich|dir)\b/i);
  });

  it('names the variables of the port that could not bind', () => {
    const reasons = ['address', 'allowed-hosts', 'port', 'listen'] as const;
    for (const reason of reasons) {
      const mcp = bindText(reason, 'EADDRINUSE');
      const metrics = bindText(reason, 'EADDRINUSE', 'metrics');
      expect(mcp, reason).toMatch(/‹ECCLIUM_HTTP_(ADDRESS|PORT)›/);
      expect(mcp, reason).not.toContain('METRICS');
      expect(metrics, reason).toMatch(/‹ECCLIUM_HTTP_METRICS_(ADDRESS|PORT)›/);
      expect(metrics, reason).not.toMatch(/‹ECCLIUM_HTTP_(ADDRESS|PORT)›/);
    }
    expect(bindText('allowed-hosts', undefined, 'metrics')).toContain(
      '‹ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS›',
    );
    expect(metricsListeningText({ address: '::1', port: 9464 })).toContain(
      '‹http://[::1]:9464/metrics›',
    );
  });

  it('writes an address of IPv6 in brackets', () => {
    expect(listeningText({ address: '::1', port: 8765 })).toContain(
      '‹http://[::1]:8765/mcp›',
    );
  });

  it('names one token in the singular and many in the plural', () => {
    expect(tokensText(1, 0, true)).toContain('ein Token, das heute gilt');
    expect(tokensText(2, 0, true)).toContain('2 Tokens, die heute gelten');
    expect(tokensText(2, 0, true)).not.toContain('write');
  });

  it('says whether the scope write opens anything', () => {
    expect(tokensText(2, 1, true)).toContain(
      'den Scope ‹write›, der nichts freischaltet, solange der Server nur liest.',
    );
    expect(tokensText(2, 1, false)).toContain(
      'Davon hat eines den Scope ‹write› und darf schreiben.',
    );
    expect(tokensText(3, 2, false)).toContain(
      'Davon haben 2 den Scope ‹write› und dürfen schreiben.',
    );
    expect(tokensText(2, 0, false)).toContain(
      'Keines hat den Scope ‹write›, deshalb sieht keines ein Schreib-Tool.',
    );
  });

  // Never the echo unless the operator sets it, and every way names the
  // queue as the way for a client without a question (ADR 0029).
  it('names the way of confirmation of a server that writes', () => {
    expect(writingText('elicitation-or-queue')).not.toContain(
      'ct_write_confirm',
    );
    expect(writingText('queue')).not.toContain('Rückfrage');
    expect(writingText('echo-allowed')).toContain('‹ct_write_confirm›');
    for (const way of [
      'elicitation-or-queue',
      'queue',
      'echo-allowed',
    ] as const) {
      expect(writingText(way)).toContain('‹ecclium queue approve›');
    }
  });
});
