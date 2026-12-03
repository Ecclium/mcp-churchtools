import { describe, expect, it } from 'vitest';

import {
  difference,
  loopSummary,
  parseBenchArgs,
  percentileOf,
  phasesOf,
  resolutionMs,
  summarize,
  thresholdMs,
  toolCallsOf,
  usage,
  verdictOf,
} from '../../scripts/bench/stats.mts';

// The arithmetic of the measurement under load (ADR 0073). The measurement
// itself binds a port and runs outside CI; its helpers run here.

describe('the arguments of the measurement', () => {
  it('takes the defaults of the measurement with 20 clients', () => {
    expect(parseBenchArgs([])).toEqual({
      ok: true,
      options: {
        clients: 20,
        taktSeconds: 30,
        grenzeSeconds: 30,
        dauerlastCalls: 100,
        delayMs: 100,
      },
    });
  });

  it('takes whole numbers within their bounds', () => {
    expect(
      parseBenchArgs([
        '--clients',
        '3',
        '--takt',
        '5',
        '--grenze',
        '6',
        '--aufrufe',
        '7',
        '--verzoegerung',
        '20',
      ]),
    ).toEqual({
      ok: true,
      options: {
        clients: 3,
        taktSeconds: 5,
        grenzeSeconds: 6,
        dauerlastCalls: 7,
        delayMs: 20,
      },
    });
  });

  it.each([
    [['--clients', '0']],
    [['--clients', '101']],
    [['--clients', '2.5']],
    [['--clients', '07']],
    [['--clients', '3e1']],
    [['--takt', '-1']],
    [['--aufrufe', '1001']],
    [['--unbekannt', '1']],
    [['frei']],
  ])('refuses %j with the usage', (argv) => {
    expect(parseBenchArgs(argv)).toEqual({ ok: false, message: usage });
  });
});

describe('the phases', () => {
  it('rest, stay under the throttle, send at the rate limit of a token, then call without a pause', () => {
    const parsed = parseBenchArgs([]);
    if (!parsed.ok) throw new Error('the defaults are invalid');
    expect(phasesOf(parsed.options)).toEqual([
      { name: 'ruhe', kind: 'idle', durationMs: 5000 },
      { name: 'takt', kind: 'paced', intervalMs: 3000, durationMs: 30_000 },
      // 120 requests per minute and token, the default rate limit.
      { name: 'grenze', kind: 'paced', intervalMs: 500, durationMs: 30_000 },
      { name: 'dauerlast', kind: 'closed', calls: 100 },
    ]);
  });
});

describe('the percentiles', () => {
  it('take the nearest rank', () => {
    const sorted = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentileOf(sorted, 50)).toBe(50);
    expect(percentileOf(sorted, 99)).toBe(99);
    expect(percentileOf(sorted, 100)).toBe(100);
    expect(percentileOf([7], 99)).toBe(7);
    expect(percentileOf([], 50)).toBeUndefined();
  });

  it('sum up durations in any order, to a tenth of a millisecond', () => {
    expect(summarize([5.04, 1, 3.26])).toEqual({
      anzahl: 3,
      p50: 3.3,
      p95: 5,
      p99: 5,
      max: 5,
    });
    expect(summarize([])).toEqual({
      anzahl: 0,
      p50: null,
      p95: null,
      p99: null,
      max: null,
    });
  });

  it('read the histogram of the event loop in milliseconds, with its resolution', () => {
    const histogram = {
      percentile: (percent: number) =>
        percent === 50 ? 11_040_000 : 47_960_000,
      max: 61_000_000,
      count: 2900,
    };
    expect(loopSummary(histogram)).toEqual({
      messpunkte: 2900,
      p50: 11,
      p99: 48,
      max: 61,
      aufloesung: resolutionMs,
    });
    expect(
      loopSummary({ percentile: () => Number.NaN, max: 0, count: 0 }),
    ).toEqual({
      messpunkte: 0,
      p50: null,
      p99: null,
      max: null,
      aufloesung: resolutionMs,
    });
  });
});

describe('the counters of /metrics', () => {
  const text = [
    '# HELP ecclium_http_tool_calls_total Aufrufe von Tools je Ergebnis.',
    '# TYPE ecclium_http_tool_calls_total counter',
    'ecclium_http_tool_calls_total{result="ok"} 12',
    'ecclium_http_tool_calls_total{result="rate_limited"} 40',
    'ecclium_http_tool_calls_total{result="policy_denied"} 0',
    'ecclium_http_requests_total{status="200"} 52',
    '',
  ].join('\n');

  it('reads the calls of tools per result and nothing else', () => {
    expect(toolCallsOf(text)).toEqual({
      ok: 12,
      rate_limited: 40,
      policy_denied: 0,
    });
  });

  it('gives the difference of a phase without zeros', () => {
    expect(difference({ ok: 2, rate_limited: 40 }, toolCallsOf(text))).toEqual({
      ok: 10,
    });
  });
});

describe('the verdict', () => {
  it('passes at the threshold and fails above it or with a broken check', () => {
    expect(verdictOf(thresholdMs, true)).toBe(0);
    expect(verdictOf(12.3, true)).toBe(0);
    expect(verdictOf(thresholdMs + 0.1, true)).toBe(1);
    expect(verdictOf(12.3, false)).toBe(1);
    expect(verdictOf(null, true)).toBe(1);
  });
});
