import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  exceptionsOf,
  exceptionsSchema,
  type Expected,
  expectedOfDockerfile,
  type Finding,
  grypeArguments,
  grypeEnvironment,
  grypeVersionProblem,
  imageProblems,
  type Inventory,
  inventoryOf,
  inventoryProblems,
  judgeFindings,
  knownFixStates,
  knownSeverities,
  longestException,
  pinnedGrype,
  purlsOf,
  reportLines,
  sbomProblems,
  type ScanException,
  scanReportOf,
  scanTargets,
  seenInImage,
  withoutFixStates,
} from '../../scripts/image/scan-verdict.mts';

// The verdicts of the scan of the images and SBOMs with Grype (ADR 0038,
// ADR 0040), each with a case that must fail. The reports here are synthetic, in the form
// Grype 0.122.1 writes; the scan itself needs Docker and Grype and runs in
// the image jobs of CI. No test compares the file of exceptions with the
// real date, so that none fails on its own once an exception ends.

const text = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

interface MatchFields {
  readonly id?: string;
  readonly severity?: string;
  readonly state?: string;
  readonly versions?: readonly string[];
  readonly name?: string;
  readonly version?: string;
  readonly type?: string;
}

const match = (fields: MatchFields = {}): Record<string, unknown> => ({
  vulnerability: {
    id: fields.id ?? 'CVE-2026-1001',
    severity: fields.severity ?? 'High',
    fix: {
      versions: fields.versions ?? ['1.1-1'],
      state: fields.state ?? 'fixed',
    },
  },
  artifact: {
    name: fields.name ?? 'libexample1',
    version: fields.version ?? '1.0-1',
    type: fields.type ?? 'deb',
  },
});

const report = (
  matches: readonly unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  matches,
  ignoredMatches: [],
  distro: { name: 'debian', version: '13.8', idLike: [] },
  descriptor: {
    name: 'grype',
    version: '0.122.1',
    db: { status: { built: '2026-12-05T06:20:24Z' } },
  },
  ...extra,
});

const finding = (fields: MatchFields = {}): Finding => {
  const parsed = scanReportOf(report([match(fields)]));
  if (typeof parsed === 'string') throw new Error(parsed);
  const [first] = parsed.findings;
  if (first === undefined) throw new Error('no finding');
  return first;
};

const exception = (fields: Partial<ScanException> = {}): ScanException => ({
  vulnerabilities: ['CVE-2026-1001'],
  package: 'libexample1',
  version: '1.0-1',
  reason:
    'The distribution has the fix, no build of the base image carries it yet.',
  since: '2026-12-05',
  until: '2026-12-19',
  ...fields,
});

describe('the report of Grype', () => {
  it('takes id, severity, fix and package of every finding', () => {
    const parsed = scanReportOf(
      report([
        match(),
        match({ id: 'CVE-2026-1002', state: 'wont-fix', versions: [] }),
      ]),
    );
    expect(parsed).toEqual({
      findings: [
        {
          id: 'CVE-2026-1001',
          severity: 'High',
          fixState: 'fixed',
          fixVersions: ['1.1-1'],
          packageName: 'libexample1',
          packageVersion: '1.0-1',
          packageType: 'deb',
        },
        {
          id: 'CVE-2026-1002',
          severity: 'High',
          fixState: 'wont-fix',
          fixVersions: [],
          packageName: 'libexample1',
          packageVersion: '1.0-1',
          packageType: 'deb',
        },
      ],
      ignored: 0,
      distro: 'debian 13.8',
      databaseBuilt: '2026-12-05T06:20:24Z',
    });
  });

  it('counts the findings Grype left out on its own', () => {
    const parsed = scanReportOf(report([], { ignoredMatches: [match()] }));
    expect(typeof parsed !== 'string' && parsed.ignored).toBe(1);
  });

  it('refuses a report it cannot read rather than count it as one without findings', () => {
    const broken: unknown[] = [
      undefined,
      null,
      [],
      {},
      report([]).descriptor,
      { ...report([]), matches: {} },
      { ...report([]), ignoredMatches: {} },
      report([{}]),
      report([{ ...match(), vulnerability: { severity: 'High' } }]),
      report([{ ...match(), artifact: { name: 'x', version: '1' } }]),
      report([match({ id: '' })]),
      report([match({ name: '' })]),
      report([
        {
          ...match(),
          vulnerability: {
            id: 'CVE-2026-1001',
            severity: 'High',
            fix: { versions: [1], state: 'fixed' },
          },
        },
      ]),
    ];
    for (const [index, value] of broken.entries()) {
      expect(typeof scanReportOf(value), `case ${String(index)}`).toBe(
        'string',
      );
    }
  });

  it('refuses a severity or a state of a fix it does not know rather than pass the finding', () => {
    for (const severity of knownSeverities) {
      expect(typeof scanReportOf(report([match({ severity })])), severity).toBe(
        'object',
      );
    }
    for (const state of knownFixStates) {
      expect(typeof scanReportOf(report([match({ state })])), state).toBe(
        'object',
      );
    }
    for (const severity of ['high', 'HIGH', '', 'Severe']) {
      expect(scanReportOf(report([match({ severity })])), severity).toMatch(
        /die Schwere/u,
      );
    }
    for (const state of ['', 'Fixed', 'partially-fixed']) {
      expect(scanReportOf(report([match({ state })])), state).toMatch(
        /den Zustand/u,
      );
    }
  });
});

describe('what the scan saw', () => {
  const sbom = (components: readonly unknown[]): unknown => ({
    bomFormat: 'CycloneDX',
    components,
  });
  const deb = (name: string): unknown => ({
    type: 'library',
    name,
    version: '1.0-1',
    purl: `pkg:deb/debian/${name}@1.0-1?arch=amd64&distro=debian-13.8`,
  });
  const ours: readonly unknown[] = [
    ...Array.from({ length: 12 }, (_, index) => deb(`lib${String(index)}`)),
    {
      type: 'library',
      name: 'zod',
      version: '4.6.7',
      purl: 'pkg:npm/zod@4.6.7',
    },
    {
      type: 'library',
      name: '@ecclium/mcp-churchtools',
      version: '0.0.0',
      purl: 'pkg:npm/%40ecclium/mcp-churchtools@0.0.0',
    },
    {
      type: 'application',
      name: 'node',
      version: '26.14.0',
      purl: 'pkg:generic/node@26.14.0',
    },
    { type: 'file', name: '/app/package.json' },
    { type: 'operating-system', name: 'debian', version: '13.8' },
  ];
  const expected = expectedOfDockerfile(text('deploy/images/Dockerfile'));

  it('expects what the runtime stage of the Dockerfile holds', () => {
    expect(expected).toEqual({
      distro: 'debian 13',
      minimumDeb: 10,
      nodeMajor: 26,
      npm: ['@ecclium/mcp-churchtools', 'zod'],
    });
    const changed = text('deploy/images/Dockerfile').replace(
      /^FROM gcr\.io\/distroless\/nodejs\d+-debian\d+:/mu,
      'FROM gcr.io/distroless/static-debian13:',
    );
    expect(typeof expectedOfDockerfile(changed)).toBe('string');
  });

  it('counts the Debian packages and finds Node.js and the npm packages', () => {
    expect(inventoryOf(sbom(ours))).toEqual({
      deb: 12,
      npm: ['@ecclium/mcp-churchtools', 'zod'],
      node: '26.14.0',
    });
    expect(typeof inventoryOf({})).toBe('string');
    expect(typeof inventoryOf(undefined)).toBe('string');
  });

  it('passes a scan that saw the image and fails each that saw too little', () => {
    if (typeof expected === 'string') throw new Error(expected);
    const inventory = inventoryOf(sbom(ours));
    if (typeof inventory === 'string') throw new Error(inventory);
    expect(inventoryProblems('debian 13.8', inventory, expected)).toEqual([]);
    expect(inventoryProblems('debian 13', inventory, expected)).toEqual([]);
    const gaps: readonly [string, Inventory, Expected][] = [
      ['', inventory, expected],
      ['debian 12.9', inventory, expected],
      ['debian 130.1', inventory, expected],
      ['debian 13.8', { ...inventory, deb: 9 }, expected],
      ['debian 13.8', { ...inventory, node: '' }, expected],
      ['debian 13.8', { ...inventory, node: '24.22.2' }, expected],
      ['debian 13.8', { ...inventory, node: '260.1.0' }, expected],
      ['debian 13.8', { ...inventory, npm: ['zod'] }, expected],
      [
        'debian 13.8',
        { ...inventory, npm: ['@ecclium/mcp-churchtools'] },
        expected,
      ],
      ['debian 13.8', { deb: 0, npm: [], node: '' }, expected],
    ];
    for (const [index, [distro, seen, wanted]] of gaps.entries()) {
      expect(
        inventoryProblems(distro, seen, wanted),
        `case ${String(index)}`,
      ).not.toEqual([]);
    }
  });
});

describe('what the scan saw of an SBOM', () => {
  const sbom = {
    components: [
      {
        purl: 'pkg:npm/%40modelcontextprotocol/sdk@2.5.0',
        components: [{ purl: 'pkg:npm/fast-uri@3.1.9' }],
      },
      { purl: 'pkg:npm/zod@4.6.7' },
      { name: 'without-purl' },
    ],
  };

  it('lists the components, the nested ones included', () => {
    expect(purlsOf(sbom)).toEqual([
      'pkg:npm/@modelcontextprotocol/sdk@2.5.0',
      'pkg:npm/fast-uri@3.1.9',
      'pkg:npm/zod@4.6.7',
    ]);
    expect(purlsOf({})).toEqual([]);
    expect(purlsOf(undefined)).toEqual([]);
  });

  it('fails a scan that skipped a component or left findings out', () => {
    const clean = scanReportOf(report([]));
    const ignoring = scanReportOf(report([], { ignoredMatches: [match()] }));
    if (typeof clean === 'string') throw new Error(clean);
    if (typeof ignoring === 'string') throw new Error(ignoring);
    const listed = purlsOf(sbom);
    expect(sbomProblems(clean, listed, [...listed, 'pkg:npm/x@1'])).toEqual([]);
    expect(
      sbomProblems(
        clean,
        listed,
        listed.filter((purl) => !purl.includes('fast-uri')),
      ),
    ).toEqual(['Grype sieht pkg:npm/fast-uri@3.1.9 aus der SBOM nicht.']);
    expect(sbomProblems(ignoring, listed, listed)).toEqual([
      expect.stringMatching(/1 Befunde selbst ausgeblendet/u),
    ]);
  });
});

describe('the file of exceptions', () => {
  const file = (exceptions: readonly unknown[]): unknown => ({
    schema: exceptionsSchema,
    exceptions,
  });

  it('is valid, with a reason and at most the longest time for each exception', () => {
    const checked = exceptionsOf(
      JSON.parse(text('deploy/images/scan-exceptions.json')),
    );
    expect(checked.problems).toEqual([]);
    expect(exceptionsOf(file([])).problems).toEqual([]);
    expect(exceptionsOf(file([exception()])).problems).toEqual([]);
    expect(
      exceptionsOf(file([exception({ until: '2027-01-05' })])).problems,
    ).toEqual([]);
  });

  it('covers each of its findings on the day it was added, for the version it names', () => {
    const checked = exceptionsOf(
      JSON.parse(text('deploy/images/scan-exceptions.json')),
    );
    for (const entry of checked.exceptions) {
      const findings = entry.vulnerabilities.map((id) =>
        finding({ id, name: entry.package, version: entry.version }),
      );
      const verdict = judgeFindings(findings, checked.exceptions, entry.since);
      expect(verdict.blocking).toEqual([]);
      expect(verdict.covered).toHaveLength(findings.length);
      const other = judgeFindings(
        findings.map((item) => ({
          ...item,
          packageVersion: `${item.packageVersion}+1`,
        })),
        checked.exceptions,
        entry.since,
      );
      expect(other.blocking).toHaveLength(findings.length);
    }
  });

  it('refuses the whole file for any wrong entry', () => {
    const withoutReason = Object.fromEntries(
      Object.entries(exception()).filter(([key]) => key !== 'reason'),
    );
    const wrong: unknown[] = [
      undefined,
      [],
      { exceptions: [] },
      { schema: 'image-scan-exceptions.v2', exceptions: [] },
      { schema: exceptionsSchema, exceptions: {} },
      { schema: exceptionsSchema, exceptions: [], note: '' },
      file([null]),
      file([withoutReason]),
      file([{ ...exception(), untill: '2026-12-19' }]),
      file([exception({ vulnerabilities: [] })]),
      file([exception({ vulnerabilities: ['CVE-2026-1'] })]),
      file([exception({ vulnerabilities: ['libssl'] })]),
      file([
        exception({ vulnerabilities: ['CVE-2026-1001', 'CVE-2026-1001'] }),
      ]),
      file([exception({ package: '' })]),
      file([exception({ package: ' libexample1' })]),
      file([exception({ version: '' })]),
      file([exception({ reason: 'Wartet.' })]),
      file([exception({ reason: `${exception().reason}\nZweite Zeile.` })]),
      file([exception({ since: '05.12.2026' })]),
      file([exception({ until: '2026-02-30' })]),
      file([exception({ until: '2026-12-04' })]),
      file([exception({ until: '2027-01-06' })]),
      file([
        exception(),
        exception({ reason: `${exception().reason} Again.` }),
      ]),
    ];
    for (const [index, value] of wrong.entries()) {
      const checked = exceptionsOf(value);
      expect(checked.problems, `case ${String(index)}`).not.toEqual([]);
      expect(checked.exceptions, `case ${String(index)}`).toEqual([]);
    }
    expect(longestException).toBe(31);
  });
});

describe('the verdict on the findings', () => {
  it('blocks a high or critical finding with a fix, or with an unknown one', () => {
    for (const fields of [
      {},
      { severity: 'Critical' },
      { state: 'unknown', versions: [] },
      { type: 'binary', name: 'node', version: '26.10.0' },
    ]) {
      const verdict = judgeFindings([finding(fields)], [], '2026-12-05');
      expect(verdict.blocking, JSON.stringify(fields)).toHaveLength(1);
    }
  });

  it('blocks every known state of a fix but the two that say there is none', () => {
    expect([...withoutFixStates].sort()).toEqual(['not-fixed', 'wont-fix']);
    for (const state of knownFixStates) {
      const verdict = judgeFindings([finding({ state })], [], '2026-12-05');
      expect(verdict.blocking.length, state).toBe(
        withoutFixStates.includes(state) ? 0 : 1,
      );
    }
  });

  it('lists a high finding without a fix and passes lower ones', () => {
    const verdict = judgeFindings(
      [
        finding({ state: 'wont-fix', versions: [] }),
        finding({ state: 'not-fixed', versions: [] }),
        finding({ severity: 'Medium' }),
        finding({ severity: 'Low' }),
        finding({ severity: 'Negligible' }),
        finding({ severity: 'Unknown' }),
      ],
      [],
      '2026-12-05',
    );
    expect(verdict.blocking).toEqual([]);
    expect(verdict.withoutFix).toHaveLength(2);
  });

  it('lets an exception cover its finding through its last day and no longer', () => {
    const covered = judgeFindings([finding()], [exception()], '2026-12-19');
    expect(covered.blocking).toEqual([]);
    expect(covered.covered).toEqual([
      { finding: finding(), until: '2026-12-19' },
    ]);
    expect(covered.unused).toEqual([]);
    const ended = judgeFindings([finding()], [exception()], '2026-12-20');
    expect(ended.blocking).toEqual([finding()]);
    expect(ended.expired).toEqual([exception()]);
    expect(ended.unused).toEqual([]);
  });

  it('lets an exception cover nothing before its first day', () => {
    const later = exception({ since: '2027-11-01', until: '2027-12-01' });
    const before = judgeFindings([finding()], [later], '2026-12-05');
    expect(before.blocking).toEqual([finding()]);
    expect(before.covered).toEqual([]);
    expect(before.pending).toEqual([later]);
    expect(before.unused).toEqual([]);
    const parsed = scanReportOf(report([match()]));
    if (typeof parsed === 'string') throw new Error(parsed);
    expect(reportLines('image:dev', parsed, 'Pakete', before)).toContain(
      '  Gilt erst ab 2027-11-01: die Ausnahme für libexample1 1.0-1.',
    );
    const first = judgeFindings([finding()], [later], '2027-11-01');
    expect(first.blocking).toEqual([]);
    expect(first.pending).toEqual([]);
  });

  it('covers only the vulnerability, package and version it names', () => {
    for (const other of [
      finding({ id: 'CVE-2026-1002' }),
      finding({ name: 'libother1' }),
      finding({ version: '1.0-2' }),
    ]) {
      const verdict = judgeFindings([other], [exception()], '2026-12-05');
      expect(verdict.blocking).toEqual([other]);
      expect(verdict.unused).toEqual([exception()]);
    }
  });

  it('counts an exception as unused when it covers only findings that would not block', () => {
    const verdict = judgeFindings(
      [finding({ severity: 'Medium' })],
      [exception()],
      '2026-12-05',
    );
    expect(verdict.unused).toEqual([exception()]);
  });

  it('prints what blocks, what an exception covers, what has no fix and what ended', () => {
    const parsed = scanReportOf(
      report([
        match(),
        match({ id: 'CVE-2026-1003', name: 'libssl3t64', version: '3.5.9-1' }),
        match({
          id: 'CVE-2026-1004',
          state: 'wont-fix',
          versions: [],
          name: 'libc6',
        }),
      ]),
    );
    if (typeof parsed === 'string') throw new Error(parsed);
    const inventory: Inventory = { deb: 15, npm: ['zod'], node: '26.14.0' };
    const lines = reportLines(
      'image:dev',
      parsed,
      seenInImage(parsed, inventory),
      judgeFindings(
        parsed.findings,
        [
          exception({
            vulnerabilities: ['CVE-2026-1003'],
            package: 'libssl3t64',
            version: '3.5.9-1',
          }),
          exception({ until: '2026-12-10' }),
        ],
        '2026-12-11',
      ),
    );
    expect(lines).toEqual([
      'image:dev: 15 Pakete aus debian 13.8, Node.js 26.14.0, 1 Pakete aus npm. 3 Befunde, davon 3 hoch oder kritisch.',
      '  Blockiert: CVE-2026-1001 (High) in libexample1 1.0-1, behoben in 1.1-1.',
      '  Durch eine Ausnahme gedeckt: 1 Befunde in libssl3t64 3.5.9-1 bis 2026-12-19.',
      '  Ohne Fix, nicht blockierend: 1 hohe oder kritische Befunde in libc6.',
      '  Abgelaufen am 2026-12-10: die Ausnahme für libexample1 1.0-1.',
    ]);
  });
});

describe('the configuration of Grype', () => {
  const config = text('deploy/images/grype.yaml');
  const settings = [
    /^check-for-app-update: false$/mu,
    /^only-fixed: false$/mu,
    /^only-notfixed: false$/mu,
    /^ignore-wontfix: ''$/mu,
    /^ignore: \[\]$/mu,
    /^exclude: \[\]$/mu,
    /^vex-documents: \[\]$/mu,
    /^fail-on-severity: ''$/mu,
    /^include-matcher-suppressions: false$/mu,
    /^ {2}auto-update: true$/mu,
    /^ {2}require-update-check: true$/mu,
    /^ {2}validate-by-hash-on-start: true$/mu,
    /^ {2}validate-age: true$/mu,
    /^ {2}max-allowed-built-age: 120h$/mu,
  ];

  it('leaves no finding out and wants a current database', () => {
    for (const setting of settings) {
      expect(config, String(setting)).toMatch(setting);
    }
    // Every key the file sets is one of the above, so that no other key
    // such as `ignore-states` hides a finding.
    const keys = config
      .split('\n')
      .filter((line) => /^\s*[a-z-]+:/u.test(line))
      .map((line) => line.trim().split(':')[0]);
    expect(keys).toEqual([
      'check-for-app-update',
      'only-fixed',
      'only-notfixed',
      'ignore-wontfix',
      'ignore',
      'exclude',
      'vex-documents',
      'fail-on-severity',
      'include-matcher-suppressions',
      'db',
      'auto-update',
      'require-update-check',
      'validate-by-hash-on-start',
      'validate-age',
      'max-allowed-built-age',
    ]);
  });
});

describe('the call of Grype', () => {
  it('reads the images of a call, also after the -- that pnpm passes on', () => {
    expect(scanTargets([])).toEqual([]);
    expect(scanTargets(['--'])).toEqual([]);
    expect(scanTargets(['--image', 'node:26.10.0'])).toEqual(['node:26.10.0']);
    expect(scanTargets(['--', '--image', 'a:1', '--image', 'b:2'])).toEqual([
      'a:1',
      'b:2',
    ]);
    for (const wrong of [
      ['--image'],
      ['--image', ''],
      ['--image', '-o'],
      ['--images', 'a:1'],
      ['a:1'],
      ['--', '--', '--image', 'a:1'],
      ['--image', 'a:1', 'b:2'],
    ]) {
      expect(scanTargets(wrong), JSON.stringify(wrong)).toBeUndefined();
    }
  });

  it('hands Grype no variable of its own from the environment', () => {
    const environment = {
      PATH: '/usr/bin',
      HOME: '/home/demo',
      GRYPE_ONLY_FIXED: 'true',
      GRYPE_DB_AUTO_UPDATE: 'false',
      GRYPE_CONFIG: '/tmp/other.yaml',
    };
    expect(grypeEnvironment(environment)).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/demo',
    });
    expect(environment.GRYPE_ONLY_FIXED).toBe('true');
  });

  it('scans its source with the configuration of the repository alone', () => {
    expect(
      grypeArguments({
        source: 'docker-archive:/work/0.tar',
        config: '/repo/deploy/images/grype.yaml',
        report: '/work/0.json',
        sbom: '/work/0.cdx.json',
      }),
    ).toEqual([
      'docker-archive:/work/0.tar',
      '--config',
      '/repo/deploy/images/grype.yaml',
      '--quiet',
      '--output',
      'json=/work/0.json',
      '--output',
      'cyclonedx-json=/work/0.cdx.json',
    ]);
  });

  it('runs only the Grype that mise.toml pins', () => {
    const pinned = pinnedGrype(text('mise.toml'));
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(
      grypeVersionProblem(
        pinned,
        JSON.stringify({ application: 'grype', version: pinned }),
      ),
    ).toBeUndefined();
    for (const output of [
      JSON.stringify({ application: 'grype', version: '0.121.0' }),
      JSON.stringify({ application: 'grype' }),
      `grype ${pinned ?? ''}`,
      '',
    ]) {
      expect(grypeVersionProblem(pinned, output), output).toMatch(
        /mise\.toml verlangt/u,
      );
    }
    expect(
      grypeVersionProblem(undefined, JSON.stringify({ version: pinned })),
    ).toMatch(/verlangt keine/u);
    expect(pinnedGrype('[tools]\nnode = "26.14.0"\n')).toBeUndefined();
  });

  it('fails a scan that saw too little or from which Grype left findings out', () => {
    const expected = expectedOfDockerfile(text('deploy/images/Dockerfile'));
    if (typeof expected === 'string') throw new Error(expected);
    const clean = scanReportOf(report([]));
    const ignoring = scanReportOf(report([], { ignoredMatches: [match()] }));
    if (typeof clean === 'string') throw new Error(clean);
    if (typeof ignoring === 'string') throw new Error(ignoring);
    const seen: Inventory = {
      deb: 15,
      npm: ['@ecclium/mcp-churchtools', 'zod'],
      node: '26.14.0',
    };
    const nothing: Inventory = { deb: 0, npm: [], node: '' };
    const left = [expect.stringMatching(/1 Befunde selbst ausgeblendet/u)];
    expect(imageProblems(clean, seen, expected)).toEqual([]);
    expect(imageProblems(ignoring, seen, expected)).toEqual(left);
    expect(imageProblems(clean, nothing, expected)).not.toEqual([]);
    expect(imageProblems(clean, seen, undefined)).toEqual([]);
    expect(
      imageProblems(clean, { deb: 0, npm: [], node: '26.10.0' }, undefined),
    ).toEqual([]);
    expect(imageProblems(clean, nothing, undefined)).toEqual([
      'Grype sieht keine Pakete.',
    ]);
    expect(imageProblems(ignoring, seen, undefined)).toEqual(left);
  });
});
