/**
 * Checks the licences of the installed dependencies of every package in the
 * workspace against two lists (ADR 0021).
 *
 * Dependencies that ship with Ecclium may only use permissive licences.
 * Tools used during development may also use a few more, because they are
 * never distributed. An unknown licence is an error.
 *
 * The check sees what pnpm installs, nothing else. Code that a dependency
 * bundles into its own files has no entry in the lockfile and stays
 * invisible here. A report that is not JSON, or that leaves out a runtime
 * dependency named in a manifest, is an error, so that the check cannot
 * pass with nothing checked.
 *
 * Usage: `node scripts/check-licenses.mts`
 *
 * @packageDocumentation
 */
import { readdirSync, readFileSync } from 'node:fs';

import { runPnpm } from './lib/pnpm.mts';

/** Licences allowed for dependencies that ship with Ecclium. */
export const runtimeLicences: ReadonlySet<string> = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'ISC',
  'MIT',
]);

/** Licences allowed for tools that are only used during development. */
export const developmentLicences: ReadonlySet<string> = new Set([
  ...runtimeLicences,
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC0-1.0',
  'MPL-2.0',
  // argparse, which markdown-it brings for its command line; markdown-it
  // is only the second parser of a test (ADR 0030).
  'PSF-2.0',
]);

/** One dependency as listed by `pnpm licenses list --json`. */
export interface LicenceEntry {
  readonly name: string;
  readonly versions: readonly string[];
  readonly license: string;
}

/** The output of `pnpm licenses list --json`, grouped by licence. */
export type LicenceReport = Readonly<Record<string, readonly LicenceEntry[]>>;

/**
 * Tells whether an SPDX licence expression is allowed by a list.
 *
 * `OR` needs one allowed side and `AND` needs both. A licence with a `WITH`
 * exception counts only if the whole term is on the list. Anything the
 * parser does not understand is not allowed.
 *
 * @param expression - Licence from a package manifest, such as `(MIT OR Apache-2.0)`.
 * @param allowed - Allowed licence identifiers.
 * @returns Whether the expression is allowed.
 */
export function isAllowed(
  expression: string,
  allowed: ReadonlySet<string>,
): boolean {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let position = 0;
  const next = (): string | undefined => tokens[position];

  // or := and ('OR' and)* ; and := term ('AND' term)* ;
  // term := '(' or ')' | id ('WITH' id)?
  // Every branch consumes its tokens, so a syntax error is always noticed.
  const parseTerm = (): boolean | undefined => {
    const token = tokens[position++];
    if (token === '(') {
      const inner = parseOr();
      return tokens[position++] === ')' ? inner : undefined;
    }
    if (token === undefined || token === ')' || /^(AND|OR|WITH)$/.test(token)) {
      return undefined;
    }
    if (next() === 'WITH') {
      const exception = tokens[position + 1];
      position += 2;
      return exception === undefined
        ? undefined
        : allowed.has(`${token} WITH ${exception}`);
    }
    return allowed.has(token);
  };
  const parseAnd = (): boolean | undefined => {
    let result = parseTerm();
    while (next() === 'AND') {
      position++;
      const right = parseTerm();
      result =
        result === undefined || right === undefined
          ? undefined
          : result && right;
    }
    return result;
  };
  const parseOr = (): boolean | undefined => {
    let result = parseAnd();
    while (next() === 'OR') {
      position++;
      const right = parseAnd();
      result =
        result === undefined || right === undefined
          ? undefined
          : result || right;
    }
    return result;
  };

  const result = parseOr();
  return result === true && position === tokens.length;
}

/**
 * Lists every dependency whose licence is not allowed.
 *
 * @param report - Output of `pnpm licenses list --json`.
 * @param allowed - Allowed licence identifiers.
 * @returns One `name@version (licence)` entry per violation, sorted.
 */
export function findViolations(
  report: LicenceReport,
  allowed: ReadonlySet<string>,
): string[] {
  const violations: string[] = [];
  for (const entries of Object.values(report)) {
    for (const entry of entries) {
      if (!isAllowed(entry.license, allowed)) {
        for (const version of entry.versions) {
          violations.push(`${entry.name}@${version} (${entry.license})`);
        }
      }
    }
  }
  return violations.sort();
}

/**
 * Counts the package versions in a report.
 *
 * @param report - Output of `pnpm licenses list --json`.
 * @returns The number of package versions.
 */
export function countPackages(report: LicenceReport): number {
  return Object.values(report)
    .flat()
    .reduce((sum, entry) => sum + entry.versions.length, 0);
}

/** Where and with which environment {@link readReport} runs pnpm. */
export interface ReportOptions {
  /** Root of the workspace to read, by default the current directory. */
  readonly dir?: string;
  /** Environment for pnpm, by default that of this process. */
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Lists the licences of the installed dependencies of every package in a
 * workspace.
 *
 * `-r` is what makes this cover the packages under `packages/`. Without it
 * pnpm reads only the root package, which reaches the workspace packages
 * through links it does not follow, so their dependencies would appear in
 * neither scope.
 *
 * @param scope - `--prod` for dependencies at run time, `--dev` for development.
 * @param options - Workspace and environment for pnpm.
 * @returns The report of pnpm, empty if the scope has no dependencies.
 * @throws {Error} If pnpm cannot be started or exits with an error.
 */
export function readReport(
  scope: '--dev' | '--prod',
  options: ReportOptions = {},
): LicenceReport {
  const dir = options.dir === undefined ? [] : ['--dir', options.dir];
  return parseReport(
    runPnpm([...dir, 'licenses', 'list', '--json', '-r', scope], options.env),
  );
}

/**
 * Reads the output of `pnpm licenses list --json`.
 *
 * Without dependencies in the scope, the pinned pnpm prints an empty object.
 * Anything else than one object of JSON, such as a notice before it or a
 * sentence instead of it, is an error and not an empty report.
 *
 * @param output - What pnpm printed.
 * @returns The report, empty if pnpm found no dependencies.
 * @throws {Error} If the output is not one object of JSON.
 */
export function parseReport(output: string): LicenceReport {
  const text = output.trim();
  let report: unknown;
  try {
    report = JSON.parse(text);
  } catch {
    report = undefined;
  }
  if (typeof report !== 'object' || report === null || Array.isArray(report)) {
    throw new Error(
      `pnpm licenses list hat keinen Bericht in JSON ausgegeben, sondern ${JSON.stringify(text.slice(0, 200))}.`,
    );
  }
  return report as LicenceReport;
}

/** The part of a package manifest that names its runtime dependencies. */
export interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
}

/**
 * Lists the runtime dependencies named in the manifests that the report
 * leaves out. Packages of the workspace (`workspace:`) and local folders
 * (`link:`, `file:`) have no entry in the report and are skipped. An alias
 * (`npm:`) counts under the name of the package it installs.
 *
 * @param report - Output of `pnpm licenses list --json --prod`.
 * @param manifests - The manifests of the workspace.
 * @returns The names that are missing, sorted and once each.
 */
export function missingDependencies(
  report: LicenceReport,
  manifests: readonly Manifest[],
): string[] {
  const listed = new Set(
    Object.values(report)
      .flat()
      .map((entry) => entry.name),
  );
  const missing = new Set<string>();
  for (const { dependencies = {} } of manifests) {
    for (const [key, range] of Object.entries(dependencies)) {
      if (/^(workspace|link|file):/.test(range)) continue;
      const name = range.startsWith('npm:')
        ? range.slice(4).replace(/(?<=.)@[^@]*$/, '')
        : key;
      if (!listed.has(name)) missing.add(name);
    }
  }
  return [...missing].sort();
}

/**
 * Reads the manifest of the root and of every package under packages/.
 *
 * @returns The manifests, the root first.
 */
function readManifests(): Manifest[] {
  const root = new URL('../', import.meta.url);
  const packages = new URL('packages/', root);
  return [
    new URL('package.json', root),
    ...readdirSync(packages, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => new URL(`${entry.name}/package.json`, packages)),
  ].map((url) => JSON.parse(readFileSync(url, 'utf8')) as Manifest);
}

function main(): number {
  const scopes = [
    ['zur Laufzeit', readReport('--prod'), runtimeLicences],
    ['für die Entwicklung', readReport('--dev'), developmentLicences],
  ] as const;
  let failures = 0;
  const missing = missingDependencies(scopes[0][1], readManifests());
  failures += missing.length;
  for (const name of missing) {
    console.error(
      `Abhängigkeit zur Laufzeit fehlt im Bericht von pnpm: ${name}. Ist sie installiert?`,
    );
  }
  for (const [label, report, allowed] of scopes) {
    const violations = findViolations(report, allowed);
    failures += violations.length;
    for (const violation of violations) {
      console.error(`Nicht erlaubte Lizenz ${label}: ${violation}`);
    }
    console.log(
      `Lizenzen ${label}: ${String(countPackages(report))} Pakete geprüft, ${String(violations.length)} nicht erlaubt.`,
    );
  }
  return failures === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = main();
}
