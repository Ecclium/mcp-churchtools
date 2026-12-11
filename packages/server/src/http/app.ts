/**
 * The application of the server over HTTP, in the place ingress (ADR 0073),
 * the only code that imports hono and the Hono adapter of the MCP SDK. The
 * bridge in listen.ts hands it each request it takes on a port. Every
 * request runs, in this order, through the checks of `Host` and `Origin`,
 * the sign-in, the checks of the body and only then the handler of the SDK,
 * which builds one instance of the mount for the request. Only `/healthz`
 * and `/readyz` answer after the checks of `Host` and `Origin` without a
 * sign-in, with a fixed word (ADR 0073), and in the OAuth mode the metadata
 * of the protected resource, the same document from the configuration for
 * every request (RFC 9728, ADR 0074). A sign-in that the server cannot
 * check because it holds no keys of the sign-in service gets 503, so that
 * a client keeps its sign-in and tries again (ADR 0074).
 *
 * There is no way to a tool without a sign-in: the application cannot be
 * built without a function that checks one (ADR 0037). Older clients are served
 * without a session (`legacy: 'stateless'`), `subscriptions/listen` is
 * refused before the handler, and a stream of one message goes to the
 * client as JSON, so that no answer stays open.
 *
 * The entry of the place, index.ts, hands out only its own functions and
 * types, never the mount, the handler or an object of the SDK or of Hono.
 *
 * @packageDocumentation
 */
import {
  type IpRange,
  isBearerTokenName,
  isFailedSignIn,
  isIpRange,
  isSignInRefusal,
  namesToken,
  oauthKeysRetryMs,
  presentedCredential,
  type SignInRefusal,
  type SignInResult,
  type ToolCatalog,
  type ToolPipeline,
} from '@ecclium/mcp-churchtools-core';
import { createMcpMount } from '@ecclium/mcp-churchtools-core/mcp';
import type {
  Identity,
  Logger,
  Mode,
  RedactionLevel,
  TenantId,
  TenantResolver,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  hostHeaderValidation,
  originValidation,
} from '@modelcontextprotocol/hono';
import {
  type AuthInfo,
  createMcpHandler,
  isJsonContentType,
  type McpRequestContext,
  readRequestBody,
} from '@modelcontextprotocol/server';
import { Hono, type MiddlewareHandler } from 'hono';

import {
  asksToListen,
  callsTool,
  maxHttpBodyBytes,
  nestsTooDeep,
  requestIdOf,
} from './body.js';
import {
  type AllowedHost,
  hostAllowed,
  listedHosts,
  loopbackHosts,
  loopbackNames,
  originAllowed,
} from './hosts.js';
import { clientAddressKeyOf } from './client-address.js';
import { type HttpMetrics, isHttpMetrics } from './metrics.js';
import { type HttpRateLimits, isHttpRateLimits } from './rate-limit.js';
import { type HttpReadiness, isHttpReadiness } from './readiness.js';
import {
  type HttpOAuthResource,
  type OAuthAnswers,
  oauthAnswersOf,
} from './resource-metadata.js';
import { asJsonWhenSingle } from './stream.js';

/** The path of MCP. Every path but this and the two below ends with 404. */
export const mcpPath = '/mcp';

/**
 * The path that tells, without a sign-in, that the process takes requests
 * (ADR 0073). It asks nothing.
 */
export const healthPath = '/healthz';

/**
 * The path that tells, without a sign-in, whether ChurchTools answers for
 * the account of the server, asked at most once per minute (ADR 0073).
 */
export const readyPath = '/readyz';

/**
 * A refused sign-in as the place ingress hands it to the composition root
 * for the audit (ADR 0074): the reason from the fixed list and, only for
 * `expired` and `not_yet_valid`, the name of the token, in the form of a
 * name. Never an address, never a token.
 */
export interface HttpRefusedSignIn {
  /** The reason from the fixed list. */
  readonly reason: SignInRefusal;
  /** The name of the token whose entry the check found. */
  readonly name?: string;
}

/** What the composition root builds the server over HTTP from. */
export interface HttpAppOptions {
  /** The frozen catalog of tools, the same the pipeline runs. */
  readonly catalog: ToolCatalog;
  /** The pipeline every call runs through. */
  readonly pipeline: ToolPipeline;
  /**
   * Checks the sign-in of one request and gives its identity, or the
   * reason of the refusal from the fixed list, which the server answers
   * with 401, and the reason `keys` with 503 (ADR 0074). A rejection, an identity of another form and a
   * reason outside the list count as the reason `failed`. There is no
   * default: without a sign-in there is no server over HTTP (ADR 0037).
   */
  readonly authenticate: (request: Request) => Promise<SignInResult>;
  /** Assigns tenant and actor to the identity of a request, once per call. */
  readonly resolver: TenantResolver;
  /** How calls run, set by the composition root only. */
  readonly mode: Mode;
  /** The level of redaction of every call. */
  readonly redaction: RedactionLevel;
  /** Whether the server only reads. */
  readonly readOnly: boolean;
  /** Receives fixed events of the server, never a message of the SDK. */
  readonly logger: Logger;
  /**
   * Builds the logger of the lines of a prompt with the tenant bound to
   * it, so that such a line names the tenant (ADR 0065).
   */
  readonly promptLoggerFor?: (tenantId: TenantId) => Logger;
  /**
   * The version of the server, which the client reads in `serverInfo`: 1
   * to 32 printable ASCII characters without spaces.
   */
  readonly version: string;
  /**
   * The key that signs the `requestState` of a question before a write, 32
   * random bytes new for every process (ADR 0029, ADR 0073).
   */
  readonly requestStateKey?: Uint8Array;
  /**
   * The hosts a request may name in `Host` and `Origin`, read with
   * `parseAllowedHosts`, each with or without a port. Left out, only the
   * names of loopback with the port the connection came in on (ADR 0073).
   */
  readonly allowedHosts?: readonly AllowedHost[];
  /**
   * The counters of the rate limit, built once per process by the
   * composition root (ADR 0073). There is no default: without them there
   * is no server over HTTP.
   */
  readonly rateLimits: HttpRateLimits;
  /**
   * The ranges of the proxies whose `X-Forwarded-For` counts for the
   * address of a client, read with `parseTrustedProxies`; none if left
   * out, then only the address of the socket counts.
   */
  readonly trustedProxies?: readonly IpRange[];
  /**
   * Records a refused sign-in as a line of the type `auth` in the audit,
   * a function the composition root builds, so that the place ingress
   * never imports the audit (ADR 0073, ADR 0074). The application calls
   * it synchronously before the answer 401, only for a refusal that
   * counts against the address of a client and stays under its limit.
   * What it returns or throws changes no answer. There is no default:
   * without it there is no server over HTTP.
   */
  readonly recordSignInRefusal: (refusal: HttpRefusedSignIn) => unknown;
  /**
   * The readiness of the process, which `/readyz` asks, built once per
   * process by the composition root over a probe of the pipeline (ADR
   * 0073). There is no default: without it there is no server over HTTP.
   */
  readonly readiness: HttpReadiness;
  /**
   * The counters of the process, built once by the composition root, also
   * without a port for the metrics (ADR 0073). The application counts each
   * of its answers by status, each refused sign-in by reason and each
   * answer 429 by limit. There is no default: without them there is no
   * server over HTTP.
   */
  readonly metrics: HttpMetrics;
  /**
   * The OAuth mode, when the configuration sets it: the address of the
   * server, the issuer and the names of the scopes of the sign-in service
   * (ADR 0074). With it the application serves the metadata of the
   * protected resource without a sign-in, and every 401 points to them;
   * without it both paths of the metadata end with 404.
   */
  readonly oauth?: HttpOAuthResource;
}

/** What the server knows of the connection a request came in on. */
export interface HttpConnection {
  /** The port of the server the connection reached. */
  readonly localPort: number;
  /**
   * The address of the client of the socket, as Node.js gives it, which
   * the rate limit counts failed sign-ins of (ADR 0073).
   */
  readonly remoteAddress?: string;
}

/** The server over HTTP, as a function from a request to an answer. */
export interface HttpApp {
  /**
   * Answers one request. It never rejects. Without the connection and
   * without a list of hosts, no `Host` matches: the port of the server is
   * then unknown, and the check fails closed.
   */
  readonly fetch: (
    request: Request,
    connection?: HttpConnection,
  ) => Promise<Response>;
  /** Ends what the handler of the SDK still runs. It never rejects. */
  readonly close: () => Promise<void>;
}

// What the application hands Hono for each request: the port and the
// address of the client of the connection, when the bridge knows them.
interface Bindings {
  readonly localPort?: number;
  readonly remoteAddress?: string;
}

// The key under which the checked identity of a request travels in the
// authInfo of the SDK to the factory of the mount, the way the SDK foresees
// for servers with many principals. The token itself never goes there.
const identityKey = 'ecclium.identity';

// What the authInfo of the SDK holds in place of a token: a fixed word,
// never a value of the request.
const noToken = 'checked-by-ecclium';

// Events of the place ingress. They carry no value of the request: it is
// foreign input, and the SDK puts parts of it into the message of an
// error. A refused sign-in names only its reason from the fixed list.
const authRefusedEvent = 'http_auth_refused';
const scopeRefusedEvent = 'http_scope_refused';
const notJsonEvent = 'http_body_not_json';
const unreadableEvent = 'http_body_unreadable';
const tooLargeEvent = 'http_body_too_large';
const unparsableEvent = 'http_body_unparsable';
const tooDeepEvent = 'http_body_too_deep';
const batchEvent = 'http_body_batch';
const listenRefusedEvent = 'http_listen_refused';
const handlerErrorEvent = 'mcp_http_error';
const internalErrorEvent = 'http_internal_error';
const hostRefusedEvent = 'http_host_refused';
const originRefusedEvent = 'http_origin_refused';
// The rate limit (ADR 0073): once per key and window, never with the key.
const requestsLimitedEvent = 'http_requests_limited';
const signInsLimitedEvent = 'http_sign_ins_limited';
const addressesFullEvent = 'http_sign_in_addresses_full';
const principalsFullEvent = 'http_principals_full';
const linesLimitedEvent = 'http_lines_limited';

type WarnEvent =
  | typeof scopeRefusedEvent
  | typeof notJsonEvent
  | typeof unreadableEvent
  | typeof tooLargeEvent
  | typeof unparsableEvent
  | typeof tooDeepEvent
  | typeof batchEvent
  | typeof listenRefusedEvent
  | typeof requestsLimitedEvent
  | typeof signInsLimitedEvent
  | typeof addressesFullEvent
  | typeof principalsFullEvent
  | typeof linesLimitedEvent;
type ErrorEvent = typeof handlerErrorEvent | typeof internalErrorEvent;

// The answers the place ingress gives itself, each with a fixed sentence.
const sentences = Object.freeze({
  host: 'This server does not answer for this host.',
  origin: 'This server does not answer requests from this origin.',
  auth: 'This server needs a valid sign-in.',
  scope: 'This sign-in may only read. A write tool needs the scope write.',
  notJson: 'The body must be JSON, with the content type application/json.',
  unreadable: 'The body of the request could not be read.',
  tooLarge: `The body of the request is larger than ${String(maxHttpBodyBytes)} bytes.`,
  unparsable: 'The body of the request is no valid JSON.',
  tooDeep: 'The body of the request nests too deep.',
  batch:
    'This server takes one JSON-RPC message per request, not a list of messages.',
  listen:
    'This server offers no subscriptions: the lists of tools and prompts do not change while it runs.',
  internal: 'The server failed. The log of the operator says more.',
  requests:
    'This sign-in sent too many requests. Wait the seconds in Retry-After before the next one.',
  signIns:
    'Too many failed sign-ins came from this address. Wait the seconds in Retry-After before the next one.',
  keys: 'The server cannot check this sign-in at the moment. Wait the seconds in Retry-After before the next one.',
});

const noStore = Object.freeze({ 'cache-control': 'no-store' });

// The answer of /healthz and /readyz: a fixed word without version, time
// or reason, so that a client without a sign-in learns nothing but the
// state (ADR 0073).
const plain = (
  status: 200 | 503,
  text: 'ok' | 'ready' | 'not ready',
): Response =>
  new Response(`${text}\n`, {
    status,
    headers: { ...noStore, 'content-type': 'text/plain; charset=utf-8' },
  });

const refusal = (
  status: number,
  code: number,
  message: string,
  id: string | number | null = null,
): Response =>
  Response.json(
    { jsonrpc: '2.0', id, error: { code, message } },
    { status, headers: noStore },
  );

// The answer of the rate limit, before the body is read, with the whole
// seconds until the window of the key ends (ADR 0073).
const tooMany = (sentence: string, retryAfterSeconds: number): Response =>
  Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: sentence },
    },
    {
      status: 429,
      headers: { ...noStore, 'retry-after': String(retryAfterSeconds) },
    },
  );

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The realm of every challenge of the server (RFC 6750).
const challenge = 'Bearer realm="ecclium"';

// The answer to a refused sign-in: the same status, body and challenge for
// every reason of a request that presented a token, so that a client
// learns nothing about which check failed. RFC 6750 names no error for a
// request without a token of the scheme Bearer (ADR 0074). In the OAuth
// mode every challenge points to the metadata of the protected resource
// and names the scopes to ask for, for every reason the same, also for a
// bearer token (RFC 9728, ADR 0074).
const unauthorized = (
  reason: SignInRefusal,
  oauth: OAuthAnswers | undefined,
): Response =>
  Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: sentences.auth },
    },
    {
      status: 401,
      headers: {
        ...noStore,
        'www-authenticate': `${challenge}${
          presentedCredential(reason) ? ', error="invalid_token"' : ''
        }${oauth?.unauthorized ?? ''}`,
      },
    },
  );

// The answer to a sign-in the server cannot check because it holds no keys
// of the sign-in service it may use (ADR 0074): 503 with the pause after a
// fetch that failed, and no challenge, so that a client keeps its sign-in
// and tries again instead of sending the person to sign in anew at a
// service that may be down as well.
const keysUnavailable = (): Response =>
  Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: sentences.keys },
    },
    {
      status: 503,
      headers: {
        ...noStore,
        'retry-after': String(Math.ceil(oauthKeysRetryMs / 1000)),
      },
    },
  );

// The answer to a write tool called with a sign-in that may only read,
// with the ID of its request (ADR 0074). A sign-in of the OAuth mode learns
// the scope for write of its sign-in service and where the metadata stand,
// so that it can ask for that scope (RFC 6750, section 3.1); a bearer token
// learns the scope write, which only `ecclium token` gives.
const insufficientScope = (
  id: string | number | null,
  identity: Identity,
  oauth: OAuthAnswers | undefined,
): Response =>
  Response.json(
    {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: sentences.scope },
    },
    {
      status: 403,
      headers: {
        ...noStore,
        'www-authenticate':
          identity.source === 'oauth' && oauth !== undefined
            ? `${challenge}${oauth.insufficientScope}`
            : `${challenge}, error="insufficient_scope", scope="write"`,
      },
    },
  );

/**
 * Removes every header for CORS from an answer. The server serves no page
 * a browser could load, and no answer may let a page of another origin
 * read it, also not one from a helper of the SDK that sets such a header,
 * as the one for the metadata of a protected resource does (ADR 0073).
 *
 * @param response - An answer of the application.
 * @returns The same answer, or a copy without the headers for CORS.
 * @example
 * ```ts
 * withoutCors(new Response(null, { headers: { 'access-control-allow-origin': '*' } }));
 * ```
 */
export function withoutCors(response: Response): Response {
  const names = [...response.headers.keys()].filter((name) =>
    name.startsWith('access-control-'),
  );
  if (names.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const name of names) headers.delete(name);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// The same answer with `Cache-Control: no-store`. The SDK builds the JSON
// of the 2026 era with its content type only; a copy, since the headers of
// an answer may be immutable.
const withNoStore = (response: Response): Response => {
  if (response.headers.get('cache-control') === 'no-store') return response;
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

// The ranges of the trusted proxies as the application keeps them: none
// when left out, else every entry of the form parseTrustedProxies gives,
// copied and frozen, so that a caller cannot hand a range the grammar
// would refuse.
const listedProxies = (
  ranges: readonly IpRange[] | undefined,
): readonly IpRange[] => {
  if (ranges === undefined) return Object.freeze([]);
  if (!Array.isArray(ranges) || !ranges.every(isIpRange)) {
    throw new TypeError(
      'The trusted proxies must be ranges read with parseTrustedProxies.',
    );
  }
  return Object.freeze(
    ranges.map((range) =>
      Object.freeze({
        address: Object.freeze({
          version: range.address.version,
          bytes: Object.freeze([...range.address.bytes]),
        }),
        prefix: range.prefix,
      }),
    ),
  );
};

// The address of the client of a connection, when it is a text; the
// reading of the address bounds its length (client-address.ts).
const remoteOf = (
  connection: HttpConnection | undefined,
): string | undefined => {
  const remote: unknown = connection?.remoteAddress;
  return typeof remote === 'string' ? remote : undefined;
};

// The port of a connection, when it has the form of one.
const portOf = (connection: HttpConnection | undefined): number | undefined => {
  const port: unknown = connection?.localPort;
  return typeof port === 'number' &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65_535
    ? port
    : undefined;
};

const sources: readonly unknown[] = Object.freeze(['stdio', 'bearer', 'oauth']);
const scopeNames: readonly unknown[] = Object.freeze(['read', 'write']);

// Whether a check of the sign-in gave an identity of the form the mount
// takes: known scopes, each once, as the gate of the pipeline reads them
// (ADR 0074). Anything else counts as a refusal, so that a faulty check
// ends with 401 and never with an identity the pipeline cannot read.
const isIdentity = (value: unknown): value is Identity => {
  if (!isRecord(value)) return false;
  const { source, subject, scopes } = value;
  return (
    sources.includes(source) &&
    typeof subject === 'string' &&
    subject !== '' &&
    Array.isArray(scopes) &&
    scopes.every((scope) => scopeNames.includes(scope)) &&
    new Set(scopes).size === scopes.length
  );
};

// What a check of the sign-in gave, as the place ingress takes it: an
// identity of the form the mount takes, or a reason of the list. Anything
// else counts as the reason failed, so that a faulty check ends with 401
// and never with an identity the pipeline cannot read. A refusal keeps a
// name only for a reason whose check found the entry of the token and only
// in the form of a name (ADR 0074); any other name is left out, and the
// refusal stays as it is.
const checkedSignIn = (
  value: unknown,
):
  | { readonly identity: Identity; readonly reason?: undefined }
  | { readonly reason: SignInRefusal; readonly name?: string } => {
  if (!isRecord(value)) return { reason: 'failed' };
  const { ok, identity, reason, name } = value;
  if (ok === true && isIdentity(identity)) return { identity };
  if (ok === false && isSignInRefusal(reason)) {
    return namesToken(reason) && isBearerTokenName(name)
      ? { reason, name }
      : { reason };
  }
  return { reason: 'failed' };
};

/**
 * Builds the server over HTTP: a Hono application with the first checks of
 * the adapter, the sign-in, the checks of the body and the handler of the
 * SDK. The mount comes from the same factory as over stdio, with the same
 * guards (ADR 0059), and reads the identity of each request.
 *
 * The answers of the place ingress itself:
 *
 * - 403 for a `Host` or `Origin` that is not allowed: first the check of
 *   the adapter, which knows names only, then the exact one, which knows
 *   ports and schemes (ADR 0073);
 * - without a sign-in, after these checks, `GET` and `HEAD` of `/healthz`
 *   with 200 and of `/readyz` with 200 or 503, each with a fixed word in
 *   plain text, and in the OAuth mode of
 *   `/.well-known/oauth-protected-resource/mcp` and
 *   `/.well-known/oauth-protected-resource` with 200 and the metadata of
 *   the protected resource as JSON (RFC 9728), outside it with 404; before
 *   a sign-in there is no other 200, and no other 503 than the one below
 *   for missing keys (ADR 0073, ADR 0074);
 * - 401 without a valid sign-in, before the body is read, with the
 *   challenge `Bearer realm="ecclium"` in `WWW-Authenticate` and, when the
 *   request presented a token, `error="invalid_token"`, in the OAuth mode
 *   followed by `resource_metadata` and `scope` with the scopes of the
 *   metadata; status, body and challenge are the same for every reason of
 *   such a request, and only the log line names the reason (ADR 0074);
 * - 429 with `Retry-After`, before the body is read, for a failed sign-in
 *   over the limit of the address of the client, and for a request over
 *   the limit of its principal; a valid token passes also from an address
 *   over its limit, and a request without a token, with another scheme or
 *   refused for a fault of the server stays 401 (ADR 0073); a failed
 *   sign-in under the limit goes to `recordSignInRefusal` for the audit
 *   before its 401, one over it does not (ADR 0074);
 * - 503 with `Retry-After: 30`, before the body is read, for a JWT while
 *   the server holds no keys of the sign-in service it may use, without
 *   counting against the address of a client, also over its limit, and
 *   without a line in the audit; the log line and the counter of refused
 *   sign-ins name the reason `keys` (ADR 0074);
 * - 415 for a `POST` without JSON as its content type, 413 for a body over
 *   1 MiB, 400 for one that is no JSON or nests deeper than 64 levels;
 * - an error of JSON-RPC for `subscriptions/listen`, before the handler;
 * - 403 with `error="insufficient_scope", scope="write"` for a call of a
 *   write tool with a sign-in that may only read, after the handler, so
 *   that the pipeline refuses the call and its audit holds it; for a
 *   sign-in of the OAuth mode with the scope for write of the sign-in
 *   service and `resource_metadata` instead;
 * - 404 for any other path and for any other method on `/healthz` and
 *   `/readyz`, 500 with a fixed sentence when the application itself
 *   fails.
 *
 * Every answer counts by its status in the counters of the process, every
 * refused sign-in by its reason and every 429 by its limit (ADR 0073).
 *
 * Each refusal of the place ingress except 404 writes one fixed event
 * without fields, and none names a value of the request: the answers of
 * the adapter for `Host` and `Origin`, which name the header, are replaced
 * by fixed sentences. Everything else the handler of the SDK answers,
 * `GET` and `DELETE` with 405; its errors may repeat what the signed-in
 * client itself sent, such as a header that does not fit.
 *
 * @param options - What the mount needs, the check of the sign-in and the
 *   allowed hosts.
 * @returns The server, frozen: `fetch` and `close`.
 * @throws {TypeError} When the version breaks its form, the list of hosts
 *   is empty or holds an entry of another form, or the OAuth mode lacks the
 *   address, the issuer or two scopes of their form; the message never
 *   holds the value.
 * @example
 * ```ts
 * const app = createHttpApp({ catalog, pipeline, authenticate, resolver,
 *   mode: 'interactive', redaction: 'standard', readOnly: true, logger,
 *   version: '0.1.0' });
 * const answer = await app.fetch(request, { localPort: 8787 });
 * ```
 */
export function createHttpApp(options: HttpAppOptions): HttpApp {
  const {
    logger,
    authenticate,
    rateLimits,
    recordSignInRefusal,
    readiness,
    metrics,
  } = options;
  if (typeof authenticate !== 'function') {
    throw new TypeError('The server over HTTP needs a check of the sign-in.');
  }
  // As with the sign-in, there is no server over HTTP without its rate
  // limit, and no default the application would make itself (ADR 0073).
  if (!isHttpRateLimits(rateLimits)) {
    throw new TypeError(
      'The server over HTTP needs the counters of its rate limit.',
    );
  }
  const listed = listedHosts(options.allowedHosts);
  const proxies = listedProxies(options.trustedProxies);
  // As with the sign-in and the counters, there is no server over HTTP
  // whose failed sign-ins miss the audit (ADR 0074).
  if (typeof recordSignInRefusal !== 'function') {
    throw new TypeError(
      'The server over HTTP needs the function that records a refused sign-in.',
    );
  }
  // As with the counters, the cache of /readyz is built once per process by
  // the composition root, so that every request shares it (ADR 0073).
  if (!isHttpReadiness(readiness)) {
    throw new TypeError('The server over HTTP needs its readiness.');
  }
  // As with the readiness, the counters live once per process (ADR 0073).
  if (!isHttpMetrics(metrics)) {
    throw new TypeError('The server over HTTP needs its counters.');
  }
  // The write tools of the catalog, the same the mount hides from a
  // sign-in without the scope write and the gate of the pipeline refuses
  // to it (ADR 0074).
  const writeTools: ReadonlySet<string> = new Set(
    options.catalog
      .list()
      .filter((entry) => entry.meta.capability === 'write')
      .map((entry) => entry.name),
  );
  // The answers of the OAuth mode, once for the process: the document of
  // the protected resource and what the challenges add. The scope for
  // write only when there is a tool that needs it (ADR 0074).
  const oauth: OAuthAnswers | undefined =
    options.oauth === undefined
      ? undefined
      : oauthAnswersOf(options.oauth, mcpPath, writeTools.size > 0);
  // A counter that fails never changes an answer.
  const count = (action: () => void): void => {
    try {
      action();
    } catch {
      // The answer does not depend on the counters.
    }
  };
  // The first layer, the check of the adapter, knows names only, without
  // port and scheme.
  const hostnames =
    listed === undefined
      ? [...loopbackNames]
      : [...new Set(listed.map((host) => host.name))];
  // The exact layer: the list, or the names of loopback with the port the
  // connection came in on. Without that port no Host matches.
  const hostsFor = (localPort: number | undefined): readonly AllowedHost[] =>
    listed ??
    (localPort === undefined ? Object.freeze([]) : loopbackHosts(localPort));

  // A failing logger never breaks an answer. Each event has its level, so
  // that the check of the log lines sees which line is written where (ADR
  // 0054).
  const warn = (event: WarnEvent): void => {
    try {
      logger.warn(event);
    } catch {
      // The answer does not depend on the log.
    }
  };
  const fail = (event: ErrorEvent): void => {
    try {
      logger.error(event);
    } catch {
      // The answer does not depend on the log.
    }
  };
  // A line of a request before its sign-in that no other limit bounds. The
  // process writes at most maxUnsignedLinesPerMinute of them, and over that
  // once per window the line that says so, so that a client without a
  // token cannot fill the disk of the log (ADR 0073).
  const unsigned = (write: () => void): void => {
    const counted = rateLimits.countUnsignedLine();
    if (counted.limited) {
      if (counted.firstOver) warn(linesLimitedEvent);
      return;
    }
    try {
      write();
    } catch {
      // The answer does not depend on the log.
    }
  };
  // Hands a failed sign-in to the composition root for the audit. A
  // function that throws or rejects changes no answer.
  const audit = (reason: SignInRefusal, name: string | undefined): void => {
    try {
      const returned: unknown = recordSignInRefusal(
        Object.freeze(name === undefined ? { reason } : { reason, name }),
      );
      if (returned instanceof Promise) returned.catch(() => undefined);
    } catch {
      // The answer does not depend on the audit of a refusal.
    }
  };
  // A refused sign-in. One that counts against the address of the client
  // gets 429 over the limit, without the line of each refusal and without
  // a line in the audit; under the limit it goes to the audit. The others
  // stay 401, also from an address over its limit (ADR 0073, ADR 0074).
  const refuseSignIn = (
    refused: { readonly reason: SignInRefusal; readonly name?: string },
    request: Request,
    remoteAddress: string | undefined,
  ): Response => {
    const { reason } = refused;
    // Every refused sign-in counts by its reason, also one over the limit
    // of its address (ADR 0073).
    count(() => {
      metrics.countRefusedSignIn(reason);
    });
    // Missing keys are a fault of the server or the sign-in service, not of
    // the client: no count against its address, no line in the audit, and
    // 503 instead of 401 (ADR 0074).
    if (reason === 'keys') {
      unsigned(() => {
        logger.warn(authRefusedEvent, { reason });
      });
      return keysUnavailable();
    }
    if (isFailedSignIn(reason)) {
      const counted = rateLimits.countFailedSignIn(
        clientAddressKeyOf(
          remoteAddress,
          request.headers.get('x-forwarded-for'),
          proxies,
        ),
      );
      if (counted.sharedOpened) warn(addressesFullEvent);
      if (counted.limited) {
        if (counted.firstOver) warn(signInsLimitedEvent);
        count(() => {
          metrics.countLimited('sign_ins');
        });
        return tooMany(sentences.signIns, counted.retryAfterSeconds);
      }
      audit(reason, refused.name);
      try {
        logger.warn(authRefusedEvent, { reason });
      } catch {
        // The answer does not depend on the log.
      }
    } else {
      // Without a token or with another scheme nothing counts against the
      // address, so the budget of the process bounds the line.
      unsigned(() => {
        logger.warn(authRefusedEvent, { reason });
      });
    }
    return unauthorized(reason, oauth);
  };

  const identityOf = (context: McpRequestContext): Identity | undefined => {
    const extra = context.authInfo?.extra;
    const identity = isRecord(extra) ? extra[identityKey] : undefined;
    return isRecord(identity) ? (identity as unknown as Identity) : undefined;
  };

  const mount = createMcpMount({
    catalog: options.catalog,
    pipeline: options.pipeline,
    identityOf,
    resolver: options.resolver,
    mode: options.mode,
    redaction: options.redaction,
    readOnly: options.readOnly,
    logger,
    version: options.version,
    ...(options.promptLoggerFor === undefined
      ? {}
      : { promptLoggerFor: options.promptLoggerFor }),
    ...(options.requestStateKey === undefined
      ? {}
      : { requestStateKey: options.requestStateKey }),
  });

  // One handler for the application, one instance of the mount per
  // request. 'auto' and not 'json': the mount sends nothing before a
  // result, so every answer of the 2026 era is JSON all the same, and
  // 'json' writes a fixed warning past the logger each time a handler is
  // built (ADR 0073).
  const handler = createMcpHandler(mount.factory, {
    legacy: 'stateless',
    responseMode: 'auto',
    maxRequestBodySize: maxHttpBodyBytes,
    onerror: () => {
      fail(handlerErrorEvent);
    },
  });

  const authInfoOf = (identity: Identity): AuthInfo =>
    Object.freeze({
      token: noToken,
      clientId: '',
      scopes: [...identity.scopes],
      extra: Object.freeze({ [identityKey]: identity }),
    });

  const serve = async (
    request: Request,
    remoteAddress: string | undefined,
  ): Promise<Response> => {
    // The token first: a valid one passes also from an address over its
    // limit of failed sign-ins, whose errors are those of others (ADR
    // 0073).
    let signedIn: unknown;
    try {
      signedIn = await authenticate(request);
    } catch {
      signedIn = undefined;
    }
    const checked = checkedSignIn(signedIn);
    if (checked.reason !== undefined) {
      return refuseSignIn(checked, request, remoteAddress);
    }
    const { identity } = checked;
    // Every request of a principal counts, before its body is read.
    const counted = rateLimits.countRequest(
      `${identity.source}:${identity.subject}`,
    );
    if (counted.sharedOpened) warn(principalsFullEvent);
    if (counted.limited) {
      if (counted.firstOver) warn(requestsLimitedEvent);
      count(() => {
        metrics.countLimited('requests');
      });
      return tooMany(sentences.requests, counted.retryAfterSeconds);
    }
    const authInfo = authInfoOf(identity);
    if (request.method !== 'POST') {
      return asJsonWhenSingle(await handler.fetch(request, { authInfo }));
    }
    if (!isJsonContentType(request.headers.get('content-type'))) {
      warn(notJsonEvent);
      return refusal(415, -32000, sentences.notJson);
    }
    // A declared length over the limit ends before anything is read, also
    // before the copy below, which would start to read the stream.
    if (Number(request.headers.get('content-length')) > maxHttpBodyBytes) {
      warn(tooLargeEvent);
      return refusal(413, -32000, sentences.tooLarge);
    }
    // Read from a copy, with the reader of the SDK, so that the checks
    // below and the SDK see the same message (ADR 0073).
    let body: Awaited<ReturnType<typeof readRequestBody>>;
    try {
      body = await readRequestBody(request.clone(), maxHttpBodyBytes);
    } catch {
      warn(unreadableEvent);
      return refusal(400, -32000, sentences.unreadable);
    }
    if (body.tooLarge) {
      warn(tooLargeEvent);
      return refusal(413, -32000, sentences.tooLarge);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      warn(unparsableEvent);
      return refusal(400, -32700, sentences.unparsable);
    }
    if (nestsTooDeep(parsed)) {
      warn(tooDeepEvent);
      return refusal(400, -32600, sentences.tooDeep);
    }
    // A list of messages would carry up to 100 calls of tools past the rate
    // limit, which counts requests. The specification of MCP removed such
    // lists with the version 2025-06-18 (ADR 0073).
    if (Array.isArray(parsed)) {
      warn(batchEvent);
      return refusal(400, -32600, sentences.batch);
    }
    if (asksToListen(parsed)) {
      warn(listenRefusedEvent);
      return refusal(200, -32601, sentences.listen, requestIdOf(parsed));
    }
    // A write tool called with a sign-in that may only read still runs
    // through the handler, so that the gate of the pipeline refuses it and
    // the audit holds the refused call, at one place for every way in. Its
    // answer is read to the end, so that the call is over, and then
    // replaced by 403 (ADR 0074).
    const refusedScope =
      !identity.scopes.includes('write') && callsTool(parsed, writeTools);
    const answer = await handler.fetch(request, {
      authInfo,
      parsedBody: parsed,
    });
    if (refusedScope) {
      try {
        await answer.arrayBuffer();
      } catch {
        // The call ended either way; the answer is replaced.
      }
      warn(scopeRefusedEvent);
      return insufficientScope(requestIdOf(parsed), identity, oauth);
    }
    return asJsonWhenSingle(answer);
  };

  // Runs a check of the adapter and puts a fixed sentence in place of its
  // refusal, which names the header the client sent.
  const fixed =
    (
      check: MiddlewareHandler,
      event: typeof hostRefusedEvent | typeof originRefusedEvent,
      sentence: string,
    ): MiddlewareHandler<{ Bindings: Bindings }> =>
    async (context, next) => {
      const seen = { passed: false };
      const answer = await check(context, async () => {
        seen.passed = true;
        await next();
      });
      if (seen.passed) return answer;
      unsigned(() => {
        logger.warn(event);
      });
      return refusal(403, -32000, sentence);
    };

  const app = new Hono<{ Bindings: Bindings }>();
  // The first layer of the checks against DNS rebinding, from the adapter:
  // host names only, without port and scheme (ADR 0073).
  app.use(
    '*',
    fixed(hostHeaderValidation(hostnames), hostRefusedEvent, sentences.host),
  );
  app.use(
    '*',
    fixed(originValidation(hostnames), originRefusedEvent, sentences.origin),
  );
  // The exact layer: Host as the spelling of an entry, with its port or
  // without one, and Origin only with https, for loopback also http. Two
  // headers of the same name reach it joined by a comma and match nothing.
  app.use('*', async (context, next) => {
    const hosts = hostsFor(context.env.localPort);
    const { headers } = context.req.raw;
    if (!hostAllowed(headers.get('host'), hosts)) {
      unsigned(() => {
        logger.warn(hostRefusedEvent);
      });
      return refusal(403, -32000, sentences.host);
    }
    if (!originAllowed(headers.get('origin'), hosts)) {
      unsigned(() => {
        logger.warn(originRefusedEvent);
      });
      return refusal(403, -32000, sentences.origin);
    }
    await next();
    return undefined;
  });
  // No answer of the path of MCP may be kept: results carry content of
  // ChurchTools, and both eras answer alike (ADR 0073).
  app.all(mcpPath, async (context) =>
    withNoStore(await serve(context.req.raw, context.env.remoteAddress)),
  );
  // Health and readiness without a sign-in, behind the checks of Host and
  // Origin. Hono answers HEAD from these handlers without the body; every
  // other method on these paths ends with 404, so that before a sign-in
  // there is no 200 but these and the metadata below, and no 503 but the
  // one of the path of MCP for missing keys of the sign-in service (ADR
  // 0073, ADR 0074). /readyz never takes the signal of the request: a
  // client that goes away does not end the probe others wait for.
  app.get(healthPath, () => plain(200, 'ok'));
  app.get(readyPath, async () =>
    (await readiness.check()) ? plain(200, 'ready') : plain(503, 'not ready'),
  );
  // The metadata of the protected resource, only in the OAuth mode, at the
  // path with /mcp, which clients try first, and at the root, which some
  // try as well (RFC 9728, section 3). The same bytes for every request,
  // without a line in the log, without CORS like every answer, and not to
  // be kept, so that a change of the configuration holds at the next
  // request (ADR 0074).
  if (oauth !== undefined) {
    const { document } = oauth;
    for (const path of oauth.paths) {
      app.get(
        path,
        () =>
          new Response(document, {
            status: 200,
            headers: { ...noStore, 'content-type': 'application/json' },
          }),
      );
    }
  }
  app.notFound(() => new Response(null, { status: 404, headers: noStore }));
  app.onError(() => {
    fail(internalErrorEvent);
    return refusal(500, -32603, sentences.internal);
  });

  return Object.freeze({
    __proto__: null,
    fetch: async (
      request: Request,
      connection?: HttpConnection,
    ): Promise<Response> => {
      // Every answer of the application counts by its status, /healthz and
      // /readyz included (ADR 0073).
      let answer: Response;
      try {
        const localPort = portOf(connection);
        const remoteAddress = remoteOf(connection);
        answer = withoutCors(
          await app.fetch(request, {
            ...(localPort === undefined ? {} : { localPort }),
            ...(remoteAddress === undefined ? {} : { remoteAddress }),
          }),
        );
      } catch {
        fail(internalErrorEvent);
        answer = refusal(500, -32603, sentences.internal);
      }
      const { status } = answer;
      count(() => {
        metrics.countAnswer(status);
      });
      return answer;
    },
    close: async (): Promise<void> => {
      try {
        await handler.close();
      } catch {
        // Nothing is left to end.
      }
    },
  });
}
