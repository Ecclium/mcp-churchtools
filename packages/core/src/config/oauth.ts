/**
 * The forms of the values of the OAuth mode in the configuration
 * (ADR 0055, ADR 0074): the address of the server that a client names in
 * its connector and that `aud` of every JWT must name exactly, and the list
 * of the algorithms a token may be signed with. Whether the host of the
 * address is one the server answers for, the loader checks against the
 * allowed hosts, because only it knows them.
 *
 * Nothing is trimmed and no case is changed, like every other value of the
 * table: the address is compared byte for byte with `aud`, so a capital or
 * a written default port would make every token fail.
 *
 * @packageDocumentation
 */
import { maxOAuthIssuerPathLength } from '../http/index.js';
import {
  isOAuthAlgorithm,
  type OAuthAlgorithm,
  oauthAlgorithms,
} from '../oauth/index.js';
import { type AllowedHost, parseAllowedHost } from './allowed-hosts.js';

/**
 * The longest issuer the check of an issuer takes: https, a host of 253
 * characters, the highest port, a slash and the longest path.
 */
export const maxOAuthIssuerLength =
  'https://'.length +
  253 +
  ':65535'.length +
  '/'.length +
  maxOAuthIssuerPathLength;

// The one path an address of the server names: the path of MCP.
const mcpPath = '/mcp';

/**
 * The longest address of the server: https, a host of 253 characters, the
 * highest port and the path of MCP.
 */
export const maxOAuthResourceLength =
  'https://'.length + 253 + ':65535'.length + mcpPath.length;

/**
 * The names of loopback, the only hosts an address with `http` may name,
 * as the server takes them in `Host` without a list of hosts (ADR 0073).
 */
export const oauthLoopbackNames: readonly string[] = Object.freeze([
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

/** A checked address of the server. */
export interface OAuthResource {
  /** The address as written, which `aud` must name. */
  readonly resource: string;
  /** Its host and port, in the grammar of `ECCLIUM_ALLOWED_HOSTS`. */
  readonly host: AllowedHost;
  /** Its scheme, `http` only for a name of loopback. */
  readonly scheme: 'https' | 'http';
}

/**
 * Checks the address of the server in the OAuth mode, the value of
 * `ECCLIUM_OAUTH_RESOURCE` (ADR 0074): exactly a scheme, a host with or
 * without a port and the path `/mcp`, without user, query, fragment or
 * slash at the end, and only in the canonical form, without capitals and
 * without the default port of the scheme, because `aud` is compared byte
 * for byte. The host has the grammar of `ECCLIUM_ALLOWED_HOSTS`; `http`
 * holds only for a name of loopback, so that a token never travels in
 * clear over a network.
 *
 * @param input - The address as configured.
 * @returns The checked address, or `undefined` when it has another form.
 *   Never a part of a refused input.
 * @example
 * ```ts
 * parseOAuthResource('https://mcp.example.org/mcp');
 * // { resource: 'https://mcp.example.org/mcp',
 * //   host: { name: 'mcp.example.org', port: undefined }, scheme: 'https' }
 * parseOAuthResource('https://mcp.example.org/mcp/'); // undefined
 * parseOAuthResource('http://mcp.example.org/mcp'); // undefined
 * ```
 */
export function parseOAuthResource(input: unknown): OAuthResource | undefined {
  if (typeof input !== 'string' || input.length > maxOAuthResourceLength) {
    return undefined;
  }
  const url = URL.parse(input);
  if (url === null) return undefined;
  const scheme =
    url.protocol === 'https:'
      ? 'https'
      : url.protocol === 'http:'
        ? 'http'
        : undefined;
  if (scheme === undefined) return undefined;
  // The parser lowercases the host and leaves out the default port, an
  // escape or a dot segment changes the path, and user, query and fragment
  // stand outside this form: any of them makes the input differ.
  if (input !== `${scheme}://${url.host}${mcpPath}`) return undefined;
  const host = parseAllowedHost(url.host);
  if (host === undefined) return undefined;
  if (scheme === 'http' && !oauthLoopbackNames.includes(host.name)) {
    return undefined;
  }
  return Object.freeze({ __proto__: null, resource: input, host, scheme });
}

/**
 * The longest name of a scope, as the check of a JWT takes it: a scope
 * token of RFC 6749 of at most 128 characters (ADR 0074).
 */
export const maxOAuthScopeLength = 128;

/** The longest list of algorithms: each algorithm once, with commas. */
export const maxOAuthAlgorithmsLength = oauthAlgorithms.join(',').length;

/**
 * Reads the value of `ECCLIUM_OAUTH_ALGORITHMS`: names of algorithms
 * separated by commas, each from the list of the OAuth mode, each at most
 * once, at least one. Only asymmetric algorithms are on that list, so that
 * a public key never serves as a secret (ADR 0074).
 *
 * @param value - The value as given.
 * @returns The algorithms in the order given, frozen, or `undefined` when
 *   the value does not fit.
 * @example
 * ```ts
 * readOAuthAlgorithmList('ES256,RS256'); // ['ES256', 'RS256']
 * readOAuthAlgorithmList('HS256'); // undefined
 * readOAuthAlgorithmList('ES256, RS256'); // undefined
 * ```
 */
export function readOAuthAlgorithmList(
  value: unknown,
): readonly OAuthAlgorithm[] | undefined {
  if (
    typeof value !== 'string' ||
    value === '' ||
    value.length > maxOAuthAlgorithmsLength
  ) {
    return undefined;
  }
  const names = value.split(',');
  if (new Set(names).size !== names.length || !names.every(isOAuthAlgorithm)) {
    return undefined;
  }
  return Object.freeze(names);
}

/**
 * Tells whether a host with its port is one the server over HTTP takes in
 * `Host`, as the place ingress compares it: an entry of the allowed hosts
 * with the same name and the same port or none on both, or, without that
 * list, a name of loopback with the port of the server (ADR 0073). So an
 * address of the server that a client could not reach ends the start, not
 * the first sign-in with 403.
 *
 * @param host - The host and port of the address of the server.
 * @param allowedHosts - The allowed hosts, or `undefined` when none are
 *   set.
 * @param serverPort - The port of the server.
 * @returns Whether the server answers for it.
 * @example
 * ```ts
 * oauthResourceHostAllowed({ name: '127.0.0.1', port: 8765 }, undefined, 8765); // true
 * ```
 */
export function oauthResourceHostAllowed(
  host: AllowedHost,
  allowedHosts: readonly AllowedHost[] | undefined,
  serverPort: number,
): boolean {
  if (allowedHosts === undefined) {
    return oauthLoopbackNames.includes(host.name) && host.port === serverPort;
  }
  return allowedHosts.some(
    (entry) => entry.name === host.name && entry.port === host.port,
  );
}
