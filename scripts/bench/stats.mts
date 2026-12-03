/**
 * The arithmetic of the measurement under load (ADR 0073): the arguments,
 * the phases, the percentiles, the summary of the histogram of the event
 * loop, the counters of `/metrics` and the verdict. Pure functions only,
 * without files, network or the packages of the workspace, so that a test
 * checks them without a build.
 *
 * @packageDocumentation
 */
import { parseArgs } from 'node:util';

/** The highest 99th percentile of the delay of the event loop, in ms. */
export const thresholdMs = 100;

/** The resolution of the histogram of the event loop, in ms. */
export const resolutionMs = 10;

/** What a run measures, from the command line. */
export interface BenchOptions {
  /** How many clients call at once, each with a token of its own. */
  readonly clients: number;
  /** How long the phase `takt` lasts, in seconds. */
  readonly taktSeconds: number;
  /** How long the phase `grenze` lasts, in seconds. */
  readonly grenzeSeconds: number;
  /** How many calls each client makes in the phase `dauerlast`. */
  readonly dauerlastCalls: number;
  /** How long the stand-in of ChurchTools waits before it answers, in ms. */
  readonly delayMs: number;
}

/** One phase of the run. */
export type Phase =
  | {
      readonly name: 'ruhe';
      readonly kind: 'idle';
      readonly durationMs: number;
    }
  | {
      readonly name: 'takt' | 'grenze';
      readonly kind: 'paced';
      /** The time between two calls of one client, in ms. */
      readonly intervalMs: number;
      readonly durationMs: number;
    }
  | {
      readonly name: 'dauerlast';
      readonly kind: 'closed';
      /** The calls of each client, one after the other without a pause. */
      readonly calls: number;
    };

/** The result of reading the arguments. */
export type ArgsResult =
  | { readonly ok: true; readonly options: BenchOptions }
  | { readonly ok: false; readonly message: string };

/** The usage, for a wrong call. */
export const usage =
  'Aufruf: node scripts/bench/http-load.mts [--clients 20] [--takt 30] [--grenze 30] [--aufrufe 100] [--verzoegerung 100]';

// A whole number within its bounds, given as digits only.
const wholeIn = (
  text: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number | undefined => {
  if (text === undefined) return fallback;
  if (!/^[1-9]\d{0,5}$/v.test(text)) return undefined;
  const value = Number(text);
  return value >= min && value <= max ? value : undefined;
};

/**
 * Reads the arguments of the command line.
 *
 * @param argv - The arguments after the name of the script.
 * @returns The options, or the sentence that says what is wrong.
 * @example
 * ```ts
 * parseBenchArgs(['--clients', '5']);
 * // { ok: true, options: { clients: 5, taktSeconds: 30, … } }
 * ```
 */
export function parseBenchArgs(argv: readonly string[]): ArgsResult {
  let values: Readonly<Record<string, string | boolean | undefined>>;
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        clients: { type: 'string' },
        takt: { type: 'string' },
        grenze: { type: 'string' },
        aufrufe: { type: 'string' },
        verzoegerung: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch {
    return { ok: false, message: usage };
  }
  const text = (name: string): string | undefined => {
    const value = values[name];
    return typeof value === 'string' ? value : undefined;
  };
  const clients = wholeIn(text('clients'), 20, 1, 100);
  const taktSeconds = wholeIn(text('takt'), 30, 1, 600);
  const grenzeSeconds = wholeIn(text('grenze'), 30, 1, 600);
  const dauerlastCalls = wholeIn(text('aufrufe'), 100, 1, 1000);
  const delayMs = wholeIn(text('verzoegerung'), 100, 1, 10_000);
  if (
    clients === undefined ||
    taktSeconds === undefined ||
    grenzeSeconds === undefined ||
    dauerlastCalls === undefined ||
    delayMs === undefined
  ) {
    return { ok: false, message: usage };
  }
  return {
    ok: true,
    options: { clients, taktSeconds, grenzeSeconds, dauerlastCalls, delayMs },
  };
}

/**
 * The phases of a run, in their order. `takt` stays under the throttle to
 * ChurchTools, so that most calls get a result; `grenze` sends what a token
 * may with the default rate limit of 120 requests per minute; `dauerlast`
 * calls without a pause and is only possible with raised limits.
 *
 * @param options - What the run measures.
 * @returns The phases.
 * @example
 * ```ts
 * phasesOf(options).map((phase) => phase.name);
 * // ['ruhe', 'takt', 'grenze', 'dauerlast']
 * ```
 */
export function phasesOf(options: BenchOptions): readonly Phase[] {
  return [
    { name: 'ruhe', kind: 'idle', durationMs: 5000 },
    {
      name: 'takt',
      kind: 'paced',
      intervalMs: 3000,
      durationMs: options.taktSeconds * 1000,
    },
    {
      name: 'grenze',
      kind: 'paced',
      intervalMs: 500,
      durationMs: options.grenzeSeconds * 1000,
    },
    { name: 'dauerlast', kind: 'closed', calls: options.dauerlastCalls },
  ];
}

/** Percentiles of a list of durations, in ms with one decimal. */
export interface Summary {
  readonly anzahl: number;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly p99: number | null;
  readonly max: number | null;
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

/**
 * The value at a percentile of a sorted list, by the nearest rank.
 *
 * @param sorted - The values, sorted from the lowest.
 * @param percent - The percentile, from 0 to 100.
 * @returns The value, or undefined for an empty list.
 * @example
 * ```ts
 * percentileOf([1, 2, 3, 4], 50); // 2
 * ```
 */
export function percentileOf(
  sorted: readonly number[],
  percent: number,
): number | undefined {
  if (sorted.length === 0) return undefined;
  const rank = Math.max(1, Math.ceil((percent / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

/**
 * Sums up a list of durations.
 *
 * @param values - Durations in ms, in any order.
 * @returns Count, 50th, 95th and 99th percentile and maximum.
 * @example
 * ```ts
 * summarize([5, 1, 3]); // { anzahl: 3, p50: 3, p95: 5, p99: 5, max: 5 }
 * ```
 */
export function summarize(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (percent: number): number | null => {
    const value = percentileOf(sorted, percent);
    return value === undefined ? null : tenth(value);
  };
  return {
    anzahl: sorted.length,
    p50: at(50),
    p95: at(95),
    p99: at(99),
    max: at(100),
  };
}

/** What the measurement reads of a histogram of `perf_hooks`, in ns. */
export interface LoopHistogram {
  percentile(percent: number): number;
  readonly max: number;
  readonly count: number;
}

/** The delay of the event loop, in ms with one decimal. */
export interface LoopSummary {
  readonly messpunkte: number;
  readonly p50: number | null;
  readonly p99: number | null;
  readonly max: number | null;
  /** The resolution, which each value contains (ADR 0073). */
  readonly aufloesung: number;
}

/**
 * Sums up the histogram of the event loop. Its values contain the
 * resolution: at rest they lie a little above it.
 *
 * @param histogram - The histogram after the phase.
 * @returns Points, 50th and 99th percentile and maximum, in ms.
 * @example
 * ```ts
 * loopSummary(histogram).p99; // 12.3
 * ```
 */
export function loopSummary(histogram: LoopHistogram): LoopSummary {
  const ms = (ns: number): number | null =>
    histogram.count === 0 || !Number.isFinite(ns) ? null : tenth(ns / 1e6);
  return {
    messpunkte: histogram.count,
    p50: ms(histogram.percentile(50)),
    p99: ms(histogram.percentile(99)),
    max: ms(histogram.max),
    aufloesung: resolutionMs,
  };
}

/**
 * Reads the calls of tools per result from the text of `/metrics`.
 *
 * @param text - The answer of `/metrics`.
 * @returns The count per result, such as `ok` or `rate_limited`.
 * @example
 * ```ts
 * toolCallsOf('ecclium_http_tool_calls_total{result="ok"} 3\n');
 * // { ok: 3 }
 * ```
 */
export function toolCallsOf(text: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const line of text.split('\n')) {
    const match =
      /^ecclium_http_tool_calls_total\{result="([a-z_]+)"\} (\d+)$/v.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      counts[match[1]] = Number(match[2]);
    }
  }
  return counts;
}

/**
 * The difference of two readings of the counters, without zeros.
 *
 * @param before - The counters before the phase.
 * @param after - The counters after the phase.
 * @returns The count per result in the phase.
 * @example
 * ```ts
 * difference({ ok: 1 }, { ok: 4, rate_limited: 0 }); // { ok: 3 }
 * ```
 */
export function difference(
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, value] of Object.entries(after)) {
    const delta = value - (before[name] ?? 0);
    if (delta !== 0) result[name] = delta;
  }
  return result;
}

/**
 * The exit code of a run: 0 when the deciding phase stays at or under the
 * threshold and every check of the run holds, 1 otherwise.
 *
 * @param decisiveP99 - The 99th percentile of the deciding phase, in ms.
 * @param checksHold - Whether chain, counters and results agree.
 * @returns 0 or 1.
 * @example
 * ```ts
 * verdictOf(42.1, true); // 0
 * ```
 */
export function verdictOf(
  decisiveP99: number | null,
  checksHold: boolean,
): 0 | 1 {
  return checksHold && decisiveP99 !== null && decisiveP99 <= thresholdMs
    ? 0
    : 1;
}
