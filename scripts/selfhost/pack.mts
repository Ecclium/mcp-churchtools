// Packs the bundle for self-hosting as one file (ADR 0082):
//
//   pnpm run selfhost:pack      (after pnpm run product:pack, which empties
//                               dist/pack/)
//
// It writes dist/pack/ecclium-selfhost-<version>.tar.gz with the files of
// deploy/selfhost/ under the names an installation uses, the licence, and
// images.env with the version and the digests of both images. Those digests
// let one attestation of this file cover the images too. The draft of the
// release has no published images, so its digests stay empty, and such a
// bundle must never update an installation.
//
// The same commit gives the same bytes: the list, its order, the time and
// the rights are fixed. Therefore the script writes the tar itself; the
// options of tar for this differ between GNU and BSD.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { versionOf } from '../image/context.mts';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** The files of the bundle by name, each with its source in the repository. */
export const bundleSources: Readonly<Record<string, string>> = {
  '.env.example': 'deploy/selfhost/.env.example',
  Caddyfile: 'deploy/selfhost/Caddyfile.example',
  LICENSE: 'LICENSE',
  'LICENSES/Apache-2.0.txt': 'LICENSES/Apache-2.0.txt',
  NOTICE: 'NOTICE',
  'docker-compose.yml': 'deploy/selfhost/docker-compose.example.yml',
  'egress/squid.conf': 'deploy/selfhost/egress/squid.conf',
  'fix-perms.mjs': 'deploy/selfhost/fix-perms.mjs',
  'policy.example.yaml': 'deploy/selfhost/policy.example.yaml',
  'runner.env.example': 'deploy/selfhost/runner.env.example',
  'server.env.example': 'deploy/selfhost/server.env.example',
  'update.sh': 'deploy/selfhost/update.sh',
};

/** The version of a bundle and the digests of its images, empty in a draft. */
export interface BundleImages {
  readonly version: string;
  readonly serverDigest: string;
  readonly runnerDigest: string;
}

// The time npm and pnpm give every file of a package: GNU tar warns of 1970.
const time = Date.UTC(1985, 9, 26, 8, 15) / 1000;

// One file as tar in the format ustar: a header, then full blocks.
const tarEntry = (name: string, content: Buffer, mode: number): Buffer => {
  const header = Buffer.alloc(512);
  const octal = (value: number, at: number, length: number): void => {
    header.write(value.toString(8).padStart(length - 1, '0'), at);
  };
  header.write(name, 0);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(content.length, 124, 12);
  octal(time, 136, 12);
  // The checksum counts its own field as spaces.
  header.write('        ', 148);
  header.write('0', 156);
  header.write('ustar\u000000', 257);
  octal(
    header.reduce((sum, byte) => sum + byte, 0),
    148,
    7,
  );
  const padding = Buffer.alloc((512 - (content.length % 512)) % 512);
  return Buffer.concat([header, content, padding]);
};

/**
 * The bundle as a tar.gz.
 *
 * @param images - The version and the digests for `images.env`.
 * @returns The bytes of the file.
 */
export function packBundle(images: BundleImages): Buffer {
  const imagesEnv = `# Fassung dieses Bundles und die Images dazu. update.sh liest diese Datei.
VERSION=${images.version}
SERVER_DIGEST=${images.serverDigest}
RUNNER_DIGEST=${images.runnerDigest}
`;
  const entries = Object.entries(bundleSources).map(([name, source]) =>
    tarEntry(
      name,
      readFileSync(join(root, source)),
      name === 'update.sh' ? 0o755 : 0o644,
    ),
  );
  return gzipSync(
    Buffer.concat([
      ...entries,
      tarEntry('images.env', Buffer.from(imagesEnv), 0o644),
      Buffer.alloc(1024),
    ]),
    { level: 9 },
  );
}

if (import.meta.main) {
  const version = versionOf(
    readFileSync(join(root, 'packages/cli/src/version.ts'), 'utf8'),
  );
  const out = join(root, 'dist', 'pack');
  const file = `ecclium-selfhost-${version}.tar.gz`;
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, file),
    packBundle({ version, serverDigest: '', runnerDigest: '' }),
  );
  process.stdout.write(
    `Das Bundle für das Self-Hosting liegt in dist/pack/${file}, ohne Digests der Images.\n`,
  );
}
