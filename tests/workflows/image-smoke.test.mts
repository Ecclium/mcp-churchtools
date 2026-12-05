import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { jobsOf, runValues } from '../support/workflows.mts';

// The jobs image-smoke-amd64 and image-smoke-arm64 of ci.yml (ADR 0038):
// each builds the product, packs it, builds both images from the tarballs
// and proves them in Docker, outside the network namespace of the checks
// (ADR 0052). These tests read the workflow as text: each job only reads,
// has no secret and no cache, always runs on its architecture, and runs
// the steps in order, so that a failed proof fails the job.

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
  if (!/^ {4}timeout-minutes: \d+$/m.test(job))
    found.push('Der Job hat keine Frist.');
  if (/^ {4}if:/m.test(job)) found.push('Der Job hat eine Bedingung.');
  if (/continue-on-error/.test(job)) found.push('Ein Fehler wird übergangen.');
  if (/\bsecrets\./.test(job)) found.push('Der Job nutzt ein Geheimnis.');
  if (!/persist-credentials: false/.test(job))
    found.push('Checkout behält das Token.');
  if (!/^ {10}cache: false$/m.test(job)) found.push('mise nutzt einen Cache.');
  const commands = runValues(job, name).map((command) => command.trim());
  const expected = [
    'pnpm install --frozen-lockfile',
    'git diff --exit-code',
    'pnpm run build',
    'pnpm run product:pack',
    'pnpm run image:build',
    'pnpm run image:smoke',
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

// The jobs run `pnpm run image:build` and `pnpm run image:smoke`; what
// those run stands in package.json, so that a changed script could not
// make a job pass without its proofs.
describe('the scripts behind the jobs', () => {
  it('run exactly the build of the images and the driver of the smoke test', () => {
    const scripts = (
      JSON.parse(
        readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
      ) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts['image:build']).toBe('node scripts/image/build.mts');
    expect(scripts['image:smoke']).toBe('node scripts/image-smoke/run.mts');
  });
});
