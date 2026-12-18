import {
  compactJwt,
  createTestIssuer,
  signHmacJwt,
  type TestIssuer,
} from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import {
  createJwtCheck,
  isOAuthScopeName,
  isOAuthSubject,
  type JwtCheckOptions,
  maxJwtLength,
  maxOAuthSubjectLength,
} from './check.js';
import {
  createOAuthKeySet,
  createStaticOAuthKeySource,
  maxOAuthKeyIdLength,
  type OAuthAlgorithm,
  type OAuthKeySource,
} from './keys.js';

// The negative tests of the check of a JWT in the OAuth mode (ADR 0074),
// each with a token of a test issuer that signs with node:crypto alone.
// Every token is synthetic, with placeholder hosts and a fixed time.

const issuerUrl = 'https://auth.example.org/realms/demo-tenant';
const resource = 'https://mcp.example.org/mcp';
const subject = '0a6c3e1f-2b4d-4e8f-9a1b-3c5d7e9f1a2b';
const nowSeconds = 1_800_000_000;
const clock = { now: (): number => nowSeconds * 1000 };
const scopes = { read: 'ecclium:read', write: 'ecclium:write' };

const es256 = createTestIssuer('ES256', 'key-es256');
const other = createTestIssuer('ES256', 'key-es256');

const claims = (
  over: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> => ({
  iss: issuerUrl,
  aud: resource,
  sub: subject,
  iat: nowSeconds,
  exp: nowSeconds + 300,
  scope: 'openid ecclium:read',
  ...over,
});

const sourceOf = (
  issuers: readonly TestIssuer[],
  algorithms: readonly OAuthAlgorithm[] = ['ES256', 'EdDSA'],
): OAuthKeySource => {
  const read = createOAuthKeySet(
    { keys: issuers.map((issuer) => issuer.jwk) },
    algorithms,
  );
  if (!read.ok) throw new Error(read.problem);
  return createStaticOAuthKeySource(read.keySet);
};

const make = (over: Partial<JwtCheckOptions> = {}) =>
  createJwtCheck({
    issuer: issuerUrl,
    resource,
    algorithms: ['ES256', 'EdDSA'],
    allowJwtType: false,
    scopes,
    clock,
    keys: sourceOf([es256]),
    ...over,
  });

const reasonOf = async (
  token: string,
  over: Partial<JwtCheckOptions> = {},
): Promise<string> => {
  const result = await make(over)(token);
  return result.ok ? 'ok' : result.reason;
};

// The token with its claims replaced, the signature kept.
const withClaims = (
  token: string,
  replaced: Readonly<Record<string, unknown>>,
): string => {
  const [header = '', , signature = ''] = token.split('.');
  const payload = Buffer.from(JSON.stringify(replaced), 'utf8').toString(
    'base64url',
  );
  return `${header}.${payload}.${signature}`;
};

describe('createJwtCheck accepts', () => {
  it('a token of the issuer for this server with the scope to read', async () => {
    const result = await make()(es256.sign(claims()));
    expect(result).toEqual({
      ok: true,
      identity: { source: 'oauth', subject, scopes: ['read'] },
    });
    if (!result.ok) throw new Error('refused');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.identity)).toBe(true);
    expect(Object.isFrozen(result.identity.scopes)).toBe(true);
  });

  it('the scope to write as read and write, like a bearer token with write', async () => {
    const result = await make()(
      es256.sign(claims({ scope: 'ecclium:write profile' })),
    );
    expect(result.ok && result.identity.scopes).toEqual(['read', 'write']);
    const both = await make()(
      es256.sign(claims({ scope: 'ecclium:read ecclium:write' })),
    );
    expect(both.ok && both.identity.scopes).toEqual(['read', 'write']);
  });

  it.each(['EdDSA', 'Ed25519'] as const)(
    'a token signed with %s when it is configured',
    async (algorithm) => {
      const issuer = createTestIssuer(algorithm, 'key-ed');
      expect(
        await reasonOf(issuer.sign(claims()), {
          algorithms: [algorithm],
          keys: sourceOf([issuer], [algorithm]),
        }),
      ).toBe('ok');
    },
  );

  it.each(['RS256', 'PS256', 'ES384', 'ES512'] as const)(
    'a token signed with %s only when the operator names it',
    async (algorithm) => {
      const issuer = createTestIssuer(algorithm, 'key-other');
      expect(
        await reasonOf(issuer.sign(claims()), {
          algorithms: [algorithm],
          keys: sourceOf([issuer], [algorithm]),
        }),
      ).toBe('ok');
      expect(
        await reasonOf(issuer.sign(claims()), {
          keys: sourceOf([es256]),
        }),
      ).toBe('algorithm');
    },
  );

  it('an audience in a list with other entries, as Keycloak sends it with account', async () => {
    expect(
      await reasonOf(es256.sign(claims({ aud: ['account', resource] }))),
    ).toBe('ok');
  });

  it.each(['at+jwt', 'AT+JWT', 'application/at+jwt', 'Application/AT+JWT'])(
    'the type %s, compared as a media type',
    async (typ) => {
      expect(await reasonOf(es256.sign(claims(), { typ }))).toBe('ok');
    },
  );

  it('a token without a key ID when one key fits', async () => {
    expect(await reasonOf(es256.sign(claims(), { kid: undefined }))).toBe('ok');
  });

  it('nbf and exp within the tolerance of 60 seconds', async () => {
    expect(
      await reasonOf(
        es256.sign(claims({ nbf: nowSeconds + 59, exp: nowSeconds - 59 })),
      ),
    ).toBe('ok');
  });
});

describe('createJwtCheck refuses', () => {
  it.each([
    ['another path', 'https://mcp.example.org/mcp/'],
    ['a longer path', 'https://mcp.example.org/mcp/x'],
    ['no path', 'https://mcp.example.org'],
    ['the root', 'https://mcp.example.org/'],
    ['another host', 'https://mcp.example.net/mcp'],
    ['another port', 'https://mcp.example.org:8443/mcp'],
    ['another scheme', 'http://mcp.example.org/mcp'],
    ['another case', 'https://MCP.example.org/mcp'],
    ['a list without the address', ['account', 'https://mcp.example.net/mcp']],
    ['an empty list', []],
  ])('a token for %s with audience', async (_name, aud) => {
    expect(await reasonOf(es256.sign(claims({ aud })))).toBe('audience');
  });

  it('a token without an audience with audience', async () => {
    expect(await reasonOf(es256.sign(claims({ aud: undefined })))).toBe(
      'audience',
    );
  });

  it.each([
    ['another issuer', 'https://auth.example.net/realms/demo-tenant'],
    ['a slash added', `${issuerUrl}/`],
    ['another case', issuerUrl.toUpperCase()],
    ['no issuer', undefined],
  ])('a token of %s with issuer', async (_name, iss) => {
    expect(await reasonOf(es256.sign(claims({ iss })))).toBe('issuer');
  });

  it('a token signed with another key under the same key ID with signature', async () => {
    expect(await reasonOf(other.sign(claims()))).toBe('signature');
  });

  it('a token whose claims were changed after signing with signature', async () => {
    const token = es256.sign(claims());
    expect(
      await reasonOf(withClaims(token, claims({ scope: 'ecclium:write' }))),
    ).toBe('signature');
  });

  it('a token with a broken signature with signature', async () => {
    const token = es256.sign(claims());
    const last = token.at(-2) === 'A' ? 'B' : 'A';
    expect(
      await reasonOf(`${token.slice(0, -2)}${last}${token.slice(-1)}`),
    ).toBe('signature');
  });

  it('a token with another configured algorithm under the key ID of an ES256 key with key', async () => {
    expect(await reasonOf(es256.sign(claims(), { alg: 'EdDSA' }))).toBe('key');
  });

  // Reachable over the network since the server checks a JWT: a configured
  // algorithm under the key ID of a key of another kind must end with the
  // counted reason key, never with failed, which neither counts nor stands
  // in the audit.
  it.each([
    ['ES256 under the key ID of an RSA key', 'ES256', 'key-rs256'],
    ['RS256 under the key ID of an ES256 key', 'RS256', 'key-es256'],
  ] as const)(
    'a token with %s, both configured and both in the set, with key',
    async (_name, alg, kid) => {
      const rs256 = createTestIssuer('RS256', 'key-rs256');
      const signer = alg === 'ES256' ? es256 : rs256;
      const both = { algorithms: ['ES256', 'RS256'] as OAuthAlgorithm[] };
      expect(
        await reasonOf(signer.sign(claims(), { kid }), {
          ...both,
          keys: sourceOf([es256, rs256], both.algorithms),
        }),
      ).toBe('key');
      // The same token under its own key ID passes.
      expect(
        await reasonOf(signer.sign(claims()), {
          ...both,
          keys: sourceOf([es256, rs256], both.algorithms),
        }),
      ).toBe('ok');
    },
  );

  it('a token of a key without its own alg and use', async () => {
    const plain = JSON.parse(
      JSON.stringify({ ...es256.jwk, alg: undefined, use: undefined }),
    ) as Record<string, unknown>;
    const read = createOAuthKeySet({ keys: [plain] }, ['ES256']);
    if (!read.ok) throw new Error(read.problem);
    expect(plain).not.toHaveProperty('alg');
    expect(
      await reasonOf(es256.sign(claims()), {
        keys: createStaticOAuthKeySource(read.keySet),
      }),
    ).toBe('ok');
  });

  it.each([
    ['padding', (token: string) => `${token}=`],
    ['two padding characters', (token: string) => `${token}==`],
    [
      'a space in the signature',
      (token: string) => `${token.slice(0, -4)} ${token.slice(-4)}`,
    ],
    [
      'a line break in the signature',
      (token: string) => `${token.slice(0, -4)}\n${token.slice(-4)}`,
    ],
    ['a plus in the signature', (token: string) => `${token.slice(0, -1)}+`],
    ['a slash in the signature', (token: string) => `${token.slice(0, -1)}/`],
  ])('a signed token with %s with form', async (_name, change) => {
    expect(await reasonOf(change(es256.sign(claims())))).toBe('form');
  });

  it('a token with a key ID the issuer does not know with key', async () => {
    expect(await reasonOf(es256.sign(claims(), { kid: 'key-unknown' }))).toBe(
      'key',
    );
  });

  it('a token without a key ID when no key of its kind is in the set with key', async () => {
    const ed = createTestIssuer('EdDSA', 'key-ed');
    expect(await reasonOf(ed.sign(claims(), { kid: undefined }))).toBe('key');
  });

  it('a token without a key ID when more than one key fits with key', async () => {
    const second = createTestIssuer('ES256', 'key-second');
    expect(
      await reasonOf(es256.sign(claims(), { kid: undefined }), {
        keys: sourceOf([es256, second]),
      }),
    ).toBe('key');
  });

  it('a token past its time by more than 60 seconds with jwt_expired, which does not count', async () => {
    expect(await reasonOf(es256.sign(claims({ exp: nowSeconds - 61 })))).toBe(
      'jwt_expired',
    );
  });

  it.each([
    ['a foreign audience', { aud: 'https://mcp.example.net/mcp' }, 'audience'],
    ['a foreign issuer', { iss: 'https://auth.example.net' }, 'issuer'],
  ])(
    'a token past its time and with %s with the reason that counts',
    async (_name, over, reason) => {
      expect(
        await reasonOf(es256.sign(claims({ exp: nowSeconds - 61, ...over }))),
      ).toBe(reason);
    },
  );

  it('a token past its time and signed with another key with signature', async () => {
    expect(await reasonOf(other.sign(claims({ exp: nowSeconds - 61 })))).toBe(
      'signature',
    );
  });

  it('a token valid only more than 60 seconds ahead with not_yet_valid', async () => {
    expect(await reasonOf(es256.sign(claims({ nbf: nowSeconds + 61 })))).toBe(
      'not_yet_valid',
    );
  });

  it('a token issued more than 60 seconds ahead with not_yet_valid (ADR 0074)', async () => {
    expect(
      await reasonOf(
        es256.sign(claims({ iat: nowSeconds + 61, exp: nowSeconds + 300 })),
      ),
    ).toBe('not_yet_valid');
    expect(await reasonOf(es256.sign(claims({ iat: nowSeconds + 60 })))).toBe(
      'ok',
    );
  });

  it('a token that lives longer than 24 hours with form (ADR 0074)', async () => {
    expect(
      await reasonOf(
        es256.sign(claims({ iat: nowSeconds, exp: nowSeconds + 86_401 })),
      ),
    ).toBe('form');
    expect(
      await reasonOf(
        es256.sign(claims({ iat: nowSeconds, exp: nowSeconds + 86_400 })),
      ),
    ).toBe('ok');
  });

  it.each([
    ['without iat', { iat: undefined }],
    ['with iat as text', { iat: String(nowSeconds) }],
    ['without exp', { exp: undefined }],
    ['with exp as text', { exp: String(nowSeconds + 300) }],
    ['with nbf as text', { nbf: String(nowSeconds) }],
    ['without sub', { sub: undefined }],
  ])('a token %s with form', async (_name, over) => {
    expect(await reasonOf(es256.sign(claims(over)))).toBe('form');
  });

  it('a token with alg none and an empty signature with form', async () => {
    const token = compactJwt(
      { alg: 'none', typ: 'at+jwt' },
      claims(),
      new Uint8Array(),
    );
    expect(await reasonOf(token)).toBe('form');
  });

  it('a token with alg none and any signature with algorithm', async () => {
    const token = compactJwt(
      { alg: 'none', typ: 'at+jwt', kid: es256.kid },
      claims(),
      new Uint8Array([1, 2, 3]),
    );
    expect(await reasonOf(token)).toBe('algorithm');
  });

  it('a token signed with HS256 and the public key as secret with algorithm', async () => {
    const header = { alg: 'HS256', typ: 'at+jwt', kid: es256.kid };
    for (const secret of [
      JSON.stringify(es256.jwk),
      `${String(es256.jwk.x)}${String(es256.jwk.y)}`,
    ]) {
      expect(await reasonOf(signHmacJwt(header, claims(), secret))).toBe(
        'algorithm',
      );
    }
  });

  it.each([
    ['ES256 named as ES384', 'ES384'],
    ['ES256 named as RS256', 'RS256'],
    ['an unknown name', 'XS256'],
    ['no algorithm', undefined],
    ['an algorithm in lower case', 'es256'],
  ])('a token with %s with algorithm', async (_name, alg) => {
    expect(await reasonOf(es256.sign(claims(), { alg }))).toBe('algorithm');
  });

  it.each([
    ['no type', undefined],
    ['the type JWT without the permission', 'JWT'],
    ['another type', 'secevent+jwt'],
    ['a type that is no text', 7],
    ['an empty type', ''],
  ])('a token with %s with type', async (_name, typ) => {
    expect(await reasonOf(es256.sign(claims(), { typ }))).toBe('type');
  });

  it('with the permission, the type JWT besides at+jwt and still no missing type', async () => {
    expect(
      await reasonOf(es256.sign(claims()), {
        allowJwtType: true,
      }),
    ).toBe('ok');
    expect(
      await reasonOf(es256.sign(claims(), { typ: 'JWT' }), {
        allowJwtType: true,
      }),
    ).toBe('ok');
    expect(
      await reasonOf(es256.sign(claims(), { typ: 'jwt' }), {
        allowJwtType: true,
      }),
    ).toBe('ok');
    expect(
      await reasonOf(es256.sign(claims(), { typ: undefined }), {
        allowJwtType: true,
      }),
    ).toBe('type');
    expect(
      await reasonOf(es256.sign(claims(), { typ: 'secevent+jwt' }), {
        allowJwtType: true,
      }),
    ).toBe('type');
  });

  it('a token like an ID token for this server, typ JWT without a scope, with scope', async () => {
    const idToken = es256.sign(
      claims({ scope: undefined, azp: 'demo-client' }),
      { typ: 'JWT' },
    );
    expect(await reasonOf(idToken, { allowJwtType: true })).toBe('scope');
  });

  it('a token like an ID token, typ JWT with the client as audience, also with the permission', async () => {
    const idToken = es256.sign(
      claims({ aud: 'demo-client', scope: undefined, azp: 'demo-client' }),
      { typ: 'JWT' },
    );
    expect(await reasonOf(idToken, { allowJwtType: true })).toBe('audience');
    expect(await reasonOf(idToken)).toBe('type');
  });

  it.each([
    ['no scope', { scope: undefined }],
    ['only scopes of others', { scope: 'openid profile email' }],
    ['a scope that only starts like one', { scope: 'ecclium:reader' }],
    ['scopes as a list', { scope: ['ecclium:read'] }],
    ['the scopes in scp', { scope: undefined, scp: ['ecclium:read'] }],
  ])('a token with %s with scope', async (_name, over) => {
    expect(await reasonOf(es256.sign(claims(over)))).toBe('scope');
  });

  it.each([
    ['an e-mail address', 'max.mustermann@example.org'],
    ['a dot', 'max.mustermann'],
    ['a space', 'max mustermann'],
    ['upper case', '0A6C3E1F-2B4D-4E8F-9A1B-3C5D7E9F1A2B'],
    ['too many characters', 'a'.repeat(maxOAuthSubjectLength + 1)],
    ['no character', ''],
    ['a number', 7],
  ])('a token whose subject has %s with subject', async (_name, sub) => {
    expect(await reasonOf(es256.sign(claims({ sub })))).toBe('subject');
  });

  it('a token with an extension in crit it does not know with form', async () => {
    expect(
      await reasonOf(
        es256.sign(claims(), { crit: ['exp-ecclium'], 'exp-ecclium': 1 }),
      ),
    ).toBe('form');
  });

  it('a token whose signature is no base64url of bytes with form', async () => {
    const [header = '', payload = ''] = es256.sign(claims()).split('.');
    expect(await reasonOf(`${header}.${payload}.A`)).toBe('form');
  });

  it('a signed token whose claims are no object with form', async () => {
    expect(
      await reasonOf(es256.sign([] as unknown as Record<string, unknown>)),
    ).toBe('form');
  });

  it('a token with an unencoded payload with form', async () => {
    expect(
      await reasonOf(es256.sign(claims(), { b64: false, crit: ['b64'] })),
    ).toBe('form');
  });

  it.each([
    ['nothing', ''],
    ['no text', 7],
    ['two parts', 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0'],
    ['four parts', 'a.b.c.d'],
    ['an empty part', 'a..c'],
    ['a space', 'a.b .c'],
    ['padding', 'a.b.c='],
    ['a plus', 'a+.b.c'],
    ['the prefix of a bearer token', 'ecclium_mcp_'],
    ['more characters than the limit', `a.b.${'c'.repeat(maxJwtLength)}`],
    ['a header that is no JSON', 'eA.eyJzdWIiOiJ4In0.c2ln'],
    [
      'a header that is a list',
      `${Buffer.from('[]').toString('base64url')}.eA.eA`,
    ],
  ])('%s with form', async (_name, token) => {
    expect(await make()(token as string)).toEqual({
      ok: false,
      reason: 'form',
    });
  });

  it('a signed token over the limit with form, one under it accepted', async () => {
    const over = es256.sign(claims({ pad: 'x'.repeat(5900) }));
    const under = es256.sign(claims({ pad: 'x'.repeat(5700) }));
    expect(over.length).toBeGreaterThan(maxJwtLength);
    expect(under.length).toBeLessThanOrEqual(maxJwtLength);
    expect(await reasonOf(over)).toBe('form');
    expect(await reasonOf(under)).toBe('ok');
  });

  it.each([
    ['empty', ''],
    ['too long', 'k'.repeat(maxOAuthKeyIdLength + 1)],
    ['no text', 7],
  ])('a token whose key ID is %s with form', async (_name, kid) => {
    expect(await reasonOf(es256.sign(claims(), { kid }))).toBe('form');
  });

  it('a token whose key the platform cannot import with failed, a fault of the sign-in service', async () => {
    const broken = createOAuthKeySet(
      {
        keys: [
          {
            kty: 'EC',
            crv: 'P-256',
            kid: es256.kid,
            x: 'AAAA',
            y: 'AAAA',
          },
        ],
      },
      ['ES256'],
    );
    if (!broken.ok) throw new Error(broken.problem);
    expect(
      await reasonOf(es256.sign(claims()), {
        keys: createStaticOAuthKeySource(broken.keySet),
      }),
    ).toBe('failed');
  });

  it('a token when the source holds no keys with keys, a fault of the server', async () => {
    const keys: OAuthKeySource = {
      keysFor: () => Promise.resolve({ ok: false, reason: 'keys' }),
    };
    expect(await reasonOf(es256.sign(claims()), { keys })).toBe('keys');
  });

  it('a token when the source rejects or the clock has no time with failed', async () => {
    const keys: OAuthKeySource = {
      keysFor: () => Promise.reject(new Error(es256.sign(claims()))),
    };
    expect(await reasonOf(es256.sign(claims()), { keys })).toBe('failed');
    expect(
      await reasonOf(es256.sign(claims()), {
        clock: { now: () => Number.NaN },
      }),
    ).toBe('failed');
    expect(
      await reasonOf(es256.sign(claims()), {
        clock: {
          now: () => {
            throw new Error('no clock');
          },
        },
      }),
    ).toBe('failed');
  });

  it('never gives back the token or a value of its claims', async () => {
    const token = es256.sign(
      claims({ sub: 'max.mustermann@example.org', exp: nowSeconds - 61 }),
    );
    for (const over of [{}, { allowJwtType: true }]) {
      const result = await make(over)(token);
      const text = JSON.stringify(result);
      expect(text).not.toContain('mustermann');
      expect(text).not.toContain(token.slice(0, 20));
      expect(Object.keys(result).sort()).toEqual(['ok', 'reason']);
      expect(result).toEqual({ ok: false, reason: 'jwt_expired' });
    }
  });
});

describe('the options of createJwtCheck', () => {
  const valid: JwtCheckOptions = {
    issuer: issuerUrl,
    resource,
    algorithms: ['ES256'],
    allowJwtType: false,
    scopes,
    clock,
    keys: sourceOf([es256]),
  };

  it.each([
    ['an empty issuer', { issuer: '' }],
    ['an empty address', { resource: '' }],
    ['no algorithm', { algorithms: [] }],
    ['an algorithm with a secret', { algorithms: ['HS256'] }],
    ['none as algorithm', { algorithms: ['none'] }],
    ['a type permission that is no boolean', { allowJwtType: 'yes' }],
    ['the same scope twice', { scopes: { read: 'x', write: 'x' } }],
    ['a scope with a space', { scopes: { read: 'a b', write: 'c' } }],
    ['a scope missing', { scopes: { read: 'a' } }],
    ['no scopes', { scopes: null }],
    ['no clock', { clock: {} }],
    ['no keys', { keys: {} }],
  ])('refuses %s', (_name, over) => {
    expect(() =>
      createJwtCheck({ ...valid, ...over } as unknown as JwtCheckOptions),
    ).toThrow(TypeError);
  });

  it('keeps a copy of the algorithms and the scopes', async () => {
    const algorithms: OAuthAlgorithm[] = ['ES256'];
    const names = { read: 'ecclium:read', write: 'ecclium:write' };
    const check = createJwtCheck({
      ...valid,
      algorithms,
      scopes: names,
    });
    algorithms.push('RS256');
    names.read = 'other:read';
    expect(await check(es256.sign(claims()))).toMatchObject({ ok: true });
    const rs256 = createTestIssuer('RS256', es256.kid);
    expect(await check(rs256.sign(claims()))).toEqual({
      ok: false,
      reason: 'algorithm',
    });
  });
});

describe('isOAuthSubject and isOAuthScopeName', () => {
  it('take a neutral subject only', () => {
    expect(isOAuthSubject(subject)).toBe(true);
    expect(isOAuthSubject('12345')).toBe(true);
    expect(isOAuthSubject('a_b-c')).toBe(true);
    expect(isOAuthSubject('a'.repeat(maxOAuthSubjectLength))).toBe(true);
    expect(isOAuthSubject('A')).toBe(false);
    expect(isOAuthSubject('a.b')).toBe(false);
    expect(isOAuthSubject(undefined)).toBe(false);
  });

  it('take a scope token of RFC 6749 only', () => {
    expect(isOAuthScopeName('ecclium:read')).toBe(true);
    expect(isOAuthScopeName('a!#[]~')).toBe(true);
    expect(isOAuthScopeName('x'.repeat(128))).toBe(true);
    expect(isOAuthScopeName('x'.repeat(129))).toBe(false);
    expect(isOAuthScopeName('')).toBe(false);
    expect(isOAuthScopeName('a"b')).toBe(false);
    expect(isOAuthScopeName('a\\b')).toBe(false);
    expect(isOAuthScopeName('a\u00e4')).toBe(false);
    expect(isOAuthScopeName(7)).toBe(false);
  });
});
