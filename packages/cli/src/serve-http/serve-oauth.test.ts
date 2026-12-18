import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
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
import type {
  HttpTransportOptions,
  OAuthHttpTransportOptions,
  OAuthTransport,
} from '@ecclium/mcp-churchtools-core/http';
import {
  createHttpApp,
  type HttpApp,
  type HttpListenOptions,
  mcpPath,
} from '@ecclium/mcp-churchtools-server/http';
import {
  createChurchToolsDouble,
  createOAuthServiceDouble,
  compactJwt,
  createTestIssuer,
  doubleOrigin,
  makeCanaries,
  type MockedHttpTransport,
  type MockedOAuthTransport,
  signHmacJwt,
  type TestIssuer,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { exitCodes } from '../exit-codes.js';
import { problemText } from '../messages/index.js';
import { createOutput } from '../output/index.js';
import {
  runServeHttp,
  type ServeHttpHost,
  type ServeHttpOptions,
} from './serve.js';
import {
  listeningText,
  oauthKeysText,
  oauthMetadataText,
  oauthText,
} from './texts.js';

// The OAuth mode at the real start of `ecclium serve-http` (ADR 0074): the
// metadata and the keys of the sign-in service come from doubles on a
// MockAgent, one per transport the start builds, the tokens from a test
// issuer that signs with node:crypto alone, and a binding builds the
// application without a port, so that the requests reach it in process.
// The clock moves only when a test moves it. Every token comes into being
// at run time.

type Json = Readonly<Record<string, unknown>>;

const startedAt = Date.UTC(2026, 11, 4, 12);
const minute = 60_000;

// Placeholder names (RFC 2606), other than the example of the texts, so
// that a test can tell whether a text names the configured service.
const issuerUrl = 'https://auth.example.net/realms/gemeinde';
const issuerOrigin = 'https://auth.example.net';
const metadataPaths = [
  '/.well-known/oauth-authorization-server/realms/gemeinde',
  '/.well-known/openid-configuration/realms/gemeinde',
  '/realms/gemeinde/.well-known/openid-configuration',
];
const keysPath = '/realms/gemeinde/protocol/openid-connect/certs';
const named = /example\.net|gemeinde/;
const resource = 'http://127.0.0.1:8765/mcp';
const canary = makeCanaries();

const base = mkdtempSync(join(tmpdir(), 'ecclium-serve-oauth-'));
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

/** What the sign-in service answers, as a test sets it. */
interface Answer {
  status: number;
  body: unknown;
}

/** The sign-in service behind the doubles. */
interface Service {
  /** The answer at every place of the metadata, or a failure of the network. */
  metadata: Answer | 'down';
  /** The answer at the path of the keys. */
  keys: Answer;
  /** The options of each transport the start built, in order. */
  readonly built: OAuthHttpTransportOptions[];
  /** The double of each transport, in the same order. */
  readonly doubles: MockedOAuthTransport[];
  /** How often each transport was closed and destroyed, in the same order. */
  readonly ends: { closed: number; destroyed: number }[];
  /** Throws instead of building the transport of this call, from 1. */
  throwOnCall?: number;
}

const json = Object.freeze({
  headers: { 'content-type': 'application/json' },
});

const serviceWith = (keys: TestIssuer['jwks']): Service => ({
  metadata: {
    status: 200,
    body: { issuer: issuerUrl, jwks_uri: `${issuerOrigin}${keysPath}` },
  },
  keys: { status: 200, body: keys },
  built: [],
  doubles: [],
  ends: [],
});

const opened: { close: () => Promise<void> }[] = [];
// The doubles of ChurchTools the starts built, to read their requests.
const churchTools: MockedHttpTransport[] = [];
afterEach(async () => {
  churchTools.length = 0;
  await Promise.all(
    opened.splice(0).map((double) => double.close().catch(() => undefined)),
  );
});

// The factory of the transports to the sign-in service: a double for each,
// with the paths the start gave it, that answers from the state of the
// service at the time of each request.
const oauthTransportFor =
  (service: Service) =>
  (options: OAuthHttpTransportOptions): OAuthTransport => {
    if (service.throwOnCall === service.built.length + 1) {
      service.built.push(options);
      throw new TypeError('broken factory');
    }
    const double = createOAuthServiceDouble({
      origin: options.origin,
      paths: options.paths,
      logger: options.logger,
      clock: options.clock,
    });
    for (const path of options.paths) {
      const interceptor = double.intercept({ path, method: 'GET' });
      if (path !== keysPath && service.metadata === 'down') {
        interceptor.replyWithError(new Error('down')).persist();
        continue;
      }
      interceptor
        .reply(() => {
          const answer =
            path === keysPath ? service.keys : (service.metadata as Answer);
          return {
            statusCode: answer.status,
            data: JSON.stringify(answer.body),
            responseOptions: json,
          };
        })
        .persist();
    }
    service.built.push(options);
    service.doubles.push(double);
    opened.push(double);
    // The transport as the start gets it, which records how it ends.
    const ends = { closed: 0, destroyed: 0 };
    service.ends.push(ends);
    return Object.freeze({
      get: (path: string) => double.transport.get(path),
      close: async () => {
        ends.closed += 1;
        await double.transport.close();
      },
      destroy: async () => {
        ends.destroyed += 1;
        await double.transport.destroy();
      },
    });
  };

// The calls each double of the service saw.
const keyFetches = (service: Service): number =>
  service.doubles
    .flatMap((double) => double.calls())
    .filter((call) => call.path === keysPath).length;

// ChurchTools behind the double knows the account of the server and its
// rights, for ct_whoami, and nothing else.
const ctTransport = (settings: HttpTransportOptions) => {
  const double: MockedHttpTransport = createChurchToolsDouble({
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
      { headers: { 'content-type': 'application/json' } },
    )
    .persist();
  double
    .intercept({ path: '/api/permissions/global', method: 'GET' })
    .reply(200, JSON.stringify({ data: { churchwiki: { view: true } } }), {
      headers: { 'content-type': 'application/json' },
    })
    .persist();
  opened.push(double);
  churchTools.push(double);
  return double.transport;
};

/** A file of bearer tokens with one token that may read. */
const tokensFileWith = (folder: string, token: string): string =>
  privateFile(
    join(folder, 'http-tokens.yaml'),
    serializeBearerTokens([
      {
        name: 'claude-code-office',
        sha256: hashBearerToken(token),
        scopes: ['read'],
        createdAt: '2026-12-01',
        expiresAt: '2027-05-30',
      },
    ]),
  );

// The environment of one installation in the OAuth mode, with or without
// the file of the tokens.
const environmentOf = (
  extra: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> => {
  const folder = privateDir('case');
  return {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: privateFile(
      join(folder, 'ct-token'),
      `${canary.token.value}\n`,
    ),
    ECCLIUM_STATE_DIR: privateDir('state'),
    ECCLIUM_OAUTH_ISSUER: issuerUrl,
    ECCLIUM_OAUTH_RESOURCE: resource,
    ...extra,
  };
};

// One start with a clock the test moves, a process that only records and
// a binding without a port.
const start = (
  environment: Readonly<Record<string, string | undefined>>,
  service: Service,
  probeProxy?: ServeHttpOptions['probeProxy'],
) => {
  const time = { now: startedAt };
  // Frozen down to its function, like the clock of the process: the
  // context of a tool call takes no other.
  const clock = Object.freeze({ now: Object.freeze(() => time.now) });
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
    environment,
    execArgv: [],
    output: createOutput({ writeSync }),
    writeSync,
    clock,
    host,
    createTransport: ctTransport,
    createOAuthTransport: oauthTransportFor(service),
    ...(probeProxy === undefined ? {} : { probeProxy }),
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
  return {
    run,
    bound,
    listened,
    time,
    signalsLeft: () => signals.size,
    text: () => text.join(''),
    notices: () => lines().filter((line) => !line.startsWith('{')),
    logLines: (): readonly Json[] =>
      lines()
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Json),
    stop: async (): Promise<number> => {
      signals.get('SIGTERM')?.();
      return run;
    },
  };
};

// A request of the 2025 era, as claude.ai sends it, with the token in the
// header Authorization, or without one.
const post = (
  app: HttpApp,
  token: string | undefined,
  method: string,
  params: Json = {},
  { path = mcpPath, headers = {} }: { path?: string; headers?: Json } = {},
): Promise<Response> =>
  app.fetch(
    new Request(`http://127.0.0.1:8765${path}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:8765',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        'mcp-protocol-version': '2025-11-25',
        ...(headers as Record<string, string>),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
    }),
    { localPort: 8765 },
  );

// The list of tools, with a token or without one.
const listTools = (
  app: HttpApp,
  token: string | undefined,
): Promise<Response> => post(app, token, 'tools/list');

// A GET without a sign-in, as a client asks for the metadata.
const getPath = (app: HttpApp, path: string): Promise<Response> =>
  app.fetch(
    new Request(`http://127.0.0.1:8765${path}`, {
      method: 'GET',
      headers: { host: '127.0.0.1:8765' },
    }),
    { localPort: 8765 },
  );

// Where the metadata of the protected resource of this server stand.
const metadataUrl =
  'http://127.0.0.1:8765/.well-known/oauth-protected-resource/mcp';
const resourcePaths = [
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource',
];

// The names of the tools a token sees.
const toolNames = async (
  app: HttpApp,
  token: string,
): Promise<readonly string[]> => {
  const listed = (await (await listTools(app, token)).json()) as {
    result: { tools: { name: string }[] };
  };
  return listed.result.tools.map((tool) => tool.name);
};

const statusesOf = async (
  app: HttpApp,
  tokens: readonly string[],
): Promise<number[]> => {
  const seen: number[] = [];
  for (const token of tokens) seen.push((await listTools(app, token)).status);
  return seen;
};

// The neutral subject of the test person and its actor in the audit.
const subject = '0a6c3e1f-2b4d-4e8f-9a1b-3c5d7e9f1a2b';
const oauthActor = `oauth:${subject}`;

// A token of the test issuer for this server, valid for two hours from the
// start.
const tokenOf = (
  issuer: TestIssuer,
  claims: Readonly<Record<string, unknown>> = {},
): string =>
  issuer.sign({
    iss: issuerUrl,
    aud: resource,
    sub: subject,
    scope: 'openid ecclium:read',
    iat: Math.floor(startedAt / 1000),
    exp: Math.floor(startedAt / 1000) + 2 * 60 * 60,
    ...claims,
  });

const authLines = (session: ReturnType<typeof start>): readonly Json[] =>
  session.logLines().filter((line) => line['type'] === 'auth');

describe('ecclium serve-http in the OAuth mode', () => {
  it('reads the keys on the one other origin the operator allowed (ADR 0074)', async () => {
    const issuer = createTestIssuer('ES256');
    const service = serviceWith(issuer.jwks);
    service.metadata = {
      status: 200,
      body: {
        issuer: issuerUrl,
        jwks_uri: `https://keys.example.net${keysPath}`,
      },
    };
    const session = start(
      environmentOf({ ECCLIUM_OAUTH_KEYS_ORIGIN: 'https://keys.example.net' }),
      service,
    );
    await session.bound;
    expect(service.built.map(({ origin }) => origin)).toEqual([
      issuerOrigin,
      'https://keys.example.net',
    ]);
    expect(keyFetches(service)).toBe(1);
    await expect(session.stop()).resolves.toBe(exitCodes.terminated);
  });

  it('starts with the issuer and the address alone, says so in numbers and signs a JWT in', async () => {
    const issuer = createTestIssuer('ES256');
    const service = serviceWith(issuer.jwks);
    const session = start(environmentOf(), service);
    const app = await session.bound;
    // The metadata come from the first place, through a transport with
    // their places alone; the keys through one with the path of jwks_uri.
    expect(
      service.built.map(({ origin, paths, proxy }) => ({
        origin,
        paths,
        proxy,
      })),
    ).toEqual([
      { origin: issuerOrigin, paths: metadataPaths, proxy: undefined },
      { origin: issuerOrigin, paths: [keysPath], proxy: undefined },
    ]);
    expect(
      service.doubles[0]?.calls().map(({ method, path }) => [method, path]),
    ).toEqual([['GET', metadataPaths[0]]]);
    expect(keyFetches(service)).toBe(1);
    // The transport of the metadata ends with the start, the one of the
    // keys lives with the server.
    expect(service.ends).toEqual([
      { closed: 0, destroyed: 1 },
      { closed: 0, destroyed: 0 },
    ]);
    expect(session.notices()).toContain(oauthText(1, false));

    const response = await listTools(app, tokenOf(issuer));
    expect(response.status).toBe(200);
    const listed = (await response.json()) as {
      result: { tools: { name: string }[] };
    };
    expect(listed.result.tools.map((tool) => tool.name)).toContain('ct_whoami');
    // The line of the binding comes once the binding has returned.
    expect(session.notices()).toContain(
      listeningText(
        { address: '127.0.0.1', port: 8765 },
        { bearer: false, oauth: true },
      ),
    );
    // Neither the notices nor the log name the issuer or the address of
    // the keys.
    expect(session.text()).not.toMatch(named);
    expect(session.listened[0]?.metrics.render(undefined)).toContain(
      'ecclium_http_oauth_key_fetches_total{outcome="fetched"} 1',
    );
    await expect(session.stop()).resolves.toBe(exitCodes.terminated);
    expect(service.ends[1]).toEqual({ closed: 1, destroyed: 0 });
  });

  it.each([
    [
      'the service does not answer',
      (service: Service) => {
        service.metadata = 'down';
      },
      exitCodes.unavailable,
      oauthMetadataText('unreachable'),
    ],
    [
      'no place has the metadata',
      (service: Service) => {
        service.metadata = { status: 404, body: {} };
      },
      exitCodes.unavailable,
      oauthMetadataText('missing'),
    ],
    [
      'the metadata name another issuer',
      (service: Service) => {
        service.metadata = {
          status: 200,
          body: {
            issuer: 'https://auth.example.net/realms/other',
            jwks_uri: `${issuerOrigin}${keysPath}`,
          },
        };
      },
      exitCodes.invalidConfig,
      oauthMetadataText('issuer'),
    ],
    [
      'the keys cannot be fetched',
      (service: Service) => {
        service.keys = { status: 500, body: {} };
      },
      exitCodes.unavailable,
      oauthKeysText('unreachable'),
    ],
    [
      'no key fits the algorithms',
      (service: Service) => {
        service.keys = { status: 200, body: createTestIssuer('RS256').jwks };
      },
      exitCodes.invalidConfig,
      oauthKeysText('none'),
    ],
    [
      'the metadata are no JSON object',
      (service: Service) => {
        service.metadata = { status: 200, body: 'metadata' };
      },
      exitCodes.invalidConfig,
      oauthMetadataText('form'),
    ],
    [
      'the address of the keys has no https',
      (service: Service) => {
        service.metadata = {
          status: 200,
          body: {
            issuer: issuerUrl,
            jwks_uri: `http://auth.example.net${keysPath}`,
          },
        };
      },
      exitCodes.invalidConfig,
      oauthMetadataText('keys_address'),
    ],
    [
      'the keys lie on another origin than the issuer',
      (service: Service) => {
        service.metadata = {
          status: 200,
          body: {
            issuer: issuerUrl,
            jwks_uri: `https://keys.example.net${keysPath}`,
          },
        };
      },
      exitCodes.invalidConfig,
      oauthMetadataText('keys_origin'),
    ],
    [
      'the keys are no set of keys',
      (service: Service) => {
        service.keys = { status: 200, body: ['key'] };
      },
      exitCodes.invalidConfig,
      oauthKeysText('form'),
    ],
  ] as const)(
    'does not start when %s, with its code and text, binds nothing and closes what it opened',
    async (_, breakIt, code, notice) => {
      const service = serviceWith(createTestIssuer('ES256').jwks);
      breakIt(service);
      const session = start(environmentOf(), service);
      await expect(session.run).resolves.toBe(code);
      expect(session.listened).toEqual([]);
      expect(session.notices()).toContain(notice);
      expect(session.text()).not.toMatch(named);
      // Every transport it built is gone, and so are the audit file and
      // the listeners of the signals.
      for (const ends of service.ends) expect(ends.destroyed).toBe(1);
      expect(
        session
          .logLines()
          .filter((line) => line['event'] === 'audit_file_closed'),
      ).toHaveLength(1);
      expect(session.signalsLeft()).toBe(0);
    },
  );

  it.each([
    [1, oauthMetadataText('internal')],
    [2, oauthKeysText('internal')],
  ] as const)(
    'ends with 70 when building transport %i throws, and closes what it opened',
    async (call, notice) => {
      const service = serviceWith(createTestIssuer('ES256').jwks);
      service.throwOnCall = call;
      const session = start(environmentOf(), service);
      await expect(session.run).resolves.toBe(exitCodes.internal);
      expect(session.listened).toEqual([]);
      expect(session.notices()).toContain(notice);
      expect(service.ends).toEqual(
        call === 1 ? [] : [{ closed: 0, destroyed: 1 }],
      );
      expect(session.signalsLeft()).toBe(0);
    },
  );

  it('reads metadata and keys through the proxy of the configuration', async () => {
    const proxy = 'http://egress:3128';
    const issuer = createTestIssuer('ES256');
    const service = serviceWith(issuer.jwks);
    const probed: unknown[] = [];
    const session = start(
      environmentOf({ ECCLIUM_EGRESS_PROXY: proxy }),
      service,
      (options) => {
        probed.push(options.proxy);
        return Promise.resolve({ ok: true });
      },
    );
    await session.bound;
    expect(probed).toEqual([proxy]);
    expect(service.built.map((options) => options.proxy)).toEqual([
      proxy,
      proxy,
    ]);
    await session.stop();
  });

  it('does not start over HTTP with a value of the mode but neither the issuer nor the file of the tokens', async () => {
    const service = serviceWith(createTestIssuer('ES256').jwks);
    const session = start(
      environmentOf({ ECCLIUM_OAUTH_ISSUER: undefined }),
      service,
    );
    await expect(session.run).resolves.toBe(exitCodes.invalidConfig);
    expect(session.listened).toEqual([]);
    expect(service.built).toEqual([]);
    expect(session.notices()).toEqual(
      expect.arrayContaining([
        problemText({
          code: 'http_sign_in_required',
          variable: 'ECCLIUM_HTTP_TOKENS_FILE',
        }),
        problemText({
          code: 'oauth_issuer_required',
          variable: 'ECCLIUM_OAUTH_RESOURCE',
        }),
      ]),
    );
  });

  it('takes a new key after a rotation and fetches for an unknown key at most once in five minutes', async () => {
    const first = createTestIssuer('ES256', 'key-1');
    const second = createTestIssuer('ES256', 'key-2');
    const service = serviceWith(first.jwks);
    const session = start(environmentOf(), service);
    const app = await session.bound;
    // The service rotates: both keys from now on.
    service.keys = {
      status: 200,
      body: { keys: [first.jwk, second.jwk] },
    };
    session.time.now = startedAt + minute;
    expect(await statusesOf(app, [tokenOf(first)])).toEqual([200]);
    // Within five minutes of the last fetch a key the server does not know
    // fetches nothing, however many tokens name it.
    expect(
      await statusesOf(app, [
        tokenOf(second),
        tokenOf(second),
        tokenOf(second),
      ]),
    ).toEqual([401, 401, 401]);
    expect(keyFetches(service)).toBe(1);
    // A millisecond before five minutes still nothing.
    session.time.now = startedAt + 5 * minute - 1;
    expect(await statusesOf(app, [tokenOf(second)])).toEqual([401]);
    expect(keyFetches(service)).toBe(1);
    // Five minutes after the start of the last fetch, one fetch takes it.
    session.time.now = startedAt + 5 * minute;
    expect(
      await statusesOf(app, [tokenOf(second), tokenOf(second), tokenOf(first)]),
    ).toEqual([200, 200, 200]);
    expect(keyFetches(service)).toBe(2);
    // An unknown key right after waits for the next five minutes again.
    const third = createTestIssuer('ES256', 'key-3');
    session.time.now = startedAt + 10 * minute - 1;
    expect(await statusesOf(app, [tokenOf(third), tokenOf(third)])).toEqual([
      401, 401,
    ]);
    expect(keyFetches(service)).toBe(2);
    await session.stop();
  });

  it('answers a JWT with 503 after an hour without a fetch that worked, never 429, while a bearer token still works', async () => {
    const issuer = createTestIssuer('ES256');
    const service = serviceWith(issuer.jwks);
    const bearer = createBearerToken();
    const environment = environmentOf();
    const session = start(
      {
        ...environment,
        ECCLIUM_HTTP_TOKENS_FILE: tokensFileWith(privateDir('tokens'), bearer),
      },
      service,
    );
    const app = await session.bound;
    expect(session.notices()).toContain(oauthText(1, true));
    // The service goes down; the keys hold for the rest of their hour.
    service.keys = { status: 503, body: {} };
    session.time.now = startedAt + 59 * minute;
    expect(await statusesOf(app, [tokenOf(issuer)])).toEqual([200]);
    expect(session.notices()).toContain(
      listeningText(
        { address: '127.0.0.1', port: 8765 },
        { bearer: true, oauth: true },
      ),
    );
    // Past the hour every JWT gets 503, also past the limit of failed
    // sign-ins of the address, and none counts or stands in the audit.
    session.time.now = startedAt + 61 * minute;
    const tokens = Array.from({ length: 12 }, () => tokenOf(issuer));
    const response = await listTools(app, tokens[0] ?? '');
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('www-authenticate')).toBeNull();
    expect(await statusesOf(app, tokens.slice(1))).toEqual(
      new Array<number>(11).fill(503),
    );
    expect(authLines(session)).toEqual([]);
    // A bearer token goes on.
    expect(await statusesOf(app, [bearer])).toEqual([200]);
    // One fetch failed; the pause of 30 seconds held every other request.
    expect(keyFetches(service)).toBe(2);
    // Back up, after the pause, the next JWT fetches and passes.
    service.keys = { status: 200, body: issuer.jwks };
    session.time.now = startedAt + 61 * minute + 31_000;
    expect(await statusesOf(app, [tokenOf(issuer)])).toEqual([200]);
    expect(keyFetches(service)).toBe(3);
    const metrics = session.listened[0]?.metrics.render(undefined) ?? '';
    expect(metrics).toContain(
      'ecclium_http_oauth_key_fetches_total{outcome="fetched"} 2',
    );
    expect(metrics).toContain(
      'ecclium_http_oauth_key_fetches_total{outcome="failed"} 1',
    );
    expect(metrics).toContain(
      'ecclium_http_sign_ins_refused_total{reason="keys"} 12',
    );
    expect(
      session
        .logLines()
        .filter((line) => line['event'] === 'oauth_keys_not_fetched'),
    ).toHaveLength(1);
    await session.stop();
  });

  it('refuses a bearer token without the file of the tokens with a counted reason and a line in the audit', async () => {
    const issuer = createTestIssuer('ES256');
    const session = start(environmentOf(), serviceWith(issuer.jwks));
    const app = await session.bound;
    const bearer = createBearerToken();
    expect(await statusesOf(app, [bearer, 'ecclium_mcp_short'])).toEqual([
      401, 401,
    ]);
    expect(authLines(session)).toMatchObject([
      { outcome: 'denied', authReason: 'unknown' },
      { outcome: 'denied', authReason: 'form' },
    ]);
    // It counts against the address: the eleventh failure gets 429.
    expect(
      await statusesOf(
        app,
        Array.from({ length: 9 }, () => createBearerToken()),
      ),
    ).toEqual([...new Array<number>(8).fill(401), 429]);
    // A valid JWT still passes from that address.
    expect(await statusesOf(app, [tokenOf(issuer)])).toEqual([200]);
    expect(session.text()).not.toContain(bearer);
    await session.stop();
  });

  it('refuses a JWT at a server without the OAuth mode with a counted reason', async () => {
    const issuer = createTestIssuer('ES256');
    const bearer = createBearerToken();
    const service = serviceWith(issuer.jwks);
    const session = start(
      {
        ...environmentOf({
          ECCLIUM_OAUTH_ISSUER: undefined,
          ECCLIUM_OAUTH_RESOURCE: undefined,
        }),
        ECCLIUM_HTTP_TOKENS_FILE: tokensFileWith(privateDir('tokens'), bearer),
      },
      service,
    );
    const app = await session.bound;
    expect(service.built).toEqual([]);
    expect(await statusesOf(app, [tokenOf(issuer), bearer])).toEqual([
      401, 200,
    ]);
    expect(authLines(session)).toMatchObject([
      { outcome: 'denied', authReason: 'form' },
    ]);
    expect(session.listened[0]?.metrics.render(undefined)).toContain(
      'ecclium_http_oauth_key_fetches_total{outcome="fetched"} 0',
    );
    // Without the OAuth mode there are no metadata, and a 401 names none.
    for (const path of resourcePaths) {
      expect((await getPath(app, path)).status).toBe(404);
    }
    expect(
      (await listTools(app, undefined)).headers.get('www-authenticate'),
    ).toBe('Bearer realm="ecclium"');
    await session.stop();
  });

  it('serves the metadata of the protected resource without a sign-in and points every 401 to them', async () => {
    const issuer = createTestIssuer('ES256');
    const session = start(environmentOf(), serviceWith(issuer.jwks));
    const app = await session.bound;
    // Lines of the log before the metadata: reading them writes none.
    const before = session.logLines().length;
    for (const path of resourcePaths) {
      const response = await getPath(app, path);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        resource,
        authorization_servers: [issuerUrl],
        scopes_supported: ['ecclium:read'],
        bearer_methods_supported: ['header'],
      });
    }
    expect(session.logLines()).toHaveLength(before);
    expect(session.listened[0]?.metrics.render(undefined)).not.toMatch(
      /ecclium_http_sign_ins_refused_total\{reason="[a-z_]+"\} [1-9]/,
    );
    // Without a token, with a JWT for another server and with a bearer
    // token the server does not know: the same pointer each time.
    const challenges: (string | null)[] = [];
    for (const token of [
      undefined,
      tokenOf(issuer, { aud: 'https://mcp.example.net/mcp' }),
      createBearerToken(),
    ]) {
      const response = await listTools(app, token);
      expect(response.status).toBe(401);
      challenges.push(response.headers.get('www-authenticate'));
    }
    expect(challenges).toEqual([
      `Bearer realm="ecclium", resource_metadata="${metadataUrl}", scope="ecclium:read"`,
      `Bearer realm="ecclium", error="invalid_token", resource_metadata="${metadataUrl}", scope="ecclium:read"`,
      `Bearer realm="ecclium", error="invalid_token", resource_metadata="${metadataUrl}", scope="ecclium:read"`,
    ]);
    // The metadata were read without a line in the log and without the
    // checks of the sign-in, so the audit holds the two refused tokens
    // only.
    expect(authLines(session)).toHaveLength(2);
    await session.stop();
  });

  it.each(['http://localhost:8765/mcp', 'http://[::1]:8765/mcp'])(
    'starts with the address %s on loopback and names it in the metadata',
    async (address) => {
      const issuer = createTestIssuer('ES256');
      const session = start(
        environmentOf({ ECCLIUM_OAUTH_RESOURCE: address }),
        serviceWith(issuer.jwks),
      );
      const app = await session.bound;
      const document = (await (
        await getPath(app, resourcePaths[0] ?? '')
      ).json()) as Json;
      expect(document['resource']).toBe(address);
      await expect(session.stop()).resolves.toBe(exitCodes.terminated);
    },
  );

  it('counts a refused JWT by its reason with a line in the audit and limits it by address, while one only past its time neither counts nor stands there', async () => {
    const issuer = createTestIssuer('ES256');
    const session = start(environmentOf(), serviceWith(issuer.jwks));
    const app = await session.bound;
    const otherServer = tokenOf(issuer, { aud: 'https://mcp.example.net/mcp' });
    const otherIssuer = tokenOf(issuer, {
      iss: 'https://auth.example.net/realms/other',
    });
    expect(await statusesOf(app, [otherServer, otherIssuer])).toEqual([
      401, 401,
    ]);
    expect(authLines(session)).toMatchObject([
      {
        outcome: 'denied',
        authReason: 'audience',
        actor: { id: 'unauthenticated' },
      },
      {
        outcome: 'denied',
        authReason: 'issuer',
        actor: { id: 'unauthenticated' },
      },
    ]);
    // Twelve tokens past their time by two minutes: 401 each, also past
    // the limit of the address, no line and no count against it.
    const past = Math.floor(startedAt / 1000) - 120;
    const expired = Array.from({ length: 12 }, () =>
      tokenOf(issuer, { iat: past - 300, exp: past }),
    );
    expect(await statusesOf(app, expired)).toEqual(
      new Array<number>(12).fill(401),
    );
    expect(authLines(session)).toHaveLength(2);
    // The address had two counted failures; the eleventh gets 429.
    expect(
      await statusesOf(
        app,
        Array.from({ length: 9 }, () => otherServer),
      ),
    ).toEqual([...new Array<number>(8).fill(401), 429]);
    expect(authLines(session)).toHaveLength(10);
    // A valid JWT still passes from that address.
    expect(await statusesOf(app, [tokenOf(issuer)])).toEqual([200]);
    const metrics = session.listened[0]?.metrics.render(undefined) ?? '';
    expect(metrics).toContain(
      'ecclium_http_sign_ins_refused_total{reason="jwt_expired"} 12',
    );
    // No token and no value of a claim reaches the log or the audit.
    for (const token of [otherServer, otherIssuer, ...expired]) {
      expect(session.text()).not.toContain(token);
    }
    expect(session.text()).not.toContain(subject);
    await session.stop();
  });

  // Every point of the check list at the real start, so that the values
  // the configuration gives the check are proven by a refusal, not only by
  // the good case (ADR 0074).
  it('refuses a JWT at the start for each point of the check list by its reason, while the same claims pass as an access token', async () => {
    const issuer = createTestIssuer('ES256');
    const session = start(environmentOf(), serviceWith(issuer.jwks));
    const app = await session.bound;
    const now = Math.floor(startedAt / 1000);
    const claims = {
      iss: issuerUrl,
      aud: resource,
      sub: subject,
      scope: 'openid ecclium:read',
      iat: now,
      exp: now + 2 * 60 * 60,
    };
    const header = { typ: 'at+jwt', kid: issuer.kid };
    const cases: readonly (readonly [string, string])[] = [
      // ECCLIUM_OAUTH_ALLOW_JWT_TYP is false by default.
      ['type', issuer.sign(claims, { typ: 'JWT' })],
      ['type', issuer.sign(claims, { typ: undefined })],
      // ECCLIUM_OAUTH_ALGORITHMS is ES256 and EdDSA by default.
      ['algorithm', createTestIssuer('RS256', issuer.kid).sign(claims)],
      // An unsigned token fails already on its form, with a signature on
      // its algorithm.
      [
        'form',
        compactJwt({ alg: 'none', ...header }, claims, new Uint8Array()),
      ],
      [
        'algorithm',
        compactJwt({ alg: 'none', ...header }, claims, new Uint8Array([1])),
      ],
      [
        'algorithm',
        signHmacJwt(
          { alg: 'HS256', ...header },
          claims,
          JSON.stringify(issuer.jwk),
        ),
      ],
      ['signature', createTestIssuer('ES256', issuer.kid).sign(claims)],
      ['not_yet_valid', tokenOf(issuer, { nbf: now + 60 * 60 })],
      ['subject', tokenOf(issuer, { sub: 'max.mustermann@example.org' })],
      ['scope', tokenOf(issuer, { scope: 'openid profile email' })],
    ];
    expect(
      await statusesOf(
        app,
        cases.map(([, token]) => token),
      ),
    ).toEqual(new Array<number>(cases.length).fill(401));
    expect(authLines(session).map((line) => line['authReason'])).toEqual(
      cases.map(([reason]) => reason),
    );
    expect(await statusesOf(app, [issuer.sign(claims)])).toEqual([200]);
    for (const [, token] of cases) {
      expect(session.text()).not.toContain(token);
    }
    expect(session.text()).not.toContain('max.mustermann');
    await session.stop();
  });

  it('takes the type JWT, the algorithms and the names of the scopes from the configuration', async () => {
    const issuer = createTestIssuer('RS256');
    const session = start(
      environmentOf({
        ECCLIUM_OAUTH_ALLOW_JWT_TYP: 'true',
        ECCLIUM_OAUTH_ALGORITHMS: 'RS256',
        ECCLIUM_OAUTH_SCOPE_READ: 'gemeinde:lesen',
      }),
      serviceWith(issuer.jwks),
    );
    const app = await session.bound;
    const now = Math.floor(startedAt / 1000);
    const reading = {
      iss: issuerUrl,
      aud: resource,
      sub: subject,
      scope: 'openid gemeinde:lesen',
      iat: now,
      exp: now + 2 * 60 * 60,
    };
    expect(
      await statusesOf(app, [
        issuer.sign(reading),
        issuer.sign(reading, { typ: 'JWT' }),
        // The default name of the scope to read no longer counts.
        tokenOf(issuer),
        // ES256 is no longer among the algorithms.
        createTestIssuer('ES256', issuer.kid).sign(reading),
      ]),
    ).toEqual([200, 200, 401, 401]);
    expect(authLines(session).map((line) => line['authReason'])).toEqual([
      'scope',
      'algorithm',
    ]);
    await session.stop();
  });

  it('shows a JWT with the scope to read no write tool and answers a write tool with 403, the scope of the sign-in service and the actor oauth in the audit', async () => {
    const issuer = createTestIssuer('ES256');
    const folder = privateDir('write');
    const session = start(
      environmentOf({
        ECCLIUM_READ_ONLY: 'false',
        ECCLIUM_TOOLSETS: 'wiki',
        // Names of the scopes other than the defaults, so that the test shows
        // they come from the configuration.
        ECCLIUM_OAUTH_SCOPE_READ: 'gemeinde:lesen',
        ECCLIUM_OAUTH_SCOPE_WRITE: 'gemeinde:schreiben',
        ECCLIUM_KEYS_DIR: privateDir('keys'),
        ECCLIUM_KILL_SWITCH_DIR: privateDir('stop'),
        // A key made from a seed instead of written out, so that no secret
        // scanner reads it as a leaked one.
        ECCLIUM_MARKER_KEY_FILE: privateFile(
          join(folder, 'marker-key'),
          `${createHash('sha256').update('serve-oauth').digest('hex')}\n`,
        ),
        ECCLIUM_POLICY_FILE: privateFile(
          join(folder, 'policy.json'),
          JSON.stringify({
            schema: 'policy.v1',
            interactive: { inquiriesTo: 'Sekretariat' },
          }),
        ),
      }),
      serviceWith(issuer.jwks),
    );
    const app = await session.bound;
    const writeTool = 'ct_wiki_page_append_section';
    // A server with a write tool names the scope for write in its metadata
    // and asks for both scopes in a 401.
    const document = (await (
      await getPath(app, resourcePaths[0] ?? '')
    ).json()) as Json;
    expect(document['scopes_supported']).toEqual([
      'gemeinde:lesen',
      'gemeinde:schreiben',
    ]);
    expect(
      (await listTools(app, undefined)).headers.get('www-authenticate'),
    ).toBe(
      `Bearer realm="ecclium", resource_metadata="${metadataUrl}", scope="gemeinde:lesen gemeinde:schreiben"`,
    );
    const reading = tokenOf(issuer, { scope: 'openid gemeinde:lesen' });
    const writing = tokenOf(issuer, { scope: 'openid gemeinde:schreiben' });
    expect(await toolNames(app, reading)).not.toContain(writeTool);
    expect(await toolNames(app, writing)).toContain(writeTool);
    const refused = await post(app, reading, 'tools/call', {
      name: writeTool,
      arguments: {
        categoryId: 7,
        guid: '00000000-0000-4000-8000-0000000000d1',
        section: 'Nur lesend',
        baseVersion: 3,
      },
    });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('www-authenticate')).toBe(
      `Bearer realm="ecclium", error="insufficient_scope", scope="gemeinde:schreiben", resource_metadata="${metadataUrl}"`,
    );
    // The pipeline refused the call of the signed-in actor and holds it in
    // the audit; it is no failed sign-in.
    const calls = session
      .logLines()
      .filter((line) => line['type'] === 'tool_call');
    expect(calls.at(-1)).toMatchObject({
      actor: { kind: 'user', id: oauthActor },
      tool: writeTool,
      errorCode: 'permission',
    });
    expect(authLines(session)).toEqual([]);
    await session.stop();
  });

  it('sends ChurchTools only the token of the service account, never the token of a client (ADR 0037)', async () => {
    const issuer = createTestIssuer('ES256');
    const bearer = createBearerToken();
    const session = start(
      {
        ...environmentOf(),
        ECCLIUM_HTTP_TOKENS_FILE: tokensFileWith(privateDir('tokens'), bearer),
      },
      serviceWith(issuer.jwks),
    );
    const app = await session.bound;
    const jwt = tokenOf(issuer);
    for (const token of [jwt, bearer]) {
      const response = await post(app, token, 'tools/call', {
        name: 'ct_whoami',
        arguments: {},
      });
      expect(response.status).toBe(200);
    }
    const calls = churchTools.flatMap((double) => double.calls());
    expect(calls.map((call) => call.path)).toContain('/api/whoami');
    for (const call of calls) {
      expect(call.headers['authorization']).toBe(`Login ${canary.token.value}`);
      const sent = JSON.stringify(call);
      expect(sent).not.toContain(jwt);
      expect(sent).not.toContain(bearer);
    }
    await session.stop();
  });

  it('takes neither the tenant nor the mode from a header, the query or _meta of a request with a JWT', async () => {
    const issuer = createTestIssuer('ES256');
    const session = start(environmentOf(), serviceWith(issuer.jwks));
    const app = await session.bound;
    const response = await post(
      app,
      tokenOf(issuer),
      'tools/call',
      {
        name: 'ct_whoami',
        arguments: {},
        _meta: { tenantId: 'other-tenant', mode: 'unattended' },
      },
      {
        path: `${mcpPath}?tenant=other-tenant&mode=unattended`,
        headers: {
          'x-ecclium-tenant': 'other-tenant',
          'x-ecclium-mode': 'unattended',
          'x-tenant-id': 'other-tenant',
        },
      },
    );
    expect(response.status).toBe(200);
    const calls = session
      .logLines()
      .filter((line) => line['type'] === 'tool_call');
    expect(calls).toEqual([
      expect.objectContaining({
        tenantId: 'default',
        mode: 'interactive',
        actor: {
          kind: 'user',
          id: oauthActor,
        },
        tool: 'ct_whoami',
        outcome: 'ok',
      }),
    ]);
    await session.stop();
  });
});
