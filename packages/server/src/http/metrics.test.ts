import { signInRefusals } from '@ecclium/mcp-churchtools-core';
import { errorCodes } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import {
  authLineOutcomes,
  createHttpMetrics,
  httpMetricNames,
  isHttpMetrics,
  keyFetchOutcomes,
  metricStatuses,
  rateLimitKinds,
  toolCallResults,
} from './metrics.js';

// The counters of the server over HTTP and their text (ADR 0073): closed
// sets of labels, every value written also with 0, values outside a list
// not counted, and a text that Prometheus reads. Each rule has a case that
// would fail without it.

// The text of fresh counters, without the sample of the readiness.
const fresh = [
  '# HELP ecclium_http_requests_total Antworten des Servers über HTTP auf dem Port für MCP seit dem Start, je Status; ein Status ausserhalb der Liste zählt als other.',
  '# TYPE ecclium_http_requests_total counter',
  'ecclium_http_requests_total{status="200"} 0',
  'ecclium_http_requests_total{status="202"} 0',
  'ecclium_http_requests_total{status="400"} 0',
  'ecclium_http_requests_total{status="401"} 0',
  'ecclium_http_requests_total{status="403"} 0',
  'ecclium_http_requests_total{status="404"} 0',
  'ecclium_http_requests_total{status="405"} 0',
  'ecclium_http_requests_total{status="406"} 0',
  'ecclium_http_requests_total{status="408"} 0',
  'ecclium_http_requests_total{status="413"} 0',
  'ecclium_http_requests_total{status="415"} 0',
  'ecclium_http_requests_total{status="429"} 0',
  'ecclium_http_requests_total{status="431"} 0',
  'ecclium_http_requests_total{status="500"} 0',
  'ecclium_http_requests_total{status="503"} 0',
  'ecclium_http_requests_total{status="other"} 0',
  '# HELP ecclium_http_sign_ins_refused_total Abgewiesene Anmeldungen über HTTP seit dem Start, je Grund, auch die über der Grenze einer Adresse.',
  '# TYPE ecclium_http_sign_ins_refused_total counter',
  'ecclium_http_sign_ins_refused_total{reason="missing"} 0',
  'ecclium_http_sign_ins_refused_total{reason="scheme"} 0',
  'ecclium_http_sign_ins_refused_total{reason="form"} 0',
  'ecclium_http_sign_ins_refused_total{reason="checksum"} 0',
  'ecclium_http_sign_ins_refused_total{reason="unknown"} 0',
  'ecclium_http_sign_ins_refused_total{reason="expired"} 0',
  'ecclium_http_sign_ins_refused_total{reason="not_yet_valid"} 0',
  'ecclium_http_sign_ins_refused_total{reason="algorithm"} 0',
  'ecclium_http_sign_ins_refused_total{reason="type"} 0',
  'ecclium_http_sign_ins_refused_total{reason="key"} 0',
  'ecclium_http_sign_ins_refused_total{reason="signature"} 0',
  'ecclium_http_sign_ins_refused_total{reason="issuer"} 0',
  'ecclium_http_sign_ins_refused_total{reason="audience"} 0',
  'ecclium_http_sign_ins_refused_total{reason="subject"} 0',
  'ecclium_http_sign_ins_refused_total{reason="scope"} 0',
  'ecclium_http_sign_ins_refused_total{reason="jwt_expired"} 0',
  'ecclium_http_sign_ins_refused_total{reason="keys"} 0',
  'ecclium_http_sign_ins_refused_total{reason="tokens_file"} 0',
  'ecclium_http_sign_ins_refused_total{reason="failed"} 0',
  '# HELP ecclium_http_rate_limited_total Antworten 429 seit dem Start, je Grenze: requests für Anfragen je Token, sign_ins für Fehlversuche je Adresse.',
  '# TYPE ecclium_http_rate_limited_total counter',
  'ecclium_http_rate_limited_total{limit="requests"} 0',
  'ecclium_http_rate_limited_total{limit="sign_ins"} 0',
  '# HELP ecclium_http_auth_lines_total Zeilen vom Typ auth seit dem Start: recorded im Audit, failed von der Senke nicht angenommen, limited über der Grenze je Minute weggelassen.',
  '# TYPE ecclium_http_auth_lines_total counter',
  'ecclium_http_auth_lines_total{outcome="recorded"} 0',
  'ecclium_http_auth_lines_total{outcome="failed"} 0',
  'ecclium_http_auth_lines_total{outcome="limited"} 0',
  '# HELP ecclium_http_oauth_key_fetches_total Abrufe der Schlüssel des Anmeldediensts im OAuth-Modus seit dem Start, je Ausgang: fetched mit einem Satz, den der Server benutzen kann, failed sonst; ohne OAuth-Modus bleiben beide bei 0.',
  '# TYPE ecclium_http_oauth_key_fetches_total counter',
  'ecclium_http_oauth_key_fetches_total{outcome="fetched"} 0',
  'ecclium_http_oauth_key_fetches_total{outcome="failed"} 0',
  '# HELP ecclium_http_tool_calls_total Aufrufe von Tools über HTTP seit dem Start, je Ergebnis: ok, question für einen Schreibvorgang, der auf eine Antwort wartet, sonst der Fehlercode.',
  '# TYPE ecclium_http_tool_calls_total counter',
  'ecclium_http_tool_calls_total{result="ok"} 0',
  'ecclium_http_tool_calls_total{result="question"} 0',
  'ecclium_http_tool_calls_total{result="config"} 0',
  'ecclium_http_tool_calls_total{result="auth"} 0',
  'ecclium_http_tool_calls_total{result="permission"} 0',
  'ecclium_http_tool_calls_total{result="not_found"} 0',
  'ecclium_http_tool_calls_total{result="validation"} 0',
  'ecclium_http_tool_calls_total{result="conflict"} 0',
  'ecclium_http_tool_calls_total{result="rate_limited"} 0',
  'ecclium_http_tool_calls_total{result="upstream"} 0',
  'ecclium_http_tool_calls_total{result="network"} 0',
  'ecclium_http_tool_calls_total{result="policy_denied"} 0',
  'ecclium_http_tool_calls_total{result="confirmation_required"} 0',
  'ecclium_http_tool_calls_total{result="license_required"} 0',
  'ecclium_http_tool_calls_total{result="internal"} 0',
  '# HELP ecclium_http_audit_lines_lost_total Zeilen des Audits seit dem Start, die nicht ganz in die Audit-Datei kamen; jede Zahl über 0 verlangt einen Blick auf Platte und Rechte des Zustandsordners.',
  '# TYPE ecclium_http_audit_lines_lost_total counter',
  'ecclium_http_audit_lines_lost_total 0',
  '# HELP ecclium_http_ready Ob ChurchTools bei der letzten Frage von /readyz für das Konto des Servers antwortete: 1 ja, 0 nein; ohne Wert, solange niemand fragte.',
  '# TYPE ecclium_http_ready gauge',
];

const textOf = (sampleOfReady: readonly string[] = []): string =>
  `${[...fresh, ...sampleOfReady].join('\n')}\n`;

describe('the text of the counters', () => {
  it('writes every counter with every label, also with 0, byte for byte', () => {
    expect(createHttpMetrics().render(undefined)).toBe(textOf());
  });

  it('writes the readiness only once it is known', () => {
    const metrics = createHttpMetrics();
    expect(metrics.render(undefined)).not.toMatch(/^ecclium_http_ready /m);
    expect(metrics.render(true)).toBe(textOf(['ecclium_http_ready 1']));
    expect(metrics.render(false)).toBe(textOf(['ecclium_http_ready 0']));
  });

  it('has the form Prometheus reads: help and type before the samples, one sample per line', () => {
    const lines = createHttpMetrics().render(true).slice(0, -1).split('\n');
    const declared = new Set<string>();
    for (const line of lines) {
      const help = /^# HELP ([a-z_]+) [^\n\\]+$/.exec(line);
      const type = /^# TYPE ([a-z_]+) (counter|gauge)$/.exec(line);
      const sample = /^([a-z_]+)(\{[a-z_]+="[a-z0-9_]+"\})? (\d+)$/.exec(line);
      if (help !== null) continue;
      if (type !== null) {
        declared.add(type[1] ?? '');
        continue;
      }
      expect(sample, line).not.toBeNull();
      expect(declared, line).toContain(sample?.[1]);
    }
    expect([...declared].sort()).toEqual(Object.values(httpMetricNames).sort());
    for (const name of declared) {
      expect(name.endsWith('_total')).toBe(name !== httpMetricNames.ready);
    }
  });

  it('takes its labels from the lists of the code', () => {
    expect(toolCallResults).toEqual(['ok', 'question', ...errorCodes]);
    const text = createHttpMetrics().render(undefined);
    const labels = (name: string, label: string): string[] =>
      [
        ...text.matchAll(
          new RegExp(`^${name}\\{${label}="([a-z0-9_]+)"\\}`, 'gm'),
        ),
      ].map((match) => match[1] ?? '');
    expect(labels(httpMetricNames.requests, 'status')).toEqual([
      ...metricStatuses,
    ]);
    expect(labels(httpMetricNames.signIns, 'reason')).toEqual([
      ...signInRefusals,
    ]);
    expect(labels(httpMetricNames.limited, 'limit')).toEqual([
      ...rateLimitKinds,
    ]);
    expect(labels(httpMetricNames.authLines, 'outcome')).toEqual([
      ...authLineOutcomes,
    ]);
    expect(labels(httpMetricNames.keyFetches, 'outcome')).toEqual([
      ...keyFetchOutcomes,
    ]);
    expect(labels(httpMetricNames.toolCalls, 'result')).toEqual([
      ...toolCallResults,
    ]);
  });
});

describe('counting', () => {
  const sample = (
    text: string,
    name: string,
    label: string,
    value: string,
  ): number =>
    Number(
      new RegExp(`^${name}\\{${label}="${value}"\\} (\\d+)$`, 'm').exec(
        text,
      )?.[1],
    );

  it('counts each kind of event under its own label', () => {
    const metrics = createHttpMetrics();
    metrics.countAnswer(200);
    metrics.countAnswer(200);
    metrics.countAnswer(503);
    metrics.countRefusedSignIn('expired');
    metrics.countLimited('sign_ins');
    metrics.countAuthLine('limited');
    metrics.countKeyFetch('fetched');
    metrics.countKeyFetch('failed');
    metrics.countKeyFetch('failed');
    metrics.countToolCall('question');
    metrics.countToolCall('policy_denied');
    const text = metrics.render(undefined);
    expect(sample(text, httpMetricNames.requests, 'status', '200')).toBe(2);
    expect(sample(text, httpMetricNames.requests, 'status', '503')).toBe(1);
    expect(sample(text, httpMetricNames.signIns, 'reason', 'expired')).toBe(1);
    expect(sample(text, httpMetricNames.limited, 'limit', 'sign_ins')).toBe(1);
    expect(sample(text, httpMetricNames.authLines, 'outcome', 'limited')).toBe(
      1,
    );
    expect(sample(text, httpMetricNames.keyFetches, 'outcome', 'fetched')).toBe(
      1,
    );
    expect(sample(text, httpMetricNames.keyFetches, 'outcome', 'failed')).toBe(
      2,
    );
    expect(sample(text, httpMetricNames.toolCalls, 'result', 'question')).toBe(
      1,
    );
    expect(
      sample(text, httpMetricNames.toolCalls, 'result', 'policy_denied'),
    ).toBe(1);
    expect(sample(text, httpMetricNames.toolCalls, 'result', 'ok')).toBe(0);
  });

  it('counts a status outside the list, or no whole number, as other', () => {
    const metrics = createHttpMetrics();
    for (const status of [418, 299, 200.5, Number.NaN, -1])
      metrics.countAnswer(status);
    const text = metrics.render(undefined);
    expect(sample(text, httpMetricNames.requests, 'status', 'other')).toBe(5);
    expect(sample(text, httpMetricNames.requests, 'status', '200')).toBe(0);
  });

  it('leaves out any other value outside its list and never throws', () => {
    const metrics = createHttpMetrics();
    const unknown = ['token-name', '192.0.2.1', '', '__proto__', 'constructor'];
    for (const value of [...unknown, undefined, null, 7, {}]) {
      expect(() => {
        metrics.countRefusedSignIn(value as never);
        metrics.countLimited(value as never);
        metrics.countAuthLine(value as never);
        metrics.countKeyFetch(value as never);
        metrics.countToolCall(value as never);
      }).not.toThrow();
    }
    const text = metrics.render(undefined);
    expect(text).toBe(textOf());
    for (const value of unknown.filter((item) => item !== '')) {
      expect(text).not.toContain(value);
    }
  });

  it('stops each counter at its highest count', () => {
    const metrics = createHttpMetrics({ maxCount: 2 });
    for (let count = 0; count < 5; count += 1) metrics.countAnswer(401);
    expect(
      sample(
        metrics.render(undefined),
        httpMetricNames.requests,
        'status',
        '401',
      ),
    ).toBe(2);
  });

  it('refuses a highest count that is no whole number from 1', () => {
    for (const maxCount of [0, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(() => createHttpMetrics({ maxCount })).toThrow(TypeError);
    }
  });

  it('reads the lost lines of the audit file at each render, and shows 0 for a count it cannot take', () => {
    const lost = { count: 0 };
    const metrics = createHttpMetrics({
      maxCount: 5,
      auditLinesLost: () => lost.count,
    });
    const line = (): string | undefined =>
      metrics
        .render(undefined)
        .split('\n')
        .find((entry) =>
          entry.startsWith(`${httpMetricNames.auditLinesLost} `),
        );
    expect(line()).toBe('ecclium_http_audit_lines_lost_total 0');
    lost.count = 3;
    expect(line()).toBe('ecclium_http_audit_lines_lost_total 3');
    lost.count = 9;
    expect(line()).toBe('ecclium_http_audit_lines_lost_total 5');
    for (const count of [-1, 1.5, Number.NaN]) {
      lost.count = count;
      expect(line()).toBe('ecclium_http_audit_lines_lost_total 0');
    }
    const throwing = createHttpMetrics({
      auditLinesLost: () => {
        throw new Error('gone');
      },
    });
    expect(throwing.render(undefined)).toBe(textOf());
  });

  it('keeps the counts of two processes apart', () => {
    const a = createHttpMetrics();
    const b = createHttpMetrics();
    a.countAnswer(200);
    expect(b.render(undefined)).toBe(textOf());
  });

  it('knows its own form', () => {
    expect(isHttpMetrics(createHttpMetrics())).toBe(true);
    expect(isHttpMetrics({ countAnswer: () => undefined })).toBe(false);
    expect(isHttpMetrics(null)).toBe(false);
    expect(isHttpMetrics('metrics')).toBe(false);
  });
});
