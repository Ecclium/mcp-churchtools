import type { Logger, LogFields } from '@ecclium/mcp-churchtools-plugin-api';
import { createTestIssuer } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { HttpTransportError } from '../http/index.js';
import {
  createOAuthKeyCache,
  type OAuthKeyCacheOptions,
  oauthKeysMaxAgeMs,
  type OAuthKeysRead,
  oauthKeysRefetchMs,
  oauthKeysRetryMs,
} from './key-cache.js';

// The cache of the keys of the sign-in service (ADR 0074), with a clock the
// test sets and a reader that stands in for the transport. The keys come
// from the test issuer of testkit, new for each run.

const first = createTestIssuer('ES256', 'key-1');
const second = createTestIssuer('ES256', 'key-2');
const rsa = createTestIssuer('RS256', 'key-rsa');

const json = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));

interface Line {
  readonly level: string;
  readonly event: string;
  readonly fields: LogFields | undefined;
}

const recordingLogger = (): { logger: Logger; lines: Line[] } => {
  const lines: Line[] = [];
  const record =
    (level: string) =>
    (event: string, fields?: LogFields): void => {
      lines.push({ level, event, fields });
    };
  return {
    logger: Object.freeze({
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
    }),
    lines,
  };
};

// A clock the test moves, and a reader that gives the answers of a list in
// order, the last one again and again, and counts its reads. A reader can
// be held, so that requests meet while a fetch runs.
const setup = (
  answers: (Uint8Array | Error)[],
  extra: Partial<OAuthKeyCacheOptions> = {},
) => {
  const time = { now: 1_000_000 };
  const { logger, lines } = recordingLogger();
  const outcomes: string[] = [];
  let reads = 0;
  let gate: Promise<void> | undefined;
  const read: OAuthKeysRead = async () => {
    reads += 1;
    if (gate !== undefined) await gate;
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer === undefined) throw new Error('No answer.');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const cache = createOAuthKeyCache({
    read,
    algorithms: ['ES256'],
    clock: { now: () => time.now },
    logger,
    onFetch: (outcome) => {
      outcomes.push(outcome);
    },
    ...extra,
  });
  return {
    cache,
    time,
    lines,
    outcomes,
    reads: () => reads,
    hold: (): (() => void) => {
      let release: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        release = () => {
          gate = undefined;
          resolve();
        };
      });
      return release;
    },
  };
};

const jwksOf = (...issuers: (typeof first)[]): Uint8Array =>
  json({ keys: issuers.map((issuer) => issuer.jwk) });

describe('createOAuthKeyCache: the first fetch', () => {
  it('loads the keys it may use and tells how many', async () => {
    const { cache, lines, outcomes, reads } = setup([jwksOf(first, rsa)]);
    await expect(cache.load()).resolves.toEqual({ ok: true, size: 1 });
    expect(reads()).toBe(1);
    expect(lines).toEqual([
      { level: 'info', event: 'oauth_keys_fetched', fields: { count: 1 } },
    ]);
    expect(outcomes).toEqual(['fetched']);
  });

  it.each([
    ['the network', 'connect', 'unreachable', 'network'],
    ['the proxy', 'proxy', 'unreachable', 'network'],
    ['its deadline', 'timeout', 'unreachable', 'network'],
    ['a status outside 2xx', 'status', 'unreachable', 'upstream'],
    ['a redirect', 'redirect', 'unreachable', 'upstream'],
    ['an answer too large', 'too_large', 'form', 'upstream'],
    ['another encoding', 'encoding', 'form', 'upstream'],
    ['a refused path', 'refused', 'internal', 'internal'],
  ] as const)('fails through %s', async (_case, category, problem, code) => {
    const { cache, lines, outcomes } = setup([
      new HttpTransportError(category),
    ]);
    await expect(cache.load()).resolves.toEqual({ ok: false, problem });
    expect(lines).toEqual([
      { level: 'warn', event: 'oauth_keys_not_fetched', fields: { code } },
    ]);
    expect(outcomes).toEqual(['failed']);
  });

  it.each([
    ['text that is no JSON', new TextEncoder().encode('<html>'), 'form'],
    ['bytes that are no UTF-8', new Uint8Array([0x7b, 0xff, 0x7d]), 'form'],
    ['a set without keys', json({}), 'form'],
    ['a set of 33 keys', json({ keys: Array(33).fill(first.jwk) }), 'form'],
    ['a set with no key for the algorithms', jwksOf(rsa), 'none'],
  ] as const)('refuses %s', async (_case, body, problem) => {
    const { cache, lines } = setup([body]);
    await expect(cache.load()).resolves.toEqual({ ok: false, problem });
    expect(lines.map((line) => line.fields?.['code'])).toEqual(['upstream']);
  });

  it('ends with internal for an error the transport never throws', async () => {
    const { cache } = setup([new Error('boom')]);
    await expect(cache.load()).resolves.toEqual({
      ok: false,
      problem: 'internal',
    });
  });

  it('ends with internal for a proxy of an error', async () => {
    const { cache } = setup([new Proxy(new HttpTransportError('connect'), {})]);
    await expect(cache.load()).resolves.toMatchObject({ problem: 'internal' });
  });

  it('ends with internal for a reader that throws at once', async () => {
    const { cache } = setup([], {
      read: () => {
        throw new HttpTransportError('refused');
      },
    });
    await expect(cache.load()).resolves.toMatchObject({ problem: 'internal' });
  });

  it('ends with internal, without a fetch, for a clock without a number', async () => {
    const { cache, reads } = setup([jwksOf(first)], {
      clock: { now: () => Number.NaN },
    });
    await expect(cache.load()).resolves.toEqual({
      ok: false,
      problem: 'internal',
    });
    expect(reads()).toBe(0);
  });
});

describe('createOAuthKeyCache: keys for a token', () => {
  it('gives the set for a known key ID and for a token without one', async () => {
    const { cache, reads } = setup([jwksOf(first)]);
    await cache.load();
    const known = await cache.keysFor('key-1');
    expect(known.ok && known.keySet.knows('key-1')).toBe(true);
    await expect(cache.keysFor(undefined)).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(1);
  });

  it('fetches once on first use when nothing was loaded', async () => {
    const { cache, reads } = setup([jwksOf(first)]);
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(1);
  });

  it('gives key for an unknown key ID within five minutes, without a fetch', async () => {
    const { cache, time, reads } = setup([
      jwksOf(first),
      jwksOf(first, second),
    ]);
    await cache.load();
    time.now += oauthKeysRefetchMs - 1;
    await expect(cache.keysFor('key-2')).resolves.toEqual({
      ok: false,
      reason: 'key',
    });
    expect(reads()).toBe(1);
  });

  it('fetches for an unknown key ID after five minutes and takes the new key', async () => {
    const { cache, time, reads } = setup([
      jwksOf(first),
      jwksOf(first, second),
    ]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    await expect(cache.keysFor('key-2')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });

  it('fetches at most once in five minutes, however many unknown key IDs come', async () => {
    const { cache, time, reads } = setup([jwksOf(first)]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    const answers = await Promise.all(
      Array.from({ length: 50 }, (_unused, index) =>
        cache.keysFor(`unknown-${String(index)}`),
      ),
    );
    expect(
      answers.every((answer) => !answer.ok && answer.reason === 'key'),
    ).toBe(true);
    expect(reads()).toBe(2);
    time.now += oauthKeysRefetchMs - 1;
    await cache.keysFor('unknown-again');
    expect(reads()).toBe(2);
  });

  it('gives key when the new set does not know the key ID either', async () => {
    const { cache, time } = setup([jwksOf(first)]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    await expect(cache.keysFor('key-9')).resolves.toEqual({
      ok: false,
      reason: 'key',
    });
  });

  it('keeps the set when a fetch for an unknown key ID fails', async () => {
    const { cache, time, reads } = setup([
      jwksOf(first),
      new HttpTransportError('connect'),
    ]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    await expect(cache.keysFor('key-2')).resolves.toEqual({
      ok: false,
      reason: 'key',
    });
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });

  it('keeps the set when a later set cannot be used', async () => {
    const { cache, time, lines } = setup([jwksOf(first), jwksOf(rsa)]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    await cache.keysFor('key-rsa');
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(lines.map((line) => line.event)).toEqual([
      'oauth_keys_fetched',
      'oauth_keys_not_fetched',
    ]);
  });

  it('waits 30 seconds after a failure before an unknown key ID fetches again', async () => {
    const { cache, time, hold, reads } = setup([
      jwksOf(first),
      new HttpTransportError('timeout'),
      jwksOf(first, second),
    ]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    // The fetch begins now and fails five minutes later, so that the last
    // start lies five minutes back and the failure just now.
    const release = hold();
    const pending = cache.keysFor('key-2');
    time.now += oauthKeysRefetchMs;
    release();
    await expect(pending).resolves.toEqual({ ok: false, reason: 'key' });
    expect(reads()).toBe(2);
    time.now += oauthKeysRetryMs - 1;
    await expect(cache.keysFor('key-2')).resolves.toEqual({
      ok: false,
      reason: 'key',
    });
    expect(reads()).toBe(2);
    time.now += 1;
    await expect(cache.keysFor('key-2')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(3);
  });

  it('lets every request at the same time wait for one fetch', async () => {
    const { cache, hold, reads } = setup([jwksOf(first)]);
    const release = hold();
    const pending = Promise.all([
      cache.keysFor('key-1'),
      cache.keysFor(undefined),
      cache.keysFor('key-2'),
      cache.load(),
    ]);
    release();
    const [one, two, three, load] = await pending;
    expect(one.ok && two.ok).toBe(true);
    expect(three).toEqual({ ok: false, reason: 'key' });
    expect(load).toEqual({ ok: true, size: 1 });
    expect(reads()).toBe(1);
  });

  it('lets an unknown key ID join a fetch that runs, also within five minutes', async () => {
    const { cache, time, hold, reads } = setup([
      jwksOf(first),
      jwksOf(first, second),
    ]);
    await cache.load();
    time.now += oauthKeysRefetchMs;
    const release = hold();
    const unknown = cache.keysFor('key-9');
    const joined = cache.keysFor('key-2');
    release();
    await expect(unknown).resolves.toEqual({ ok: false, reason: 'key' });
    await expect(joined).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });

  it('lets a request with an old set join a fetch that runs', async () => {
    const { cache, time, hold, reads } = setup([
      jwksOf(first),
      jwksOf(first, second),
    ]);
    await cache.load();
    time.now += oauthKeysMaxAgeMs;
    const release = hold();
    const stale = cache.keysFor('key-1');
    const again = cache.keysFor('key-2');
    release();
    await expect(stale).resolves.toMatchObject({ ok: true });
    await expect(again).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });
});

describe('createOAuthKeyCache: the hour of a set', () => {
  it('holds a set for just under an hour without a fetch', async () => {
    const { cache, time, reads } = setup([jwksOf(first)]);
    await cache.load();
    time.now += oauthKeysMaxAgeMs - 1;
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(1);
  });

  it('fetches anew after an hour and takes a rotated key', async () => {
    const { cache, time, reads } = setup([jwksOf(first), jwksOf(second)]);
    await cache.load();
    time.now += oauthKeysMaxAgeMs;
    await expect(cache.keysFor('key-2')).resolves.toMatchObject({ ok: true });
    await expect(cache.keysFor('key-1')).resolves.toEqual({
      ok: false,
      reason: 'key',
    });
    expect(reads()).toBe(2);
  });

  it('gives keys after an hour when the fetch fails, and fetches again after 30 seconds', async () => {
    const { cache, time, reads, outcomes } = setup([
      jwksOf(first),
      new HttpTransportError('connect'),
      jwksOf(first),
    ]);
    await cache.load();
    time.now += oauthKeysMaxAgeMs;
    await expect(cache.keysFor('key-1')).resolves.toEqual({
      ok: false,
      reason: 'keys',
    });
    time.now += oauthKeysRetryMs - 1;
    await expect(cache.keysFor('key-1')).resolves.toEqual({
      ok: false,
      reason: 'keys',
    });
    await expect(cache.keysFor('key-9')).resolves.toEqual({
      ok: false,
      reason: 'keys',
    });
    expect(reads()).toBe(2);
    time.now += 1;
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(3);
    expect(outcomes).toEqual(['fetched', 'failed', 'fetched']);
  });

  it('gives keys when the first fetch on use fails', async () => {
    const { cache } = setup([new HttpTransportError('tls')]);
    await expect(cache.keysFor(undefined)).resolves.toEqual({
      ok: false,
      reason: 'keys',
    });
  });

  it('counts a clock that runs back as time that has passed', async () => {
    const { cache, time, reads } = setup([jwksOf(first), jwksOf(second)]);
    await cache.load();
    time.now -= 1;
    await expect(cache.keysFor('key-2')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });

  it('fetches again at once when the clock runs back past a failure', async () => {
    const { cache, time, reads } = setup([
      new HttpTransportError('connect'),
      jwksOf(first),
    ]);
    await cache.load();
    time.now -= 10;
    await expect(cache.keysFor('key-1')).resolves.toMatchObject({ ok: true });
    expect(reads()).toBe(2);
  });

  it.each([
    ['a clock without a number', () => Number.NaN],
    ['a clock without end', () => Number.POSITIVE_INFINITY],
    [
      'a clock that throws',
      () => {
        throw new Error('clock');
      },
    ],
  ])('gives keys for %s, without a fetch', async (_case, now) => {
    const time = { broken: false };
    const answers = [jwksOf(first)];
    let reads = 0;
    const cache = createOAuthKeyCache({
      read: () => {
        reads += 1;
        return Promise.resolve(answers[0] as Uint8Array);
      },
      algorithms: ['ES256'],
      clock: { now: () => (time.broken ? now() : 0) },
      logger: recordingLogger().logger,
    });
    await cache.load();
    time.broken = true;
    await expect(cache.keysFor('key-1')).resolves.toEqual({
      ok: false,
      reason: 'keys',
    });
    expect(reads).toBe(1);
  });

  it('takes the time of the start of a fetch when the clock fails after a failure', async () => {
    let calls = 0;
    const cache = createOAuthKeyCache({
      read: () => Promise.reject(new HttpTransportError('connect')),
      algorithms: ['ES256'],
      clock: {
        now: () => {
          calls += 1;
          if (calls > 1) throw new Error('clock');
          return 5;
        },
      },
      logger: recordingLogger().logger,
    });
    await expect(cache.load()).resolves.toMatchObject({
      problem: 'unreachable',
    });
  });
});

describe('createOAuthKeyCache: what it never lets break a fetch', () => {
  it('fetches when the log and the counters throw', async () => {
    const throwing = (): never => {
      throw new Error('log');
    };
    const cache = createOAuthKeyCache({
      read: () => Promise.resolve(jwksOf(first)),
      algorithms: ['ES256'],
      clock: { now: () => 0 },
      logger: {
        debug: throwing,
        info: throwing,
        warn: throwing,
        error: throwing,
      },
      onFetch: throwing,
    });
    await expect(cache.load()).resolves.toEqual({ ok: true, size: 1 });
    const failing = createOAuthKeyCache({
      read: () => Promise.reject(new HttpTransportError('connect')),
      algorithms: ['ES256'],
      clock: { now: () => 0 },
      logger: {
        debug: throwing,
        info: throwing,
        warn: throwing,
        error: throwing,
      },
      onFetch: throwing,
    });
    await expect(failing.load()).resolves.toMatchObject({ ok: false });
  });

  it('fetches without a function that hears of it', async () => {
    const { cache } = setup([jwksOf(first)], { onFetch: undefined });
    await expect(cache.load()).resolves.toMatchObject({ ok: true });
  });

  it('writes nothing of the keys or the answer to the log', async () => {
    const { cache, lines } = setup([jwksOf(first), jwksOf(rsa)]);
    await cache.load();
    const text = JSON.stringify(lines);
    expect(text).not.toContain(String(first.jwk.x));
    expect(text).not.toContain('key-1');
  });
});

describe('createOAuthKeyCache: its options', () => {
  const options: OAuthKeyCacheOptions = {
    read: () => Promise.resolve(jwksOf(first)),
    algorithms: ['ES256'],
    clock: { now: () => 0 },
    logger: recordingLogger().logger,
  };

  it.each([
    ['a reader that is no function', { read: 'read' }],
    ['no algorithms', { algorithms: [] }],
    ['algorithms that are no list', { algorithms: 'ES256' }],
    ['an algorithm that is not allowed', { algorithms: ['HS256'] }],
    ['a clock without now', { clock: {} }],
    ['no clock', { clock: null }],
    ['a logger that is no object', { logger: 'log' }],
    ['no logger', { logger: null }],
    ['a listener that is no function', { onFetch: 'count' }],
  ])('refuses %s', (_case, change) => {
    expect(() =>
      createOAuthKeyCache({
        ...options,
        ...(change as unknown as Partial<OAuthKeyCacheOptions>),
      }),
    ).toThrow(TypeError);
  });

  it('keeps its own copy of the algorithms', async () => {
    const algorithms = ['ES256'] as ('ES256' | 'RS256')[];
    const cache = createOAuthKeyCache({
      ...options,
      read: () => Promise.resolve(jwksOf(rsa)),
      algorithms,
    });
    algorithms.push('RS256');
    await expect(cache.load()).resolves.toEqual({
      ok: false,
      problem: 'none',
    });
  });
});
