import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bundleSources, packBundle } from '../../scripts/selfhost/pack.mts';

// The bundle for self-hosting as one file (ADR 0082), unpacked with the tar
// of the system, as an operator does.

const root = fileURLToPath(new URL('../../', import.meta.url));
const images = {
  version: '0.1.0',
  serverDigest: `sha256:${'a'.repeat(64)}`,
  runnerDigest: `sha256:${'b'.repeat(64)}`,
};

/** The files below a folder, by their path in it. */
const filesOf = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort();

describe('the bundle for self-hosting as one file', () => {
  const work = mkdtempSync(join(tmpdir(), 'ecclium-bundle-'));
  const unpacked = join(work, 'unpacked');
  beforeAll(() => {
    mkdirSync(unpacked);
    writeFileSync(join(work, 'bundle.tar.gz'), packBundle(images));
    execFileSync('tar', ['-xzf', join(work, 'bundle.tar.gz'), '-C', unpacked]);
  });
  afterAll(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('holds every file byte for byte, and images.env', () => {
    expect(filesOf(unpacked)).toEqual(
      [...Object.keys(bundleSources), 'images.env'].sort(),
    );
    for (const [name, source] of Object.entries(bundleSources)) {
      expect(
        readFileSync(join(unpacked, name)).equals(
          readFileSync(join(root, source)),
        ),
        name,
      ).toBe(true);
    }
  });

  it('leaves no file of deploy/selfhost/ out', () => {
    expect(
      Object.values(bundleSources)
        .filter((source) => source.startsWith('deploy/selfhost/'))
        .map((source) => source.slice('deploy/selfhost/'.length))
        .sort(),
    ).toEqual(filesOf(join(root, 'deploy/selfhost')));
  });

  it('names the version and the digest of each image', () => {
    const lines = readFileSync(join(unpacked, 'images.env'), 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('#'));
    expect(lines).toEqual([
      `VERSION=${images.version}`,
      `SERVER_DIGEST=${images.serverDigest}`,
      `RUNNER_DIGEST=${images.runnerDigest}`,
      '',
    ]);
  });

  it('lets only update.sh run', () => {
    expect(
      filesOf(unpacked).filter(
        (name) => (statSync(join(unpacked, name)).mode & 0o111) !== 0,
      ),
    ).toEqual(['update.sh']);
  });

  it('gives the same bytes again', () => {
    expect(packBundle(images).equals(packBundle(images))).toBe(true);
  });
});
