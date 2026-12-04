/**
 * The manifests of the two packed packages, generated from the manifests of
 * the workspace (ADR 0075).
 *
 * The manifests in `packages/` stay as they are: they point to the sources
 * with the condition `@ecclium/source` and name the other packages with
 * `workspace:*`. The packed product package has two dependencies, zod with
 * the exact version of the core and the plugin API with its version, and no
 * API of its own: `exports` names only `package.json`, so that no one
 * imports a chunk. Both keep `private: true` until the release in phase 8,
 * as a guard against publishing; npm installs from a tarball all the same.
 *
 * @packageDocumentation
 */
import { pluginApiName } from './bundle.mts';

/** The fields of a manifest that the packing reads or writes. */
export interface Manifest {
  readonly name?: string;
  readonly version?: string;
  readonly private?: boolean;
  readonly description?: string;
  readonly license?: string;
  readonly type?: string;
  readonly engines?: Readonly<Record<string, string>>;
  readonly bin?: Readonly<Record<string, string>>;
  readonly exports?: unknown;
  readonly publishConfig?: { readonly exports?: unknown };
  readonly files?: readonly string[];
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly bundleDependencies?: unknown;
  readonly bundledDependencies?: unknown;
}

/** The manifests of the workspace the packed ones come from. */
export interface Sources {
  /** The root, for `engines`. */
  readonly root: Manifest;
  /** `packages/cli`, the product. */
  readonly cli: Manifest;
  /** `packages/core`, for the version of zod. */
  readonly core: Manifest;
  /** `packages/plugin-api`. */
  readonly pluginApi: Manifest;
}

/** The path of the executable in the product package. */
export const binPath = './dist/bin.js';

const exact = /^\d+\.\d+\.\d+$/;

const required = (value: string | undefined, what: string): string => {
  if (value === undefined || value === '') {
    throw new Error(`${what} fehlt im Manifest des Arbeitsbereichs.`);
  }
  return value;
};

/**
 * The manifest of the product package.
 *
 * @param sources - The manifests of the workspace.
 * @returns The manifest for the tarball.
 * @throws {Error} If a field is missing or zod is not pinned exactly in
 * the core.
 */
export function productManifest(sources: Sources): Manifest {
  const { root, cli, core, pluginApi } = sources;
  const zod = required(core.dependencies?.['zod'], 'zod im Kern');
  if (!exact.test(zod)) {
    throw new Error('zod muss im Kern mit einer exakten Version stehen.');
  }
  if (cli.bin?.['ecclium'] !== binPath) {
    throw new Error(`Das Produkt muss ecclium als ${binPath} nennen.`);
  }
  return {
    name: required(cli.name, 'name des Produkts'),
    version: required(cli.version, 'version des Produkts'),
    private: true,
    description: required(cli.description, 'description des Produkts'),
    license: required(cli.license, 'license des Produkts'),
    type: 'module',
    engines: { node: required(root.engines?.['node'], 'engines.node') },
    bin: { ecclium: binPath },
    exports: { './package.json': './package.json' },
    files: ['dist/', 'LICENSE', 'NOTICE', 'LICENSES/', 'README.md'],
    dependencies: {
      [pluginApiName]: required(pluginApi.version, 'version der Plugin-API'),
      zod,
    },
  };
}

/**
 * The manifest of the plugin API.
 *
 * @param sources - The manifests of the workspace.
 * @returns The manifest for the tarball.
 * @throws {Error} If a field is missing.
 */
export function pluginApiManifest(sources: Sources): Manifest {
  const { root, pluginApi } = sources;
  if (pluginApi.name !== pluginApiName) {
    throw new Error(`Die Plugin-API muss ${pluginApiName} heissen.`);
  }
  if (pluginApi.publishConfig?.exports === undefined) {
    throw new Error('publishConfig.exports fehlt in der Plugin-API.');
  }
  return {
    name: pluginApiName,
    version: required(pluginApi.version, 'version der Plugin-API'),
    private: true,
    description: required(pluginApi.description, 'description der Plugin-API'),
    license: required(pluginApi.license, 'license der Plugin-API'),
    type: 'module',
    engines: { node: required(root.engines?.['node'], 'engines.node') },
    exports: pluginApi.publishConfig.exports,
    files: ['dist/', 'LICENSE', 'NOTICE', 'LICENSES/'],
    peerDependencies: { ...pluginApi.peerDependencies },
  };
}
