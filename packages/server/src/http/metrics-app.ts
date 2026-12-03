/**
 * The answers of the port for the metrics of the server over HTTP (ADR
 * 0073): `GET` and `HEAD` of `/metrics` give the text of the counters, in
 * the format of Prometheus, without a sign-in. The port is off until the
 * operator sets it, binds to loopback by default and hands out only
 * numbers per kind of event.
 *
 * Against DNS rebinding it checks `Host` as the port for MCP does: the
 * names of loopback with its port, or the list of hosts the operator set
 * for it. A request with `Origin` comes from a browser, which no
 * monitoring is; it gets 403. Every other path and method ends with 404.
 * A request for the metrics asks nothing, also not ChurchTools, and does
 * not count itself.
 *
 * @packageDocumentation
 */
import type { Logger } from '@ecclium/mcp-churchtools-plugin-api';

import type { HttpApp, HttpConnection } from './app.js';
import {
  type AllowedHost,
  hostAllowed,
  listedHosts,
  loopbackHosts,
} from './hosts.js';
import {
  type HttpMetrics,
  isHttpMetrics,
  metricsContentType,
} from './metrics.js';
import { type HttpReadiness, isHttpReadiness } from './readiness.js';

/** The one path of the port for the metrics. */
export const metricsPath = '/metrics';

/** What the port for the metrics answers from. */
export interface MetricsAppOptions {
  /** The counters of the process. */
  readonly metrics: HttpMetrics;
  /** The readiness of the process, whose last answer the text shows. */
  readonly readiness: HttpReadiness;
  /**
   * The hosts a request may name in `Host`, read with `parseAllowedHosts`;
   * left out, only the names of loopback with the port of the connection.
   */
  readonly allowedHosts?: readonly AllowedHost[];
  /** Receives the fixed events of a refused request. */
  readonly logger: Logger;
}

const noStore = Object.freeze({ 'cache-control': 'no-store' });

const refused = (sentence: string): Response =>
  new Response(`${sentence}\n`, {
    status: 403,
    headers: { ...noStore, 'content-type': 'text/plain; charset=utf-8' },
  });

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

/**
 * Builds the answers of the port for the metrics.
 *
 * @param options - The counters, the readiness, the hosts and the logger.
 * @returns The application of the port, frozen: `fetch` and `close`.
 * @throws {TypeError} When the counters or the readiness have another form,
 *   or the list of hosts is empty or holds an entry of another form.
 * @example
 * ```ts
 * const app = createMetricsApp({ metrics, readiness, logger });
 * const answer = await app.fetch(request, { localPort: 9464 });
 * ```
 */
export function createMetricsApp(options: MetricsAppOptions): HttpApp {
  const { metrics, readiness, logger } = options;
  if (!isHttpMetrics(metrics) || !isHttpReadiness(readiness)) {
    throw new TypeError(
      'The port for the metrics needs the counters and the readiness.',
    );
  }
  const listed = listedHosts(options.allowedHosts);
  // A failing logger never changes an answer (ADR 0054).
  const warn = (event: 'http_host_refused' | 'http_origin_refused'): void => {
    try {
      logger.warn(event);
    } catch {
      // The answer does not depend on the log.
    }
  };

  const fetch = (
    request: Request,
    connection?: HttpConnection,
  ): Promise<Response> => {
    try {
      const port = portOf(connection);
      // Without a list and without the port of the connection, no Host
      // matches, and the check fails closed.
      const hosts =
        listed ??
        (port === undefined ? Object.freeze([]) : loopbackHosts(port));
      if (!hostAllowed(request.headers.get('host'), hosts)) {
        warn('http_host_refused');
        return Promise.resolve(
          refused('This port does not answer for this host.'),
        );
      }
      if (request.headers.get('origin') !== null) {
        warn('http_origin_refused');
        return Promise.resolve(
          refused('This port does not answer requests from a browser.'),
        );
      }
      const { pathname } = new URL(request.url);
      if (
        pathname !== metricsPath ||
        (request.method !== 'GET' && request.method !== 'HEAD')
      ) {
        return Promise.resolve(
          new Response(null, { status: 404, headers: noStore }),
        );
      }
      return Promise.resolve(
        new Response(metrics.render(readiness.state()), {
          status: 200,
          headers: { ...noStore, 'content-type': metricsContentType },
        }),
      );
    } catch {
      try {
        logger.error('http_internal_error');
      } catch {
        // The answer does not depend on the log.
      }
      return Promise.resolve(
        new Response(null, { status: 500, headers: noStore }),
      );
    }
  };

  return Object.freeze({
    __proto__: null,
    fetch,
    close: () => Promise.resolve(),
  });
}
