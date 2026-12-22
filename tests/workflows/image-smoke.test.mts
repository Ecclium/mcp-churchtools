import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { jobsOf, runValues } from '../support/workflows.mts';

// The jobs image-smoke-amd64 and image-smoke-arm64 of ci.yml (ADR 0038):
// each builds the product, packs it, builds both images from the tarballs,
// proves them in Docker, outside the network namespace of the checks
// (ADR 0052), checks the bundle for self-hosting behind its proxy
// (ADR 0078) and scans the images with Grype. These tests read the workflow as
// text: each job only reads, has no secret and no cache, always runs on
// its architecture, waits for no other job, installs Grype, skips no step,
// and runs the steps in order, so that a failed proof or a blocking
// finding fails the job.

const ci = readFileSync(
  new URL('../../.github/workflows/ci.yml', import.meta.url),
  'utf8',
);

/** The runner of each job: the architecture is the point of the job. */
const runners = {
  'image-smoke-amd64': 'ubuntu-24.04',
  'image-smoke-arm64': 'ubuntu-24.04-arm',
} as const;

type ImageJob = keyof typeof runners;

const jobOf = (workflow: string, name: ImageJob): string =>
  jobsOf(workflow).find(([job]) => job === name)?.[1] ?? '';

/** Whatever would let a job pass without its proofs. */
export function imageSmokeViolations(
  workflow: string,
  name: ImageJob,
): string[] {
  const job = jobOf(workflow, name);
  if (job === '') return [`Der Job ${name} fehlt.`];
  const found: string[] = [];
  if (!new RegExp(`^ {4}runs-on: ${runners[name]}$`, 'm').test(job)) {
    found.push(`Der Job läuft nicht auf ${runners[name]}.`);
  }
  const permissions = /^ {4}permissions:\n((?: {6}.*\n)*)/m.exec(job)?.[1];
  if (permissions?.trim() !== 'contents: read') {
    found.push('Der Job darf mehr als lesen.');
  }
  const minutes = /^ {4}timeout-minutes: (\d+)$/m.exec(job)?.[1];
  if (minutes === undefined || Number(minutes) > 30) {
    found.push('Der Job hat keine Frist von höchstens 30 Minuten.');
  }
  // A condition on the job or on a step would skip the proof and leave
  // the job green; so would a job it waits for and that fails.
  if (/^\s+(?:- )?if:/m.test(job)) {
    found.push('Der Job oder ein Schritt hat eine Bedingung.');
  }
  if (/^\s+needs:/m.test(job)) found.push('Der Job wartet auf einen anderen.');
  if (/^\s+(?:- )?(?:working-directory|shell):/m.test(job)) {
    found.push(
      'Ein Schritt läuft in einem anderen Ordner oder einer anderen Shell.',
    );
  }
  if (/continue-on-error/.test(job)) found.push('Ein Fehler wird übergangen.');
  if (/\bsecrets\./.test(job)) found.push('Der Job nutzt ein Geheimnis.');
  if (!/persist-credentials: false/.test(job))
    found.push('Checkout behält das Token.');
  if (!/^ {10}cache: false$/m.test(job)) found.push('mise nutzt einen Cache.');
  const tools = /^ {10}install_args: (.*)$/m.exec(job)?.[1]?.split(' ') ?? [];
  if (!tools.includes('aqua:anchore/grype')) {
    found.push('mise installiert Grype nicht.');
  }
  const commands = runValues(job, name).map((command) => command.trim());
  const expected = [
    'pnpm install --frozen-lockfile',
    'git diff --exit-code',
    'pnpm run build',
    'pnpm run product:pack',
    'pnpm run selfhost:pack',
    'pnpm run image:build',
    'pnpm run image:smoke',
    'pnpm run selfhost:check',
    'pnpm run image:scan',
    'git diff --exit-code',
  ];
  if (JSON.stringify(commands) !== JSON.stringify(expected)) {
    found.push(`Die Befehle des Jobs sind ${JSON.stringify(commands)}.`);
  }
  return found;
}

describe.each(Object.keys(runners) as ImageJob[])('the job %s', (name) => {
  it('reads only, keeps no token, has no secret, no cache and no condition, and runs the smoke test', () => {
    expect(imageSmokeViolations(ci, name)).toEqual([]);
  });

  const job = jobOf(ci, name);
  it.each([
    ['no job', ci.replace(job, '')],
    [
      'another runner',
      ci.replace(job, job.replace(/^ {4}runs-on: .*$/m, '    runs-on: x')),
    ],
    [
      'a right to write',
      ci.replace(job, job.replace('contents: read', 'contents: write')),
    ],
    [
      'no limit of time',
      ci.replace(job, job.replace(/^ {4}timeout-minutes: \d+\n/m, '')),
    ],
    [
      'a condition',
      ci.replace(
        job,
        job.replace(
          '    runs-on:',
          "    if: github.event_name == 'never'\n    runs-on:",
        ),
      ),
    ],
    [
      'an ignored failure',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run image:smoke',
          'run: pnpm run image:smoke\n        continue-on-error: true',
        ),
      ),
    ],
    [
      'a failure swallowed by the shell',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run image:smoke',
          'run: pnpm run image:smoke || true',
        ),
      ),
    ],
    [
      'no smoke test',
      ci.replace(
        job,
        job.replace('run: pnpm run image:smoke', 'run: echo image:smoke'),
      ),
    ],
    [
      'no build of the images',
      ci.replace(job, job.replace('run: pnpm run image:build', 'run: true')),
    ],
    [
      'a cache of mise',
      ci.replace(job, job.replace('cache: false', 'cache: true')),
    ],
    [
      'a right beside reading',
      ci.replace(
        job,
        job.replace('contents: read', 'contents: read\n      id-token: write'),
      ),
    ],
    [
      'a limit of time too long',
      ci.replace(
        job,
        job.replace(/^ {4}timeout-minutes: \d+$/m, '    timeout-minutes: 999'),
      ),
    ],
    [
      'a token kept by checkout',
      ci.replace(
        job,
        job.replace('persist-credentials: false', 'fetch-depth: 1'),
      ),
    ],
    [
      'a condition on the step of the smoke test',
      ci.replace(
        job,
        job.replace(
          '        run: pnpm run image:smoke',
          '        if: false\n        run: pnpm run image:smoke',
        ),
      ),
    ],
    [
      'a job it waits for',
      ci.replace(
        job,
        job.replace('    runs-on:', '    needs: check\n    runs-on:'),
      ),
    ],
    [
      'another folder for a step',
      ci.replace(
        job,
        job.replace(
          '        run: pnpm run image:smoke',
          '        working-directory: docs\n        run: pnpm run image:smoke',
        ),
      ),
    ],
    [
      'the smoke test before the build of the images',
      ci.replace(
        job,
        job
          .replace('run: pnpm run image:build', 'run: SWAP')
          .replace('run: pnpm run image:smoke', 'run: pnpm run image:build')
          .replace('run: SWAP', 'run: pnpm run image:smoke'),
      ),
    ],
    [
      'no check for changed files at the end',
      ci.replace(
        job,
        job.replace(
          /\n {6}- name: Check that the smoke test, the check and the scan changed no tracked file\n {8}run: git diff --exit-code\n/,
          '\n',
        ),
      ),
    ],
    [
      'no check of the bundle for self-hosting',
      ci.replace(
        job,
        job.replace('run: pnpm run selfhost:check', 'run: echo selfhost:check'),
      ),
    ],
    [
      'a failure of the check of the bundle swallowed by the shell',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run selfhost:check',
          'run: pnpm run selfhost:check || true',
        ),
      ),
    ],
    [
      'the check of the bundle before the build of the images',
      ci.replace(
        job,
        job
          .replace('run: pnpm run image:build', 'run: SWAP')
          .replace('run: pnpm run selfhost:check', 'run: pnpm run image:build')
          .replace('run: SWAP', 'run: pnpm run selfhost:check'),
      ),
    ],
    [
      'no scan of the images',
      ci.replace(
        job,
        job.replace('run: pnpm run image:scan', 'run: echo image:scan'),
      ),
    ],
    [
      'a failure of the scan swallowed by the shell',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run image:scan',
          'run: pnpm run image:scan || true',
        ),
      ),
    ],
    [
      'an ignored failure of the scan',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run image:scan',
          'run: pnpm run image:scan\n        continue-on-error: true',
        ),
      ),
    ],
    [
      'the scan before the build of the images',
      ci.replace(
        job,
        job
          .replace('run: pnpm run image:build', 'run: SWAP')
          .replace('run: pnpm run image:scan', 'run: pnpm run image:build')
          .replace('run: SWAP', 'run: pnpm run image:scan'),
      ),
    ],
    [
      'no Grype among the tools of mise',
      ci.replace(job, job.replace(' aqua:anchore/grype', '')),
    ],
    [
      'Grype only as a part of another name',
      ci.replace(
        job,
        job.replace(' aqua:anchore/grype', ' aqua:anchore/grype-old'),
      ),
    ],
    [
      'a secret',
      ci.replace(
        job,
        job.replace(
          'run: pnpm run image:smoke',
          'run: pnpm run image:smoke\n        env:\n          TOKEN: ${{ secrets.TOKEN }}',
        ),
      ),
    ],
  ])('reports %s', (_case, changed) => {
    expect(changed).not.toBe(ci);
    expect(imageSmokeViolations(changed, name)).not.toEqual([]);
  });
});

// The jobs run `pnpm run image:build`, `pnpm run image:smoke`,
// `pnpm run selfhost:check` and `pnpm run image:scan`; what those run
// stands in package.json, so that a changed script could not make a job
// pass without its proofs.
describe('the scripts behind the jobs', () => {
  it('run exactly the build of the images, the drivers of the smoke test and of the check of the bundle, and the scan', () => {
    const scripts = (
      JSON.parse(
        readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
      ) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts['image:build']).toBe('node scripts/image/build.mts');
    expect(scripts['image:smoke']).toBe('node scripts/image-smoke/run.mts');
    expect(scripts['selfhost:check']).toBe('node scripts/selfhost/run.mts');
    expect(scripts['image:scan']).toBe('node scripts/image/scan.mts');
  });
});
