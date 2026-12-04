/**
 * A test issuer of JWT access tokens for the OAuth mode (ADR 0074). Its
 * keys and signatures come from node:crypto alone, so that the tests of the
 * check never verify jose with jose. Every issuer makes new synthetic keys;
 * none belongs to a real service.
 *
 * @packageDocumentation
 */
import {
  constants,
  createHmac,
  generateKeyPairSync,
  type JsonWebKey,
  type KeyObject,
  sign as signWith,
} from 'node:crypto';

/** The algorithms the test issuer signs with. */
export type TestIssuerAlgorithm =
  'ES256' | 'ES384' | 'ES512' | 'EdDSA' | 'Ed25519' | 'RS256' | 'PS256';

/** The public key of a test issuer, as a member of a JSON Web Key Set. */
export type TestIssuerJwk = JsonWebKey & {
  readonly kid: string;
  readonly use: 'sig';
  readonly alg: TestIssuerAlgorithm;
};

/** A test issuer with one key pair. */
export interface TestIssuer {
  /** The algorithm of its key. */
  readonly algorithm: TestIssuerAlgorithm;
  /** The key ID of its key. */
  readonly kid: string;
  /** Its public key with `kid`, `use` and `alg`. */
  readonly jwk: TestIssuerJwk;
  /** A JSON Web Key Set with its public key only. */
  readonly jwks: { readonly keys: readonly TestIssuerJwk[] };
  /**
   * Signs a token. The header holds `alg`, `typ: at+jwt` and `kid` unless
   * `header` sets another value; a member set to `undefined` is left out.
   *
   * @param claims - The claims of the token.
   * @param header - Members of the header that replace or remove those
   *   above, or add others.
   */
  readonly sign: (
    claims: Readonly<Record<string, unknown>>,
    header?: Readonly<Record<string, unknown>>,
  ) => string;
}

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/**
 * Builds a compact JWT from a header, claims and a signature, as given: no
 * check, no signing. For tokens a test breaks on purpose.
 *
 * @param header - The header, any value JSON takes.
 * @param claims - The claims, any value JSON takes.
 * @param signature - The bytes of the signature, empty for `alg: none`.
 * @returns The three parts in base64url, joined by dots.
 * @example
 * ```ts
 * compactJwt({ alg: 'none' }, { sub: 'person-id-1' }, new Uint8Array());
 * ```
 */
export function compactJwt(
  header: unknown,
  claims: unknown,
  signature: Uint8Array,
): string {
  return `${encode(header)}.${encode(claims)}.${Buffer.from(signature).toString('base64url')}`;
}

/**
 * Signs a token with HMAC, as an attacker would who takes a public key for
 * the secret of `HS256`.
 *
 * @param header - The header, such as `{ alg: 'HS256', typ: 'at+jwt' }`.
 * @param claims - The claims.
 * @param secret - The secret, such as the text of a public key.
 * @returns The compact JWT.
 * @example
 * ```ts
 * signHmacJwt({ alg: 'HS256' }, claims, JSON.stringify(issuer.jwk));
 * ```
 */
export function signHmacJwt(
  header: Readonly<Record<string, unknown>>,
  claims: Readonly<Record<string, unknown>>,
  secret: string | Uint8Array,
): string {
  const input = `${encode(header)}.${encode(claims)}`;
  const signature = createHmac('sha256', secret).update(input).digest();
  return `${input}.${signature.toString('base64url')}`;
}

// A new key pair for the algorithm, from node:crypto.
const keyPairOf = (
  algorithm: TestIssuerAlgorithm,
): { readonly privateKey: KeyObject; readonly publicKey: KeyObject } => {
  switch (algorithm) {
    case 'ES256':
      return generateKeyPairSync('ec', { namedCurve: 'P-256' });
    case 'ES384':
      return generateKeyPairSync('ec', { namedCurve: 'P-384' });
    case 'ES512':
      return generateKeyPairSync('ec', { namedCurve: 'P-521' });
    case 'EdDSA':
    case 'Ed25519':
      return generateKeyPairSync('ed25519');
    case 'RS256':
    case 'PS256':
      return generateKeyPairSync('rsa', { modulusLength: 2048 });
  }
};

// The signature of the signing input with the private key, in the form
// JWS takes: ECDSA as r and s side by side, RSA-PSS with a salt as long as
// the hash.
const signatureOf = (
  algorithm: TestIssuerAlgorithm,
  privateKey: KeyObject,
  input: Buffer,
): Buffer => {
  switch (algorithm) {
    case 'ES256':
      return signWith('sha256', input, {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
    case 'ES384':
      return signWith('sha384', input, {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
    case 'ES512':
      return signWith('sha512', input, {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
    case 'EdDSA':
    case 'Ed25519':
      return signWith(null, input, privateKey);
    case 'RS256':
      return signWith('sha256', input, privateKey);
    case 'PS256':
      return signWith('sha256', input, {
        key: privateKey,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32,
      });
  }
};

/**
 * Makes a test issuer with a new key pair of the algorithm.
 *
 * @param algorithm - The algorithm, `ES256` unless given.
 * @param kid - The key ID, `test-key-1` unless given.
 * @returns The issuer, frozen.
 * @example
 * ```ts
 * const issuer = createTestIssuer('ES256');
 * const token = issuer.sign({ iss, aud, sub: 'person-id-1', exp });
 * ```
 */
export function createTestIssuer(
  algorithm: TestIssuerAlgorithm = 'ES256',
  kid = 'test-key-1',
): TestIssuer {
  const { privateKey, publicKey } = keyPairOf(algorithm);
  const jwk: TestIssuerJwk = Object.freeze({
    ...publicKey.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: algorithm,
  });
  return Object.freeze({
    algorithm,
    kid,
    jwk,
    jwks: Object.freeze({ keys: Object.freeze([jwk]) }),
    sign: (
      claims: Readonly<Record<string, unknown>>,
      header: Readonly<Record<string, unknown>> = {},
    ): string => {
      const merged: Record<string, unknown> = {
        alg: algorithm,
        typ: 'at+jwt',
        kid,
        ...header,
      };
      for (const [name, value] of Object.entries(merged)) {
        if (value === undefined) Reflect.deleteProperty(merged, name);
      }
      const input = `${encode(merged)}.${encode(claims)}`;
      const signature = signatureOf(
        algorithm,
        privateKey,
        Buffer.from(input, 'ascii'),
      );
      return `${input}.${signature.toString('base64url')}`;
    },
  });
}
