/**
 * The counters of the server over HTTP and their text in the format of
 * Prometheus (ADR 0073): answers per status, refused sign-ins per reason,
 * answers 429 per limit, lines of the type `auth` per outcome, fetches of
 * the keys of the sign-in service in the OAuth mode per outcome
 * (ADR 0074), calls of tools per result, lines the audit file lost, and
 * whether ChurchTools answered `/readyz` last.
 *
 * Why own code and no library: a handful of counters with closed sets of
 * labels do not need one, and the text stays under our control, as for
 * the metrics file of the runner (ADR 0073).
 *
 * Every set of labels is closed and every value of it is written, also
 * with 0, so that a series never appears from nothing. No label carries a
 * value of a request: no name of a token, no address, no path, no name of
 * a tool. A status outside the list counts as `other`; any other value
 * outside its list is not counted, and counting never throws.
 *
 * The counters are one of the named exceptions of ADR 0073 for state
 * beyond a request (ADR 0051): the composition root builds them once per
 * process, also without a port for the metrics, they hold only numbers
 * per kind of event, and a restart resets them.
 *
 * @packageDocumentation
 */
import {
  type OAuthKeysFetchOutcome,
  type SignInRefusal,
  signInRefusals,
} from '@ecclium/mcp-churchtools-core';
import {
  type ErrorCode,
  errorCodes,
} from '@ecclium/mcp-churchtools-plugin-api';

/** The statuses the counter of answers knows; any other counts as `other`. */
export const metricStatuses = Object.freeze([
  '200',
  '202',
  '400',
  '401',
  '403',
  '404',
  '405',
  '406',
  '408',
  '413',
  '415',
  '429',
  '431',
  '500',
  '503',
  'other',
] as const);

/** The limits whose answers 429 count: per principal and per address. */
export const rateLimitKinds = Object.freeze(['requests', 'sign_ins'] as const);

/** A limit of the rate limit. */
export type RateLimitKind = (typeof rateLimitKinds)[number];

/**
 * What became of the line of a failed sign-in: in the audit, not taken by
 * the sink, or left out over the limit of a minute (ADR 0074).
 */
export const authLineOutcomes = Object.freeze([
  'recorded',
  'failed',
  'limited',
] as const);

/** What became of the line of a failed sign-in. */
export type AuthLineOutcome = (typeof authLineOutcomes)[number];

/**
 * What became of a fetch of the keys of the sign-in service in the OAuth
 * mode: a set the server may use, or none (ADR 0074).
 */
export const keyFetchOutcomes: readonly OAuthKeysFetchOutcome[] = Object.freeze(
  ['fetched', 'failed'],
);

/** The result of a call of a tool: done, a question, or its error code. */
export type ToolCallResult = 'ok' | 'question' | ErrorCode;

/** Every result of a call of a tool, in the order the text shows them. */
export const toolCallResults: readonly ToolCallResult[] = Object.freeze([
  'ok',
  'question',
  ...errorCodes,
]);

/** The names of the metrics, frozen. The page for operators names them. */
export const httpMetricNames = Object.freeze({
  requests: 'ecclium_http_requests_total',
  signIns: 'ecclium_http_sign_ins_refused_total',
  limited: 'ecclium_http_rate_limited_total',
  authLines: 'ecclium_http_auth_lines_total',
  keyFetches: 'ecclium_http_oauth_key_fetches_total',
  toolCalls: 'ecclium_http_tool_calls_total',
  auditLinesLost: 'ecclium_http_audit_lines_lost_total',
  ready: 'ecclium_http_ready',
} as const);

/** The content type of the text, version 0.0.4 of the format. */
export const metricsContentType = 'text/plain; version=0.0.4; charset=utf-8';

const helps = Object.freeze({
  requests:
    'Antworten des Servers über HTTP auf dem Port für MCP seit dem Start, je Status; ein Status ausserhalb der Liste zählt als other.',
  signIns:
    'Abgewiesene Anmeldungen über HTTP seit dem Start, je Grund, auch die über der Grenze einer Adresse.',
  limited:
    'Antworten 429 seit dem Start, je Grenze: requests für Anfragen je Token, sign_ins für Fehlversuche je Adresse.',
  authLines:
    'Zeilen vom Typ auth seit dem Start: recorded im Audit, failed von der Senke nicht angenommen, limited über der Grenze je Minute weggelassen.',
  keyFetches:
    'Abrufe der Schlüssel des Anmeldediensts im OAuth-Modus seit dem Start, je Ausgang: fetched mit einem Satz, den der Server benutzen kann, failed sonst; ohne OAuth-Modus bleiben beide bei 0.',
  toolCalls:
    'Aufrufe von Tools über HTTP seit dem Start, je Ergebnis: ok, question für einen Schreibvorgang, der auf eine Antwort wartet, sonst der Fehlercode.',
  auditLinesLost:
    'Zeilen des Audits seit dem Start, die nicht ganz in die Audit-Datei kamen; jede Zahl über 0 verlangt einen Blick auf Platte und Rechte des Zustandsordners.',
  ready:
    'Ob ChurchTools bei der letzten Frage von /readyz für das Konto des Servers antwortete: 1 ja, 0 nein; ohne Wert, solange niemand fragte.',
});

/** The counters of one process. Counting never throws. */
export interface HttpMetrics {
  /** Counts one answer on the port for MCP by its status. */
  readonly countAnswer: (status: number) => void;
  /** Counts one refused sign-in by its reason. */
  readonly countRefusedSignIn: (reason: SignInRefusal) => void;
  /** Counts one answer 429 by its limit. */
  readonly countLimited: (kind: RateLimitKind) => void;
  /** Counts what became of the line of one failed sign-in. */
  readonly countAuthLine: (outcome: AuthLineOutcome) => void;
  /**
   * Counts one fetch of the keys of the sign-in service by its outcome,
   * also the first one at the start (ADR 0074).
   */
  readonly countKeyFetch: (outcome: OAuthKeysFetchOutcome) => void;
  /** Counts one call of a tool by its result. */
  readonly countToolCall: (result: ToolCallResult) => void;
  /**
   * The text of every counter and of the readiness.
   *
   * @param ready - Whether ChurchTools answered last, or undefined before
   *   the first question.
   * @returns The text, with a line break at the end.
   */
  readonly render: (ready: boolean | undefined) => string;
}

// The highest count, so that a counter stays a safe whole number in a
// process that runs for years.
const maxCount = Number.MAX_SAFE_INTEGER;

type Family = keyof typeof helps;

/** What {@link createHttpMetrics} takes. */
export interface HttpMetricsOptions {
  /** For tests, the highest count; `Number.MAX_SAFE_INTEGER` if left out. */
  readonly maxCount?: number;
  /**
   * The lines the audit file lost since the start, read at each render, so
   * that the number is the one of the writer; 0 if left out.
   */
  readonly auditLinesLost?: () => number;
}

/**
 * Builds the counters of one process, every one at 0.
 *
 * @param options - The lines the audit file lost, and for tests the
 *   highest count.
 * @returns The counters, frozen. They hold their counts.
 * @throws {TypeError} When the highest count is no whole number from 1.
 * @example
 * ```ts
 * const metrics = createHttpMetrics();
 * metrics.countAnswer(401);
 * const text = metrics.render(readiness.state());
 * ```
 */
export function createHttpMetrics(
  options: HttpMetricsOptions = {},
): HttpMetrics {
  const highest = options.maxCount ?? maxCount;
  if (!Number.isSafeInteger(highest) || highest < 1) {
    throw new TypeError('The highest count is a whole number from 1.');
  }
  const counts = (labels: readonly string[]): Map<string, number> =>
    new Map(labels.map((label) => [label, 0]));
  const requests = counts(metricStatuses);
  const signIns = counts(signInRefusals);
  const limited = counts(rateLimitKinds);
  const authLines = counts(authLineOutcomes);
  const keyFetches = counts(keyFetchOutcomes);
  const toolCalls = counts(toolCallResults);
  // A count of the writer that is no whole number from 0, or a reader that
  // throws, shows 0: rendering never throws.
  const auditLinesLost = (): number => {
    try {
      const lost = options.auditLinesLost?.() ?? 0;
      return Number.isSafeInteger(lost) && lost > 0
        ? Math.min(lost, highest)
        : 0;
    } catch {
      return 0;
    }
  };

  // Only a label of the list counts; anything else is left out.
  const bump = (map: Map<string, number>, label: unknown): void => {
    if (typeof label !== 'string') return;
    const count = map.get(label);
    if (count !== undefined) map.set(label, Math.min(count + 1, highest));
  };

  const family = (
    key: Family,
    type: 'counter' | 'gauge',
    samples: readonly string[],
  ): readonly string[] => [
    `# HELP ${httpMetricNames[key]} ${helps[key]}`,
    `# TYPE ${httpMetricNames[key]} ${type}`,
    ...samples,
  ];
  const samplesOf = (
    key: Family,
    label: string,
    map: ReadonlyMap<string, number>,
  ): readonly string[] =>
    [...map].map(
      ([value, count]) =>
        `${httpMetricNames[key]}{${label}="${value}"} ${String(count)}`,
    );

  return Object.freeze({
    __proto__: null,
    countAnswer: (status: number) => {
      bump(
        requests,
        Number.isInteger(status) &&
          (metricStatuses as readonly string[]).includes(String(status))
          ? String(status)
          : 'other',
      );
    },
    countRefusedSignIn: (reason: SignInRefusal) => {
      bump(signIns, reason);
    },
    countLimited: (kind: RateLimitKind) => {
      bump(limited, kind);
    },
    countAuthLine: (outcome: AuthLineOutcome) => {
      bump(authLines, outcome);
    },
    countKeyFetch: (outcome: OAuthKeysFetchOutcome) => {
      bump(keyFetches, outcome);
    },
    countToolCall: (result: ToolCallResult) => {
      bump(toolCalls, result);
    },
    render: (ready: boolean | undefined) =>
      `${[
        ...family(
          'requests',
          'counter',
          samplesOf('requests', 'status', requests),
        ),
        ...family(
          'signIns',
          'counter',
          samplesOf('signIns', 'reason', signIns),
        ),
        ...family('limited', 'counter', samplesOf('limited', 'limit', limited)),
        ...family(
          'authLines',
          'counter',
          samplesOf('authLines', 'outcome', authLines),
        ),
        ...family(
          'keyFetches',
          'counter',
          samplesOf('keyFetches', 'outcome', keyFetches),
        ),
        ...family(
          'toolCalls',
          'counter',
          samplesOf('toolCalls', 'result', toolCalls),
        ),
        ...family('auditLinesLost', 'counter', [
          `${httpMetricNames.auditLinesLost} ${String(auditLinesLost())}`,
        ]),
        ...family(
          'ready',
          'gauge',
          typeof ready === 'boolean'
            ? [`${httpMetricNames.ready} ${ready ? '1' : '0'}`]
            : [],
        ),
      ].join('\n')}\n`,
  });
}

/**
 * Whether a value has the form of the counters, so that the server cannot
 * be built with something else in their place.
 *
 * @param value - Anything.
 * @returns Whether it has every function.
 * @example
 * ```ts
 * isHttpMetrics(createHttpMetrics()); // true
 * ```
 */
export function isHttpMetrics(value: unknown): value is HttpMetrics {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Readonly<Record<string, unknown>>;
  return [
    'countAnswer',
    'countRefusedSignIn',
    'countLimited',
    'countAuthLine',
    'countKeyFetch',
    'countToolCall',
    'render',
  ].every((key) => typeof record[key] === 'function');
}
