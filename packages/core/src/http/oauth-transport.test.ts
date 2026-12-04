import type { Logger, LogFields } from '@ecclium/mcp-churchtools-plugin-api';
import { type Dispatcher, MockAgent, type MockCallHistory } from 'undici';
import { afterEach, describe, expect, it } from 'vitest';

import { createOAuthHttpTransport } from './compose.js';
import { createMockedOAuthTransport } from './compose-mock.js';
import { HttpTransportError } from './failure.js';
import {
  isOAuthPath,
  maxOAuthIssuerPathLength,
  maxOAuthPathLength,
  parseModelEndpoint,
  parseOAuthIssuer,
  parseOAuthKeysAddress,
} from './origin.js';
import {
  agentOptions,
  createOAuthTransport,
  oauthTransportLimits,
  transportLimits,
} from './transport.js';

// The transport to the sign-in service of the OAuth mode (ADR 0074) on a
// MockAgent of undici, which refuses every connection to the network. The
// host lies under example.org (RFC 2606).

const origin = 'https://login.example.org';
const metadataPath = '/.well-known/oauth-authorization-server/realms/ecclium';
const keysPath = '/realms/ecclium/protocol/openid-connect/certs';
const userAgent = 'Ecclium/0.0.0-test';

interface Line {
  readonly level: string;
  readonly event: string;
  readonly fields: LogFields | undefined;
}

const recordingLogger = (): { logger: Logger; lines: Line[] } => {
  const lines: Line[] = [];
  const record =
    (level: string) =>
    (event: string, fields?: LogFields): void => {
      lines.push({ level, event, fields });
    };
  return {
    logger: Object.freeze({
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
    }),
    lines,
  };
};
const clock = Object.freeze({ now: (): number => 0 });

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.close()));
});

const mocked = (paths: readonly string[] = [metadataPath, keysPath]) => {
  const agent = new MockAgent({ enableCallHistory: true });
  agent.disableNetConnect();
  open.push(agent);
  const { logger, lines } = recordingLogger();
  const transport = createOAuthTransport(agent, {
    origin,
    paths,
    userAgent,
    logger,
    clock,
    limits: oauthTransportLimits,
  });
  const history = agent.getCallHistory() as MockCallHistory;
  return { pool: agent.get(origin), transport, lines, history };
};

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpTransportError);
    return (error as HttpTransportError).category;
  }
  throw new Error('The call did not fail.');
};

describe('the limits of the transport to the sign-in service', () => {
  it('are frozen, short and for one connection without body', () => {
    expect(Object.isFrozen(oauthTransportLimits)).toBe(true);
    expect(oauthTransportLimits).toEqual({
      connectMs: 5_000,
      headersMs: 5_000,
      bodyMs: 5_000,
      totalMs: 10_000,
      keepAliveMs: 10_000,
      connections: 1,
      maxResponseBytes: 256 * 1024,
      maxHeaderBytes: 16 * 1024,
      maxRequestBytes: 0,
    });
    expect(oauthTransportLimits.totalMs).toBeLessThan(transportLimits.totalMs);
    expect(agentOptions(oauthTransportLimits)).toMatchObject({
      allowH2: false,
      useMilo: false,
      maxOrigins: 1,
      connections: 1,
      pipelining: 1,
    });
  });
});

describe('createOAuthTransport', () => {
  it('sends a GET without body and without Authorization header to a path it knows', async () => {
    const { pool, transport, lines, history } = mocked();
    pool
      .intercept({ path: keysPath, method: 'GET' })
      .reply(200, '{"keys":[]}', {
        headers: { 'content-type': 'application/json' },
      });
    const answer = await transport.get(keysPath);
    expect(answer.status).toBe(200);
    expect(new TextDecoder().decode(answer.body)).toBe('{"keys":[]}');
    const [call] = history.calls();
    expect(call?.method).toBe('GET');
    expect(call?.path).toBe(keysPath);
    expect(call?.body ?? undefined).toBeUndefined();
    expect(call?.headers).toEqual({
      accept: 'application/json',
      'accept-encoding': 'identity',
      'user-agent': userAgent,
    });
    expect(lines).toEqual([
      {
        level: 'info',
        event: 'http_response',
        fields: { durationMs: 0, method: 'GET', status: 200, purpose: 'oauth' },
      },
    ]);
  });

  it('reads each of its paths', async () => {
    const { pool, transport, history } = mocked();
    pool.intercept({ path: metadataPath, method: 'GET' }).reply(200, '{}');
    pool.intercept({ path: keysPath, method: 'GET' }).reply(200, '{}');
    await transport.get(metadataPath, {});
    await transport.get(keysPath);
    expect(history.calls().map((call) => call.path)).toEqual([
      metadataPath,
      keysPath,
    ]);
  });

  it.each([404, 429, 500, 503])(
    'fails with status %i and names the status in the log',
    async (status) => {
      const { pool, transport, lines } = mocked();
      pool.intercept({ path: metadataPath, method: 'GET' }).reply(status, '');
      expect(await refusal(transport.get(metadataPath))).toBe('status');
      expect(lines).toEqual([
        {
          level: 'warn',
          event: 'http_status',
          fields: {
            code: 'upstream',
            durationMs: 0,
            method: 'GET',
            purpose: 'oauth',
            status,
          },
        },
      ]);
    },
  );

  it('takes every status from 200 to 299', async () => {
    const { pool, transport } = mocked();
    for (const status of [200, 203, 299]) {
      pool.intercept({ path: keysPath, method: 'GET' }).reply(status, '{}');
      await expect(transport.get(keysPath)).resolves.toMatchObject({ status });
    }
  });

  it('refuses a redirect, which it never follows', async () => {
    const { pool, transport, history } = mocked();
    pool.intercept({ path: metadataPath, method: 'GET' }).reply(302, '', {
      headers: { location: 'https://other.example.org/' },
    });
    expect(await refusal(transport.get(metadataPath))).toBe('redirect');
    expect(history.calls()).toHaveLength(1);
  });

  it('refuses an answer larger than 256 KiB', async () => {
    const { pool, transport } = mocked();
    pool
      .intercept({ path: keysPath, method: 'GET' })
      .reply(200, 'x'.repeat(oauthTransportLimits.maxResponseBytes + 1));
    expect(await refusal(transport.get(keysPath))).toBe('too_large');
  });

  it.each([
    [
      'a path it was not built for',
      '/realms/other/protocol/openid-connect/certs',
    ],
    ['the root of the origin', '/'],
    ['a path with a query', `${keysPath}?x=1`],
    ['a path of another origin', '//other.example.org/certs'],
    ['an empty path', ''],
  ])('refuses %s before a socket opens', async (_case, path) => {
    const { transport, history, lines } = mocked();
    expect(await refusal(transport.get(path))).toBe('refused');
    expect(history.calls()).toEqual([]);
    expect(lines.map((line) => line.event)).toEqual(['http_refused']);
    expect(lines[0]?.fields?.['purpose']).toBe('oauth');
  });

  it('takes the signal of the caller', async () => {
    const { transport, history } = mocked();
    const controller = new AbortController();
    controller.abort();
    expect(
      await refusal(transport.get(keysPath, { signal: controller.signal })),
    ).toBe('aborted');
    expect(history.calls()).toEqual([]);
  });

  it('closes and destroys its dispatcher', async () => {
    const calls: string[] = [];
    const dispatcher = {
      close: () => {
        calls.push('close');
        return Promise.resolve();
      },
      destroy: () => {
        calls.push('destroy');
        return Promise.resolve();
      },
    } as unknown as Dispatcher;
    const transport = createOAuthTransport(dispatcher, {
      origin,
      paths: [keysPath],
      userAgent,
      logger: recordingLogger().logger,
      clock,
      limits: oauthTransportLimits,
    });
    await transport.close();
    await transport.destroy();
    expect(calls).toEqual(['close', 'destroy']);
  });

  it('keeps its own copy of the paths', async () => {
    const paths = [keysPath];
    const { pool, transport } = mocked(paths);
    paths.push(metadataPath);
    expect(await refusal(transport.get(metadataPath))).toBe('refused');
    pool.intercept({ path: keysPath, method: 'GET' }).reply(200, '{}');
    await expect(transport.get(keysPath)).resolves.toMatchObject({
      status: 200,
    });
  });
});

describe('createOAuthHttpTransport', () => {
  const options = {
    origin,
    paths: [metadataPath],
    userAgent,
    logger: recordingLogger().logger,
    clock,
  };

  it('builds the transport without opening a connection', async () => {
    const transport = createOAuthHttpTransport(options);
    await transport.destroy();
    const proxied = createOAuthHttpTransport({
      ...options,
      paths: [keysPath],
      proxy: 'http://egress:3128',
    });
    await proxied.destroy();
  });

  it('takes up to four paths', async () => {
    const paths = Array.from(
      { length: 4 },
      (_unused, index) => `/p${String(index)}`,
    );
    const transport = createOAuthHttpTransport({ ...options, paths });
    await transport.destroy();
  });

  it.each([
    [
      'an origin that is not canonical',
      { origin: 'https://Login.example.org' },
    ],
    ['an origin with a path', { origin: `${origin}/realms` }],
    ['an origin without https', { origin: 'http://login.example.org' }],
    ['no path', { paths: [] }],
    ['paths that are no list', { paths: metadataPath }],
    ['five paths', { paths: ['/a', '/b', '/c', '/d', '/e'] }],
    ['a path twice', { paths: [keysPath, keysPath] }],
    ['a path with a query', { paths: [`${keysPath}?x=1`] }],
    ['the root', { paths: ['/'] }],
    ['a User-Agent with a line break', { userAgent: 'Ecc\nlium' }],
    ['a proxy that is not canonical', { proxy: 'http://Egress:3128' }],
  ])('refuses %s', (_case, change) => {
    expect(() =>
      createOAuthHttpTransport({
        ...options,
        ...(change as Partial<typeof options>),
      }),
    ).toThrow(TypeError);
  });
});

describe('createMockedOAuthTransport', () => {
  const options = {
    origin,
    paths: [metadataPath, keysPath],
    userAgent,
    logger: recordingLogger().logger,
    clock,
  };

  it('answers from interceptors and reports each call', async () => {
    const service = createMockedOAuthTransport(options);
    open.push(service);
    service.intercept({ path: keysPath, method: 'GET' }).reply(200, '{}');
    await service.transport.get(keysPath);
    service.assertNoPendingInterceptors();
    expect(service.calls()).toEqual([
      expect.objectContaining({
        method: 'GET',
        path: keysPath,
        body: undefined,
      }),
    ]);
    expect(service.calls()[0]?.headers['authorization']).toBeUndefined();
  });

  it('gives each transport its own MockAgent', async () => {
    const first = createMockedOAuthTransport(options);
    const second = createMockedOAuthTransport(options);
    open.push(second);
    await first.close();
    second.intercept({ path: keysPath, method: 'GET' }).reply(200, '{}');
    await expect(second.transport.get(keysPath)).resolves.toMatchObject({
      status: 200,
    });
  });

  it.each([
    ['an origin that is not canonical', { origin: `${origin}/` }],
    ['no path', { paths: [] }],
    ['paths that are no list', { paths: keysPath }],
    ['a path with an escape', { paths: ['/realms/%65cclium'] }],
    ['five paths', { paths: ['/a', '/b', '/c', '/d', '/e'] }],
    ['a path twice', { paths: [keysPath, keysPath] }],
    ['a User-Agent with a line break', { userAgent: 'Ecc\nlium' }],
  ])('refuses %s', (_case, change) => {
    expect(() =>
      createMockedOAuthTransport({
        ...options,
        ...(change as Partial<typeof options>),
      }),
    ).toThrow(TypeError);
  });
});

describe('isOAuthPath', () => {
  it.each([
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration/realms/ecclium',
    '/realms/ecclium/.well-known/openid-configuration',
    '/realms/ecclium/protocol/openid-connect/certs',
    '/.well-known/jwks.json',
    '/oauth2/v1/keys',
    '/a~b_c-d.e',
    `/${'a'.repeat(maxOAuthPathLength - 1)}`,
  ])('takes %s', (path) => {
    expect(isOAuthPath(path)).toBe(true);
  });

  it.each([
    ['no string', 42],
    ['an empty path', ''],
    ['the root', '/'],
    ['a path without a leading slash', 'realms/ecclium'],
    ['a slash at the end', '/realms/ecclium/'],
    ['an empty segment', '/realms//ecclium'],
    ['a dot segment', '/realms/./ecclium'],
    ['a segment of two dots', '/realms/../ecclium'],
    ['a dot segment at the end', '/realms/..'],
    ['an escape', '/realms/%2e%2e/ecclium'],
    ['a query', '/certs?x=1'],
    ['a fragment', '/certs#x'],
    ['a backslash', '/realms\\ecclium'],
    ['a space', '/realms/ ecclium'],
    ['a colon', '/realms/a:b'],
    ['a path that is too long', `/${'a'.repeat(maxOAuthPathLength)}`],
  ])('refuses %s', (_case, path) => {
    expect(isOAuthPath(path)).toBe(false);
  });
});

describe('parseOAuthIssuer', () => {
  it('splits an issuer with a path into origin and path', () => {
    expect(
      parseOAuthIssuer('https://login.example.org/realms/ecclium'),
    ).toEqual({
      ok: true,
      issuer: 'https://login.example.org/realms/ecclium',
      origin: 'https://login.example.org',
      path: '/realms/ecclium',
    });
  });

  it('keeps a slash at the end in the issuer and leaves it out of the path', () => {
    expect(
      parseOAuthIssuer('https://login.example.org/realms/ecclium/'),
    ).toEqual({
      ok: true,
      issuer: 'https://login.example.org/realms/ecclium/',
      origin: 'https://login.example.org',
      path: '/realms/ecclium',
    });
  });

  it.each([
    ['https://login.example.org', 'https://login.example.org'],
    ['https://login.example.org/', 'https://login.example.org/'],
    ['https://login.example.org:8443', 'https://login.example.org:8443'],
  ])('takes %s without a path', (input, issuer) => {
    expect(parseOAuthIssuer(input)).toEqual({
      ok: true,
      issuer,
      origin: input.endsWith('/') ? input.slice(0, -1) : input,
      path: '',
    });
  });

  it('takes a path of the longest length', () => {
    const path = `/${'a'.repeat(maxOAuthIssuerPathLength - 1)}`;
    expect(parseOAuthIssuer(`${origin}${path}`)).toMatchObject({
      ok: true,
      path,
    });
  });

  it.each([
    ['http://login.example.org/realms/ecclium', 'url_not_https'],
    ['https://user@login.example.org/realms/ecclium', 'url_credentials'],
    ['https://login.example.org/realms/ecclium?x=1', 'url_path'],
    ['https://login.example.org/realms/ecclium?', 'url_path'],
    ['https://login.example.org/realms/ecclium#x', 'url_path'],
    ['https://login.example.org/realms//ecclium', 'url_path'],
    ['https://login.example.org/realms/ecclium//', 'url_path'],
    ['https://login.example.org/realms/%65cclium', 'url_path'],
    ['https://login.example.org/realms/a:b', 'url_path'],
    [`${origin}/${'a'.repeat(maxOAuthIssuerPathLength)}`, 'url_path'],
    ['https://192.0.2.1/realms/ecclium', 'url_ip_address'],
    ['https://localhost/realms/ecclium', 'url_localhost'],
    ['https://login/realms/ecclium', 'url_single_label'],
    ['https://login.example.org:0/realms', 'url_port'],
    ['https://Login.example.org/realms/ecclium', 'url_not_canonical'],
    ['https://login.example.org:443/realms/ecclium', 'url_not_canonical'],
    ['https://login.example.org/realms/./ecclium', 'url_not_canonical'],
    ['https://login.example.org/realms/../ecclium', 'url_not_canonical'],
    ['https://login.example.org\\realms', 'url_not_canonical'],
    ['not an address', 'url_invalid'],
    [`https://${'a'.repeat(600)}.example.org`, 'url_too_long'],
  ])('refuses %s with %s', (input, code) => {
    expect(parseOAuthIssuer(input)).toEqual({ ok: false, code });
  });

  it('refuses a value that is no string with a TypeError', () => {
    expect(() => parseOAuthIssuer(42 as unknown as string)).toThrow(TypeError);
  });

  it('never repeats a refused issuer', () => {
    const refused = parseOAuthIssuer(
      'https://max.mustermann@login.example.org/realms/ecclium',
    );
    expect(JSON.stringify(refused)).not.toContain('mustermann');
  });
});

describe('parseOAuthKeysAddress', () => {
  it('takes the address of the keys of Keycloak', () => {
    expect(
      parseOAuthKeysAddress(
        'https://login.example.org/realms/ecclium/protocol/openid-connect/certs',
      ),
    ).toEqual({
      ok: true,
      origin: 'https://login.example.org',
      path: '/realms/ecclium/protocol/openid-connect/certs',
      host: 'login.example.org',
    });
  });

  it.each([
    ['http://login.example.org/certs', 'url_not_https'],
    ['https://login.example.org', 'url_path'],
    ['https://login.example.org/certs/', 'url_path'],
    ['https://login.example.org/certs?x=1', 'url_path'],
    ['https://login.example.org/certs#x', 'url_path'],
    ['https://user@login.example.org/certs', 'url_credentials'],
    ['https://192.0.2.1/certs', 'url_ip_address'],
    ['https://login.example.org/a/./certs', 'url_not_canonical'],
  ])('refuses %s with %s', (input, code) => {
    expect(parseOAuthKeysAddress(input)).toEqual({ ok: false, code });
  });

  it('gives only paths the transport to the sign-in service takes', () => {
    const inputs = [
      'https://login.example.org/a.b/c~d/e_f-g',
      'https://login.example.org/.well-known/jwks.json',
      `https://login.example.org/${'a'.repeat(255)}`,
    ];
    for (const input of inputs) {
      const checked = parseOAuthKeysAddress(input);
      expect(checked.ok && isOAuthPath(checked.path)).toBe(true);
      expect(checked).toEqual(parseModelEndpoint(input));
    }
  });
});
