/**
 * Checks the address of a ChurchTools instance (ADR 0055). Only the
 * canonical https origin passes, and nothing is normalised, so the host
 * allow-list of the outbound path can never differ from what the
 * configuration accepted. It opens no connection.
 *
 * @packageDocumentation
 */
import { hostPattern } from '../logger/index.js';

/**
 * The reasons to refuse an address, one per rule, frozen. A code names the
 * rule, never the address, so no message made from it can show the address.
 */
export const originCodes = Object.freeze([
  'url_too_long',
  'url_invalid',
  'url_not_https',
  'url_credentials',
  'url_path',
  'url_ip_address',
  'url_trailing_dot',
  'url_localhost',
  'url_single_label',
  'url_host',
  'url_port',
  'url_not_canonical',
] as const);

/** The reason to refuse an address. */
export type OriginCode = (typeof originCodes)[number];

/** The checked origin, or the reason to refuse the address. */
export type OriginResult =
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly code: OriginCode };

// The longest address that can pass: https://, a host of 253 characters,
// the highest port and a slash at the end. A longer input is refused before
// the parser sees it.
const maxLength = 'https://'.length + 253 + ':65535'.length + '/'.length;

// The parser turns every host whose last label is a number into an IPv4
// address of four decimal parts, or refuses the address. An IPv6 address
// keeps its brackets.
const ipv4Pattern = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// A refusal fits both results, that of an origin and that of an endpoint.
const refuse = (
  code: OriginCode,
): { readonly ok: false; readonly code: OriginCode } =>
  Object.freeze({ __proto__: null, ok: false, code });

/**
 * Checks the address of a ChurchTools instance and gives its origin. Only
 * the canonical form passes: https, a DNS name in lower case with at least
 * one dot and international names as Punycode, any port but 0 and the
 * default port left out, no user, path, query or fragment, and at most a
 * slash at the end. The rules run in a fixed order, and the first one the
 * address breaks gives the code.
 *
 * @param input - The address as configured.
 * @returns The origin without the slash at the end, or the code of the
 *   broken rule. Never the input itself.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parseChurchToolsOrigin('https://example.church.tools/');
 * // { ok: true, origin: 'https://example.church.tools' }
 * ```
 */
export function parseChurchToolsOrigin(input: string): OriginResult {
  if (typeof input !== 'string') {
    throw new TypeError('An address must be a string.');
  }
  if (input.length > maxLength) return refuse('url_too_long');
  const url = URL.parse(input);
  if (url === null) return refuse('url_invalid');
  if (url.protocol !== 'https:') return refuse('url_not_https');
  if (url.username !== '' || url.password !== '') {
    return refuse('url_credentials');
  }
  // A query or a fragment starts with ? or #. The parser drops an empty
  // one from search and hash, so the input itself is searched, without a
  // regular expression: its statics would keep an address with a token
  // pasted into the query.
  if (url.pathname !== '/' || input.includes('?') || input.includes('#')) {
    return refuse('url_path');
  }
  const host = url.hostname;
  if (host.startsWith('[') || ipv4Pattern.test(host)) {
    return refuse('url_ip_address');
  }
  if (host.endsWith('.')) return refuse('url_trailing_dot');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return refuse('url_localhost');
  }
  if (!host.includes('.')) return refuse('url_single_label');
  if (!hostPattern.test(host)) return refuse('url_host');
  if (url.port === '0') return refuse('url_port');
  // Whatever the parser changed, such as capitals, the default port, an
  // escaped letter, a backslash, a tab or a name that is not Punycode,
  // makes the input differ from the origin.
  const origin = url.origin;
  if (input !== origin && input !== `${origin}/`) {
    return refuse('url_not_canonical');
  }
  return Object.freeze({ __proto__: null, ok: true, origin });
}

/** The checked address of the proxy, or a refusal without a reason. */
export type ProxyResult =
  | {
      readonly ok: true;
      /** The address, `http://host:port`, exactly as given. */
      readonly proxy: string;
      /** The host, an IPv6 address in brackets. */
      readonly host: string;
      /** The port, always written out. */
      readonly port: string;
    }
  | { readonly ok: false };

/**
 * The longest address of a proxy that can pass: http://, a host of 253
 * characters and the highest port.
 */
export const maxProxyLength = 'http://'.length + 253 + ':65535'.length;

/**
 * Checks the address of the proxy for outbound connections (ADR 0035).
 * Only `http://host:port` passes, in the form the parser gives back: a
 * name in lower case, which may have a single label such as `egress`, an
 * IPv4 address or an IPv6 address in brackets, and the port written out,
 * also when it is 80. No user, password, path, query or fragment, no
 * slash at the end, no `https:` and no `socks:`. The proxy stands in the
 * internal network, and the data to each target runs in TLS through it.
 *
 * @param input - The address as configured.
 * @returns The address with its host and port, or a refusal. Never the
 *   input of a refusal.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parseEgressProxy('http://egress:3128');
 * // { ok: true, proxy: 'http://egress:3128', host: 'egress', port: '3128' }
 * ```
 */
export function parseEgressProxy(input: string): ProxyResult {
  if (typeof input !== 'string') {
    throw new TypeError('An address must be a string.');
  }
  const refused: ProxyResult = Object.freeze({ __proto__: null, ok: false });
  if (input.length > maxProxyLength) return refused;
  const url = URL.parse(input);
  if (url === null || url.protocol !== 'http:') return refused;
  if (url.username !== '' || url.password !== '') return refused;
  const host = url.hostname;
  const name = !host.startsWith('[') && !ipv4Pattern.test(host);
  if (name && !hostPattern.test(host)) return refused;
  if (url.port === '0') return refused;
  // The parser leaves out the port 80 and drops an empty query or
  // fragment, and it changes capitals, a short IPv4 or IPv6 address and an
  // escape. The input must be exactly the address it gives back, with the
  // port written out, so that the proxy is the one the operator wrote.
  const port = url.port === '' ? '80' : url.port;
  const proxy = `http://${host}:${port}`;
  if (input !== proxy) return refused;
  return Object.freeze({ __proto__: null, ok: true, proxy, host, port });
}

/** The longest path of the endpoint of a model (ADR 0033). */
export const maxEndpointPathLength = 256;

/** The checked endpoint of a model, or the reason to refuse its address. */
export type EndpointResult =
  | {
      readonly ok: true;
      /** The origin, checked as that of an instance. */
      readonly origin: string;
      /** The path, such as `/v1/chat/completions`. */
      readonly path: string;
      /** The host without the port, as the audit names it. */
      readonly host: string;
    }
  | { readonly ok: false; readonly code: OriginCode };

// The characters of a path that need no escape: letters, digits, the four
// unreserved marks and the slash between segments. Character by character,
// without a regular expression, as the names of parameters.
const isPathCharacter = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  code === 0x2d ||
  code === 0x2e ||
  code === 0x5f ||
  code === 0x7e ||
  code === 0x2f;

/**
 * Checks the address of the endpoint of a language model and splits it
 * into origin and path (ADR 0033). The origin gets every rule of the
 * address of an instance. The path must be more than a slash, without an
 * empty segment, an escape, a query or a fragment, and the whole address
 * must be canonical, so that the transport sends to exactly what the
 * configuration accepted.
 *
 * @param input - The address as configured.
 * @returns Origin, path and host, or the code of the broken rule. Never
 *   the input itself.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parseModelEndpoint('https://model.example.org/v1/chat/completions');
 * // { ok: true, origin: 'https://model.example.org',
 * //   path: '/v1/chat/completions', host: 'model.example.org' }
 * ```
 */
export function parseModelEndpoint(input: string): EndpointResult {
  if (typeof input !== 'string') {
    throw new TypeError('An address must be a string.');
  }
  if (input.length > maxLength + maxEndpointPathLength) {
    return refuse('url_too_long');
  }
  const url = URL.parse(input);
  if (url === null) return refuse('url_invalid');
  if (url.protocol !== 'https:') return refuse('url_not_https');
  // The origin drops a user and a password, so they are checked here.
  if (url.username !== '' || url.password !== '') {
    return refuse('url_credentials');
  }
  const path = url.pathname;
  if (
    input.includes('?') ||
    input.includes('#') ||
    path.length < 2 ||
    path.length > maxEndpointPathLength ||
    path.includes('//') ||
    path.endsWith('/')
  ) {
    return refuse('url_path');
  }
  for (let index = 0; index < path.length; index += 1) {
    if (!isPathCharacter(path.charCodeAt(index))) return refuse('url_path');
  }
  const checked = parseChurchToolsOrigin(url.origin);
  if (!checked.ok) return refuse(checked.code);
  // Capitals, the default port, an escaped letter, a backslash or a dot
  // segment the parser removed make the input differ.
  if (input !== `${checked.origin}${path}`) return refuse('url_not_canonical');
  return Object.freeze({
    __proto__: null,
    ok: true,
    origin: checked.origin,
    path,
    host: url.hostname,
  });
}

/**
 * The longest path of the address of the ping of the runner (ADR 0009):
 * that of an endpoint less `/fail`, so that the address of a failure keeps
 * to the same limit.
 */
export const maxPingPathLength = maxEndpointPathLength - '/fail'.length;

/**
 * Checks the address of the ping of the runner, in the format of
 * Healthchecks, such as `https://hc-ping.com/<uuid>` (ADR 0009, ADR 0035).
 * It gets the rules of the endpoint of a model, so the origin those of an
 * instance: https, a name with a dot, no IP address, no user, query or
 * fragment, a path without a slash at the end. The path may be at most
 * {@link maxPingPathLength} characters long, so that the address of a
 * failure, the path with `/fail`, fits as well. The path works like a
 * secret: whoever knows it can report to the check, so the configuration
 * holds the address only as a `Secret`.
 *
 * @param input - The address as the file gives it.
 * @returns Origin, path and host, or the code of the broken rule. Never
 *   the input itself.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parsePingUrl('https://ping.example.org/check-1');
 * // { ok: true, origin: 'https://ping.example.org', path: '/check-1',
 * //   host: 'ping.example.org' }
 * ```
 */
export function parsePingUrl(input: string): EndpointResult {
  const checked = parseModelEndpoint(input);
  if (checked.ok && checked.path.length > maxPingPathLength) {
    return refuse('url_path');
  }
  return checked;
}

/** The longest path of the issuer of the OAuth mode (ADR 0074). */
export const maxOAuthIssuerPathLength = 256;

/**
 * The longest path the transport to the sign-in service reads: a place of
 * the metadata with the path of the longest issuer, with room to spare.
 */
export const maxOAuthPathLength = 512;

/** The checked issuer of the OAuth mode, or the reason to refuse it. */
export type OAuthIssuerResult =
  | {
      readonly ok: true;
      /** The issuer exactly as given, which `iss` must equal byte by byte. */
      readonly issuer: string;
      /** The origin, checked as that of an instance. */
      readonly origin: string;
      /**
       * The path without the slash at the end, as RFC 8414 inserts it into
       * the places of the metadata, or empty for an issuer without one.
       */
      readonly path: string;
    }
  | { readonly ok: false; readonly code: OriginCode };

// Whether a path has a segment that is empty, a dot or two dots, which the
// parser would remove or a server could read as a step up.
const hasOddSegment = (path: string): boolean =>
  path
    .slice(1)
    .split('/')
    .some((segment) => segment === '' || segment === '.' || segment === '..');

/**
 * Tells whether a value is a path the transport to the sign-in service may
 * read (ADR 0074): a slash and at least one more character, at most
 * {@link maxOAuthPathLength}, only letters, digits, `-`, `.`, `_`, `~` and
 * `/`, without an empty segment, a dot segment, a slash at the end, an
 * escape, a query or a fragment.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isOAuthPath('/.well-known/oauth-authorization-server/realms/ecclium'); // true
 * isOAuthPath('/certs?x=1'); // false
 * ```
 */
export function isOAuthPath(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length < 2 ||
    value.length > maxOAuthPathLength ||
    !value.startsWith('/') ||
    value.endsWith('/')
  ) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!isPathCharacter(value.charCodeAt(index))) return false;
  }
  return !hasOddSegment(value);
}

/** The most paths one transport to the sign-in service may read. */
export const maxOAuthTransportPaths = 4;

/**
 * Tells whether a value is a list of paths one transport to the sign-in
 * service may read: one to {@link maxOAuthTransportPaths} paths, each one
 * {@link isOAuthPath} takes and each once. The factory of the transport
 * and the one on a MockAgent both ask it, so that a test cannot build what
 * production refuses.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isOAuthPathList(['/.well-known/openid-configuration']); // true
 * isOAuthPathList([]); // false
 * ```
 */
export function isOAuthPathList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= maxOAuthTransportPaths &&
    value.every(isOAuthPath) &&
    new Set(value).size === value.length
  );
}

/**
 * Checks the issuer of the OAuth mode (ADR 0074): https, the origin by the
 * rules of the address of an instance, and a path of at most
 * {@link maxOAuthIssuerPathLength} characters without an escape, an empty
 * or dot segment, a query or a fragment. A slash at the end may stand, as
 * some services set it; then it belongs to the issuer that `iss` must
 * equal, and RFC 8414 removes it before it inserts the path into the
 * places of the metadata. Only the canonical form passes, so that the
 * issuer the server compares is the one the operator wrote.
 *
 * @param input - The issuer as configured.
 * @returns The issuer with its origin and path, or the code of the broken
 *   rule. Never the input of a refusal.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parseOAuthIssuer('https://login.example.org/realms/ecclium');
 * // { ok: true, issuer: 'https://login.example.org/realms/ecclium',
 * //   origin: 'https://login.example.org', path: '/realms/ecclium' }
 * ```
 */
export function parseOAuthIssuer(input: string): OAuthIssuerResult {
  if (typeof input !== 'string') {
    throw new TypeError('An issuer must be a string.');
  }
  if (input.length > maxLength + maxOAuthIssuerPathLength) {
    return refuse('url_too_long');
  }
  const url = URL.parse(input);
  if (url === null) return refuse('url_invalid');
  if (url.protocol !== 'https:') return refuse('url_not_https');
  if (url.username !== '' || url.password !== '') {
    return refuse('url_credentials');
  }
  const full = url.pathname;
  const path = full.endsWith('/') ? full.slice(0, -1) : full;
  if (
    input.includes('?') ||
    input.includes('#') ||
    path.length > maxOAuthIssuerPathLength ||
    (path !== '' && !isOAuthPath(path))
  ) {
    return refuse('url_path');
  }
  const checked = parseChurchToolsOrigin(url.origin);
  if (!checked.ok) return refuse(checked.code);
  // Capitals, the default port, an escaped letter, a backslash or a dot
  // segment the parser removed make the input differ. Without a path the
  // parser adds a slash, which the input may leave out.
  if (
    input !== `${checked.origin}${full}` &&
    !(full === '/' && input === checked.origin)
  ) {
    return refuse('url_not_canonical');
  }
  return Object.freeze({
    __proto__: null,
    ok: true,
    issuer: input,
    origin: checked.origin,
    path,
  });
}

/**
 * Checks the address of the keys of the sign-in service, `jwks_uri` from
 * its metadata (ADR 0074). It gets the rules of the endpoint of a model:
 * https, the origin by the rules of the address of an instance, a path of
 * at most {@link maxEndpointPathLength} characters without an escape, an
 * empty segment, a slash at the end, a query or a fragment, and only the
 * canonical form, so that the transport to the keys reads exactly the
 * path the metadata named. Such a path always passes {@link isOAuthPath}.
 *
 * @param input - `jwks_uri` as the metadata give it.
 * @returns Origin, path and host, or the code of the broken rule. Never
 *   the input itself.
 * @throws {TypeError} When the input is not a string.
 * @example
 * ```ts
 * parseOAuthKeysAddress(
 *   'https://login.example.org/realms/ecclium/protocol/openid-connect/certs',
 * );
 * ```
 */
export function parseOAuthKeysAddress(input: string): EndpointResult {
  return parseModelEndpoint(input);
}
