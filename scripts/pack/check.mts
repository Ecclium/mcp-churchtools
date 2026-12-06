/**
 * Checks of an unpacked tarball (ADR 0075). Every function takes what it
 * checks as values and returns one line in German per problem, empty when
 * there is none, so that the tests can feed each check a broken package.
 * A line names a file or a field, never a part of its content.
 *
 * @packageDocumentation
 */
import { lstatSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, posix } from 'node:path';

import {
  looksLikeHtmlPage,
  looksLikeOpenApiDocument,
} from '@ecclium/mcp-churchtools-docs-index';
import { parseAst } from 'rolldown/parseAst';

import { pluginApiName } from './bundle.mts';
import { binPath, type Manifest } from './manifest.mts';

/** Which of the two packages a check looks at. */
export type PackageKind = 'product' | 'plugin-api';

/**
 * Lists the files under a folder, relative with `/`.
 *
 * @param dir - The folder, such as the unpacked `package/`.
 * @returns The paths, sorted.
 * @throws {Error} If an entry is neither a regular file nor a folder: a
 * link in a tarball could point anywhere.
 */
export function listFiles(dir: string): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const name of readdirSync(join(dir, relative))) {
      const path = relative === '' ? name : `${relative}/${name}`;
      const stat = lstatSync(join(dir, path));
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) found.push(path);
      else throw new Error(`${path} ist weder Datei noch Ordner.`);
    }
  };
  walk('');
  return found.sort();
}

const allowedFiles: Readonly<Record<PackageKind, RegExp>> = Object.freeze({
  // The bundle, the docs index it loads beside itself, the licences and
  // the manifest. No sources, no source maps, no tests, no tsconfig.
  product:
    /^(package\.json|README\.md|LICENSE|NOTICE|LICENSES\/[\w.-]+\.txt|dist\/[\w-]+\.js|dist\/docs-index\.json)$/,
  // The built modules and their declarations, which a plugin needs.
  'plugin-api':
    /^(package\.json|LICENSE|NOTICE|LICENSES\/[\w.-]+\.txt|dist\/[\w-]+\.(js|d\.ts))$/,
});

/**
 * Checks the list of files of a package.
 *
 * @param kind - The package.
 * @param paths - Its files, relative to `package/`.
 * @param licences - The files in `LICENSES/` of the workspace, which every
 * package carries.
 * @returns The problems.
 */
export function fileProblems(
  kind: PackageKind,
  paths: readonly string[],
  licences: readonly string[],
): readonly string[] {
  const problems = paths
    .filter((path) => !allowedFiles[kind].test(path))
    .map((path) => `${kind}: ${path} gehört nicht ins Paket.`);
  const needed = [
    'package.json',
    'LICENSE',
    'NOTICE',
    ...licences.map((name) => `LICENSES/${name}`),
    ...(kind === 'product'
      ? ['README.md', 'dist/bin.js', 'dist/docs-index.json']
      : ['dist/index.js', 'dist/index.d.ts']),
  ];
  for (const path of needed) {
    if (!paths.includes(path)) problems.push(`${kind}: ${path} fehlt.`);
  }
  return problems;
}

/**
 * The keys and the targets of a field `exports`, in any depth.
 *
 * @param exports - The field.
 * @returns Every key of a condition or subpath, and every target.
 */
function exportEntries(exports: unknown): {
  readonly keys: readonly string[];
  readonly targets: readonly string[];
} {
  const keys: string[] = [];
  const targets: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') targets.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        keys.push(key);
        walk(inner);
      }
    } else targets.push(String(value));
  };
  walk(exports);
  return { keys, targets };
}

const dependencyFields = [
  'devDependencies',
  'optionalDependencies',
  'bundleDependencies',
  'bundledDependencies',
] as const;

/** What the manifest of a package must say. */
export interface Expected {
  /** The version of Ecclium, from `packages/cli/src/version.ts`. */
  readonly version: string;
  /** The exact version of zod in the core. */
  readonly zod: string;
}

/**
 * Checks the manifest of a package: version, no scripts, and no
 * dependency except zod and the plugin API.
 *
 * @param kind - The package.
 * @param manifest - Its `package.json`.
 * @param expected - The version and the version of zod.
 * @returns The problems.
 */
export function manifestProblems(
  kind: PackageKind,
  manifest: Manifest,
  expected: Expected,
): readonly string[] {
  const problems: string[] = [];
  const say = (text: string): void => {
    problems.push(`${kind}: ${text}`);
  };
  if (manifest.version !== expected.version) {
    say('version stimmt nicht mit version.ts überein.');
  }
  if (manifest.private !== true) say('private muss bis zum Release bleiben.');
  if (manifest.license !== 'Elastic-2.0') say('license ist nicht Elastic-2.0.');
  if (manifest.type !== 'module') say('type ist nicht module.');
  // Fields such as main, imports, os or overrides are not ours to ship.
  // Scripts, dependencies and bin get lines of their own below.
  const allowedFields: ReadonlySet<string> = new Set([
    'name',
    'version',
    'private',
    'description',
    'license',
    'type',
    'engines',
    'exports',
    'files',
    'scripts',
    'bin',
    'dependencies',
    'peerDependencies',
    ...dependencyFields,
  ]);
  for (const field of Object.keys(manifest)) {
    if (!allowedFields.has(field)) say(`${field} gehört nicht ins Paket.`);
  }
  if (manifest.scripts !== undefined) {
    // An install script would run on every machine that installs it.
    say('scripts gehört nicht ins Paket.');
  }
  for (const field of dependencyFields) {
    if (manifest[field] !== undefined) say(`${field} gehört nicht ins Paket.`);
  }
  const same = (
    given: Readonly<Record<string, string>> | undefined,
    wanted: Readonly<Record<string, string>>,
  ): boolean =>
    JSON.stringify(Object.entries(given ?? {}).sort()) ===
    JSON.stringify(Object.entries(wanted).sort());
  if (kind === 'product') {
    if (
      !same(manifest.dependencies, {
        [pluginApiName]: expected.version,
        zod: expected.zod,
      })
    ) {
      say('dependencies darf nur zod und die Plugin-API nennen, exakt.');
    }
    if (manifest.peerDependencies !== undefined) {
      say('peerDependencies gehört nicht ins Produkt.');
    }
    // No public API: no one imports a chunk of the bundle.
    if (
      JSON.stringify(manifest.exports) !==
      JSON.stringify({ './package.json': './package.json' })
    ) {
      say('exports darf nur ./package.json nennen.');
    }
    if (
      manifest.bin === undefined ||
      Object.keys(manifest.bin).join() !== 'ecclium' ||
      manifest.bin['ecclium'] !== binPath
    ) {
      say(`bin muss nur ecclium als ${binPath} nennen.`);
    }
  } else {
    if (manifest.dependencies !== undefined) {
      say('dependencies gehört nicht in die Plugin-API.');
    }
    if (Object.keys(manifest.peerDependencies ?? {}).join() !== 'zod') {
      say('peerDependencies darf nur zod nennen.');
    }
    if (manifest.bin !== undefined) say('bin gehört nicht in die Plugin-API.');
    // The condition for the sources of the workspace and any target outside
    // dist/ would point to a file the package does not carry.
    const { keys, targets } = exportEntries(manifest.exports);
    if (
      targets.length === 0 ||
      keys.includes('@ecclium/source') ||
      !targets.every((target) => /^\.\/dist\/[\w-]+\.(js|d\.ts)$/.test(target))
    ) {
      say('exports darf nur auf Dateien in dist/ zeigen.');
    }
  }
  return problems;
}

/** The imports a module names. */
export interface Specifiers {
  /** Every specifier written as a literal. */
  readonly all: readonly string[];
  /** Only those of `import` and `export … from` at the top. */
  readonly static: readonly string[];
  /** How many `import()` or `require()` calls compute their specifier. */
  readonly computed: number;
}

type Node = Readonly<Record<string, unknown>>;

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value;

const literal = (node: unknown): string | undefined => {
  if (!isNode(node)) return undefined;
  if (node['type'] === 'Literal' && typeof node['value'] === 'string') {
    return node['value'];
  }
  if (
    node['type'] === 'TemplateLiteral' &&
    Array.isArray(node['expressions']) &&
    node['expressions'].length === 0 &&
    Array.isArray(node['quasis']) &&
    node['quasis'].length === 1
  ) {
    const [quasi] = node['quasis'] as readonly Node[];
    const value = quasi?.['value'];
    if (typeof value === 'object' && value !== null && 'cooked' in value) {
      const { cooked } = value;
      if (typeof cooked === 'string') return cooked;
    }
  }
  return undefined;
};

const requireNames: ReadonlySet<string> = new Set(['require', '__require']);

const isIdentifier = (node: unknown, names: ReadonlySet<string>): boolean =>
  isNode(node) &&
  node['type'] === 'Identifier' &&
  typeof node['name'] === 'string' &&
  names.has(node['name']);

/**
 * Whether a node is `__require()`: since rolldown 1.4 the bundle makes its
 * `require` on first use and calls it as `__require()("node:fs")`. The call
 * without an argument only gives the function, the outer call loads.
 *
 * @param node - Any node.
 * @returns Whether it is the call of `__require` without an argument.
 */
const isLazyRequire = (node: unknown): boolean =>
  isNode(node) &&
  node['type'] === 'CallExpression' &&
  isIdentifier(node['callee'], new Set(['__require'])) &&
  (node['arguments'] as readonly unknown[]).length === 0;

/**
 * Whether a call loads or resolves a module by its first argument:
 * `require(…)` and the `__require(…)` of the bundle, the `__require()(…)`
 * of newer bundles, a function that `createRequire(…)` returns called at
 * once, `require.resolve(…)`, `module.require(…)` and
 * `import.meta.resolve(…)`.
 *
 * @param callee - The callee of a call.
 * @returns Whether the call loads a module named by its first argument.
 */
const loadsByCall = (callee: unknown): boolean => {
  if (!isNode(callee)) return false;
  if (isIdentifier(callee, requireNames)) return true;
  if (callee['type'] === 'CallExpression') {
    return (
      isIdentifier(callee['callee'], new Set(['createRequire'])) ||
      isLazyRequire(callee)
    );
  }
  if (callee['type'] !== 'MemberExpression') return false;
  const { object, property } = callee;
  const name = isNode(property) ? property['name'] : undefined;
  if (name === 'require') return true;
  if (name !== 'resolve') return false;
  return (
    isIdentifier(object, requireNames) ||
    (isNode(object) && object['type'] === 'MetaProperty')
  );
};

/**
 * Finds every module a piece of JavaScript loads: static imports and
 * exports, `import()`, calls of `require` and of the `__require` that the
 * bundle makes for CommonJS code, also as `__require()(…)`, and the other
 * calls `loadsByCall` names.
 * It is no sandbox: built-in modules such as `node:child_process` stay
 * allowed, and a call through a renamed function is not seen.
 *
 * @param code - The text of a module.
 * @param file - Its name, for the parser.
 * @returns The specifiers and the number of computed ones.
 */
export function importSpecifiers(code: string, file: string): Specifiers {
  const all: string[] = [];
  const statics: string[] = [];
  let computed = 0;
  const program = parseAst(code, { lang: 'js', sourceType: 'module' }, file);
  const visit = (node: Node): void => {
    switch (node['type']) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        const source = literal(node['source']);
        if (source !== undefined) {
          all.push(source);
          statics.push(source);
        }
        break;
      }
      case 'ImportExpression': {
        const source = literal(node['source']);
        if (source === undefined) computed += 1;
        else all.push(source);
        break;
      }
      case 'CallExpression': {
        if (loadsByCall(node['callee'])) {
          const [first] = node['arguments'] as readonly unknown[];
          const source = literal(first);
          if (source === undefined) computed += 1;
          else all.push(source);
        }
        if (isLazyRequire(node['callee'])) {
          // The inner `__require()` only gives the function. Seen on its own
          // it counts as a computed load, so only the arguments go on.
          for (const argument of node['arguments'] as readonly unknown[]) {
            if (isNode(argument)) visit(argument);
          }
          return;
        }
        break;
      }
      default:
        break;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) visit(item);
      } else if (isNode(value)) {
        visit(value);
      }
    }
  };
  visit(program as unknown as Node);
  return { all, static: statics, computed };
}

/**
 * Whether the bundle may load a module by a bare name: a built-in module of
 * Node.js, zod with its subpaths or the plugin API, the two packages the
 * product manifest names. This list is kept apart from the one the bundle
 * is built with, so that a package left outside by mistake fails here.
 *
 * @param specifier - The name the code loads.
 * @returns Whether it may stay outside the bundle.
 */
function mayStayOutside(specifier: string): boolean {
  // Some modules, such as node:sqlite, exist only with the prefix.
  return (
    builtinModules.includes(specifier) ||
    (specifier.startsWith('node:') &&
      builtinModules.includes(specifier.slice(5))) ||
    specifier === 'zod' ||
    specifier.startsWith('zod/') ||
    specifier === pluginApiName
  );
}

/**
 * Checks that every module of the bundle loads only other chunks of the
 * bundle, built-in modules of Node.js, zod and the plugin API, and never a
 * module whose name it computes.
 *
 * @param modules - The modules in `dist/`, by name, with their text.
 * @returns The problems.
 */
export function importProblems(
  modules: ReadonlyMap<string, string>,
): readonly string[] {
  const problems: string[] = [];
  for (const [file, code] of modules) {
    const found = importSpecifiers(code, file);
    if (found.computed > 0) {
      problems.push(
        `product: dist/${file} lädt ${String(found.computed)} Modul(e) mit berechnetem Namen.`,
      );
    }
    for (const specifier of new Set(found.all)) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const target = posix.normalize(specifier);
        if (target.includes('/') || !modules.has(target)) {
          problems.push(
            `product: dist/${file} lädt ein Modul ausserhalb des Bündels.`,
          );
        }
      } else if (!mayStayOutside(specifier)) {
        problems.push(
          `product: dist/${file} lädt ${specifier}, das weder in Node.js noch im Bündel liegt.`,
        );
      }
    }
  }
  return problems;
}

/**
 * The chunks a module loads statically, itself included: what Node.js
 * evaluates before the first line of that module runs.
 *
 * @param entry - The name of the module in `dist/`.
 * @param modules - The modules in `dist/`, by name, with their text.
 * @returns The names of the chunks.
 */
export function staticClosure(
  entry: string,
  modules: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const code = modules.get(file);
    if (code === undefined) continue;
    for (const specifier of importSpecifiers(code, file).static) {
      if (specifier.startsWith('./')) queue.push(posix.normalize(specifier));
    }
  }
  return seen;
}

/** Modules that make fd 2 non-blocking while they load (ADR 0054). */
const nonBlocking: ReadonlySet<string> = new Set([
  'util',
  'node:util',
  'sys',
  'node:sys',
  'process',
  'node:process',
]);

/**
 * Checks that the first stage of the start over stdio does not import
 * `node:util`, `node:sys` or `node:process` statically, in the chunk itself
 * or in a chunk it loads (ADR 0054). Lazy CommonJS code in a shared chunk
 * runs later; the measurement of fd 2 in the smoke test covers that.
 *
 * @param stdioChunk - The name of the chunk of `stdio/index.js`.
 * @param modules - The modules in `dist/`, by name, with their text.
 * @returns The problems.
 */
export function stdioProblems(
  stdioChunk: string,
  modules: ReadonlyMap<string, string>,
): readonly string[] {
  const problems: string[] = [];
  for (const file of staticClosure(stdioChunk, modules)) {
    const code = modules.get(file);
    if (code === undefined) {
      problems.push(`product: dist/${file} fehlt.`);
      continue;
    }
    for (const specifier of importSpecifiers(code, file).static) {
      if (nonBlocking.has(specifier)) {
        problems.push(
          `product: dist/${file} lädt ${specifier} vor den Meldungen des Starts über stdio.`,
        );
      }
    }
  }
  return problems;
}

/**
 * Checks that no file names a path of the machine that built it.
 *
 * @param kind - The package.
 * @param texts - The files, by path, with their text.
 * @param forbidden - Paths such as the root of the workspace and the home
 * folder.
 * @returns The problems.
 */
export function localPathProblems(
  kind: PackageKind,
  texts: ReadonlyMap<string, string>,
  forbidden: readonly string[],
): readonly string[] {
  const problems: string[] = [];
  for (const [path, text] of texts) {
    if (forbidden.some((part) => part !== '' && text.includes(part))) {
      problems.push(`${kind}: ${path} nennt einen Pfad des Rechners.`);
    }
  }
  return problems;
}

/**
 * Checks that no file is a raw source of the docs index: a page of the
 * Academy as HTML or the OpenAPI document as a whole (ADR 0027).
 *
 * @param kind - The package.
 * @param texts - The files, by path, with their text.
 * @returns The problems.
 */
export function rawSourceProblems(
  kind: PackageKind,
  texts: ReadonlyMap<string, string>,
): readonly string[] {
  const problems: string[] = [];
  for (const [path, text] of texts) {
    if (looksLikeHtmlPage(text) || looksLikeOpenApiDocument(text)) {
      problems.push(`${kind}: ${path} ist eine Rohquelle des Doku-Index.`);
    }
  }
  return problems;
}
