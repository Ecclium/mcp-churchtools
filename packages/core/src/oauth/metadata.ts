/**
 * The metadata of the sign-in service in the OAuth mode (ADR 0074): where
 * the server finds the address of its keys, `jwks_uri`, once at the start.
 * The places come in the order the MCP specification gives a client: the
 * metadata of RFC 8414 with the path of the issuer inserted, then OpenID
 * Connect Discovery with the path inserted, then with the path appended.
 * The first answer 2xx decides: its `issuer` must equal the configured one
 * byte by byte and its `jwks_uri` must have the form of an address the
 * outbound path takes. The address is then pinned for the life of the
 * process; the server never reads the metadata again.
 *
 * The places are read through a function the composition root builds from
 * the transport to the sign-in service, so that nothing here opens a
 * connection. Nothing here logs or returns a value of the answer but the
 * checked origin and path of the keys.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import {
  type FailureCategory,
  HttpTransportError,
  parseOAuthIssuer,
  parseOAuthKeysAddress,
} from '../http/index.js';

/**
 * Reads one place of the sign-in service and gives the body of its answer
 * 2xx. It rejects with an {@link HttpTransportError} for every failure, as
 * the transport to the sign-in service does.
 */
export type OAuthRead = (path: string) => Promise<Uint8Array>;

// The suffixes of the two kinds of metadata (RFC 8414, OpenID Connect
// Discovery 1.0).
const authorizationServer = '/.well-known/oauth-authorization-server';
const openIdConfiguration = '/.well-known/openid-configuration';

/**
 * The places of the metadata of an issuer, in the order a client of MCP
 * tries them: for an issuer with a path, RFC 8414 and OpenID Connect each
 * with the path inserted after the host, then OpenID Connect with the path
 * appended; for one without a path, the two places at the root. A slash at
 * the end of the issuer is left out first, as RFC 8414 says.
 *
 * @param issuer - The issuer, as `parseOAuthIssuer` takes it.
 * @returns The paths, frozen.
 * @throws {TypeError} When the issuer is not one `parseOAuthIssuer` takes.
 * @example
 * ```ts
 * oauthMetadataPaths('https://login.example.org/realms/ecclium');
 * // ['/.well-known/oauth-authorization-server/realms/ecclium',
 * //  '/.well-known/openid-configuration/realms/ecclium',
 * //  '/realms/ecclium/.well-known/openid-configuration']
 * ```
 */
export function oauthMetadataPaths(issuer: string): readonly string[] {
  const checked = parseOAuthIssuer(issuer);
  if (!checked.ok) {
    throw new TypeError('The places of the metadata need a checked issuer.');
  }
  const { path } = checked;
  return Object.freeze(
    path === ''
      ? [authorizationServer, openIdConfiguration]
      : [
          `${authorizationServer}${path}`,
          `${openIdConfiguration}${path}`,
          `${path}${openIdConfiguration}`,
        ],
  );
}

/**
 * Why the metadata cannot be used, each with the code a start ends with:
 *
 * - `unreachable` (69): the outbound path failed in the network, through
 *   the proxy, with TLS or its deadline; the search stops there, because
 *   every place lies on the same origin;
 * - `missing` (69): no place answered with 2xx;
 * - `form` (78): the first answer 2xx is no JSON object in UTF-8 within the
 *   limit of the transport;
 * - `issuer` (78): its `issuer` is not the configured one, byte by byte;
 * - `keys_address` (78): its `jwks_uri` is missing or not an https address
 *   with a path that the outbound path takes;
 * - `internal` (70): the outbound path refused the place, a mistake in the
 *   code, or the read failed in a way the transport never fails.
 */
export type OAuthMetadataProblem =
  'unreachable' | 'missing' | 'form' | 'issuer' | 'keys_address' | 'internal';

/** The pinned address of the keys, or why the metadata cannot be used. */
export type OAuthMetadataResult =
  | {
      readonly ok: true;
      /** The origin of `jwks_uri`, checked as that of an instance. */
      readonly keysOrigin: string;
      /** The path of `jwks_uri`, the one path the keys are read from. */
      readonly keysPath: string;
    }
  | { readonly ok: false; readonly problem: OAuthMetadataProblem };

/** What {@link readOAuthMetadata} needs. */
export interface OAuthMetadataOptions {
  /** The configured issuer, as `parseOAuthIssuer` takes it. */
  readonly issuer: string;
  /**
   * Reads one place, built by the composition root on the transport to the
   * sign-in service with the paths of {@link oauthMetadataPaths}.
   */
  readonly read: OAuthRead;
}

const refuse = (problem: OAuthMetadataProblem): OAuthMetadataResult =>
  Object.freeze({ __proto__: null, ok: false, problem });

// The failures after which the next place is tried: an answer outside 2xx
// or a redirect, which the outbound path never follows.
const nextPlace: readonly FailureCategory[] = Object.freeze([
  'status',
  'redirect',
]);

// The failures of an answer 2xx the outbound path does not take.
const unfitAnswer: readonly FailureCategory[] = Object.freeze([
  'too_large',
  'encoding',
]);

// The category of a failure of the outbound path, or undefined for any
// other value. Read as own data, so that no getter or proxy answers.
const categoryOf = (error: unknown): FailureCategory | undefined => {
  // instanceof gives false for a value that is no object, and the check
  // for a proxy comes first, so that no trap runs.
  if (isProxy(error) || !(error instanceof HttpTransportError)) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(error, 'category')?.value as
    FailureCategory | undefined;
};

// An own data property of an object that JSON.parse made.
const ownData = (object: object, key: string): unknown =>
  Object.getOwnPropertyDescriptor(object, key)?.value;

// The answer 2xx of a place: a JSON object in UTF-8, its issuer and the
// address of its keys.
const judge = (body: Uint8Array, issuer: string): OAuthMetadataResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return refuse('form');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return refuse('form');
  }
  if (ownData(parsed, 'issuer') !== issuer) return refuse('issuer');
  const address = ownData(parsed, 'jwks_uri');
  if (typeof address !== 'string') return refuse('keys_address');
  const checked = parseOAuthKeysAddress(address);
  if (!checked.ok) return refuse('keys_address');
  return Object.freeze({
    __proto__: null,
    ok: true,
    keysOrigin: checked.origin,
    keysPath: checked.path,
  });
};

/**
 * Reads the metadata of the sign-in service at its places, in the order of
 * {@link oauthMetadataPaths}, and gives the pinned address of its keys.
 * The first answer 2xx decides. An answer outside 2xx or a redirect leads
 * to the next place; a failure in the network ends the search at once.
 *
 * @param options - The issuer and the function that reads one place.
 * @returns The origin and path of the keys, or why the metadata cannot be
 *   used. Its promise never rejects.
 * @throws {TypeError} When the issuer is not one `parseOAuthIssuer` takes
 *   or the reader is no function.
 * @example
 * ```ts
 * const metadata = await readOAuthMetadata({
 *   issuer: 'https://login.example.org/realms/ecclium',
 *   read: async (path) => (await transport.get(path)).body,
 * });
 * ```
 */
export function readOAuthMetadata(
  options: OAuthMetadataOptions,
): Promise<OAuthMetadataResult> {
  const { issuer, read } = options;
  const paths = oauthMetadataPaths(issuer);
  if (typeof read !== 'function') {
    throw new TypeError('The metadata need a function that reads a place.');
  }
  return search(paths, issuer, read);
}

// Reads the places one after the other until one decides.
const search = async (
  paths: readonly string[],
  issuer: string,
  read: OAuthRead,
): Promise<OAuthMetadataResult> => {
  for (const path of paths) {
    let body: Uint8Array;
    try {
      body = await read(path);
    } catch (error) {
      const category = categoryOf(error);
      if (category !== undefined && nextPlace.includes(category)) continue;
      if (category !== undefined && unfitAnswer.includes(category)) {
        return refuse('form');
      }
      if (category === undefined || category === 'refused') {
        return refuse('internal');
      }
      return refuse('unreachable');
    }
    return judge(body, issuer);
  }
  return refuse('missing');
};
