import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { afterAll, describe, expect, it } from 'vitest';

import { jobsOf, runCommand, runValues } from '../support/workflows.mts';

// The draft of the release in release.yml (ADR 0040). A maintainer starts it
// by hand. Its jobs images-amd64 and images-arm64 build, pack, prove and
// scan the product exactly as the jobs image-smoke-* of ci.yml do, plus one
// step that records the checksums of the two tarballs, their SBOMs and the
// bundle for self-hosting (ADR 0082). Only when both pass, the job attest
// checks where the run comes from, what the checksums name, that each
// tarball has its SBOM and that the bundle fits its checksum, signs them and
// verifies the bundle without an account. These tests read the workflow as
// text and run the two scripts that carry the files from one job to the
// other with bash, as the runner does. Rights and secrets are checked for every workflow in
// permissions.test.mts, the pinned actions in toolchain.test.mts.

const read = (name: string): string =>
  readFileSync(
    new URL(`../../.github/workflows/${name}`, import.meta.url),
    'utf8',
  );
const release = read('release.yml');
const ci = read('ci.yml');

const sumsStep = 'Record the checksums of the tarballs and the bundle';
const checkStep = 'Check the ref, the checksums, the SBOMs and the bundle';
const architectures = ['amd64', 'arm64'] as const;

const jobOf = (workflow: string, name: string): string =>
  jobsOf(workflow).find(([job]) => job === name)?.[1] ?? '';

/** The parts of a job: what comes before the steps, then each step. */
const partsOf = (job: string): string[] => job.split(/^(?= {6}- )/m);

const nameOf = (step: string): string =>
  /^ {6}- name: (.*)$/m.exec(step)?.[1] ?? '';

/** A job without the blank lines and comments after its last step. */
const tidy = (job: string): string =>
  job.replace(/\n(?: *\n| {2}#.*\n)*$/, '\n');

/**
 * An image job of release.yml as its twin in ci.yml reads: without the step
 * of the checksums and the outputs, named like the twin.
 */
const asTwin = (job: string, architecture: string): string =>
  tidy(
    partsOf(job)
      .filter((part) => nameOf(part) !== sumsStep)
      .join('')
      .replace(/^ {4}outputs:\n(?: {6}.*\n)*/m, ''),
  ).replaceAll(`images-${architecture}`, `image-smoke-${architecture}`);

/** A step of attest that signs, exactly so. */
const attestAction = (
  what: string,
  inputs: readonly string[],
  id?: string,
): string =>
  [
    `      - name: Attest ${what}`,
    ...(id === undefined ? [] : [`        id: ${id}`]),
    '        uses: actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6 # v4.2.2',
    '        with:',
    ...inputs.map(
      (input) => `          ${input.replace(': ', ': ${{ runner.temp }}/')}`,
    ),
    '',
  ].join('\n');

/** All that attest does after its check. */
const attestActions = [
  attestAction(
    'the tarballs and the bundle',
    ['subject-checksums: tarballs.sha256'],
    'attest',
  ),
  attestAction('the SBOM of the product', [
    'subject-checksums: mcp-churchtools.sha256',
    'sbom-path: mcp-churchtools.cdx.json',
  ]),
  attestAction('the SBOM of the plugin API', [
    'subject-checksums: mcp-churchtools-plugin-api.sha256',
    'sbom-path: mcp-churchtools-plugin-api.cdx.json',
  ]),
].join('');

/**
 * The verification at the end, with the attestation as a file. It has no
 * token, because an installation has none.
 */
const verifyStep = `      - name: Verify the bundle as an installation does
        # With the attestation as a file and without a token: update.sh must
        # not need an account at GitHub (ADR 0082).
        env:
          ATTESTATION: \${{ steps.attest.outputs.bundle-path }}
        run: |
          gh attestation verify "$RUNNER_TEMP"/ecclium-selfhost-*.tar.gz \\
            --bundle "$ATTESTATION" \\
            --repo Ecclium/mcp-churchtools \\
            --signer-workflow Ecclium/mcp-churchtools/.github/workflows/release.yml \\
            --source-ref refs/heads/main
`;

/**
 * Whatever would let the draft run on another trigger, sign without both
 * proofs, sign something else than the checksums of the tarballs, or
 * publish anything.
 */
export function releaseViolations(workflow: string, twin: string): string[] {
  const found: string[] = [];
  const [header = ''] = workflow.split(/^jobs:\n/m);
  if (/^on:\n((?: .*\n)*)/m.exec(header)?.[1] !== '  workflow_dispatch:\n') {
    found.push('The workflow starts on more than workflow_dispatch.');
  }
  const names = jobsOf(workflow).map(([job]) => job);
  if (names.join(' ') !== 'images-amd64 images-arm64 attest') {
    found.push(`The jobs are ${names.join(', ')}.`);
  }
  if (/^\s+(?:- )?if:/m.test(workflow)) {
    found.push('A job or a step has a condition.');
  }
  if (/continue-on-error/.test(workflow)) found.push('A failure is ignored.');
  const publish =
    /docker push|npm publish|pnpm publish|gh release|upload-artifact|push-to-registry|packages: write/;
  if (publish.test(workflow)) found.push('The workflow publishes something.');

  const sums: string[] = [];
  for (const architecture of architectures) {
    const name = `images-${architecture}`;
    const job = jobOf(workflow, name);
    const twinJob = jobOf(twin, `image-smoke-${architecture}`);
    if (twinJob === '' || asTwin(job, architecture) !== tidy(twinJob)) {
      found.push(`${name} does not run the steps of its twin in ci.yml.`);
    }
    const steps = partsOf(job).slice(1);
    const at = steps.findIndex((step) => nameOf(step) === sumsStep);
    if (
      steps.filter((step) => nameOf(step) === sumsStep).length !== 1 ||
      nameOf(steps[at - 1] ?? '') !== 'Pack the bundle for self-hosting' ||
      nameOf(steps[at - 2] ?? '') !== 'Pack the product'
    ) {
      found.push(`${name} records the checksums not right after packing.`);
    }
    sums.push(tidy(steps[at] ?? ''));
    const outputs = /^ {4}outputs:\n((?: {6}.*\n)*)/m.exec(job)?.[1];
    const expected =
      architecture === 'amd64'
        ? '      tarballs: ${{ steps.sums.outputs.tarballs }}\n      sboms: ${{ steps.sums.outputs.sboms }}\n      bundle: ${{ steps.sums.outputs.bundle }}\n'
        : undefined;
    if (outputs !== expected) found.push(`${name} has other outputs.`);
  }
  if (sums[0] !== sums[1]) {
    found.push('The jobs record the checksums in different ways.');
  }

  const attest = jobOf(workflow, 'attest');
  if (!/^ {4}needs: \[images-amd64, images-arm64\]$/m.test(attest)) {
    found.push('attest does not wait for both image jobs.');
  }
  const [, check = '', ...actions] = partsOf(attest);
  if (
    nameOf(check) !== checkStep ||
    /^ {8}uses:/m.test(check) ||
    tidy(actions.join('')) !== attestActions + verifyStep
  ) {
    found.push(
      'attest runs more or less than its check, the action and the verification.',
    );
  }
  if (runValues(check, 'attest').some((command) => command.includes('${{'))) {
    found.push('An expression is written into the script of attest.');
  }
  return found;
}

describe('the draft of the release', () => {
  it('starts by hand only, proves the images as ci.yml does, then signs the checksums and SBOMs and publishes nothing', () => {
    expect(releaseViolations(release, ci)).toEqual([]);
  });

  const amd64 = jobOf(release, 'images-amd64');
  const attest = jobOf(release, 'attest');
  const check = partsOf(attest)[1] ?? '';
  it.each([
    ['a push', release.replace(/^on:\n/m, 'on:\n  push:\n')],
    [
      'an input',
      release.replace(
        /^ {2}workflow_dispatch:\n/m,
        '  workflow_dispatch:\n    inputs:\n      ref:\n        type: string\n',
      ),
    ],
    [
      'another job',
      release.replace(
        /^jobs:\n/m,
        'jobs:\n  extra:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: true\n',
      ),
    ],
    [
      'a condition',
      release.replace(
        '      - name: Attest the tarballs and the bundle',
        "      - name: Attest the tarballs and the bundle\n        if: github.ref == 'refs/heads/main'",
      ),
    ],
    [
      'an ignored failure',
      release.replace(
        'run: pnpm run image:scan',
        'run: pnpm run image:scan\n        continue-on-error: true',
      ),
    ],
    [
      'a push of an image',
      release.replace(
        'subject-checksums: ${{ runner.temp }}/tarballs',
        'push-to-registry: true\n          subject-checksums: ${{ runner.temp }}/tarballs',
      ),
    ],
    [
      'an upload',
      release.replace(
        'jobs:\n',
        'jobs:\n# uses: actions/upload-artifact before the jobs\n',
      ),
    ],
    [
      'a skipped scan',
      release.replace(
        amd64,
        amd64.replace(
          '      - name: Scan the images with Grype\n        run: pnpm run image:scan\n',
          '',
        ),
      ),
    ],
    [
      'the checksums before packing',
      release.replace(
        amd64,
        amd64
          .replace(
            '      - name: Pack the product\n        run: pnpm run product:pack\n',
            '',
          )
          .replace(
            '      - name: Build the images\n',
            '      - name: Pack the product\n        run: pnpm run product:pack\n      - name: Build the images\n',
          ),
      ),
    ],
    [
      'other checksums on amd64',
      release.replace(amd64, amd64.replace('sha256sum --', 'sha1sum --')),
    ],
    [
      'an output on arm64',
      release.replace(
        '    runs-on: ubuntu-24.04-arm\n',
        '    runs-on: ubuntu-24.04-arm\n    outputs:\n      tarballs: ${{ steps.sums.outputs.tarballs }}\n',
      ),
    ],
    [
      'attest without arm64',
      release.replace(
        'needs: [images-amd64, images-arm64]',
        'needs: [images-amd64]',
      ),
    ],
    [
      'a checkout in attest',
      release.replace(
        attest,
        attest.replace(
          '    steps:\n',
          '    steps:\n      - name: Check out\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n',
        ),
      ),
    ],
    [
      'another file signed',
      release.replace(
        '/tarballs.sha256\n',
        '/tarballs.sha256\n          subject-path: dist/**\n',
      ),
    ],
    [
      'a missing SBOM',
      release.replace(
        / {6}- name: Attest the SBOM of the plugin API\n[^]*?(?= {6}- name: Verify)/,
        '',
      ),
    ],
    [
      'a missing verification',
      release.replace(/ {6}- name: Verify the bundle[^]*$/, ''),
    ],
    [
      'a verification with a token',
      release.replace(
        '          ATTESTATION: ',
        '          GH_TOKEN: ${{ github.token }}\n          ATTESTATION: ',
      ),
    ],
    [
      'the SBOM of the other tarball',
      release.replace(
        'sbom-path: ${{ runner.temp }}/mcp-churchtools-plugin-api.',
        'sbom-path: ${{ runner.temp }}/mcp-churchtools.',
      ),
    ],
    [
      'the checksums written into the script',
      release.replace(
        check,
        check.replace(
          'printf \'%s\\n\' "$TARBALLS"',
          "printf '%s\\n' '${{ needs.images-amd64.outputs.tarballs }}'",
        ),
      ),
    ],
  ])('reports %s', (_, mutated) => {
    expect(mutated).not.toBe(release);
    expect(releaseViolations(mutated, ci)).not.toEqual([]);
  });

  it('reports a step that ci.yml adds to its twin', () => {
    const twin = ci.replace(
      '        run: pnpm run selfhost:check\n',
      '        run: pnpm run selfhost:check\n      - name: More\n        run: true\n',
    );
    expect(twin).not.toBe(ci);
    expect(releaseViolations(release, twin)).not.toEqual([]);
  });
});

describe('the checksums from images-amd64 to attest', () => {
  const base = mkdtempSync(join(os.tmpdir(), 'release-test-'));
  afterAll(() => {
    rmSync(base, { recursive: true, force: true });
  });
  let count = 0;
  const freshDirectory = (): string => {
    count += 1;
    const directory = join(base, String(count));
    mkdirSync(directory);
    return directory;
  };

  const record = join(base, 'record.sh');
  const [recordScript] = runValues(
    jobOf(release, 'images-amd64'),
    'release.yml',
  ).filter((command) => command.includes('sha256sum'));
  writeFileSync(record, recordScript ?? 'exit 99\n');
  const check = join(base, 'check.sh');
  writeFileSync(check, runCommand('release.yml', checkStep));

  /** Runs a script as the runner does, with bash -eo pipefail. */
  const run = (
    script: string,
    cwd: string,
    env: Record<string, string>,
  ): { status: number | null; stderr: string } => {
    const done = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', script],
      {
        cwd,
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', ...env },
      },
    );
    return { status: done.status, stderr: done.stderr };
  };

  const sha256 = (text: string): string =>
    createHash('sha256').update(text).digest('hex');
  const product = 'ecclium-mcp-churchtools-0.0.0.tgz';
  const pluginApi = 'ecclium-mcp-churchtools-plugin-api-0.0.0.tgz';
  const bundle = 'ecclium-selfhost-0.0.0.tar.gz';
  const bundleText = 'the bundle\n'.repeat(20);
  const bundleBase64 = Buffer.from(bundleText).toString('base64');

  const sbomOf = (sum: string, bomFormat = 'CycloneDX'): string =>
    JSON.stringify({
      bomFormat,
      metadata: { component: { hashes: [{ alg: 'SHA-256', content: sum }] } },
    });
  const sboms = [sbomOf(sha256('product')), sbomOf(sha256('plugin api'))];
  // The glob of the shell sorts the plugin API after the product or before
  // it, depending on the locale of the runner.
  const eitherOrder = [sboms.join('\n'), [...sboms].reverse().join('\n')];

  /** Packs the files as product:pack and selfhost:pack name them and records them. */
  const recorded = (): { output: string; summary: string } => {
    const workspace = freshDirectory();
    mkdirSync(join(workspace, 'dist/pack/stage'), { recursive: true });
    writeFileSync(join(workspace, 'dist/pack', product), 'product');
    writeFileSync(join(workspace, 'dist/pack', pluginApi), 'plugin api');
    writeFileSync(join(workspace, 'dist/pack', bundle), bundleText);
    for (const [index, name] of [product, pluginApi].entries()) {
      writeFileSync(
        join(workspace, 'dist/pack', name.replace(/tgz$/, 'cdx.json')),
        JSON.stringify(JSON.parse(sboms[index] ?? ''), null, 2),
      );
    }
    writeFileSync(join(workspace, 'dist/pack/bundle.json'), '{}');
    const output = join(workspace, 'output');
    const summary = join(workspace, 'summary');
    const done = run(record, workspace, {
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(done).toEqual({ status: 0, stderr: '' });
    return {
      output: readFileSync(output, 'utf8'),
      summary: readFileSync(summary, 'utf8'),
    };
  };
  const lines = [
    `${sha256('product')}  ${product}`,
    `${sha256('plugin api')}  ${pluginApi}`,
    `${sha256(bundleText)}  ${bundle}`,
  ];
  const good = lines.join('\n');

  it('records the SHA-256 of exactly the two tarballs and the bundle as output and in the summary, and the SBOMs and the bundle as output', () => {
    const { output, summary } = recorded();
    expect(
      eitherOrder.map(
        (both) =>
          `tarballs<<END_OF_TARBALLS\n${good}\nEND_OF_TARBALLS\nsboms<<END_OF_SBOMS\n${both}\nEND_OF_SBOMS\nbundle=${bundleBase64}\n`,
      ),
    ).toContain(output);
    for (const line of lines) expect(summary).toContain(`\n    ${line}\n`);
  });

  /** Runs the check of attest and returns its status and the files. */
  const checked = (
    tarballs: string,
    ref = 'refs/heads/main',
    given = sboms.join('\n'),
    file = bundleBase64,
  ): { status: number | null; files: Record<string, string> } => {
    const temp = freshDirectory();
    const done = run(check, temp, {
      REF: ref,
      TARBALLS: tarballs,
      SBOMS: given,
      BUNDLE: file,
      RUNNER_TEMP: temp,
    });
    const files = Object.fromEntries(
      readdirSync(temp).map((name) => [
        name,
        readFileSync(join(temp, name), 'utf8'),
      ]),
    );
    return { status: done.status, files };
  };

  it('passes the recorded checksums from main to the action as they are', () => {
    const value =
      /^tarballs<<END_OF_TARBALLS\n([\s\S]*)\nEND_OF_TARBALLS\n/.exec(
        recorded().output,
      )?.[1];
    expect(value).toBe(good);
    const files = {
      'tarballs.sha256': `${good}\n`,
      'mcp-churchtools.sha256': `${lines[0] ?? ''}\n`,
      'mcp-churchtools.cdx.json': `${sboms[0] ?? ''}\n`,
      'mcp-churchtools-plugin-api.sha256': `${lines[1] ?? ''}\n`,
      'mcp-churchtools-plugin-api.cdx.json': `${sboms[1] ?? ''}\n`,
      [bundle]: bundleText,
    };
    for (const both of eitherOrder) {
      expect(checked(value ?? '', undefined, both)).toEqual({
        status: 0,
        files,
      });
    }
    expect(checked([...lines].reverse().join('\n')).status).toBe(0);
  });

  const other = sha256('other');
  it.each([
    ['another branch', good, 'refs/heads/feature'],
    ['a tag', good, 'refs/tags/v0.0.0'],
    ['nothing', '', undefined],
    ['one tarball', lines[0] ?? '', undefined],
    ['no bundle', lines.slice(0, 2).join('\n'), undefined],
    [
      'a bundle of another version',
      good.replace(bundle, 'ecclium-selfhost-0.0.1.tar.gz'),
      undefined,
    ],
    ['a further line', `${good}\n${other}  ${product}`, undefined],
    ['a further file', `${good}\n${other}  other.tgz`, undefined],
    ['an empty line', `${good}\n`, undefined],
    ['a foreign name', good.replace(pluginApi, 'other-0.0.0.tgz'), undefined],
    [
      'two versions',
      good.replace(pluginApi, 'ecclium-mcp-churchtools-plugin-api-0.0.1.tgz'),
      undefined,
    ],
    [
      'two versions of the product',
      `${good}\n${other}  ecclium-mcp-churchtools-0.0.1.tgz`,
      undefined,
    ],
    [
      'a path',
      good.replace(`  ${product}`, `  dist/pack/${product}`),
      undefined,
    ],
    ['a short checksum', good.replace(/^[0-9a-f]{64}/, 'abc'), undefined],
    [
      'a checksum in capitals',
      good.replace(/^[0-9a-f]{64}/, (sum) => sum.toUpperCase()),
      undefined,
    ],
    ['one space', good.replace('  ', ' '), undefined],
    ['the binary mode of sha256sum', good.replace('  ', ' *'), undefined],
  ])('stops for %s', (_, tarballs, ref) => {
    expect(checked(tarballs, ref).status).toBe(1);
  });

  it.each([
    ['no SBOM', ''],
    ['one SBOM', sboms[0] ?? ''],
    ['the same SBOM twice', [...sboms, sboms[0]].join('\n')],
    ['the SBOM of another tarball', `${sboms[0] ?? ''}\n${sbomOf(other)}`],
    [
      'another format',
      `${sboms[0] ?? ''}\n${sbomOf(sha256('plugin api'), 'SPDX')}`,
    ],
    ['no JSON', `${sboms.join('\n')}\n{`],
  ])('stops for %s', (_, given) => {
    expect(checked(good, undefined, given).status).not.toBe(0);
  });

  it.each([
    ['no bundle', ''],
    ['another bundle', Buffer.from('other').toString('base64')],
    ['no Base64', '***'],
  ])('stops for %s in the output', (_, file) => {
    expect(checked(good, undefined, undefined, file).status).not.toBe(0);
  });
});
