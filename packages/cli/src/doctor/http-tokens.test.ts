import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type BearerTokenEntry,
  createBearerToken,
  hashBearerToken,
  serializeBearerTokens,
} from '@ecclium/mcp-churchtools-core';
import {
  bearerLastUseKey,
  type IsoDate,
  type QuotaStore,
  type TenantId,
} from '@ecclium/mcp-churchtools-plugin-api';
import { createMemoryQuotaStore } from '@ecclium/mcp-churchtools-testkit';
import { afterAll, describe, expect, it } from 'vitest';

import {
  checkHttpTokens,
  type HttpTokensCheck,
  type TokenJudgement,
} from './http-tokens.js';
import { httpTokensSection } from './texts.js';

// The bearer tokens for ecclium doctor --http, over a real file and a
// store of the last uses in memory. The day of the test is fixed: no test
// depends on the date of today.

const today = Date.parse('2026-12-06T10:00:00Z');
const tenant = 'default' as TenantId;

const folder = mkdtempSync(join(tmpdir(), 'ecclium-doctor-tokens-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
let files = 0;

const fileOf = (entries: readonly BearerTokenEntry[], mode = 0o600) => {
  files += 1;
  const path = join(folder, `http-tokens-${String(files)}.yaml`);
  writeFileSync(path, serializeBearerTokens(entries), { mode });
  chmodSync(path, mode);
  return path;
};

const entry = (overrides: Partial<BearerTokenEntry>): BearerTokenEntry => ({
  name: 'claude-code-office',
  sha256: hashBearerToken(createBearerToken()),
  scopes: ['read'],
  createdAt: '2026-11-26',
  expiresAt: '2027-05-25',
  ...overrides,
});

const storeWith = async (
  uses: Readonly<Record<string, string>>,
): Promise<QuotaStore> => {
  const store = createMemoryQuotaStore();
  for (const [name, day] of Object.entries(uses)) {
    await store.noteLastUse(tenant, bearerLastUseKey(name), day as IsoDate);
  }
  return store;
};

const check = async (
  entries: readonly BearerTokenEntry[],
  uses: Readonly<Record<string, string>> = {},
  store?: QuotaStore,
) =>
  checkHttpTokens({
    config: {
      httpTokensFile: fileOf(entries),
      secretFileCheck: 'strict',
      stateDir: undefined,
    },
    now: () => today,
    store: store ?? (await storeWith(uses)),
  });

const judged = (result: HttpTokensCheck): readonly TokenJudgement[] =>
  result.kind === 'read' ? result.names : [];

describe('checkHttpTokens', () => {
  it('says when the variable is not set', async () => {
    expect(
      await checkHttpTokens({
        config: {
          httpTokensFile: undefined,
          secretFileCheck: 'strict',
          stateDir: undefined,
        },
        now: () => today,
      }),
    ).toEqual({ kind: 'unset' });
  });

  it('refuses a file the server refuses, by the check of the configuration', async () => {
    const missing = await checkHttpTokens({
      config: {
        httpTokensFile: join(folder, 'missing.yaml'),
        secretFileCheck: 'strict',
        stateDir: undefined,
      },
      now: () => today,
    });
    expect(missing).toEqual({
      kind: 'refused',
      code: 'bearer_tokens_file_missing',
    });
    const shared = fileOf([entry({})], 0o666);
    const strict = await checkHttpTokens({
      config: {
        httpTokensFile: shared,
        secretFileCheck: 'strict',
        stateDir: undefined,
      },
      now: () => today,
    });
    expect(strict).toEqual({
      kind: 'refused',
      code: 'bearer_tokens_file_mode',
    });
    // The relaxed check of the official image reads it, as the server does.
    const relaxed = await checkHttpTokens({
      config: {
        httpTokensFile: shared,
        secretFileCheck: 'relaxed',
        stateDir: undefined,
      },
      now: () => today,
      store: createMemoryQuotaStore(),
    });
    expect(relaxed.kind).toBe('read');
  });

  it('refuses a file with a broken entry by the path of its field, never its values', async () => {
    const canary = 'kanarienvogel-7';
    const text = serializeBearerTokens([entry({ name: canary })]).replace(
      /sha256: \S+/u,
      'sha256: zz',
    );
    files += 1;
    const path = join(folder, `http-tokens-${String(files)}.yaml`);
    writeFileSync(path, text, { mode: 0o600 });
    chmodSync(path, 0o600);
    const result = await checkHttpTokens({
      config: {
        httpTokensFile: path,
        secretFileCheck: 'strict',
        stateDir: undefined,
      },
      now: () => today,
    });
    expect(result).toMatchObject({ kind: 'refused' });
    expect(result.kind === 'refused' ? result.field : undefined).toBeDefined();
    for (const showValues of [false, true]) {
      const section = httpTokensSection(result, { showValues, oauth: false });
      expect(section.findings).toBe(1);
      expect(section.lines.join('\n')).not.toContain(canary);
      expect(section.lines.join('\n')).not.toContain(path);
    }
  });

  it('takes the day of UTC, at its last second and at the first of the next', async () => {
    const entries = [entry({ name: 'alpha', expiresAt: '2026-12-06' })];
    const at = async (time: string) =>
      checkHttpTokens({
        config: {
          httpTokensFile: fileOf(entries),
          secretFileCheck: 'strict',
          stateDir: undefined,
        },
        now: () => Date.parse(time),
        store: createMemoryQuotaStore(),
      });
    expect(judged(await at('2026-12-06T23:59:59Z'))).toMatchObject([
      { kind: 'judged', name: 'alpha', daysLeft: 0, lastUse: null },
    ]);
    // A day later the name holds no more: judged by its ended entry,
    // without a last use.
    expect(judged(await at('2026-12-07T00:00:00Z'))).toMatchObject([
      { kind: 'judged', name: 'alpha', daysLeft: -1, lastUse: undefined },
    ]);
  });

  it('judges each name by the entries that hold today, sorted as token list sorts them', async () => {
    const result = await check(
      [
        entry({ name: 'zeta' }),
        // A rotation: the old entry ends in a week, the new one holds long.
        entry({
          name: 'alpha',
          createdAt: '2026-06-01',
          expiresAt: '2026-12-13',
        }),
        entry({
          name: 'alpha',
          createdAt: '2026-12-06',
          expiresAt: '2027-06-04',
        }),
      ],
      { alpha: '2026-12-05' },
    );
    expect(judged(result)).toEqual([
      {
        kind: 'judged',
        name: 'alpha',
        expiresAt: '2027-06-04',
        daysLeft: 180,
        lastUse: '2026-12-05',
        createdAt: '2026-06-01',
        daysUnused: 1,
      },
      {
        kind: 'judged',
        name: 'zeta',
        expiresAt: '2027-05-25',
        daysLeft: 170,
        lastUse: null,
        createdAt: '2026-11-26',
        daysUnused: 10,
      },
    ]);
  });

  it('judges a name whose entries all ended by the last of them, and one whose entries all lie ahead not at all', async () => {
    const result = await check([
      entry({ name: 'old', createdAt: '2026-01-01', expiresAt: '2026-06-30' }),
      entry({ name: 'old', createdAt: '2026-01-01', expiresAt: '2026-12-05' }),
      entry({ name: 'soon', createdAt: '2026-12-07', expiresAt: '2027-06-01' }),
    ]);
    expect(judged(result)).toEqual([
      {
        kind: 'judged',
        name: 'old',
        expiresAt: '2026-12-05',
        daysLeft: -1,
        lastUse: undefined,
        createdAt: '2026-01-01',
        daysUnused: undefined,
      },
      { kind: 'ahead', name: 'soon' },
    ]);
  });

  it('checks no use of a name the store cannot read, and still reads the others', async () => {
    const memory = await storeWith({ beta: '2026-12-01' });
    const failing: QuotaStore = {
      ...memory,
      readLastUse: (tenantId, key) =>
        key === bearerLastUseKey('alpha')
          ? Promise.reject(new Error('disk'))
          : memory.readLastUse(tenantId, key),
    };
    const result = await check(
      [entry({ name: 'alpha' }), entry({ name: 'beta' })],
      {},
      failing,
    );
    expect(
      judged(result).map((name) =>
        name.kind === 'judged' ? [name.lastUse, name.daysUnused] : [],
      ),
    ).toEqual([
      [undefined, undefined],
      ['2026-12-01', 5],
    ]);
  });

  it('reads the last uses from the folder of state when no store is given', async () => {
    const result = await checkHttpTokens({
      config: {
        httpTokensFile: fileOf([entry({})]),
        secretFileCheck: 'strict',
        // A folder without the folder of the counters: nothing to read.
        stateDir: join(folder, 'no-state'),
      },
      now: () => today,
    });
    expect(judged(result)).toMatchObject([
      { name: 'claude-code-office', lastUse: undefined },
    ]);
  });
});

/** One judged name, as the section gets it. */
const name = (
  overrides: Partial<Extract<TokenJudgement, { kind: 'judged' }>>,
): TokenJudgement => ({
  kind: 'judged',
  name: 'claude-code-office',
  expiresAt: '2027-05-25' as IsoDate,
  daysLeft: 170,
  lastUse: '2026-12-01' as IsoDate,
  createdAt: '2026-11-26' as IsoDate,
  daysUnused: 5,
  ...overrides,
});

const hidden = { showValues: false, oauth: false };
const shown = { showValues: true, oauth: false };
const heading =
  'Bearer-Tokens aus der Datei von ‹ECCLIUM_HTTP_TOKENS_FILE›, je Name, gezählt in der Reihenfolge von ‹ecclium token list›. Die Namen und Tage zeigt ‹--show-values›.';
const expiring =
  ' Danach kann sich ein Client mit diesem Token nicht mehr anmelden. Ersetzen Sie es rechtzeitig mit ‹ecclium token rotate›; sieben Tage lang gelten dann beide Tokens.';
const unused =
  ' Ein Token, das kein Client braucht, kann nur noch in falsche Hände geraten. Entfernen Sie es mit ‹ecclium token revoke›, wenn kein Client es mehr braucht.';

describe('httpTokensSection', () => {
  it('numbers the names and shows neither names nor days without --show-values', () => {
    const section = httpTokensSection(
      { kind: 'read', names: [name({}), name({ name: 'zeta' })] },
      hidden,
    );
    expect(section).toEqual({
      lines: [heading, '  Token 1: kein Befund.', '  Token 2: kein Befund.'],
      findings: 0,
    });
    expect(
      httpTokensSection({ kind: 'read', names: [name({})] }, shown).lines,
    ).toEqual([
      'Bearer-Tokens aus der Datei von ‹ECCLIUM_HTTP_TOKENS_FILE›, je Name:',
      '  Token ‹claude-code-office›: kein Befund (gilt bis und mit 25.05.2027, zuletzt benutzt am 01.12.2026).',
    ]);
  });

  it('makes a name that holds 30 days or less a finding, and 31 days not', () => {
    expect(
      httpTokensSection(
        {
          kind: 'read',
          names: [name({ daysLeft: 30 }), name({ daysLeft: 31 })],
        },
        hidden,
      ),
    ).toEqual({
      lines: [
        heading,
        `  Befund: Token 1 läuft in höchstens 30 Tagen ab.${expiring}`,
        '  Token 2: kein Befund.',
      ],
      findings: 1,
    });
    expect(
      httpTokensSection(
        { kind: 'read', names: [name({ daysLeft: 0 })] },
        hidden,
      ).findings,
    ).toBe(1);
  });

  it('makes a name that holds no more a finding', () => {
    expect(
      httpTokensSection(
        {
          kind: 'read',
          names: [
            name({
              daysLeft: -1,
              expiresAt: '2026-12-05' as IsoDate,
              lastUse: undefined,
              daysUnused: undefined,
            }),
          ],
        },
        shown,
      ).lines.at(-1),
    ).toBe(
      '  Befund: Token ‹claude-code-office› gilt nicht mehr (gilt bis und mit 05.12.2026). Ein Client mit diesem Token kann sich nicht mehr anmelden. Ersetzen Sie es mit ‹ecclium token rotate› oder entfernen Sie es mit ‹ecclium token revoke›.',
    );
  });

  it('makes a name unused for more than 90 days a finding, and 90 days not', () => {
    expect(
      httpTokensSection(
        {
          kind: 'read',
          names: [
            name({ daysUnused: 90 }),
            name({ daysUnused: 91 }),
            name({ daysUnused: 120, lastUse: null }),
          ],
        },
        hidden,
      ),
    ).toEqual({
      lines: [
        heading,
        '  Token 1: kein Befund.',
        `  Befund: Token 2 ist seit über 90 Tagen nicht benutzt.${unused}`,
        `  Befund: Token 3 ist seit über 90 Tagen nicht benutzt.${unused}`,
      ],
      findings: 2,
    });
    expect(
      httpTokensSection(
        {
          kind: 'read',
          names: [name({ daysUnused: 120, lastUse: null, daysLeft: 20 })],
        },
        shown,
      ),
    ).toEqual({
      lines: [
        'Bearer-Tokens aus der Datei von ‹ECCLIUM_HTTP_TOKENS_FILE›, je Name:',
        `  Befund: Token ‹claude-code-office› läuft in höchstens 30 Tagen ab (gilt bis und mit 25.05.2027, nie benutzt, erstellt am 26.11.2026).${expiring}`,
        `  Befund: Token ‹claude-code-office› ist seit über 90 Tagen nicht benutzt (gilt bis und mit 25.05.2027, nie benutzt, erstellt am 26.11.2026).${unused}`,
      ],
      findings: 2,
    });
  });

  it('says when the use of a name is not checked, and when a name lies ahead', () => {
    const notRead =
      'letzter Gebrauch nicht geprüft, weil er sich im Ordner der Zähler im Zustandsordner nicht lesen liess.';
    expect(
      httpTokensSection(
        {
          kind: 'read',
          names: [
            name({ lastUse: undefined, daysUnused: undefined }),
            name({ lastUse: undefined, daysUnused: undefined, daysLeft: 3 }),
            { kind: 'ahead', name: 'soon' },
          ],
        },
        hidden,
      ),
    ).toEqual({
      lines: [
        heading,
        `  Token 1: kein Befund zum Ablauf; ${notRead}`,
        `  Befund: Token 2 läuft in höchstens 30 Tagen ab.${expiring}`,
        `  Token 2: ${notRead}`,
        '  Token 3: nicht geprüft, weil es erst ab einem späteren Tag gilt. Prüfen Sie die Uhr.',
      ],
      findings: 1,
    });
  });

  it('counts a file the server refuses, and one without a token unless OAuth signs in', () => {
    expect(
      httpTokensSection(
        { kind: 'refused', code: 'bearer_tokens_file_mode' },
        hidden,
      ),
    ).toEqual({
      lines: [
        'Befund: Bearer-Tokens: Gruppe oder andere Benutzer dürfen die Datei aus ‹ECCLIUM_HTTP_TOKENS_FILE› ändern. Wer sie schreiben darf, bestimmt, wer den Server benutzen darf. Geben Sie ihr die Rechte 600. So startet der Server über HTTP nicht.',
      ],
      findings: 1,
    });
    expect(httpTokensSection({ kind: 'read', names: [] }, hidden)).toEqual({
      lines: [
        'Befund: Die Datei aus ‹ECCLIUM_HTTP_TOKENS_FILE› hält kein Token, und ohne OAuth kann sich so kein Client anmelden. Legen Sie mit ‹ecclium token create› ein Token an.',
      ],
      findings: 1,
    });
    expect(
      httpTokensSection(
        { kind: 'read', names: [] },
        { showValues: false, oauth: true },
      ),
    ).toEqual({
      lines: [
        'Bearer-Tokens: Die Datei aus ‹ECCLIUM_HTTP_TOKENS_FILE› hält kein Token. Clients melden sich über OAuth an.',
      ],
      findings: 0,
    });
    expect(httpTokensSection({ kind: 'unset' }, hidden)).toEqual({
      lines: [
        'Bearer-Tokens: keine, weil ‹ECCLIUM_HTTP_TOKENS_FILE› nicht gesetzt ist. Clients melden sich nur über OAuth an.',
      ],
      findings: 0,
    });
  });
});
