import type {
  Clock,
  LogFields,
  Logger,
} from '@ecclium/mcp-churchtools-plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createHttpReadiness,
  type HttpReadinessOptions,
  isHttpReadiness,
  readinessDeadlineMs,
  readinessWindowMs,
} from './readiness.js';

// The readiness of the server over HTTP (ADR 0073): at most one probe of
// ChurchTools per minute, shared by every request that comes while it
// runs, a failure kept as long as a success, a deadline of its own and a
// clock that may fail or run back. Each rule has a case that would fail
// without it.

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

const clockAt = (
  start = 0,
): {
  clock: Clock;
  at: (time: number) => void;
  fail: (how: 'throw' | 'nan') => void;
} => {
  const state: { time: number; how: 'ok' | 'throw' | 'nan' } = {
    time: start,
    how: 'ok',
  };
  return {
    clock: {
      now: () => {
        if (state.how === 'throw') throw new Error('no clock');
        return state.how === 'nan' ? Number.NaN : state.time;
      },
    },
    at: (time) => {
      state.time = time;
      state.how = 'ok';
    },
    fail: (how) => {
      state.how = how;
    },
  };
};

// A probe whose answers the test sets one by one; it counts its calls and
// keeps the signal of each.
const scriptedProbe = (
  ...answers: (boolean | 'throw' | 'reject' | 'hang' | 'yes')[]
): {
  probe: (signal: AbortSignal) => Promise<boolean>;
  calls: () => number;
  signals: AbortSignal[];
} => {
  const signals: AbortSignal[] = [];
  let index = 0;
  const probe = (signal: AbortSignal): Promise<boolean> => {
    signals.push(signal);
    const answer = answers[Math.min(index, answers.length - 1)];
    index += 1;
    if (answer === 'throw') throw new Error('probe failed');
    if (answer === 'reject') return Promise.reject(new Error('rejected'));
    if (answer === 'hang') return new Promise<boolean>(() => undefined);
    // A truthy value that is not true counts as not ready.
    if (answer === 'yes') return Promise.resolve('yes' as unknown as boolean);
    return Promise.resolve(answer === true);
  };
  return { probe, calls: () => index, signals };
};

const readinessWith = (
  more: Partial<HttpReadinessOptions> & Pick<HttpReadinessOptions, 'probe'>,
  clock: Clock = clockAt().clock,
  events: Logged[] = [],
): ReturnType<typeof createHttpReadiness> =>
  createHttpReadiness({
    clock,
    logger: recordingLogger(events),
    ...more,
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('one probe per minute', () => {
  it('asks once and keeps the answer for the rest of the minute', async () => {
    const { clock, at } = clockAt(1_000);
    const { probe, calls } = scriptedProbe(true);
    const readiness = readinessWith({ probe }, clock);
    expect(await readiness.check()).toBe(true);
    at(1_000 + readinessWindowMs - 1);
    expect(await readiness.check()).toBe(true);
    expect(calls()).toBe(1);
  });

  it('asks again a minute after the probe began', async () => {
    const { clock, at } = clockAt(1_000);
    const { probe, calls } = scriptedProbe(true, false);
    const readiness = readinessWith({ probe }, clock);
    expect(await readiness.check()).toBe(true);
    at(1_000 + readinessWindowMs);
    expect(await readiness.check()).toBe(false);
    expect(calls()).toBe(2);
  });

  it('counts the minute from the start of the probe, not from its end', async () => {
    const { clock, at } = clockAt(0);
    let count = 0;
    // A probe that takes 30 seconds of the clock.
    const probe = (): Promise<boolean> => {
      count += 1;
      at(count === 1 ? 30_000 : 90_000);
      return Promise.resolve(true);
    };
    const readiness = readinessWith({ probe }, clock);
    await readiness.check();
    at(readinessWindowMs);
    await readiness.check();
    expect(count).toBe(2);
  });

  it('keeps a failure as long as a success', async () => {
    const { clock, at } = clockAt();
    const { probe, calls } = scriptedProbe(false, true);
    const readiness = readinessWith({ probe }, clock);
    expect(await readiness.check()).toBe(false);
    at(readinessWindowMs - 1);
    expect(await readiness.check()).toBe(false);
    expect(calls()).toBe(1);
  });

  it('lets every request that comes while a probe runs wait for it', async () => {
    let release: (ready: boolean) => void = () => undefined;
    let count = 0;
    const probe = (): Promise<boolean> => {
      count += 1;
      return new Promise<boolean>((resolve) => {
        release = resolve;
      });
    };
    const readiness = readinessWith({ probe });
    const waiting = [readiness.check(), readiness.check(), readiness.check()];
    release(true);
    expect(await Promise.all(waiting)).toEqual([true, true, true]);
    expect(count).toBe(1);
  });

  it('asks nothing before the first check', () => {
    const { probe, calls } = scriptedProbe(true);
    const readiness = readinessWith({ probe });
    expect(readiness.state()).toBeUndefined();
    expect(calls()).toBe(0);
  });

  it('tells the last answer', async () => {
    const { clock, at } = clockAt();
    const { probe } = scriptedProbe(true, false);
    const readiness = readinessWith({ probe }, clock);
    await readiness.check();
    expect(readiness.state()).toBe(true);
    at(readinessWindowMs);
    await readiness.check();
    expect(readiness.state()).toBe(false);
  });
});

describe('what counts as ready', () => {
  it.each([
    ['throws', 'throw'],
    ['rejects', 'reject'],
    ['gives a truthy value that is not true', 'yes'],
  ] as const)('is not ready when the probe %s', async (_name, answer) => {
    const { probe } = scriptedProbe(answer);
    expect(await readinessWith({ probe }).check()).toBe(false);
  });

  it('ends a probe that hangs after its deadline, as not ready', async () => {
    vi.useFakeTimers();
    const { probe, signals } = scriptedProbe('hang');
    const readiness = readinessWith({ probe });
    const answer = readiness.check();
    await vi.advanceTimersByTimeAsync(readinessDeadlineMs - 1);
    expect(signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toBe(false);
    expect(signals[0]?.aborted).toBe(true);
  });

  it('gives the probe a signal of its own that a fast probe never aborts', async () => {
    vi.useFakeTimers();
    const { probe, signals } = scriptedProbe(true);
    const readiness = readinessWith({ probe });
    expect(await readiness.check()).toBe(true);
    await vi.advanceTimersByTimeAsync(readinessDeadlineMs * 2);
    expect(signals[0]?.aborted).toBe(false);
  });
});

describe('a clock that fails', () => {
  it.each(['throw', 'nan'] as const)(
    'keeps the last time when the clock gives %s, so that no window ends',
    async (how) => {
      const { clock, at, fail } = clockAt(5_000);
      const { probe, calls } = scriptedProbe(true, false);
      const readiness = readinessWith({ probe }, clock);
      await readiness.check();
      at(5_000 + readinessWindowMs * 3);
      fail(how);
      expect(await readiness.check()).toBe(true);
      expect(calls()).toBe(1);
    },
  );

  it('asks again when the clock ran back before the probe', async () => {
    const { clock, at } = clockAt(100_000);
    const { probe, calls } = scriptedProbe(true, false);
    const readiness = readinessWith({ probe }, clock);
    await readiness.check();
    at(99_999);
    expect(await readiness.check()).toBe(false);
    expect(calls()).toBe(2);
  });
});

describe('the log', () => {
  it('writes a line only when the state changes, also for the first answer', async () => {
    const { clock, at } = clockAt();
    const events: Logged[] = [];
    const { probe } = scriptedProbe(true, true, false, false, true);
    const readiness = readinessWith({ probe }, clock, events);
    for (let step = 0; step < 5; step += 1) {
      at(step * readinessWindowMs);
      await readiness.check();
    }
    expect(events).toEqual([
      { level: 'info', event: 'http_ready', fields: undefined },
      { level: 'warn', event: 'http_not_ready', fields: undefined },
      { level: 'info', event: 'http_ready', fields: undefined },
    ]);
  });

  it('answers also when the logger throws', async () => {
    const { probe } = scriptedProbe(true);
    const throwing: Logger = {
      debug: () => undefined,
      info: () => {
        throw new Error('no log');
      },
      warn: () => undefined,
      error: () => undefined,
    };
    const readiness = createHttpReadiness({
      probe,
      clock: clockAt().clock,
      logger: throwing,
    });
    expect(await readiness.check()).toBe(true);
  });
});

describe('the options', () => {
  const { clock } = clockAt();
  const logger = recordingLogger([]);
  const probe = (): Promise<boolean> => Promise.resolve(true);

  it.each([
    ['without a probe', { clock, logger }],
    ['without a clock', { probe, logger }],
    ['with a clock without now', { probe, clock: {}, logger }],
    ['without a logger', { probe, clock }],
    ['with a logger that is no object', { probe, clock, logger: 'log' }],
    [
      'with a deadline that is no whole number',
      { probe, clock, logger, deadlineMs: 0.5 },
    ],
  ])('refuses options %s', (_name, options) => {
    expect(() =>
      createHttpReadiness(options as unknown as HttpReadinessOptions),
    ).toThrow(TypeError);
  });

  it('knows its own form', () => {
    expect(isHttpReadiness(createHttpReadiness({ probe, clock, logger }))).toBe(
      true,
    );
    expect(isHttpReadiness({ check: () => true })).toBe(false);
    expect(isHttpReadiness(null)).toBe(false);
  });
});
