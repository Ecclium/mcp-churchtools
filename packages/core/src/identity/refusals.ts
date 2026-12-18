/**
 * What a check of the sign-in over HTTP gives (ADR 0037, ADR 0074): the
 * identity, or the reason of the refusal from a fixed list, for a static
 * bearer token and for a JWT of the OAuth mode alike. The server
 * answers every refusal with 401, the same for each reason that carried a
 * credential, and names the reason only in its log line, so that a client
 * learns nothing about which check failed. Only `keys` gets 503, because
 * the server, not the client, lacks what the check needs.
 *
 * The list is fixed, so that a reason never carries a value of the
 * request: the logger takes no other text in the field `reason`.
 *
 * @packageDocumentation
 */
import type { Identity } from '@ecclium/mcp-churchtools-plugin-api';

/**
 * The reasons to refuse a sign-in, frozen:
 *
 * - `missing`: the request has no `Authorization` header;
 * - `scheme`: its scheme is not `Bearer`;
 * - `form`: what follows has not the form of a token;
 * - `checksum`: the checksum of the token is wrong;
 * - `unknown`: no entry has its hash, also after a revoke;
 * - `expired`: its last day is over;
 * - `not_yet_valid`: its first day lies ahead, or a JWT is valid only
 *   from a time more than 60 seconds ahead (`nbf`) or was issued then
 *   (`iat`);
 * - `algorithm`: a JWT names an algorithm that is not configured, `none`
 *   among them;
 * - `type`: a JWT has not the type `at+jwt`, or `JWT` where the operator
 *   allows it;
 * - `key`: no key of the sign-in service fits the key ID of a JWT, or more
 *   than one fits a JWT without one;
 * - `signature`: the signature of a JWT does not verify;
 * - `issuer`: a JWT comes from another issuer than the configured one;
 * - `audience`: a JWT is not for the address of this server;
 * - `subject`: the subject of a JWT has not the neutral form;
 * - `scope`: a JWT carries no scope the server knows;
 * - `jwt_expired`: a JWT whose signature, issuer and audience hold is
 *   past its time (`exp`), which a client renews as part of its sign-in;
 * - `keys`: the server holds no keys of the sign-in service it may use,
 *   because it could not fetch them;
 * - `tokens_file`: the file of the tokens is missing, unreadable or
 *   invalid, so that no token holds until it is valid again;
 * - `failed`: the check itself failed, such as a clock without a day or
 *   a check that threw.
 */
export const signInRefusals = Object.freeze([
  'missing',
  'scheme',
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
  'jwt_expired',
  'keys',
  'tokens_file',
  'failed',
] as const);

/** A reason to refuse a sign-in. */
export type SignInRefusal = (typeof signInRefusals)[number];

/**
 * The reasons that count as a failed sign-in against the address of a
 * client, each of which gives a line of the type `auth` in the audit
 * (ADR 0073, ADR 0074).
 */
export type FailedSignInRefusal = Exclude<
  SignInRefusal,
  'missing' | 'scheme' | 'jwt_expired' | 'keys' | 'tokens_file' | 'failed'
>;

/**
 * The reasons whose check found the entry of the token, so that the
 * refusal can name it: its last day is over, or its first day lies ahead.
 */
export type NamedSignInRefusal = 'expired' | 'not_yet_valid';

/**
 * What a check of the sign-in gives for one request. Only a refusal whose
 * check found the entry of the token may carry its name, which the audit
 * makes the actor `bearer:<name>` of the failed sign-in (ADR 0074). The
 * log never names it.
 */
export type SignInResult =
  | { readonly ok: true; readonly identity: Identity }
  | {
      readonly ok: false;
      readonly reason: Exclude<SignInRefusal, NamedSignInRefusal>;
    }
  | {
      readonly ok: false;
      readonly reason: NamedSignInRefusal;
      /** The name of the entry of the token, such as `claude-code-office`. */
      readonly name?: string;
    };

/**
 * Tells whether a value is a reason of the list, compared exactly.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isSignInRefusal('expired'); // true
 * isSignInRefusal('person-id-1'); // false
 * ```
 */
export function isSignInRefusal(value: unknown): value is SignInRefusal {
  return (signInRefusals as readonly unknown[]).includes(value);
}

/**
 * Tells whether a refused request presented a credential of the scheme
 * `Bearer`. RFC 6750 names no error in `WWW-Authenticate` for a request
 * without one: without a header, or with another scheme.
 *
 * @param reason - A reason of the list.
 * @returns Whether the request carried a credential.
 * @example
 * ```ts
 * presentedCredential('missing'); // false
 * presentedCredential('expired'); // true
 * ```
 */
export function presentedCredential(reason: SignInRefusal): boolean {
  return reason !== 'missing' && reason !== 'scheme';
}

/**
 * Tells whether the check of a refusal found the entry of the token, so
 * that the refusal can name it (ADR 0074): the token exists, but its last
 * day is over or its first day lies ahead. Any other refusal knows no
 * entry, also one of a revoked token, which has none any more.
 *
 * @param reason - A reason of the list.
 * @returns Whether it can carry the name of the token.
 * @example
 * ```ts
 * namesToken('expired'); // true
 * namesToken('unknown'); // false
 * ```
 */
export function namesToken(
  reason: SignInRefusal,
): reason is NamedSignInRefusal {
  return reason === 'expired' || reason === 'not_yet_valid';
}

/**
 * Tells whether a refusal counts as a failed sign-in, against the address
 * of the client in the rate limit (ADR 0073): the request presented a
 * credential, and the server could check it. A request without one, or
 * with another scheme, begins a sign-in, and so does a JWT that is only
 * past its time, which a client renews (ADR 0074); `keys`, `tokens_file`
 * and `failed` are faults of the server, not of the client.
 *
 * @param reason - A reason of the list.
 * @returns Whether it counts.
 * @example
 * ```ts
 * isFailedSignIn('unknown'); // true
 * isFailedSignIn('signature'); // true
 * isFailedSignIn('missing'); // false
 * isFailedSignIn('jwt_expired'); // false
 * isFailedSignIn('tokens_file'); // false
 * ```
 */
export function isFailedSignIn(
  reason: SignInRefusal,
): reason is FailedSignInRefusal {
  return (
    presentedCredential(reason) &&
    reason !== 'jwt_expired' &&
    reason !== 'keys' &&
    reason !== 'tokens_file' &&
    reason !== 'failed'
  );
}
