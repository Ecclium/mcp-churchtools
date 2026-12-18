import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { createBearerToken } from '../../packages/core/src/bearer/token.ts';

// Every rule of .gitleaks.toml guards a class of data that must never reach
// this public repository (ADR 0014). A mistyped pattern or a broad allowlist
// would switch that guard off without a word, so this test asks each rule
// for a finding, lets each placeholder of its allowlists pass and checks
// that the finding is the rule's own: the full configuration reports
// exactly this rule for the file, and the built-in rules of gitleaks alone
// report nothing. Each case is a file at its own path in a directory of its
// own, because some rules and allowlists look at the path. No value that a
// rule finds stands in this file: each is put together at run time, so the
// scans of the repository do not find this test.
//
// It needs mise and gitleaks, as `mise exec -- pnpm check` and the CI jobs
// provide them.

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const configuration = join(workspace, '.gitleaks.toml');

const timeout = 60_000;

/** A file that a rule reports or lets pass. */
interface Case {
  /** What the case shows, for the name of the test. */
  readonly label: string;
  /** Path relative to the scanned directory. */
  readonly path: string;
  /** Content of the file. */
  readonly text: string;
}

const line = (label: string, text: string, path = 'notes.txt'): Case => ({
  label,
  path,
  text,
});
const file = (label: string, path: string): Case => ({
  label,
  path,
  text: 'x',
});

// Joined at run time, so that no value in this file is a finding itself.
const cat = (...parts: string[]): string => parts.join('');

// The built-in rule generic-api-key reports a value after a name with TOKEN
// or AUTH once its entropy reaches 3.5 bits per character; the rule for
// bearer tokens wants at least 3. Eight letters three times and a digit
// give about 3.1. The value holds no vowel, so no marker of the global
// allowlist (CANARY, PLACEHOLDER, EXAMPLE) can appear in it.
const token = (): string => cat('bcdfghkm'.repeat(3), String(Date.now() % 10));

const at = '@';

const rules: Readonly<
  Record<string, { readonly finds: Case[]; readonly passes: Case[] }>
> = {
  'churchtools-login-token-header': {
    finds: [line('a login token', cat('Authorization: ', 'Login ', token()))],
    passes: [
      line(
        'a test credential',
        cat('Authorization: ', 'Login ', 'ct-CANARY-7f3a9c2e41d8b6a0'),
      ),
    ],
  },
  'churchtools-login-token-query': {
    finds: [
      line(
        'a login token',
        cat('https://example.church.tools/?', 'login_token=', token()),
      ),
    ],
    passes: [
      line(
        'a test credential',
        cat(
          'https://example.church.tools/?',
          'login_token=',
          'PLACEHOLDER-0123456789',
        ),
      ),
    ],
  },
  'churchtools-token-assignment': {
    finds: [line('a token', cat('ECCLIUM_CT_', 'TOKEN=', token()))],
    passes: [
      line(
        'a path to the token',
        cat('ECCLIUM_CT_', 'TOKEN_FILE=', '/run/secrets/churchtools-token'),
      ),
      line(
        'a test credential',
        cat('ECCLIUM_CT_', 'TOKEN=', 'ct-CANARY-7f3a9c2e41d8b6a0'),
      ),
    ],
  },
  'http-bearer-token': {
    finds: [line('a token', cat('Authorization: ', 'Bearer ', token()))],
    passes: [
      line('a template', 'Authorization: Bearer <token>'),
      line(
        'a test credential',
        cat('Authorization: ', 'Bearer ', 'EXAMPLE-bcdfghkmnpqr'),
      ),
    ],
  },
  'ecclium-mcp-bearer-token': {
    finds: [line('a token alone', createBearerToken())],
    passes: [line('the prefix alone', 'ecclium_mcp_')],
  },
  'url-with-credentials': {
    finds: [
      line(
        'a password',
        cat('postgres://app:', 'Zq8vN3kLm2', at, 'db.example.org/app'),
      ),
    ],
    passes: [
      line('a placeholder', cat('postgres://app:', 'changeme', at, 'db')),
      line(
        'a variable',
        cat('postgres://app:', '${DB_PASSWORD}', at, 'db.example.org/app'),
      ),
      line(
        'a test credential',
        cat('postgres://app:', 'EXAMPLE', at, 'db.example.org/app'),
      ),
    ],
  },
  'npmrc-auth': {
    finds: [
      line(
        'a token',
        cat('//registry.npmjs.org/:_auth', 'Token=', token()),
        '.npmrc',
      ),
    ],
    passes: [
      line(
        'a variable',
        cat('//registry.npmjs.org/:_auth', 'Token=', '${NPM_TOKEN}'),
        '.npmrc',
      ),
    ],
  },
  'healthchecks-ping-url': {
    finds: [line('a ping URL', cat('https://hc-ping', '.com/', randomUUID()))],
    passes: [
      line(
        'the zero UUID',
        cat('https://hc-ping', '.com/', '00000000-0000-0000-0000-000000000000'),
      ),
    ],
  },
  'forbidden-file-env': {
    finds: [
      file('.env', '.env'),
      file('.env.local', 'deploy/.env.local'),
      file('.envrc', '.envrc'),
    ],
    passes: [file('.env.example', '.env.example')],
  },
  'forbidden-file-secrets-dir': {
    finds: [file('a secret', 'secrets/churchtools-token')],
    passes: [
      file('a template', 'secrets/churchtools-token.example'),
      file('the README', 'secrets/README.md'),
      file('.gitkeep', 'secrets/.gitkeep'),
    ],
  },
  'forbidden-file-key-material': {
    finds: [
      file('a key', 'server.key'),
      file('a KeePass file', 'deploy/vault.kdbx'),
      file('an SSH key', 'id_ed25519'),
    ],
    passes: [file('the public half', 'id_ed25519.pub')],
  },
  'forbidden-file-data-export': {
    finds: [
      file('a CSV export', 'members.csv'),
      file('a HAR capture', 'session.har'),
      file('a database', 'data.sqlite'),
    ],
    passes: [file('synthetic test data', 'tests/fixtures/members.csv')],
  },
  'opsec-churchtools-host': {
    finds: [
      line(
        'a tenant',
        cat('https://t', String(Date.now() % 1000), '.church', '.tools/'),
      ),
    ],
    passes: [
      line('the placeholder', 'https://example.church.tools/'),
      line('the public site', 'https://www.church.tools/'),
    ],
  },
  'opsec-internal-hostname': {
    finds: [
      line('a host in a URL', cat('http://nas', '.lan/')),
      line('a host in code', cat("const host = 'db01", ".internal';"), 'a.ts'),
    ],
    passes: [
      line('a host of Docker', 'http://host.docker.internal:8080/'),
      line('a property in code', cat('return ctx', '.internal;'), 'a.ts'),
      line('a file name', 'config.local.json'),
    ],
  },
  'opsec-ipv4-address': {
    finds: [
      line('a public address', cat('198.51', '.101.7')),
      line(
        'a private address outside tests',
        cat('192.168', '.1.10'),
        'docs/a.md',
      ),
    ],
    passes: [
      line('loopback', '127.0.0.1'),
      line('the documentation ranges', '192.0.2.10 198.51.100.7 203.0.113.9'),
      line('base addresses of ranges', '10.0.0.0 172.16.0.0 192.168.0.0'),
      line('the metadata endpoint', '169.254.169.254'),
      line('a section number', cat('section ', '5.2', '.2.4')),
      line('five parts', cat('1.2.3', '.4.5')),
      line(
        'a private address in a test',
        cat('192.168', '.1.10'),
        'tests/egress.test.mts',
      ),
      line(
        'the relay of 6to4 in the proxy',
        cat('192.88', '.99.0'),
        'deploy/selfhost/egress/squid.conf',
      ),
    ],
  },
  'opsec-ipv6-address': {
    finds: [
      line('a global address', cat('2a00', ':1450:4001', ':80b::200e')),
      line(
        'a unique-local address outside tests',
        cat('fd12:3456:', '789a::1'),
      ),
    ],
    passes: [
      line('the documentation range', '2001:db8::1'),
      line('the prefix of fc00::/7', 'fd00::'),
      line(
        'a unique-local address in a test',
        cat('fd12:3456:', '789a::1'),
        'tests/egress.test.mts',
      ),
      line(
        'the prefix of 6to4 in the proxy',
        cat('2002', '::'),
        'deploy/selfhost/egress/squid.conf',
      ),
    ],
  },
  'opsec-local-user-path': {
    finds: [
      line('a path on macOS', cat('/Users/', 'mmuster', '/Projekte')),
      line('a path on Linux', cat('/home/', 'mmuster', '/src')),
      line('a path on Windows', cat('C:\\Users\\', 'mmuster', '\\src')),
      line('a home at the end of the line', cat('cd /home/', 'mmuster')),
      line('a home in quotes', cat('"/Users/', 'mmuster', '"')),
      line('a home before a colon', cat('PATH=/home/', 'mmuster', ':/bin')),
      line('a home before a space', cat('/Users/', 'mmuster', ' is mine')),
      line('a home on Windows alone', cat('C:\\Users\\', 'mmuster')),
    ],
    passes: [
      line('a runner of CI', '/Users/runner/work'),
      line('a container', '/home/node/app'),
      line('a placeholder', '/home/user'),
      line('the demo account in quotes', "HOME: '/home/demo'"),
      line('a variable', '/home/$USER/src'),
      line('a placeholder at the end of a sentence', 'Below /home/node.'),
    ],
  },
  'pii-email-address': {
    finds: [line('an address', cat('max.muster', at, 'gmx.ch'))],
    passes: [
      line('a reserved domain', 'max.mustermann@example.org'),
      line('a reserved top-level domain', 'max@mail.test'),
      line('a noreply address', '1+max@users.noreply.github.com'),
      line('the address of Git over SSH', 'git@github.com:org/repo.git'),
      line('a public address', 'security@ecclium.ch'),
      line(
        'third-party notices',
        cat('max.muster', at, 'gmx.ch'),
        'THIRD_PARTY_NOTICES.md',
      ),
      line('a sign-off', cat('Signed-off-by: Max <max.muster', at, 'gmx.ch>')),
    ],
  },
  'pii-phone-international': {
    finds: [line('a number', cat('+41 79 ', '123 45 67'))],
    passes: [line('a synthetic number', '+41 00 000 00 00')],
  },
  'pii-phone-ch-national': {
    finds: [line('a number', cat('079 ', '123 45 67'))],
    passes: [line('area code 000', '000 000 00 00')],
  },
  'pii-ahv-number': {
    finds: [line('a number', cat('756.1111', '.2222.33'))],
    passes: [
      line('the official example', '756.1234.5678.97'),
      line('a synthetic number', '756.0000.0000.02'),
    ],
  },
  'pii-iban': {
    finds: [line('an IBAN', cat('CH12 3456 ', '7890 1234 5678 9'))],
    passes: [
      line('the Swiss example', 'CH93 0076 2011 6238 5295 7'),
      line('the example of Liechtenstein', 'LI21 0881 0000 2324 013A A'),
      line('the German example', 'DE89 3704 0044 0532 0130 00'),
      line('the Austrian example', 'AT61 1904 3002 3457 3201'),
      line('an account of zeros', 'CH36 0000 0000 0000 0000 0'),
    ],
  },
};

describe('the rules of gitleaks', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ecclium-gitleaks-rules-'));
  let runs = 0;

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  // The pinned binary is run directly, in the directory of the case, so
  // that gitleaks reports the path relative to it, as in the repository.
  const binary = spawnSync('mise', ['which', 'gitleaks'], {
    cwd: workspace,
    encoding: 'utf8',
    env: { ...process.env, MISE_TRUSTED_CONFIG_PATHS: workspace },
  }).stdout.trim();

  // The built-in rules alone, for the counter-check.
  const defaults = join(directory, 'defaults.toml');
  writeFileSync(defaults, '[extend]\nuseDefault = true\n');

  /** The rules that report the case, from the JSON report of gitleaks. */
  const scan = (entry: Case, config = configuration): string[] => {
    runs += 1;
    const root = join(directory, `case-${String(runs)}`);
    mkdirSync(dirname(join(root, entry.path)), { recursive: true });
    writeFileSync(join(root, entry.path), `${entry.text}\n`);
    const report = join(directory, `report-${String(runs)}.json`);
    const result = spawnSync(
      binary,
      [
        'dir',
        '.',
        '--redact',
        '--no-banner',
        '--ignore-gitleaks-allow',
        '--config',
        config,
        '--report-format',
        'json',
        '--report-path',
        report,
      ],
      { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } },
    );
    const findings = JSON.parse(readFileSync(report, 'utf8')) as {
      RuleID: string;
    }[];
    // gitleaks exits with 1 on a finding and with 0 without one; any other
    // status means the scan itself failed.
    expect(result.status, result.stderr).toBe(findings.length > 0 ? 1 : 0);
    return findings.map((finding) => finding.RuleID);
  };

  it('has cases for every rule of the configuration', () => {
    const ids = [
      ...readFileSync(configuration, 'utf8').matchAll(
        /^\[\[rules\]\]\nid = "([^"]+)"$/gm,
      ),
    ].map((match) => match[1]);
    expect(ids.toSorted()).toEqual(Object.keys(rules).toSorted());
  });

  describe.each(Object.entries(rules))('%s', (rule, { finds, passes }) => {
    it.each(finds.map((entry) => [entry.label, entry] as const))(
      'reports %s, and no other rule does',
      (_, entry) => {
        expect(scan(entry)).toEqual([rule]);
        expect(scan(entry, defaults)).toEqual([]);
      },
      timeout,
    );

    it.each(passes.map((entry) => [entry.label, entry] as const))(
      'lets %s pass',
      (_, entry) => {
        expect(scan(entry)).toEqual([]);
      },
      timeout,
    );
  });
});
