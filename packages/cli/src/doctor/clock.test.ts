import type {
  HttpResponse,
  HttpTransport,
  HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';
import { describe, expect, it } from 'vitest';

import { clockIsOff, httpDateOf, watchClock } from './clock.js';

// The clock of ecclium doctor against the header Date of ChurchTools,
// with a transport and a local clock the test plays. No test depends on
// the date of today.

const noon = Date.UTC(2026, 11, 6, 12, 0, 0);
const noonText = 'Sun, 06 Dec 2026 12:00:00 GMT';

describe('httpDateOf', () => {
  it('reads the form HTTP sends', () => {
    expect(httpDateOf(noonText)).toBe(noon);
    expect(httpDateOf('Tue, 29 Feb 2028 23:59:59 GMT')).toBe(
      Date.UTC(2028, 1, 29, 23, 59, 59),
    );
  });

  it.each([
    undefined,
    '',
    '2026-12-06T12:00:00Z',
    'Sunday, 06-Dec-26 12:00:00 GMT',
    'Sun Dec  6 12:00:00 2026',
    'Sun, 06 Dec 2026 12:00:00 UTC',
    'Sun, 6 Dec 2026 12:00:00 GMT',
    ' Sun, 06 Dec 2026 12:00:00 GMT',
    // A weekday that does not fit the day.
    'Mon, 06 Dec 2026 12:00:00 GMT',
    // Days and times that do not exist.
    'Tue, 30 Feb 2027 12:00:00 GMT',
    'Sun, 06 Dec 2026 24:00:00 GMT',
    'Sun, 06 Dec 2026 12:60:00 GMT',
    'Sun, 06 Dec 2026 12:00:60 GMT',
  ])('gives nothing for any other form, such as %j', (value) => {
    expect(httpDateOf(value)).toBeUndefined();
  });
});

describe('clockIsOff', () => {
  it('needs more than 60 seconds beyond the uncertainty', () => {
    const measured = (offsetMs: number) =>
      ({ kind: 'measured', offsetMs, uncertaintyMs: 500 }) as const;
    expect(clockIsOff(measured(60_500))).toBe(false);
    expect(clockIsOff(measured(60_501))).toBe(true);
    expect(clockIsOff(measured(-60_500))).toBe(false);
    expect(clockIsOff(measured(-60_501))).toBe(true);
    expect(clockIsOff({ kind: 'none' })).toBe(false);
    expect(clockIsOff({ kind: 'no_date' })).toBe(false);
  });
});

/** An answer the transport the test plays gives, with its timing. */
interface Played {
  readonly date?: string;
  readonly status?: number;
  /** The local time when the call is sent and when it is received. */
  readonly sent: number;
  readonly received: number;
}

const play = (answers: readonly Played[]) => {
  let index = 0;
  let received: number | undefined;
  const calls: string[] = [];
  const respond = (method: string): Promise<HttpResponse> => {
    const answer = answers[index];
    index += 1;
    if (answer === undefined) throw new Error('No answer left.');
    calls.push(method);
    received = answer.received;
    return Promise.resolve({
      status: answer.status ?? 200,
      headers: answer.date === undefined ? {} : { date: answer.date },
      body: new Uint8Array(),
    });
  };
  const inner = (): HttpTransport => ({
    get: () => respond('get'),
    post: () => respond('post'),
    put: () => respond('put'),
    patch: () => respond('patch'),
    delete: () => respond('delete'),
    close: () => {
      calls.push('close');
      return Promise.resolve();
    },
    destroy: () => {
      calls.push('destroy');
      return Promise.resolve();
    },
  });
  // The local clock: right after an answer the time it was received,
  // otherwise the time the next one is sent.
  const now = (): number => {
    if (received !== undefined) {
      const time = received;
      received = undefined;
      return time;
    }
    return answers[index]?.sent ?? 0;
  };
  return { inner, now, calls };
};

const url = new URL('https://example.church.tools/api/whoami');
const call = { maxResponseBytes: 1024 };
const write = { ...call, body: new Uint8Array([123, 125]) };
const options = {} as HttpTransportOptions;

describe('watchClock', () => {
  it('says that nothing came when no answer came', () => {
    const { inner, now } = play([]);
    expect(watchClock(now, inner).check()).toEqual({ kind: 'none' });
  });

  it('says that no time came when no answer had one it can read', async () => {
    const { inner, now } = play([
      { sent: noon, received: noon + 100 },
      { date: 'yesterday', sent: noon + 200, received: noon + 300 },
    ]);
    const clock = watchClock(now, inner);
    const transport = clock.createTransport(options);
    await transport.get(url, call);
    await transport.get(url, call);
    expect(clock.check()).toEqual({ kind: 'no_date' });
  });

  it('takes the middle of the second the header names and half the wait', async () => {
    const { inner, now } = play([
      { date: noonText, sent: noon + 2000, received: noon + 3000 },
    ]);
    const clock = watchClock(now, inner);
    await clock.createTransport(options).get(url, call);
    // Local middle 12:00:02.5, ChurchTools 12:00:00.5: two seconds ahead,
    // give or take the half second of the header and half the wait.
    expect(clock.check()).toEqual({
      kind: 'measured',
      offsetMs: 2000,
      uncertaintyMs: 1000,
    });
  });

  it('keeps the answer with the shortest wait, also one with an error status', async () => {
    const { inner, now } = play([
      { date: noonText, sent: noon - 5000, received: noon + 5000 },
      {
        date: 'Sun, 06 Dec 2026 12:01:00 GMT',
        status: 401,
        sent: noon + 60_000,
        received: noon + 60_200,
      },
      { date: noonText, sent: noon + 70_000, received: noon + 71_000 },
    ]);
    const clock = watchClock(now, inner);
    const transport = clock.createTransport(options);
    await transport.get(url, call);
    await transport.get(url, call);
    await transport.get(url, call);
    expect(clock.check()).toEqual({
      kind: 'measured',
      offsetMs: -400,
      uncertaintyMs: 600,
    });
  });

  it('measures nothing from a call during which the clock stepped back', async () => {
    const { inner } = play([
      { date: noonText, sent: noon, received: noon + 100 },
    ]);
    const times = [noon + 100, noon];
    const clock = watchClock(() => times.shift() ?? noon, inner);
    await clock.createTransport(options).get(url, call);
    expect(clock.check()).toEqual({ kind: 'no_date' });
  });

  it('times every method and passes close and destroy on', async () => {
    const answers = ['post', 'put', 'patch', 'delete'].map((_, index) => ({
      date: noonText,
      sent: noon + index * 1000,
      received: noon + index * 1000 + 100,
    }));
    const { inner, now, calls } = play(answers);
    const clock = watchClock(now, inner);
    const transport = clock.createTransport(options);
    expect(Object.isFrozen(transport)).toBe(true);
    await transport.post(url, write);
    await transport.put(url, write);
    await transport.patch(url, write);
    await transport.delete(url, call);
    await transport.close();
    await transport.destroy();
    expect(calls).toEqual([
      'post',
      'put',
      'patch',
      'delete',
      'close',
      'destroy',
    ]);
    expect(clock.check()).toMatchObject({
      kind: 'measured',
      uncertaintyMs: 550,
    });
  });
});
