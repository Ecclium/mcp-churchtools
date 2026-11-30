/**
 * The lines of the type `auth` for failed sign-ins over HTTP (ADR 0074):
 * one line per refusal that counts against the address of a client, at
 * most {@link maxAuthLinesPerMinute} per minute in the process, so that
 * failed sign-ins from many addresses cannot grow the audit without a
 * bound. The place ingress hands each refusal to the function the
 * composition root builds here, and never imports the audit itself
 * (ADR 0073).
 *
 * A line names the tenant `default`, the one tenant of the free core, the
 * actor `bearer:<name>` when the check found the entry of the token and
 * only its days did not hold, else `unauthenticated`, and the reason from
 * the fixed list. Never an address, never a token, never a value of the
 * request.
 *
 * The counter of the lines is one of the named exceptions of ADR 0073 for
 * state beyond a request (ADR 0051): the composition root builds it once
 * per process, it holds only a time and two counts, and a restart resets
 * it.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import type { Clock, Logger } from '@ecclium/mcp-churchtools-plugin-api';

import { isBearerTokenName } from '../bearer/token.js';
import {
  isFailedSignIn,
  isSignInRefusal,
  namesToken,
  type SignInRefusal,
} from '../identity/refusals.js';
import { defaultTenantId } from '../tenant/tenant-id.js';
import { unauthenticatedActorId } from './schema.js';
import type { AuditSink } from './sink.js';

/** The most lines of the type `auth` the process writes in a minute. */
export const maxAuthLinesPerMinute = 60;

// The length of a window, one minute, as for the rate limit (ADR 0073).
const windowMs = 60_000;

// The highest count of dropped lines, so that the count stays a safe whole
// number in a process that runs for years.
const maxDropped = Number.MAX_SAFE_INTEGER;

// The event when a window is full, once per window and without a field.
const limitedEvent = 'audit_auth_lines_limited';

/** A refused sign-in as the place ingress reports it. */
export interface SignInRefusalReport {
  /** The reason from the fixed list. */
  readonly reason: SignInRefusal;
  /**
   * The name of the token, only for `expired` and `not_yet_valid`, whose
   * check found its entry.
   */
  readonly name?: string;
}

/**
 * What became of a refusal: its line went to the sink, the sink did not
 * take it, the window of the minute was full, or the reason gives no line.
 */
export type SignInAuditOutcome = 'recorded' | 'failed' | 'limited' | 'skipped';

/** The audit of the failed sign-ins of one process. */
export interface SignInAudit {
  /**
   * Writes the line of one refused sign-in, if its reason counts and the
   * window of the minute has room. It never throws.
   *
   * @param refusal - The reason and, for a token whose entry was found,
   *   its name.
   * @returns What became of it.
   */
  readonly record: (refusal: SignInRefusalReport) => SignInAuditOutcome;
  /**
   * How many lines the limit left out since the start, for the metrics.
   *
   * @returns The count.
   */
  readonly dropped: () => number;
}

/** What {@link createSignInAudit} needs. */
export interface SignInAuditOptions {
  /** The one audit sink of the process, over its audit file. */
  readonly audit: Pick<AuditSink, 'record'>;
  /** The clock of the composition root. */
  readonly clock: Clock;
  /** Receives `audit_auth_lines_limited` once per full window. */
  readonly logger: Logger;
}

// An own data property of a plain object, never through a getter or a
// proxy, so that reading a report runs no code of the caller.
const ownData = (object: unknown, key: string): unknown => {
  if (typeof object !== 'object' || object === null || isProxy(object)) {
    return undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && 'value' in descriptor
    ? (descriptor.value as unknown)
    : undefined;
};

// The actor of a failed sign-in: the name of the token only when the check
// found its entry and the name has the form of one, so that no other text
// ever reaches the line (ADR 0074).
const actorIdOf = (reason: SignInRefusal, name: unknown): string =>
  namesToken(reason) && isBearerTokenName(name)
    ? `bearer:${name}`
    : unauthenticatedActorId;

/**
 * Builds the audit of the failed sign-ins of a process. Each refusal that
 * counts against the address of a client (`form`, `checksum`, `unknown`,
 * `expired`, `not_yet_valid`) gives one line, as long as the window of a
 * minute that began with its first line holds fewer than
 * {@link maxAuthLinesPerMinute}; past that it gives none, counts it in
 * `dropped` and writes `audit_auth_lines_limited` once per window. Any
 * other reason gives no line. A clock that throws or gives no finite
 * number keeps the last time it gave, so that no window ends; one that
 * runs back starts a new window, as with the rate limit.
 *
 * @param options - The audit sink, the clock and the logger.
 * @returns The audit, frozen. It holds the state of its window.
 * @throws {TypeError} When the sink has no `record`, the clock no `now` or
 *   the logger is no object.
 * @example
 * ```ts
 * const signIns = createSignInAudit({ audit, clock, logger });
 * signIns.record({ reason: 'expired', name: 'claude-code-office' });
 * ```
 */
export function createSignInAudit(options: SignInAuditOptions): SignInAudit {
  const { audit, clock, logger } = options as Partial<SignInAuditOptions>;
  // The logger is checked as an object only: a method of a logger is only
  // ever called, so that the check of the log lines sees every event.
  if (
    typeof audit?.record !== 'function' ||
    typeof clock?.now !== 'function' ||
    typeof logger !== 'object' ||
    (logger as unknown) === null
  ) {
    throw new TypeError(
      'The audit of failed sign-ins needs an audit sink, a clock and a logger.',
    );
  }
  let last = 0;
  let windowStart: number | undefined;
  let lines = 0;
  let told = false;
  let dropped = 0;

  const now = (): number => {
    try {
      const time = clock.now();
      if (Number.isFinite(time)) last = time;
    } catch {
      // The last time stays, and no window ends.
    }
    return last;
  };

  // Whether the window has room for one more line, after it opens a new
  // window when the current one is over or the clock ran back before it.
  const room = (): boolean => {
    const time = now();
    if (
      windowStart === undefined ||
      time < windowStart ||
      time - windowStart >= windowMs
    ) {
      windowStart = time;
      lines = 0;
      told = false;
    }
    if (lines < maxAuthLinesPerMinute) {
      lines += 1;
      return true;
    }
    dropped = Math.min(dropped + 1, maxDropped);
    if (!told) {
      told = true;
      try {
        logger.warn(limitedEvent);
      } catch {
        // The count does not depend on the log.
      }
    }
    return false;
  };

  const record = (refusal: SignInRefusalReport): SignInAuditOutcome => {
    const reason = ownData(refusal, 'reason');
    if (!isSignInRefusal(reason) || !isFailedSignIn(reason)) return 'skipped';
    if (!room()) return 'limited';
    try {
      const recorded = audit.record({
        type: 'auth',
        tenantId: defaultTenantId,
        actor: {
          kind: 'user',
          id: actorIdOf(reason, ownData(refusal, 'name')),
        },
        mode: 'interactive',
        outcome: 'denied',
        errorCode: 'auth',
        authReason: reason,
        objectRefs: [],
        // A refused sign-in runs no action that lasts.
        durationMs: 0,
      });
      // Only true counts, as for every caller of the sink.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-boolean-literal-compare -- see above
      return recorded === true ? 'recorded' : 'failed';
    } catch {
      return 'failed';
    }
  };

  return Object.freeze({
    __proto__: null,
    record,
    dropped: () => dropped,
  });
}
