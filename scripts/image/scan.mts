// Scans the two images of Ecclium for known vulnerabilities with Grype
// (ADR 0038), locally and in the jobs image-smoke-amd64 and
// image-smoke-arm64 of ci.yml:
//
//   pnpm run image:scan                       (after pnpm run image:build)
//   pnpm run image:scan -- --image <image>    (another local image)
//
// 1. Checks deploy/images/scan-exceptions.json and that the Grype on the
//    path is the one mise.toml pins.
// 2. Saves each image from Docker into a temporary archive, because Grype
//    reaches the daemon only through the default socket, which OrbStack
//    and Colima do not use, and scans the archive with
//    deploy/images/grype.yaml and without any GRYPE_ variable of the
//    environment. Grype fetches its database on the way, from the network.
// 3. Judges the findings with scripts/image/scan-verdict.mts: high or
//    critical with a fix blocks unless an exception covers it; without a
//    fix it is listed. The scan must have seen Debian, Node.js and the
//    packages of Ecclium, so that a scan that saw nothing never passes.
//
// With --image the scan judges any local image the same way but expects
// no more than some packages; that is the way to show the check failing on
// an image with known vulnerabilities. Prints lines in German. Ends with 0
// if every image passes, 1 if one does not, 69 if the scan could not run
// and 78 if the file of exceptions is invalid. Leaves nothing behind.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { imageNames } from './context.mts';
import {
  exceptionsOf,
  type Expected,
  expectedOfDockerfile,
  type Inventory,
  inventoryOf,
  inventoryProblems,
  judgeFindings,
  reportLines,
  type ScanException,
  scanReportOf,
  type Verdict,
} from './scan-verdict.mts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const config = join(root, 'deploy', 'images', 'grype.yaml');

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
function stop(code: number, line: string): never {
  process.stderr.write(`${line}\n`);
  process.exit(code);
}
const lastLines = (output: string | null): string =>
  (output ?? '').trim().split('\n').slice(-5).join('\n');
// A file that is no JSON reads as undefined, which the verdicts reject.
const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
};

const args = process.argv.slice(2);
const images: string[] = [];
for (let index = 0; index < args.length; index += 2) {
  const value = args[index + 1];
  if (args[index] !== '--image' || value === undefined || value === '') {
    stop(1, 'Aufruf: node scripts/image/scan.mts [--image <Image>]...');
  }
  images.push(value);
}
const ownImages = images.length === 0;
if (ownImages) images.push(imageNames.server, imageNames.runner);

const exceptionsFile = exceptionsOf(
  readJson(join(root, 'deploy', 'images', 'scan-exceptions.json')),
);
if (exceptionsFile.problems.length > 0) {
  stop(
    78,
    `deploy/images/scan-exceptions.json ist ungültig:\n${exceptionsFile.problems.join('\n')}`,
  );
}
const exceptions: readonly ScanException[] = exceptionsFile.exceptions;

const expectedOrProblem = expectedOfDockerfile(
  readFileSync(join(root, 'deploy', 'images', 'Dockerfile'), 'utf8'),
);
if (typeof expectedOrProblem === 'string') stop(1, expectedOrProblem);
const expected: Expected = expectedOrProblem;

// With --image the scan expects no more than some packages.
const scanProblems = (distro: string, inventory: Inventory): string[] => {
  if (ownImages) return inventoryProblems(distro, inventory, expected);
  return inventory.deb + inventory.npm.length === 0 && inventory.node === ''
    ? ['Grype sieht keine Pakete.']
    : [];
};

// Only the Grype that mise.toml pins and mise.lock checks; a variable such
// as GRYPE_ONLY_FIXED or GRYPE_DB_AUTO_UPDATE could otherwise change what
// the scan reports.
const pinned = /^"aqua:anchore\/grype" = "([^"]+)"$/mu.exec(
  readFileSync(join(root, 'mise.toml'), 'utf8'),
)?.[1];
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GRYPE_')),
);
const version = spawnSync('grype', ['version', '-o', 'json'], {
  encoding: 'utf8',
  env: environment,
});
if (version.error !== undefined || version.status !== 0) {
  stop(69, 'Grype fehlt. Installieren Sie die Werkzeuge mit «mise install».');
}
const found = ((): string => {
  try {
    return (JSON.parse(version.stdout) as { version?: string }).version ?? '';
  } catch {
    return '';
  }
})();
if (pinned === undefined || found !== pinned) {
  stop(
    69,
    `Grype ${found || 'unbekannter Version'} läuft, mise.toml verlangt ${pinned ?? 'keine'}.`,
  );
}

const today = new Date().toISOString().slice(0, 10);
const work = mkdtempSync(join(tmpdir(), 'ecclium-image-scan-'));

/** Why the scan of an image could not run, with the code to end with. */
interface Abort {
  readonly code: number;
  readonly line: string;
}

/** The verdict on one image, whether it passed, and its database. */
interface Scanned {
  readonly verdict: Verdict;
  readonly passed: boolean;
  readonly database: string;
}

// process.exit inside the try below would skip its finally and leave the
// archives behind, so a failure to scan is returned, not thrown.
const scanImage = (index: number, image: string): Scanned | Abort => {
  const archive = join(work, `${String(index)}.tar`);
  const save = spawnSync('docker', ['image', 'save', image, '-o', archive], {
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  if (save.error !== undefined || save.status !== 0) {
    return {
      code: 69,
      line: `${image} liess sich nicht aus Docker holen. Läuft Docker, und ist das Image gebaut («pnpm run image:build»)?\n${lastLines(save.stderr)}`,
    };
  }
  const json = join(work, `${String(index)}.json`);
  const sbom = join(work, `${String(index)}.cdx.json`);
  const scan = spawnSync(
    'grype',
    [
      `docker-archive:${archive}`,
      '--config',
      config,
      '--quiet',
      '--output',
      `json=${json}`,
      '--output',
      `cyclonedx-json=${sbom}`,
    ],
    {
      encoding: 'utf8',
      env: environment,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 15 * 60_000,
    },
  );
  rmSync(archive, { force: true });
  if (
    scan.error !== undefined ||
    scan.status !== 0 ||
    !existsSync(json) ||
    !existsSync(sbom)
  ) {
    return {
      code: 69,
      line: `Grype konnte ${image} nicht prüfen (Ende ${String(scan.status)}).\n${lastLines(scan.stderr)}`,
    };
  }
  const report = scanReportOf(readJson(json));
  if (typeof report === 'string')
    return { code: 69, line: `${image}: ${report}` };
  const inventory = inventoryOf(readJson(sbom));
  if (typeof inventory === 'string') {
    return { code: 69, line: `${image}: ${inventory}` };
  }
  const verdict = judgeFindings(report.findings, exceptions, today);
  for (const line of reportLines(image, report, inventory, verdict)) {
    say(line);
  }
  const problems = scanProblems(report.distro, inventory);
  if (report.ignored > 0) {
    problems.push(
      `Grype hat ${String(report.ignored)} Befunde selbst ausgeblendet. Ausnahmen stehen nur in deploy/images/scan-exceptions.json.`,
    );
  }
  for (const problem of problems) say(`  ${problem}`);
  return {
    verdict,
    passed: problems.length === 0 && verdict.blocking.length === 0,
    database: report.databaseBuilt,
  };
};

const results: Scanned[] = [];
let aborted: Abort | undefined;
try {
  for (const [index, image] of images.entries()) {
    const result = scanImage(index, image);
    if ('code' in result) {
      aborted = result;
      break;
    }
    results.push(result);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (aborted !== undefined) stop(aborted.code, aborted.line);
const verdicts = results.map((result) => result.verdict);
const failed = results.some((result) => !result.passed);
const database = results[0]?.database ?? '';

// An exception that covers nothing in any image is stale. It does not fail
// the scan, so that a pull request on another topic stays green, but the
// update of the base image that made it stale should remove it.
for (const exception of ownImages ? exceptions : []) {
  if (verdicts.every((verdict) => verdict.unused.includes(exception))) {
    say(
      `Hinweis: Die Ausnahme für ${exception.package} ${exception.version} deckt keinen Befund mehr. Entfernen Sie sie aus deploy/images/scan-exceptions.json.`,
    );
  }
}
say(
  `Grype ${pinned}, Datenbank vom ${database || 'unbekannten Tag'}, geprüft am ${today}.`,
);
if (failed) {
  stop(
    1,
    'Die Prüfung der Images ist nicht bestanden. Beheben Sie die blockierenden Befunde mit einem neueren Basis-Image oder, wenn es noch keines gibt, mit einer Ausnahme samt Begründung und Ende (docs/betrieb/container.md).',
  );
}
say('Die Prüfung der Images ist bestanden.');
