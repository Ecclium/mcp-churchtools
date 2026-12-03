/**
 * The readiness of the server over HTTP (ADR 0073): whether ChurchTools
 * answers for the account of the server, as `/readyz` tells it. The probe
 * is a function the composition root builds over the pipeline, so that it
 * goes through the one client of the instance and its throttle (ADR 0057);
 * the place ingress never sees the transport.
 *
 * - At most one probe per window of {@link readinessWindowMs}, counted from
 *   the start of the probe. Every check in the window gets the answer of
 *   that probe, also a check that comes while it still runs. A failure is
 *   kept as long as a success, so that a broken instance is not asked more
 *   often than a working one (T20 of the threat model).
 * - Only `true` from the probe counts as ready. A probe that throws,
 *   rejects, gives anything else or takes longer than its deadline counts
 *   as not ready.
 * - The probe gets a signal of its own, which only its deadline aborts,
 *   never the request that asked: a client that goes away does not end the
 *   probe that other requests wait for.
 * - Before the first check nothing asks ChurchTools.
 * - A clock that gives no finite number or throws keeps the last time it
 *   gave, so that no window ends; one that runs back before the start of
 *   the probe ends the window, as with the rate limit.
 * - A change of the state writes one fixed line, also the first answer:
 *   `http_ready` or `http_not_ready`, without a field. Why ChurchTools did
 *   not answer, the lines of the client say.
 *
 * The answer of the probe is one of the named exceptions of ADR 0073 for
 * state beyond a request (ADR 0051): the composition root builds it once
 * per process, it holds only a time and ready or not ready, and a restart
 * resets it. The free core serves one tenant, so one answer stands for it.
 *
 * @packageDocumentation
 */
import type { Clock, Logger } from '@ecclium/mcp-churchtools-plugin-api';

/** How long the answer of a probe stands, one minute (ADR 0073). */
export const readinessWindowMs = 60_000;

/** How long a probe may take before it counts as not ready. */
export const readinessDeadlineMs = 10_000;

/** The readiness of one process. */
export interface HttpReadiness {
  /**
   * Whether ChurchTools answers for the account of the server: the answer
   * of the probe of the current window, after a new probe when there is
   * none. It never rejects.
   *
   * @returns Whether the server is ready.
   */
  readonly check: () => Promise<boolean>;
  /**
   * The answer of the last probe, without a new one, for the metrics.
   *
   * @returns Ready, not ready, or undefined before the first probe ended.
   */
  readonly state: () => boolean | undefined;
}

/** What {@link createHttpReadiness} builds the readiness from. */
export interface HttpReadinessOptions {
  /**
   * Asks ChurchTools whether it answers for the account of the server. It
   * gets a signal that its deadline aborts.
   */
  readonly probe: (signal: AbortSignal) => Promise<boolean>;
  /** The clock of the composition root, in milliseconds. */
  readonly clock: Clock;
  /** Receives `http_ready` and `http_not_ready` on a change of the state. */
  readonly logger: Logger;
  /** The deadline of a probe; {@link readinessDeadlineMs} if left out. For tests. */
  readonly deadlineMs?: number;
}

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/**
 * Builds the readiness of one process, with the probe it asks at most once
 * per minute.
 *
 * @param options - The probe, the clock, the logger and, for tests, the
 *   deadline of a probe.
 * @returns The readiness, frozen. It holds the answer of its window.
 * @throws {TypeError} When the probe is no function, the clock has no
 *   `now`, the logger is no object or the deadline is no whole number
 *   from 1.
 * @example
 * ```ts
 * const readiness = createHttpReadiness({
 *   probe: (signal) => pipeline.ready(signal), clock, logger });
 * const ready = await readiness.check();
 * ```
 */
export function createHttpReadiness(
  options: HttpReadinessOptions,
): HttpReadiness {
  const { probe, clock, logger } = options as Partial<HttpReadinessOptions>;
  const deadlineMs = options.deadlineMs ?? readinessDeadlineMs;
  // The logger is checked as an object only: a method of a logger is only
  // ever called, so that the check of the log lines sees every event.
  if (
    typeof probe !== 'function' ||
    typeof (clock as Partial<Clock> | null | undefined)?.now !== 'function' ||
    typeof logger !== 'object' ||
    (logger as unknown) === null ||
    !isWhole(deadlineMs)
  ) {
    throw new TypeError(
      'The readiness needs a probe, a clock, a logger and a whole deadline.',
    );
  }
  let last = 0;
  // The start of the window of the last probe, its answer once it ended,
  // and the probe while it runs.
  let windowStart: number | undefined;
  let answer: boolean | undefined;
  let running: Promise<boolean> | undefined;

  const now = (): number => {
    try {
      const time = (clock as Clock).now();
      if (Number.isFinite(time)) last = time;
    } catch {
      // The last time stays, and no window ends.
    }
    return last;
  };

  // A changed state writes one line; the answer never depends on the log.
  const tell = (ready: boolean): void => {
    try {
      if (ready) logger.info('http_ready');
      else logger.warn('http_not_ready');
    } catch {
      // The answer does not depend on the log.
    }
  };

  // One probe with its own signal and deadline. Only true counts.
  const ask = async (): Promise<boolean> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<boolean>((resolve) => {
      const started = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, deadlineMs);
      // The deadline never holds the process open on its own.
      started.unref();
      timer = started;
    });
    try {
      const probed = (async (): Promise<boolean> => {
        const given: unknown = await probe(controller.signal);
        return given === true;
      })().catch(() => false);
      return await Promise.race([probed, expired]);
    } finally {
      clearTimeout(timer);
    }
  };

  const check = (): Promise<boolean> => {
    if (running !== undefined) return running;
    const time = now();
    if (
      windowStart !== undefined &&
      answer !== undefined &&
      time >= windowStart &&
      time - windowStart < readinessWindowMs
    ) {
      return Promise.resolve(answer);
    }
    windowStart = time;
    running = ask().then((ready) => {
      const changed = answer !== ready;
      answer = ready;
      running = undefined;
      if (changed) tell(ready);
      return ready;
    });
    return running;
  };

  return Object.freeze({
    __proto__: null,
    check,
    state: () => answer,
  });
}

/**
 * Whether a value has the form of the readiness, so that the application
 * cannot be built with something else in its place.
 *
 * @param value - Anything.
 * @returns Whether it has both functions.
 * @example
 * ```ts
 * isHttpReadiness(createHttpReadiness(options)); // true
 * ```
 */
export function isHttpReadiness(value: unknown): value is HttpReadiness {
  if (typeof value !== 'object' || value === null) return false;
  const { check, state } = value as Readonly<Record<string, unknown>>;
  return typeof check === 'function' && typeof state === 'function';
}
