/**
 * Bundles the built command line into the product package (ADR 0075).
 *
 * The input is the output of tsc, `packages/cli/dist/bin.js`, so that the
 * bundle holds exactly what the build checked; the packages resolve by name
 * to their `dist` through the condition `default`, never to their sources.
 * Everything else is bundled, except the built-in modules of Node.js, zod
 * and the plugin API: a plugin and the bundle must share one zod and one
 * plugin API (ADR 0022). Code splitting keeps the dynamic imports of
 * `bin.js` as separate chunks, so that the start over stdio still loads
 * only its first stage before its notices (ADR 0054). No source maps: they
 * would carry the sources into the package.
 *
 * @packageDocumentation
 */
import { builtinModules } from 'node:module';
import { join, relative, sep } from 'node:path';

import { rolldown } from 'rolldown';

/** The name of the plugin API, which stays outside the bundle. */
export const pluginApiName = '@ecclium/mcp-churchtools-plugin-api';

const builtins: ReadonlySet<string> = new Set(
  builtinModules.flatMap((name) =>
    name.startsWith('node:') ? [name] : [name, `node:${name}`],
  ),
);

/**
 * Whether an import stays outside the bundle.
 *
 * @param id - The specifier as the code names it.
 * @returns True for built-in modules, zod with its subpaths and the plugin
 * API.
 */
export function isExternal(id: string): boolean {
  return (
    builtins.has(id) ||
    id === 'zod' ||
    id.startsWith('zod/') ||
    id === pluginApiName
  );
}

/** One chunk of the bundle. */
export interface BundleChunk {
  /** The name of the file in `dist/`. */
  readonly fileName: string;
  /**
   * The module the chunk stands for, relative to the workspace with `/`,
   * such as `packages/cli/dist/stdio/index.js`, or undefined for a shared
   * chunk.
   */
  readonly facade: string | undefined;
  /** Chunks and external modules it imports statically. */
  readonly imports: readonly string[];
  /** Chunks and external modules it imports with `import()`. */
  readonly dynamicImports: readonly string[];
}

/**
 * Writes the bundle of the command line into `outDir`.
 *
 * @param root - The root of the workspace, after `pnpm run build`.
 * @param outDir - The folder for the chunks, `dist/` of the staged package.
 * @returns The chunks and every warning of rolldown as a line.
 */
export async function bundleCommandLine(
  root: string,
  outDir: string,
): Promise<{
  readonly chunks: readonly BundleChunk[];
  readonly warnings: readonly string[];
}> {
  const warnings: string[] = [];
  const cliRoot = join(root, 'packages', 'cli');
  const bundle = await rolldown({
    input: { bin: join(cliRoot, 'dist', 'bin.js') },
    cwd: cliRoot,
    platform: 'node',
    external: isExternal,
    onLog: (level, log) => {
      if (level === 'warn') warnings.push(`${log.code ?? ''} ${log.message}`);
    },
  });
  try {
    const { output } = await bundle.write({
      dir: outDir,
      format: 'esm',
      entryFileNames: '[name].js',
      chunkFileNames: '[name]-[hash].js',
      sourcemap: false,
      // Licence comments stay with the code they belong to.
      comments: { legal: true, annotation: false, jsdoc: false },
    });
    const chunks = output.flatMap((item) =>
      item.type === 'chunk'
        ? [
            {
              fileName: item.fileName,
              facade:
                item.facadeModuleId === null
                  ? undefined
                  : relative(root, item.facadeModuleId).split(sep).join('/'),
              imports: [...item.imports],
              dynamicImports: [...item.dynamicImports],
            },
          ]
        : [],
    );
    return { chunks, warnings };
  } finally {
    await bundle.close();
  }
}
