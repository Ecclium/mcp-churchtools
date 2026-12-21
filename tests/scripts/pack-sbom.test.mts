import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { packageOf } from '../../scripts/pack/bundle.mts';
import {
  bundledInSdk,
  bundledInUndici,
  type Component,
  type Packed,
  type Sbom,
  tarballSbom,
} from '../../scripts/pack/sbom.mts';

// The SBOM of a tarball (ADR 0040). scripts/pack/main.mts writes the real
// ones in ci:check; here an SBOM as pnpm writes it meets the lists of
// bundled code from the ADRs, and each way it can lack something must stop
// the packing.

const adr = (name: string): string =>
  readFileSync(new URL(`../../docs/adr/${name}`, import.meta.url), 'utf8');
const sdk = bundledInSdk(adr('0053-mcp-sdk-und-instanzmodell.md'));
const undici = bundledInUndici(adr('0056-ausgehender-weg.md'));

describe('the npm package of a module', () => {
  it('comes from the folder of pnpm', () => {
    const store = '/repo/node_modules/.pnpm';
    expect(packageOf(`${store}/zod@4.6.7/node_modules/zod/index.js`)).toBe(
      'zod@4.6.7',
    );
    expect(
      packageOf(
        `${store}/@a+b@1.0.0-rc.1_zod@4.6.7/node_modules/@a/b/dist/index.js`,
      ),
    ).toBe('@a/b@1.0.0-rc.1');
    expect(packageOf('/repo/packages/cli/dist/index.js')).toBeUndefined();
    expect(packageOf('\0rolldown/runtime.js')).toBeUndefined();
  });
});

describe('the lists of bundled code', () => {
  const purls = (list: { components: readonly { purl: string }[] }) =>
    list.components.map(({ purl }) => purl.replace(/@[^@]*$/, ''));

  it('come from the tables of the ADRs, with versions and licences', () => {
    expect(purls(sdk)).toEqual([
      'pkg:npm/ajv',
      'pkg:npm/ajv-formats',
      'pkg:npm/fast-deep-equal',
      'pkg:npm/fast-uri',
      'pkg:npm/json-schema-traverse',
      'pkg:npm/content-type',
      'pkg:npm/%40cfworker/json-schema',
      'pkg:npm/json-schema-typed',
    ]);
    expect(sdk.components.every(({ version }) => version)).toBe(true);
    expect(purls(undici)).toEqual(['pkg:generic/llhttp', 'pkg:generic/milo']);
    const [llhttp, milo] = undici.components;
    expect(llhttp?.cpe).toBe(
      `cpe:2.3:a:llhttp:llhttp:${llhttp?.version ?? ''}:*:*:*:*:node.js:*:*`,
    );
    // ADR 0056 knows no version of Milo, so the SBOM claims none.
    expect(milo).not.toHaveProperty('version');
    for (const { licenses } of [...sdk.components, ...undici.components]) {
      expect(licenses).toEqual([
        { license: { id: expect.stringMatching(/^[A-Z][\w.-]+$/) as string } },
      ]);
    }
  });

  it('stop when the table or the version is gone', () => {
    expect(() => bundledInSdk('## Umsetzung\n')).toThrow(/ADR 0053/);
    expect(() => bundledInUndici('## Umsetzung\n')).toThrow(/ADR 0056/);
    const table = '\n## Umsetzung\n\n| `ajv` | 8.18.0 | MIT | x |\n';
    expect(() => bundledInSdk(table)).toThrow(/keine Version/);
  });
});

describe('the SBOM of a tarball', () => {
  const component = (name: string, version: string): Component => {
    const [short = '', group] = name.split('/').reverse();
    const purl = `pkg:npm/${name.replaceAll('@', '%40')}@${version}`;
    return {
      type: 'library',
      ...(group === undefined ? {} : { group }),
      name: short,
      version,
      purl,
      'bom-ref': purl,
      licenses: [{ license: { id: 'MIT' } }],
    };
  };
  const product = component('@ecclium/mcp-churchtools', '0.0.0');
  const core = component('@ecclium/mcp-churchtools-core', '0.0.0');
  const plugin = component('@ecclium/mcp-churchtools-plugin-api', '0.0.0');
  const server = component('@modelcontextprotocol/server', sdk.version);
  const zod = component('zod', '4.6.7');
  const from = (item: Component, ...to: readonly Component[]) => ({
    ref: item['bom-ref'],
    dependsOn: to.map((other) => other['bom-ref']),
  });
  const raw: Sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: { component: product },
    components: [core, plugin, server, zod],
    dependencies: [
      from(product, core, plugin),
      from(core, server, zod),
      from(plugin, zod),
      from(server, zod),
      from(zod),
    ],
  };
  const packed: Packed = {
    version: '0.0.0',
    sha256: 'a'.repeat(64),
    bundled: new Map([['@modelcontextprotocol/server', sdk]]),
    packages: [`@modelcontextprotocol/server@${sdk.version}`],
  };

  it('names the tarball, hides the private packages and nests the bundled code', () => {
    const sbom = tarballSbom(raw, packed);
    expect(sbom.metadata.component.hashes).toEqual([
      { alg: 'SHA-256', content: packed.sha256 },
    ]);
    expect(sbom.components.map(({ purl }) => purl)).toEqual([
      plugin.purl,
      server.purl,
      zod.purl,
    ]);
    const nested = sbom.components[1]?.components ?? [];
    expect(nested.map(({ purl }) => purl)).toEqual(
      sdk.components.map(({ purl }) => purl),
    );
    expect(new Set(nested.map((item) => item['bom-ref'])).size).toBe(
      nested.length,
    );
    expect(sbom.dependencies).toEqual([
      {
        ref: product.purl,
        dependsOn: [plugin.purl, server.purl, zod.purl].sort(),
      },
      from(plugin, zod),
      from(server, zod),
      from(zod),
    ]);
  });

  const unlicensed: Component = { ...zod, licenses: [] };
  it.each<[string, Sbom, Packed, RegExp]>([
    ['another version', raw, { ...packed, version: '0.1.0' }, /gepackt ist/],
    [
      'an SDK the list is not for',
      {
        ...raw,
        components: [component('@modelcontextprotocol/server', '9.0.0')],
      },
      packed,
      /installiert ist 9\.0\.0/,
    ],
    [
      'a bundled package it lacks',
      raw,
      { ...packed, packages: ['undici@8.14.1'] },
      /fehlt undici@8\.14\.1/,
    ],
    [
      'a component without a licence',
      { ...raw, components: [server, unlicensed] },
      packed,
      /keine Lizenz für zod/,
    ],
  ])('stops for %s', (_name, sbom, given, message) => {
    expect(() => tarballSbom(sbom, given)).toThrow(message);
  });
});
