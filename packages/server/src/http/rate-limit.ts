/**
 * The rate limit of the server over HTTP (ADR 0073): how many requests a
 * signed-in principal makes and how many failed sign-ins come from one
 * address of a client, each in a fixed window of 60 seconds per key, and
 * how many log lines the process writes in a minute for requests before
 * their sign-in that no other limit bounds.
 *
 * The counters are one of the named exceptions of ADR 0073 for state
 * beyond a request (ADR 0051): the composition root builds them once per
 * process and hands them to the application, they hold only keys, counts
 * and times, no content and no credential, and a restart resets them.
 *
 * - A window starts with the first count of its key, so that the keys do
 *   not all start anew in the same second.
 * - At most `maxKeys` keys per kind live at once, 10'000 by default.
 *   Beyond that, every new key counts in one shared counter, so that many
 *   addresses cannot grow the memory of the process.
 * - Windows that are over go in the order they began: each count removes
 *   the ones at the front that are over and stops at the first that is
 *   not, without a look at every key.
 * - A clock that gives no finite number or throws keeps the last time it
 *   gave, so that nothing ends and the counts stay; one that runs back
 *   starts the window of the key anew, so that a correction of the clock
 *   locks nobody out for longer than a minute.
 *
 * @packageDocumentation
 */
import type { Clock } from '@ecclium/mcp-churchtools-plugin-api';

/** The length of a window, one minute. */
export const rateWindowMs = 60_000;

/** The most keys of one kind, before the shared counter takes over. */
export const maxRateKeys = 10_000;

/**
 * The most log lines per minute in the process for requests before their
 * sign-in that no other limit bounds: a refused `Host` or `Origin` and a
 * refused sign-in that does not count against the address of the client,
 * such as one without a token. A client without a token cannot fill the
 * disk of the log this way; the counters of the metrics still count every
 * such answer (ADR 0073).
 */
export const maxUnsignedLinesPerMinute = 60;

/** What counting one request or one failed sign-in gives. */
export interface RateCount {
  /** Whether the count lies over the limit: the answer is 429. */
  readonly limited: boolean;
  /** Whole seconds until the window of the key ends, at least 1. */
  readonly retryAfterSeconds: number;
  /**
   * Whether this is the first count over the limit in the window of its
   * key, so that a log line is written once per key and window.
   */
  readonly firstOver: boolean;
  /**
   * Whether this count opened a window of the shared counter, which takes
   * every new key while the kind holds `maxKeys` keys.
   */
  readonly sharedOpened: boolean;
}

/** The counters of the rate limit of one process. */
export interface HttpRateLimits {
  /**
   * Counts one request of a signed-in principal, such as `bearer:<name>`.
   *
   * @param principal - The key of the principal.
   * @returns Whether it lies over the requests per minute.
   */
  readonly countRequest: (principal: string) => RateCount;
  /**
   * Counts one failed sign-in from an address of a client, the key of
   * `addressKeyOf` or `unknown`.
   *
   * @param address - The key of the address.
   * @returns Whether it lies over the failed sign-ins per minute.
   */
  readonly countFailedSignIn: (address: string) => RateCount;
  /**
   * Counts one log line of a request before its sign-in that no other
   * limit bounds, for the whole process.
   *
   * @returns Whether it lies over {@link maxUnsignedLinesPerMinute}: the
   *   line is left out.
   */
  readonly countUnsignedLine: () => RateCount;
}

/** What {@link createHttpRateLimits} builds the counters from. */
export interface HttpRateLimitOptions {
  /** Requests per minute and principal, a whole number from 1. */
  readonly requestsPerMinute: number;
  /** Failed sign-ins per minute and address, a whole number from 1. */
  readonly failedSignInsPerMinute: number;
  /** The clock of the composition root, in milliseconds. */
  readonly clock: Clock;
  /** The most keys of one kind; {@link maxRateKeys} if left out. For tests. */
  readonly maxKeys?: number;
  /**
   * The log lines per minute before a sign-in;
   * {@link maxUnsignedLinesPerMinute} if left out. For tests.
   */
  readonly unsignedLinesPerMinute?: number;
}

interface Window {
  start: number;
  count: number;
  told: boolean;
}

type Counter = (key: string) => RateCount;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/**
 * One counter: windows per key in the order they began, the shared window
 * for keys without a place, and the last time the clock gave.
 *
 * @param limit - The counts a window allows.
 * @param clock - The clock.
 * @param maxKeys - The most keys with a window of their own.
 * @returns The function that counts one key.
 */
function createCounter(limit: number, clock: Clock, maxKeys: number): Counter {
  const windows = new Map<string, Window>();
  let shared: Window | undefined;
  let last = 0;

  const now = (): number => {
    try {
      const time = clock.now();
      if (Number.isFinite(time)) last = time;
    } catch {
      // The last time stays, and no window ends.
    }
    return last;
  };
  // A window is over a minute after it began, and at once when the clock
  // ran back before its start.
  const over = (window: Window, time: number): boolean =>
    time < window.start || time - window.start >= rateWindowMs;
  const opened = (time: number): Window => ({
    start: time,
    count: 0,
    told: false,
  });

  return (key) => {
    const time = now();
    // The windows that are over at the front, in the order they began.
    for (const [first, window] of windows) {
      if (!over(window, time)) break;
      windows.delete(first);
    }
    let window = windows.get(key);
    if (window !== undefined && over(window, time)) {
      windows.delete(key);
      window = undefined;
    }
    let sharedOpened = false;
    if (window === undefined) {
      if (windows.size < maxKeys) {
        window = opened(time);
        windows.set(key, window);
      } else {
        if (shared === undefined || over(shared, time)) {
          shared = opened(time);
          sharedOpened = true;
        }
        window = shared;
      }
    }
    // The count stops one over the limit, so that it never grows past
    // what a decision needs.
    window.count = Math.min(window.count + 1, limit + 1);
    const limited = window.count > limit;
    const firstOver = limited && !window.told;
    if (limited) window.told = true;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((window.start + rateWindowMs - time) / 1000),
    );
    return Object.freeze({
      limited,
      retryAfterSeconds,
      firstOver,
      sharedOpened,
    });
  };
}

/**
 * Builds the counters of the rate limit of one process, one per kind: the
 * requests per principal, the failed sign-ins per address of a client and
 * the log lines before a sign-in that no other limit bounds (ADR 0073). No
 * value turns a limit off.
 *
 * @param options - The two limits, the clock and, for tests, the most
 *   keys of one kind and the log lines before a sign-in.
 * @returns The counters, frozen.
 * @throws {TypeError} When a limit or the most keys are no whole number
 *   from 1, or the clock has no function `now`.
 * @example
 * ```ts
 * const limits = createHttpRateLimits({ requestsPerMinute: 120,
 *   failedSignInsPerMinute: 10, clock: systemClock });
 * if (limits.countFailedSignIn('192.0.2.1').limited) answer429();
 * ```
 */
export function createHttpRateLimits(
  options: HttpRateLimitOptions,
): HttpRateLimits {
  const { requestsPerMinute, failedSignInsPerMinute, clock } = options;
  const maxKeys = options.maxKeys ?? maxRateKeys;
  const unsignedLinesPerMinute =
    options.unsignedLinesPerMinute ?? maxUnsignedLinesPerMinute;
  if (
    !isWhole(requestsPerMinute) ||
    !isWhole(failedSignInsPerMinute) ||
    !isWhole(maxKeys) ||
    !isWhole(unsignedLinesPerMinute) ||
    typeof (clock as Partial<Clock> | null)?.now !== 'function'
  ) {
    throw new TypeError(
      'The rate limit needs two whole limits from 1 and a clock.',
    );
  }
  const requests = createCounter(requestsPerMinute, clock, maxKeys);
  const failures = createCounter(failedSignInsPerMinute, clock, maxKeys);
  // One key for the whole process: the budget holds however many
  // addresses send.
  const unsignedLines = createCounter(unsignedLinesPerMinute, clock, 1);
  return Object.freeze({
    __proto__: null,
    countRequest: (principal: string) => requests(principal),
    countFailedSignIn: (address: string) => failures(address),
    countUnsignedLine: () => unsignedLines('process'),
  });
}

/**
 * Whether a value has the form of the counters, so that the application
 * cannot be built with something else in their place.
 *
 * @param value - Anything.
 * @returns Whether it has all three functions.
 * @example
 * ```ts
 * isHttpRateLimits(createHttpRateLimits(options)); // true
 * ```
 */
export function isHttpRateLimits(value: unknown): value is HttpRateLimits {
  if (typeof value !== 'object' || value === null) return false;
  const { countRequest, countFailedSignIn, countUnsignedLine } =
    value as Readonly<Record<string, unknown>>;
  return (
    typeof countRequest === 'function' &&
    typeof countFailedSignIn === 'function' &&
    typeof countUnsignedLine === 'function'
  );
}
