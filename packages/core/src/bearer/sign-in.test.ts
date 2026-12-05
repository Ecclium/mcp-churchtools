import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  bearerLastUseKey,
  type Logger,
  type QuotaStore,
  type TenantId,
} from '@ecclium/mcp-churchtools-plugin-api';
import { createMemoryQuotaStore } from '@ecclium/mcp-churchtools-testkit';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { isFailedSignIn, signInRefusals } from '../identity/refusals.js';
import { serializeBearerTokens } from './file.js';
import { createBearerSignIn, createHttpSignIn } from './sign-in.js';
import {
  type BearerTokenEntry,
  createBearerToken,
  hashBearerToken,
} from './token.js';

// The check of the sign-in with a static bearer token (ADR 0074), against
// real files of tokens in a folder of its own. The clock is fixed, never
// the calendar of the machine, and every token is made at run time, so
// that none stands in this file.

const folder = mkdtempSync(join(tmpdir(), 'ecclium-bearer-sign-in-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const noon = (year: number, month: number, day: number): number =>
  Date.UTC(year, month - 1, day, 12);
const clockAt = (time: number) => Object.freeze({ now: () => time });
const today = clockAt(noon(2026, 11, 26));

let counter = 0;
// A file of tokens with the given entries, with the mode set after the
// write, since the umask could take bits off the mode of the write.
const fileWith = (text: string, mode = 0o600): string => {
  counter += 1;
  const path = join(folder, `tokens-${String(counter)}.yaml`);
  writeFileSync(path, text, { mode });
  chmodSync(path, mode);
  return path;
};

const entryFor = (
  token: string,
  overrides: Partial<BearerTokenEntry> = {},
): BearerTokenEntry => ({
  name: 'claude-code-office',
  sha256: hashBearerToken(token),
  scopes: ['read'],
  createdAt: '2026-11-26',
  expiresAt: '2027-05-25',
  ...overrides,
});

const setup = (overrides: Partial<BearerTokenEntry> = {}) => {
  const token = createBearerToken();
  const path = fileWith(serializeBearerTokens([entryFor(token, overrides)]));
  return { token, path };
};

describe('a token that holds', () => {
  it('gives the identity of source bearer with the name and the scopes of its entry', async () => {
    const { token, path } = setup({ scopes: ['read', 'write'] });
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    const result = await signIn(`Bearer ${token}`);
    expect(result).toEqual({
      ok: true,
      identity: {
        source: 'bearer',
        subject: 'claude-code-office',
        scopes: ['read', 'write'],
      },
    });
    if (!result.ok) return;
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.identity)).toBe(true);
    expect(Object.isFrozen(result.identity.scopes)).toBe(true);
    expect(Object.getPrototypeOf(result.identity)).toBeNull();
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it.each([
    ['the scheme in lower case', (token: string) => `bearer ${token}`],
    ['the scheme in upper case', (token: string) => `BEARER ${token}`],
    ['more than one space', (token: string) => `Bearer   ${token}`],
  ])('takes %s', async (_name, header) => {
    const { token, path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(header(token))).resolves.toMatchObject({ ok: true });
  });

  it('holds from the first day to the end of the last day, in UTC', async () => {
    const { token, path } = setup({
      createdAt: '2026-11-26',
      expiresAt: '2026-12-03',
    });
    for (const time of [
      Date.UTC(2026, 10, 26, 0, 0, 0),
      Date.UTC(2026, 11, 3, 23, 59, 59, 999),
    ]) {
      const signIn = createBearerSignIn({
        check: 'strict',
        tokensFile: path,
        clock: clockAt(time),
      });
      await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
        ok: true,
      });
    }
  });
});

describe('a refused sign-in', () => {
  const refused = (reason: string) => ({ ok: false, reason });

  it.each([
    ['no header', null],
    ['an undefined header', undefined],
    ['an empty header', ''],
  ])('refuses %s as missing', async (_name, header) => {
    const { path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(header)).resolves.toEqual(refused('missing'));
  });

  it.each([
    ['another scheme', (token: string) => `Basic ${token}`],
    ['a token without a scheme', (token: string) => token],
    ['the scheme glued to the token', (token: string) => `Bearer${token}`],
    ['a tab after the scheme', (token: string) => `Bearer\t${token}`],
    ['a longer scheme', (token: string) => `Bearers ${token}`],
  ])('refuses %s as scheme', async (_name, header) => {
    const { token, path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(header(token))).resolves.toEqual(refused('scheme'));
  });

  it.each([
    ['the scheme alone', () => 'Bearer'],
    ['the scheme and a space', () => 'Bearer '],
    ['a short text', () => 'Bearer ecclium_mcp_short'],
    ['a token with text after it', (token: string) => `Bearer ${token}x`],
    [
      'two headers, joined by a comma',
      (token: string) => `Bearer ${token}, Bearer ${token}`,
    ],
    [
      'a token with another prefix',
      (token: string) =>
        `Bearer ${token.replace('ecclium_mcp_', 'ecclium_mcq_')}`,
    ],
  ])('refuses %s as form', async (_name, header) => {
    const { token, path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(header(token))).resolves.toEqual(refused('form'));
  });

  it('refuses a token with a wrong checksum', async () => {
    const { token, path } = setup();
    const last = token.slice(-1);
    const changed = `${token.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(`Bearer ${changed}`)).resolves.toEqual(
      refused('checksum'),
    );
  });

  it('checks the form before it reads the file', async () => {
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: join(folder, 'no-such-file.yaml'),
      clock: today,
    });
    await expect(signIn('Bearer ecclium_mcp_short')).resolves.toEqual(
      refused('form'),
    );
    // Counter-check: a token of the right form reaches the file.
    await expect(signIn(`Bearer ${createBearerToken()}`)).resolves.toEqual(
      refused('tokens_file'),
    );
  });

  it('refuses a token that no entry has', async () => {
    const { path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(`Bearer ${createBearerToken()}`)).resolves.toEqual(
      refused('unknown'),
    );
  });

  it('refuses a token after its last day, and one before its first day', async () => {
    const { token, path } = setup({
      createdAt: '2026-11-26',
      expiresAt: '2026-12-03',
    });
    const after = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: clockAt(Date.UTC(2026, 11, 4)),
    });
    // Both found the entry, so the refusal names the token for the audit
    // (ADR 0074).
    await expect(after(`Bearer ${token}`)).resolves.toEqual({
      ...refused('expired'),
      name: 'claude-code-office',
    });
    const before = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: clockAt(Date.UTC(2026, 10, 25, 23, 59, 59, 999)),
    });
    await expect(before(`Bearer ${token}`)).resolves.toEqual({
      ...refused('not_yet_valid'),
      name: 'claude-code-office',
    });
  });

  it('reads the file anew for every request: a revoke holds from the next one on, a new token as well', async () => {
    const { token, path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
      ok: true,
    });
    const next = createBearerToken();
    writeFileSync(
      path,
      serializeBearerTokens([entryFor(next, { name: 'other-client' })]),
    );
    await expect(signIn(`Bearer ${token}`)).resolves.toEqual(
      refused('unknown'),
    );
    await expect(signIn(`Bearer ${next}`)).resolves.toMatchObject({
      ok: true,
      identity: { subject: 'other-client' },
    });
  });

  // The file is read anew for every request, with the check of the start
  // (ADR 0038): in the official image a platform may mount it so that
  // others may write it, which only the relaxed check takes.
  it('reads a file others may write for every request only when relaxed', async () => {
    const { token, path } = setup();
    chmodSync(path, 0o666);
    const relaxed = createBearerSignIn({
      check: 'relaxed',
      tokensFile: path,
      clock: today,
    });
    await expect(relaxed(`Bearer ${token}`)).resolves.toMatchObject({
      ok: true,
    });
    const strict = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
    });
    await expect(strict(`Bearer ${token}`)).resolves.toEqual(
      refused('tokens_file'),
    );
  });

  it.each([
    ['a missing file', () => join(folder, 'missing.yaml')],
    ['a file that is no YAML', () => fileWith('version: [\n')],
    ['a file of another version', () => fileWith('version: 2\ntokens: []\n')],
    [
      'a file the group may write',
      () => fileWith(serializeBearerTokens([]), 0o620),
    ],
  ])(
    'refuses every token while the file is %s, and takes it once the file holds again',
    async (_name, pathOf) => {
      const token = createBearerToken();
      const path = pathOf();
      const signIn = createBearerSignIn({
        check: 'strict',
        tokensFile: path,
        clock: today,
      });
      await expect(signIn(`Bearer ${token}`)).resolves.toEqual(
        refused('tokens_file'),
      );
      writeFileSync(path, serializeBearerTokens([entryFor(token)]));
      chmodSync(path, 0o600);
      await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
        ok: true,
      });
    },
  );

  it.each([
    [
      'a clock that throws',
      () => {
        throw new Error('no time');
      },
    ],
    ['a clock without a date', () => Number.NaN],
    ['a clock before 1970', () => Date.UTC(1969, 11, 31)],
  ])('refuses with failed for %s', async (_name, now) => {
    const { token, path } = setup();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: { now },
    });
    await expect(signIn(`Bearer ${token}`)).resolves.toEqual(refused('failed'));
  });

  it('names a reason of the fixed list only, and never the token', async () => {
    const { token, path } = setup({ expiresAt: '2026-11-26' });
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: clockAt(noon(2026, 11, 27)),
    });
    const result = await signIn(`Bearer ${token}`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(signInRefusals).toContain(result.reason);
    expect(Object.isFrozen(result)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(token);
  });
});

describe('the last use of a token', () => {
  const key = bearerLastUseKey('claude-code-office');
  const tenantId = 'default' as TenantId;
  const recording = () => {
    const lines: { event: string; fields: unknown }[] = [];
    const record = (event: string, fields?: unknown) => {
      lines.push({ event, fields });
    };
    const logger: Logger = {
      debug: record,
      info: record,
      warn: record,
      error: record,
    };
    return { lines, logger };
  };

  it('notes the day of a sign-in that holds for the tenant default, before the check answers', async () => {
    const { token, path } = setup();
    const store = createMemoryQuotaStore();
    const { lines, logger } = recording();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store, logger },
    });
    await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
      ok: true,
    });
    await expect(store.readLastUse(tenantId, key)).resolves.toBe('2026-11-26');
    expect(lines).toEqual([]);
  });

  it('notes nothing for a sign-in it refuses', async () => {
    const { path } = setup();
    const store = createMemoryQuotaStore();
    const { logger } = recording();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store, logger },
    });
    await signIn(`Bearer ${createBearerToken()}`);
    await signIn(null);
    await expect(store.readLastUse(tenantId, key)).resolves.toBeUndefined();
  });

  it('lets a sign-in pass when the store fails, and writes a line without the token or its name', async () => {
    const { token, path } = setup();
    const failing: QuotaStore = {
      ...createMemoryQuotaStore(),
      noteLastUse: () => Promise.reject(new Error('claude-code-office')),
    };
    const { lines, logger } = recording();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store: failing, logger },
    });
    await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
      ok: true,
      identity: { subject: 'claude-code-office' },
    });
    expect(lines).toEqual([
      { event: 'http_last_use_failed', fields: undefined },
    ]);
  });

  it('lets a sign-in pass after five seconds when the store never answers, and not before', async () => {
    const { token, path } = setup();
    const hanging: QuotaStore = {
      ...createMemoryQuotaStore(),
      noteLastUse: () => new Promise<void>(() => undefined),
    };
    const { lines, logger } = recording();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store: hanging, logger },
    });
    vi.useFakeTimers();
    try {
      let settled = false;
      const pending = signIn(`Bearer ${token}`).then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ ok: true });
      expect(lines).toEqual([
        { event: 'http_last_use_failed', fields: undefined },
      ]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no timer behind once the store has answered', async () => {
    const { token, path } = setup();
    const { logger } = recording();
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store: createMemoryQuotaStore(), logger },
    });
    vi.useFakeTimers();
    try {
      await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
        ok: true,
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a sign-in pass when the store and the logger throw at once', async () => {
    const { token, path } = setup();
    const throwing: QuotaStore = {
      ...createMemoryQuotaStore(),
      noteLastUse: () => {
        throw new Error('sync');
      },
    };
    const logger: Logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => {
        throw new Error('log');
      },
      error: () => undefined,
    };
    const signIn = createBearerSignIn({
      check: 'strict',
      tokensFile: path,
      clock: today,
      lastUse: { store: throwing, logger },
    });
    await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
      ok: true,
    });
  });
});

describe('createBearerSignIn', () => {
  it.each([
    [
      'a path that is no string',
      { tokensFile: 7, clock: today, check: 'strict' },
    ],
    ['no clock', { tokensFile: '/config/tokens.yaml', check: 'strict' }],
    [
      'a clock without now',
      { tokensFile: '/config/tokens.yaml', clock: {}, check: 'strict' },
    ],
    [
      'a last use without its logger',
      {
        tokensFile: '/config/tokens.yaml',
        clock: today,
        check: 'strict',
        lastUse: { store: createMemoryQuotaStore() },
      },
    ],
    [
      'a last use without a store',
      {
        tokensFile: '/config/tokens.yaml',
        clock: today,
        check: 'strict',
        lastUse: { logger: { warn: () => undefined } },
      },
    ],
    ['no check', { tokensFile: '/config/tokens.yaml', clock: today }],
    [
      'a check other than strict and relaxed',
      { tokensFile: '/config/tokens.yaml', clock: today, check: 'RELAXED' },
    ],
  ])('refuses %s', (_name, options) => {
    expect(() => createBearerSignIn(options as never)).toThrow(TypeError);
  });

  it('takes both checks', () => {
    for (const check of ['strict', 'relaxed'] as const) {
      expect(
        typeof createBearerSignIn({
          tokensFile: '/config/tokens.yaml',
          clock: today,
          check,
        }),
      ).toBe('function');
    }
  });
});

// Both ways of the sign-in over HTTP at once (ADR 0074): the header is
// read once and the token goes by its prefix. The checks are fakes that
// record what they get; the real ones have their own tests, and the start
// of the server tests them together.
describe('createHttpSignIn', () => {
  const identity = (source: 'bearer' | 'oauth') =>
    Object.freeze({
      ok: true as const,
      identity: Object.freeze({
        source,
        subject: 'person-id-1',
        scopes: ['read'] as const,
      }),
    });
  const fakes = () => {
    const bearer = vi.fn<NonNullable<BearerCheck>>(() =>
      Promise.resolve(identity('bearer')),
    );
    const jwt = vi.fn<NonNullable<JwtCheckFake>>(() =>
      Promise.resolve(identity('oauth')),
    );
    return { bearer, jwt };
  };
  // Three parts of base64url, as a JWT has, signed by nobody.
  const jwtText = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln';

  it('sends a bearer token to the bearer tokens and any other to the check of a JWT', async () => {
    const { bearer, jwt } = fakes();
    const signIn = createHttpSignIn({ bearer, jwt });
    const token = createBearerToken();
    await expect(signIn(`Bearer ${token}`)).resolves.toMatchObject({
      identity: { source: 'bearer' },
    });
    expect(bearer).toHaveBeenCalledWith(`Bearer ${token}`);
    expect(jwt).not.toHaveBeenCalled();
    await expect(signIn(`bearer   ${jwtText}`)).resolves.toMatchObject({
      identity: { source: 'oauth' },
    });
    expect(jwt).toHaveBeenCalledWith(jwtText);
    expect(bearer).toHaveBeenCalledTimes(1);
  });

  it('refuses a request without a token or with another scheme before any check', async () => {
    const { bearer, jwt } = fakes();
    const signIn = createHttpSignIn({ bearer, jwt });
    await expect(signIn(null)).resolves.toEqual({
      ok: false,
      reason: 'missing',
    });
    await expect(signIn(undefined)).resolves.toEqual({
      ok: false,
      reason: 'missing',
    });
    await expect(signIn('')).resolves.toEqual({ ok: false, reason: 'missing' });
    await expect(signIn(`Basic ${jwtText}`)).resolves.toEqual({
      ok: false,
      reason: 'scheme',
    });
    expect(bearer).not.toHaveBeenCalled();
    expect(jwt).not.toHaveBeenCalled();
  });

  it('gives a counted reason to a bearer token without the file of the tokens, never tokens_file', async () => {
    const { jwt } = fakes();
    const signIn = createHttpSignIn({ jwt });
    const token = createBearerToken();
    const broken = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const results = [
      await signIn(`Bearer ${token}`),
      await signIn(`Bearer ${broken}`),
      await signIn('Bearer ecclium_mcp_short'),
    ];
    expect(results).toEqual([
      { ok: false, reason: 'unknown' },
      { ok: false, reason: 'checksum' },
      { ok: false, reason: 'form' },
    ]);
    for (const result of results) {
      expect(!result.ok && isFailedSignIn(result.reason)).toBe(true);
    }
    expect(jwt).not.toHaveBeenCalled();
  });

  it('sends every token to the bearer tokens without the OAuth mode, which refuse a JWT for its form', async () => {
    const signIn = createHttpSignIn({
      bearer: createBearerSignIn({
        check: 'strict',
        tokensFile: setup().path,
        clock: today,
      }),
    });
    const result = await signIn(`Bearer ${jwtText}`);
    expect(result).toEqual({ ok: false, reason: 'form' });
    expect(!result.ok && isFailedSignIn(result.reason)).toBe(true);
  });

  it('gives failed when a check rejects', async () => {
    const signIn = createHttpSignIn({
      bearer: () => Promise.reject(new Error('broken')),
      jwt: () => Promise.reject(new Error('broken')),
    });
    await expect(signIn(`Bearer ${createBearerToken()}`)).resolves.toEqual({
      ok: false,
      reason: 'failed',
    });
    await expect(signIn(`Bearer ${jwtText}`)).resolves.toEqual({
      ok: false,
      reason: 'failed',
    });
  });

  it('needs at least one check, each a function', () => {
    expect(() => createHttpSignIn({})).toThrow(TypeError);
    expect(() =>
      createHttpSignIn({ bearer: 'check' as unknown as BearerCheck }),
    ).toThrow(TypeError);
    expect(() =>
      createHttpSignIn({ jwt: {} as unknown as JwtCheckFake }),
    ).toThrow(TypeError);
  });
});

type BearerCheck = Parameters<typeof createHttpSignIn>[0]['bearer'];
type JwtCheckFake = Parameters<typeof createHttpSignIn>[0]['jwt'];
