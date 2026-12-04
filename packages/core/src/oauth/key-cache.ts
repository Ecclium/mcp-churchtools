/**
 * The cache of the keys of the sign-in service in the OAuth mode (ADR
 * 0074): the source of keys the check of a JWT asks for every token. It
 * holds one checked set of keys, read from the one path of `jwks_uri`
 * through a function the composition root builds on the transport to the
 * sign-in service, so that nothing here opens a connection. It is the
 * named exception of ADR 0073 for state over requests: the public keys of
 * the sign-in service, no content of ChurchTools and no credential, once
 * per process, and a restart forgets them.
 *
 * A set holds for at most one hour from the fetch that brought it; the
 * next request after that fetches anew, and requests at the same time wait
 * for the same fetch. A key ID the set does not know leads to a fetch only
 * when the last one began at least five minutes ago, so that no token can
 * make the server fetch more often. After a fetch that failed, no fetch
 * for 30 seconds. A fetch that fails keeps the set the server holds until
 * its hour ends; after that every token gets `keys`, which the server
 * answers with 503 so that a client keeps its sign-in and tries again
 * later.
 *
 * A clock that runs back counts as time that has passed: the set then
 * counts as old, and the one fetch at a time and the pause after a failure
 * still bound the fetches.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import type {
  Clock,
  ErrorCode,
  Logger,
} from '@ecclium/mcp-churchtools-plugin-api';

import { type FailureCategory, HttpTransportError } from '../http/index.js';
import {
  createOAuthKeySet,
  isOAuthAlgorithm,
  type OAuthAlgorithm,
  type OAuthKeySet,
  type OAuthKeysFor,
  type OAuthKeySource,
} from './keys.js';

/** How long a set of keys holds, from the start of its fetch. */
export const oauthKeysMaxAgeMs = 60 * 60 * 1000;

/** How long after the start of a fetch a key ID it does not know may lead to the next. */
export const oauthKeysRefetchMs = 5 * 60 * 1000;

/** How long after a fetch that failed no fetch begins. */
export const oauthKeysRetryMs = 30 * 1000;

/**
 * Reads the one path of `jwks_uri` and gives the body of its answer 2xx.
 * It rejects with an `HttpTransportError` for every failure, as the
 * transport to the sign-in service does.
 */
export type OAuthKeysRead = () => Promise<Uint8Array>;

/**
 * Why a fetch of the keys failed, each with the code a start ends with:
 *
 * - `unreachable` (69): the outbound path failed in the network, or the
 *   service answered outside 2xx or with a redirect;
 * - `form` (78): the answer is no JSON in UTF-8 within the limit of the
 *   transport, or no set of at most 32 keys;
 * - `none` (78): no key of the set can verify a token with a configured
 *   algorithm;
 * - `internal` (70): the outbound path refused the path, a mistake in the
 *   code, or the read or the clock failed in a way they never fail.
 */
export type OAuthKeysProblem = 'unreachable' | 'form' | 'none' | 'internal';

/** What a fetch brought: how many keys the server may use, or why none. */
export type OAuthKeysLoad =
  | { readonly ok: true; readonly size: number }
  | { readonly ok: false; readonly problem: OAuthKeysProblem };

/** What became of a fetch, for the counters of the process (ADR 0073). */
export type OAuthKeysFetchOutcome = 'fetched' | 'failed';

/** What {@link createOAuthKeyCache} needs. */
export interface OAuthKeyCacheOptions {
  /** Reads the keys from the one path of `jwks_uri`. */
  readonly read: OAuthKeysRead;
  /** The configured algorithms; the set keeps only keys for them. */
  readonly algorithms: readonly OAuthAlgorithm[];
  /** The clock for the hour of a set and the pauses between fetches. */
  readonly clock: Clock;
  /**
   * Receives `oauth_keys_fetched` with the count of the keys of a fetch
   * and `oauth_keys_not_fetched` with the code of a fetch that failed.
   */
  readonly logger: Logger;
  /**
   * Hears of every fetch and what became of it, such as the counters of
   * the process. What it throws changes nothing.
   */
  readonly onFetch?: (outcome: OAuthKeysFetchOutcome) => void;
}

/** The cache of the keys: the source for the check, and its first fetch. */
export interface OAuthKeyCache extends OAuthKeySource {
  /**
   * Fetches the keys, at the start before the port opens, so that a server
   * whose sign-in service gives no usable key does not start. It is for the
   * start only: it joins a fetch that runs, but heeds neither the five
   * minutes nor the 30 seconds that bound the fetches of `keysFor`. Its
   * promise never rejects.
   */
  readonly load: () => Promise<OAuthKeysLoad>;
}

// A set the cache holds, with the time its fetch began.
interface HeldSet {
  readonly keySet: OAuthKeySet;
  readonly fetchedAt: number;
}

// What one fetch brought, inside the cache: the set, or why there is none.
type Fetch =
  | { readonly ok: true; readonly keySet: OAuthKeySet }
  | { readonly ok: false; readonly problem: OAuthKeysProblem };

// The failures of an answer 2xx the outbound path does not take.
const unfitAnswer: readonly FailureCategory[] = Object.freeze([
  'too_large',
  'encoding',
]);

// The failures of an answer the service gave outside 2xx.
const answered: readonly FailureCategory[] = Object.freeze([
  'status',
  'redirect',
]);

// The category of a failure of the outbound path, or undefined for any
// other value. Read as own data, so that no getter or proxy answers.
const categoryOf = (error: unknown): FailureCategory | undefined => {
  // instanceof gives false for a value that is no object, and the check
  // for a proxy comes first, so that no trap runs.
  if (isProxy(error) || !(error instanceof HttpTransportError)) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(error, 'category')?.value as
    FailureCategory | undefined;
};

// Whether a span has passed since a moment: also when there was none, and
// when the clock lies before it, so that a clock that runs back counts as
// time that has passed.
const passed = (
  since: number | undefined,
  now: number,
  span: number,
): boolean => since === undefined || now < since || now - since >= span;

const noKeys: OAuthKeysFor = Object.freeze({ ok: false, reason: 'keys' });
const unknownKey: OAuthKeysFor = Object.freeze({ ok: false, reason: 'key' });
// The keys for a key ID from a set: the set for a token without one or
// with one the set knows, key for any other.
const pick = (keySet: OAuthKeySet, kid: string | undefined): OAuthKeysFor =>
  kid === undefined || keySet.knows(kid)
    ? Object.freeze({ ok: true, keySet })
    : unknownKey;

const clockFailed: OAuthKeysLoad = Object.freeze({
  ok: false,
  problem: 'internal',
});

const checkOptions = (options: OAuthKeyCacheOptions): void => {
  const { read, algorithms, clock, logger, onFetch } = options;
  if (
    typeof read !== 'function' ||
    !Array.isArray(algorithms) ||
    algorithms.length === 0 ||
    !algorithms.every(isOAuthAlgorithm) ||
    typeof (clock as Partial<Clock> | null)?.now !== 'function' ||
    // Only its form: reading a method of a logger without calling it would
    // hide a line from the check of the catalog (ADR 0054).
    typeof (logger as unknown) !== 'object' ||
    (logger as unknown) === null ||
    (onFetch !== undefined && typeof onFetch !== 'function')
  ) {
    throw new TypeError(
      'The cache of the keys needs a reader, algorithms, a clock and a logger.',
    );
  }
};

/**
 * Builds the cache of the keys of the sign-in service, once per process,
 * in the composition root (ADR 0073, ADR 0074).
 *
 * @param options - Reader, algorithms, clock, logger and, if wanted, the
 *   function that hears of each fetch.
 * @returns The cache, frozen. Neither `keysFor` nor `load` ever rejects.
 * @throws {TypeError} When an option is missing or has another form.
 * @example
 * ```ts
 * const keys = createOAuthKeyCache({
 *   read: async () => (await transport.get(keysPath)).body,
 *   algorithms: ['ES256'],
 *   clock: systemClock,
 *   logger,
 * });
 * const first = await keys.load();
 * if (!first.ok) return first.problem;
 * const check = createJwtCheck({ ...options, keys });
 * ```
 */
export function createOAuthKeyCache(
  options: OAuthKeyCacheOptions,
): OAuthKeyCache {
  checkOptions(options);
  const { read, clock, logger, onFetch } = options;
  const algorithms: readonly OAuthAlgorithm[] = Object.freeze([
    ...options.algorithms,
  ]);

  let held: HeldSet | undefined;
  let lastStartedAt: number | undefined;
  let lastFailedAt: number | undefined;
  let running: Promise<Fetch> | undefined;

  // The time of the clock, or the fallback when it fails or gives no
  // number.
  const nowOr = (fallback: number): number => {
    try {
      const now = clock.now();
      return Number.isFinite(now) ? now : fallback;
    } catch {
      return fallback;
    }
  };

  // Tells the counters, never letting them change a fetch.
  const tell = (outcome: OAuthKeysFetchOutcome): void => {
    try {
      onFetch?.(outcome);
    } catch {
      // The keys do not depend on the counters.
    }
  };

  const fetched = (keySet: OAuthKeySet, startedAt: number): Fetch => {
    held = Object.freeze({ keySet, fetchedAt: startedAt });
    try {
      logger.info('oauth_keys_fetched', { count: keySet.size });
    } catch {
      // The keys do not depend on the log.
    }
    tell('fetched');
    return Object.freeze({ ok: true, keySet });
  };

  const failed = (
    problem: OAuthKeysProblem,
    code: ErrorCode,
    startedAt: number,
  ): Fetch => {
    lastFailedAt = nowOr(startedAt);
    try {
      logger.warn('oauth_keys_not_fetched', { code });
    } catch {
      // The keys do not depend on the log.
    }
    tell('failed');
    return Object.freeze({ ok: false, problem });
  };

  // One fetch: the answer of the one path, its JSON and the checked set.
  // A set that cannot be used is a fetch that failed; the set the cache
  // holds stays until its hour ends.
  const fetchKeys = async (startedAt: number): Promise<Fetch> => {
    let body: Uint8Array;
    try {
      body = await read();
    } catch (error) {
      const category = categoryOf(error);
      if (category === undefined || category === 'refused') {
        return failed('internal', 'internal', startedAt);
      }
      if (unfitAnswer.includes(category)) {
        return failed('form', 'upstream', startedAt);
      }
      return failed(
        'unreachable',
        answered.includes(category) ? 'upstream' : 'network',
        startedAt,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(body),
      );
    } catch {
      return failed('form', 'upstream', startedAt);
    }
    const checked = createOAuthKeySet(parsed, algorithms);
    if (!checked.ok) return failed(checked.problem, 'upstream', startedAt);
    return fetched(checked.keySet, startedAt);
  };

  // The one fetch at a time: a request that needs one while it runs waits
  // for it.
  const fetchShared = (now: number): Promise<Fetch> => {
    if (running !== undefined) return running;
    lastStartedAt = now;
    const started = fetchKeys(now).finally(() => {
      running = undefined;
    });
    running = started;
    return started;
  };

  const keysFor = async (kid: string | undefined): Promise<OAuthKeysFor> => {
    const now = nowOr(Number.NaN);
    if (Number.isNaN(now)) return noKeys;
    const set = held;
    if (set !== undefined && !passed(set.fetchedAt, now, oauthKeysMaxAgeMs)) {
      if (kid === undefined || set.keySet.knows(kid)) {
        return pick(set.keySet, kid);
      }
      // A key ID the set does not know: a fetch only when the last one
      // began five minutes ago and none failed in the last 30 seconds,
      // or the one that runs. A fetch that fails leaves the set as it is.
      if (
        running === undefined &&
        (!passed(lastStartedAt, now, oauthKeysRefetchMs) ||
          !passed(lastFailedAt, now, oauthKeysRetryMs))
      ) {
        return unknownKey;
      }
      const result = await fetchShared(now);
      return pick(result.ok ? result.keySet : set.keySet, kid);
    }
    // No set, or one past its hour: a fetch, unless one failed in the last
    // 30 seconds.
    if (running === undefined && !passed(lastFailedAt, now, oauthKeysRetryMs)) {
      return noKeys;
    }
    const result = await fetchShared(now);
    return result.ok ? pick(result.keySet, kid) : noKeys;
  };

  // Nothing in keysFor and in a fetch throws: the clock, the reader, the
  // parser, the log and the counters are each caught where they are
  // called, so that neither promise rejects.
  return Object.freeze({
    keysFor,
    load: async (): Promise<OAuthKeysLoad> => {
      const now = nowOr(Number.NaN);
      if (Number.isNaN(now)) return clockFailed;
      const result = await fetchShared(now);
      return result.ok
        ? Object.freeze({ ok: true, size: result.keySet.size })
        : result;
    },
  });
}
