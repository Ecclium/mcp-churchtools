import type { Clock } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import {
  createHttpRateLimits,
  type HttpRateLimitOptions,
  isHttpRateLimits,
  maxRateKeys,
  maxUnsignedLinesPerMinute,
  rateWindowMs,
} from './rate-limit.js';

// The counters of the rate limit of the server over HTTP (ADR 0073): a
// fixed window of a minute per key, a shared counter beyond the most keys,
// and a clock that may fail or run back. Each rule has a case that would
// fail without it.

const clockAt = (start = 0): { clock: Clock; at: (time: number) => void } => {
  const state = { time: start };
  return {
    clock: { now: () => state.time },
    at: (time) => {
      state.time = time;
    },
  };
};

const limits = (
  clock: Clock,
  more: Partial<HttpRateLimitOptions> = {},
): ReturnType<typeof createHttpRateLimits> =>
  createHttpRateLimits({
    requestsPerMinute: 3,
    failedSignInsPerMinute: 2,
    clock,
    ...more,
  });

describe('the requests of a principal', () => {
  it('passes the limit, refuses the next count, and tells once', () => {
    const { clock } = clockAt();
    const counters = limits(clock);
    const counts = Array.from({ length: 6 }, () =>
      counters.countRequest('bearer:a'),
    );
    expect(counts.map((count) => count.limited)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
    expect(counts.map((count) => count.firstOver)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(counts[3]?.retryAfterSeconds).toBe(60);
  });

  it('gives the whole seconds until the window ends, at least one', () => {
    const { clock, at } = clockAt();
    const counters = limits(clock, { requestsPerMinute: 1 });
    counters.countRequest('bearer:a');
    at(500);
    expect(counters.countRequest('bearer:a').retryAfterSeconds).toBe(60);
    at(59_001);
    expect(counters.countRequest('bearer:a').retryAfterSeconds).toBe(1);
    at(59_999);
    expect(counters.countRequest('bearer:a').retryAfterSeconds).toBe(1);
  });

  it('starts a new window a minute after the first count of the key', () => {
    const { clock, at } = clockAt(1_000);
    const counters = limits(clock, { requestsPerMinute: 1 });
    expect(counters.countRequest('bearer:a').limited).toBe(false);
    at(1_000 + rateWindowMs - 1);
    expect(counters.countRequest('bearer:a').limited).toBe(true);
    at(1_000 + rateWindowMs);
    const fresh = counters.countRequest('bearer:a');
    expect(fresh.limited).toBe(false);
    // And it tells again once the new window is over its limit.
    expect(counters.countRequest('bearer:a').firstOver).toBe(true);
  });

  it('counts each principal for itself', () => {
    const { clock } = clockAt();
    const counters = limits(clock, { requestsPerMinute: 1 });
    expect(counters.countRequest('bearer:a').limited).toBe(false);
    expect(counters.countRequest('bearer:b').limited).toBe(false);
    expect(counters.countRequest('bearer:a').limited).toBe(true);
    expect(counters.countRequest('bearer:b').limited).toBe(true);
  });

  it('starts each window with its first count, not at the same second', () => {
    const { clock, at } = clockAt();
    const counters = limits(clock, { requestsPerMinute: 1 });
    counters.countRequest('bearer:a');
    at(30_000);
    counters.countRequest('bearer:b');
    at(rateWindowMs);
    expect(counters.countRequest('bearer:a').limited).toBe(false);
    expect(counters.countRequest('bearer:b').limited).toBe(true);
  });
});

describe('the failed sign-ins of an address', () => {
  it('counts apart from the requests', () => {
    const { clock } = clockAt();
    const counters = limits(clock);
    counters.countRequest('192.0.2.1');
    counters.countRequest('192.0.2.1');
    counters.countRequest('192.0.2.1');
    expect(counters.countFailedSignIn('192.0.2.1').limited).toBe(false);
    expect(counters.countFailedSignIn('192.0.2.1').limited).toBe(false);
    const third = counters.countFailedSignIn('192.0.2.1');
    expect(third).toEqual({
      limited: true,
      retryAfterSeconds: 60,
      firstOver: true,
      sharedOpened: false,
    });
    expect(Object.isFrozen(third)).toBe(true);
  });

  it('stays over the limit and tells once, however often a key counts', () => {
    const { clock } = clockAt();
    const counters = limits(clock, { failedSignInsPerMinute: 1 });
    for (let count = 0; count < 10_000; count += 1) {
      counters.countFailedSignIn('192.0.2.1');
    }
    const last = counters.countFailedSignIn('192.0.2.1');
    expect(last.limited).toBe(true);
    expect(last.firstOver).toBe(false);
  });
});

describe('the shared counter', () => {
  it('takes every new key once the kind holds the most keys', () => {
    const { clock } = clockAt();
    const counters = limits(clock, {
      failedSignInsPerMinute: 2,
      maxKeys: 2,
    });
    expect(counters.countFailedSignIn('192.0.2.1').sharedOpened).toBe(false);
    expect(counters.countFailedSignIn('192.0.2.2').sharedOpened).toBe(false);
    const third = counters.countFailedSignIn('192.0.2.3');
    expect(third).toMatchObject({ limited: false, sharedOpened: true });
    expect(counters.countFailedSignIn('192.0.2.4')).toMatchObject({
      limited: false,
      sharedOpened: false,
    });
    // The third new key is the third count of the shared counter.
    expect(counters.countFailedSignIn('192.0.2.5')).toMatchObject({
      limited: true,
      firstOver: true,
    });
    // The keys with a window of their own still count for themselves.
    expect(counters.countFailedSignIn('192.0.2.1').limited).toBe(false);
  });

  it('gives a place again once older windows are over', () => {
    const { clock, at } = clockAt();
    const counters = limits(clock, {
      failedSignInsPerMinute: 1,
      maxKeys: 1,
    });
    counters.countFailedSignIn('192.0.2.1');
    expect(counters.countFailedSignIn('192.0.2.2').sharedOpened).toBe(true);
    at(rateWindowMs);
    // The window of the first key went, so the next key has its own.
    expect(counters.countFailedSignIn('192.0.2.3')).toMatchObject({
      limited: false,
      sharedOpened: false,
    });
    // And the shared counter is full until a key has a place again.
    expect(counters.countFailedSignIn('192.0.2.4').sharedOpened).toBe(true);
  });

  it('holds 10000 keys of each kind by default', () => {
    expect(maxRateKeys).toBe(10_000);
    const { clock } = clockAt();
    const counters = limits(clock, { failedSignInsPerMinute: 1 });
    for (let key = 0; key < maxRateKeys; key += 1) {
      expect(counters.countFailedSignIn(`k${String(key)}`).sharedOpened).toBe(
        false,
      );
    }
    expect(counters.countFailedSignIn('one more').sharedOpened).toBe(true);
  });
});

describe('the log lines before a sign-in', () => {
  it('allow 60 a minute in the whole process by default, and tell once over it', () => {
    expect(maxUnsignedLinesPerMinute).toBe(60);
    const { clock, at } = clockAt();
    const counters = limits(clock);
    const counts = Array.from({ length: 62 }, () =>
      counters.countUnsignedLine(),
    );
    expect(counts.filter((count) => count.limited)).toHaveLength(2);
    expect(counts.filter((count) => count.firstOver)).toHaveLength(1);
    expect(counts[60]?.limited).toBe(true);
    at(rateWindowMs);
    expect(counters.countUnsignedLine().limited).toBe(false);
  });

  it('count apart from the requests and the failed sign-ins', () => {
    const { clock } = clockAt();
    const counters = limits(clock, { unsignedLinesPerMinute: 1 });
    counters.countUnsignedLine();
    expect(counters.countUnsignedLine().limited).toBe(true);
    expect(counters.countRequest('bearer:a').limited).toBe(false);
    expect(counters.countFailedSignIn('192.0.2.1').limited).toBe(false);
  });
});

describe('the clock of the counters', () => {
  it.each([
    [
      'throws',
      (): number => {
        throw new Error('no clock');
      },
    ],
    ['gives no number', (): number => Number.NaN],
    ['gives infinity', (): number => Number.POSITIVE_INFINITY],
  ])(
    'keeps the last time when it %s, so that nothing ends',
    (_name, broken) => {
      const state = { broken: false };
      const clock: Clock = {
        now: () => (state.broken ? broken() : 5_000),
      };
      const counters = limits(clock, { requestsPerMinute: 1 });
      expect(counters.countRequest('bearer:a').limited).toBe(false);
      state.broken = true;
      expect(counters.countRequest('bearer:a').limited).toBe(true);
      expect(counters.countRequest('bearer:a').retryAfterSeconds).toBe(60);
    },
  );

  it('counts from zero with a clock that never gave a time', () => {
    const counters = limits(
      {
        now: () => {
          throw new Error('no clock');
        },
      },
      { requestsPerMinute: 1 },
    );
    expect(counters.countRequest('bearer:a').limited).toBe(false);
    expect(counters.countRequest('bearer:a').limited).toBe(true);
  });

  it('starts the window of a key anew when the clock runs back before it, behind a window that holds', () => {
    const { clock, at } = clockAt();
    const counters = limits(clock, { requestsPerMinute: 1 });
    counters.countRequest('bearer:a');
    at(40_000);
    counters.countRequest('bearer:b');
    expect(counters.countRequest('bearer:b').limited).toBe(true);
    at(30_000);
    // The window of b began after this time: it starts anew, so that no
    // key waits longer than a minute. The one of a still holds.
    expect(counters.countRequest('bearer:b')).toMatchObject({
      limited: false,
      retryAfterSeconds: 60,
    });
    expect(counters.countRequest('bearer:a').limited).toBe(true);
  });

  it('starts the window anew when the clock runs back', () => {
    const { clock, at } = clockAt(100_000);
    const counters = limits(clock, { requestsPerMinute: 1 });
    counters.countRequest('bearer:a');
    expect(counters.countRequest('bearer:a').limited).toBe(true);
    at(50_000);
    expect(counters.countRequest('bearer:a').limited).toBe(false);
  });
});

describe('the options of the counters', () => {
  const { clock } = clockAt();
  it.each([
    ['no requests', { requestsPerMinute: 0 }],
    ['half a request', { requestsPerMinute: 1.5 }],
    ['no failed sign-ins', { failedSignInsPerMinute: 0 }],
    ['failed sign-ins as text', { failedSignInsPerMinute: '10' as never }],
    ['no keys', { maxKeys: 0 }],
    ['no lines before a sign-in', { unsignedLinesPerMinute: 0 }],
    ['no clock', { clock: undefined as never }],
    ['a clock without now', { clock: {} as never }],
  ])('refuses %s', (_name, more) => {
    expect(() => limits(clock, more)).toThrow(TypeError);
  });

  it('gives frozen counters without a prototype', () => {
    const counters = limits(clock);
    expect(Object.isFrozen(counters)).toBe(true);
    expect(Object.getPrototypeOf(counters)).toBeNull();
    expect(isHttpRateLimits(counters)).toBe(true);
  });

  it.each<readonly [string, unknown]>([
    ['null', null],
    ['a text', 'limits'],
    ['an object without the functions', {}],
    ['one function only', { countRequest: () => undefined }],
    [
      'no count of the lines before a sign-in',
      { countRequest: () => undefined, countFailedSignIn: () => undefined },
    ],
  ])('tells that %s is no counters', (_name, value) => {
    expect(isHttpRateLimits(value)).toBe(false);
  });
});
