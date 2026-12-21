/**
 * The verdicts of the scan of the images and of the SBOMs of the tarballs
 * with Grype (ADR 0038, ADR 0040), pure
 * functions that `scripts/image/scan.mts` applies to the reports of Grype
 * and to `deploy/images/scan-exceptions.json`. Tested in
 * tests/scripts/image-scan.test.mts, each with a case that must fail.
 *
 * A finding blocks when it is high or critical and Grype knows a fix or
 * does not say whether there is one: a rebuild on a newer base could then
 * remove it. A finding without a fix (`not-fixed`, `wont-fix`) is listed
 * but does not block, since no update removes it. A fix that the
 * distribution has published but no base image carries yet is covered by
 * an exception with a reason and an end at most 31 days after its start;
 * it covers from its start through its end. The exception names the
 * version of the package, so that it covers nothing once the base image
 * brings the fixed one. A severity or state of a fix that Grype 0.122.1
 * does not write fails the scan rather than pass a finding unjudged.
 *
 * The helpers at the end hold what the driver passes to Grype and how it
 * reads its arguments, so that each rule there has a test as well.
 *
 * @packageDocumentation
 */

/** The severities that block, written as Grype writes them. */
export const blockingSeverities: readonly string[] = Object.freeze([
  'Critical',
  'High',
]);

/**
 * Every severity Grype 0.122.1 writes. A report with another one cannot
 * be judged, so that a finding never slips past the verdict because Grype
 * changed how it writes a value.
 */
export const knownSeverities: readonly string[] = Object.freeze([
  'Critical',
  'High',
  'Medium',
  'Low',
  'Negligible',
  'Unknown',
]);

/**
 * Every state of a fix Grype 0.122.1 writes. `fixed` and `unknown` block;
 * a report with another state cannot be judged.
 */
export const knownFixStates: readonly string[] = Object.freeze([
  'fixed',
  'not-fixed',
  'wont-fix',
  'unknown',
]);

/** The states of a fix that never block: Grype knows there is none. */
export const withoutFixStates: readonly string[] = Object.freeze([
  'not-fixed',
  'wont-fix',
]);

/** The longest an exception may last, from `since` to `until`, in days. */
export const longestException = 31;

/** The name of the format of the file of exceptions. */
export const exceptionsSchema = 'image-scan-exceptions.v1';

/** One finding of Grype, with the parts the verdict looks at. */
export interface Finding {
  /** Such as `CVE-2026-1234`. */
  readonly id: string;
  /** Critical, High, Medium, Low, Negligible or Unknown. */
  readonly severity: string;
  /** fixed, not-fixed, wont-fix or unknown. */
  readonly fixState: string;
  /** The versions that fix it, if Grype knows any. */
  readonly fixVersions: readonly string[];
  readonly packageName: string;
  readonly packageVersion: string;
  /** Such as deb, npm or binary. */
  readonly packageType: string;
}

/** The parts of a report of Grype in JSON that the verdict looks at. */
export interface ScanReport {
  readonly findings: readonly Finding[];
  /** How many findings Grype left out by a rule of its own configuration. */
  readonly ignored: number;
  /** The distribution Grype found, such as `debian 13.8`, or empty. */
  readonly distro: string;
  /** When the database of Grype was built, as Grype writes it, or empty. */
  readonly databaseBuilt: string;
}

/** What a scan saw in an image, from the SBOM in CycloneDX beside the report. */
export interface Inventory {
  /** The number of Debian packages. */
  readonly deb: number;
  /** The names of the npm packages. */
  readonly npm: readonly string[];
  /** The version of the Node.js binary, or empty. */
  readonly node: string;
}

/**
 * What a scan must have seen in an image of Ecclium, so that a scan that
 * saw nothing never passes as one without findings.
 */
export interface Expected {
  /** Such as `debian 13`; the report may name a point release of it. */
  readonly distro: string;
  /** The fewest Debian packages. */
  readonly minimumDeb: number;
  /** The major version of the Node.js binary. */
  readonly nodeMajor: number;
  /** The npm packages that must be there. */
  readonly npm: readonly string[];
}

/** An exception from `deploy/images/scan-exceptions.json`. */
export interface ScanException {
  /** The findings it covers, such as `CVE-2026-1234`. */
  readonly vulnerabilities: readonly string[];
  /** The name of the package, as Grype writes it. */
  readonly package: string;
  /** The installed version it covers, as Grype writes it. */
  readonly version: string;
  /** Why the finding may stay until `until`. */
  readonly reason: string;
  /** The first day it covers, `YYYY-MM-DD`. */
  readonly since: string;
  /** The last day it covers, `YYYY-MM-DD`. */
  readonly until: string;
}

/** The exceptions of the file, or what is wrong with it. */
export interface ExceptionsFile {
  readonly exceptions: readonly ScanException[];
  /** Empty if the file is valid; then nothing else counts. */
  readonly problems: readonly string[];
}

/** A finding an exception covers, with the last day it does. */
export interface CoveredFinding {
  readonly finding: Finding;
  readonly until: string;
}

/** The verdict on the findings of one image. */
export interface Verdict {
  /** High or critical, with a fix or unknown, and no valid exception. */
  readonly blocking: readonly Finding[];
  /** Findings that would block, covered by a valid exception. */
  readonly covered: readonly CoveredFinding[];
  /** High or critical without a fix; listed, never blocking. */
  readonly withoutFix: readonly Finding[];
  /** Exceptions that would cover a finding but ended before today. */
  readonly expired: readonly ScanException[];
  /** Exceptions that would cover a finding but begin after today. */
  readonly pending: readonly ScanException[];
  /** Exceptions that covered no finding of this image. */
  readonly unused: readonly ScanException[];
}

const record = (
  value: unknown,
): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const findingOf = (match: unknown): Finding | string => {
  const vulnerability = record(record(match)?.['vulnerability']);
  const fix = record(vulnerability?.['fix']);
  const artifact = record(record(match)?.['artifact']);
  const versions = fix?.['versions'] ?? [];
  const id = text(vulnerability?.['id']);
  const severity = text(vulnerability?.['severity']);
  const fixState = text(fix?.['state']);
  const packageName = text(artifact?.['name']);
  const packageVersion = text(artifact?.['version']);
  const packageType = text(artifact?.['type']);
  if (
    id === undefined ||
    id === '' ||
    severity === undefined ||
    fixState === undefined ||
    packageName === undefined ||
    packageName === '' ||
    packageVersion === undefined ||
    packageType === undefined ||
    !isStrings(versions)
  ) {
    return 'Ein Befund im Bericht von Grype hat nicht die erwartete Form.';
  }
  if (!knownSeverities.includes(severity)) {
    return `Grype nennt für ${id} die Schwere «${severity}», die der Scan nicht kennt.`;
  }
  if (!knownFixStates.includes(fixState)) {
    return `Grype nennt für ${id} den Zustand «${fixState}» des Fixes, den der Scan nicht kennt.`;
  }
  return {
    id,
    severity,
    fixState,
    fixVersions: versions,
    packageName,
    packageVersion,
    packageType,
  };
};

/**
 * The parts of a report of Grype in JSON (`-o json`).
 *
 * @param report - The report, parsed.
 * @returns The parts, or a sentence that says why the report does not fit.
 */
export function scanReportOf(report: unknown): ScanReport | string {
  const top = record(report);
  const matches = top?.['matches'];
  if (top === undefined || !Array.isArray(matches)) {
    return 'Der Bericht von Grype enthält keine Liste der Befunde.';
  }
  const findings: Finding[] = [];
  for (const match of matches as readonly unknown[]) {
    const finding = findingOf(match);
    if (typeof finding === 'string') return finding;
    findings.push(finding);
  }
  const ignored = top['ignoredMatches'] ?? [];
  if (!Array.isArray(ignored)) {
    return 'Der Bericht von Grype nennt die ausgeblendeten Befunde nicht als Liste.';
  }
  const distro = record(top['distro']);
  const status = record(record(record(top['descriptor'])?.['db'])?.['status']);
  return {
    findings,
    ignored: ignored.length,
    distro: [text(distro?.['name']) ?? '', text(distro?.['version']) ?? '']
      .join(' ')
      .trim(),
    databaseBuilt: text(status?.['built']) ?? '',
  };
}

/**
 * What a scan saw, from the SBOM in CycloneDX that Grype writes beside its
 * report (`-o cyclonedx-json`).
 *
 * @param sbom - The SBOM, parsed.
 * @returns The inventory, or a sentence that says why the SBOM does not fit.
 */
export function inventoryOf(sbom: unknown): Inventory | string {
  const components = record(sbom)?.['components'];
  if (!Array.isArray(components)) {
    return 'Die SBOM von Grype enthält keine Liste der Bestandteile.';
  }
  let deb = 0;
  let node = '';
  const npm: string[] = [];
  for (const component of components as readonly unknown[]) {
    const fields = record(component);
    const purl = text(fields?.['purl']) ?? '';
    const name = text(fields?.['name']) ?? '';
    if (purl.startsWith('pkg:deb/')) deb += 1;
    if (purl.startsWith('pkg:npm/') && name !== '') npm.push(name);
    if (purl.startsWith('pkg:generic/node@')) {
      node = text(fields?.['version']) ?? '';
    }
  }
  return { deb, npm: npm.sort(), node };
}

/**
 * What the scan of an image must have seen, from the runtime stage of the
 * Dockerfile: its distroless base names the major version of Node.js and
 * of Debian, such as `nodejs26-debian13`.
 *
 * @param dockerfile - The text of `deploy/images/Dockerfile`.
 * @returns The expectation, or a sentence if the stage is not found.
 */
export function expectedOfDockerfile(dockerfile: string): Expected | string {
  const base =
    /^FROM gcr\.io\/distroless\/nodejs(\d+)-debian(\d+):\S+ AS base$/mu.exec(
      dockerfile,
    );
  if (base?.[1] === undefined || base[2] === undefined) {
    return 'Das Dockerfile nennt keine Laufzeit-Stufe auf distroless mit Node.js.';
  }
  return {
    distro: `debian ${base[2]}`,
    minimumDeb: 10,
    nodeMajor: Number(base[1]),
    npm: ['@ecclium/mcp-churchtools', 'zod'],
  };
}

/**
 * The reasons why a scan did not see enough of an image to count.
 *
 * @param distro - The distribution the report names.
 * @param inventory - What the SBOM lists.
 * @param expected - What the image holds.
 * @returns One sentence per gap; empty if the scan saw the image.
 */
export function inventoryProblems(
  distro: string,
  inventory: Inventory,
  expected: Expected,
): string[] {
  const problems: string[] = [];
  if (distro !== expected.distro && !distro.startsWith(`${expected.distro}.`)) {
    problems.push(
      `Grype erkennt «${distro || 'keine Distribution'}», nicht ${expected.distro}.`,
    );
  }
  if (inventory.deb < expected.minimumDeb) {
    problems.push(
      `Grype sieht ${String(inventory.deb)} Pakete aus Debian, erwartet sind mindestens ${String(expected.minimumDeb)}.`,
    );
  }
  if (!inventory.node.startsWith(`${String(expected.nodeMajor)}.`)) {
    problems.push(
      `Grype sieht Node.js ${inventory.node || 'nicht'}, erwartet ist ${String(expected.nodeMajor)}.`,
    );
  }
  for (const name of expected.npm) {
    if (!inventory.npm.includes(name)) {
      problems.push(`Grype sieht das Paket ${name} aus npm nicht.`);
    }
  }
  return problems;
}

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

// The day as milliseconds since the epoch, or NaN if it is no real day.
const dayValue = (day: string): number => {
  const parts = dayPattern.exec(day);
  if (parts === null) return Number.NaN;
  const value = Date.UTC(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]),
  );
  return new Date(value).toISOString().slice(0, 10) === day
    ? value
    : Number.NaN;
};

const idPattern = /^(CVE-\d{4}-\d{4,}|GHSA(-[0-9a-z]{4}){3})$/u;

const exceptionKeys = [
  'package',
  'reason',
  'since',
  'until',
  'version',
  'vulnerabilities',
];

const entryProblems = (entry: unknown, at: string): string[] => {
  const fields = record(entry);
  if (fields === undefined) return [`${at} ist kein Objekt.`];
  const problems: string[] = [];
  const keys = Object.keys(fields).sort();
  if (keys.join(',') !== exceptionKeys.join(',')) {
    problems.push(
      `${at} hat die Felder ${keys.join(', ')}, verlangt sind genau ${exceptionKeys.join(', ')}.`,
    );
  }
  const ids = fields['vulnerabilities'];
  if (
    !isStrings(ids) ||
    ids.length === 0 ||
    !ids.every((id) => idPattern.test(id))
  ) {
    problems.push(
      `${at}: vulnerabilities ist keine Liste von Kennungen wie CVE-2026-1234.`,
    );
  } else if (new Set(ids).size !== ids.length) {
    problems.push(`${at}: vulnerabilities nennt eine Kennung zweimal.`);
  }
  for (const key of ['package', 'version']) {
    const value = fields[key];
    if (
      typeof value !== 'string' ||
      value.trim() === '' ||
      value !== value.trim()
    ) {
      problems.push(`${at}: ${key} fehlt oder hat Leerzeichen am Rand.`);
    }
  }
  const reason = fields['reason'];
  if (
    typeof reason !== 'string' ||
    reason.trim().length < 40 ||
    /[\n\r]/u.test(reason)
  ) {
    problems.push(
      `${at}: reason braucht eine Begründung von mindestens 40 Zeichen auf einer Zeile.`,
    );
  }
  const since = dayValue(text(fields['since']) ?? '');
  const until = dayValue(text(fields['until']) ?? '');
  if (Number.isNaN(since) || Number.isNaN(until)) {
    problems.push(`${at}: since und until brauchen ein Datum wie 2026-12-05.`);
  } else if (until < since) {
    problems.push(`${at}: until liegt vor since.`);
  } else if (until - since > longestException * 86_400_000) {
    problems.push(
      `${at}: eine Ausnahme gilt höchstens ${String(longestException)} Tage ab since.`,
    );
  }
  return problems;
};

/**
 * The exceptions of `deploy/images/scan-exceptions.json`, checked.
 *
 * @param file - The file, parsed.
 * @returns The exceptions, or the problems that make the whole file
 *   invalid.
 */
export function exceptionsOf(file: unknown): ExceptionsFile {
  const top = record(file);
  if (
    top === undefined ||
    Object.keys(top).sort().join(',') !== 'exceptions,schema' ||
    top['schema'] !== exceptionsSchema ||
    !Array.isArray(top['exceptions'])
  ) {
    return {
      exceptions: [],
      problems: [
        `Die Datei der Ausnahmen braucht genau schema: ${exceptionsSchema} und eine Liste exceptions.`,
      ],
    };
  }
  const entries = top['exceptions'] as readonly unknown[];
  const problems = entries.flatMap((entry, index) =>
    entryProblems(entry, `Ausnahme ${String(index + 1)}`),
  );
  if (problems.length > 0) return { exceptions: [], problems };
  const exceptions = entries as readonly ScanException[];
  const seen = new Set<string>();
  for (const exception of exceptions) {
    for (const id of exception.vulnerabilities) {
      const key = `${id} ${exception.package} ${exception.version}`;
      if (seen.has(key)) {
        problems.push(`Zwei Ausnahmen decken ${key}.`);
      }
      seen.add(key);
    }
  }
  return problems.length > 0
    ? { exceptions: [], problems }
    : { exceptions, problems: [] };
}

const covers = (exception: ScanException, finding: Finding): boolean =>
  exception.package === finding.packageName &&
  exception.version === finding.packageVersion &&
  exception.vulnerabilities.includes(finding.id);

/**
 * The verdict on the findings of one image.
 *
 * @param findings - The findings of its report.
 * @param exceptions - The exceptions of the file, already checked.
 * @param today - The day of the scan, `YYYY-MM-DD` in UTC. An exception
 *   covers from its `since` through its `until`, so that none covers more
 *   than the longest time from today on.
 * @returns What blocks, what an exception covers, what has no fix, and
 *   which exceptions ended, have not begun or covered nothing.
 */
export function judgeFindings(
  findings: readonly Finding[],
  exceptions: readonly ScanException[],
  today: string,
): Verdict {
  const blocking: Finding[] = [];
  const covered: CoveredFinding[] = [];
  const withoutFix: Finding[] = [];
  const used = new Set<ScanException>();
  const expired = new Set<ScanException>();
  const pending = new Set<ScanException>();
  const inForce = (exception: ScanException): boolean =>
    exception.since <= today && today <= exception.until;
  for (const finding of findings) {
    if (!blockingSeverities.includes(finding.severity)) continue;
    if (withoutFixStates.includes(finding.fixState)) {
      withoutFix.push(finding);
      continue;
    }
    const matching = exceptions.filter((exception) =>
      covers(exception, finding),
    );
    const valid = matching.find(inForce);
    for (const exception of matching) {
      if (inForce(exception)) used.add(exception);
      else if (today > exception.until) expired.add(exception);
      else pending.add(exception);
    }
    if (valid === undefined) blocking.push(finding);
    else covered.push({ finding, until: valid.until });
  }
  return {
    blocking,
    covered,
    withoutFix,
    expired: [...expired],
    pending: [...pending],
    unused: exceptions.filter(
      (exception) =>
        !used.has(exception) &&
        !expired.has(exception) &&
        !pending.has(exception),
    ),
  };
}

const unique = (lines: readonly string[]): string[] => [...new Set(lines)];

/**
 * What the scan of an image saw, in German.
 *
 * @param report - Its report.
 * @param inventory - What the SBOM of the scan lists.
 * @returns The packages, for the summary of {@link reportLines}.
 */
export function seenInImage(report: ScanReport, inventory: Inventory): string {
  return `${String(inventory.deb)} Pakete aus ${report.distro || 'unbekannt'}, Node.js ${inventory.node || 'nicht gefunden'}, ${String(inventory.npm.length)} Pakete aus npm`;
}

/**
 * The lines the scan prints for one image or one SBOM, in German.
 *
 * @param name - The name of the image or the SBOM.
 * @param report - Its report.
 * @param seen - What the scan saw.
 * @param verdict - The verdict on its findings.
 * @returns The lines, the first a summary.
 */
export function reportLines(
  name: string,
  report: ScanReport,
  seen: string,
  verdict: Verdict,
): string[] {
  const severe = report.findings.filter((finding) =>
    blockingSeverities.includes(finding.severity),
  ).length;
  const lines = [
    `${name}: ${seen}. ${String(report.findings.length)} Befunde, davon ${String(severe)} hoch oder kritisch.`,
  ];
  lines.push(
    ...unique(
      verdict.blocking.map(
        (finding) =>
          `  Blockiert: ${finding.id} (${finding.severity}) in ${finding.packageName} ${finding.packageVersion}, behoben in ${finding.fixVersions.join(', ') || 'unbekannt'}.`,
      ),
    ),
  );
  const coveredBy = new Map<string, Set<string>>();
  for (const { finding, until } of verdict.covered) {
    const key = `${finding.packageName} ${finding.packageVersion} bis ${until}`;
    coveredBy.set(key, (coveredBy.get(key) ?? new Set()).add(finding.id));
  }
  for (const [key, ids] of coveredBy) {
    lines.push(
      `  Durch eine Ausnahme gedeckt: ${String(ids.size)} Befunde in ${key}.`,
    );
  }
  if (verdict.withoutFix.length > 0) {
    lines.push(
      `  Ohne Fix, nicht blockierend: ${String(verdict.withoutFix.length)} hohe oder kritische Befunde in ${unique(verdict.withoutFix.map((finding) => finding.packageName)).join(', ')}.`,
    );
  }
  for (const exception of verdict.expired) {
    lines.push(
      `  Abgelaufen am ${exception.until}: die Ausnahme für ${exception.package} ${exception.version}.`,
    );
  }
  for (const exception of verdict.pending) {
    lines.push(
      `  Gilt erst ab ${exception.since}: die Ausnahme für ${exception.package} ${exception.version}.`,
    );
  }
  return lines;
}

/**
 * The images a call of the scan names.
 *
 * @param args - The arguments after the script. One leading `--` is
 *   dropped, because `pnpm run image:scan -- --image <image>` passes it on.
 * @returns The image of each `--image`, empty for the own images, or
 *   undefined for a wrong call.
 */
export function scanTargets(args: readonly string[]): string[] | undefined {
  const rest = args[0] === '--' ? args.slice(1) : args;
  const images: string[] = [];
  for (let index = 0; index < rest.length; index += 2) {
    const value = rest[index + 1];
    // A value that starts with - would reach docker image save as an option.
    if (
      rest[index] !== '--image' ||
      value === undefined ||
      value === '' ||
      value.startsWith('-')
    ) {
      return undefined;
    }
    images.push(value);
  }
  return images;
}

/**
 * The environment for Grype: the one of the scan without any `GRYPE_`
 * variable, so that a variable such as `GRYPE_ONLY_FIXED` or
 * `GRYPE_DB_AUTO_UPDATE` cannot change what the scan reports.
 *
 * @param environment - The environment of the scan.
 * @returns The same variables without those of Grype.
 */
export function grypeEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(environment).filter(([name]) => !name.startsWith('GRYPE_')),
  );
}

/** Where one scan reads and writes. */
export interface GrypePaths {
  /**
   * What Grype scans: an image saved by `docker image save` as
   * `docker-archive:<path>`, or an SBOM as `sbom:<path>`.
   */
  readonly source: string;
  /** `deploy/images/grype.yaml`. */
  readonly config: string;
  /** The report in JSON. */
  readonly report: string;
  /** The SBOM in CycloneDX. */
  readonly sbom: string;
}

/**
 * The arguments for Grype to scan one source with the configuration
 * of the repository alone. With `--config`, Grype reads no other file of
 * configuration, neither in the working folder nor in the home folder.
 *
 * @param paths - Where it reads and writes.
 * @returns The arguments.
 */
export function grypeArguments(paths: GrypePaths): string[] {
  return [
    paths.source,
    '--config',
    paths.config,
    '--quiet',
    '--output',
    `json=${paths.report}`,
    '--output',
    `cyclonedx-json=${paths.sbom}`,
  ];
}

/**
 * The version of Grype that `mise.toml` pins.
 *
 * @param miseToml - The text of `mise.toml`.
 * @returns The version, or undefined if the file pins none.
 */
export function pinnedGrype(miseToml: string): string | undefined {
  return /^"aqua:anchore\/grype" = "([^"]+)"$/mu.exec(miseToml)?.[1];
}

/**
 * Whether the Grype on the path is the one `mise.toml` pins and
 * `mise.lock` checks.
 *
 * @param pinned - The pinned version, from {@link pinnedGrype}.
 * @param versionOutput - What `grype version -o json` printed.
 * @returns A sentence if it is another one, otherwise undefined.
 */
export function grypeVersionProblem(
  pinned: string | undefined,
  versionOutput: string,
): string | undefined {
  const found = ((): string => {
    try {
      return text(record(JSON.parse(versionOutput))?.['version']) ?? '';
    } catch {
      return '';
    }
  })();
  return pinned !== undefined && found === pinned
    ? undefined
    : `Grype ${found || 'unbekannter Version'} läuft, mise.toml verlangt ${pinned ?? 'keine'}.`;
}

/**
 * Why the scan of one image does not count, apart from its findings.
 *
 * @param report - Its report.
 * @param inventory - What the scan saw.
 * @param expected - What an own image holds; undefined for another image,
 *   of which the scan expects no more than some packages.
 * @returns One sentence per problem; empty if the scan counts.
 */
export function imageProblems(
  report: ScanReport,
  inventory: Inventory,
  expected: Expected | undefined,
): string[] {
  const problems =
    expected === undefined
      ? inventory.deb + inventory.npm.length === 0 && inventory.node === ''
        ? ['Grype sieht keine Pakete.']
        : []
      : inventoryProblems(report.distro, inventory, expected);
  return [...problems, ...ignoredProblems(report)];
}

const ignoredProblems = (report: ScanReport): string[] =>
  report.ignored > 0
    ? [
        `Grype hat ${String(report.ignored)} Befunde selbst ausgeblendet. Ausnahmen stehen nur in deploy/images/scan-exceptions.json.`,
      ]
    : [];

/**
 * The package URLs of an SBOM in CycloneDX, nested components included.
 *
 * @param sbom - The SBOM, parsed.
 * @returns The decoded URLs, each once and sorted.
 */
export function purlsOf(sbom: unknown): string[] {
  const walk = (components: unknown): string[] =>
    Array.isArray(components)
      ? (components as readonly unknown[]).flatMap((component) => {
          const fields = record(component);
          const purl = text(fields?.['purl']);
          return [
            ...(purl === undefined ? [] : [decodeURIComponent(purl)]),
            ...walk(fields?.['components']),
          ];
        })
      : [];
  return unique(walk(record(sbom)?.['components'])).sort();
}

/**
 * Why the scan of the SBOM of a tarball does not count, apart from its
 * findings: Grype must have read every component, also the bundled code
 * nested under the dependency that carries it.
 *
 * @param report - Its report.
 * @param listed - The package URLs of the SBOM of the tarball.
 * @param seen - The package URLs of the SBOM Grype wrote.
 * @returns One sentence per problem; empty if the scan counts.
 */
export function sbomProblems(
  report: ScanReport,
  listed: readonly string[],
  seen: readonly string[],
): string[] {
  const missing = listed.filter((purl) => !seen.includes(purl));
  return [
    ...(missing.length > 0
      ? [`Grype sieht ${missing.join(', ')} aus der SBOM nicht.`]
      : []),
    ...ignoredProblems(report),
  ];
}
