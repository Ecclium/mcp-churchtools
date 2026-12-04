/**
 * The public keys of the sign-in service in the OAuth mode (ADR 0074): a
 * JSON Web Key Set, as the outbound path fetched it, checked and turned
 * into a local set of keys of jose. The local set never fetches anything:
 * the remote set of jose would open a connection with the global fetch,
 * past the outbound path and its host allow-list (ADR 0056).
 *
 * Only keys that can verify a token with one of the configured algorithms
 * stay in the set. A key for encryption, a key with private parts, a key
 * of another kind and a key whose own algorithm is not configured are left
 * out, so that the set holds nothing a token could choose past the list of
 * algorithms.
 *
 * @packageDocumentation
 */
import { Buffer } from 'node:buffer';
import { isProxy } from 'node:util/types';

import { createLocalJWKSet, type JWTVerifyGetKey } from 'jose';

/**
 * The algorithms a token may be signed with, all asymmetric (ADR 0074):
 * ECDSA, EdDSA, RSASSA-PKCS1-v1_5 and RSASSA-PSS. `none` and the
 * algorithms with a shared secret are never among them.
 */
export const oauthAlgorithms = Object.freeze([
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
  'Ed25519',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
] as const);

/** An algorithm a token may be signed with. */
export type OAuthAlgorithm = (typeof oauthAlgorithms)[number];

/** The algorithms of the configuration unless the operator names others. */
export const defaultOAuthAlgorithms: readonly OAuthAlgorithm[] = Object.freeze([
  'ES256',
  'EdDSA',
]);

/** The most keys a set may hold, used or left out. */
export const maxOAuthKeys = 32;

/** The longest key ID the server takes, in characters. */
export const maxOAuthKeyIdLength = 256;

/**
 * Tells whether a value is an algorithm of the list, compared exactly.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isOAuthAlgorithm('ES256'); // true
 * isOAuthAlgorithm('none'); // false
 * ```
 */
export function isOAuthAlgorithm(value: unknown): value is OAuthAlgorithm {
  return (oauthAlgorithms as readonly unknown[]).includes(value);
}

/** A checked set of keys, frozen. */
export interface OAuthKeySet {
  /** How many keys of the set may verify a token. */
  readonly size: number;
  /**
   * Tells whether a key of the set carries the key ID, compared exactly.
   *
   * @param kid - The key ID of a token.
   */
  readonly knows: (kid: string) => boolean;
  /** The local set of jose, which picks the key for a token. */
  readonly getKey: JWTVerifyGetKey;
}

/**
 * The keys for the key ID of a token, or why there are none: `key` when no
 * key of the set carries the ID, `keys` when the server holds no set it may
 * use, a fault of the server (ADR 0074).
 */
export type OAuthKeysFor =
  | { readonly ok: true; readonly keySet: OAuthKeySet }
  | { readonly ok: false; readonly reason: 'key' | 'keys' };

/**
 * Where the check of a JWT finds the keys for the key ID of a token: a
 * fixed set, or the cache of the keys of the sign-in service, which the
 * outbound path fills.
 */
export interface OAuthKeySource {
  /**
   * Gives the keys for a key ID, or for a token without one. It never
   * rejects.
   *
   * @param kid - The key ID of the token, if it has one.
   */
  readonly keysFor: (kid: string | undefined) => Promise<OAuthKeysFor>;
}

/**
 * Makes a source of keys that always gives the same set: for a token
 * without a key ID, or with one the set knows; `key` for any other.
 *
 * @param keySet - The set.
 * @returns The source, frozen.
 * @example
 * ```ts
 * const read = createOAuthKeySet(jwks, ['ES256']);
 * if (read.ok) createStaticOAuthKeySource(read.keySet);
 * ```
 */
export function createStaticOAuthKeySource(
  keySet: OAuthKeySet,
): OAuthKeySource {
  const found: OAuthKeysFor = Object.freeze({ ok: true, keySet });
  const unknown: OAuthKeysFor = Object.freeze({ ok: false, reason: 'key' });
  return Object.freeze({
    keysFor: (kid: string | undefined): Promise<OAuthKeysFor> =>
      Promise.resolve(kid === undefined || keySet.knows(kid) ? found : unknown),
  });
}

/**
 * Why a set of keys cannot be used:
 *
 * - `form`: it is no object with a list `keys` of at most 32 objects;
 * - `none`: no key of it can verify a token with a configured algorithm.
 */
export type OAuthKeySetProblem = 'form' | 'none';

/** A checked set of keys, or why it cannot be used. */
export type OAuthKeySetResult =
  | { readonly ok: true; readonly keySet: OAuthKeySet }
  | { readonly ok: false; readonly problem: OAuthKeySetProblem };

// The curve of each kind of key per algorithm, and the kind itself.
const curves: Readonly<Record<OAuthAlgorithm, string | undefined>> =
  Object.freeze({
    ES256: 'P-256',
    ES384: 'P-384',
    ES512: 'P-521',
    EdDSA: 'Ed25519',
    Ed25519: 'Ed25519',
    RS256: undefined,
    RS384: undefined,
    RS512: undefined,
    PS256: undefined,
    PS384: undefined,
    PS512: undefined,
  });

const kindOf = (algorithm: OAuthAlgorithm): 'EC' | 'OKP' | 'RSA' => {
  if (algorithm.startsWith('ES')) return 'EC';
  if (algorithm.startsWith('Ed')) return 'OKP';
  return 'RSA';
};

// The members of a key that only a private key or a secret carries.
const privateMembers = Object.freeze(['d', 'p', 'q', 'dp', 'dq', 'qi', 'k']);

// The shortest RSA modulus the set keeps. jose refuses a shorter one only
// when it verifies, which would end the check of a token with failed.
const minModulusBits = 2048;

// The bits of an RSA modulus in base64url, without leading zeros.
const modulusBits = (modulus: string): number => {
  const bytes = Buffer.from(modulus, 'base64url');
  let first = 0;
  while (first < bytes.length && bytes[first] === 0) first += 1;
  const lead = bytes[first];
  return lead === undefined
    ? 0
    : (bytes.length - first - 1) * 8 + 32 - Math.clz32(lead);
};

// An own data property of an object that isPlainObject took, never
// through a getter, which could give another value on every read.
const ownData = (object: object, key: string): unknown => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && 'value' in descriptor
    ? (descriptor.value as unknown)
    : undefined;
};

const isPlainObject = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !isProxy(value);

// Whether a key can verify a token with one of the algorithms, as the
// local set of jose would pick it: of its kind and curve, for signing, with
// its own algorithm among them if it names one.
const usable = (
  key: object,
  algorithms: readonly OAuthAlgorithm[],
): boolean => {
  if (privateMembers.some((member) => Object.hasOwn(key, member))) {
    return false;
  }
  const use = ownData(key, 'use');
  if (use !== undefined && use !== 'sig') return false;
  const operations = ownData(key, 'key_ops');
  if (
    operations !== undefined &&
    (!Array.isArray(operations) || !operations.includes('verify'))
  ) {
    return false;
  }
  const kid = ownData(key, 'kid');
  if (
    kid !== undefined &&
    (typeof kid !== 'string' ||
      kid.length === 0 ||
      kid.length > maxOAuthKeyIdLength)
  ) {
    return false;
  }
  const kty = ownData(key, 'kty');
  const crv = ownData(key, 'crv');
  const own = ownData(key, 'alg');
  if (own !== undefined && !algorithms.includes(own as OAuthAlgorithm)) {
    return false;
  }
  const candidates = own === undefined ? algorithms : [own as OAuthAlgorithm];
  return candidates.some((algorithm) => {
    if (kindOf(algorithm) !== kty) return false;
    if (kty === 'RSA') {
      const modulus = ownData(key, 'n');
      return (
        typeof modulus === 'string' && modulusBits(modulus) >= minModulusBits
      );
    }
    return crv === curves[algorithm];
  });
};

/**
 * Checks a JSON Web Key Set and builds the local set of keys of jose from
 * the keys that can verify a token with one of the algorithms. It reads
 * only own data of plain objects and keeps a copy, so a later change of
 * the value changes nothing.
 *
 * @param jwks - The parsed JSON of the set, such as the outbound path
 *   fetched it from `jwks_uri`.
 * @param algorithms - The configured algorithms.
 * @returns The set, frozen, or `form` or `none`.
 * @example
 * ```ts
 * const read = createOAuthKeySet(parsed, ['ES256', 'EdDSA']);
 * if (read.ok) read.keySet.knows('key-1');
 * ```
 */
export function createOAuthKeySet(
  jwks: unknown,
  algorithms: readonly OAuthAlgorithm[],
): OAuthKeySetResult {
  const keys = isPlainObject(jwks) ? ownData(jwks, 'keys') : undefined;
  if (
    !Array.isArray(keys) ||
    isProxy(keys) ||
    keys.length > maxOAuthKeys ||
    !keys.every(isPlainObject)
  ) {
    return Object.freeze({ ok: false, problem: 'form' });
  }
  const allowed = algorithms.filter(isOAuthAlgorithm);
  let kept: unknown[];
  let getKey: JWTVerifyGetKey;
  try {
    // A copy first, so that the set and the IDs below read the same keys;
    // a value JSON cannot carry, such as a function, fails here.
    kept = structuredClone(keys.filter((key: object) => usable(key, allowed)));
    if (kept.length === 0) return Object.freeze({ ok: false, problem: 'none' });
    getKey = createLocalJWKSet({ keys: kept } as Parameters<
      typeof createLocalJWKSet
    >[0]);
  } catch {
    return Object.freeze({ ok: false, problem: 'form' });
  }
  const kids: ReadonlySet<string> = new Set(
    kept
      .map((key) => ownData(key as object, 'kid'))
      .filter((kid): kid is string => typeof kid === 'string'),
  );
  return Object.freeze({
    ok: true,
    keySet: Object.freeze({
      size: kept.length,
      knows: (kid: string): boolean => kids.has(kid),
      getKey,
    }),
  });
}
