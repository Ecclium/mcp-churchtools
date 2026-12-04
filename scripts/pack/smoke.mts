/**
 * Starts the packed product the way an install would, without network
 * (ADR 0075). Both unpacked packages go into a `node_modules` of their own,
 * zod is linked from the workspace, and the bundle answers:
 *
 * - `ecclium --version` with the version of the manifest;
 * - `ecclium config check` with a made-up address and token file;
 * - `ecclium stdio` with the toolset `docs`: `initialize` and a call of
 *   `ct_docs_search_api`, which reads the docs index beside the bundle;
 * - fd 2 stays blocking after loading the chunk of the first stage of the
 *   start over stdio, and turns non-blocking after the chunk of the other
 *   commands, which loads `node:util` (ADR 0054). The second case shows
 *   that the measurement can see a difference at all.
 *
 * Every child gets an environment of its own, without `NODE_OPTIONS`: the
 * network guard of the tests would load `node:process` and make every case
 * non-blocking (ADR 0052). The real install with npm in an empty container
 * needs the registry for zod and runs outside CI.
 *
 * @packageDocumentation
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { pluginApiName } from './bundle.mts';

/** What the smoke test needs. */
export interface SmokeOptions {
  /** The root of the workspace. */
  readonly root: string;
  /** A new, empty folder for the install, outside the workspace. It is removed at the end. */
  readonly installDir: string;
  /** The unpacked `package/` of the product. */
  readonly product: string;
  /** The unpacked `package/` of the plugin API. */
  readonly pluginApi: string;
  /** The folder of zod in the workspace. */
  readonly zod: string;
  /** The version the manifest names. */
  readonly version: string;
  /** The chunk of the first stage of the start over stdio. */
  readonly stdioChunk: string;
  /** The chunk of the other commands. */
  readonly mainChunk: string;
}

const timeout = 30_000;

/**
 * Runs the smoke test.
 *
 * @param options - Folders, version and chunks.
 * @returns One line per problem, empty when the bundle passed.
 */
export async function smokeProblems(
  options: SmokeOptions,
): Promise<readonly string[]> {
  try {
    return await smoke(options);
  } catch (error) {
    return [
      `Der Rauchtest brach ab: ${error instanceof Error ? error.message : String(error)}`,
    ];
  } finally {
    rmSync(options.installDir, { recursive: true, force: true });
  }
}

/**
 * The steps of the smoke test.
 *
 * @param options - Folders, version and chunks.
 * @returns One line per problem.
 */
async function smoke(options: SmokeOptions): Promise<readonly string[]> {
  const { installDir, version } = options;
  const modules = join(installDir, 'node_modules');
  const productDir = join(modules, '@ecclium', 'mcp-churchtools');
  mkdirSync(join(modules, '@ecclium'), { recursive: true });
  cpSync(options.product, productDir, { recursive: true });
  cpSync(options.pluginApi, join(modules, ...pluginApiName.split('/')), {
    recursive: true,
  });
  symlinkSync(options.zod, join(modules, 'zod'), 'dir');
  const bin = join(productDir, 'dist', 'bin.js');
  const tokenFile = join(installDir, 'token');
  // A made-up token: no command here asks ChurchTools.
  writeFileSync(tokenFile, 'smoke-test-token-not-for-any-instance\n', {
    mode: 0o600,
  });
  const environment = {
    ECCLIUM_CHURCHTOOLS_URL: 'https://example.church.tools',
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenFile,
  };
  const problems: string[] = [];

  const versionRun = spawnSync(process.execPath, [bin, '--version'], {
    env: {},
    encoding: 'utf8',
    timeout,
  });
  if (versionRun.status !== 0 || versionRun.stdout !== `${version}\n`) {
    problems.push('ecclium --version nennt nicht die Version des Manifests.');
  }

  const check = spawnSync(process.execPath, [bin, 'config', 'check'], {
    env: environment,
    encoding: 'utf8',
    timeout,
  });
  if (check.status !== 0) {
    problems.push(
      `ecclium config check endet mit ${String(check.status)} statt 0.`,
    );
  }

  if (
    !(await docsCallWorks(bin, { ...environment, ECCLIUM_TOOLSETS: 'docs' }))
  ) {
    problems.push(
      'ecclium stdio beantwortet ct_docs_search_api nicht mit Treffern aus dem Doku-Index.',
    );
  }

  const fixture = join(
    options.root,
    'tests',
    'fixtures',
    'blocking',
    'write.mts',
  );
  const dist = join(productDir, 'dist');
  const stdio = await measure(fixture, join(dist, options.stdioChunk));
  if (stdio !== 0) {
    problems.push(
      `fd 2 blockiert nach dem Chunk des Starts über stdio nicht (${String(stdio)} EAGAIN).`,
    );
  }
  const main = await measure(fixture, join(dist, options.mainChunk));
  if (main === 0) {
    problems.push(
      'Die Messung von fd 2 sieht auch nach dem Chunk mit node:util keinen Unterschied.',
    );
  }
  return problems;
}

/**
 * Starts `ecclium stdio`, sends `initialize` and a call of
 * `ct_docs_search_api`, and tells whether the answer holds a hit.
 *
 * @param bin - The `dist/bin.js` of the installed product.
 * @param env - The whole environment of the child.
 * @returns Whether the call answered with hits from the docs index.
 */
function docsCallWorks(
  bin: string,
  env: Readonly<Record<string, string>>,
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'stdio'], {
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, timeout);
    // A child that ends before it answers has failed; resolving twice is
    // harmless.
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(false);
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text: string) => {
      out += text;
      for (const line of out.split('\n')) {
        let message: { readonly id?: unknown; readonly result?: unknown };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          continue;
        }
        if (message.id !== 2) continue;
        clearTimeout(timer);
        child.kill();
        const result = JSON.stringify(message.result ?? null);
        resolve(
          !result.includes('"isError":true') && result.includes('operationId'),
        );
        return;
      }
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    const send = (message: object): void => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'pack-smoke', version: '1' },
      },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'ct_docs_search_api', arguments: { query: 'person' } },
    });
  });
}

/**
 * Loads a module in a child that then writes 4 MiB to fd 2 while nobody
 * reads it for a second, and gives the number of writes that failed with
 * EAGAIN, as tests/blocking-descriptors.test.mts does.
 *
 * @param fixture - The script that loads the module and writes.
 * @param target - The module to load first.
 * @returns The number of writes that failed with EAGAIN.
 */
function measure(fixture: string, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fixture, pathToFileURL(target).href],
      { env: {}, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    child.stderr.pause();
    const watchdog = setTimeout(() => {
      child.kill();
      reject(new Error('Die Messung von fd 2 endete nicht.'));
    }, timeout);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      child.stderr.on('data', () => undefined);
      child.stderr.resume();
    };
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text: string) => {
      const ready = !out.includes('ready\n');
      out += text;
      if (ready && out.includes('ready\n')) setTimeout(release, 1000);
    });
    child.on('exit', release);
    child.on('error', reject);
    child.stdout.on('end', () => {
      clearTimeout(watchdog);
      try {
        const line = out.trim().split('\n').at(-1) ?? '';
        resolve((JSON.parse(line) as { readonly again: number }).again);
      } catch {
        reject(new Error('Die Messung von fd 2 gab kein Ergebnis.'));
      }
    });
  });
}
