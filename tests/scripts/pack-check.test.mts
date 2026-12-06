import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  fileProblems,
  importProblems,
  listFiles,
  importSpecifiers,
  localPathProblems,
  manifestProblems,
  rawSourceProblems,
  stdioProblems,
} from '../../scripts/pack/check.mts';
import {
  type Manifest,
  pluginApiManifest,
  productManifest,
  type Sources,
} from '../../scripts/pack/manifest.mts';

// The checks of the packed tarballs (ADR 0075). scripts/pack/main.mts runs
// them on the real tarballs in ci:check; here each check meets a package
// that is broken in one way, so that a check that stopped looking would
// turn this test red.

const json = (path: string): Manifest =>
  JSON.parse(
    readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'),
  ) as Manifest;

const sources: Sources = {
  root: json('package.json'),
  cli: json('packages/cli/package.json'),
  core: json('packages/core/package.json'),
  pluginApi: json('packages/plugin-api/package.json'),
};

const version = /^export const version = '([^']+)';$/m.exec(
  readFileSync(
    new URL('../../packages/cli/src/version.ts', import.meta.url),
    'utf8',
  ),
)?.[1];

const expected = {
  version: version ?? '',
  zod: sources.core.dependencies?.['zod'] ?? '',
};

const licences = ['Apache-2.0.txt', 'CC-BY-4.0.txt'];

const productFiles = [
  'package.json',
  'README.md',
  'LICENSE',
  'NOTICE',
  'LICENSES/Apache-2.0.txt',
  'LICENSES/CC-BY-4.0.txt',
  'dist/bin.js',
  'dist/stdio-Ab12_x.js',
  'dist/docs-index.json',
];

const pluginFiles = [
  'package.json',
  'LICENSE',
  'NOTICE',
  'LICENSES/Apache-2.0.txt',
  'LICENSES/CC-BY-4.0.txt',
  'dist/index.js',
  'dist/index.d.ts',
];

describe('files of the packages', () => {
  it('accepts the files of both packages', () => {
    expect(fileProblems('product', productFiles, licences)).toEqual([]);
    expect(fileProblems('plugin-api', pluginFiles, licences)).toEqual([]);
  });

  it.each([
    'src/main.ts',
    'dist/bin.js.map',
    'dist/index.d.ts',
    'dist/stdio/index.js',
    'tsconfig.json',
    'packages/cli/src/bin.ts',
    'dist/bin.test.js',
    'node_modules/zod/package.json',
  ])('refuses %s in the product', (path) => {
    expect(fileProblems('product', [...productFiles, path], licences)).toEqual([
      `product: ${path} gehört nicht ins Paket.`,
    ]);
  });

  it.each(['dist/index.test.js', 'dist/index.d.ts.map', 'src/index.ts'])(
    'refuses %s in the plugin API',
    (path) => {
      expect(
        fileProblems('plugin-api', [...pluginFiles, path], licences),
      ).toHaveLength(1);
    },
  );

  it.each([
    'dist/docs-index.json',
    'NOTICE',
    'LICENSE',
    'LICENSES/CC-BY-4.0.txt',
    'README.md',
  ])('misses %s in the product', (path) => {
    expect(
      fileProblems(
        'product',
        productFiles.filter((file) => file !== path),
        licences,
      ),
    ).toEqual([`product: ${path} fehlt.`]);
  });
});

describe('the files of an unpacked tarball', () => {
  it('lists nested files sorted with /, and refuses a link', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pack-check-'));
    try {
      mkdirSync(join(dir, 'a'));
      writeFileSync(join(dir, 'a', 'b.txt'), '');
      writeFileSync(join(dir, 'z.txt'), '');
      expect(listFiles(dir)).toEqual(['a/b.txt', 'z.txt']);
      symlinkSync(tmpdir(), join(dir, 'link'));
      expect(() => listFiles(dir)).toThrow(/weder Datei noch Ordner/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each<['product' | 'plugin-api', readonly string[], string]>([
    ['product', productFiles, 'dist/bin.js'],
    ['plugin-api', pluginFiles, 'dist/index.js'],
    ['plugin-api', pluginFiles, 'dist/index.d.ts'],
  ])('misses in %s the file %#', (kind, files, path) => {
    expect(
      fileProblems(
        kind,
        files.filter((file) => file !== path),
        licences,
      ),
    ).toEqual([`${kind}: ${path} fehlt.`]);
  });
});

describe('manifests of the packages', () => {
  const product = productManifest(sources);
  const plugin = pluginApiManifest(sources);

  it('generates manifests that pass, with the version of version.ts', () => {
    expect(version).toBeDefined();
    expect(product.version).toBe(version);
    expect(plugin.version).toBe(version);
    expect(manifestProblems('product', product, expected)).toEqual([]);
    expect(manifestProblems('plugin-api', plugin, expected)).toEqual([]);
  });

  it.each<[string, Manifest]>([
    ['an install script', { ...product, scripts: { postinstall: 'x' } }],
    [
      'another dependency',
      { ...product, dependencies: { ...product.dependencies, undici: '8' } },
    ],
    [
      'a range for zod',
      { ...product, dependencies: { ...product.dependencies, zod: '^4.0.0' } },
    ],
    ['no dependency', { ...product, dependencies: {} }],
    ['another version', { ...product, version: '9.9.9' }],
    ['no private', { ...product, private: false }],
    ['devDependencies', { ...product, devDependencies: { vitest: '5' } }],
    ['optionalDependencies', { ...product, optionalDependencies: { a: '1' } }],
    ['bundledDependencies', { ...product, bundledDependencies: ['zod'] }],
    ['peerDependencies', { ...product, peerDependencies: { zod: '4' } }],
    [
      'a second command',
      { ...product, bin: { ecclium: './dist/bin.js', x: 'y' } },
    ],
    ['another licence', { ...product, license: 'MIT' }],
    [
      'exports into the bundle',
      {
        ...product,
        exports: { './package.json': './package.json', '.': './dist/main.js' },
      },
    ],
    ['no exports', { ...product, exports: undefined }],
    ['CommonJS', { ...product, type: 'commonjs' }],
    ['no command', { ...product, bin: undefined }],
    [
      'a command from the sources',
      { ...product, bin: { ecclium: './src/bin.ts' } },
    ],
    [
      'zod without the plugin API',
      { ...product, dependencies: { zod: expected.zod } },
    ],
    ['a field of its own', { ...product, main: './dist/bin.js' } as Manifest],
  ])('refuses the product with %s', (_, manifest) => {
    expect(manifestProblems('product', manifest, expected)).toHaveLength(1);
  });

  it.each<[string, Manifest]>([
    ['a dependency', { ...plugin, dependencies: { zod: '4.6.7' } }],
    ['another peer', { ...plugin, peerDependencies: { zod: '4', hono: '4' } }],
    ['a command', { ...plugin, bin: { x: './x.js' } }],
    ['an install script', { ...plugin, scripts: { install: 'x' } }],
    [
      'the condition for the sources',
      {
        ...plugin,
        exports: {
          '.': {
            '@ecclium/source': './src/index.ts',
            default: './dist/index.js',
          },
        },
      },
    ],
    [
      'a target outside dist/',
      { ...plugin, exports: { '.': { default: './index.js' } } },
    ],
    ['no exports', { ...plugin, exports: undefined }],
    ['no private', { ...plugin, private: false }],
    ['another version', { ...plugin, version: '9.9.9' }],
    ['no peer', { ...plugin, peerDependencies: undefined }],
    ['a field of its own', { ...plugin, os: ['linux'] } as Manifest],
  ])('refuses the plugin API with %s', (_, manifest) => {
    expect(manifestProblems('plugin-api', manifest, expected)).toHaveLength(1);
  });

  it('refuses a core without an exact version of zod', () => {
    expect(() =>
      productManifest({
        ...sources,
        core: { ...sources.core, dependencies: { zod: '^4.6.7' } },
      }),
    ).toThrow(/exakten Version/);
  });

  it('refuses a plugin API without exports for the release', () => {
    expect(() =>
      pluginApiManifest({
        ...sources,
        pluginApi: { name: '@ecclium/mcp-churchtools-plugin-api' },
      }),
    ).toThrow(/publishConfig/);
  });
});

describe('imports of the bundle', () => {
  it('finds every kind of import and counts computed ones', () => {
    const found = importSpecifiers(
      [
        'import a from "./a-1.js";',
        "export { b } from './b-2.js';",
        'export * from "node:fs";',
        'const c = await import("./c-3.js");',
        'const d = await import(`./d-4.js`);',
        'const e = __require("node:module");',
        'const f = require("undici");',
        'const g = await import(name);',
        'const h = require(`./${name}.js`);',
        'const text = "import x from \'y\'";',
      ].join('\n'),
      'x.js',
    );
    expect(found.static).toEqual(['./a-1.js', './b-2.js', 'node:fs']);
    expect(found.all).toEqual([
      './a-1.js',
      './b-2.js',
      'node:fs',
      './c-3.js',
      './d-4.js',
      'node:module',
      'undici',
    ]);
    expect(found.computed).toBe(2);
  });

  it('finds the other ways to load or resolve a module', () => {
    const found = importSpecifiers(
      [
        'function later() { return import("hono"); }',
        'const a = createRequire(import.meta.url)("undici");',
        'const b = module.require("ws");',
        'const c = require.resolve("yaml");',
        'const d = import.meta.resolve("croner");',
        'const e = await import(`./${name}.js`);',
        'export const x = 1;',
        'export * as ns from "./ns-1.js";',
      ].join('\n'),
      'x.js',
    );
    expect(found.all).toEqual([
      'hono',
      'undici',
      'ws',
      'yaml',
      'croner',
      './ns-1.js',
    ]);
    expect(found.static).toEqual(['./ns-1.js']);
    expect(found.computed).toBe(1);
  });

  it('reads the require that newer bundles make on first use', () => {
    const found = importSpecifiers(
      [
        'function __require() {',
        '  const require = __createRequire(import.meta.url);',
        '  __require = () => require;',
        '  return require;',
        '}',
        'const a = __require()("node:assert");',
        'const b = __require()(`undici`);',
        'const c = __require()(name);',
        'const d = __require();',
        'const e = __require()(__require()("node:path").join("x"));',
      ].join('\n'),
      'x.js',
    );
    expect(found.all).toEqual(['node:assert', 'undici', 'node:path']);
    // The computed name of c, the bare call of d and the outer call of e.
    expect(found.computed).toBe(3);
  });

  const bundle = (entries: Record<string, string>): Map<string, string> =>
    new Map(Object.entries(entries));

  it('accepts chunks, built-in modules, zod and the plugin API', () => {
    expect(
      importProblems(
        bundle({
          'bin.js':
            'import "./a-1.js"; import "node:fs"; import "fs"; import { z } from "zod"; import "zod/v4"; import "node:sqlite"; import "@ecclium/mcp-churchtools-plugin-api";',
          'a-1.js': 'const m = __require("node:util");',
        }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['a package that the bundle should hold', 'import "undici";'],
    ['a missing chunk', 'import "./missing.js";'],
    ['a module outside dist', 'import "../src/x.js";'],
    ['a chunk in a subfolder', 'import "./sub/x.js";'],
    ['another package by require', '__require("hono");'],
    ['another package by the lazy require', '__require()("hono");'],
    ['a computed lazy require', '__require()(name);'],
    ['a computed import', 'await import(name);'],
    ['a computed require', 'require(name);'],
    ['a built-in name without its prefix', 'import "sqlite";'],
    ['a package that only looks like zod', 'import "zod-extra";'],
    [
      'the sources of the plugin API',
      'import "@ecclium/mcp-churchtools-plugin-api/src";',
    ],
  ])('refuses %s', (_, code) => {
    expect(importProblems(bundle({ 'bin.js': code }))).toHaveLength(1);
  });
});

describe('first stage of the start over stdio', () => {
  it('accepts node:util/types and a dynamic import of node:util', () => {
    expect(
      stdioProblems(
        'stdio.js',
        new Map([
          [
            'stdio.js',
            'import "./shared.js"; import { isProxy } from "node:util/types"; const later = () => import("./serve.js");',
          ],
          ['shared.js', 'import "node:fs"; const m = __require("process");'],
          ['serve.js', 'import "node:util";'],
        ]),
      ),
    ).toEqual([]);
  });

  it('follows a cycle once and reports a chunk that is missing', () => {
    expect(
      stdioProblems(
        'a.js',
        new Map([
          ['a.js', 'import "./b.js"; import "./gone.js";'],
          ['b.js', 'import "./a.js"; export { inspect } from "node:util";'],
        ]),
      ),
    ).toEqual([
      'product: dist/gone.js fehlt.',
      'product: dist/b.js lädt node:util vor den Meldungen des Starts über stdio.',
    ]);
  });

  it.each(['node:util', 'util', 'node:process', 'process', 'node:sys'])(
    'refuses %s in a chunk that the first stage loads statically',
    (module) => {
      expect(
        stdioProblems(
          'stdio.js',
          new Map([
            ['stdio.js', 'import "./a.js";'],
            ['a.js', 'export * from "./b.js";'],
            ['b.js', `import "${module}";`],
          ]),
        ),
      ).toEqual([
        `product: dist/b.js lädt ${module} vor den Meldungen des Starts über stdio.`,
      ]);
    },
  );
});

describe('content of the packages', () => {
  it('refuses a path of the machine that built it', () => {
    const texts = new Map([
      ['dist/a.js', 'const x = 1;'],
      ['dist/b.js', '// /srv/ci/workspace/packages/core/dist/x.js'],
    ]);
    expect(localPathProblems('product', texts, ['/srv/ci/workspace'])).toEqual([
      'product: dist/b.js nennt einen Pfad des Rechners.',
    ]);
    expect(localPathProblems('product', texts, [''])).toEqual([]);
  });

  it('refuses raw sources of the docs index', () => {
    const texts = new Map([
      ['dist/docs-index.json', '{"format":"ecclium.docs-index.v1"}'],
      ['dist/page.html', '<!DOCTYPE html><html><body></body></html>'],
      // Built at run time, so that this file is no raw source itself.
      ['dist/openapi.json', JSON.stringify({ openapi: '3.1.0', paths: {} })],
    ]);
    expect(rawSourceProblems('product', texts)).toEqual([
      'product: dist/page.html ist eine Rohquelle des Doku-Index.',
      'product: dist/openapi.json ist eine Rohquelle des Doku-Index.',
    ]);
  });
});
