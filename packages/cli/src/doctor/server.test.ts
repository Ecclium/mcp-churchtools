import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type BearerTokenEntry,
  createBearerToken,
  type EccliumConfig,
  hashBearerToken,
  loadConfig,
  serializeBearerTokens,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
  OAuthHttpTransportOptions,
  OAuthTransport,
} from '@ecclium/mcp-churchtools-core/http';
import { createFileQuotaStore } from '@ecclium/mcp-churchtools-core/composition';
import {
  bearerLastUseKey,
  type IsoDate,
  type TenantId,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  assertNoCanary,
  createChurchToolsDouble,
  createOAuthServiceDouble,
  createTestIssuer,
  doubleOrigin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, describe, expect, it } from 'vitest';

import { exitCodes } from '../exit-codes.js';
import { run } from '../main.js';
import { auditAnchorText, warningText } from '../messages/index.js';
import { createStdioCatalog } from '../stdio/catalog.js';
import { runDoctor } from './doctor.js';
import type { DoctorTarget } from './options.js';
import type { ImageFileSystem } from './image.js';
import { oauthMetadataText } from '../serve-http/texts.js';
import { secretFileCheckRelaxedText } from './texts.js';

// `ecclium doctor` and `ecclium doctor --http` over real temporary
// folders, the loader of the server and the double of ChurchTools for
// ct_whoami with the token of the server. A canary in every folder and in
// the token, so that a path or a secret in the report would show. All
// data are made up.

const day = Date.parse('2026-12-06T10:00:00Z');

// The official image the test plays, built on the given day; no test
// depends on the file system of the host.
const imageOf = (built: string): ImageFileSystem => ({
  lstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100444 }),
  readFileSync: () => `${built}\n`,
});
const outsideImage: ImageFileSystem = {
  lstatSync: () => {
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  },
  readFileSync: () => {
    throw new Error('not read outside the image');
  },
};
const json = { headers: { 'content-type': 'application/json' } };

const cleanup: string[] = [];
const open: { readonly close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(
    open.splice(0).map((double) => double.close().catch(() => undefined)),
  );
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The rights the tools of a server require, as a granted answer of
// ChurchTools; the right to edit categories lists the given categories.
const rightsOf = (
  config: Pick<EccliumConfig, 'readOnly' | 'toolsets'>,
  categories: readonly number[] = [],
): Record<string, Record<string, true | number[]>> => {
  const granted: Record<string, Record<string, true | number[]>> = {};
  for (const entry of createStdioCatalog(config).list()) {
    for (const { module, right } of entry.meta.requiredRights) {
      granted[module] ??= {};
      granted[module][right] =
        module === 'churchwiki' && right === 'edit category'
          ? [...categories]
          : true;
    }
  }
  return granted;
};

const privateDir = (path: string): string => {
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
};

const privateFile = (path: string, text: string): string => {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
};

/** What a test sets up differently. */
interface SetupOptions {
  /** Variables to set or, with undefined, to leave out. */
  readonly extra?: Readonly<Record<string, string | undefined>>;
  /** The rights of the account; by default what the default server needs. */
  readonly rights?: unknown;
  /** The status of whoami, 200 by default. */
  readonly whoamiStatus?: number;
  /**
   * The header Date of the answers of ChurchTools, by default the time of
   * the clock of the test; null leaves it out.
   */
  readonly date?: string | null;
  /**
   * A server over stdio that writes to the wiki, with the categories of
   * the targets of its interactive part.
   */
  readonly writing?: {
    readonly categories: readonly number[];
    /** The last days of standing approvals of a page (ADR 0085). */
    readonly standing?: readonly string[];
  };
  /**
   * The entries of the file of the bearer tokens; by default one that
   * holds long and came into being ten days ago.
   */
  readonly tokens?: readonly BearerTokenEntry[];
}

/** One entry of the file of the bearer tokens. */
const tokenEntry = (
  overrides: Partial<BearerTokenEntry> = {},
): BearerTokenEntry => ({
  name: 'claude-code-office',
  sha256: hashBearerToken(createBearerToken()),
  scopes: ['read'],
  createdAt: '2026-11-26',
  expiresAt: '2027-05-25',
  ...overrides,
});

const setup = (options: SetupOptions = {}) => {
  const pathCanary = makeCanary('token');
  const base = mkdtempSync(
    join(tmpdir(), `ecclium-doctor-server-${pathCanary.cores[0] ?? ''}-`),
  );
  cleanup.push(base);
  const stateDir = privateDir(join(base, 'state'));
  const configDir = privateDir(join(base, 'config'));
  const token = makeCanary('token');
  const tokenFile = privateFile(
    join(configDir, 'ct-token'),
    `${token.value}\n`,
  );
  const tokensFile = privateFile(
    join(configDir, 'http-tokens.yaml'),
    serializeBearerTokens(options.tokens ?? [tokenEntry()]),
  );
  const environment: Record<string, string | undefined> = {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenFile,
    ECCLIUM_STATE_DIR: stateDir,
    ECCLIUM_HTTP_TOKENS_FILE: tokensFile,
  };
  if (options.writing !== undefined) {
    const targets = options.writing.categories.map((id) => ({
      target: { kind: 'wiki_category', id, name: `Kategorie ${String(id)}` },
      tools: ['ct_wiki_page_create'],
      maxPerDay: 4,
    }));
    const standing = (options.writing.standing ?? []).map((until, index) => ({
      target: {
        kind: 'wiki_page',
        categoryId: 1,
        guid: `00000000-0000-4000-8000-00000000000${String(index)}`,
        name: 'Wochenbericht',
      },
      tools: ['ct_wiki_page_update'],
      maxPerDay: 1,
      standing: [{ identity: 'stdio:geplante-aufgabe', until }],
    }));
    // The folder of the kill switches, which a server that writes needs.
    privateDir(join(stateDir, 'stop'));
    Object.assign(environment, {
      ECCLIUM_READ_ONLY: 'false',
      ECCLIUM_TOOLSETS: 'wiki',
      ECCLIUM_KEYS_DIR: privateDir(join(base, 'keys')),
      ECCLIUM_MARKER_KEY_FILE: privateFile(
        join(configDir, 'marker-key'),
        `${createHash('sha256').update('doctor-marker').digest('hex')}\n`,
      ),
      ECCLIUM_POLICY_FILE: privateFile(
        join(configDir, 'policy.json'),
        JSON.stringify({
          schema: 'policy.v1',
          interactive: {
            inquiriesTo: 'Sekretariat',
            targets: [...targets, ...standing],
          },
        }),
      ),
    });
  }
  for (const [name, value] of Object.entries(options.extra ?? {})) {
    if (value === undefined) Reflect.deleteProperty(environment, name);
    else environment[name] = value;
  }

  const rights = options.rights ?? rightsOf({ readOnly: true, toolsets: [] });
  const requests: string[] = [];
  const date =
    options.date === undefined ? new Date(day).toUTCString() : options.date;
  const answer = {
    headers: {
      'content-type': 'application/json',
      ...(date === null ? {} : { date }),
    },
  };
  const createTransport = (given: HttpTransportOptions): HttpTransport => {
    const double = createChurchToolsDouble({
      token: given.token,
      origin: given.origin,
      logger: given.logger,
    });
    open.push(double);
    const headers = { authorization: `Login ${token.value}` };
    double
      .intercept({
        path: '/api/whoami?only_allow_authenticated=true',
        method: 'GET',
        headers,
      })
      .reply(() => {
        requests.push('whoami');
        return {
          statusCode: options.whoamiStatus ?? 200,
          data: JSON.stringify({
            data: {
              id: 7,
              guid: '00000000-0000-0000-0000-000000000007',
              firstName: 'Max',
              lastName: 'Mustermann',
              email: 'max.mustermann@example.org',
            },
          }),
          responseOptions: answer,
        };
      })
      .persist();
    double
      .intercept({ path: '/api/permissions/global', method: 'GET', headers })
      .reply(() => {
        requests.push('permissions');
        return {
          statusCode: 200,
          data: JSON.stringify({ data: rights }),
          responseOptions: answer,
        };
      })
      .persist();
    double
      .intercept({ path: () => true, method: 'GET' })
      .reply(() => {
        requests.push('other');
        return { statusCode: 401, data: '{}', responseOptions: json };
      })
      .persist();
    return double.transport;
  };

  const auditLines = (): readonly Record<string, unknown>[] => {
    const folder = join(stateDir, 'audit');
    return readdirSync(folder)
      .filter((name) => name.endsWith('.jsonl'))
      .flatMap((name) =>
        readFileSync(join(folder, name), 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as Record<string, unknown>),
      );
  };

  const doctor = async (
    call: {
      readonly target?: Exclude<DoctorTarget, 'runner'>;
      readonly showValues?: boolean;
      readonly load?: typeof loadConfig;
      readonly imageFiles?: ImageFileSystem;
      readonly createOAuthTransport?: (
        options: OAuthHttpTransportOptions,
      ) => OAuthTransport;
    } = {},
  ) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const logs: string[] = [];
    const decoder = new TextDecoder();
    const code = await runDoctor({
      environment,
      execArgv: [],
      createOAuthTransport: call.createOAuthTransport,
      target: call.target ?? 'stdio',
      showValues: call.showValues ?? false,
      output: {
        stdout: (line) => stdout.push(line) > 0,
        stderr: (line) => stderr.push(line) > 0,
      },
      load: call.load ?? loadConfig,
      createTransport,
      writeSync: (_fd, buffer, offset, length) => {
        logs.push(decoder.decode(buffer.subarray(offset, offset + length)));
        return length;
      },
      now: () => day,
      imageFiles: call.imageFiles ?? imageOf('2026-11-26'),
    });
    assertNoCanary(
      [stdout, stderr, logs],
      [pathCanary, token],
      'the report of ecclium doctor',
    );
    return { code, stdout, stderr, logs };
  };

  return {
    doctor,
    environment,
    requests,
    auditLines,
    createTransport,
    stateDir,
  };
};

// The findings, without their indent.
// The events of the log lines, in order.
const eventsOf = (logs: readonly string[]): readonly unknown[] =>
  logs.map((line) => (JSON.parse(line) as Record<string, unknown>)['event']);

const findings = (lines: readonly string[]): readonly string[] =>
  lines
    .map((line) => line.trimStart())
    .filter((line) => line.startsWith('Befund: '));

// The findings of the bearer tokens.
const tokenFindings = (lines: readonly string[]): readonly string[] =>
  findings(lines).filter((line) => line.includes('Token'));

// The sign-in service, under placeholder names (RFC 2606) other than the
// example of the texts, so that a test can tell whether a line names it.
const issuerUrl = 'https://auth.example.net/realms/gemeinde';
const keysPath = '/realms/gemeinde/protocol/openid-connect/certs';

// A double of the sign-in service for each transport the start builds,
// and how often each was destroyed.
const signInService = (
  options: {
    readonly down?: boolean;
    readonly keys?: number;
    readonly metadata?: Readonly<Record<string, unknown>>;
  } = {},
) => {
  const ends: number[] = [];
  const jwks = {
    keys: Array.from(
      { length: options.keys ?? 1 },
      () => createTestIssuer('ES256').jwks.keys,
    ).flat(),
  };
  const create = (given: OAuthHttpTransportOptions): OAuthTransport => {
    const double = createOAuthServiceDouble({
      origin: given.origin,
      paths: given.paths,
      logger: given.logger,
      clock: given.clock,
    });
    open.push(double);
    for (const path of given.paths) {
      const interceptor = double.intercept({ path, method: 'GET' });
      if (options.down === true) {
        interceptor.replyWithError(new Error('down')).persist();
        continue;
      }
      interceptor
        .reply(() => ({
          statusCode: 200,
          data: JSON.stringify(
            path === keysPath
              ? jwks
              : {
                  issuer: issuerUrl,
                  jwks_uri: `https://auth.example.net${keysPath}`,
                  ...options.metadata,
                },
          ),
          responseOptions: json,
        }))
        .persist();
    }
    const index = ends.push(0) - 1;
    return Object.freeze({
      get: (path: string) => double.transport.get(path),
      close: () => double.transport.close(),
      destroy: async () => {
        ends[index] = (ends[index] ?? 0) + 1;
        await double.transport.destroy();
      },
    });
  };
  return { create, ends };
};

describe('ecclium doctor for a server', () => {
  it('checks the server over stdio without an option', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_HTTP_TOKENS_FILE: undefined },
    });
    const { code, stdout, stderr } = await doctor();
    expect(stderr).toEqual([auditAnchorText]);
    expect(code).toBe(exitCodes.ok);
    expect(stdout[0]).toBe(
      'Prüfung durch ‹ecclium doctor›: der Server über stdio, mit der Konfiguration, mit der ‹ecclium stdio› startet. Den Server über HTTP prüft ‹ecclium doctor --http›, den Runner ‹ecclium doctor --runner›.',
    );
    expect(stdout[1]).toBe(
      'Die Konfiguration des Servers über stdio ist gültig. Einzelheiten zeigt ‹ecclium config check›.',
    );
    // The policy as config check shows it; its finding does not count.
    expect(findings(stdout)).toEqual([
      expect.stringContaining(
        'Befund: Der interaktive Teil hat keine Einträge.',
      ) as string,
    ]);
    expect(stdout).toContain(
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('keeps the copies of the audit lines out of the terminal and shows the anchor at the end', async () => {
    const { doctor } = setup();
    const { code, stderr, logs } = await doctor();
    expect(code).toBe(exitCodes.ok);
    // The reading of ct_whoami leaves its copies in the audit file only;
    // the closing lines of the file follow the line that names them.
    expect(eventsOf(logs)).toEqual(['audit_file_closed', 'audit_chain_anchor']);
    expect(stderr).toEqual([auditAnchorText]);
  });

  it('ends with the clock, the age of the image and the result', async () => {
    const { doctor } = setup();
    const stdio = await doctor();
    expect(stdio.code).toBe(exitCodes.ok);
    expect(stdio.stdout.slice(-3)).toEqual([
      'Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
      'Alter des Images: 10 Tage, Kontext vom 26.11.2026.',
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    ]);
    const http = await doctor({ target: 'http' });
    expect(http.stdout.slice(-5)).toEqual([
      '  Token 1: kein Befund.',
      'Anmeldedienst: keiner, weil ‹ECCLIUM_OAUTH_ISSUER› nicht gesetzt ist. Clients melden sich nur mit Bearer-Tokens an.',
      'Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
      'Alter des Images: 10 Tage, Kontext vom 26.11.2026.',
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    ]);
  });

  it('gives a hint for an image of 30 days and still ends with 0', async () => {
    const { doctor } = setup();
    const { code, stdout } = await doctor({
      imageFiles: imageOf('2026-11-06'),
    });
    expect(code).toBe(exitCodes.ok);
    expect(stdout.at(-2)).toBe(
      'Hinweis: Das Image ist 30 Tage alt, Kontext vom 06.11.2026. Prüfen Sie, ob es eine neuere Fassung von Ecclium gibt, beim Self-Hosting mit «./update.sh --check». Ab 91 Tagen ist das Alter ein Befund.',
    );
  });

  it('counts an image older than 90 days as a finding, and checks no age outside the image', async () => {
    const { doctor } = setup();
    const old = await doctor({ imageFiles: imageOf('2026-09-06') });
    expect(old.code).toBe(exitCodes.dataError);
    expect(findings(old.stdout)).toContain(
      'Befund: Das Image ist älter als 90 Tage: 91 Tage, Kontext vom 06.09.2026. Seine Basis-Images von Node.js und Debian sind per Digest fest, darum macht ein neues Bauen aus demselben Kontext nichts jünger. Aktualisieren Sie Ecclium auf eine neuere Fassung.',
    );
    expect(old.stdout).toContain(
      'Ergebnis: 1 Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
    const outside = await doctor({ imageFiles: outsideImage });
    expect(outside.code).toBe(exitCodes.ok);
    expect(outside.stdout).toContain(
      'Alter des Images: nicht geprüft, weil ‹ecclium doctor› nicht im offiziellen Image läuft.',
    );
  });

  it('reads the rights of the account of the server with ct_whoami, in the mode operator and with a line in the audit', async () => {
    const { doctor, requests, auditLines } = setup();
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.ok);
    expect(stdout).toContain(
      'Konto des Servers, Rechte gelesen mit ‹ct_whoami› mit dem Token des Servers und vermerkt im Audit:',
    );
    expect(stdout).toContain(
      '  Rechte: keine, die seine Tools nicht brauchen.',
    );
    expect(stdout).toContain(
      'Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
    );
    expect(requests).toEqual(['whoami', 'permissions']);
    const lines = auditLines().filter((line) => line['tool'] === 'ct_whoami');
    expect(lines.map((line) => line['mode'])).toEqual(['operator']);
    // No name of the account and no host without --show-values.
    expect(stdout.join('\n')).not.toContain('Mustermann');
    expect(stdout.join('\n')).not.toContain(new URL(doubleOrigin).hostname);
  });

  it('reports rights the tools of the server do not need', async () => {
    const { doctor } = setup({ rights: { churchcal: { view: true } } });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      'Befund: Rechte, die seine Tools nicht brauchen: ‹churchcal› ‹view›.',
    );
    expect(stdout).toContain(
      'Ergebnis: 1 Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('reports rights to write on a server that only reads, on a line of their own', async () => {
    const wiki = { readOnly: true, toolsets: ['wiki'] } as const;
    const { doctor } = setup({
      extra: { ECCLIUM_TOOLSETS: 'wiki' },
      rights: {
        ...rightsOf(wiki),
        churchwiki: { ...rightsOf(wiki)['churchwiki'], 'edit category': [7] },
      },
    });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    // The policy shows first, its finding does not count.
    expect(findings(stdout)).toEqual([
      expect.stringContaining(
        'Der interaktive Teil hat keine Einträge.',
      ) as string,
      'Befund: Rechte zum Schreiben, obwohl der Server mit ‹ECCLIUM_READ_ONLY› nur liest: ‹churchwiki› ‹edit category›. Entziehen Sie sie dem Konto, der Server braucht sie nicht.',
    ]);
  });

  it('reports rights the tools of the server need and the account lacks', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_TOOLSETS: 'calendars' },
      rights: {},
    });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      'Befund: Rechte, die seine Tools brauchen und die ‹ct_whoami› nicht zeigt: ‹churchcal› ‹view category›, ‹churchresource› ‹view resource›. Ein Tool liefert dann womöglich weniger oder nichts, und ein Schreibvorgang scheitert am Recht. Schalten Sie Toolsets ab, die der Server nicht braucht. Rechte aus einer Gruppe zeigt ‹ct_whoami› womöglich nicht.',
    );
    // The same rights granted: no finding about the account.
    const granted = setup({
      extra: { ECCLIUM_TOOLSETS: 'calendars' },
      rights: rightsOf({ readOnly: true, toolsets: ['calendars'] }),
    });
    const second = await granted.doctor();
    expect(second.code).toBe(exitCodes.ok);
  });

  // ADR 0083: with all, the assignments name every person without the
  // right to see persons, which any other tool of persons still needs.
  it.each([
    ['visible-persons', 'events', true],
    ['all', 'events', false],
    ['all', 'events,persons', true],
  ] as const)(
    'with the names of assignments %s and the toolsets %s, reports the missing right to see persons: %s',
    async (names, toolsets, reported) => {
      const { doctor } = setup({
        extra: {
          ECCLIUM_TOOLSETS: toolsets,
          ECCLIUM_ASSIGNMENT_NAMES: names,
        },
        rights: {
          churchservice: { 'view events': [1], 'view servicegroup': [1] },
        },
      });
      const { stdout } = await doctor();
      expect(findings(stdout).join().includes('‹view alldata›')).toBe(reported);
    },
  );

  it('counts no right to read as too wide with the toolset api, but a right to write', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_TOOLSETS: 'api' },
      rights: { churchcal: { view: true } },
    });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.ok);
    expect(stdout).toContain(
      '  Mit dem Toolset ‹api› liest der Server, was das Konto lesen darf. Ein Recht zum Lesen zählt darum nie als zu weit.',
    );
    const writes = setup({
      extra: { ECCLIUM_TOOLSETS: 'api' },
      rights: { churchwiki: { 'edit category': [7] } },
    });
    const second = await writes.doctor();
    expect(second.code).toBe(exitCodes.dataError);
    expect(findings(second.stdout)).toContain(
      'Befund: Rechte zum Schreiben, obwohl der Server mit ‹ECCLIUM_READ_ONLY› nur liest: ‹churchwiki› ‹edit category›. Entziehen Sie sie dem Konto, der Server braucht sie nicht.',
    );
  });

  it('judges a list of categories cut short only when the targets of the interactive part limit it', async () => {
    const twelve = Array.from({ length: 12 }, (_, index) => index + 1);
    const ten = twelve.slice(0, 10);
    const writing = { readOnly: false, toolsets: ['wiki'] } as const;
    // Ten targets and twelve categories: ct_whoami shows the lowest ten,
    // which all fit, so the right is not judged whole.
    const limited = setup({
      writing: { categories: ten },
      rights: rightsOf(writing, twelve),
    });
    const first = await limited.doctor();
    expect(first.code).toBe(exitCodes.dataError);
    expect(findings(first.stdout)).toEqual([
      'Befund: Das Konto darf in mehr als 10 Kategorien des Wikis oder in mehr als 10 Kalendern schreiben. ‹ct_whoami› nennt nur die ersten 10, darum prüft ‹ecclium doctor› das Recht ‹edit category› nicht ganz.',
    ]);
    // A target among the categories beyond the tenth is never missing.
    const beyondTen = setup({
      writing: { categories: [...ten.slice(1), 12] },
      rights: rightsOf(writing, twelve),
    });
    const second = await beyondTen.doctor();
    expect(findings(second.stdout)).toEqual([
      'Befund: Rechte, die seine Tools nicht brauchen: ‹churchwiki› ‹edit category›.',
    ]);
    // Without a target the server may write to every category, so the
    // list is not judged.
    const open = setup({
      writing: { categories: [] },
      rights: rightsOf(writing, twelve),
    });
    const third = await open.doctor();
    expect(
      findings(third.stdout).filter((line) => line.includes('Kategorien')),
    ).toEqual([]);
  });

  // By the clock of the check, and not as a finding: the operator chose it
  // (ADR 0085).
  it('names each standing approval with its last day', async () => {
    const { doctor } = setup({
      writing: { categories: [1], standing: ['2026-12-05', '2026-12-06'] },
      rights: rightsOf({ readOnly: false, toolsets: ['wiki'] }, [1]),
    });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.ok);
    const lines = stdout.filter((line) => line.startsWith('  Dauerfreigabe'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(
      'Eintrag 2 für stdio:[verborgen], abgelaufen am Ende des UTC-Tags 2026-12-05',
    );
    expect(lines[1]).toContain('Eintrag 3 für stdio:[verborgen], bis und mit');
  });

  // The entry of a page stands for its category, so an account that may
  // write to another one is reported (ADR 0085).
  it('reports a right to write beyond the page of a standing approval', async () => {
    const found = async (granted: readonly number[]) => {
      const { stdout } = await setup({
        writing: { categories: [], standing: ['2026-12-06'] },
        rights: rightsOf({ readOnly: false, toolsets: ['wiki'] }, granted),
      }).doctor();
      return findings(stdout);
    };
    expect(await found([1])).toEqual([]);
    expect(await found([1, 2])).toEqual([
      'Befund: Rechte, die seine Tools nicht brauchen: ‹churchwiki› ‹edit category›.',
    ]);
  });

  it('counts the empty interactive part only when the server offers tools to write', async () => {
    const counted =
      '  Der Befund zum leeren interaktiven Teil zählt für den Exit-Code, weil der Server Tools zum Schreiben anbietet. Ohne solche Tools, etwa mit ‹ECCLIUM_READ_ONLY›, zählt er nicht.';
    const empty =
      '  Befund: Der interaktive Teil hat keine Einträge. Bestätigte Schreibvorgänge dürfen dann auf jedes Ziel, das das Dienstkonto schreiben darf, ausser bei Gruppen und Diensten. Empfohlen sind Einträge für die Ziele, auf die Ecclium schreiben soll.';
    const writing = { readOnly: false, toolsets: ['wiki'] } as const;
    const open = setup({
      writing: { categories: [] },
      rights: rightsOf(writing, [1, 2]),
    });
    const written = await open.doctor();
    expect(written.code).toBe(exitCodes.dataError);
    expect(findings(written.stdout)).toEqual([empty.trimStart()]);
    expect(written.stdout[written.stdout.indexOf(empty) + 1]).toBe(counted);
    expect(written.stdout.at(-1)).toBe('Ergebnis: 1 Befund zum Server.');
    // With a target, nothing of the policy counts.
    const limited = setup({
      writing: { categories: [1, 2] },
      rights: rightsOf(writing, [1, 2]),
    });
    const fine = await limited.doctor();
    expect(fine.code).toBe(exitCodes.ok);
    expect(fine.stdout).not.toContain(counted);
    expect(fine.stdout.at(-1)).toBe('Ergebnis: kein Befund zum Server.');
    // Writes allowed, but no toolset with a tool to write: nothing can
    // reach ChurchTools, so the line stays and does not count.
    const persons = { readOnly: false, toolsets: ['persons'] } as const;
    const none = await setup({
      writing: { categories: [] },
      extra: { ECCLIUM_TOOLSETS: 'persons' },
      rights: rightsOf(persons),
    }).doctor();
    expect(none.code).toBe(exitCodes.ok);
    expect(none.stdout).toContain(empty);
    expect(none.stdout).not.toContain(counted);
    // A server that only reads never writes: the line stays and does not
    // count.
    const read = await setup().doctor();
    expect(read.code).toBe(exitCodes.ok);
    expect(read.stdout).toContain(empty);
    expect(read.stdout).not.toContain(counted);
    expect(read.stdout.at(-1)).toBe(
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('reports a clock off by more than 60 seconds against the header Date of ChurchTools', async () => {
    const consequences =
      ' Zeitstempel im Audit und in den Logs stimmen dann nicht, und was von der Zeit abhängt, etwa Anmeldungen über OAuth oder die Zeitpläne des Runners, kann scheitern oder zur falschen Zeit laufen. Lassen Sie die Uhr über NTP stellen; in einem Container gilt die Uhr des Hosts.';
    // ChurchTools two minutes ahead: the local clock is behind.
    const { doctor } = setup({ date: 'Sun, 06 Dec 2026 10:02:00 GMT' });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      `Befund: Die lokale Uhr weicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.${consequences}`,
    );
    // The seconds only with --show-values.
    const shown = await doctor({ showValues: true });
    expect(findings(shown.stdout)).toContain(
      `Befund: Die lokale Uhr geht gegenüber ChurchTools etwa 121 Sekunden nach, auf etwa 1 Sekunde genau.${consequences}`,
    );
    // One minute and the half second of the header: no finding yet.
    const near = setup({ date: 'Sun, 06 Dec 2026 10:01:00 GMT' });
    const second = await near.doctor({ showValues: true });
    expect(second.code).toBe(exitCodes.ok);
    expect(second.stdout).toContain(
      'Uhr: Die lokale Uhr geht gegenüber ChurchTools etwa 61 Sekunden nach, auf etwa 1 Sekunde genau.',
    );
  });

  it('measures the clock also from an answer with an error status', async () => {
    const { doctor } = setup({
      whoamiStatus: 401,
      date: 'Sun, 06 Dec 2026 09:58:00 GMT',
    });
    const { stdout } = await doctor({ showValues: true });
    expect(
      findings(stdout).filter((line) =>
        line.startsWith(
          'Befund: Die lokale Uhr geht gegenüber ChurchTools etwa 120 Sekunden vor,',
        ),
      ),
    ).toHaveLength(1);
  });

  it('does not count a clock it cannot read', async () => {
    const { doctor } = setup({ date: null });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.ok);
    expect(stdout).toContain(
      'Uhr: nicht geprüft, weil ChurchTools keine lesbare Uhrzeit mitschickte.',
    );
  });

  it('reports a token ChurchTools does not take', async () => {
    const { doctor } = setup({ whoamiStatus: 401 });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      'Befund: Die Rechte liessen sich nicht lesen, Fehler ‹auth›. ChurchTools nimmt das Token des Servers nicht an. Erneuern Sie das Token in der Datei aus ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›.',
    );
  });

  it('reports any other error of the read, with a hint only where one helps', async () => {
    const { doctor } = setup({ whoamiStatus: 403 });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    const line = findings(stdout).find((item) =>
      item.startsWith('Befund: Die Rechte liessen sich nicht lesen'),
    );
    expect(line).toMatch(
      /^Befund: Die Rechte liessen sich nicht lesen, Fehler ‹[a-z_]+›\.$/u,
    );
  });

  it('reports rights in a form the core does not know', async () => {
    const { doctor } = setup({ rights: { '': { view: true } } });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      'Befund: ChurchTools gab die Rechte in einer Form, die Ecclium nicht kennt. ‹ecclium doctor› prüft sie darum nicht.',
    );
  });

  it('reads nothing from ChurchTools over stdio without a folder of state', async () => {
    const { doctor, requests } = setup({
      extra: {
        ECCLIUM_STATE_DIR: undefined,
        ECCLIUM_HTTP_TOKENS_FILE: undefined,
      },
    });
    const { code, stdout } = await doctor();
    expect(code).toBe(exitCodes.ok);
    expect(requests).toEqual([]);
    expect(stdout).toContain(
      'Konto des Servers: nicht geprüft, weil ‹ECCLIUM_STATE_DIR› nicht gesetzt ist. Ohne Audit liest ‹ecclium doctor› nichts aus ChurchTools.',
    );
    expect(stdout).toContain(
      'Uhr: nicht geprüft, weil keine Antwort von ChurchTools vorliegt.',
    );
  });

  it('counts a check of the account that the audit file prevents', async () => {
    const { doctor, requests, stateDir } = setup();
    // A folder of the audit the process may not write to; the loader looks
    // only at owner and mode of the folder of state.
    mkdirSync(join(stateDir, 'audit'), { mode: 0o500 });
    chmodSync(join(stateDir, 'audit'), 0o500);
    const { code, stdout, stderr } = await doctor({ target: 'http' });
    expect(code).toBe(exitCodes.dataError);
    expect(requests).toEqual([]);
    expect(stderr).toHaveLength(1);
    expect(findings(stdout)).toContain(
      'Befund: Konto des Servers: nicht geprüft, weil sich die Audit-Datei oder der Ordner der Zähler im Zustandsordner nicht verwenden lässt; den Grund nennt die Zeile auf stderr. Ohne Audit liest ‹ecclium doctor› nichts aus ChurchTools.',
    );
  });

  it('checks the server over HTTP with --http', async () => {
    const { doctor } = setup();
    const { code, stdout } = await doctor({ target: 'http' });
    expect(code).toBe(exitCodes.ok);
    expect(stdout[0]).toBe(
      'Prüfung durch ‹ecclium doctor --http›: der Server über HTTP, mit der Konfiguration, mit der ‹ecclium serve-http› startet.',
    );
    expect(stdout[1]).toBe(
      'Die Konfiguration des Servers über HTTP ist gültig.',
    );
    expect(stdout).toContain('  Token 1: kein Befund.');
  });

  it('checks the bearer tokens over HTTP only, and hides their names without --show-values', async () => {
    // A name of the form of a name of a token, random, so that it would
    // show wherever it leaked.
    const secretName = `t${makeCanary('token').cores[0]?.toLowerCase().slice(0, 20) ?? ''}`;
    const { doctor, stateDir } = setup({
      tokens: [
        tokenEntry({ name: secretName, expiresAt: '2026-12-20' }),
        tokenEntry({ name: 'zz-unused', createdAt: '2026-06-01' }),
      ],
    });
    const { code, stdout, logs } = await doctor({ target: 'http' });
    expect(code).toBe(exitCodes.dataError);
    expect(tokenFindings(stdout)).toEqual([
      'Befund: Token 1 läuft in höchstens 30 Tagen ab. Danach kann sich ein Client mit diesem Token nicht mehr anmelden. Ersetzen Sie es rechtzeitig mit ‹ecclium token rotate›; sieben Tage lang gelten dann beide Tokens.',
      'Befund: Token 2 ist seit über 90 Tagen nicht benutzt. Ein Token, das kein Client braucht, kann nur noch in falsche Hände geraten. Entfernen Sie es mit ‹ecclium token revoke›, wenn kein Client es mehr braucht.',
    ]);
    expect([...stdout, ...logs].join('\n')).not.toContain(secretName);
    expect(stdout.at(-1)).toBe(
      'Ergebnis: 2 Befunde zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
    // With --show-values the names and days, and the last use the server
    // noted in the folder of state.
    const store = createFileQuotaStore({
      stateDir,
      clock: { now: () => day },
      pid: process.pid,
      host: 'example-host',
    });
    await store.noteLastUse(
      'default' as TenantId,
      bearerLastUseKey('zz-unused'),
      '2026-12-01' as IsoDate,
    );
    const shown = await doctor({ target: 'http', showValues: true });
    expect(shown.code).toBe(exitCodes.dataError);
    expect(shown.stdout).toContain(
      '  Token ‹zz-unused›: kein Befund (gilt bis und mit 25.05.2027, zuletzt benutzt am 01.12.2026).',
    );
    expect(tokenFindings(shown.stdout)).toEqual([
      `Befund: Token ‹${secretName}› läuft in höchstens 30 Tagen ab (gilt bis und mit 20.12.2026, nie benutzt, erstellt am 26.11.2026). Danach kann sich ein Client mit diesem Token nicht mehr anmelden. Ersetzen Sie es rechtzeitig mit ‹ecclium token rotate›; sieben Tage lang gelten dann beide Tokens.`,
    ]);
    // Over stdio the server reads no bearer token.
    const stdio = await doctor();
    expect(stdio.code).toBe(exitCodes.ok);
    expect(stdio.stdout.join('\n')).not.toContain('Bearer-Tokens');
  });

  it('reads the metadata and the keys of the sign-in service over HTTP, as the start does, and names it only with --show-values', async () => {
    const { doctor } = setup({
      extra: {
        ECCLIUM_OAUTH_ISSUER: issuerUrl,
        ECCLIUM_OAUTH_RESOURCE: 'http://127.0.0.1:8765/mcp',
      },
    });
    const service = signInService();
    const { code, stdout, logs } = await doctor({
      target: 'http',
      createOAuthTransport: service.create,
    });
    expect(code).toBe(exitCodes.ok);
    expect(stdout).toContain(
      'Anmeldedienst: Metadaten und Schlüssel sind lesbar. Der Anmeldedienst aus ‹ECCLIUM_OAUTH_ISSUER› nennt einen Schlüssel, mit dem der Server ein JWT prüfen kann.',
    );
    // A sign-in service that answers adds no line to the log.
    expect(eventsOf(logs)).toEqual(['audit_file_closed', 'audit_chain_anchor']);
    expect([...stdout, ...logs].join('\n')).not.toMatch(
      /example\.net|gemeinde/u,
    );
    // Both transports of the start end, also that of the keys.
    expect(service.ends).toEqual([1, 1]);
    const shown = await doctor({
      target: 'http',
      showValues: true,
      createOAuthTransport: signInService().create,
    });
    expect(shown.stdout).toContain(
      `Anmeldedienst: Metadaten und Schlüssel sind lesbar. Der Anmeldedienst ‹${issuerUrl}› nennt einen Schlüssel, mit dem der Server ein JWT prüfen kann.`,
    );
    const two = await doctor({
      target: 'http',
      createOAuthTransport: signInService({ keys: 2 }).create,
    });
    expect(two.stdout).toContain(
      'Anmeldedienst: Metadaten und Schlüssel sind lesbar. Der Anmeldedienst aus ‹ECCLIUM_OAUTH_ISSUER› nennt 2 Schlüssel, mit denen der Server ein JWT prüfen kann.',
    );
  });

  it('says whether the sign-in service announces client ID metadata documents, and never counts it', async () => {
    const { doctor } = setup({
      extra: {
        ECCLIUM_OAUTH_ISSUER: issuerUrl,
        ECCLIUM_OAUTH_RESOURCE: 'http://127.0.0.1:8765/mcp',
      },
    });
    const lineWith = async (metadata: Record<string, unknown>) => {
      const { code, stdout } = await doctor({
        target: 'http',
        createOAuthTransport: signInService({ metadata }).create,
      });
      expect(code).toBe(exitCodes.ok);
      return stdout.filter((line) =>
        line.includes('Client ID Metadata Documents'),
      );
    };
    const announced = { client_id_metadata_document_supported: true };
    const none = { token_endpoint_auth_methods_supported: ['none'] };
    const s256 = { code_challenge_methods_supported: ['S256'] };
    await expect(lineWith({ ...none, ...s256 })).resolves.toEqual([
      'Client ID Metadata Documents: Der Anmeldedienst kündigt sie nicht an. claude.ai und ChatGPT brauchen dort je einen vorab registrierten Client.',
    ]);
    await expect(lineWith({ ...announced, ...none, ...s256 })).resolves.toEqual(
      [
        'Client ID Metadata Documents: Der Anmeldedienst kündigt sie an, mit den Angaben, die claude.ai und ChatGPT in den Metadaten suchen. Seine Positivliste und PKCE prüft ‹ecclium doctor› nicht.',
      ],
    );
    await expect(lineWith({ ...announced, ...s256 })).resolves.toEqual([
      'Hinweis: Der Anmeldedienst kündigt Client ID Metadata Documents an, in seinen Metadaten fehlt aber ‹none› in ‹token_endpoint_auth_methods_supported›. claude.ai oder ChatGPT melden sich so womöglich nicht auf diesem Weg an.',
    ]);
    await expect(lineWith(announced)).resolves.toEqual([
      'Hinweis: Der Anmeldedienst kündigt Client ID Metadata Documents an, in seinen Metadaten fehlt aber ‹none› in ‹token_endpoint_auth_methods_supported› und ‹S256› in ‹code_challenge_methods_supported›. claude.ai oder ChatGPT melden sich so womöglich nicht auf diesem Weg an.',
    ]);
  });

  it('counts a sign-in service the start cannot read', async () => {
    const { doctor } = setup({
      extra: {
        ECCLIUM_OAUTH_ISSUER: issuerUrl,
        ECCLIUM_OAUTH_RESOURCE: 'http://127.0.0.1:8765/mcp',
      },
    });
    const service = signInService({ down: true });
    const { code, stdout, logs } = await doctor({
      target: 'http',
      createOAuthTransport: service.create,
    });
    expect(code).toBe(exitCodes.dataError);
    expect(findings(stdout)).toContain(
      `Befund: Anmeldedienst: ${oauthMetadataText('unreachable')} So startet der Server über HTTP nicht.`,
    );
    expect([...stdout, ...logs].join('\n')).not.toMatch(
      /example\.net|gemeinde/u,
    );
    expect(service.ends).toEqual([1]);
    // Over stdio the server reads no sign-in service.
    const stdio = await doctor({ createOAuthTransport: service.create });
    expect(stdio.stdout.join('\n')).not.toContain('Anmeldedienst');
    expect(service.ends).toEqual([1]);
  });

  it('counts a file of the bearer tokens the server refuses', async () => {
    const { doctor, environment } = setup();
    chmodSync(environment['ECCLIUM_HTTP_TOKENS_FILE'] ?? '', 0o666);
    const { code, stdout } = await doctor({ target: 'http' });
    expect(code).toBe(exitCodes.dataError);
    expect(tokenFindings(stdout)).toEqual([
      'Befund: Bearer-Tokens: Gruppe oder andere Benutzer dürfen die Datei aus ‹ECCLIUM_HTTP_TOKENS_FILE› ändern. Wer sie schreiben darf, bestimmt, wer den Server benutzen darf. Geben Sie ihr die Rechte 600. So startet der Server über HTTP nicht.',
    ]);
  });

  it('checks nothing with an invalid configuration and points to --runner in the environment of the runner', async () => {
    const { doctor } = setup({
      extra: {
        ECCLIUM_CHURCHTOOLS_TOKEN_FILE: undefined,
        ECCLIUM_RUNNER_TOKENS_DIR: '/var/lib/ecclium/tokens',
      },
    });
    const { code, stdout } = await doctor({ showValues: true });
    expect(code).toBe(exitCodes.invalidConfig);
    expect(stdout.slice(-2)).toEqual([
      'Mit dieser Konfiguration startet der Server über stdio nicht, darum prüft ‹ecclium doctor› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor› erneut auf.',
      'Die Umgebung setzt Variablen, die nur der Runner liest. Den Runner prüft ‹ecclium doctor --runner›.',
    ]);
    // Without a variable of the runner, no hint.
    const plain = setup({
      extra: { ECCLIUM_CHURCHTOOLS_TOKEN_FILE: undefined },
    });
    const second = await plain.doctor({ target: 'http' });
    expect(second.code).toBe(exitCodes.invalidConfig);
    expect(second.stdout.at(-1)).toBe(
      'Mit dieser Konfiguration startet der Server über HTTP nicht, darum prüft ‹ecclium doctor --http› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor --http› erneut auf.',
    );
  });

  it('counts the relaxed check of the secret files as a finding', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_SECRET_FILE_CHECK: 'relaxed' },
    });
    const inImage: typeof loadConfig = (sources) =>
      loadConfig({
        ...sources,
        imageMarkerFiles: {
          lstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100444 }),
        },
      });
    const { code, stdout } = await doctor({ load: inImage });
    expect(code).toBe(exitCodes.dataError);
    expect(stdout).toContain('Beim Start meldet der Server:');
    expect(stdout).toContain(`  - ${warningText('secret_file_check_relaxed')}`);
    expect(findings(stdout)).toContain(`Befund: ${secretFileCheckRelaxedText}`);
    expect(stdout).toContain(
      'Ergebnis: 1 Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('runs from the command line over stdio and with --http', async () => {
    const { environment, createTransport } = setup();
    const lines = (args: readonly string[]) => {
      const stdout: string[] = [];
      const decoder = new TextDecoder();
      const code = run(args, { ...environment }, [], {
        writeSync: (fd, buffer, offset, length) => {
          if (fd === 1) {
            stdout.push(
              decoder.decode(buffer.subarray(offset, offset + length)),
            );
          }
          return length;
        },
        doctor: {
          imageFiles: outsideImage,
          load: loadConfig,
          createTransport,
          writeSync: (_fd, _buffer, _offset, length) => length,
          now: () => day,
        },
      });
      return { code, stdout };
    };
    const stdio = lines(['doctor']);
    expect(await stdio.code).toBe(exitCodes.ok);
    expect(stdio.stdout.join('')).toContain('der Server über stdio');
    const http = lines(['doctor', '--http']);
    expect(await http.code).toBe(exitCodes.ok);
    expect(http.stdout.join('')).toContain('der Server über HTTP');
  });
});
