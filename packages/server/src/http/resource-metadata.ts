/**
 * The metadata of the protected resource in the OAuth mode (RFC 9728, ADR
 * 0073, ADR 0074): the document that tells a client which sign-in service
 * issues tokens for this server and which scopes to ask for, and the
 * parameters of `WWW-Authenticate` that point to it.
 *
 * The URL of a request never names the public name of the server (ADR
 * 0073), so everything here comes from the configuration: the address of
 * the server as clients name it in their connector, the issuer of the
 * sign-in service and the names of its scopes. The place ingress builds
 * the answers once, when the application is built, and serves the same
 * bytes for every request.
 *
 * @packageDocumentation
 */
import {
  isOAuthScopeName,
  parseAllowedHost,
} from '@ecclium/mcp-churchtools-core';

/**
 * The path of the metadata of the protected resource at the root (RFC 9728,
 * section 3). The form with the path of MCP inserted after it is the one
 * clients try first.
 */
export const resourceMetadataPath = '/.well-known/oauth-protected-resource';

/** What the place ingress needs of the OAuth mode (ADR 0074). */
export interface HttpOAuthResource {
  /**
   * The address of the server, exactly as a client names it in its
   * connector and as `aud` of every token must name it: a scheme, a host
   * with or without a port and the path of MCP, in canonical form.
   */
  readonly resource: string;
  /** The issuer of the sign-in service, which the document names. */
  readonly issuer: string;
  /** The names of the scopes of the sign-in service for read and write. */
  readonly scopes: {
    readonly read: string;
    readonly write: string;
  };
}

/** The answers of the OAuth mode, built once from its configuration. */
export interface OAuthAnswers {
  /** The two paths the document answers on, the one with `/mcp` first. */
  readonly paths: readonly string[];
  /** The document as JSON text, the same bytes for every request. */
  readonly document: string;
  /**
   * What every 401 adds to its challenge: the address of the document and
   * the scopes a client asks for first (RFC 9728, section 5.1; RFC 6750,
   * section 3).
   */
  readonly unauthorized: string;
  /**
   * The challenge of a 403 for a sign-in of the OAuth mode without the
   * scope for write: that scope of the sign-in service and the address of
   * the document.
   */
  readonly insufficientScope: string;
}

// The names of loopback, as the loader of the configuration takes them
// for an address with http.
const loopbackNames: readonly string[] = Object.freeze([
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

// The longest issuer the place takes, well above what the loader allows.
const maxIssuerLength = 1024;

// Whether the address has the one form the loader gives: scheme, host and
// the path of MCP, without user, query, fragment or a slash at the end.
// The parser lowercases the host and drops a default port, so any other
// spelling differs from the form it builds. The parser of URLs takes a
// quote or a comma in a host, which would break the challenge, so the host
// must also fit the grammar of the allowed hosts, the same the loader
// checks it with; that keeps a quote, a comma, a backslash and a line
// break out of the headers. Only a name of loopback may come with http,
// as the loader allows, so that a token never travels in the clear to
// another host (ADR 0074).
const isResource = (value: unknown, mcpPath: string): value is string => {
  if (typeof value !== 'string') return false;
  const url = URL.parse(value);
  if (url === null) return false;
  const host = parseAllowedHost(url.host);
  return (
    host !== undefined &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && loopbackNames.includes(host.name))) &&
    value === `${url.protocol}//${url.host}${mcpPath}`
  );
};

// An issuer with https and without user, query or fragment (RFC 8414,
// section 2). It goes into the document only, through JSON.
const isIssuer = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > maxIssuerLength) {
    return false;
  }
  const url = URL.parse(value);
  return (
    url !== null &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    !value.includes('?') &&
    !value.includes('#')
  );
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Builds the answers of the OAuth mode: the document after RFC 9728 and the
 * parameters of the challenges that point to it (ADR 0074). The scope for
 * write appears only when the catalog has a write tool, so that a client of
 * a server that only reads never asks the sign-in service for it.
 *
 * @param oauth - Address, issuer and names of the scopes.
 * @param mcpPath - The path of MCP of the application.
 * @param writes - Whether the catalog has a write tool.
 * @returns The answers, frozen.
 * @throws {TypeError} When the address, the issuer or a scope has another
 *   form, or both scopes are the same; the message never holds the value.
 * @example
 * ```ts
 * const answers = oauthAnswersOf({ resource: 'https://mcp.example.org/mcp',
 *   issuer: 'https://login.example.org/realms/ecclium',
 *   scopes: { read: 'ecclium:read', write: 'ecclium:write' } }, '/mcp', false);
 * answers.unauthorized;
 * // ', resource_metadata="https://mcp.example.org/.well-known/oauth-protected-resource/mcp", scope="ecclium:read"'
 * ```
 */
export function oauthAnswersOf(
  oauth: HttpOAuthResource,
  mcpPath: string,
  writes: boolean,
): OAuthAnswers {
  const resource: unknown = isRecord(oauth) ? oauth['resource'] : undefined;
  const issuer: unknown = isRecord(oauth) ? oauth['issuer'] : undefined;
  const scopes: unknown = isRecord(oauth) ? oauth['scopes'] : undefined;
  const read: unknown = isRecord(scopes) ? scopes['read'] : undefined;
  const write: unknown = isRecord(scopes) ? scopes['write'] : undefined;
  if (
    !isResource(resource, mcpPath) ||
    !isIssuer(issuer) ||
    !isOAuthScopeName(read) ||
    !isOAuthScopeName(write) ||
    read === write
  ) {
    throw new TypeError(
      'The OAuth mode of the server over HTTP needs the address of the server, the issuer and two scopes.',
    );
  }
  const { protocol, host } = new URL(resource);
  const metadataUrl = `${protocol}//${host}${resourceMetadataPath}${mcpPath}`;
  const supported = writes ? [read, write] : [read];
  const document = JSON.stringify({
    resource,
    authorization_servers: [issuer],
    scopes_supported: supported,
    bearer_methods_supported: ['header'],
  });
  return Object.freeze({
    paths: Object.freeze([
      `${resourceMetadataPath}${mcpPath}`,
      resourceMetadataPath,
    ]),
    document,
    unauthorized: `, resource_metadata="${metadataUrl}", scope="${supported.join(' ')}"`,
    insufficientScope: `, error="insufficient_scope", scope="${write}", resource_metadata="${metadataUrl}"`,
  });
}
