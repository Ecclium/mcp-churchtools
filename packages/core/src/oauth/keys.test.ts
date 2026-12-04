import { generateKeyPairSync, type JsonWebKey } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  createOAuthKeySet,
  defaultOAuthAlgorithms,
  isOAuthAlgorithm,
  maxOAuthKeyIdLength,
  maxOAuthKeys,
  type OAuthKeySet,
  oauthAlgorithms,
} from './keys.js';

// Synthetic public keys of the kinds the set takes, each exported as a JWK
// by Node.js. No key of a real service.
const ecKey = (namedCurve: string): JsonWebKey =>
  generateKeyPairSync('ec', { namedCurve }).publicKey.export({ format: 'jwk' });
const edKey = (): JsonWebKey =>
  generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' });
const rsaKey = (modulusLength: number): JsonWebKey =>
  generateKeyPairSync('rsa', { modulusLength }).publicKey.export({
    format: 'jwk',
  });

const p256 = ecKey('P-256');
const ed = edKey();
const rsa = rsaKey(2048);

const keySetOf = (
  keys: unknown,
  algorithms = defaultOAuthAlgorithms,
): OAuthKeySet => {
  const read = createOAuthKeySet({ keys }, algorithms);
  if (!read.ok) throw new Error(read.problem);
  return read.keySet;
};

describe('the algorithms of the OAuth mode', () => {
  it('lists only asymmetric algorithms and takes ES256 and EdDSA by default', () => {
    expect(oauthAlgorithms).not.toContain('none');
    expect(oauthAlgorithms.some((name) => name.startsWith('HS'))).toBe(false);
    expect(defaultOAuthAlgorithms).toEqual(['ES256', 'EdDSA']);
    expect(Object.isFrozen(oauthAlgorithms)).toBe(true);
    expect(Object.isFrozen(defaultOAuthAlgorithms)).toBe(true);
  });

  it('tells an algorithm of the list exactly', () => {
    expect(isOAuthAlgorithm('ES256')).toBe(true);
    expect(isOAuthAlgorithm('es256')).toBe(false);
    expect(isOAuthAlgorithm('none')).toBe(false);
    expect(isOAuthAlgorithm('HS256')).toBe(false);
    expect(isOAuthAlgorithm(undefined)).toBe(false);
  });
});

describe('createOAuthKeySet', () => {
  it('keeps a key for signing with its ID and gives a key of jose for a header', async () => {
    const keySet = keySetOf([{ ...p256, kid: 'key-1', use: 'sig' }]);
    expect(keySet.size).toBe(1);
    expect(keySet.knows('key-1')).toBe(true);
    expect(keySet.knows('key-2')).toBe(false);
    expect(Object.isFrozen(keySet)).toBe(true);
    const key = (await keySet.getKey(
      { alg: 'ES256', kid: 'key-1' },
      { payload: '', signature: '' },
    )) as { readonly type: string };
    expect(key.type).toBe('public');
  });

  it('keeps keys of every kind of the configured algorithms', () => {
    const keySet = keySetOf(
      [
        { ...p256, kid: 'ec' },
        { ...ed, kid: 'ed' },
        { ...rsa, kid: 'rsa', alg: 'RS256' },
        { ...ecKey('P-384'), kid: 'p384' },
        { ...ecKey('P-521'), kid: 'p521' },
      ],
      oauthAlgorithms,
    );
    expect(keySet.size).toBe(5);
  });

  it.each([
    ['a key for encryption', { ...p256, kid: 'x', use: 'enc' }],
    ['a key whose operations do not verify', { ...p256, key_ops: ['encrypt'] }],
    ['a key with operations that are no list', { ...p256, key_ops: 'verify' }],
    ['a key with private parts', { ...p256, d: 'AAAA' }],
    ['a secret', { kty: 'oct', k: 'AAAA' }],
    ['a key with an empty ID', { ...p256, kid: '' }],
    [
      'a key with an ID over the limit',
      { ...p256, kid: 'k'.repeat(maxOAuthKeyIdLength + 1) },
    ],
    ['a key with an ID that is no text', { ...p256, kid: 7 }],
    ['a key whose own algorithm is not configured', { ...p256, alg: 'ES384' }],
    ['a key whose own algorithm is unknown', { ...p256, alg: 'HS256' }],
    ['a key of another kind', rsa],
    ['a key of another curve', ecKey('P-384')],
  ])('leaves out %s', (_name, key) => {
    const keySet = keySetOf([key, { ...p256, kid: 'kept' }]);
    expect(keySet.size).toBe(1);
    expect(keySet.knows('kept')).toBe(true);
    expect(keySet.knows('x')).toBe(false);
  });

  it('leaves out an RSA key under 2048 bits and keeps one of 2048', () => {
    const keySet = keySetOf(
      [
        { ...rsaKey(1024), kid: 'short' },
        { ...rsaKey(2047), kid: 'one-bit-short' },
        { ...rsa, kid: 'long' },
        { ...rsa, n: '', kid: 'empty' },
        { ...rsa, n: 'AAAA', kid: 'zeros' },
      ],
      ['RS256'],
    );
    expect(keySet.size).toBe(1);
    expect(keySet.knows('long')).toBe(true);
    expect(keySet.knows('short')).toBe(false);
    expect(keySet.knows('one-bit-short')).toBe(false);
  });

  it('keeps an ID of exactly the limit', () => {
    const kid = 'k'.repeat(maxOAuthKeyIdLength);
    expect(keySetOf([{ ...p256, kid }]).knows(kid)).toBe(true);
  });

  it('gives none for a set without a usable key', () => {
    expect(
      createOAuthKeySet({ keys: [{ ...p256, use: 'enc' }] }, ['ES256']),
    ).toEqual({ ok: false, problem: 'none' });
    expect(createOAuthKeySet({ keys: [] }, ['ES256'])).toEqual({
      ok: false,
      problem: 'none',
    });
    expect(createOAuthKeySet({ keys: [p256] }, [])).toEqual({
      ok: false,
      problem: 'none',
    });
  });

  it.each([
    ['no object', 'keys'],
    ['null', null],
    ['a list', [p256]],
    ['an object without keys', {}],
    ['keys that are no list', { keys: p256 }],
    ['a key that is no object', { keys: [p256, 'key'] }],
    ['a key that is a list', { keys: [[]] }],
    ['a key that is null', { keys: [null] }],
    [
      'more keys than the limit',
      { keys: Array.from({ length: maxOAuthKeys + 1 }, () => p256) },
    ],
    ['a proxy', new Proxy({ keys: [p256] }, {})],
    [
      'keys behind a getter',
      Object.defineProperty({}, 'keys', {
        get: () => [p256],
        enumerable: true,
      }),
    ],
    ['a proxy as the list', { keys: new Proxy([p256], {}) }],
    ['a proxy as a key', { keys: [new Proxy(p256, {})] }],
  ])('gives form for %s', (_name, jwks) => {
    expect(createOAuthKeySet(jwks, ['ES256'])).toEqual({
      ok: false,
      problem: 'form',
    });
  });

  it('keeps as many keys as the limit allows', () => {
    const keys = Array.from({ length: maxOAuthKeys }, (_, index) => ({
      ...p256,
      kid: `key-${String(index)}`,
    }));
    expect(keySetOf(keys).size).toBe(maxOAuthKeys);
  });

  it('gives form for a key that JSON cannot carry', () => {
    expect(
      createOAuthKeySet({ keys: [{ ...p256, kid: 'k', alg: 'ES256' }] }, [
        'ES256',
      ]).ok,
    ).toBe(true);
    // A function is no value of JSON; the copy of the set fails.
    expect(
      createOAuthKeySet({ keys: [{ ...p256, ext: () => undefined }] }, [
        'ES256',
      ]),
    ).toEqual({ ok: false, problem: 'form' });
  });

  it('keeps a copy, so a later change of the set changes nothing', () => {
    const key = { ...p256, kid: 'key-1' };
    const keys = [key];
    const keySet = keySetOf(keys);
    key.kid = 'key-2';
    keys.push({ ...p256, kid: 'key-3' });
    expect(keySet.knows('key-1')).toBe(true);
    expect(keySet.knows('key-2')).toBe(false);
    expect(keySet.size).toBe(1);
  });
});
