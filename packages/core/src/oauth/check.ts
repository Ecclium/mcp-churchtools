/**
 * The check of a JWT access token in the OAuth mode (ADR 0074): from the
 * token after the scheme `Bearer` to the identity of source `oauth`, or to
 * the reason of the refusal from the fixed list.
 *
 * The checks run from the cheapest to the dearest, so that a token that
 * fails early costs no signature: the length and the form of the token,
 * then its header with the algorithm from the configured list (`none`
 * never) and the type, then a key of the sign-in service for its key ID,
 * then jose with the signature, the issuer, the audience, `nbf` and `exp`,
 * then `iat` and the lifetime, last the subject and the scopes. The algorithm in the header never
 * chooses the algorithm: jose takes only the configured ones, and the set
 * of keys holds only keys for them.
 *
 * Nothing here logs, throws or returns the token, a part of it or a value
 * of its claims: a refusal is a reason of the list. The token is read
 * character by character, never with a regular expression, whose legacy
 * statics would keep the whole input.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import type {
  Clock,
  Identity,
  Scope,
} from '@ecclium/mcp-churchtools-plugin-api';
import { decodeProtectedHeader, jwtVerify } from 'jose';

import type { SignInRefusal, SignInResult } from '../identity/refusals.js';
import {
  isOAuthAlgorithm,
  maxOAuthKeyIdLength,
  type OAuthAlgorithm,
  type OAuthKeySource,
} from './keys.js';

/** The longest token the check reads, in characters. */
export const maxJwtLength = 8192;

/** How far the clocks of server and sign-in service may differ, in seconds. */
export const jwtClockToleranceSeconds = 60;

/**
 * The longest time from `iat` to `exp` the server takes, in seconds: a
 * token that lives longer would outlast a lock at the sign-in service by
 * more than a day (ADR 0074).
 */
export const maxJwtLifetimeSeconds = 86_400;

/** The longest subject the server takes, in characters. */
export const maxOAuthSubjectLength = 64;

/** The names of the scopes of the sign-in service for `read` and `write`. */
export interface OAuthScopeNames {
  /** The scope that lets a token read, such as `ecclium:read`. */
  readonly read: string;
  /**
   * The scope that lets a token read and write, such as `ecclium:write`,
   * as a bearer token with `write` does.
   */
  readonly write: string;
}

/** What {@link createJwtCheck} needs. */
export interface JwtCheckOptions {
  /** The issuer, compared byte by byte with `iss`. */
  readonly issuer: string;
  /**
   * The canonical address of this server, which `aud` must name exactly:
   * as its text, or as one entry of its list.
   */
  readonly resource: string;
  /** The algorithms a token may be signed with, at least one. */
  readonly algorithms: readonly OAuthAlgorithm[];
  /**
   * Whether a token with the type `JWT` passes besides `at+jwt`, for a
   * sign-in service that does not set the type of RFC 9068.
   */
  readonly allowJwtType: boolean;
  /** The scopes of the sign-in service for `read` and `write`. */
  readonly scopes: OAuthScopeNames;
  /** The clock for `nbf` and `exp`. */
  readonly clock: Clock;
  /** Where the check finds the keys for the key ID of a token. */
  readonly keys: OAuthKeySource;
}

/** Checks the token of one request, the text after the scheme `Bearer`. */
export type JwtCheck = (token: string) => Promise<SignInResult>;

type JwtRefusal = Exclude<SignInRefusal, 'expired'>;

const refuse = (reason: JwtRefusal): SignInResult =>
  Object.freeze({ __proto__: null, ok: false, reason });

// The characters of base64url.
const isBase64urlCode = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2d ||
  code === 0x5f;

// Whether a value is a compact JWS of at most the longest length: three
// parts of base64url, none empty, joined by two dots.
const isCompactForm = (token: unknown): token is string => {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > maxJwtLength
  ) {
    return false;
  }
  let dots = 0;
  let partLength = 0;
  for (let index = 0; index < token.length; index += 1) {
    const code = token.charCodeAt(index);
    if (code === 0x2e) {
      if (partLength === 0) return false;
      dots += 1;
      partLength = 0;
    } else if (isBase64urlCode(code)) {
      partLength += 1;
    } else {
      return false;
    }
  }
  return dots === 2 && partLength > 0;
};

/**
 * Tells whether a value is a subject in the neutral form the audit takes
 * after `oauth:` (ADR 0074): 1 to 64 lower-case letters, digits, `_` and
 * `-`, such as a UUID in lower case. A subject with `@`, a dot, a space or
 * an upper-case letter is refused, so that no name or e-mail address
 * reaches the audit.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isOAuthSubject('0a6c3e1f-2b4d-4e8f-9a1b-3c5d7e9f1a2b'); // true
 * isOAuthSubject('max.mustermann@example.org'); // false
 * ```
 */
export function isOAuthSubject(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maxOAuthSubjectLength
  ) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const fits =
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x30 && code <= 0x39) ||
      code === 0x2d ||
      code === 0x5f;
    if (!fits) return false;
  }
  return true;
}

/**
 * Tells whether a value is a scope token of RFC 6749, section 3.3: at
 * least one printable ASCII character without space, `"` and `\`, at most
 * 128.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isOAuthScopeName('ecclium:read'); // true
 * isOAuthScopeName('ecclium read'); // false
 * ```
 */
export function isOAuthScopeName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x21 || code > 0x7e || code === 0x22 || code === 0x5c) {
      return false;
    }
  }
  return true;
}

// An own data property of a plain object, never through a getter or a
// proxy.
const ownData = (object: unknown, key: string): unknown => {
  if (typeof object !== 'object' || object === null || isProxy(object)) {
    return undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && 'value' in descriptor
    ? (descriptor.value as unknown)
    : undefined;
};

// A media type as RFC 7515 compares the member typ: without regard to case,
// with application/ added where it is left out.
const mediaType = (value: string): string => {
  const lower = value.toLowerCase();
  return lower.includes('/') ? lower : `application/${lower}`;
};

// The reason of a failure of jose, read from its code and the claim it
// names, never from its message, which may repeat a value of the token.
const reasonOfJose = (error: unknown): JwtRefusal => {
  const code = ownData(error, 'code');
  switch (code) {
    case 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED':
      return 'signature';
    case 'ERR_JWKS_NO_MATCHING_KEY':
    case 'ERR_JWKS_MULTIPLE_MATCHING_KEYS':
      return 'key';
    // Only exp gives it: the check of iat follows jose (ADR 0074).
    case 'ERR_JWT_EXPIRED':
      return 'jwt_expired';
    case 'ERR_JWT_CLAIM_VALIDATION_FAILED': {
      const claim = ownData(error, 'claim');
      if (claim === 'iss') return 'issuer';
      if (claim === 'aud') return 'audience';
      if (claim === 'nbf' && ownData(error, 'reason') === 'check_failed') {
        return 'not_yet_valid';
      }
      return 'form';
    }
    // An extension in crit that jose does not know comes as not supported.
    case 'ERR_JWS_INVALID':
    case 'ERR_JWT_INVALID':
    case 'ERR_JOSE_NOT_SUPPORTED':
      return 'form';
    // Any other failure is one of the check or of a key of the sign-in
    // service that the platform cannot import, never one a client causes
    // with its token: the algorithm jose checks once more was already
    // checked above.
    default:
      return 'failed';
  }
};

// The scopes of a token: the scope of write gives read and write, the
// scope of read gives read, every other is passed over (ADR 0074).
const scopesOf = (claim: unknown, names: OAuthScopeNames): readonly Scope[] => {
  if (typeof claim !== 'string') return Object.freeze([]);
  const given = claim.split(' ');
  if (given.includes(names.write)) return Object.freeze(['read', 'write']);
  if (given.includes(names.read)) return Object.freeze(['read']);
  return Object.freeze([]);
};

const checkOptions = (options: JwtCheckOptions): void => {
  const { issuer, resource, algorithms, allowJwtType, scopes, clock, keys } =
    options;
  if (
    typeof issuer !== 'string' ||
    issuer === '' ||
    typeof resource !== 'string' ||
    resource === '' ||
    !Array.isArray(algorithms) ||
    algorithms.length === 0 ||
    !algorithms.every(isOAuthAlgorithm) ||
    typeof allowJwtType !== 'boolean' ||
    !isOAuthScopeName(ownData(scopes, 'read')) ||
    !isOAuthScopeName(ownData(scopes, 'write')) ||
    scopes.read === scopes.write ||
    typeof (clock as Partial<Clock> | null)?.now !== 'function' ||
    typeof (keys as Partial<OAuthKeySource> | null)?.keysFor !== 'function'
  ) {
    throw new TypeError(
      'The check of a JWT needs an issuer, an address, algorithms, two scopes, a clock and its keys.',
    );
  }
};

/**
 * Builds the check of a JWT access token. For each token it checks, in
 * this order: length and form, the algorithm and the type in its header,
 * the key for its key ID, then with jose the signature, the issuer byte by
 * byte, the audience exactly, `nbf` and `exp` with 60 seconds of tolerance
 * and the presence of `exp`, `iat` and `sub`, then `iat` at most 60 seconds
 * ahead and at most 24 hours from `iat` to `exp`, last the subject and the
 * scopes. A
 * token that holds gives the identity of source `oauth` with its subject
 * and its scopes.
 *
 * A token that is only past its time gives `jwt_expired`, which does not
 * count against the address of a client: jose checks `exp` after the
 * signature, the issuer and the audience, so a token that fails one of
 * those gives that reason instead.
 *
 * @param options - Issuer, address, algorithms, type, scopes, clock and
 *   keys.
 * @returns The check. Its promise never rejects: a failure of the check
 *   itself is the reason `failed`.
 * @throws {TypeError} When an option is missing or has another form.
 * @example
 * ```ts
 * const check = createJwtCheck({ issuer, resource, algorithms: ['ES256'],
 *   allowJwtType: false, scopes: { read: 'ecclium:read',
 *   write: 'ecclium:write' }, clock: systemClock, keys });
 * const result = await check(token);
 * ```
 */
export function createJwtCheck(options: JwtCheckOptions): JwtCheck {
  checkOptions(options);
  const { issuer, resource, allowJwtType, clock, keys } = options;
  const algorithms: readonly OAuthAlgorithm[] = Object.freeze([
    ...options.algorithms,
  ]);
  const scopeNames: OAuthScopeNames = Object.freeze({
    read: options.scopes.read,
    write: options.scopes.write,
  });

  const check = async (token: unknown): Promise<SignInResult> => {
    if (!isCompactForm(token)) return refuse('form');
    let header: unknown;
    try {
      header = decodeProtectedHeader(token);
    } catch {
      return refuse('form');
    }
    const alg = ownData(header, 'alg');
    if (!algorithms.includes(alg as OAuthAlgorithm)) {
      return refuse('algorithm');
    }
    const typ = ownData(header, 'typ');
    const type = typeof typ === 'string' ? mediaType(typ) : undefined;
    if (
      type !== 'application/at+jwt' &&
      !(allowJwtType && type === 'application/jwt')
    ) {
      return refuse('type');
    }
    const kid = ownData(header, 'kid');
    if (
      kid !== undefined &&
      (typeof kid !== 'string' ||
        kid.length === 0 ||
        kid.length > maxOAuthKeyIdLength)
    ) {
      return refuse('form');
    }
    const found = await keys.keysFor(kid);
    if (!found.ok) return refuse(found.reason);
    const now = clock.now();
    if (!Number.isFinite(now)) return refuse('failed');
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(token, found.keySet.getKey, {
        algorithms: [...algorithms],
        issuer,
        audience: resource,
        clockTolerance: jwtClockToleranceSeconds,
        requiredClaims: ['exp', 'iat', 'sub'],
        currentDate: new Date(now),
      }));
    } catch (error) {
      return refuse(reasonOfJose(error));
    }
    // jose has checked that both are numbers. A token issued ahead of the
    // clock, or one that lives longer than a day, does not hold (ADR 0074).
    const issuedAt = ownData(payload, 'iat') as number;
    const expires = ownData(payload, 'exp') as number;
    if (issuedAt > now / 1000 + jwtClockToleranceSeconds) {
      return refuse('not_yet_valid');
    }
    if (expires - issuedAt > maxJwtLifetimeSeconds) return refuse('form');
    const subject = ownData(payload, 'sub');
    if (!isOAuthSubject(subject)) return refuse('subject');
    const scopes = scopesOf(ownData(payload, 'scope'), scopeNames);
    if (scopes.length === 0) return refuse('scope');
    const identity: Identity = Object.freeze({
      __proto__: null,
      source: 'oauth',
      subject,
      scopes,
    });
    return Object.freeze({ __proto__: null, ok: true, identity });
  };

  return async (token) => {
    try {
      return await check(token);
    } catch {
      return refuse('failed');
    }
  };
}
