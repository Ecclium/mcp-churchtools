/**
 * The SBOM of a tarball in CycloneDX (ADR 0040), pure functions that
 * `scripts/pack/main.mts` applies to the output of `pnpm sbom`. Each
 * throws a sentence in German when what it gets does not fit, so that no
 * SBOM is written that lacks something.
 *
 * `pnpm sbom` reads the lockfile and the store. It knows neither the
 * tarball nor the code that the MCP SDK and undici bundle into their own
 * files. The lists of that code in ADR 0053 and ADR 0056 fill the gap; tests
 * keep both lists in line with the installed packages.
 *
 * @packageDocumentation
 */
import { pluginApiName } from './bundle.mts';

/** A component, with the parts these functions read or write. */
export interface Component {
  readonly type: string;
  readonly group?: string;
  readonly name: string;
  readonly version?: string;
  readonly purl: string;
  readonly 'bom-ref': string;
  readonly cpe?: string;
  readonly licenses?: readonly unknown[];
  readonly hashes?: readonly {
    readonly alg: string;
    readonly content: string;
  }[];
  readonly components?: readonly Component[];
}

/** An SBOM in CycloneDX, with the parts these functions read or write. */
export interface Sbom {
  readonly bomFormat: string;
  readonly specVersion: string;
  readonly metadata: { readonly component: Component };
  readonly components: readonly Component[];
  readonly dependencies: readonly {
    readonly ref: string;
    readonly dependsOn: readonly string[];
  }[];
}

/** The code a package bundles into its own files. */
export interface BundledCode {
  /** The version of the package the list was made for. */
  readonly version: string;
  readonly components: readonly Omit<Component, 'bom-ref'>[];
}

// The full name of a component, such as `@noble/ciphers`.
const nameOf = ({ group, name }: Component): string =>
  group === undefined ? name : `${group}/${name}`;

const licence = (id: string): readonly unknown[] => [{ license: { id } }];

// The cells of every table row in the section Umsetzung of an ADR.
const rowsOf = (adr: string): readonly (readonly string[])[] =>
  (adr.split(/^## Umsetzung$/m)[1] ?? '')
    .split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => cells.length > 4);

const versionIn = (adr: string, pattern: RegExp, what: string): string => {
  const version = pattern.exec(adr)?.[1];
  if (version === undefined) throw new Error(`${what} nennt keine Version.`);
  return version;
};

/**
 * The code bundled in `@modelcontextprotocol/server`, from ADR 0053.
 *
 * @param adr - The text of ADR 0053.
 * @returns The npm packages of the table.
 * @throws {Error} If the version or the table is missing.
 */
export function bundledInSdk(adr: string): BundledCode {
  const components = rowsOf(adr).flatMap(([, cell = '', version, id = '']) => {
    const full = /^`([^`]+)`$/.exec(cell)?.[1];
    if (full === undefined || version === undefined) return [];
    const [name = '', group] = full.split('/').reverse();
    return [
      {
        type: 'library',
        ...(group === undefined ? {} : { group }),
        name,
        version,
        purl: `pkg:npm/${full.replaceAll('@', '%40')}@${version}`,
        licenses: licence(id),
      },
    ];
  });
  if (components.length === 0) {
    throw new Error('ADR 0053 nennt keinen gebündelten Code.');
  }
  return {
    version: versionIn(
      adr,
      /Gebündelter Code in `@modelcontextprotocol\/server` (\d+\.\d+\.\d+)/,
      'ADR 0053',
    ),
    components,
  };
}

/**
 * The code bundled in undici, from ADR 0056: parsers as WASM, which are no
 * npm packages. A scanner finds advisories of llhttp by its CPE only.
 *
 * @param adr - The text of ADR 0056.
 * @returns The parsers of the table, each once.
 * @throws {Error} If the version or the table is missing.
 */
export function bundledInUndici(adr: string): BundledCode {
  const found = new Map<string, Omit<Component, 'bom-ref'>>();
  for (const [, cell = '', id = ''] of rowsOf(adr)) {
    const [, title, version] =
      /^(\w+)(?: (\d+\.\d+\.\d+))? als WASM/.exec(cell) ?? [];
    if (title === undefined) continue;
    const name = title.toLowerCase();
    const purl = `pkg:generic/${name}${version === undefined ? '' : `@${version}`}`;
    found.set(purl, {
      type: 'library',
      name,
      ...(version === undefined
        ? {}
        : {
            version,
            cpe: `cpe:2.3:a:${name}:${name}:${version}:*:*:*:*:node.js:*:*`,
          }),
      purl,
      licenses: licence(id),
    });
  }
  if (found.size === 0) {
    throw new Error('ADR 0056 nennt keinen gebündelten Code.');
  }
  return {
    version: versionIn(
      adr,
      /Gebündelter Code von undici (\d+\.\d+\.\d+)/,
      'ADR 0056',
    ),
    components: [...found.values()],
  };
}

/** What the SBOM of a tarball says beyond the output of `pnpm sbom`. */
export interface Packed {
  /** The version of Ecclium. */
  readonly version: string;
  /** The SHA-256 of the tarball in hex. */
  readonly sha256: string;
  /** The code bundled in dependencies, by the name of the dependency. */
  readonly bundled: ReadonlyMap<string, BundledCode>;
  /** The packages the bundle holds modules of, as `name@version`. */
  readonly packages: readonly string[];
}

/**
 * Turns the output of `pnpm sbom` for one package into the SBOM of its
 * tarball: with the SHA-256 of the tarball, without the packages of the
 * workspace that exist only inside the bundle, and with the bundled code
 * nested under the dependency that carries it.
 *
 * @param sbom - The output of `pnpm sbom`, parsed.
 * @param packed - What it does not know.
 * @returns The SBOM.
 * @throws {Error} If the version differs, a list of bundled code is for
 * another version, a component names no licence, or a package in the
 * bundle is missing.
 */
export function tarballSbom(sbom: Sbom, packed: Packed): Sbom {
  const product = sbom.metadata.component;
  if (product.version !== packed.version) {
    throw new Error(
      `pnpm sbom nennt die Version ${product.version ?? 'nicht'}, gepackt ist ${packed.version}.`,
    );
  }
  // Private packages of the workspace: no registry has them, and in the
  // tarball they are part of the product.
  const inner = new Set(
    sbom.components
      .filter(
        (component) =>
          component.group === product.group &&
          nameOf(component) !== pluginApiName,
      )
      .map((component) => component['bom-ref']),
  );
  const components = sbom.components
    .filter((component) => !inner.has(component['bom-ref']))
    .map((component) => {
      const code = packed.bundled.get(nameOf(component));
      if (code === undefined) return component;
      if (code.version !== component.version) {
        throw new Error(
          `Die Liste des gebündelten Codes gilt für ${nameOf(component)} ${code.version}, installiert ist ${component.version ?? 'keine Version'}.`,
        );
      }
      return {
        ...component,
        components: code.components.map((part) => ({
          ...part,
          'bom-ref': `${component['bom-ref']}#${part.purl}`,
        })),
      };
    });

  const known = new Set(
    components.map((item) => `${nameOf(item)}@${item.version ?? ''}`),
  );
  const missing = packed.packages.filter((name) => !known.has(name));
  if (missing.length > 0) {
    throw new Error(`In der SBOM fehlt ${missing.join(', ')} aus dem Bündel.`);
  }
  const unlicensed = components.filter((item) => !item.licenses?.length);
  if (unlicensed.length > 0) {
    throw new Error(
      `Die SBOM nennt keine Lizenz für ${unlicensed.map(nameOf).join(', ')}. Fehlt der Store von pnpm, hilft «pnpm install».`,
    );
  }

  const root = product['bom-ref'];
  const direct = sbom.dependencies
    .filter(({ ref }) => ref === root || inner.has(ref))
    .flatMap(({ dependsOn }) => dependsOn)
    .filter((ref) => !inner.has(ref));
  return {
    ...sbom,
    metadata: {
      ...sbom.metadata,
      component: {
        ...product,
        hashes: [{ alg: 'SHA-256', content: packed.sha256 }],
      },
    },
    components,
    dependencies: [
      { ref: root, dependsOn: [...new Set(direct)].sort() },
      ...sbom.dependencies.filter(({ ref }) => ref !== root && !inner.has(ref)),
    ],
  };
}
