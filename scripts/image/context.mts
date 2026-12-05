/**
 * The context of the images (ADR 0038): what `scripts/image/build.mts`
 * writes beside the two tarballs into `dist/image/`, so that the build
 * stage installs them with `npm ci` as an operator would.
 *
 * The lockfile is generated, not checked in. zod comes with the version
 * the core pins and the integrity `pnpm-lock.yaml` names, which the check
 * of the provenance of the workspace already covers: one source for both.
 * The integrity of each tarball is computed from its bytes. A manifest of
 * a tarball that names another zod or another plugin API stops the build,
 * so that the image never holds a zod the tests of the core did not see.
 *
 * Pure functions, tested in tests/scripts/image-context.test.mts.
 *
 * @packageDocumentation
 */
import { createHash } from 'node:crypto';

/** The names the two images get locally. They are never pushed. */
export const imageNames = Object.freeze({
  server: 'ecclium-mcp-churchtools-server:dev',
  runner: 'ecclium-mcp-churchtools-runner:dev',
});

/** The fields of a packed manifest that the lockfile repeats. */
export interface PackedManifest {
  readonly name?: string;
  readonly version?: string;
  readonly license?: string;
  readonly engines?: Readonly<Record<string, string>>;
  readonly bin?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

/** A packed tarball in the context. */
export interface PackedTarball {
  /** The name of the file in the context, such as `ecclium-mcp-churchtools-0.0.0.tgz`. */
  readonly file: string;
  /** Its integrity as npm writes it, see {@link integrityOf}. */
  readonly integrity: string;
  /** The `package.json` inside it. */
  readonly manifest: PackedManifest;
}

/** A package of the registry as the lockfile of the workspace names it. */
export interface LockedPackage {
  readonly version: string;
  readonly integrity: string;
}

/** What {@link imageLockfile} needs. */
export interface ImageContext {
  /** The version of Ecclium. */
  readonly version: string;
  readonly product: PackedTarball;
  readonly pluginApi: PackedTarball;
  readonly zod: LockedPackage;
}

const productName = '@ecclium/mcp-churchtools';
const pluginApiName = '@ecclium/mcp-churchtools-plugin-api';
const imageName = 'ecclium-image';

/**
 * The version of Ecclium as `packages/cli/src/version.ts` reports it.
 *
 * @param text - The text of that file.
 * @returns The version.
 * @throws {Error} If the file names no version.
 */
export function versionOf(text: string): string {
  const found = /^export const version = '([^']+)';$/m.exec(text)?.[1];
  if (found === undefined) throw new Error('version.ts nennt keine Version.');
  return found;
}

/**
 * The integrity of a file as npm writes it into a lockfile.
 *
 * @param bytes - The content of the file.
 * @returns `sha512-` and the digest in Base64.
 */
export function integrityOf(bytes: Uint8Array): string {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

/**
 * zod as `pnpm-lock.yaml` names it among its packages, in the version the
 * core pins.
 *
 * @param lockfile - The text of `pnpm-lock.yaml`.
 * @param version - The exact version of zod in `packages/core/package.json`.
 * @returns Version and integrity.
 * @throws {Error} If the lockfile names that version not exactly once with
 *   an integrity of SHA-512.
 */
export function zodOfLockfile(
  lockfile: string,
  version: string,
): LockedPackage {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Der Kern pinnt zod nicht exakt: ${version}`);
  }
  const start = lockfile.indexOf('\npackages:\n');
  const end = lockfile.indexOf('\nsnapshots:\n', start);
  if (start === -1) throw new Error('pnpm-lock.yaml hat keine Pakete.');
  const packages = lockfile.slice(start, end === -1 ? undefined : end);
  const pattern = new RegExp(
    `^  zod@${version.replaceAll('.', '\\.')}:\\n    resolution: \\{integrity: (sha512-[A-Za-z0-9+/]{86}==)\\}$`,
    'gm',
  );
  const found = [...packages.matchAll(pattern)];
  const integrity = found[0]?.[1];
  if (found.length !== 1 || integrity === undefined) {
    throw new Error(`pnpm-lock.yaml nennt zod ${version} nicht genau einmal.`);
  }
  return { version, integrity };
}

/**
 * The `package.json` of the context: the two tarballs as dependencies.
 *
 * @param context - Version and tarballs.
 * @returns The manifest.
 */
export function imageManifest(
  context: Pick<ImageContext, 'version' | 'product' | 'pluginApi'>,
): object {
  return {
    name: imageName,
    version: context.version,
    private: true,
    dependencies: {
      [productName]: `file:${context.product.file}`,
      [pluginApiName]: `file:${context.pluginApi.file}`,
    },
  };
}

// npm writes the path of a command without the leading ./ into the lock.
const withoutDotSlash = (
  bin: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined =>
  bin === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(bin).map(([name, path]) => [
          name,
          path.replace(/^\.\//, ''),
        ]),
      );

const lockedTarball = (tarball: PackedTarball): object => {
  const { manifest } = tarball;
  return {
    version: manifest.version,
    resolved: `file:${tarball.file}`,
    integrity: tarball.integrity,
    ...(manifest.license === undefined ? {} : { license: manifest.license }),
    ...(manifest.dependencies === undefined
      ? {}
      : { dependencies: manifest.dependencies }),
    ...(manifest.bin === undefined
      ? {}
      : { bin: withoutDotSlash(manifest.bin) }),
    ...(manifest.engines === undefined ? {} : { engines: manifest.engines }),
    ...(manifest.peerDependencies === undefined
      ? {}
      : { peerDependencies: manifest.peerDependencies }),
  };
};

/**
 * Problems of the tarballs against each other and against zod of the
 * workspace: names, versions and the dependencies of the product.
 *
 * @param context - Version, tarballs and zod.
 * @returns One line per problem, empty when they fit.
 */
export function contextProblems(context: ImageContext): readonly string[] {
  const problems: string[] = [];
  const { product, pluginApi, zod, version } = context;
  for (const [tarball, name] of [
    [product, productName],
    [pluginApi, pluginApiName],
  ] as const) {
    if (tarball.manifest.name !== name) {
      problems.push(`${tarball.file} heisst nicht ${name}.`);
    }
    if (tarball.manifest.version !== version) {
      problems.push(`${tarball.file} hat nicht die Version ${version}.`);
    }
  }
  const dependencies = product.manifest.dependencies ?? {};
  const names = Object.keys(dependencies).sort();
  if (names.join(',') !== [pluginApiName, 'zod'].sort().join(',')) {
    problems.push(
      `${productName} hängt nicht genau von der Schnittstelle für Erweiterungen und zod ab.`,
    );
  }
  if (dependencies[pluginApiName] !== version) {
    problems.push(
      `${productName} verlangt nicht die Schnittstelle für Erweiterungen ${version}.`,
    );
  }
  if (dependencies['zod'] !== zod.version) {
    problems.push(
      `${productName} verlangt zod ${String(dependencies['zod'])}, der Kern ${zod.version}.`,
    );
  }
  return problems;
}

/**
 * The `package-lock.json` of the context, in version 3 of the format.
 *
 * @param context - Version, tarballs and zod; {@link contextProblems}
 *   must have none.
 * @returns The lockfile.
 */
export function imageLockfile(context: ImageContext): object {
  const { zod } = context;
  return {
    name: imageName,
    version: context.version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: imageName,
        version: context.version,
        dependencies: (
          imageManifest(context) as {
            readonly dependencies: Readonly<Record<string, string>>;
          }
        ).dependencies,
      },
      [`node_modules/${productName}`]: lockedTarball(context.product),
      [`node_modules/${pluginApiName}`]: lockedTarball(context.pluginApi),
      'node_modules/zod': {
        version: zod.version,
        resolved: `https://registry.npmjs.org/zod/-/zod-${zod.version}.tgz`,
        integrity: zod.integrity,
      },
    },
  };
}
