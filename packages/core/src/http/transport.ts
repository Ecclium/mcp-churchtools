/**
 * The HTTP transport of the outbound path (ADR 0056): one origin, one
 * secret, GET to read and, since ADR 0072, POST, PUT, PATCH and DELETE to
 * write. It checks every target before a socket opens, sends the token only
 * in its Authorization header, passes on only three headers of an answer
 * and reduces every failure to a fixed category. A write carries a JSON
 * body of limited size and no query, reaches only the paths of the writes
 * the core knows, and no request is ever sent twice.
 *
 * A second purpose since ADR 0033: the transport to the endpoint of a
 * language model sends only a POST with JSON to the one path of its
 * configuration, with the key as a bearer token and limits of its own.
 * Every other check is the same for both purposes, and nothing of the
 * transport to ChurchTools is loosened by it.
 *
 * A third purpose since ADR 0009 and ADR 0035: the ping of the runner
 * sends only a POST without body and without Authorization header to the
 * one path of its address or to that path with `/fail`, with short
 * limits. Its secret is the address itself, which the transport holds
 * only in its closures, and an answer outside 2xx is a failure: a
 * redirect as everywhere, any other status the failure `status`.
 *
 * A fourth purpose since ADR 0074: the transport to the sign-in service of
 * the OAuth mode sends only a GET without body, query and Authorization
 * header to the paths fixed when it is built, the places of the metadata
 * or the one path of the keys, with short limits and one connection. An
 * answer outside 2xx is a failure, as for the ping.
 *
 * Only `compose.ts` and `compose-mock.ts` use this module. Its build path
 * takes a dispatcher, a socket and limits, which the factories never take
 * from a caller.
 *
 * @packageDocumentation
 */
import { Buffer } from 'node:buffer';
import type { Socket } from 'node:net';
import type { Readable } from 'node:stream';
import { isUint8Array } from 'node:util/types';

import type { Clock, Logger } from '@ecclium/mcp-churchtools-plugin-api';
import {
  Agent,
  buildConnector,
  type Dispatcher,
  Pool,
  ProxyAgent,
} from 'undici';

import type {
  HttpFailureEvent,
  HttpMethod,
  TransportPurpose,
} from '../logger/index.js';
import {
  categoriseFailure,
  type FailureCategory,
  HttpTransportError,
} from './failure.js';
import { keepKnownHeaders, type ResponseHeaders } from './response-headers.js';
import { revealSecret, type Secret } from './secret.js';
import { checkRequestTarget, checkWriteTarget } from './target.js';

/** The answer of the server, frozen. */
export interface HttpResponse {
  /** The HTTP status, 200 to 299 or 400 to 599; any other is refused. */
  readonly status: number;
  /** `content-type`, `retry-after` and `date`, where the server sent them. */
  readonly headers: ResponseHeaders;
  /** The whole body, never longer than the limit of the call. */
  readonly body: Uint8Array;
}

/** What a call of the transport takes besides the address. */
export interface HttpRequestOptions {
  /** Aborts the call. Its reason never leaves the transport. */
  readonly signal?: AbortSignal;
  /** The most bytes of body the call accepts, from 1 to 8 MiB. */
  readonly maxResponseBytes: number;
}

/** What a write with a body takes besides the address (ADR 0072). */
export interface HttpWriteOptions extends HttpRequestOptions {
  /**
   * The body as JSON in UTF-8, from 1 byte to 1 MiB. The transport copies
   * it when the call starts, so a later change by the caller sends nothing
   * else, and sends it as `application/json`.
   */
  readonly body: Uint8Array;
}

/**
 * The outbound path to one origin. Built only by the composition root, so
 * no tool can build one with an origin of its own (ADR 0056).
 */
export interface HttpTransport {
  /**
   * Sends a GET to the origin of the transport and reads the whole answer.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  get(url: URL, options: HttpRequestOptions): Promise<HttpResponse>;
  /**
   * Sends a POST with a JSON body and no query and reads the whole answer.
   * After any failure but `refused`, ChurchTools may have written: read
   * again before deciding (ADR 0072).
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  post(url: URL, options: HttpWriteOptions): Promise<HttpResponse>;
  /**
   * Sends a PUT with a JSON body and no query, as {@link HttpTransport.post}.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  put(url: URL, options: HttpWriteOptions): Promise<HttpResponse>;
  /**
   * Sends a PATCH with a JSON body and no query, as {@link HttpTransport.post}.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  patch(url: URL, options: HttpWriteOptions): Promise<HttpResponse>;
  /**
   * Sends a DELETE without body and query, only to one appointment of a
   * calendar or one booking, for taking back what Ecclium created
   * (ADR 0072). Every other target is refused, as for each write every
   * path but those of its forms.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  delete(url: URL, options: HttpRequestOptions): Promise<HttpResponse>;
  /** Lets running calls finish, then closes every connection. */
  close(): Promise<void>;
  /** Closes every connection at once and aborts running calls. */
  destroy(): Promise<void>;
}

/**
 * The outbound path to the endpoint of one language model (ADR 0033). It
 * takes no address: it sends only to the one path of its configuration,
 * only a POST with a JSON body, with the key as a bearer token. Built only
 * by the composition root, like the transport to ChurchTools.
 */
export interface ModelTransport {
  /**
   * Sends the body to the endpoint and reads the whole answer.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category.
   */
  post(options: HttpWriteOptions): Promise<HttpResponse>;
  /** Lets running calls finish, then closes every connection. */
  close(): Promise<void>;
  /** Closes every connection at once and aborts running calls. */
  destroy(): Promise<void>;
}

/** Whether a ping reports a pass that went well or one that failed. */
export type PingKind = 'success' | 'fail';

/** What a ping takes. */
export interface PingOptions {
  /** Aborts the ping. Its reason never leaves the transport. */
  readonly signal?: AbortSignal;
}

/**
 * The outbound path to the ping of the runner, in the format of
 * Healthchecks (ADR 0009, ADR 0035). It takes no address: it sends only
 * to the path of its configuration, for a failure with `/fail`, only a
 * POST without body and without Authorization header. Built only by the
 * composition root, like the other transports.
 */
export interface PingTransport {
  /**
   * Sends the ping of a pass and reads the answer, which it drops.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category,
   *   `redirect` for a 3xx, and `status` for any other answer outside
   *   2xx.
   */
  ping(kind: PingKind, options: PingOptions): Promise<void>;
  /** Lets a running ping finish, then closes every connection. */
  close(): Promise<void>;
  /** Closes every connection at once and aborts a running ping. */
  destroy(): Promise<void>;
}

/** What a read from the sign-in service takes. */
export interface OAuthRequestOptions {
  /** Aborts the read. Its reason never leaves the transport. */
  readonly signal?: AbortSignal;
}

/**
 * The outbound path to the sign-in service of the OAuth mode (ADR 0074).
 * It reads only the paths fixed when it is built: the places of the
 * metadata, or the one path of the keys from `jwks_uri`. Only a GET
 * without body, query and Authorization header. Built only by the
 * composition root, like the other transports.
 */
export interface OAuthTransport {
  /**
   * Reads one of its paths and gives the whole answer 2xx.
   *
   * @throws {HttpTransportError} For every failure, with a fixed category:
   *   `refused` for a path it was not built for, `redirect` for a 3xx and
   *   `status` for any other answer outside 2xx.
   */
  get(path: string, options?: OAuthRequestOptions): Promise<HttpResponse>;
  /** Lets a running read finish, then closes every connection. */
  close(): Promise<void>;
  /** Closes every connection at once and aborts a running read. */
  destroy(): Promise<void>;
}

/** The limits of a transport, all in milliseconds or bytes. */
export interface TransportLimits {
  /** Time to open a connection, TLS included. */
  readonly connectMs: number;
  /** Time until the headers of the answer have arrived. */
  readonly headersMs: number;
  /** The longest pause while the body arrives. */
  readonly bodyMs: number;
  /** Time for the whole call, body included. */
  readonly totalMs: number;
  /** How long an idle connection stays open, also as the cap for the server. */
  readonly keepAliveMs: number;
  /**
   * The most connections to the origin at once. Further calls wait in the
   * transport, where an abort or the deadline ends them at once.
   */
  readonly connections: number;
  /** The most bytes of body of any answer. */
  readonly maxResponseBytes: number;
  /** The most bytes of body of any write. */
  readonly maxRequestBytes: number;
  /** The most bytes of the headers of an answer. */
  readonly maxHeaderBytes: number;
}

/**
 * The limits of every transport the factories build (ADR 0056). Answers of
 * ChurchTools come within a second, a page of 100 entries stays far below
 * 8 MiB, and a tool passes on at most 64 KiB. A write carries at most one
 * text of 64 KiB, which JSON may escape to six times its size, so 1 MiB
 * leaves room and still bounds what one call can send (ADR 0072).
 */
export const transportLimits: TransportLimits = Object.freeze({
  connectMs: 10_000,
  headersMs: 15_000,
  bodyMs: 15_000,
  totalMs: 30_000,
  keepAliveMs: 10_000,
  connections: 4,
  maxResponseBytes: 8 * 1024 * 1024,
  maxHeaderBytes: 16 * 1024,
  maxRequestBytes: 1024 * 1024,
});

/**
 * The limits of every transport to a model (ADR 0033). A model answers
 * without streaming only when it has written its whole answer, and up to
 * 8000 tokens can take minutes, so the headers may come late; the whole
 * call still ends after five minutes. A prompt carries the inputs of a run,
 * at most ten of up to 200 entries, which 2 MiB holds with room for the
 * escapes of JSON, while an answer of 8000 tokens stays far below 1 MiB.
 * Two connections suffice, as a run calls its model one at a time.
 */
export const modelTransportLimits: TransportLimits = Object.freeze({
  connectMs: 10_000,
  headersMs: 300_000,
  bodyMs: 60_000,
  totalMs: 300_000,
  keepAliveMs: 10_000,
  connections: 2,
  maxResponseBytes: 1024 * 1024,
  maxHeaderBytes: 16 * 1024,
  maxRequestBytes: 2 * 1024 * 1024,
});

/**
 * The limits of the transport to the ping (ADR 0009). A ping has no body
 * and gets a short answer, such as `OK`, so it waits little and reads
 * little, and one connection suffices, as a pass sends one ping.
 */
export const pingTransportLimits: TransportLimits = Object.freeze({
  connectMs: 10_000,
  headersMs: 10_000,
  bodyMs: 10_000,
  totalMs: 15_000,
  keepAliveMs: 10_000,
  connections: 1,
  maxResponseBytes: 64 * 1024,
  maxHeaderBytes: 16 * 1024,
  maxRequestBytes: 0,
});

/**
 * The limits of the transport to the sign-in service (ADR 0074). Its
 * metadata and its keys are a few KiB of JSON; a set of 32 keys of RSA
 * with 4096 bits stays below 64 KiB, so 256 KiB leave room. The start
 * waits for them and a request waits for a refetch of the keys, so each
 * read ends after ten seconds, and one connection suffices, as the cache
 * reads the keys one at a time.
 */
export const oauthTransportLimits: TransportLimits = Object.freeze({
  connectMs: 5_000,
  headersMs: 5_000,
  bodyMs: 5_000,
  totalMs: 10_000,
  keepAliveMs: 10_000,
  connections: 1,
  maxResponseBytes: 256 * 1024,
  maxHeaderBytes: 16 * 1024,
  maxRequestBytes: 0,
});

/**
 * The options of the agent of a transport, without its connector. HTTP/2
 * is off and the parser fixed to llhttp, so that what runs in production
 * is what the tests see and no variable of the environment switches the
 * parser (ADR 0056). One origin per agent: a request to any other fails in
 * undici as well. One request per connection at a time: a connection that
 * closes then fails the one request it carries, and undici sends again only
 * requests it has not yet written, so no write goes out twice (ADR 0072).
 *
 * @param limits - The limits of the transport.
 * @returns The options, frozen.
 * @example
 * ```ts
 * agentOptions(transportLimits).allowH2; // false
 * ```
 */
export function agentOptions(limits: TransportLimits) {
  return Object.freeze({
    allowH2: false,
    useMilo: false,
    maxOrigins: 1,
    connections: limits.connections,
    pipelining: 1,
    headersTimeout: limits.headersMs,
    bodyTimeout: limits.bodyMs,
    keepAliveTimeout: limits.keepAliveMs,
    keepAliveMaxTimeout: limits.keepAliveMs,
    maxResponseSize: limits.maxResponseBytes,
    maxHeaderSize: limits.maxHeaderBytes,
  });
}

/**
 * Builds the agent of a transport with a connector of its own: it checks
 * certificates explicitly, whatever `NODE_TLS_REJECT_UNAUTHORIZED` says,
 * offers no HTTP/2 and gives up after the connect limit. A connect limit
 * on the agent would not reach a connector that is a function.
 *
 * @param limits - The limits of the transport.
 * @param socket - For tests only: gives an already connected socket, which
 *   the connector puts under TLS for the origin as it would any socket.
 * @returns The agent.
 * @example
 * ```ts
 * const agent = createAgent(transportLimits);
 * ```
 */
export function createAgent(
  limits: TransportLimits,
  socket?: () => Socket,
): Agent {
  const connector = buildConnector({
    rejectUnauthorized: true,
    allowH2: false,
    timeout: limits.connectMs,
  });
  const connect: buildConnector.connector =
    socket === undefined
      ? connector
      : (options, callback) => {
          connector({ ...options, httpSocket: socket() }, callback);
        };
  return new Agent({ ...agentOptions(limits), connect });
}

/**
 * Builds the agent of a transport that reaches its origin through the
 * proxy of the configuration (ADR 0035). Every connection is a tunnel with
 * CONNECT, also to an origin without TLS, and TLS to the origin runs
 * through it with the same rules as without a proxy: certificates checked
 * explicitly, no HTTP/2, the connect limit. The pool to the proxy has the
 * connections of the transport, the parser and the limit for headers, and
 * waits for the answer to CONNECT no longer than for a connection, instead
 * of the long defaults of undici. The agent takes the same options as one
 * without a proxy, so one origin, the connections and the limits of the
 * answer stay as they are.
 *
 * @param limits - The limits of the transport.
 * @param proxy - The address of the proxy, as `parseEgressProxy` checked
 *   it: `http://host:port`.
 * @returns The agent.
 * @example
 * ```ts
 * const agent = createProxyAgent(transportLimits, 'http://egress:3128');
 * ```
 */
export function createProxyAgent(
  limits: TransportLimits,
  proxy: string,
): ProxyAgent {
  const options = agentOptions(limits);
  return new ProxyAgent({
    ...options,
    uri: proxy,
    proxyTunnel: true,
    connectTimeout: limits.connectMs,
    requestTls: { rejectUnauthorized: true, allowH2: false },
    // A pool with as many connections as the transport, so that one
    // tunnel the proxy holds does not keep the others waiting, as the
    // default of undici does. The answer to CONNECT ends the setup of the
    // connection, so it gets the connect limit, not the longer limit for
    // the headers of an answer: with a model that is five minutes, and
    // closing the agent waits for a CONNECT still open.
    clientFactory: (origin: URL, factoryOptions: object): Dispatcher =>
      new Pool(origin, {
        ...factoryOptions,
        connections: limits.connections,
        allowH2: false,
        useMilo: false,
        pipelining: 1,
        headersTimeout: limits.connectMs,
        bodyTimeout: limits.connectMs,
        keepAliveTimeout: options.keepAliveTimeout,
        keepAliveMaxTimeout: options.keepAliveMaxTimeout,
        maxHeaderSize: options.maxHeaderSize,
      }),
  });
}

/**
 * Whether a value fits as the User-Agent of a transport: 1 to 256
 * characters of printable ASCII, no blank at either end. The factories
 * refuse any other value before they build anything.
 *
 * @param value - The value the composition root gives.
 * @returns Whether the transport may send it.
 * @example
 * ```ts
 * isUserAgent('Ecclium/1.0.0'); // true
 * ```
 */
export function isUserAgent(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return value.trim() === value;
}

/** What every transport is built from, whatever its purpose. */
export interface TransportBaseSettings {
  /** The origin, as the configuration checked it. */
  readonly origin: string;
  /** The fixed User-Agent, as {@link isUserAgent} accepts it. */
  readonly userAgent: string;
  /** The logger, bound to the tenant by the composition root. */
  readonly logger: Logger;
  /** The clock for the duration in the log. */
  readonly clock: Clock;
  /** The limits of the transport. */
  readonly limits: TransportLimits;
}

/** What a transport to ChurchTools is built from. */
export interface TransportSettings extends TransportBaseSettings {
  /** The token for the Authorization header. */
  readonly token: Secret;
}

/** What a transport to a model is built from (ADR 0033). */
export interface ModelTransportSettings extends TransportSettings {
  /**
   * The path of the endpoint, as the configuration checked it, such as
   * `/v1/chat/completions`. The transport sends to no other.
   */
  readonly path: string;
}

/** What the transport to the ping is built from (ADR 0009). */
export interface PingTransportSettings extends TransportBaseSettings {
  /**
   * The path of the address, as the configuration checked it. The
   * transport sends to it and to it with `/fail`, to no other.
   */
  readonly path: string;
}

/** What the transport to the sign-in service is built from (ADR 0074). */
export interface OAuthTransportSettings extends TransportBaseSettings {
  /**
   * The paths the transport may read, as the composition root checked
   * them, each a path the parser keeps as it is. It reads no other.
   */
  readonly paths: readonly string[];
}

// The Authorization header of a purpose: its scheme and its secret.
interface Authorization {
  readonly scheme: 'Login' | 'Bearer';
  readonly token: Secret;
}

// What sets the purposes of a transport apart (ADR 0033, ADR 0009).
// Everything else, every check of the target, the other headers, the
// reading of the answer and the failures, is the same for all.
interface Purpose {
  // The Authorization header, or none for the ping, whose secret is its
  // address. Only a purpose with one sends a body, so that every body is
  // searched for its token.
  readonly authorization: Authorization | undefined;
  // Whether a method may reach a path, once the target passed its checks.
  readonly allows: (method: HttpMethod, path: string) => boolean;
  // Whether the caller reads an answer with this status; any other is the
  // failure status. A redirect is refused before.
  readonly answers: (status: number) => boolean;
  // The field of every line of the log that names the purpose. ChurchTools
  // has none, so its lines stay as they were.
  readonly fields: { readonly purpose?: TransportPurpose };
}

// ChurchTools and a model answer a failure with 4xx or 5xx, which the
// caller reads (ADR 0056).
const answersFrom200To599 = (status: number): boolean =>
  status >= 200 && status <= 599;

// Whether a signal of the caller has aborted, read through the getter of
// the class with the signal as receiver: an own property named aborted
// cannot answer for it. For anything but a real AbortSignal the getter
// throws.
const hasAborted = (signal: AbortSignal | undefined): boolean =>
  signal !== undefined &&
  Reflect.get<AbortSignal, 'aborted'>(AbortSignal.prototype, 'aborted', signal);

// The listener goes on and off through the class as well, so that no own
// property of the signal answers for it. hasAborted has already shown that
// the signal is a real AbortSignal.
const listen = (signal: AbortSignal | undefined, listener: () => void) => {
  if (signal === undefined) return;
  EventTarget.prototype.addEventListener.call(signal, 'abort', listener, {
    once: true,
  });
};
const unlisten = (signal: AbortSignal | undefined, listener: () => void) => {
  if (signal === undefined) return;
  EventTarget.prototype.removeEventListener.call(signal, 'abort', listener);
};

const ignore = (): undefined => undefined;

// The event of each category, from the catalog of the logger (ADR 0054).
// Written out, not built from the category, so that every name can be
// found and a new category fails the type check here until it has one.
// The categories come from a closed list, so no lookup reaches the
// prototype.
const failureEvents: Readonly<Record<FailureCategory, HttpFailureEvent>> =
  Object.freeze({
    refused: 'http_refused',
    connect: 'http_connect',
    proxy: 'http_proxy',
    tls: 'http_tls',
    timeout: 'http_timeout',
    aborted: 'http_aborted',
    interrupted: 'http_interrupted',
    too_large: 'http_too_large',
    redirect: 'http_redirect',
    encoding: 'http_encoding',
    status: 'http_status',
    failed: 'http_failed',
  });

// Destroys a body the transport does not read. Destroying a body that has
// already arrived in full makes undici emit an error on it a tick later,
// which would end the process without a listener.
const drop = (body: Readable): void => {
  body.on('error', ignore);
  body.destroy();
};

// An own data property of the options, never a getter.
const ownValue = (options: unknown, key: string): unknown => {
  if (typeof options !== 'object' || options === null) return undefined;
  const property = Object.getOwnPropertyDescriptor(options, key);
  return property !== undefined && 'value' in property
    ? property.value
    : undefined;
};

// The methods that carry a body. GET and DELETE never do (ADR 0072).
const withBody: readonly HttpMethod[] = Object.freeze(['POST', 'PUT', 'PATCH']);

// The prototype every typed array shares, whose byteLength getter reads
// the internal slot of a view. Read through it, an own property of the
// view cannot answer for the length.
const typedArrayPrototype = Object.getPrototypeOf(
  Uint8Array.prototype,
) as object;

// A copy of the body of a write, or undefined when it is not a real
// Uint8Array of 1 byte to the limit. isUint8Array reads the internal slot,
// so a proxy or an object that only claims the type never fits. A view
// above the limit is refused before anything is copied; the length of the
// copy counts in the end, so a caller cannot change the body between the
// check and the send.
const copyBody = (value: unknown, max: number): Uint8Array | undefined => {
  if (
    !isUint8Array(value) ||
    (Reflect.get(typedArrayPrototype, 'byteLength', value) as number) > max
  ) {
    return undefined;
  }
  const body = new Uint8Array(value);
  return body.byteLength >= 1 && body.byteLength <= max ? body : undefined;
};

// The purpose of the transport to ChurchTools: the token in the header of
// the scheme Login (ADR 0023), any read, and a write only to the paths of
// the writes the core knows (ADR 0072).
const churchToolsPurpose = (token: Secret): Purpose =>
  Object.freeze({
    authorization: Object.freeze({ scheme: 'Login', token }),
    allows: (method: HttpMethod, path: string): boolean =>
      checkWriteTarget(method, path) === undefined,
    answers: answersFrom200To599,
    fields: Object.freeze({}),
  });

// The one way every request of a transport takes, for either purpose: the
// checks of target, limit, signal and body come first, then a place in the
// queue, then the request, then the whole answer.
const createSend = (
  dispatcher: Dispatcher,
  settings: TransportBaseSettings,
  purpose: Purpose,
): ((
  method: HttpMethod,
  url: URL,
  options: HttpRequestOptions | HttpWriteOptions,
) => Promise<HttpResponse>) => {
  const { origin, userAgent, logger, clock, limits } = settings;
  const { authorization } = purpose;

  // Whether a body holds the token, as it is or escaped for JSON. A token
  // holds only visible ASCII (ADR 0054), so latin1 compares byte by byte.
  const carriesToken = (body: Uint8Array, token: Secret): boolean => {
    const value = revealSecret(token);
    const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    return [value, JSON.stringify(value).slice(1, -1)].some((form) =>
      bytes.includes(form, 0, 'latin1'),
    );
  };

  // Calls beyond the connections of the pool wait here, not in undici: an
  // abort takes a waiting call out at once, while undici keeps a request
  // it has queued until a connection takes it. A call holds its place
  // until it has read or dropped the whole answer.
  let busy = 0;
  const waiting: (() => void)[] = [];
  const enter = (stop: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (busy < limits.connections) {
        busy += 1;
        resolve();
        return;
      }
      const onStop = (): void => {
        waiting.splice(waiting.indexOf(take), 1);
        reject(stop.reason as Error);
      };
      const take = (): void => {
        stop.removeEventListener('abort', onStop);
        resolve();
      };
      waiting.push(take);
      stop.addEventListener('abort', onStop, { once: true });
    });
  const leave = (): void => {
    const next = waiting.shift();
    if (next === undefined) busy -= 1;
    else next();
  };

  // Sends one request: the checks of target, limit, signal and body come
  // first, then a place in the queue, then the request, then the whole
  // answer. Every method goes this one way, so a write gets exactly the
  // checks, limits and failures of a read (ADR 0072).
  const send = async (
    method: HttpMethod,
    url: URL,
    options: HttpRequestOptions | HttpWriteOptions,
  ): Promise<HttpResponse> => {
    const started = clock.now();
    const duration = (): number =>
      Math.max(0, Math.round(clock.now() - started));
    // The status of an answer the purpose does not read goes into the
    // line, so that the log tells a wrong address from a busy service.
    const fail = (
      category: FailureCategory,
      status?: number,
    ): HttpTransportError => {
      const error = new HttpTransportError(category);
      logger.warn(failureEvents[category], {
        code: error.code,
        durationMs: duration(),
        method,
        ...purpose.fields,
        ...(status === undefined ? {} : { status }),
      });
      return error;
    };

    // Checks before anything is sent. A limit out of range, a signal that
    // is no AbortSignal, a target the checks refuse and a body that is
    // missing, too large, given where none belongs or carries the token are
    // mistakes in the code that calls, never a socket.
    let max: number;
    let signal: AbortSignal | undefined;
    let path: string;
    let body: Uint8Array | undefined;
    try {
      const limit = ownValue(options, 'maxResponseBytes');
      const given = ownValue(options, 'signal');
      const target = checkRequestTarget(url, origin, authorization?.token);
      if (
        !Number.isSafeInteger(limit) ||
        (limit as number) < 1 ||
        (limit as number) > limits.maxResponseBytes ||
        !target.ok ||
        !purpose.allows(method, target.path)
      ) {
        throw new TypeError('refused');
      }
      const raw = ownValue(options, 'body');
      if (authorization !== undefined && withBody.includes(method)) {
        body = copyBody(raw, limits.maxRequestBytes);
        // The token goes only into its header. A token in the body is a
        // mistake, such as a value pasted into a field. The search covers
        // the token as it is and as a string of JSON writes it, with a
        // backslash before each quote and backslash; it guards against
        // mistakes, not against code that sets out to encode it otherwise.
        if (body === undefined || carriesToken(body, authorization.token)) {
          throw new TypeError('refused');
        }
      } else if (raw !== undefined) {
        throw new TypeError('refused');
      }
      signal = given as AbortSignal | undefined;
      hasAborted(signal);
      max = limit as number;
      path = target.path;
    } catch {
      throw fail('refused');
    }
    if (hasAborted(signal)) throw fail('aborted');

    // The own deadline aborts with a reason of its own, which the failure
    // categories recognise by identity. The reason of the caller never
    // reaches undici: its signal only aborts the own controller. The call
    // ends when the controller aborts, wherever it waits, and does not
    // wait for undici to take the abort.
    const deadline = Object.freeze({ __proto__: null });
    const controller = new AbortController();
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          reject(controller.signal.reason as Error);
        },
        { once: true },
      );
    });
    stopped.catch(ignore);
    const onAbort = (): void => {
      controller.abort(Object.freeze({ __proto__: null }));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let entered = false;
    let decided: FailureCategory | undefined;
    let refusedStatus: number | undefined;
    let phase: 'request' | 'body' = 'request';
    try {
      timer = setTimeout(() => {
        controller.abort(deadline);
      }, limits.totalMs);
      listen(signal, onAbort);
      await enter(controller.signal);
      entered = true;
      const headers: Record<string, string> = {
        accept: 'application/json',
        'accept-encoding': 'identity',
        'user-agent': userAgent,
      };
      if (authorization !== undefined) {
        headers.authorization = `${authorization.scheme} ${revealSecret(authorization.token)}`;
      }
      if (body !== undefined) headers['content-type'] = 'application/json';
      const pending = dispatcher.request({
        origin,
        path,
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal: controller.signal,
      });
      let answer: Dispatcher.ResponseData;
      try {
        answer = await Promise.race([pending, stopped]);
      } catch (error) {
        // An answer that comes after the abort is dropped unread.
        void pending.then((late) => {
          drop(late.body);
        }, ignore);
        throw error;
      }
      phase = 'body';
      // An answer the transport does not take is dropped before the
      // error, so that its connection does not stay busy in the pool.
      const refuse = (category: FailureCategory): never => {
        decided = category;
        drop(answer.body);
        throw new HttpTransportError(category);
      };
      const status = answer.statusCode;
      if (status >= 300 && status < 400) refuse('redirect');
      if (!purpose.answers(status)) {
        // Only a status the log takes; ChurchTools and a model refuse
        // one beyond 599, which no line can name.
        if (status <= 599) refusedStatus = status;
        refuse('status');
      }
      const kept = keepKnownHeaders(answer.headers);
      if (!kept.ok) return refuse('encoding');
      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const chunk of answer.body as AsyncIterable<Uint8Array>) {
        total += chunk.byteLength;
        if (total > max) refuse('too_large');
        chunks.push(chunk);
      }
      const read = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        read.set(chunk, offset);
        offset += chunk.byteLength;
      }
      logger.info('http_response', {
        durationMs: duration(),
        method,
        status,
        ...purpose.fields,
      });
      return Object.freeze({
        __proto__: null,
        status,
        headers: kept.headers,
        body: read,
      });
    } catch (error) {
      throw fail(
        decided ??
          categoriseFailure(error, {
            phase,
            deadline,
            callerAborted: hasAborted(signal),
          }),
        refusedStatus,
      );
    } finally {
      clearTimeout(timer);
      unlisten(signal, onAbort);
      if (entered) leave();
    }
  };
  return send;
};

/**
 * Builds a transport to ChurchTools on a dispatcher. The dispatcher is the
 * agent from {@link createAgent} or, for tests, a MockAgent; either way
 * every call goes through the same checks.
 *
 * @param dispatcher - Sends the requests to the origin.
 * @param settings - Origin, token, logger, clock and limits.
 * @returns The transport, frozen. It holds the dispatcher and the token
 *   only in its closures.
 * @example
 * ```ts
 * const transport = createTransport(createAgent(transportLimits), settings);
 * ```
 */
export function createTransport(
  dispatcher: Dispatcher,
  settings: TransportSettings,
): HttpTransport {
  const send = createSend(
    dispatcher,
    settings,
    churchToolsPurpose(settings.token),
  );
  return Object.freeze({
    get: (url: URL, options: HttpRequestOptions) => send('GET', url, options),
    post: (url: URL, options: HttpWriteOptions) => send('POST', url, options),
    put: (url: URL, options: HttpWriteOptions) => send('PUT', url, options),
    patch: (url: URL, options: HttpWriteOptions) => send('PATCH', url, options),
    delete: (url: URL, options: HttpRequestOptions) =>
      send('DELETE', url, options),
    close: async (): Promise<void> => {
      await dispatcher.close();
    },
    destroy: async (): Promise<void> => {
      await dispatcher.destroy();
    },
  });
}

/**
 * Builds a transport to the endpoint of a model on a dispatcher (ADR
 * 0033). It sends only a POST with a JSON body to the one path of its
 * settings, with the key in a header of the scheme Bearer, through the
 * same checks as the transport to ChurchTools. Any other path, a query and
 * any other method are refused before a socket opens.
 *
 * @param dispatcher - Sends the requests to the origin.
 * @param settings - Origin, path, key, logger, clock and limits.
 * @returns The transport, frozen. It holds the dispatcher and the key only
 *   in its closures.
 * @example
 * ```ts
 * const transport = createModelTransport(
 *   createAgent(modelTransportLimits),
 *   settings,
 * );
 * ```
 */
export function createModelTransport(
  dispatcher: Dispatcher,
  settings: ModelTransportSettings,
): ModelTransport {
  const { origin, path } = settings;
  const send = createSend(
    dispatcher,
    settings,
    Object.freeze({
      authorization: Object.freeze({ scheme: 'Bearer', token: settings.token }),
      // The transport has only post, so the target alone decides: exactly
      // the path of the settings, never a query.
      allows: (_method: HttpMethod, target: string): boolean =>
        target === path && !target.includes('?'),
      answers: answersFrom200To599,
      fields: Object.freeze({ purpose: 'model' }),
    }),
  );
  // Built once from the settings; the check of every call reads a fresh
  // copy of it. A path the parser changes, such as one without a leading
  // slash, never equals the path of the settings, so every call is
  // refused.
  const endpoint = new URL(path, origin);
  return Object.freeze({
    post: (options: HttpWriteOptions) => send('POST', endpoint, options),
    close: async (): Promise<void> => {
      await dispatcher.close();
    },
    destroy: async (): Promise<void> => {
      await dispatcher.destroy();
    },
  });
}

/**
 * Builds the transport to the ping of the runner on a dispatcher (ADR
 * 0009, ADR 0035). It sends only a POST without body and without
 * Authorization header to the path of its settings, for a failure to that
 * path with `/fail`, through the same checks as the other transports. Any
 * other path, a query, a body and any other method are refused before a
 * socket opens. A 3xx is `redirect`, any other answer outside 2xx the
 * failure `status`.
 *
 * @param dispatcher - Sends the requests to the origin.
 * @param settings - Origin, path, User-Agent, logger, clock and limits.
 * @returns The transport, frozen. It holds the dispatcher and the address
 *   only in its closures.
 * @example
 * ```ts
 * const transport = createPingTransport(
 *   createAgent(pingTransportLimits),
 *   settings,
 * );
 * await transport.ping('success', { signal });
 * ```
 */
export function createPingTransport(
  dispatcher: Dispatcher,
  settings: PingTransportSettings,
): PingTransport {
  const { origin, path, limits } = settings;
  const failPath = `${path}/fail`;
  const send = createSend(
    dispatcher,
    settings,
    Object.freeze({
      authorization: undefined,
      // Only a POST, to exactly one of the two paths, never with a query.
      allows: (method: HttpMethod, target: string): boolean =>
        method === 'POST' &&
        (target === path || target === failPath) &&
        !target.includes('?'),
      // Healthchecks answers a ping it took with 200; any other status,
      // such as 404 for an unknown check or 429, means it did not count.
      answers: (status: number): boolean => status >= 200 && status <= 299,
      fields: Object.freeze({ purpose: 'ping' }),
    }),
  );
  // Built once from the settings; the check of every call reads a fresh
  // copy of each.
  const targets: Readonly<Record<PingKind, URL>> = Object.freeze({
    success: new URL(path, origin),
    fail: new URL(failPath, origin),
  });
  return Object.freeze({
    ping: async (kind: PingKind, options: PingOptions): Promise<void> => {
      const target = kind === 'fail' ? targets.fail : targets.success;
      await send('POST', target, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        maxResponseBytes: limits.maxResponseBytes,
      });
    },
    close: async (): Promise<void> => {
      await dispatcher.close();
    },
    destroy: async (): Promise<void> => {
      await dispatcher.destroy();
    },
  });
}

/**
 * Builds the transport to the sign-in service of the OAuth mode on a
 * dispatcher (ADR 0074). It sends only a GET without body, query and
 * Authorization header to one of the paths of its settings, through the
 * same checks as the other transports, and takes only an answer 2xx. Any
 * other path and any other method are refused before a socket opens, a
 * 3xx is `redirect`, any other answer outside 2xx the failure `status`.
 *
 * @param dispatcher - Sends the requests to the origin.
 * @param settings - Origin, paths, User-Agent, logger, clock and limits.
 * @returns The transport, frozen. It holds the dispatcher only in its
 *   closures.
 * @example
 * ```ts
 * const transport = createOAuthTransport(
 *   createAgent(oauthTransportLimits),
 *   settings,
 * );
 * const answer = await transport.get('/.well-known/openid-configuration');
 * ```
 */
export function createOAuthTransport(
  dispatcher: Dispatcher,
  settings: OAuthTransportSettings,
): OAuthTransport {
  const { origin, limits } = settings;
  const paths: readonly string[] = Object.freeze([...settings.paths]);
  const send = createSend(
    dispatcher,
    settings,
    Object.freeze({
      authorization: undefined,
      // The transport has only get, so the target alone decides: exactly
      // one of the paths, which hold no query.
      allows: (_method: HttpMethod, target: string): boolean =>
        paths.includes(target),
      // The metadata and the keys come with 200; any other status means
      // that the place holds none (ADR 0074).
      answers: (status: number): boolean => status >= 200 && status <= 299,
      fields: Object.freeze({ purpose: 'oauth' }),
    }),
  );
  // Built once from the settings; the check of every call reads a fresh
  // copy of each. A path it was not built for goes to the root of the
  // origin, which no list of paths the composition root checked holds, so
  // that the check refuses it before a socket opens.
  const targets: ReadonlyMap<string, URL> = new Map(
    paths.map((path) => [path, new URL(path, origin)]),
  );
  const unknown = new URL(origin);
  return Object.freeze({
    get: (path: string, options: OAuthRequestOptions = {}) =>
      send('GET', targets.get(path) ?? unknown, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        maxResponseBytes: limits.maxResponseBytes,
      }),
    close: async (): Promise<void> => {
      await dispatcher.close();
    },
    destroy: async (): Promise<void> => {
      await dispatcher.destroy();
    },
  });
}
