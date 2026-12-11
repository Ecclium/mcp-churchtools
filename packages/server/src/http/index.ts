/**
 * MCP over HTTP: the entry of the place ingress of the server (ADR 0073),
 * the subpath ./http of the package. The place is the only code that
 * imports hono and the Hono adapter of the MCP SDK, and the only code that
 * listens on a port, with createServer of node:http.
 *
 * - `createHttpApp` builds the application: checks of `Host` and `Origin`,
 *   the sign-in, the checks of the body and the handler of the SDK.
 * - `listenHttp` builds it and binds it with the bridge of node:http, its
 *   limits and the rule for the address.
 * - `parseAllowedHosts` reads the list of hosts a request may name.
 * - `createHttpRateLimits` builds the counters of the rate limit, which
 *   the composition root hands to the application (ADR 0073).
 * - `createHttpReadiness` builds the readiness that `/readyz` asks, over a
 *   probe the composition root builds (ADR 0073).
 * - `createHttpMetrics` builds the counters of the process and their text
 *   in the format of Prometheus, which `listenHttp` serves on a port of
 *   its own when the operator sets one (ADR 0073).
 * - `resourceMetadataPath` is the path of the metadata of the protected
 *   resource, which the application serves in the OAuth mode from the
 *   option `oauth` (RFC 9728, ADR 0074).
 *
 * It hands out only functions and types of its own folder, never the
 * mount, the handler or an object of the SDK, of Hono or of node:http.
 *
 * @packageDocumentation
 */
export {
  createHttpApp,
  type HttpApp,
  type HttpAppOptions,
  type HttpConnection,
  type HttpRefusedSignIn,
  healthPath,
  mcpPath,
  readyPath,
} from './app.js';
export { maxHttpBodyBytes, maxHttpBodyDepth } from './body.js';
export {
  type AllowedHost,
  type AllowedHostsResult,
  loopbackHosts,
  parseAllowedHost,
  parseAllowedHosts,
} from './hosts.js';
export {
  HttpBindError,
  type HttpBindReason,
  type HttpBindTarget,
  type HttpLimits,
  type HttpListener,
  type HttpListenOptions,
  httpLimits,
  listenHttp,
  maxHttpHeaderBytes,
} from './listen.js';
export {
  createHttpRateLimits,
  type HttpRateLimitOptions,
  type HttpRateLimits,
  isHttpRateLimits,
  maxRateKeys,
  maxUnsignedLinesPerMinute,
  type RateCount,
  rateWindowMs,
} from './rate-limit.js';
export {
  type AuthLineOutcome,
  authLineOutcomes,
  createHttpMetrics,
  type HttpMetrics,
  httpMetricNames,
  type HttpMetricsOptions,
  isHttpMetrics,
  keyFetchOutcomes,
  metricStatuses,
  metricsContentType,
  type RateLimitKind,
  rateLimitKinds,
  type ToolCallResult,
  toolCallResults,
} from './metrics.js';
export {
  createMetricsApp,
  type MetricsAppOptions,
  metricsPath,
} from './metrics-app.js';
export {
  type HttpOAuthResource,
  resourceMetadataPath,
} from './resource-metadata.js';
export {
  createHttpReadiness,
  type HttpReadiness,
  type HttpReadinessOptions,
  isHttpReadiness,
  readinessDeadlineMs,
  readinessWindowMs,
} from './readiness.js';
