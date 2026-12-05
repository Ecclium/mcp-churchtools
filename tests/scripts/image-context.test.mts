import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  contextProblems,
  type ImageContext,
  imageLockfile,
  imageManifest,
  imageNames,
  integrityOf,
  type PackedManifest,
  versionOf,
  zodOfLockfile,
} from '../../scripts/image/context.mts';
import { runnerHealthLimits } from '../../packages/cli/src/health/health.ts';
import { healthProbeLimits } from '../../packages/core/src/http/health-probe.ts';

// The context of the images (ADR 0038): the generated lockfile, zod from
// pnpm-lock.yaml, and the Dockerfile whose healthchecks must start Node.js
// exactly as the entrypoint does.

const text = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const coreZod = (
  JSON.parse(text('packages/core/package.json')) as PackedManifest
).dependencies?.['zod'];

const integrity = (fill: string): string =>
  `sha512-${fill.repeat(86).slice(0, 86)}==`;

const context = (over: Partial<ImageContext> = {}): ImageContext => ({
  version: '1.2.3',
  product: {
    file: 'ecclium-mcp-churchtools-1.2.3.tgz',
    integrity: integrity('a'),
    manifest: {
      name: '@ecclium/mcp-churchtools',
      version: '1.2.3',
      license: 'Elastic-2.0',
      engines: { node: '^24.15.0 || >=26.0.0' },
      bin: { ecclium: './dist/bin.js' },
      dependencies: {
        '@ecclium/mcp-churchtools-plugin-api': '1.2.3',
        zod: '4.6.7',
      },
    },
  },
  pluginApi: {
    file: 'ecclium-mcp-churchtools-plugin-api-1.2.3.tgz',
    integrity: integrity('b'),
    manifest: {
      name: '@ecclium/mcp-churchtools-plugin-api',
      version: '1.2.3',
      license: 'Elastic-2.0',
      peerDependencies: { zod: '^4.6.5' },
    },
  },
  zod: { version: '4.6.7', integrity: integrity('c') },
  ...over,
});

describe('zod in the image', () => {
  it('is the zod the core pins, with the integrity of pnpm-lock.yaml', () => {
    expect(coreZod).toMatch(/^\d+\.\d+\.\d+$/);
    const zod = zodOfLockfile(text('pnpm-lock.yaml'), coreZod ?? '');
    expect(zod.version).toBe(coreZod);
    expect(zod.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
  });

  it('refuses a version the lockfile does not name exactly once among its packages', () => {
    const entry = (version: string): string =>
      `  zod@${version}:\n    resolution: {integrity: ${integrity('d')}}\n\n`;
    const lockfile = (packages: string, snapshots = ''): string =>
      `lockfileVersion: '9.0'\n\npackages:\n\n${packages}snapshots:\n\n${snapshots}`;
    expect(zodOfLockfile(lockfile(entry('4.6.7')), '4.6.7')).toEqual({
      version: '4.6.7',
      integrity: integrity('d'),
    });
    for (const [file, version] of [
      [lockfile(entry('4.6.8')), '4.6.7'],
      [lockfile(entry('4.6.7') + entry('4.6.7')), '4.6.7'],
      // A dot of the version is no wildcard.
      [lockfile(entry('4x6x7')), '4.6.7'],
      // Only the section of the packages counts.
      [lockfile('', entry('4.6.7')), '4.6.7'],
      [lockfile(entry('4.6.7')), '^4.6.7'],
      ['lockfileVersion: 9.0\n', '4.6.7'],
      [
        lockfile('  zod@4.6.7:\n    resolution: {integrity: sha1-abc=}\n\n'),
        '4.6.7',
      ],
    ] as const) {
      expect(() => zodOfLockfile(file, version)).toThrow();
    }
  });

  it('stops a tarball that names another zod or another plugin API', () => {
    expect(contextProblems(context())).toEqual([]);
    const product = context().product;
    const withDependencies = (
      dependencies: Readonly<Record<string, string>>,
    ): ImageContext =>
      context({
        product: {
          ...product,
          manifest: { ...product.manifest, dependencies },
        },
      });
    expect(
      contextProblems(
        withDependencies({
          '@ecclium/mcp-churchtools-plugin-api': '1.2.3',
          zod: '4.6.8',
        }),
      ),
    ).toEqual(['@ecclium/mcp-churchtools verlangt zod 4.6.8, der Kern 4.6.7.']);
    expect(
      contextProblems(
        withDependencies({
          '@ecclium/mcp-churchtools-plugin-api': '1.2.4',
          zod: '4.6.7',
          'left-pad': '1.3.0',
        }),
      ),
    ).toHaveLength(2);
    expect(
      contextProblems(
        context({
          pluginApi: {
            ...context().pluginApi,
            manifest: { name: 'other', version: '1.2.4' },
          },
        }),
      ),
    ).toEqual([
      'ecclium-mcp-churchtools-plugin-api-1.2.3.tgz heisst nicht @ecclium/mcp-churchtools-plugin-api.',
      'ecclium-mcp-churchtools-plugin-api-1.2.3.tgz hat nicht die Version 1.2.3.',
    ]);
  });
});

describe('the lockfile of the context', () => {
  it('names the tarballs as files and zod from the registry, in version 3', () => {
    const lock = imageLockfile(context()) as {
      lockfileVersion: number;
      packages: Record<string, Record<string, unknown>>;
    };
    expect(lock.lockfileVersion).toBe(3);
    expect(Object.keys(lock.packages)).toEqual([
      '',
      'node_modules/@ecclium/mcp-churchtools',
      'node_modules/@ecclium/mcp-churchtools-plugin-api',
      'node_modules/zod',
    ]);
    expect(lock.packages['']?.['dependencies']).toEqual(
      (imageManifest(context()) as { dependencies: unknown }).dependencies,
    );
    expect(lock.packages['node_modules/@ecclium/mcp-churchtools']).toEqual({
      version: '1.2.3',
      resolved: 'file:ecclium-mcp-churchtools-1.2.3.tgz',
      integrity: integrity('a'),
      license: 'Elastic-2.0',
      dependencies: {
        '@ecclium/mcp-churchtools-plugin-api': '1.2.3',
        zod: '4.6.7',
      },
      // As npm writes it, without ./
      bin: { ecclium: 'dist/bin.js' },
      engines: { node: '^24.15.0 || >=26.0.0' },
    });
    expect(
      lock.packages['node_modules/@ecclium/mcp-churchtools-plugin-api'],
    ).toEqual({
      version: '1.2.3',
      resolved: 'file:ecclium-mcp-churchtools-plugin-api-1.2.3.tgz',
      integrity: integrity('b'),
      license: 'Elastic-2.0',
      peerDependencies: { zod: '^4.6.5' },
    });
    expect(lock.packages['node_modules/zod']).toEqual({
      version: '4.6.7',
      resolved: 'https://registry.npmjs.org/zod/-/zod-4.6.7.tgz',
      integrity: integrity('c'),
    });
  });

  it('computes the integrity of a file as npm does', () => {
    // SHA-512 of no bytes.
    expect(integrityOf(new Uint8Array())).toBe(
      'sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==',
    );
  });

  it('reads the version of version.ts and nothing else', () => {
    expect(versionOf("export const version = '0.0.0';\n")).toBe('0.0.0');
    expect(() => versionOf("const version = '0.0.0';\n")).toThrow();
    expect(versionOf(text('packages/cli/src/version.ts'))).toMatch(/^\d/);
  });

  it('names the images without a registry, so that a push cannot reach one', () => {
    for (const name of Object.values(imageNames)) {
      expect(name).toMatch(/^ecclium-mcp-churchtools-(server|runner):dev$/);
    }
  });
});

describe('the Dockerfile', () => {
  const dockerfile = text('deploy/images/Dockerfile');
  // Joins the lines continued with a backslash.
  const lines = dockerfile.replace(/\\\n\s*/g, ' ').split('\n');
  const arrayAfter = (line: string, marker: string): string[] =>
    JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as string[];
  const entrypoint = arrayAfter(
    lines.find((line) => line.startsWith('ENTRYPOINT ')) ?? '',
    'ENTRYPOINT ',
  );
  const healthchecks = lines.filter((line) => line.startsWith('HEALTHCHECK '));

  it('pins the frontend and every image of a stage by its digest', () => {
    // BuildKit fetches the frontend of the syntax line as an image, too.
    expect(lines[0]).toMatch(
      /^# syntax=docker\/dockerfile:1@sha256:[0-9a-f]{64}$/,
    );
    const froms = lines.filter((line) => line.startsWith('FROM '));
    expect(froms).toHaveLength(4);
    for (const from of froms.filter((line) => !line.startsWith('FROM base '))) {
      expect(from).toMatch(/^FROM [^ ]+@sha256:[0-9a-f]{64} AS (build|base)$/);
    }
  });

  it('starts Node.js without the permission model, which refuses fsync (ADR 0038)', () => {
    expect(entrypoint).toEqual([
      '/nodejs/bin/node',
      '/app/node_modules/@ecclium/mcp-churchtools/dist/bin.js',
    ]);
    // Under --permission, Node.js refuses fsync on every descriptor, and
    // the tokens, the audit and the state are flushed with it.
    expect(dockerfile).not.toMatch(/"--permission"|"--allow-fs-/);
  });

  it('runs each healthcheck exactly as the entrypoint starts Node.js', () => {
    expect(healthchecks).toHaveLength(2);
    expect(healthchecks.map((line) => arrayAfter(line, ' CMD '))).toEqual([
      [...entrypoint, 'health', 'http'],
      [...entrypoint, 'health', 'runner'],
    ]);
  });

  it('gives each check more time than the probe needs and looks at the runner more often than its limit', () => {
    const milliseconds = (line: string, flag: string): number => {
      const value = new RegExp(`--${flag}=(\\d+)s `).exec(line)?.[1];
      return value === undefined ? Number.NaN : Number(value) * 1000;
    };
    const [server = '', runner = ''] = healthchecks;
    // The probe ends with its own verdict, 69 and a sentence, before
    // Docker stops it: the connection, then the head and the body of the
    // answer, each with its own limit.
    const probe = healthProbeLimits.connectMs + 2 * healthProbeLimits.answerMs;
    for (const line of [server, runner]) {
      expect(milliseconds(line, 'timeout')).toBeGreaterThan(probe);
      expect(milliseconds(line, 'start-period')).toBeGreaterThan(0);
      expect(line).toMatch(/ --retries=[1-9] /);
    }
    expect(milliseconds(runner, 'interval')).toBeLessThan(
      runnerHealthLimits.quietMs,
    );
  });

  it('runs as user 65532 and keeps the metrics file of the runner where the healthcheck reads it', () => {
    expect(lines).toContain('USER 65532:65532');
    expect(lines).toContain(
      'ENV ECCLIUM_RUNNER_METRICS_FILE=/data/metrics/runner.prom',
    );
    expect(lines).toContain('ENV SSL_CERT_FILE=');
  });
});
