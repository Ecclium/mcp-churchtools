// Builds the two tarballs of Ecclium and checks them (ADR 0075):
//
//   pnpm run product:pack        (after pnpm run build)
//
// 1. Bundles the built command line with rolldown into a staged product
//    package with the docs index, the licences and a generated manifest.
// 2. Stages the plugin API with its built modules and declarations.
// 3. Packs both with pnpm into dist/pack/, the product as
//    ecclium-mcp-churchtools-<version>.tgz, the plugin API as
//    ecclium-mcp-churchtools-plugin-api-<version>.tgz. They are always
//    installed together: the bundle leaves the plugin API outside.
// 4. Unpacks both and checks them: the files, the manifests, every import
//    of the bundle, the first stage of the start over stdio, no path of
//    this machine, no raw source of the docs index, gitleaks.
// 5. Writes an SBOM in CycloneDX beside each tarball, as <tarball without
//    .tgz>.cdx.json, with the SHA-256 of the tarball and the code that
//    dependencies bundle (scripts/pack/sbom.mts, ADR 0040).
// 6. Installs both into a folder of their own with zod from the workspace
//    and starts the bundle (scripts/pack/smoke.mts).
//
// Nothing is published. dist/pack/bundle.json lists the chunks with the
// module each stands for; it stays outside the packages. The script prints
// lines in German and ends with 1 on any problem.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runPnpm } from '../lib/pnpm.mts';
import { bundleCommandLine, pluginApiName } from './bundle.mts';
import {
  fileProblems,
  importProblems,
  listFiles,
  localPathProblems,
  manifestProblems,
  type PackageKind,
  rawSourceProblems,
  stdioProblems,
} from './check.mts';
import {
  type Manifest,
  pluginApiManifest,
  productManifest,
  type Sources,
} from './manifest.mts';
import {
  bundledInSdk,
  bundledInUndici,
  type Sbom,
  tarballSbom,
} from './sbom.mts';
import { smokeProblems } from './smoke.mts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'dist', 'pack');

const readJson = (path: string): Manifest =>
  JSON.parse(readFileSync(path, 'utf8')) as Manifest;

const sources: Sources = {
  root: readJson(join(root, 'package.json')),
  cli: readJson(join(root, 'packages', 'cli', 'package.json')),
  core: readJson(join(root, 'packages', 'core', 'package.json')),
  pluginApi: readJson(join(root, 'packages', 'plugin-api', 'package.json')),
};

/** The version of Ecclium as the code reports it. */
const version = ((): string => {
  const text = readFileSync(
    join(root, 'packages', 'cli', 'src', 'version.ts'),
    'utf8',
  );
  const found = /^export const version = '([^']+)';$/m.exec(text)?.[1];
  if (found === undefined) throw new Error('version.ts nennt keine Version.');
  return found;
})();

const licences = readdirSync(join(root, 'LICENSES')).sort();

/**
 * Copies the licence files of the workspace into a staged package.
 *
 * @param dir - The folder of the staged package.
 */
const copyLicences = (dir: string): void => {
  copyFileSync(join(root, 'LICENSE'), join(dir, 'LICENSE'));
  copyFileSync(join(root, 'NOTICE'), join(dir, 'NOTICE'));
  cpSync(join(root, 'LICENSES'), join(dir, 'LICENSES'), { recursive: true });
};

// A line such as `//# sourceMappingURL=index.js.map` would point to a map
// the package does not carry.
const withoutMapLine = (text: string): string =>
  text.replace(/\n\/\/# sourceMappingURL=[^\n]*\n?$/, '\n');

rmSync(out, { recursive: true, force: true });
const stage = join(out, 'stage');
const productStage = join(stage, 'product');
const pluginStage = join(stage, 'plugin-api');
mkdirSync(join(productStage, 'dist'), { recursive: true });
mkdirSync(join(pluginStage, 'dist'), { recursive: true });

// 1. The product.
const { chunks, packages, warnings } = await bundleCommandLine(
  root,
  join(productStage, 'dist'),
);
const problems: string[] = warnings.map((line) => `rolldown: ${line}`);
copyFileSync(
  join(root, 'packages', 'docs-index', 'dist', 'docs-index.json'),
  join(productStage, 'dist', 'docs-index.json'),
);
copyLicences(productStage);
copyFileSync(join(root, 'README.md'), join(productStage, 'README.md'));
writeFileSync(
  join(productStage, 'package.json'),
  `${JSON.stringify(productManifest(sources), null, 2)}\n`,
);
writeFileSync(
  join(out, 'bundle.json'),
  `${JSON.stringify({ chunks }, null, 2)}\n`,
);

// 2. The plugin API: built modules and declarations, nothing else.
const pluginDist = join(root, 'packages', 'plugin-api', 'dist');
for (const name of readdirSync(pluginDist)) {
  if (!/\.(js|d\.ts)$/.test(name)) continue;
  writeFileSync(
    join(pluginStage, 'dist', name),
    withoutMapLine(readFileSync(join(pluginDist, name), 'utf8')),
  );
}
copyLicences(pluginStage);
writeFileSync(
  join(pluginStage, 'package.json'),
  `${JSON.stringify(pluginApiManifest(sources), null, 2)}\n`,
);

// 3. Pack.
const tarballs: Readonly<Record<PackageKind, string>> = {
  product: join(out, `ecclium-mcp-churchtools-${version}.tgz`),
  'plugin-api': join(out, `ecclium-mcp-churchtools-plugin-api-${version}.tgz`),
};
for (const dir of [productStage, pluginStage]) {
  runPnpm(['pack', '--dir', dir, '--pack-destination', out]);
}

// 4. Unpack and check.
const unpacked: Readonly<Record<PackageKind, string>> = {
  product: join(out, 'unpacked', 'product'),
  'plugin-api': join(out, 'unpacked', 'plugin-api'),
};
// Both as given and resolved, since the bundler writes resolved paths. A
// home folder of one segment, such as /root, would match too much.
const forbidden = [
  ...new Set([root.replace(/\/$/, ''), realpathSync(root)]),
  ...[homedir()].filter((home) => home.split('/').filter(Boolean).length > 1),
];
const expected = { version, zod: sources.core.dependencies?.['zod'] ?? '' };
for (const kind of ['product', 'plugin-api'] as const) {
  mkdirSync(unpacked[kind], { recursive: true });
  execFileSync('tar', ['-xzf', tarballs[kind], '-C', unpacked[kind]]);
  // npm installs only what lies under package/; anything beside it would
  // escape every check below.
  const top = readdirSync(unpacked[kind]);
  if (top.length !== 1 || top[0] !== 'package') {
    problems.push(`${kind}: Das Tarball enthält mehr als package/.`);
  }
  const dir = join(unpacked[kind], 'package');
  const paths = listFiles(dir);
  problems.push(...fileProblems(kind, paths, licences));
  problems.push(
    ...manifestProblems(kind, readJson(join(dir, 'package.json')), expected),
  );
  const texts = new Map(
    paths.map((path) => [path, readFileSync(join(dir, path), 'utf8')]),
  );
  problems.push(...localPathProblems(kind, texts, forbidden));
  problems.push(...rawSourceProblems(kind, texts));
  const report = join(out, `gitleaks-${kind}.json`);
  const scan = spawnSync(
    'gitleaks',
    [
      'dir',
      '--redact',
      '--no-banner',
      '--log-level',
      'error',
      '--report-format',
      'json',
      '--report-path',
      report,
      '-c',
      join(root, 'scripts', 'pack', 'gitleaks.toml'),
      dir,
    ],
    { cwd: root, stdio: 'ignore' },
  );
  if (scan.error !== undefined) {
    problems.push(`${kind}: gitleaks liess sich nicht starten.`);
  } else if (scan.status !== 0 && !existsSync(report)) {
    problems.push(
      `${kind}: gitleaks endet mit ${String(scan.status)} ohne Bericht.`,
    );
  } else if (scan.status !== 0) {
    // Rule, file and line, never the match.
    const findings = JSON.parse(readFileSync(report, 'utf8')) as readonly {
      readonly RuleID: string;
      readonly File: string;
      readonly StartLine: number;
    }[];
    problems.push(
      ...(findings.length === 0
        ? [`${kind}: gitleaks endet mit ${String(scan.status)}.`]
        : findings.map(
            (finding) =>
              `${kind}: gitleaks meldet ${finding.RuleID} in ${finding.File.slice(dir.length + 1)}, Zeile ${String(finding.StartLine)}.`,
          )),
    );
  }
}

const productDir = join(unpacked.product, 'package');
const modules = new Map(
  readdirSync(join(productDir, 'dist'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => [
      name,
      readFileSync(join(productDir, 'dist', name), 'utf8'),
    ]),
);
problems.push(...importProblems(modules));
const chunkOf = (facade: string): string | undefined =>
  chunks.find((chunk) => chunk.facade === facade)?.fileName;
const stdioChunk = chunkOf('packages/cli/dist/stdio/index.js');
const mainChunk = chunkOf('packages/cli/dist/main.js');
if (stdioChunk === undefined || mainChunk === undefined) {
  problems.push('Das Bündel hat keinen eigenen Chunk für stdio oder main.');
} else {
  // `ecclium stdio` loads bin.js and its static imports first, then the
  // chunk of the first stage.
  problems.push(
    ...new Set([
      ...stdioProblems('bin.js', modules),
      ...stdioProblems(stdioChunk, modules),
    ]),
  );
}
// A missing docs index is already a problem of the files.
const bundledIndexPath = join(productDir, 'dist', 'docs-index.json');
if (
  existsSync(bundledIndexPath) &&
  !readFileSync(bundledIndexPath).equals(
    readFileSync(
      join(root, 'packages', 'docs-index', 'dist', 'docs-index.json'),
    ),
  )
) {
  problems.push('product: dist/docs-index.json gleicht nicht dem Bau.');
}

// 5. The SBOMs.
const adr = (name: string): string =>
  readFileSync(join(root, 'docs', 'adr', name), 'utf8');
const bundled = new Map([
  [
    '@modelcontextprotocol/server',
    bundledInSdk(adr('0053-mcp-sdk-und-instanzmodell.md')),
  ],
  ['undici', bundledInUndici(adr('0056-ausgehender-weg.md'))],
]);
const sbomOf: Readonly<
  Record<PackageKind, { name: string; packages: readonly string[] }>
> = {
  product: { name: sources.cli.name ?? '', packages },
  'plugin-api': { name: pluginApiName, packages: [] },
};
for (const kind of ['product', 'plugin-api'] as const) {
  const output = runPnpm([
    'sbom',
    '--sbom-format',
    'cyclonedx',
    '--sbom-spec-version',
    '1.6',
    '--prod',
    '--filter',
    sbomOf[kind].name,
  ]);
  const path = tarballs[kind].replace(/\.tgz$/, '.cdx.json');
  try {
    const sbom = tarballSbom(JSON.parse(output) as Sbom, {
      version,
      sha256: createHash('sha256')
        .update(readFileSync(tarballs[kind]))
        .digest('hex'),
      bundled,
      packages: sbomOf[kind].packages,
    });
    const text = `${JSON.stringify(sbom, null, 2)}\n`;
    problems.push(
      ...localPathProblems(kind, new Map([['die SBOM', text]]), forbidden),
    );
    writeFileSync(path, text);
  } catch (error) {
    problems.push(
      `${kind}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// 6. Install and start, only when the package itself is sound.
if (
  problems.length === 0 &&
  stdioChunk !== undefined &&
  mainChunk !== undefined
) {
  const zod = dirname(
    realpathSync(
      createRequire(
        join(root, 'packages', 'plugin-api', 'package.json'),
      ).resolve('zod/package.json'),
    ),
  );
  problems.push(
    ...(await smokeProblems({
      root,
      // Outside the workspace, so that Node.js cannot find a package in
      // its node_modules that the bundle should hold.
      installDir: mkdtempSync(join(tmpdir(), 'ecclium-pack-')),
      product: productDir,
      pluginApi: join(unpacked['plugin-api'], 'package'),
      zod,
      version,
      stdioChunk,
      mainChunk,
    })),
  );
}

if (problems.length > 0) {
  for (const line of problems) process.stderr.write(`${line}\n`);
  process.stderr.write(
    `Die Pakete von Ecclium ${version} haben ${String(problems.length)} Problem(e).\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Die Pakete von Ecclium ${version} sind gepackt und geprüft: ${String(modules.size)} Module im Bündel, ${pluginApiName} daneben, je eine SBOM, in dist/pack/.\n`,
  );
}
