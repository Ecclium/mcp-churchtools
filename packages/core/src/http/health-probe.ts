/**
 * The check behind the healthcheck of a container with the server over
 * HTTP (ADR 0038): one `GET /healthz` to the address the server binds, on
 * the same machine, with the `Host` the server takes, without proxy,
 * without TLS and without a token. The server itself stays as it is: its
 * checks of `Host` and `Origin` against DNS rebinding (ADR 0073) see an
 * ordinary request with an allowed host.
 *
 * Why here: this folder is the only place of core that opens connections
 * (ADR 0022). The target is never a name, only the IP address the
 * configuration binds, so no lookup and no list of hosts is involved.
 *
 * @packageDocumentation
 */
import { isIP } from 'node:net';

import { buildConnector, Client } from 'undici';

import { transportLimits } from './transport.js';

/**
 * What the check found. `no_connection`: nothing took the connection in
 * time, such as a port nobody listens on. `no_answer`: the connection
 * stood, but no whole answer came in time or it broke. `status`: the
 * server answered with another status than 200, such as 403 for a `Host`
 * outside its list.
 */
export type HealthProbe =
  | { readonly healthy: true }
  | {
      readonly healthy: false;
      readonly reason: 'no_connection' | 'no_answer';
    }
  | {
      readonly healthy: false;
      readonly reason: 'status';
      /** The status of the answer, 100 to 599. */
      readonly status: number;
    };

/** What the check is made with. */
export interface HealthProbeOptions {
  /** The address to connect to, an IP address written out. */
  readonly address: string;
  /** The port of the server, 1 to 65535. */
  readonly port: number;
  /**
   * The value of `Host`, an entry of the list of the server as it stands:
   * printable ASCII without a space.
   */
  readonly host: string;
}

/** The limits of the check, for tests. */
export interface HealthProbeLimits {
  /** How long the connection may take. */
  readonly connectMs: number;
  /** How long the answer may take once connected, head and body each. */
  readonly answerMs: number;
}

/**
 * The limits of the check: one second for a connection on the same
 * machine, one and a half for the head and again for the body of the
 * answer. Together they stay below the timeout of the healthcheck in the
 * image, so that the check ends with its own verdict.
 */
export const healthProbeLimits: HealthProbeLimits = Object.freeze({
  connectMs: 1000,
  answerMs: 1500,
});

/** The path the check asks, the one of the server over HTTP. */
export const healthProbePath = '/healthz';

// The largest body read: the server answers with a fixed word. The probe
// stops reading a longer one there.
const healthProbeMaxBytes = 1024;

// The form of a value of Host the server can match: printable ASCII
// without a space, at most a name of 253 characters with a port.
const hostPattern = /^[\x21-\x7e]{1,260}$/;

const isPort = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= 65_535;

/**
 * Asks the server once for `/healthz` and closes the connection again.
 *
 * @param options - The address, the port and the value of `Host`.
 * @param limits - The limits, for tests.
 * @returns Whether the server answered 200, else why not. It never throws
 *   for an answer or a failure of the network.
 * @throws {TypeError} When the address is no IP address written out, the
 *   port lies outside 1 to 65535 or the host is no printable ASCII, before
 *   a socket opens.
 * @example
 * ```ts
 * const probe = await probeHealth({ address: '127.0.0.1', port: 8765, host: '127.0.0.1:8765' });
 * if (!probe.healthy) report(probe.reason);
 * ```
 */
export async function probeHealth(
  options: HealthProbeOptions,
  limits: HealthProbeLimits = healthProbeLimits,
): Promise<HealthProbe> {
  const { address, port, host } = options;
  if (
    typeof address !== 'string' ||
    isIP(address) === 0 ||
    !isPort(port) ||
    typeof host !== 'string' ||
    !hostPattern.test(host)
  ) {
    throw new TypeError('The target of the check must be checked.');
  }
  const origin = `http://${isIP(address) === 6 ? `[${address}]` : address}:${String(port)}`;
  const state = { connected: false };
  const client = new Client(origin, {
    connect: buildConnector({ timeout: limits.connectMs }),
    // As every client of core: HTTP/1.1 with the parser llhttp, whatever
    // the environment says (ADR 0056).
    allowH2: false,
    useMilo: false,
    pipelining: 1,
    headersTimeout: limits.answerMs,
    bodyTimeout: limits.answerMs,
    maxHeaderSize: transportLimits.maxHeaderBytes,
  });
  client.once('connect', () => {
    state.connected = true;
  });
  // The address as the name of the server as well. Without it undici
  // takes the name from Host and hands it to net.connect with a lookup
  // that answers the address, which reaches the same socket but passes a
  // name where only an address belongs.
  const request = {
    path: healthProbePath,
    method: 'GET' as const,
    headers: { host },
    servername: address,
  };
  try {
    const answer = await client.request(request);
    if (answer.statusCode !== 200) {
      return Object.freeze({
        healthy: false,
        reason: 'status',
        status: answer.statusCode,
      });
    }
    // The body is a fixed word and never decides, but it must come in
    // time: a server that sent the head of a 200 and then hung is not
    // healthy, and a body that breaks off or stalls past its limit throws
    // here. It is read up to the limit and dropped; a longer one is cut
    // off there, on purpose and without an error. dump() of undici would
    // settle in both cases alike.
    let read = 0;
    for await (const chunk of answer.body as AsyncIterable<Uint8Array>) {
      read += chunk.byteLength;
      if (read >= healthProbeMaxBytes) break;
    }
    return Object.freeze({ healthy: true });
  } catch {
    // The error is never looked at: a connection that stood and then
    // failed is a server that did not answer, any other failure one that
    // could not be reached.
    return Object.freeze({
      healthy: false,
      reason: state.connected ? 'no_answer' : 'no_connection',
    });
  } finally {
    // A client that fails to close leaves the result as it is.
    await Promise.allSettled([client.destroy()]);
  }
}
