import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createBearerSignIn,
  createBearerToken,
  createToolCatalog,
  hashBearerToken,
  parseTrustedProxies,
  serializeBearerTokens,
  type SignInRefusal,
  signInRefusals,
  type SignInResult,
  type ToolOutcome,
  type ToolPipeline,
  type ToolRequest,
} from '@ecclium/mcp-churchtools-core';
import type {
  Identity,
  LogFields,
  Logger,
  TenantResolver,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  examplePlugin,
  makeCanary,
  redactedOutcome,
} from '@ecclium/mcp-churchtools-testkit';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { maxHttpBodyDepth, nestsTooDeep } from './body.js';
import {
  type AllowedHost,
  createHttpApp,
  createHttpMetrics,
  createHttpRateLimits,
  createHttpReadiness,
  healthPath,
  type HttpApp,
  type HttpAppOptions,
  type HttpConnection,
  maxHttpBodyBytes,
  mcpPath,
  readyPath,
} from './index.js';
import { withoutCors } from './app.js';
import { asJsonWhenSingle, onlyMessageOf } from './stream.js';

// Drives the server over HTTP in process, through its function fetch,
// without a socket (ADR 0073). The test plays the client in raw JSON-RPC.
// The pipeline is a stand-in that records what each call brought along:
// what runs behind the mount is the subject of its own tests.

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

const open: HttpApp[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((app) => app.close()));
});

const catalog = createToolCatalog({
  core: examplePlugin,
  plugins: [],
  readOnly: true,
  toolsets: new Set(['wiki'] as const),
});

const done: ToolOutcome = redactedOutcome({ email: 'm***@example.org' });

interface Logged {
  readonly level: string;
  readonly event: string;
  readonly fields: LogFields | undefined;
}

const recordingLogger = (events: Logged[]): Logger => {
  const level =
    (name: string) =>
    (event: string, fields?: LogFields): void => {
      events.push({ level: name, event, fields });
    };
  return {
    debug: level('debug'),
    info: level('info'),
    warn: level('warn'),
    error: level('error'),
  };
};

const identityA: Identity = Object.freeze({
  source: 'bearer',
  subject: 'person-id-1',
  scopes: Object.freeze(['read'] as const),
});
const identityB: Identity = Object.freeze({
  source: 'bearer',
  subject: 'person-id-2',
  scopes: Object.freeze(['read'] as const),
});

// The sign-in of the test: a fixed word per principal. The real check of
// the core has tests of its own and one below; here it only has to tell
// two principals and a stranger apart.
const tokenA = makeCanary('token').value;
const tokenB = 'second-principal';

const signedIn = (identity: Identity): SignInResult =>
  Object.freeze({ ok: true, identity });
const refusedFor = (reason: SignInRefusal): SignInResult =>
  Object.freeze({ ok: false, reason });

// Two principals in two tenants.
const resolver: TenantResolver = Object.freeze({
  resolve: (identity: Identity) =>
    Promise.resolve(
      Object.freeze({
        tenantId: (identity.subject === 'person-id-2'
          ? 'second-tenant'
          : 'demo-tenant') as never,
        actor: Object.freeze({
          kind: 'user',
          id: `bearer:${identity.subject}`,
        }) as never,
      }),
    ),
});

const origin = 'http://127.0.0.1:8787';
// The connection the bridge would hand on: without a list of hosts, the
// port in Host must be this one.
const connection = Object.freeze({ localPort: 8787 });

const setup = (overrides: Partial<HttpAppOptions> = {}) => {
  const events: Logged[] = [];
  // The refused sign-ins the place hands to the composition root for the
  // audit (ADR 0074).
  const refused: unknown[] = [];
  // The signals of the probes of /readyz, and what the next probe says.
  const probes: AbortSignal[] = [];
  const probeSays = { ready: true };
  const metrics = createHttpMetrics();
  const calls: {
    readonly name: string;
    readonly input: unknown;
    readonly request: ToolRequest;
  }[] = [];
  const pipeline: ToolPipeline = {
    undo: () => Promise.resolve({ kind: 'off' }),
    adopt: () => Promise.resolve({ kind: 'off' }),
    reject: () => Promise.resolve({ kind: 'off' }),
    approve: () => Promise.resolve({ kind: 'off' }),
    listQueue: () => Promise.resolve({ kind: 'off' }),
    showQueue: () => Promise.resolve({ kind: 'off' }),
    ready: () => Promise.resolve(false),
    callForRun: () =>
      Promise.resolve({ ok: false, code: 'internal', transient: false }),
    writeForRun: () =>
      Promise.resolve({
        ok: false,
        code: 'internal',
        sent: false,
        transient: false,
      }),
    endRun: () => false,
    call: (name, input, request) => {
      calls.push({ name, input, request });
      return Promise.resolve(done);
    },
  };
  const app = createHttpApp({
    catalog,
    pipeline,
    authenticate: (request) => {
      const header = request.headers.get('authorization');
      return Promise.resolve(
        header === `Bearer ${tokenA}`
          ? signedIn(identityA)
          : header === `Bearer ${tokenB}`
            ? signedIn(identityB)
            : refusedFor(header === null ? 'missing' : 'unknown'),
      );
    },
    resolver,
    mode: 'interactive',
    redaction: 'standard',
    readOnly: true,
    logger: recordingLogger(events),
    version: '0.0.0',
    // Limits no test of the place reaches by chance; the tests of the
    // rate limit hand their own (ADR 0073).
    rateLimits: createHttpRateLimits({
      requestsPerMinute: 10_000,
      failedSignInsPerMinute: 1_000,
      unsignedLinesPerMinute: 10_000,
      clock: { now: () => 0 },
    }),
    recordSignInRefusal: (refusal) => {
      refused.push(refusal);
    },
    // A probe the test sets ready or not and counts; the clock stands, so
    // that one answer holds for the whole test (ADR 0073).
    readiness: createHttpReadiness({
      probe: (signal) => {
        probes.push(signal);
        return Promise.resolve(probeSays.ready);
      },
      clock: { now: () => 0 },
      logger: recordingLogger(events),
    }),
    // The counters of the process; the tests of the counting read them.
    metrics,
    ...overrides,
  });
  open.push(app);
  return { app, events, calls, refused, probes, probeSays, metrics };
};

const envelope = {
  [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
  [CLIENT_INFO_META_KEY]: { name: 'test-client', version: '1.0.0' },
  [CLIENT_CAPABILITIES_META_KEY]: {},
};

interface Sent {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly raw?: string;
}

const send = (
  app: HttpApp,
  body: unknown,
  { method = 'POST', path = mcpPath, headers = {}, raw }: Sent = {},
): Promise<Response> =>
  app.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: {
        host: '127.0.0.1:8787',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${tokenA}`,
        ...headers,
      },
      ...(method === 'GET' || method === 'HEAD'
        ? {}
        : { body: raw ?? JSON.stringify(body) }),
    }),
    connection,
  );

/** A request of the 2026 era with the headers it needs. */
const modern = (
  app: HttpApp,
  method: string,
  params: Json = {},
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> =>
  send(
    app,
    { jsonrpc: '2.0', id: 2, method, params: { ...params, _meta: envelope } },
    {
      headers: {
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
        ...(method === 'tools/call' && typeof params['name'] === 'string'
          ? { 'mcp-name': params['name'] }
          : {}),
        ...headers,
      },
    },
  );

/** A request of the 2025 era, as claude.ai sends it over HTTP. */
const legacy = (
  app: HttpApp,
  method: string,
  params: Json = {},
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> =>
  send(
    app,
    { jsonrpc: '2.0', id: 3, method, params },
    { headers: { 'mcp-protocol-version': '2025-11-25', ...headers } },
  );

const initialize = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'older-client', version: '0.9.0' },
};

const json = async (response: Response): Promise<Json> => {
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  return (await response.json()) as Json;
};

describe('the server over HTTP', () => {
  it('cannot be built without a check of the sign-in', () => {
    expect(() =>
      createHttpApp({
        catalog,
        authenticate: undefined as never,
      } as unknown as HttpAppOptions),
    ).toThrow(TypeError);
  });

  it('refuses a request without a sign-in with 401, before the handler and without reading the body', async () => {
    const { app, events, calls } = setup();
    let read = false;
    for (const authorization of ['', 'Bearer other', `Bearer ${tokenA}x`]) {
      // No buffer: the stream is pulled only when someone reads the body.
      const body = new ReadableStream<Uint8Array>(
        {
          pull: (controller) => {
            read = true;
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const response = await app.fetch(
        new Request(`${origin}${mcpPath}`, {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8787',
            'content-type': 'application/json',
            ...(authorization === '' ? {} : { authorization }),
          },
          body,
          duplex: 'half',
        }),
        connection,
      );
      expect(response.status).toBe(401);
      expect(at(await json(response), 'error', 'message')).toBe(
        'This server needs a valid sign-in.',
      );
    }
    expect(read).toBe(false);
    expect(calls).toEqual([]);
    expect(events.map((event) => event.event)).toEqual([
      'http_auth_refused',
      'http_auth_refused',
      'http_auth_refused',
    ]);
  });

  it('counts a check of the sign-in that rejects as a refusal', async () => {
    const { app } = setup({
      authenticate: () => Promise.reject(new Error('person-id-1')),
    });
    const response = await modern(app, 'tools/list');
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('person-id-1');
  });

  it('refuses a host or an origin that is not allowed with 403 and a fixed sentence, before the sign-in', async () => {
    let asked = 0;
    const { app, events } = setup({
      authenticate: () => {
        asked += 1;
        return Promise.resolve(signedIn(identityA));
      },
    });
    const canary = `CANARY${String(Date.now())}`;
    const host = await send(
      app,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { headers: { host: `${canary}.example.org`, authorization: '' } },
    );
    const origin = await send(
      app,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { headers: { origin: `https://${canary}.example.org` } },
    );
    expect([host.status, origin.status]).toEqual([403, 403]);
    expect(host.headers.get('cache-control')).toBe('no-store');
    expect(at(await json(host), 'error', 'message')).toBe(
      'This server does not answer for this host.',
    );
    expect(at(await json(origin), 'error', 'message')).toBe(
      'This server does not answer requests from this origin.',
    );
    expect(asked).toBe(0);
    expect(events.map((event) => event.event)).toEqual([
      'http_host_refused',
      'http_origin_refused',
    ]);
    expect(JSON.stringify(events)).not.toContain(canary);
  });

  it.each([
    ['null', { ok: true, identity: null }],
    [
      'an identity without scopes',
      { ok: true, identity: { source: 'bearer', subject: 'person-id-1' } },
    ],
    [
      'an identity with an unknown scope',
      {
        ok: true,
        identity: {
          source: 'bearer',
          subject: 'person-id-1',
          scopes: ['admin'],
        },
      },
    ],
    [
      'an empty subject',
      {
        ok: true,
        identity: { source: 'bearer', subject: '', scopes: ['read'] },
      },
    ],
    [
      'an unknown source',
      {
        ok: true,
        identity: {
          source: 'header',
          subject: 'person-id-1',
          scopes: ['read'],
        },
      },
    ],
    [
      'a scope twice',
      {
        ok: true,
        identity: {
          source: 'bearer',
          subject: 'person-id-1',
          scopes: ['write', 'write'],
        },
      },
    ],
    ['an identity alone, without the form of a result', identityA],
    ['no result', undefined],
    ['a result without ok', { identity: identityA }],
    ['ok as text', { ok: 'true', identity: identityA }],
    ['a reason outside the list', { ok: false, reason: 'person-id-1' }],
    ['a refusal without a reason', { ok: false }],
  ])(
    'counts %s from the check of the sign-in as a refusal for the reason failed',
    async (_label, given) => {
      const { app, calls, events } = setup({
        authenticate: () => Promise.resolve(given as unknown as SignInResult),
      });
      const response = await modern(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: {},
      });
      expect(response.status).toBe(401);
      expect(calls).toEqual([]);
      expect(events).toEqual([
        {
          level: 'warn',
          event: 'http_auth_refused',
          fields: { reason: 'failed' },
        },
      ]);
      expect(JSON.stringify(events)).not.toContain('person-id-1');
    },
  );

  it('answers 404 with an empty body on any other path', async () => {
    const { app } = setup();
    const response = await send(app, {}, { path: '/other' });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });
});

describe('the answer to a refused sign-in', () => {
  // A request that presented no token of the scheme Bearer gets the
  // challenge alone, every other one invalid_token as well (RFC 6750).
  const challengeOf = (reason: SignInRefusal): string =>
    reason === 'missing' || reason === 'scheme'
      ? 'Bearer realm="ecclium"'
      : 'Bearer realm="ecclium", error="invalid_token"';

  // Every reason but keys, which gets 503 below (ADR 0074).
  const answeredWith401 = signInRefusals.filter((reason) => reason !== 'keys');

  it.each(answeredWith401)(
    'answers %s with 401, its challenge and the reason in the log line only',
    async (reason) => {
      const { app, events, calls } = setup({
        authenticate: () => Promise.resolve(refusedFor(reason)),
      });
      const response = await modern(app, 'tools/list');
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe(
        challengeOf(reason),
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await json(response)).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: 'This server needs a valid sign-in.' },
      });
      expect(calls).toEqual([]);
      expect(events).toEqual([
        { level: 'warn', event: 'http_auth_refused', fields: { reason } },
      ]);
    },
  );

  it('gives every reason of a request with a token the same status, headers and body', async () => {
    const answers = new Set<string>();
    for (const reason of answeredWith401) {
      if (reason === 'missing' || reason === 'scheme') continue;
      const { app } = setup({
        authenticate: () => Promise.resolve(refusedFor(reason)),
      });
      const response = await modern(app, 'tools/list');
      answers.add(
        JSON.stringify([
          response.status,
          [...response.headers.entries()],
          await response.text(),
        ]),
      );
    }
    expect(answers.size).toBe(1);
  });

  // Without keys the server cannot check a JWT; the client keeps its
  // sign-in and tries again, so that a person need not sign in anew at a
  // sign-in service that may be down as well (ADR 0074).
  it('answers keys with 503 and Retry-After 30, without a challenge and with the reason in the log line', async () => {
    const { app, events, calls, refused, metrics } = setup({
      authenticate: () => Promise.resolve(refusedFor('keys')),
    });
    const response = await modern(app, 'tools/list');
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('www-authenticate')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await json(response)).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message:
          'The server cannot check this sign-in at the moment. Wait the seconds in Retry-After before the next one.',
      },
    });
    expect(calls).toEqual([]);
    expect(refused).toEqual([]);
    expect(events).toEqual([
      { level: 'warn', event: 'http_auth_refused', fields: { reason: 'keys' } },
    ]);
    const text = metrics.render(undefined);
    expect(text).toContain(
      'ecclium_http_sign_ins_refused_total{reason="keys"} 1',
    );
    expect(text).toContain('ecclium_http_requests_total{status="503"} 1');
  });

  it('answers keys with 503 before the body, also for a body over the limit and for GET', async () => {
    const { app } = setup({
      authenticate: () => Promise.resolve(refusedFor('keys')),
    });
    let read = false;
    const large = await app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8787',
          'content-type': 'application/json',
          'content-length': String(maxHttpBodyBytes + 1),
          authorization: 'Bearer jwt',
        },
        body: new ReadableStream<Uint8Array>(
          {
            pull: (controller) => {
              read = true;
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
        duplex: 'half',
      }),
      connection,
    );
    expect(large.status).toBe(503);
    expect(read).toBe(false);
    const get = await app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'GET',
        headers: { host: '127.0.0.1:8787', authorization: 'Bearer jwt' },
      }),
      connection,
    );
    expect(get.status).toBe(503);
  });

  it('logs the reason failed for a check that rejects', async () => {
    const { app, events } = setup({
      authenticate: () => Promise.reject(new Error('person-id-1')),
    });
    const response = await modern(app, 'tools/list');
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer realm="ecclium", error="invalid_token"',
    );
    expect(events).toEqual([
      {
        level: 'warn',
        event: 'http_auth_refused',
        fields: { reason: 'failed' },
      },
    ]);
  });
});

// The line of a failed sign-in in the audit (ADR 0074): the place hands
// each refusal that counts against the address of a client, under its
// limit, to the function of the composition root, and imports no audit.
describe('a refused sign-in for the audit', () => {
  const counted = new Set<SignInRefusal>([
    'form',
    'checksum',
    'unknown',
    'expired',
    'not_yet_valid',
    'algorithm',
    'type',
    'key',
    'signature',
    'issuer',
    'audience',
    'subject',
    'scope',
  ]);
  const named = new Set<SignInRefusal>(['expired', 'not_yet_valid']);

  it.each(signInRefusals)(
    'hands %s on exactly when it counts, with the name of a token found',
    async (reason) => {
      const { app, refused, events } = setup({
        authenticate: () =>
          Promise.resolve(
            Object.freeze({
              ok: false,
              reason,
              ...(named.has(reason) ? { name: 'claude-code-office' } : {}),
            }) as SignInResult,
          ),
      });
      const response = await modern(app, 'tools/list');
      expect(response.status).toBe(reason === 'keys' ? 503 : 401);
      // Frozen, so that the function cannot change what it was handed.
      for (const handed of refused) expect(Object.isFrozen(handed)).toBe(true);
      expect(refused).toEqual(
        counted.has(reason)
          ? [
              named.has(reason)
                ? { reason, name: 'claude-code-office' }
                : { reason },
            ]
          : [],
      );
      // The log names the reason only, never the name of the token.
      expect(events).toEqual([
        { level: 'warn', event: 'http_auth_refused', fields: { reason } },
      ]);
    },
  );

  it('hands on no name of another form and none for a reason that found no entry', async () => {
    for (const [given, handed] of [
      [
        { ok: false, reason: 'expired', name: 'claude-code-office' },
        { reason: 'expired', name: 'claude-code-office' },
      ],
      [
        { ok: false, reason: 'expired', name: 'Max.Mustermann' },
        { reason: 'expired' },
      ],
      [
        { ok: false, reason: 'not_yet_valid', name: 42 },
        { reason: 'not_yet_valid' },
      ],
      [{ ok: false, reason: 'expired', name: 5 }, { reason: 'expired' }],
      [
        { ok: false, reason: 'unknown', name: 'claude-code-office' },
        { reason: 'unknown' },
      ],
    ] as const) {
      const { app, refused } = setup({
        authenticate: () => Promise.resolve(given as unknown as SignInResult),
      });
      expect((await modern(app, 'tools/list')).status).toBe(401);
      expect(refused, JSON.stringify(given)).toEqual([handed]);
    }
  });

  it('hands on nothing for a valid token, a request over its limit or the eleventh failed sign-in of an address', async () => {
    const time = { now: 0 };
    const { app, refused } = setup({
      rateLimits: createHttpRateLimits({
        requestsPerMinute: 1,
        failedSignInsPerMinute: 10,
        clock: { now: () => time.now },
      }),
    });
    const wrong = (remoteAddress: string) =>
      app.fetch(
        new Request(`${origin}${mcpPath}`, {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8787',
            'content-type': 'application/json',
            authorization: 'Bearer wrong',
          },
          body: '{}',
        }),
        { ...connection, remoteAddress },
      );
    expect((await modern(app, 'tools/list')).status).toBe(200);
    expect((await modern(app, 'tools/list')).status).toBe(429);
    expect(refused).toEqual([]);
    for (let count = 0; count < 10; count += 1) {
      expect((await wrong('192.0.2.1')).status).toBe(401);
    }
    expect(refused).toHaveLength(10);
    // Over the limit of the address: 429 and no further line (ADR 0073).
    expect((await wrong('192.0.2.1')).status).toBe(429);
    expect((await wrong('192.0.2.1')).status).toBe(429);
    expect(refused).toHaveLength(10);
    // Counter-check: another address still gives its lines.
    expect((await wrong('192.0.2.2')).status).toBe(401);
    expect(refused).toHaveLength(11);
    expect(JSON.stringify(refused)).not.toContain('192.0.2');
  });

  it('answers the same when the function throws or rejects', async () => {
    const answers = new Set<string>();
    for (const recordSignInRefusal of [
      () => undefined,
      () => {
        throw new Error('person-id-1');
      },
      () => Promise.reject(new Error('person-id-1')),
    ]) {
      const { app } = setup({
        authenticate: () =>
          Promise.resolve(
            Object.freeze({
              ok: false,
              reason: 'expired',
              name: 'claude-code-office',
            }) as SignInResult,
          ),
        recordSignInRefusal,
      });
      const response = await modern(app, 'tools/list');
      answers.add(
        JSON.stringify([
          response.status,
          [...response.headers.entries()],
          await response.text(),
        ]),
      );
    }
    expect(answers.size).toBe(1);
    expect([...answers][0]).not.toContain('person-id-1');
    expect([...answers][0]).not.toContain('claude-code-office');
  });

  it('hands on nothing for a check that rejects or gives something of another form, which counts as failed', async () => {
    for (const authenticate of [
      () => Promise.reject(new Error('person-id-1')),
      () => Promise.resolve({ ok: false } as unknown as SignInResult),
      () => Promise.resolve('unknown' as unknown as SignInResult),
      () =>
        Promise.resolve({
          ok: false,
          reason: 'person-id-1',
        } as unknown as SignInResult),
    ]) {
      const { app, refused, events } = setup({ authenticate });
      expect((await modern(app, 'tools/list')).status).toBe(401);
      expect(refused).toEqual([]);
      expect(events).toEqual([
        {
          level: 'warn',
          event: 'http_auth_refused',
          fields: { reason: 'failed' },
        },
      ]);
    }
  });

  it('cannot be built without the function', () => {
    const options = {
      catalog,
      authenticate: () => Promise.resolve(refusedFor('missing')),
      rateLimits: createHttpRateLimits({
        requestsPerMinute: 1,
        failedSignInsPerMinute: 1,
        clock: { now: () => 0 },
      }),
    };
    for (const recordSignInRefusal of [undefined, {}, 'audit']) {
      expect(() =>
        createHttpApp({
          ...options,
          recordSignInRefusal,
        } as unknown as HttpAppOptions),
      ).toThrow(
        'The server over HTTP needs the function that records a refused sign-in.',
      );
    }
  });
});

describe('the check of the core behind the server', () => {
  // The real check of a static bearer token against a file of tokens in a
  // folder of its own, with a fixed clock (ADR 0074).
  const folder = mkdtempSync(join(tmpdir(), 'ecclium-http-sign-in-'));
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  const clock = Object.freeze({ now: () => Date.UTC(2026, 10, 26, 12) });
  const token = createBearerToken();
  const tokensFile = join(folder, 'tokens.yaml');
  writeFileSync(
    tokensFile,
    serializeBearerTokens([
      {
        name: 'claude-code-office',
        sha256: hashBearerToken(token),
        scopes: ['read'],
        createdAt: '2026-11-26',
        expiresAt: '2026-12-03',
      },
    ]),
    { mode: 0o600 },
  );
  chmodSync(tokensFile, 0o600);
  const signIn = createBearerSignIn({ check: 'strict', tokensFile, clock });

  it('signs a token in and refuses the others with their reasons', async () => {
    const { app, events, calls } = setup({
      authenticate: (request) => signIn(request.headers.get('authorization')),
    });
    const answers = [];
    for (const authorization of [
      `Bearer ${token}`,
      '',
      `Basic ${token}`,
      'Bearer ecclium_mcp_short',
      `Bearer ${createBearerToken()}`,
    ]) {
      const response = await modern(
        app,
        'tools/call',
        { name: 'ct_example_echo', arguments: {} },
        { authorization },
      );
      answers.push([response.status, response.headers.get('www-authenticate')]);
    }
    expect(answers).toEqual([
      [200, null],
      [401, 'Bearer realm="ecclium"'],
      [401, 'Bearer realm="ecclium"'],
      [401, 'Bearer realm="ecclium", error="invalid_token"'],
      [401, 'Bearer realm="ecclium", error="invalid_token"'],
    ]);
    expect(events.map((event) => event.fields)).toEqual([
      { reason: 'missing' },
      { reason: 'scheme' },
      { reason: 'form' },
      { reason: 'unknown' },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.request.scopes).toEqual(['read']);
    expect(JSON.stringify(events)).not.toContain(token);
  });
});

describe('the scope write over HTTP', () => {
  // A catalog with the write tool of the example, as on a server that may
  // write (ADR 0074).
  const writing = createToolCatalog({
    core: examplePlugin,
    plugins: [],
    readOnly: false,
    toolsets: new Set(['wiki'] as const),
  });
  const writeTool = 'ct_example_note_write';
  const writer: Identity = Object.freeze({
    source: 'bearer',
    subject: 'person-id-1',
    scopes: Object.freeze(['read', 'write'] as const),
  });
  const writingSetup = (identity: Identity) =>
    setup({
      catalog: writing,
      readOnly: false,
      authenticate: () => Promise.resolve(signedIn(identity)),
    });
  const insufficient =
    'Bearer realm="ecclium", error="insufficient_scope", scope="write"';

  it('lists the write tools only to a sign-in with the scope write', async () => {
    const names = async (identity: Identity) => {
      const { app } = writingSetup(identity);
      const reply = await json(await modern(app, 'tools/list'));
      return (at(reply, 'result', 'tools') as readonly Json[]).map(
        (tool) => tool['name'],
      );
    };
    expect(await names(identityA)).not.toContain(writeTool);
    expect(await names(writer)).toContain(writeTool);
  });

  it.each([
    ['the 2026 era', modern],
    ['the 2025 era', legacy],
  ])(
    'answers a call of a write tool with a sign-in that may only read with 403 after the pipeline saw it, in %s',
    async (_name, ask) => {
      const { app, calls, events } = writingSetup(identityA);
      const response = await ask(app, 'tools/call', {
        name: writeTool,
        arguments: { note: 'x' },
      });
      expect(response.status).toBe(403);
      expect(response.headers.get('www-authenticate')).toBe(insufficient);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = await json(response);
      expect(at(body, 'error', 'message')).toBe(
        'This sign-in may only read. A write tool needs the scope write.',
      );
      expect(at(body, 'id')).toBe(ask === modern ? 2 : 3);
      // The pipeline got the call with the scopes of the sign-in, so that
      // its gate refuses it and its audit holds it.
      expect(calls.map((call) => [call.name, call.request.scopes])).toEqual([
        [writeTool, ['read']],
      ]);
      expect(events.map((event) => event.event)).toEqual([
        'http_scope_refused',
      ]);
    },
  );

  it('lets a sign-in with the scope write call the write tool', async () => {
    const { app, calls, events } = writingSetup(writer);
    const response = await modern(app, 'tools/call', {
      name: writeTool,
      arguments: { note: 'x' },
    });
    expect(response.status).toBe(200);
    expect(calls[0]?.request.scopes).toEqual(['read', 'write']);
    expect(events).toEqual([]);
  });

  it('refuses a write tool in a list of messages with 400 before the handler, as every list', async () => {
    const { app, calls } = writingSetup(identityA);
    const response = await send(app, [
      { jsonrpc: '2.0', id: 4, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: writeTool, arguments: {} },
      },
    ]);
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('counter-check: a read tool of the same sign-in goes through, and a server that only reads knows no write tool', async () => {
    const { app } = writingSetup(identityA);
    const read = await modern(app, 'tools/call', {
      name: 'ct_example_echo',
      arguments: {},
    });
    expect(read.status).toBe(200);
    // The catalog of a server that only reads holds no write tool, so the
    // call goes to the pipeline as an unknown tool, without 403.
    const { app: reading } = setup();
    const unknown = await modern(reading, 'tools/call', {
      name: writeTool,
      arguments: {},
    });
    expect(unknown.status).toBe(200);
    expect(unknown.headers.get('www-authenticate')).toBeNull();
  });
});

// The OAuth mode in the place ingress (RFC 9728, ADR 0074): the metadata
// of the protected resource without a sign-in, from the configuration
// alone, and the pointer to them in every 401 and in the 403 of a sign-in
// of the OAuth mode.
describe('the OAuth mode over HTTP', () => {
  const oauth = Object.freeze({
    resource: 'https://mcp.example.org/mcp',
    issuer: 'https://login.example.org/realms/demo-tenant',
    scopes: Object.freeze({ read: 'ecclium:read', write: 'ecclium:write' }),
  });
  const metadataUrl =
    'https://mcp.example.org/.well-known/oauth-protected-resource/mcp';
  const paths = [
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-protected-resource',
  ];
  const writing = createToolCatalog({
    core: examplePlugin,
    plugins: [],
    readOnly: false,
    toolsets: new Set(['wiki'] as const),
  });
  const writeTool = 'ct_example_note_write';
  const oauthReader: Identity = Object.freeze({
    source: 'oauth',
    subject: '0a6c3e1f-2b4d-4e8f-9a1b-3c5d7e9f1a2b',
    scopes: Object.freeze(['read'] as const),
  });
  // Every reason but keys, which gets 503 (ADR 0074).
  const refusedWith401 = signInRefusals.filter((reason) => reason !== 'keys');

  // A setup that counts the checks of the sign-in, so that a test can tell
  // that the metadata never reach it.
  const oauthSetup = (overrides: Partial<HttpAppOptions> = {}) => {
    const checks = { count: 0 };
    const built = setup({
      oauth,
      authenticate: (request) => {
        checks.count += 1;
        return Promise.resolve(
          request.headers.get('authorization') === null
            ? refusedFor('missing')
            : refusedFor('signature'),
        );
      },
      ...overrides,
    });
    return { ...built, checks };
  };
  const get = (
    app: HttpApp,
    path: string,
    method = 'GET',
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Response> =>
    app.fetch(
      new Request(`${origin}${path}`, {
        method,
        headers: { host: '127.0.0.1:8787', ...headers },
      }),
      connection,
    );

  it.each(paths)(
    'answers GET of %s without a sign-in with the metadata of the configuration, not to be kept and without CORS',
    async (path) => {
      const { app, events, calls, checks, metrics } = oauthSetup();
      const response = await get(app, path, 'GET', {
        origin: 'http://127.0.0.1:8787',
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(
        [...response.headers.keys()].filter((name) =>
          name.startsWith('access-control-'),
        ),
      ).toEqual([]);
      expect(await response.json()).toEqual({
        resource: 'https://mcp.example.org/mcp',
        authorization_servers: ['https://login.example.org/realms/demo-tenant'],
        scopes_supported: ['ecclium:read'],
        bearer_methods_supported: ['header'],
      });
      // No sign-in, no call, no line in the log; the answer counts.
      expect(checks.count).toBe(0);
      expect(calls).toEqual([]);
      expect(events).toEqual([]);
      expect(metrics.render(undefined)).toContain(
        'ecclium_http_requests_total{status="200"} 1',
      );
    },
  );

  it('answers HEAD of the metadata without a body and every other method or path near them with 404', async () => {
    const { app, checks } = oauthSetup();
    for (const path of paths) {
      const head = await get(app, path, 'HEAD');
      expect(head.status).toBe(200);
      expect(head.headers.get('cache-control')).toBe('no-store');
      expect(head.headers.get('content-type')).toBe('application/json');
      expect(await head.text()).toBe('');
    }
    for (const [method, path] of [
      ['POST', paths[0]],
      ['PUT', paths[1]],
      ['DELETE', paths[0]],
      ['OPTIONS', paths[0]],
      ['GET', `${paths[0] ?? ''}/`],
      ['GET', `${paths[1] ?? ''}/`],
      ['GET', '/.well-known/oauth-protected-resource/other'],
      ['GET', '/.well-known/oauth-authorization-server'],
      ['GET', '/.well-known/openid-configuration'],
    ] as const) {
      expect([
        method,
        path,
        (await get(app, path ?? '', method)).status,
      ]).toEqual([method, path, 404]);
    }
    expect(checks.count).toBe(0);
  });

  it.each(paths)(
    'keeps %s behind the checks of Host and Origin, for GET and HEAD',
    async (path) => {
      const { app, checks } = oauthSetup();
      for (const method of ['GET', 'HEAD']) {
        expect(
          (await get(app, path, method, { host: 'mcp.example.org' })).status,
        ).toBe(403);
        expect(
          (
            await get(app, path, method, {
              origin: 'https://attacker.example.net',
            })
          ).status,
        ).toBe(403);
      }
      expect(checks.count).toBe(0);
    },
  );

  it('counter-check: without the OAuth mode both paths of the metadata end with 404', async () => {
    const { app } = setup();
    for (const path of paths) {
      expect((await get(app, path)).status).toBe(404);
    }
  });

  it('names the scope for write in the metadata and the 401 only when the catalog has a write tool', async () => {
    const { app } = oauthSetup({ catalog: writing, readOnly: false });
    const document = (await (await get(app, paths[1] ?? '')).json()) as Json;
    expect(document['scopes_supported']).toEqual([
      'ecclium:read',
      'ecclium:write',
    ]);
    const refused = await get(app, mcpPath);
    expect(refused.status).toBe(401);
    expect(refused.headers.get('www-authenticate')).toBe(
      `Bearer realm="ecclium", resource_metadata="${metadataUrl}", scope="ecclium:read ecclium:write"`,
    );
    // With a token the error comes first, then the pointer and the scopes.
    const withToken = await modern(app, 'tools/list');
    expect(withToken.status).toBe(401);
    expect(withToken.headers.get('www-authenticate')).toBe(
      'Bearer realm="ecclium", error="invalid_token", resource_metadata="https://mcp.example.org/.well-known/oauth-protected-resource/mcp", scope="ecclium:read ecclium:write"',
    );
  });

  it.each(refusedWith401)(
    'points every 401 to the metadata with the scopes to ask for, for %s',
    async (reason) => {
      const { app } = oauthSetup({
        authenticate: () => Promise.resolve(refusedFor(reason)),
      });
      const response = await modern(app, 'tools/list');
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe(
        reason === 'missing' || reason === 'scheme'
          ? `Bearer realm="ecclium", resource_metadata="${metadataUrl}", scope="ecclium:read"`
          : `Bearer realm="ecclium", error="invalid_token", resource_metadata="${metadataUrl}", scope="ecclium:read"`,
      );
    },
  );

  it('keeps 503 for missing keys without a challenge, also in the OAuth mode', async () => {
    const { app } = oauthSetup({
      authenticate: () => Promise.resolve(refusedFor('keys')),
    });
    const response = await modern(app, 'tools/list');
    expect(response.status).toBe(503);
    expect(response.headers.get('www-authenticate')).toBeNull();
  });

  it('names the scope for write of the sign-in service and the metadata in the 403 of a sign-in of the OAuth mode, and keeps write for a bearer token', async () => {
    const statusAndChallenge = async (identity: Identity) => {
      const { app, calls } = setup({
        oauth,
        catalog: writing,
        readOnly: false,
        authenticate: () => Promise.resolve(signedIn(identity)),
      });
      const response = await modern(app, 'tools/call', {
        name: writeTool,
        arguments: { note: 'x' },
      });
      // The pipeline saw the call either way, so that its audit holds it.
      expect(calls.map((call) => call.name)).toEqual([writeTool]);
      return [response.status, response.headers.get('www-authenticate')];
    };
    expect(await statusAndChallenge(oauthReader)).toEqual([
      403,
      `Bearer realm="ecclium", error="insufficient_scope", scope="ecclium:write", resource_metadata="${metadataUrl}"`,
    ]);
    expect(await statusAndChallenge(identityA)).toEqual([
      403,
      'Bearer realm="ecclium", error="insufficient_scope", scope="write"',
    ]);
  });

  it('lets a sign-in of the OAuth mode with the scope write call the write tool, without a challenge', async () => {
    const { app, calls } = setup({
      oauth,
      catalog: writing,
      readOnly: false,
      authenticate: () =>
        Promise.resolve(
          signedIn(
            Object.freeze({
              ...oauthReader,
              scopes: Object.freeze(['read', 'write'] as const),
            }),
          ),
        ),
    });
    const response = await modern(app, 'tools/call', {
      name: writeTool,
      arguments: { note: 'x' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('www-authenticate')).toBeNull();
    expect(calls.map((call) => call.request.scopes)).toEqual([
      ['read', 'write'],
    ]);
  });

  it('counter-check: a 403 of a sign-in of the OAuth mode at a server without the OAuth mode keeps write', async () => {
    const { app } = setup({
      catalog: writing,
      readOnly: false,
      authenticate: () => Promise.resolve(signedIn(oauthReader)),
    });
    const response = await modern(app, 'tools/call', {
      name: writeTool,
      arguments: { note: 'x' },
    });
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer realm="ecclium", error="insufficient_scope", scope="write"',
    );
  });

  it.each([
    [
      'an address with a slash at the end',
      { resource: 'https://mcp.example.org/mcp/' },
    ],
    ['an address with another path', { resource: 'https://mcp.example.org/' }],
    ['an address with capitals', { resource: 'https://MCP.example.org/mcp' }],
    [
      'an address with a query',
      { resource: 'https://mcp.example.org/mcp?x=1' },
    ],
    [
      'an address with a default port',
      { resource: 'https://mcp.example.org:443/mcp' },
    ],
    ['an address with a quote', { resource: 'https://mcp.example.org/mcp"' }],
    [
      'an address with a quote in the host',
      { resource: 'https://mcp"x.example.org/mcp' },
    ],
    [
      'an address with a comma in the host',
      { resource: 'https://mcp,x.example.org/mcp' },
    ],
    [
      'an address with a user',
      { resource: 'https://user@mcp.example.org/mcp' },
    ],
    ['an address of another scheme', { resource: 'ftp://mcp.example.org/mcp' }],
    [
      'an address with http on another host than loopback',
      { resource: 'http://mcp.example.org/mcp' },
    ],
    ['an address that is no text', { resource: 7 }],
    [
      'an issuer without https',
      { issuer: 'http://login.example.org/realms/x' },
    ],
    ['an issuer that is no address', { issuer: 'login' }],
    [
      'an issuer with a query',
      { issuer: 'https://login.example.org/realms/x?a=1' },
    ],
    [
      'an issuer with an empty query',
      { issuer: 'https://login.example.org/realms/x?' },
    ],
    [
      'an issuer with a fragment',
      { issuer: 'https://login.example.org/realms/x#f' },
    ],
    [
      'an issuer with a user',
      { issuer: 'https://user@login.example.org/realms/x' },
    ],
    [
      'an issuer over the limit',
      { issuer: `https://login.example.org/${'a'.repeat(1024)}` },
    ],
    [
      'a scope with a space',
      { scopes: { read: 'ecclium read', write: 'ecclium:write' } },
    ],
    [
      'a scope with a quote',
      { scopes: { read: 'ecclium:read', write: 'ecclium"write' } },
    ],
    ['the same scope twice', { scopes: { read: 'ecclium', write: 'ecclium' } }],
    ['an empty scope', { scopes: { read: '', write: 'ecclium:write' } }],
    [
      'a scope with a backslash',
      { scopes: { read: 'ecclium:read', write: 'ecclium\\write' } },
    ],
    [
      'a scope with a line break',
      { scopes: { read: 'ecclium:read', write: 'ecclium\nwrite' } },
    ],
    ['no scopes', { scopes: undefined }],
  ] as const)(
    'cannot be built with %s, and the message holds no value',
    (_name, change) => {
      let thrown: unknown;
      try {
        setup({ oauth: { ...oauth, ...change } as never });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(TypeError);
      expect((thrown as Error).message).toBe(
        'The OAuth mode of the server over HTTP needs the address of the server, the issuer and two scopes.',
      );
    },
  );

  it.each([
    'http://localhost:8765/mcp',
    'http://127.0.0.1:8765/mcp',
    'http://[::1]:8765/mcp',
  ])('takes http for the loopback address %s', (resource) => {
    expect(() => setup({ oauth: { ...oauth, resource } })).not.toThrow();
  });

  it('cannot be built with an OAuth mode that is no object', () => {
    expect(() =>
      setup({ oauth: 'https://mcp.example.org/mcp' as never }),
    ).toThrow(TypeError);
  });
});

describe('the tenant and the mode of a request', () => {
  it('come from the sign-in and the composition root only, never from headers, the query or _meta', async () => {
    const { app, calls } = setup();
    const response = await send(
      app,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'ct_example_echo',
          arguments: {},
          _meta: {
            ...envelope,
            tenantId: 'second-tenant',
            mode: 'operator',
            readOnly: false,
            scopes: ['read', 'write'],
          },
        },
      },
      {
        path: `${mcpPath}?tenant=second-tenant&mode=operator&scope=write`,
        headers: {
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': 'ct_example_echo',
          'x-tenant-id': 'second-tenant',
          'x-ecclium-tenant': 'second-tenant',
          'x-ecclium-mode': 'operator',
        },
      },
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    const { request } = calls[0] ?? {};
    expect(request?.assignment?.tenantId).toBe('demo-tenant');
    expect(request?.assignment?.actor.id).toBe('bearer:person-id-1');
    expect(request?.mode).toBe('interactive');
    expect(request?.readOnly).toBe(true);
    expect(request?.scopes).toEqual(['read']);
  });
});

describe('the exact check of Host and Origin', () => {
  // A request of tools/list with the given headers, over the given
  // connection, or without one for null.
  const listWith = (
    app: HttpApp,
    headers: Readonly<Record<string, string>>,
    via: HttpConnection | null = connection,
  ): Promise<Response> =>
    app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8787',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${tokenA}`,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
          ...headers,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: { _meta: envelope },
        }),
      }),
      via ?? undefined,
    );

  it('takes the names of loopback only with the port the connection came in on', async () => {
    const { app } = setup();
    const passed = await Promise.all(
      ['127.0.0.1:8787', 'localhost:8787', 'LOCALHOST:8787', '[::1]:8787'].map(
        async (host) => (await listWith(app, { host })).status,
      ),
    );
    expect(passed).toEqual([200, 200, 200, 200]);
    const refused = await Promise.all(
      ['127.0.0.1:8788', 'localhost', '127.0.0.1', 'localhost.:8787'].map(
        async (host) => (await listWith(app, { host })).status,
      ),
    );
    expect(refused).toEqual([403, 403, 403, 403]);
  });

  it('refuses every Host without the port of the connection and without a list, before the sign-in', async () => {
    let asked = 0;
    const { app, events } = setup({
      authenticate: () => {
        asked += 1;
        return Promise.resolve(signedIn(identityA));
      },
    });
    for (const via of [
      null,
      { localPort: 0 },
      { localPort: 1.5 },
      { localPort: 65_536 },
      { localPort: '8787' } as unknown as HttpConnection,
    ]) {
      expect((await listWith(app, {}, via)).status).toBe(403);
    }
    expect(asked).toBe(0);
    expect(new Set(events.map((event) => event.event))).toEqual(
      new Set(['http_host_refused']),
    );
  });

  it('takes the entries of a list as they stand, with their port or without one, and no loopback beside them', async () => {
    const { app, events } = setup({
      allowedHosts: [
        { name: 'mcp.example.org', port: undefined },
        { name: 'localhost', port: 9000 },
      ],
    });
    const status = async (host: string): Promise<number> =>
      (await listWith(app, { host })).status;
    expect(await status('mcp.example.org')).toBe(200);
    expect(await status('localhost:9000')).toBe(200);
    // The adapter knows names only and lets these pass; the exact layer
    // refuses them.
    expect(await status('mcp.example.org:8443')).toBe(403);
    expect(await status('mcp.example.org:443')).toBe(403);
    expect(await status('localhost:9001')).toBe(403);
    // Loopback with the port of the connection is no entry of the list.
    expect(await status('127.0.0.1:8787')).toBe(403);
    expect(events.map((event) => event.event)).toEqual([
      'http_host_refused',
      'http_host_refused',
      'http_host_refused',
      'http_host_refused',
    ]);
    expect(events.every((event) => event.fields === undefined)).toBe(true);
  });

  it('takes Origin only with https and the spelling of an entry, for loopback also with http', async () => {
    const { app } = setup({
      allowedHosts: [
        { name: 'mcp.example.org', port: undefined },
        { name: '127.0.0.1', port: 8787 },
      ],
    });
    const status = async (
      host: string,
      originHeader: string,
    ): Promise<number> =>
      (await listWith(app, { host, origin: originHeader })).status;
    expect(await status('mcp.example.org', 'https://mcp.example.org')).toBe(
      200,
    );
    expect(await status('127.0.0.1:8787', 'http://127.0.0.1:8787')).toBe(200);
    expect(await status('127.0.0.1:8787', 'https://127.0.0.1:8787')).toBe(200);
    // Each of these passes the adapter, which ignores scheme and port.
    expect(await status('mcp.example.org', 'http://mcp.example.org')).toBe(403);
    expect(
      await status('mcp.example.org', 'https://mcp.example.org:8443'),
    ).toBe(403);
    expect(await status('127.0.0.1:8787', 'http://127.0.0.1:8788')).toBe(403);
    expect(await status('mcp.example.org', 'https://mcp.example.org/')).toBe(
      403,
    );
  });

  it('refuses two values of Host or Origin, which reach it joined', async () => {
    const { app } = setup();
    const twice = (name: string, first: string, second: string) => {
      const headers = new Headers({
        host: '127.0.0.1:8787',
        'content-type': 'application/json',
        authorization: `Bearer ${tokenA}`,
      });
      headers.delete(name);
      headers.append(name, first);
      headers.append(name, second);
      return app.fetch(
        new Request(`${origin}${mcpPath}`, {
          method: 'POST',
          headers,
          body: '{}',
        }),
        connection,
      );
    };
    expect(
      (await twice('host', '127.0.0.1:8787', '127.0.0.1:8787')).status,
    ).toBe(403);
    expect(
      (await twice('origin', 'http://127.0.0.1:8787', 'http://127.0.0.1:8787'))
        .status,
    ).toBe(403);
  });

  it.each([
    ['an empty list', []],
    ['an entry the grammar refuses', [{ name: '127.1', port: undefined }]],
    ['a port out of range', [{ name: 'mcp.example.org', port: 0 }]],
    ['no list at all', 'mcp.example.org'],
  ])('cannot be built with %s', (_, allowedHosts) => {
    expect(() =>
      setup({ allowedHosts: allowedHosts as unknown as AllowedHost[] }),
    ).toThrow(TypeError);
    try {
      setup({ allowedHosts: allowedHosts as unknown as AllowedHost[] });
    } catch (error) {
      expect(String(error)).not.toContain('127.1');
    }
  });
});

describe('the 2026 era over HTTP', () => {
  it('serves discovery, the list of tools and a call, every answer as JSON', async () => {
    const { app, calls } = setup();
    const discovered = await json(await modern(app, 'server/discover'));
    expect(JSON.stringify(discovered)).toContain('ecclium-mcp-churchtools');
    const listed = await json(await modern(app, 'tools/list'));
    expect(at(listed, 'result', 'tools')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'ct_example_echo' }),
      ]),
    );
    const called = await json(
      await modern(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: {},
      }),
    );
    expect(at(called, 'result', 'isError')).toBeUndefined();
    expect(calls.map((call) => call.name)).toEqual(['ct_example_echo']);
    expect(calls[0]?.request.assignment).toMatchObject({
      tenantId: 'demo-tenant',
      actor: { kind: 'user', id: 'bearer:person-id-1' },
    });
  });

  it('keeps two principals of two tenants apart in one process, in parallel and in both eras', async () => {
    const { app, calls } = setup();
    const echo = (label: string) => ({
      name: 'ct_example_echo',
      arguments: { text: label },
    });
    const asB = { authorization: `Bearer ${tokenB}` };
    await Promise.all([
      modern(app, 'tools/call', echo('modern-a')),
      modern(app, 'tools/call', echo('modern-b'), asB),
      legacy(app, 'tools/call', echo('legacy-a')),
      legacy(app, 'tools/call', echo('legacy-b'), asB),
      modern(app, 'tools/call', echo('modern-a2')),
    ]);
    const tenants = Object.fromEntries(
      calls.map((call) => [
        String(at(call.input, 'text')),
        call.request.assignment?.tenantId,
      ]),
    );
    expect(tenants).toEqual({
      'modern-a': 'demo-tenant',
      'modern-b': 'second-tenant',
      'legacy-a': 'demo-tenant',
      'legacy-b': 'second-tenant',
      'modern-a2': 'demo-tenant',
    });
  });

  it('refuses subscriptions/listen before the handler, also behind a byte order mark', async () => {
    const { app, events } = setup();
    const listen = {
      jsonrpc: '2.0',
      id: 'x-1',
      method: 'subscriptions/listen',
      params: { _meta: envelope },
    };
    const headers = {
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'subscriptions/listen',
    };
    const bom = String.fromCharCode(0xfeff);
    for (const raw of [
      JSON.stringify(listen),
      `${bom}${JSON.stringify(listen)}`,
      // A key that occurs twice counts the last time, for the check and the
      // SDK alike.
      JSON.stringify(listen).replace(
        '"method":"subscriptions/listen"',
        '"method":"tools/list","method":"subscriptions/listen"',
      ),
    ]) {
      const response = await send(app, undefined, { raw, headers });
      expect(response.status).toBe(200);
      const answer = await json(response);
      expect(at(answer, 'error', 'code')).toBe(-32601);
      expect(response.headers.get('content-type')).not.toMatch(/event-stream/);
    }
    expect(events.map((event) => event.event)).toEqual(
      Array.from({ length: 3 }, () => 'http_listen_refused'),
    );
  });

  it('answers with the ID of the refused request', async () => {
    const { app } = setup();
    const answer = await json(await modern(app, 'subscriptions/listen', {}));
    expect(answer['id']).toBe(2);
  });

  it('declares that the lists of tools and prompts do not change', async () => {
    const { app } = setup();
    const discovered = await json(await modern(app, 'server/discover'));
    expect(at(discovered, 'result', 'capabilities')).toMatchObject({
      tools: { listChanged: false },
      prompts: { listChanged: false },
    });
  });
});

describe('the 2025 era over HTTP', () => {
  it('serves an older client without a session, as claude.ai sends it, every answer as JSON', async () => {
    const { app, calls } = setup();
    const initialized = await json(await legacy(app, 'initialize', initialize));
    expect(at(initialized, 'result', 'protocolVersion')).toBe('2025-11-25');
    const listed = await json(await legacy(app, 'tools/list'));
    expect(at(listed, 'result', 'tools')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'ct_example_echo' }),
      ]),
    );
    const called = await json(
      await legacy(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: {},
      }),
    );
    expect(at(called, 'result', 'isError')).toBeUndefined();
    expect(calls[0]?.request.assignment?.tenantId).toBe('demo-tenant');
  });

  it('answers GET and DELETE with 405 and opens no stream', async () => {
    const { app } = setup();
    for (const method of ['GET', 'DELETE']) {
      const response = await send(app, undefined, {
        method,
        headers: { 'mcp-protocol-version': '2025-11-25' },
      });
      expect(response.status).toBe(405);
      expect(response.headers.get('content-type') ?? '').not.toMatch(
        /event-stream/,
      );
    }
  });
});

describe('the headers the server leaves alone and the ones it never sends', () => {
  const corsOf = (response: Response): string[] =>
    [...response.headers.keys()].filter((name) =>
      name.startsWith('access-control-'),
    );

  it('sends no header for CORS on any answer, a preflight included', async () => {
    const { app } = setup();
    const preflight = {
      origin: 'http://127.0.0.1:8787',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    };
    const answers = [
      await modern(app, 'tools/list', {}, { origin: 'http://127.0.0.1:8787' }),
      await send(app, undefined, {
        method: 'OPTIONS',
        headers: { ...preflight, authorization: '' },
      }),
      await send(app, undefined, { method: 'OPTIONS', headers: preflight }),
      await send(app, undefined, {
        method: 'GET',
        headers: { 'mcp-protocol-version': '2025-11-25' },
      }),
      await send(app, {}, { headers: { host: 'evil.example.org' } }),
      await send(app, {}, { path: '/other' }),
    ];
    expect(answers.map((response) => response.status)).toEqual([
      200, 401, 405, 405, 403, 404,
    ]);
    expect(answers.flatMap(corsOf)).toEqual([]);
  });

  it('removes a header for CORS that a part of the server would set', async () => {
    const answer = withoutCors(
      Response.json(
        { ok: true },
        {
          status: 201,
          headers: {
            'access-control-allow-origin': '*',
            'Access-Control-Allow-Methods': 'GET',
            'cache-control': 'no-store',
          },
        },
      ),
    );
    expect(corsOf(answer)).toEqual([]);
    expect(answer.status).toBe(201);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(await answer.json()).toEqual({ ok: true });
    const plain = new Response('x');
    expect(withoutCors(plain)).toBe(plain);
  });

  it('passes a protocol version that does not fit the body on unchanged, so the SDK answers 400', async () => {
    const { app, calls } = setup();
    // A body of the 2026 era with the header of the 2025 era, as a public
    // report describes for some clients: the place ingress does not align
    // the header, the replacement rule of ADR 0073 stays prepared only.
    const mismatched = await modern(
      app,
      'tools/list',
      {},
      { 'mcp-protocol-version': '2025-11-25' },
    );
    expect(mismatched.status).toBe(400);
    // And the other way round: initialize of the 2025 era with the header
    // of the 2026 era.
    const initializeMismatched = await legacy(app, 'initialize', initialize, {
      'mcp-protocol-version': '2026-07-28',
    });
    expect(initializeMismatched.status).toBe(400);
    expect(calls).toEqual([]);
    // With headers that fit, the same requests pass.
    expect((await modern(app, 'tools/list')).status).toBe(200);
    expect((await legacy(app, 'initialize', initialize)).status).toBe(200);
  });
});

describe('the body of a request', () => {
  it('refuses a POST without JSON as its content type with 415', async () => {
    const { app, events } = setup();
    for (const type of ['text/plain', '']) {
      const response = await send(
        app,
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { headers: { 'content-type': type } },
      );
      expect(response.status).toBe(415);
    }
    expect(events.map((event) => event.event)).toEqual([
      'http_body_not_json',
      'http_body_not_json',
    ]);
  });

  it('refuses a body over 1 MiB with 413, with a declared length before reading and without one while reading', async () => {
    const { app, events } = setup();
    let read = false;
    const declared = await app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8787',
          'content-type': 'application/json',
          'content-length': String(maxHttpBodyBytes + 1),
          authorization: `Bearer ${tokenA}`,
        },
        body: new ReadableStream<Uint8Array>(
          {
            pull: (controller) => {
              read = true;
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
        duplex: 'half',
      }),
      connection,
    );
    expect(declared.status).toBe(413);
    expect(read).toBe(false);
    const raw = `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"x":"${'a'.repeat(maxHttpBodyBytes)}"}}`;
    const encoded = new TextEncoder().encode(raw);
    const streamed = await app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8787',
          'content-type': 'application/json',
          authorization: `Bearer ${tokenA}`,
        },
        body: new ReadableStream<Uint8Array>({
          start: (controller) => {
            for (let start = 0; start < encoded.length; start += 65_536) {
              controller.enqueue(encoded.subarray(start, start + 65_536));
            }
            controller.close();
          },
        }),
        duplex: 'half',
      }),
      connection,
    );
    expect(streamed.status).toBe(413);
    expect(events.map((event) => event.event)).toEqual([
      'http_body_too_large',
      'http_body_too_large',
    ]);
  });

  it('refuses a body that is no JSON with 400 and a parse error', async () => {
    const { app, events } = setup();
    const response = await send(app, undefined, { raw: '{"jsonrpc":' });
    expect(response.status).toBe(400);
    expect(at(await json(response), 'error', 'code')).toBe(-32700);
    expect(events.map((event) => event.event)).toEqual([
      'http_body_unparsable',
    ]);
  });

  it('refuses a body deeper than 64 levels with 400 and passes one of 64 on', async () => {
    const { app, events, calls } = setup();
    const nested = (depth: number): unknown => {
      let value: unknown = 'x';
      for (let level = 1; level < depth; level += 1) value = { v: value };
      return value;
    };
    // The message itself is the first level, its params the second.
    // The message is the first level, its params the second, the
    // arguments the third; nested(n) adds n - 1 levels below them.
    const call = (depth: number) =>
      modern(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: { deep: nested(depth - 2) },
      });
    const deep = await call(maxHttpBodyDepth + 1);
    expect(deep.status).toBe(400);
    expect(at(await json(deep), 'error', 'code')).toBe(-32600);
    expect(events.map((event) => event.event)).toEqual(['http_body_too_deep']);
    const allowed = await call(maxHttpBodyDepth);
    expect(allowed.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('measures depth without recursion, also for a body as deep as 1 MiB allows', () => {
    const deep = JSON.parse(
      `${'['.repeat(400_000)}${']'.repeat(400_000)}`,
    ) as unknown;
    expect(nestsTooDeep(deep)).toBe(true);
    expect(nestsTooDeep({ a: [{ b: 1 }] })).toBe(false);
    expect(nestsTooDeep('x')).toBe(false);
  });

  // A list would carry up to 100 calls of tools past the rate limit, which
  // counts requests; MCP removed such lists with 2025-06-18 (ADR 0073).
  it('refuses a list of messages with 400 before the handler, in either era and with a single member', async () => {
    const { app, events, calls } = setup();
    const call = {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'ct_example_echo', arguments: {} },
    };
    for (const [body, version] of [
      [[call, { ...call, id: 10 }], '2025-11-25'],
      [[call], '2025-03-26'],
      [[], '2026-07-28'],
    ] as const) {
      const response = await send(app, body, {
        headers: { 'mcp-protocol-version': version },
      });
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await json(response)).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message:
            'This server takes one JSON-RPC message per request, not a list of messages.',
        },
      });
    }
    expect(calls).toEqual([]);
    expect(events.map((event) => event.event)).toEqual([
      'http_body_batch',
      'http_body_batch',
      'http_body_batch',
    ]);
  });

  it('counter-check: the same call alone reaches the pipeline', async () => {
    const { app, calls } = setup();
    const response = await legacy(app, 'tools/call', {
      name: 'ct_example_echo',
      arguments: {},
    });
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });
});

describe('what the server writes', () => {
  it('names no token, and no value of the client in its own refusals or the log', async () => {
    const { app, events } = setup();
    const canary = makeCanary('name').value;
    const headerCanary = `CANARY${String(Date.now())}header`;
    const answers = [
      await modern(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: { text: canary },
      }),
      await send(app, undefined, { raw: `{"${canary}":` }),
      await send(app, undefined, {
        headers: { authorization: `Bearer ${headerCanary}` },
      }),
      await modern(app, 'subscriptions/listen', { [canary]: canary }),
    ];
    for (const answer of answers) {
      const text = await answer.text();
      expect(text).not.toContain(tokenA);
      expect(text).not.toContain(canary);
      expect(text).not.toContain(headerCanary);
    }
    const logged = JSON.stringify(events);
    expect(logged).not.toContain(tokenA);
    expect(logged).not.toContain(canary);
    expect(logged).not.toContain(headerCanary);
    // The only field an event of the place carries is the reason of a
    // refused sign-in, from the fixed list.
    for (const event of events) {
      if (event.event === 'http_auth_refused') {
        expect(Object.keys(event.fields ?? {})).toEqual(['reason']);
        expect(signInRefusals).toContain(event.fields?.['reason']);
      } else {
        expect(event.fields).toBeUndefined();
      }
    }
  });

  // A result carries content of ChurchTools; no answer of the path of MCP
  // may be kept, in either era (ADR 0073).
  it('marks every answer of the path of MCP not to be kept, a result of the 2026 era as well', async () => {
    const { app } = setup();
    for (const response of [
      await modern(app, 'tools/call', {
        name: 'ct_example_echo',
        arguments: {},
      }),
      await modern(app, 'tools/list'),
      await legacy(app, 'tools/list'),
    ]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    // Refusals of the path carry it too, whichever layer answers.
    for (const [response, status] of [
      [
        await send(app, {}, { headers: { authorization: 'Bearer other' } }),
        401,
      ],
      [await send(app, {}, { headers: { 'content-type': 'text/plain' } }), 415],
      [await send(app, undefined, { raw: '{' }), 400],
    ] as const) {
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
});

describe('a stream of one message', () => {
  const stream = (text: string, status = 200): Response =>
    new Response(text, {
      status,
      headers: { 'content-type': 'text/event-stream' },
    });

  it('goes on as JSON with its status', async () => {
    const answer = await asJsonWhenSingle(
      stream(
        'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n',
        202,
      ),
    );
    expect(answer.status).toBe(202);
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(await answer.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('stays a stream with two messages or one that is no JSON', async () => {
    for (const text of [
      'data: {"a":1}\n\ndata: {"b":2}\n\n',
      'data: not json\n\n',
    ]) {
      const answer = await asJsonWhenSingle(stream(text));
      expect(answer.headers.get('content-type')).toBe('text/event-stream');
      expect(await answer.text()).toBe(text);
    }
    expect(onlyMessageOf('event: ping\n\n')).toBeUndefined();
  });

  it('leaves an answer that is no stream as it is', async () => {
    const plain = new Response('{"x":1}', {
      headers: { 'content-type': 'application/json' },
    });
    expect(await asJsonWhenSingle(plain)).toBe(plain);
  });
});

// The rate limit (ADR 0073): failed sign-ins per address of a client,
// requests per principal, 429 with Retry-After before the body is read,
// and a valid token that passes also from an address over its limit.
describe('the rate limit of the server over HTTP', () => {
  // The app with its own counters and a clock the test moves.
  const limited = (
    {
      requests = 120,
      failures = 10,
      maxKeys,
      lines,
    }: {
      readonly requests?: number;
      readonly failures?: number;
      readonly maxKeys?: number;
      readonly lines?: number;
    } = {},
    more: Partial<HttpAppOptions> = {},
  ) => {
    const time = { now: 0 };
    const built = setup({
      rateLimits: createHttpRateLimits({
        requestsPerMinute: requests,
        failedSignInsPerMinute: failures,
        clock: { now: () => time.now },
        ...(maxKeys === undefined ? {} : { maxKeys }),
        ...(lines === undefined ? {} : { unsignedLinesPerMinute: lines }),
      }),
      ...more,
    });
    return { ...built, time };
  };

  // A list of tools of the 2026 era from an address of a client, with a
  // body that records whether anyone read it.
  const from = async (
    app: HttpApp,
    remoteAddress: string | undefined,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<{ readonly response: Response; readonly read: boolean }> => {
    const seen = { read: false };
    const text = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: { _meta: envelope },
    });
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          seen.read = true;
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const response = await app.fetch(
      new Request(`${origin}${mcpPath}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8787',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${tokenA}`,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
          ...headers,
        },
        body,
        duplex: 'half',
      }),
      remoteAddress === undefined
        ? connection
        : { ...connection, remoteAddress },
    );
    return { response, read: seen.read };
  };
  const wrong = { authorization: 'Bearer wrong' };
  const statuses = async (
    app: HttpApp,
    remoteAddress: string | undefined,
    times: number,
    headers: Readonly<Record<string, string>> = wrong,
  ): Promise<number[]> => {
    const seen: number[] = [];
    for (let count = 0; count < times; count += 1) {
      seen.push((await from(app, remoteAddress, headers)).response.status);
    }
    return seen;
  };

  it('answers the eleventh failed sign-in of an address with 429 and Retry-After, before the body', async () => {
    const { app, events, time } = limited();
    expect(await statuses(app, '192.0.2.1', 10)).toEqual(
      new Array<number>(10).fill(401),
    );
    time.now = 500;
    const { response, read } = await from(app, '192.0.2.1', wrong);
    expect(response.status).toBe(429);
    expect(read).toBe(false);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('www-authenticate')).toBeNull();
    expect(await json(response)).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message:
          'Too many failed sign-ins came from this address. Wait the seconds in Retry-After before the next one.',
      },
    });
    // One line when the address goes over, none for each refusal beyond.
    expect(await statuses(app, '192.0.2.1', 3)).toEqual([429, 429, 429]);
    expect(events.map((event) => event.event)).toEqual([
      ...new Array<string>(10).fill('http_auth_refused'),
      'http_sign_ins_limited',
    ]);
    expect(JSON.stringify(events)).not.toContain('192.0.2');
    // A new window a minute after the first failure.
    time.now = 60_000;
    expect(await statuses(app, '192.0.2.1', 1)).toEqual([401]);
  });

  it('lets a valid token through from an address over its limit', async () => {
    const { app, calls } = limited({ failures: 1 });
    expect(await statuses(app, '192.0.2.1', 2)).toEqual([401, 429]);
    const valid = await from(app, '192.0.2.1');
    expect(valid.response.status).toBe(200);
    // Counter-check of the unread body in the other tests: a request that
    // passes is read.
    expect(valid.read).toBe(true);
    expect(at(await json(valid.response), 'result', 'tools')).toBeDefined();
    expect(calls).toEqual([]);
    // Counter-check: the address stays over its limit for wrong tokens.
    expect(await statuses(app, '192.0.2.1', 1)).toEqual([429]);
  });

  // A JWT while the server holds no keys is no failed sign-in: it never
  // counts against an address and never gets 429, also from an address
  // over its limit, and a valid token passes beside it (ADR 0074).
  it('answers a JWT without keys with 503 before the body, never counts it and never limits it', async () => {
    const { app, refused, metrics } = limited(
      { failures: 2 },
      {
        authenticate: (request) => {
          const header = request.headers.get('authorization');
          return Promise.resolve(
            header === `Bearer ${tokenA}`
              ? signedIn(identityA)
              : refusedFor(header === 'Bearer jwt' ? 'keys' : 'unknown'),
          );
        },
      },
    );
    const keys = { authorization: 'Bearer jwt' };
    expect(await statuses(app, '192.0.2.1', 12, keys)).toEqual(
      new Array<number>(12).fill(503),
    );
    const { read } = await from(app, '192.0.2.1', keys);
    expect(read).toBe(false);
    expect(refused).toEqual([]);
    // A valid token of the same address passes.
    expect(
      await statuses(app, '192.0.2.1', 1, {
        authorization: `Bearer ${tokenA}`,
      }),
    ).toEqual([200]);
    // Counter-check: two wrong tokens fill the limit, the third gets 429,
    // and the JWT still gets 503 from that address.
    expect(await statuses(app, '192.0.2.1', 3)).toEqual([401, 401, 429]);
    expect(await statuses(app, '192.0.2.1', 1, keys)).toEqual([503]);
    expect(metrics.render(undefined)).toContain(
      'ecclium_http_rate_limited_total{limit="sign_ins"} 1',
    );
  });

  it('counts no request without a token, with another scheme or refused for a fault of the server', async () => {
    const byHeader: Readonly<Record<string, SignInRefusal>> = {
      'Bearer file': 'tokens_file',
      'Bearer fault': 'failed',
      'Basic x': 'scheme',
    };
    const { app, events } = limited(
      { failures: 1 },
      {
        authenticate: (request) => {
          const header = request.headers.get('authorization');
          return Promise.resolve(
            refusedFor(
              header === null || header === ''
                ? 'missing'
                : (byHeader[header] ?? 'unknown'),
            ),
          );
        },
      },
    );
    for (const authorization of Object.keys(byHeader)) {
      expect(
        await statuses(app, '192.0.2.1', 3, { authorization }),
        authorization,
      ).toEqual([401, 401, 401]);
    }
    expect(await statuses(app, '192.0.2.1', 3, { authorization: '' })).toEqual([
      401, 401, 401,
    ]);
    // Counter-check: a token the server could check counts at once.
    expect(await statuses(app, '192.0.2.1', 2)).toEqual([401, 429]);
    // And the faults of the server stay 401 from an address over its limit.
    expect(
      await statuses(app, '192.0.2.1', 1, { authorization: 'Bearer file' }),
    ).toEqual([401]);
    expect(events.at(-1)).toEqual({
      level: 'warn',
      event: 'http_auth_refused',
      fields: { reason: 'tokens_file' },
    });
  });

  it('counts each address for itself, an IPv6 address by its /64 and IPv4 in IPv6 as IPv4', async () => {
    const { app } = limited({ failures: 1 });
    expect(await statuses(app, '192.0.2.1', 1)).toEqual([401]);
    expect(await statuses(app, '192.0.2.2', 1)).toEqual([401]);
    expect(await statuses(app, '192.0.2.1', 1)).toEqual([429]);
    expect(await statuses(app, '::ffff:192.0.2.2', 1)).toEqual([429]);
    expect(await statuses(app, '2001:db8:1:2::1', 1)).toEqual([401]);
    expect(await statuses(app, '2001:db8:1:2::2', 1)).toEqual([429]);
    expect(await statuses(app, '2001:db8:1:3::1', 1)).toEqual([401]);
  });

  it('counts requests whose connection gave no address under one key', async () => {
    const { app } = limited({ failures: 1 });
    expect(await statuses(app, undefined, 2)).toEqual([401, 429]);
    expect(await statuses(app, '192.0.2.1', 1)).toEqual([401]);
  });

  it('believes X-Forwarded-For only from a trusted proxy', async () => {
    const parsed = parseTrustedProxies('192.0.2.0/28');
    if (!parsed.ok) throw new Error('no ranges');
    const { app } = limited({ failures: 1 }, { trustedProxies: parsed.ranges });
    const via = (client: string): Readonly<Record<string, string>> => ({
      ...wrong,
      'x-forwarded-for': client,
    });
    // From the trusted proxy, each client counts for itself.
    expect(await statuses(app, '192.0.2.2', 1, via('198.51.100.7'))).toEqual([
      401,
    ]);
    expect(await statuses(app, '192.0.2.2', 1, via('198.51.100.8'))).toEqual([
      401,
    ]);
    expect(
      await statuses(app, '192.0.2.3', 1, via('203.0.113.1, 198.51.100.7')),
    ).toEqual([429]);
    // From any other socket the header counts for nothing.
    expect(await statuses(app, '192.0.2.99', 1, via('198.51.100.20'))).toEqual([
      401,
    ]);
    expect(await statuses(app, '192.0.2.99', 1, via('198.51.100.21'))).toEqual([
      429,
    ]);
  });

  it('refuses the request over the limit of a principal with 429, before the body', async () => {
    const { app, events, time } = limited({ requests: 2 });
    expect((await from(app, '192.0.2.1')).response.status).toBe(200);
    expect((await from(app, '192.0.2.2')).response.status).toBe(200);
    time.now = 30_000;
    const over = await from(app, '192.0.2.1');
    expect(over.response.status).toBe(429);
    expect(over.read).toBe(false);
    expect(over.response.headers.get('retry-after')).toBe('30');
    expect(at(await json(over.response), 'error', 'message')).toBe(
      'This sign-in sent too many requests. Wait the seconds in Retry-After before the next one.',
    );
    expect((await from(app, '192.0.2.1')).response.status).toBe(429);
    expect(events.map((event) => event.event)).toEqual([
      'http_requests_limited',
    ]);
    // Another principal counts for itself.
    expect(
      (await from(app, '192.0.2.1', { authorization: `Bearer ${tokenB}` }))
        .response.status,
    ).toBe(200);
    time.now = 60_000;
    expect((await from(app, '192.0.2.1')).response.status).toBe(200);
  });

  it('counts every request of a principal, also one the handler refuses', async () => {
    const { app } = limited({ requests: 1 });
    const get = await send(app, undefined, { method: 'GET' });
    expect(get.status).toBe(405);
    expect((await from(app, '192.0.2.1')).response.status).toBe(429);
  });

  it('writes one line per window of a shared counter', async () => {
    const { app, events, time } = limited({ failures: 5, maxKeys: 1 });
    const count = (event: string): number =>
      events.filter((entry) => entry.event === event).length;
    await statuses(app, '192.0.2.1', 1);
    await statuses(app, '192.0.2.2', 1);
    await statuses(app, '192.0.2.3', 1);
    expect(count('http_sign_in_addresses_full')).toBe(1);
    await from(app, '192.0.2.1');
    await from(app, '192.0.2.1', { authorization: `Bearer ${tokenB}` });
    await from(app, '192.0.2.1', { authorization: `Bearer ${tokenB}` });
    expect(count('http_principals_full')).toBe(1);
    // In the next window the shared counter opens and tells again.
    time.now = 60_000;
    await statuses(app, '192.0.2.4', 1);
    await statuses(app, '192.0.2.5', 1);
    expect(count('http_sign_in_addresses_full')).toBe(2);
    expect(JSON.stringify(events)).not.toContain('person-id');
  });

  it('reads neither Forwarded nor X-Real-IP, also from a trusted proxy', async () => {
    const parsed = parseTrustedProxies('192.0.2.0/28');
    if (!parsed.ok) throw new Error('no ranges');
    const { app } = limited({ failures: 1 }, { trustedProxies: parsed.ranges });
    const statusFrom = async (client: string): Promise<number> =>
      (
        await from(app, '192.0.2.2', {
          ...wrong,
          forwarded: `for=${client}`,
          'x-real-ip': client,
        })
      ).response.status;
    expect(await statusFrom('198.51.100.7')).toBe(401);
    expect(await statusFrom('198.51.100.8')).toBe(429);
  });

  it('counts the requests of one subject together, whatever its token', async () => {
    const { app } = limited(
      { requests: 1 },
      {
        authenticate: (request) =>
          Promise.resolve(
            request.headers.get('authorization') === 'Bearer wrong'
              ? refusedFor('unknown')
              : signedIn(identityA),
          ),
      },
    );
    expect(
      (await from(app, '192.0.2.1', { authorization: 'Bearer one' })).response
        .status,
    ).toBe(200);
    expect(
      (await from(app, '192.0.2.1', { authorization: 'Bearer two' })).response
        .status,
    ).toBe(429);
  });

  it('counts no failed sign-in for a principal over its limit', async () => {
    const { app } = limited({ requests: 1, failures: 1 });
    expect((await from(app, '192.0.2.1')).response.status).toBe(200);
    expect((await from(app, '192.0.2.1')).response.status).toBe(429);
    expect((await from(app, '192.0.2.1')).response.status).toBe(429);
    // The address has no failed sign-in yet: the first wrong token is 401.
    expect(await statuses(app, '192.0.2.1', 2)).toEqual([401, 429]);
  });

  it('keeps its own copy of the trusted proxies', async () => {
    const parsed = parseTrustedProxies('192.0.2.0/28');
    if (!parsed.ok) throw new Error('no ranges');
    const given = [...parsed.ranges];
    const { app } = limited({ failures: 1 }, { trustedProxies: given });
    given.length = 0;
    const via = (client: string): Readonly<Record<string, string>> => ({
      ...wrong,
      'x-forwarded-for': client,
    });
    expect(await statuses(app, '192.0.2.2', 1, via('198.51.100.7'))).toEqual([
      401,
    ]);
    expect(await statuses(app, '192.0.2.2', 1, via('198.51.100.8'))).toEqual([
      401,
    ]);
  });

  it('cannot be built without its counters or with ranges of another form', () => {
    const options = {
      catalog,
      authenticate: () => Promise.resolve(refusedFor('missing')),
    };
    for (const rateLimits of [undefined, {}, { countRequest: () => 0 }]) {
      expect(() =>
        createHttpApp({ ...options, rateLimits } as unknown as HttpAppOptions),
      ).toThrow('The server over HTTP needs the counters of its rate limit.');
    }
    const rateLimits = createHttpRateLimits({
      requestsPerMinute: 1,
      failedSignInsPerMinute: 1,
      clock: { now: () => 0 },
    });
    for (const trustedProxies of [
      'proxy',
      [{ address: { version: 4, bytes: [0, 0, 0, 0] }, prefix: 0 }],
    ]) {
      expect(() =>
        createHttpApp({
          ...options,
          rateLimits,
          trustedProxies,
        } as unknown as HttpAppOptions),
      ).toThrow(
        'The trusted proxies must be ranges read with parseTrustedProxies.',
      );
    }
  });

  // Lines before a sign-in that no other limit bounds share one budget of
  // the process, so that a client without a token cannot fill the disk of
  // the log (ADR 0073).
  it('writes at most the budget of lines before a sign-in, then http_lines_limited once per window, with the same answers', async () => {
    const { app, events, time } = limited(
      { lines: 3 },
      { authenticate: () => Promise.resolve(refusedFor('missing')) },
    );
    const statuses: number[] = [];
    const sent: readonly Readonly<Record<string, string>>[] = [
      {},
      {},
      { host: 'other.example:8787' },
      {},
      { origin: 'https://other.example' },
      { host: 'other.example:8787' },
    ];
    for (const headers of sent) {
      statuses.push((await from(app, '192.0.2.1', headers)).response.status);
    }
    expect(statuses).toEqual([401, 401, 403, 401, 403, 403]);
    expect(events.map((event) => event.event)).toEqual([
      'http_auth_refused',
      'http_auth_refused',
      'http_host_refused',
      'http_lines_limited',
    ]);
    // A new window, a new budget.
    time.now = 60_000;
    await from(app, '192.0.2.1');
    expect(events.at(-1)?.event).toBe('http_auth_refused');
    expect(events).toHaveLength(5);
  });

  it('counter-check: a failed sign-in, which its address bounds, writes its line past the budget', async () => {
    const { app, events } = limited(
      { lines: 1, failures: 100 },
      { authenticate: () => Promise.resolve(refusedFor('unknown')) },
    );
    for (let index = 0; index < 3; index += 1) {
      expect((await from(app, '192.0.2.1')).response.status).toBe(401);
    }
    expect(events.map((event) => event.event)).toEqual([
      'http_auth_refused',
      'http_auth_refused',
      'http_auth_refused',
    ]);
  });
});

describe('health and readiness without a sign-in', () => {
  // GET and HEAD of /healthz and /readyz answer behind the checks of Host
  // and Origin, before the sign-in, with a fixed word (ADR 0073).
  const plainOf = async (
    response: Response,
  ): Promise<readonly [number, string | null, string | null, string]> => [
    response.status,
    response.headers.get('content-type'),
    response.headers.get('cache-control'),
    await response.text(),
  ];
  const ask = (
    app: HttpApp,
    path: string,
    method = 'GET',
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Response> =>
    app.fetch(
      new Request(`${origin}${path}`, {
        method,
        headers: { host: '127.0.0.1:8787', ...headers },
      }),
      connection,
    );

  it('tells that the process takes requests, without a token and without asking anything', async () => {
    let asked = 0;
    const { app, events, probes } = setup({
      authenticate: () => {
        asked += 1;
        return Promise.resolve(refusedFor('missing'));
      },
    });
    expect(await plainOf(await ask(app, healthPath))).toEqual([
      200,
      'text/plain; charset=utf-8',
      'no-store',
      'ok\n',
    ]);
    const head = await ask(app, healthPath, 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(asked).toBe(0);
    expect(probes).toEqual([]);
    expect(events).toEqual([]);
  });

  it('tells whether ChurchTools answers, 200 or 503, with nothing but a fixed word', async () => {
    const ready = setup();
    expect(await plainOf(await ask(ready.app, readyPath))).toEqual([
      200,
      'text/plain; charset=utf-8',
      'no-store',
      'ready\n',
    ]);
    const notReady = setup();
    notReady.probeSays.ready = false;
    const answer = await ask(notReady.app, readyPath);
    expect(await plainOf(answer)).toEqual([
      503,
      'text/plain; charset=utf-8',
      'no-store',
      'not ready\n',
    ]);
    const head = await ask(notReady.app, readyPath, 'HEAD');
    expect(head.status).toBe(503);
    expect(await head.text()).toBe('');
  });

  it('asks ChurchTools once for many requests in the same minute', async () => {
    const { app, probes, events } = setup();
    const answers = await Promise.all([
      ask(app, readyPath),
      ask(app, readyPath),
      ask(app, readyPath, 'HEAD'),
    ]);
    expect(answers.map((response) => response.status)).toEqual([200, 200, 200]);
    expect((await ask(app, readyPath)).status).toBe(200);
    expect(probes).toHaveLength(1);
    expect(events).toEqual([
      { level: 'info', event: 'http_ready', fields: undefined },
    ]);
  });

  it('never hands the signal of the request to the probe', async () => {
    let release: (ready: boolean) => void = () => undefined;
    const seen: AbortSignal[] = [];
    const { app } = setup({
      readiness: createHttpReadiness({
        probe: (signal) => {
          seen.push(signal);
          return new Promise<boolean>((resolve) => {
            release = resolve;
          });
        },
        clock: { now: () => 0 },
        logger: recordingLogger([]),
      }),
    });
    const gone = new AbortController();
    const first = app.fetch(
      new Request(`${origin}${readyPath}`, {
        headers: { host: '127.0.0.1:8787' },
        signal: gone.signal,
      }),
      connection,
    );
    const second = ask(app, readyPath);
    gone.abort();
    expect(seen[0]?.aborted).toBe(false);
    release(true);
    expect((await second).status).toBe(200);
    await first.catch(() => undefined);
    expect(seen).toHaveLength(1);
  });

  it('refuses a foreign Host or Origin before it asks anything', async () => {
    const { app, probes, events } = setup();
    for (const path of [healthPath, readyPath]) {
      expect(
        (await ask(app, path, 'GET', { host: 'evil.example' })).status,
      ).toBe(403);
      expect(
        (await ask(app, path, 'GET', { origin: 'http://evil.example' })).status,
      ).toBe(403);
    }
    expect(probes).toEqual([]);
    expect(new Set(events.map((event) => event.event))).toEqual(
      new Set(['http_host_refused', 'http_origin_refused']),
    );
  });

  it('answers every other method on these paths, and every other spelling, with 404', async () => {
    const { app, probes } = setup();
    for (const path of [healthPath, readyPath]) {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
        const response = await ask(app, path, method);
        expect(response.status, `${method} ${path}`).toBe(404);
        expect(await response.text()).toBe('');
      }
    }
    for (const path of [
      '/healthz/',
      '/HEALTHZ',
      '/readyz/',
      '/metrics',
      '/health',
    ]) {
      expect((await ask(app, path)).status, path).toBe(404);
    }
    expect(probes).toEqual([]);
  });

  it('answers without a sign-in only 200 and 503 on these paths and 401, 403 and 404 elsewhere', async () => {
    const { app } = setup();
    const statuses = new Set<number>();
    for (const path of [healthPath, readyPath, mcpPath, '/other']) {
      for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS', 'DELETE']) {
        statuses.add((await ask(app, path, method)).status);
      }
      statuses.add(
        (await ask(app, path, 'GET', { host: 'evil.example' })).status,
      );
    }
    expect([...statuses].sort()).toEqual([200, 401, 403, 404]);
    const notReady = setup();
    notReady.probeSays.ready = false;
    expect((await ask(notReady.app, readyPath)).status).toBe(503);
  });

  it('names no version, no header of CORS and nothing of ChurchTools', async () => {
    const { app } = setup({ version: '9.8.7' });
    for (const path of [healthPath, readyPath]) {
      const response = await ask(app, path);
      expect(
        [...response.headers.keys()].filter((name) =>
          name.startsWith('access-control-'),
        ),
      ).toEqual([]);
      const text = await response.text();
      expect(text).not.toContain('9.8.7');
      expect(text.toLowerCase()).not.toContain('churchtools');
    }
  });

  it('cannot be built without its readiness', () => {
    const options = {
      catalog,
      authenticate: () => Promise.resolve(refusedFor('missing')),
      rateLimits: createHttpRateLimits({
        requestsPerMinute: 1,
        failedSignInsPerMinute: 1,
        clock: { now: () => 0 },
      }),
      recordSignInRefusal: () => undefined,
    };
    for (const readiness of [undefined, {}, { check: () => true }]) {
      expect(() =>
        createHttpApp({ ...options, readiness } as unknown as HttpAppOptions),
      ).toThrow('The server over HTTP needs its readiness.');
    }
  });
});

describe('the counters of the application', () => {
  // Every answer by status, every refused sign-in by reason and every 429
  // by limit, in the counters of the process (ADR 0073).
  const countOf = (text: string, name: string, label: string): number =>
    Number(new RegExp(`^${name}\\{${label}\\} (\\d+)$`, 'm').exec(text)?.[1]);

  it('counts each answer by its status, health and readiness included', async () => {
    const { app, metrics } = setup();
    await send(app, {}, { path: '/other' });
    await send(app, {}, { headers: { authorization: 'Bearer nothing' } });
    await send(app, undefined, { method: 'GET', path: healthPath });
    await send(app, undefined, { method: 'GET', path: readyPath });
    await send(app, {}, { headers: { host: 'evil.example' } });
    const text = metrics.render(undefined);
    expect(countOf(text, 'ecclium_http_requests_total', 'status="404"')).toBe(
      1,
    );
    expect(countOf(text, 'ecclium_http_requests_total', 'status="401"')).toBe(
      1,
    );
    expect(countOf(text, 'ecclium_http_requests_total', 'status="200"')).toBe(
      2,
    );
    expect(countOf(text, 'ecclium_http_requests_total', 'status="403"')).toBe(
      1,
    );
  });

  it('counts each refused sign-in by its reason, also over the limit of its address, and each 429 by its limit', async () => {
    const { app, metrics } = setup({
      rateLimits: createHttpRateLimits({
        requestsPerMinute: 1,
        failedSignInsPerMinute: 1,
        clock: { now: () => 0 },
      }),
    });
    const statuses = [];
    for (let count = 0; count < 3; count += 1) {
      statuses.push(
        (await send(app, {}, { headers: { authorization: 'Bearer nothing' } }))
          .status,
      );
    }
    // Without a token: refused as missing, never against the address.
    statuses.push(
      (
        await app.fetch(
          new Request(`${origin}${mcpPath}`, {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8787',
              'content-type': 'application/json',
            },
            body: '{}',
          }),
          connection,
        )
      ).status,
    );
    statuses.push((await modern(app, 'tools/list')).status);
    statuses.push((await modern(app, 'tools/list')).status);
    expect(statuses).toEqual([401, 429, 429, 401, 200, 429]);
    const text = metrics.render(undefined);
    expect(
      countOf(text, 'ecclium_http_sign_ins_refused_total', 'reason="unknown"'),
    ).toBe(3);
    expect(
      countOf(text, 'ecclium_http_sign_ins_refused_total', 'reason="scheme"'),
    ).toBe(0);
    expect(
      countOf(text, 'ecclium_http_sign_ins_refused_total', 'reason="missing"'),
    ).toBe(1);
    expect(
      countOf(text, 'ecclium_http_rate_limited_total', 'limit="sign_ins"'),
    ).toBe(2);
    expect(
      countOf(text, 'ecclium_http_rate_limited_total', 'limit="requests"'),
    ).toBe(1);
    expect(countOf(text, 'ecclium_http_requests_total', 'status="429"')).toBe(
      3,
    );
  });

  it('answers the same when the counters throw', async () => {
    const throwing = {
      ...createHttpMetrics(),
      countAnswer: () => {
        throw new Error('no counter');
      },
      countRefusedSignIn: () => {
        throw new Error('no counter');
      },
    };
    const { app } = setup({ metrics: throwing });
    expect((await send(app, {}, { path: '/other' })).status).toBe(404);
    expect(
      (await send(app, {}, { headers: { authorization: 'Bearer nothing' } }))
        .status,
    ).toBe(401);
  });

  it('cannot be built without its counters', () => {
    const options = {
      catalog,
      authenticate: () => Promise.resolve(refusedFor('missing')),
      rateLimits: createHttpRateLimits({
        requestsPerMinute: 1,
        failedSignInsPerMinute: 1,
        clock: { now: () => 0 },
      }),
      recordSignInRefusal: () => undefined,
      readiness: createHttpReadiness({
        probe: () => Promise.resolve(true),
        clock: { now: () => 0 },
        logger: recordingLogger([]),
      }),
    };
    for (const metrics of [undefined, {}, { render: () => '' }]) {
      expect(() =>
        createHttpApp({ ...options, metrics } as unknown as HttpAppOptions),
      ).toThrow('The server over HTTP needs its counters.');
    }
  });
});
