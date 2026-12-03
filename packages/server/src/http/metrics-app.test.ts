import type { LogFields, Logger } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import { parseAllowedHosts } from './hosts.js';
import { createHttpMetrics, metricsContentType } from './metrics.js';
import { createMetricsApp, metricsPath } from './metrics-app.js';
import { createHttpReadiness } from './readiness.js';

// The port for the metrics in process (ADR 0073): Host checked like the
// port for MCP, Origin refused, /metrics only with GET and HEAD, and a
// request for the metrics asks nothing and counts nothing.

interface Logged {
  readonly level: string;
  readonly event: string;
  readonly fields: LogFields | undefined;
}

const recordingLogger = (events: Logged[]): Logger => {
  const level =
    (name: string) =>
    (event: string, fields?: LogFields): void => {
      events.push({ level: name, event, fields });
    };
  return {
    debug: level('debug'),
    info: level('info'),
    warn: level('warn'),
    error: level('error'),
  };
};

const port = 9464;

const setup = (allowedHosts?: string) => {
  const events: Logged[] = [];
  const metrics = createHttpMetrics();
  let probes = 0;
  const readiness = createHttpReadiness({
    probe: () => {
      probes += 1;
      return Promise.resolve(true);
    },
    clock: { now: () => 0 },
    logger: recordingLogger([]),
  });
  const parsed =
    allowedHosts === undefined ? undefined : parseAllowedHosts(allowedHosts);
  const app = createMetricsApp({
    metrics,
    readiness,
    logger: recordingLogger(events),
    ...(parsed?.ok === true ? { allowedHosts: parsed.hosts } : {}),
  });
  const ask = (
    path = metricsPath,
    method = 'GET',
    headers: Readonly<Record<string, string>> = {},
    connection: { readonly localPort: number } | undefined = {
      localPort: port,
    },
  ): Promise<Response> =>
    app.fetch(
      new Request(`http://ingress.invalid${path}`, {
        method,
        headers: { host: `127.0.0.1:${String(port)}`, ...headers },
      }),
      connection,
    );
  return { app, ask, events, metrics, readiness, probes: () => probes };
};

describe('the port for the metrics', () => {
  it('gives the text of the counters for GET and HEAD, without asking ChurchTools or counting itself', async () => {
    const { ask, metrics, probes } = setup();
    metrics.countAnswer(401);
    const answer = await ask();
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe(metricsContentType);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const text = await answer.text();
    expect(text).toBe(metrics.render(undefined));
    expect(text).toMatch(/^ecclium_http_requests_total\{status="401"\} 1$/m);
    expect(text).toMatch(/^ecclium_http_requests_total\{status="200"\} 0$/m);
    const head = await ask(metricsPath, 'HEAD');
    expect(head.status).toBe(200);
    expect(probes()).toBe(0);
  });

  it('shows the last answer of the readiness, once there is one', async () => {
    const { ask, readiness } = setup();
    expect(await (await ask()).text()).not.toMatch(/^ecclium_http_ready /m);
    await readiness.check();
    expect(await (await ask()).text()).toMatch(/^ecclium_http_ready 1$/m);
  });

  it('refuses a foreign Host, a Host with another port and any Origin with 403', async () => {
    const { ask, events } = setup();
    const answers = [
      await ask(metricsPath, 'GET', { host: 'evil.example' }),
      await ask(metricsPath, 'GET', { host: '127.0.0.1:8765' }),
      await ask(metricsPath, 'GET', {
        origin: `http://127.0.0.1:${String(port)}`,
      }),
      await ask(metricsPath, 'GET', { origin: 'null' }),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([
      403, 403, 403, 403,
    ]);
    expect(await answers[0]?.text()).not.toContain('evil.example');
    expect(events.map((event) => event.event)).toEqual([
      'http_host_refused',
      'http_host_refused',
      'http_origin_refused',
      'http_origin_refused',
    ]);
    expect(events.every((event) => event.fields === undefined)).toBe(true);
  });

  it('fails closed without the port of the connection and without a list', async () => {
    const { app } = setup();
    const answer = await app.fetch(
      new Request(`http://ingress.invalid${metricsPath}`, {
        headers: { host: `127.0.0.1:${String(port)}` },
      }),
    );
    expect(answer.status).toBe(403);
  });

  it('takes the names of its own list, and then no name of loopback', async () => {
    const { ask } = setup('ecclium:9464');
    expect(
      (await ask(metricsPath, 'GET', { host: 'ecclium:9464' })).status,
    ).toBe(200);
    expect((await ask()).status).toBe(403);
  });

  it('answers every other path and method with 404', async () => {
    const { ask } = setup();
    const statuses = [];
    for (const [path, method] of [
      ['/metrics/', 'GET'],
      ['/METRICS', 'GET'],
      ['/mcp', 'GET'],
      ['/healthz', 'GET'],
      [metricsPath, 'POST'],
      [metricsPath, 'DELETE'],
      [metricsPath, 'OPTIONS'],
    ] as const) {
      const answer = await ask(path, method);
      statuses.push(answer.status);
      expect(await answer.text()).toBe('');
    }
    expect(statuses).toEqual([404, 404, 404, 404, 404, 404, 404]);
  });

  it('answers 500 when the counters fail, and closes without waiting', async () => {
    const events: Logged[] = [];
    const app = createMetricsApp({
      metrics: {
        ...createHttpMetrics(),
        render: () => {
          throw new Error('no text');
        },
      },
      readiness: createHttpReadiness({
        probe: () => Promise.resolve(true),
        clock: { now: () => 0 },
        logger: recordingLogger([]),
      }),
      logger: recordingLogger(events),
    });
    const answer = await app.fetch(
      new Request(`http://ingress.invalid${metricsPath}`, {
        headers: { host: `127.0.0.1:${String(port)}` },
      }),
      { localPort: port },
    );
    expect(answer.status).toBe(500);
    expect(events.map((event) => event.event)).toEqual(['http_internal_error']);
    await expect(app.close()).resolves.toBeUndefined();
  });

  it('cannot be built without counters, readiness or with an empty list of hosts', () => {
    const logger = recordingLogger([]);
    const metrics = createHttpMetrics();
    const readiness = createHttpReadiness({
      probe: () => Promise.resolve(true),
      clock: { now: () => 0 },
      logger,
    });
    for (const options of [
      { readiness, logger },
      { metrics, logger },
      { metrics, readiness, logger, allowedHosts: [] },
    ]) {
      expect(() =>
        createMetricsApp(
          options as unknown as Parameters<typeof createMetricsApp>[0],
        ),
      ).toThrow(TypeError);
    }
  });
});
