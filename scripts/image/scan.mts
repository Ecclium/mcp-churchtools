// Scans the two images of Ecclium and the SBOMs of its two tarballs for
// known vulnerabilities with Grype (ADR 0038, ADR 0040), locally and in the
// jobs image-smoke-amd64 and image-smoke-arm64 of ci.yml:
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
//    The SBOMs come from dist/pack/, where pnpm run product:pack writes
//    them. In an image, Grype sees only zod and the plugin API beside the
//    bundle; the SBOM names what the bundle holds.
// 3. Judges the findings with scripts/image/scan-verdict.mts: high or
//    critical with a fix blocks unless an exception covers it; without a
//    fix it is listed. The scan must have seen Debian, Node.js and the
//    packages of Ecclium, and every component of an SBOM, so that a scan
//    that saw nothing never passes.
//
// With --image the scan judges any local image the same way, without the
// SBOMs, but expects no more than some packages; that is the way to show
// the check failing on an image with known vulnerabilities. Prints lines in
// German. Ends with 0 if every image and SBOM passes, 1 if one does not, an
// SBOM is missing or the call or the Dockerfile do not fit, 69 if the scan
// could not run and 78 if the file of exceptions is invalid. Removes its
// temporary files unless interrupted.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { imageNames } from './context.mts';
import {
  exceptionsOf,
  type Expected,
  expectedOfDockerfile,
  grypeArguments,
  grypeEnvironment,
  grypeVersionProblem,
  imageProblems,
  inventoryOf,
  judgeFindings,
  pinnedGrype,
  purlsOf,
  reportLines,
  sbomProblems,
  type ScanException,
  type ScanReport,
  scanReportOf,
  scanTargets,
  seenInImage,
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

const images =
  scanTargets(process.argv.slice(2)) ??
  stop(1, 'Aufruf: node scripts/image/scan.mts [--image <Image>]...');
const ownImages = images.length === 0;
if (ownImages) images.push(imageNames.server, imageNames.runner);

const packed = join(root, 'dist', 'pack');
const sboms =
  ownImages && existsSync(packed)
    ? readdirSync(packed).filter((name) => name.endsWith('.cdx.json'))
    : [];
if (ownImages && sboms.length !== 2) {
  stop(
    1,
    'In dist/pack/ fehlen die SBOMs der beiden Tarballs. Zuerst «pnpm run product:pack».',
  );
}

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

// Only the Grype that mise.toml pins and mise.lock checks, and none of the
// GRYPE_ variables of the environment.
const pinned =
  pinnedGrype(readFileSync(join(root, 'mise.toml'), 'utf8')) ??
  stop(69, 'mise.toml legt keine Version von Grype fest.');
const environment = grypeEnvironment(process.env);
const version = spawnSync('grype', ['version', '-o', 'json'], {
  encoding: 'utf8',
  env: environment,
});
if (version.error !== undefined || version.status !== 0) {
  stop(69, 'Grype fehlt. Installieren Sie die Werkzeuge mit «mise install».');
}
const versionProblem = grypeVersionProblem(pinned, version.stdout);
if (versionProblem !== undefined) stop(69, versionProblem);

const today = new Date().toISOString().slice(0, 10);
const work = mkdtempSync(join(tmpdir(), 'ecclium-image-scan-'));

/** Why a scan could not run, with the code to end with. */
interface Abort {
  readonly code: number;
  readonly line: string;
}

/** The verdict on one image or SBOM, whether it passed, and its database. */
interface Scanned {
  readonly verdict: Verdict;
  readonly passed: boolean;
  readonly database: string;
}

/** What the report and the SBOM that Grype wrote say about its source. */
interface Judged {
  readonly seen: string;
  readonly problems: readonly string[];
}

// process.exit inside the try below would skip its finally and leave the
// archives behind, so a failure to scan is returned, not thrown.
const scanSource = (
  name: string,
  source: string,
  judge: (report: ScanReport, sbom: unknown) => Judged | string,
): Scanned | Abort => {
  const json = join(work, 'report.json');
  const sbom = join(work, 'sbom.cdx.json');
  // A report of the scan before must not stand in for this one.
  for (const path of [json, sbom]) rmSync(path, { force: true });
  const scan = spawnSync(
    'grype',
    grypeArguments({ source, config, report: json, sbom }),
    {
      encoding: 'utf8',
      env: environment,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 15 * 60_000,
    },
  );
  if (
    scan.error !== undefined ||
    scan.status !== 0 ||
    !existsSync(json) ||
    !existsSync(sbom)
  ) {
    return {
      code: 69,
      line: `Grype konnte ${name} nicht prüfen (Ende ${String(scan.status)}).\n${lastLines(scan.stderr)}`,
    };
  }
  const report = scanReportOf(readJson(json));
  if (typeof report === 'string')
    return { code: 69, line: `${name}: ${report}` };
  const judged = judge(report, readJson(sbom));
  if (typeof judged === 'string') {
    return { code: 69, line: `${name}: ${judged}` };
  }
  const verdict = judgeFindings(report.findings, exceptions, today);
  for (const line of reportLines(name, report, judged.seen, verdict)) {
    say(line);
  }
  for (const problem of judged.problems) say(`  ${problem}`);
  return {
    verdict,
    passed: judged.problems.length === 0 && verdict.blocking.length === 0,
    database: report.databaseBuilt,
  };
};

const scanImage = (image: string): Scanned | Abort => {
  const archive = join(work, 'image.tar');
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
  const result = scanSource(
    image,
    `docker-archive:${archive}`,
    (report, sbom) => {
      const inventory = inventoryOf(sbom);
      return typeof inventory === 'string'
        ? inventory
        : {
            seen: seenInImage(report, inventory),
            problems: imageProblems(
              report,
              inventory,
              ownImages ? expected : undefined,
            ),
          };
    },
  );
  rmSync(archive, { force: true });
  return result;
};

const scanSbom = (name: string): Scanned | Abort => {
  const path = join(packed, name);
  const listed = purlsOf(readJson(path));
  return scanSource(name, `sbom:${path}`, (report, sbom) => ({
    seen: `${String(listed.length)} Bestandteile`,
    problems: sbomProblems(report, listed, purlsOf(sbom)),
  }));
};

const results: Scanned[] = [];
let aborted: Abort | undefined;
try {
  for (const scan of [
    ...images.map((image) => () => scanImage(image)),
    ...sboms.map((name) => () => scanSbom(name)),
  ]) {
    const result = scan();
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

// An exception that covers nothing in any image or SBOM is stale. It does
// not fail the scan, so that a pull request on another topic stays green,
// but the update that made it stale should remove it.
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
    'Die Prüfung der Images und der SBOMs ist nicht bestanden. Beheben Sie die blockierenden Befunde mit einem neueren Basis-Image oder einer neueren Abhängigkeit oder, wenn es noch keines gibt, mit einer Ausnahme samt Begründung und Ende (docs/betrieb/container.md).',
  );
}
say(
  ownImages
    ? 'Die Prüfung der Images und der SBOMs ist bestanden.'
    : 'Die Prüfung der Images ist bestanden.',
);
