import { describe, expect, it } from 'vitest';

import { HttpTransportError } from '../http/index.js';
import {
  oauthMetadataPaths,
  type OAuthRead,
  readOAuthMetadata,
} from './metadata.js';

// The metadata of the sign-in service (ADR 0074), read through a function
// that stands in for the transport. Hosts under example.org (RFC 2606).

const issuer = 'https://login.example.org/realms/ecclium';
const keysAddress = `${issuer}/protocol/openid-connect/certs`;
const places = [
  '/.well-known/oauth-authorization-server/realms/ecclium',
  '/.well-known/openid-configuration/realms/ecclium',
  '/realms/ecclium/.well-known/openid-configuration',
];

const json = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));

const metadata = (members: Record<string, unknown> = {}): Uint8Array =>
  json({
    issuer,
    authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
    jwks_uri: keysAddress,
    ...members,
  });

// A reader that answers each place from a list, in order, and notes which
// places it was asked for.
const reader = (
  ...answers: (Uint8Array | Error)[]
): { read: OAuthRead; asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    read: (path: string) => {
      asked.push(path);
      const answer = answers.shift();
      if (answer === undefined) throw new Error('No answer is left.');
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  };
};

describe('oauthMetadataPaths', () => {
  it('gives three places for an issuer with a path, in the order of MCP', () => {
    expect(oauthMetadataPaths(issuer)).toEqual(places);
    expect(Object.isFrozen(oauthMetadataPaths(issuer))).toBe(true);
  });

  it('leaves the slash at the end of the issuer out of the places', () => {
    expect(oauthMetadataPaths(`${issuer}/`)).toEqual(places);
  });

  it.each(['https://login.example.org', 'https://login.example.org/'])(
    'gives two places at the root for %s',
    (input) => {
      expect(oauthMetadataPaths(input)).toEqual([
        '/.well-known/oauth-authorization-server',
        '/.well-known/openid-configuration',
      ]);
    },
  );

  it('refuses an issuer that is not checked', () => {
    expect(() => oauthMetadataPaths('http://login.example.org')).toThrow(
      TypeError,
    );
  });
});

describe('readOAuthMetadata', () => {
  it('takes the first place that answers and pins the address of the keys', async () => {
    const { read, asked } = reader(metadata());
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: true,
      keysOrigin: 'https://login.example.org',
      keysPath: '/realms/ecclium/protocol/openid-connect/certs',
      clientDocuments: { announced: false, publicClients: false, s256: false },
    });
    expect(asked).toEqual([places[0]]);
  });

  it('goes on to the next place after a status or a redirect', async () => {
    const { read, asked } = reader(
      new HttpTransportError('status'),
      new HttpTransportError('redirect'),
      metadata(),
    );
    const result = await readOAuthMetadata({ issuer, read });
    expect(result.ok).toBe(true);
    expect(asked).toEqual(places);
  });

  it('says what the metadata tell clients with a metadata document (ADR 0037)', async () => {
    const said = async (members: Record<string, unknown>) => {
      const { read } = reader(metadata(members));
      const result = await readOAuthMetadata({ issuer, read });
      return result.ok ? result.clientDocuments : result.problem;
    };
    await expect(
      said({
        client_id_metadata_document_supported: true,
        token_endpoint_auth_methods_supported: ['private_key_jwt', 'none'],
        code_challenge_methods_supported: ['plain', 'S256'],
      }),
    ).resolves.toEqual({ announced: true, publicClients: true, s256: true });
    // Only the boolean true and an entry of a list count, never a text
    // that contains the value.
    await expect(
      said({
        client_id_metadata_document_supported: 'true',
        token_endpoint_auth_methods_supported: 'none',
        code_challenge_methods_supported: ['s256', ['S256']],
      }),
    ).resolves.toEqual({ announced: false, publicClients: false, s256: false });
  });

  it('refuses keys on another origin than the issuer (ADR 0074)', async () => {
    for (const address of [
      'https://keys.example.org/ecclium/jwks',
      'https://login.example.org:8443/ecclium/jwks',
      'https://example.org/ecclium/jwks',
    ]) {
      const { read } = reader(metadata({ jwks_uri: address }));
      await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
        ok: false,
        problem: 'keys_origin',
      });
    }
  });

  it('takes keys only on the one origin the operator allowed', async () => {
    const keysOrigin = 'https://keys.example.org';
    const taken = reader(
      metadata({ jwks_uri: 'https://keys.example.org/ecclium/jwks' }),
    );
    await expect(
      readOAuthMetadata({ issuer, read: taken.read, keysOrigin }),
    ).resolves.toEqual({
      ok: true,
      keysOrigin,
      keysPath: '/ecclium/jwks',
      clientDocuments: { announced: false, publicClients: false, s256: false },
    });
    // The allowed origin replaces that of the issuer, it does not add one.
    const refused = reader(metadata());
    await expect(
      readOAuthMetadata({ issuer, read: refused.read, keysOrigin }),
    ).resolves.toEqual({ ok: false, problem: 'keys_origin' });
  });

  it('throws for an origin of the keys that is not checked', () => {
    const { read } = reader(metadata());
    for (const keysOrigin of [
      'https://keys.example.org/',
      'http://keys.example.org',
      'https://keys.example.org/jwks',
      '',
    ]) {
      expect(() => readOAuthMetadata({ issuer, read, keysOrigin })).toThrow(
        TypeError,
      );
    }
  });

  it('is missing when no place answers with 2xx', async () => {
    const { read, asked } = reader(
      new HttpTransportError('status'),
      new HttpTransportError('status'),
      new HttpTransportError('status'),
    );
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'missing',
    });
    expect(asked).toEqual(places);
  });

  it.each([
    'connect',
    'proxy',
    'tls',
    'timeout',
    'aborted',
    'interrupted',
    'failed',
  ] as const)(
    'stops at once with unreachable after the failure %s',
    async (category) => {
      const { read, asked } = reader(new HttpTransportError(category));
      await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
        ok: false,
        problem: 'unreachable',
      });
      expect(asked).toEqual([places[0]]);
    },
  );

  it.each(['too_large', 'encoding'] as const)(
    'refuses an answer 2xx it cannot take (%s) as form',
    async (category) => {
      const { read } = reader(new HttpTransportError(category));
      await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
        ok: false,
        problem: 'form',
      });
    },
  );

  it.each([
    ['a refused place', new HttpTransportError('refused')],
    ['an error the transport never throws', new Error('boom')],
    [
      'a proxy of an error',
      new Proxy(new HttpTransportError('status'), {}) as Error,
    ],
  ])('ends with internal for %s', async (_case, error) => {
    const { read } = reader(error);
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'internal',
    });
  });

  it.each([
    ['text that is no JSON', new TextEncoder().encode('<html>')],
    ['bytes that are no UTF-8', new Uint8Array([0x7b, 0xff, 0x7d])],
    ['a JSON array', json([issuer])],
    ['JSON null', json(null)],
    ['a JSON string', json(issuer)],
  ])('refuses %s as form', async (_case, body) => {
    const { read } = reader(body);
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'form',
    });
  });

  it.each([
    ['another issuer', 'https://login.example.org/realms/other'],
    ['the issuer with a slash at the end', `${issuer}/`],
    ['the issuer in capitals', issuer.toUpperCase()],
    ['no issuer', undefined],
    ['an issuer that is no text', 42],
  ])('refuses %s', async (_case, value) => {
    const { read } = reader(metadata({ issuer: value }));
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'issuer',
    });
  });

  it('compares the issuer byte by byte, also with a slash at the end', async () => {
    const withSlash = `${issuer}/`;
    const { read } = reader(json({ issuer: withSlash, jwks_uri: keysAddress }));
    await expect(
      readOAuthMetadata({ issuer: withSlash, read }),
    ).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ['no address', undefined],
    ['an address that is no text', ['https://login.example.org/certs']],
    ['an address without https', 'http://login.example.org/certs'],
    ['an address without a path', 'https://login.example.org'],
    ['an address with a query', `${keysAddress}?x=1`],
    ['an address with a fragment', `${keysAddress}#x`],
    ['an address with a user', 'https://user@login.example.org/certs'],
    ['an address with an IP address', 'https://192.0.2.1/certs'],
    ['an address on localhost', 'https://localhost/certs'],
  ])('refuses %s of the keys', async (_case, value) => {
    const { read } = reader(metadata({ jwks_uri: value }));
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'keys_address',
    });
  });

  it('reads only own members of the answer', async () => {
    const { read } = reader(
      new TextEncoder().encode(
        `{"__proto__":{"jwks_uri":"${keysAddress}"},"issuer":"${issuer}"}`,
      ),
    );
    await expect(readOAuthMetadata({ issuer, read })).resolves.toEqual({
      ok: false,
      problem: 'keys_address',
    });
  });

  it('returns nothing of the answer but the checked origin and path and three booleans', async () => {
    const { read } = reader(
      metadata({
        registration_endpoint: `${issuer}/clients`,
        secret: 'canary',
      }),
    );
    const result = await readOAuthMetadata({ issuer, read });
    expect(Object.keys(result).sort()).toEqual([
      'clientDocuments',
      'keysOrigin',
      'keysPath',
      'ok',
    ]);
    expect(JSON.stringify(result)).not.toContain('canary');
  });

  it('refuses an issuer that is not checked and a reader that is no function', () => {
    const { read } = reader();
    expect(() =>
      readOAuthMetadata({ issuer: 'https://Login.example.org', read }),
    ).toThrow(TypeError);
    expect(() =>
      readOAuthMetadata({ issuer, read: 'read' as unknown as OAuthRead }),
    ).toThrow(TypeError);
  });
});
