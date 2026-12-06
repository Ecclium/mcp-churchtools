// Builds the two images of Ecclium locally from the packed tarballs
// (ADR 0004, ADR 0038):
//
//   pnpm run image:build                    (after pnpm run product:pack)
//   pnpm run image:build -- --context-only  (only dist/image/, no Docker)
//
// 1. Prepares the context in dist/image/: both tarballs of dist/pack/, a
//    package.json and a package-lock.json (scripts/image/context.mts), a
//    copy of deploy/images/Dockerfile, the file ecclium-image-date with
//    the UTC day of the context, from which ecclium doctor tells the age
//    of the image (ADR 0080), and SHA256SUMS over these files. The
//    bundle for self-hosting builds its images from a copy of this folder
//    (ADR 0078); the checksum of SHA256SUMS, printed with the context,
//    lets the operator compare the copy with what was built here.
// 2. Builds the targets server and runner of the Dockerfile in the context
//    and tags them ecclium-mcp-churchtools-server:dev and
//    ecclium-mcp-churchtools-runner:dev.
//
// Nothing is pushed. The script prints lines in German and ends with 1 on
// any problem.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  contextProblems,
  type ImageContext,
  imageLockfile,
  imageManifest,
  imageNames,
  integrityOf,
  type PackedManifest,
  type PackedTarball,
  versionOf,
  zodOfLockfile,
} from './context.mts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const packed = join(root, 'dist', 'pack');
const out = join(root, 'dist', 'image');
const dockerfile = join(root, 'deploy', 'images', 'Dockerfile');

const fail = (line: string): never => {
  process.stderr.write(`${line}\n`);
  process.exit(1);
};

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--context-only')) {
  fail('Aufruf: node scripts/image/build.mts [--context-only]');
}
const contextOnly = args.includes('--context-only');

const version = versionOf(
  readFileSync(join(root, 'packages', 'cli', 'src', 'version.ts'), 'utf8'),
);

// The manifest inside the tarball itself, not the unpacked copy beside it,
// which an earlier run may have left.
const tarballOf = (file: string): PackedTarball => {
  const path = join(packed, file);
  if (!existsSync(path)) {
    fail(`${file} fehlt in dist/pack/. Zuerst pnpm run product:pack.`);
  }
  const manifest = JSON.parse(
    execFileSync('tar', ['-xzOf', path, 'package/package.json'], {
      encoding: 'utf8',
    }),
  ) as PackedManifest;
  return { file, integrity: integrityOf(readFileSync(path)), manifest };
};

const coreManifest = JSON.parse(
  readFileSync(join(root, 'packages', 'core', 'package.json'), 'utf8'),
) as PackedManifest;
const context: ImageContext = {
  version,
  product: tarballOf(`ecclium-mcp-churchtools-${version}.tgz`),
  pluginApi: tarballOf(`ecclium-mcp-churchtools-plugin-api-${version}.tgz`),
  zod: zodOfLockfile(
    readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'),
    coreManifest.dependencies?.['zod'] ?? '',
  ),
};
const problems = contextProblems(context);
if (problems.length > 0) {
  fail(problems.join('\n'));
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const tarball of [context.product, context.pluginApi]) {
  copyFileSync(join(packed, tarball.file), join(out, tarball.file));
}
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(imageManifest(context), null, 2)}\n`,
);
writeFileSync(
  join(out, 'package-lock.json'),
  `${JSON.stringify(imageLockfile(context), null, 2)}\n`,
);
copyFileSync(dockerfile, join(out, 'Dockerfile'));
// The day of the context, not of a later build from a copy: the base images
// are pinned by digest, so such a build makes nothing in the image younger.
writeFileSync(
  join(out, 'ecclium-image-date'),
  `${new Date().toISOString().slice(0, 10)}\n`,
);
// The format of sha256sum, so that sha256sum -c checks a copy.
const sums = [
  'Dockerfile',
  context.product.file,
  context.pluginApi.file,
  'ecclium-image-date',
  'package-lock.json',
  'package.json',
]
  .map(
    (file) =>
      `${createHash('sha256')
        .update(readFileSync(join(out, file)))
        .digest('hex')}  ${file}\n`,
  )
  .join('');
writeFileSync(join(out, 'SHA256SUMS'), sums);
const sumsDigest = createHash('sha256').update(sums).digest('hex');
process.stdout.write(
  `Der Kontext der Images von Ecclium ${version} liegt in dist/image/, mit zod ${context.zod.version}.\n`,
);
process.stdout.write(`Prüfsumme von dist/image/SHA256SUMS: ${sumsDigest}\n`);
if (contextOnly) process.exit(0);

for (const target of ['server', 'runner'] as const) {
  const build = spawnSync(
    'docker',
    [
      'build',
      '--target',
      target,
      '--tag',
      imageNames[target],
      '--label',
      `org.opencontainers.image.version=${version}`,
      '--file',
      join(out, 'Dockerfile'),
      out,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (build.error !== undefined || build.status !== 0) {
    fail(`Das Image ${imageNames[target]} liess sich nicht bauen.`);
  }
}
process.stdout.write(
  `Die Images ${imageNames.server} und ${imageNames.runner} sind gebaut, nur lokal.\n`,
);
