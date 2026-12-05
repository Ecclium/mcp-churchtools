import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { HealthProbe } from '@ecclium/mcp-churchtools-core/http';
import {
  renderRunnerMetrics,
  type RoutineMetrics,
} from '@ecclium/mcp-churchtools-runner';
import { afterEach, describe, expect, it } from 'vitest';

import { maxWaitMs } from '../runner/daemon.js';
import { maxMetricsBytes } from '../runner/metrics-file.js';
import { exitCodes } from '../exit-codes.js';
import type { Output } from '../output/index.js';
import {
  type HealthFiles,
  type HealthOptions,
  runHealth,
  runnerHealthLimits,
} from './health.js';
import {
  healthTexts,
  httpStatusText,
  runnerHealthyText,
  runnerStaleText,
} from './texts.js';

// `ecclium health` (ADR 0038): the check behind the healthcheck of the
// images, against a server on the loopback address that the test plays
// (ADR 0052) and metrics files in a private folder of its own.

interface Captured {
  readonly code: number;
  readonly stdout: string[];
  readonly stderr: string[];
}

const check = async (
  options: Omit<HealthOptions, 'output'>,
): Promise<Captured> => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const output: Output = Object.freeze({
    stdout: (line: string) => {
      stdout.push(line);
      return true;
    },
    stderr: (line: string) => {
      stderr.push(line);
      return true;
    },
  });
  const code = await runHealth({ ...options, output });
  return { code, stdout, stderr };
};

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe('ecclium health http', () => {
  const answering =
    (result: HealthProbe) =>
    (asked: unknown[]) =>
    (options: unknown): Promise<HealthProbe> => {
      asked.push(options);
      return Promise.resolve(result);
    };

  it('is healthy with 200 and asks where the configuration says', async () => {
    const asked: unknown[] = [];
    const result = await check({
      environment: {
        ECCLIUM_HTTP_ADDRESS: '0.0.0.0',
        ECCLIUM_HTTP_PORT: '9000',
        ECCLIUM_ALLOWED_HOSTS: 'mcp.example.org,other.example.org',
      },
      kind: 'http',
      probe: answering({ healthy: true })(asked),
    });
    expect(result).toEqual({
      code: exitCodes.ok,
      stdout: [healthTexts.http_healthy],
      stderr: [],
    });
    expect(asked).toEqual([
      { address: '127.0.0.1', port: 9000, host: 'mcp.example.org' },
    ]);
  });

  it.each([
    [
      { healthy: false, reason: 'no_connection' },
      healthTexts.http_no_connection,
    ],
    [{ healthy: false, reason: 'no_answer' }, healthTexts.http_no_answer],
    [{ healthy: false, reason: 'status', status: 403 }, httpStatusText(403)],
  ] as const)('is not healthy with %j and says why', async (probe, text) => {
    const result = await check({
      environment: {},
      kind: 'http',
      probe: answering(probe)([]),
    });
    expect(result).toEqual({
      code: exitCodes.unavailable,
      stdout: [],
      stderr: [text],
    });
  });

  it('checks nothing with an invalid configuration', async () => {
    const asked: unknown[] = [];
    const result = await check({
      environment: { ECCLIUM_HTTP_PORT: 'eighty', ECCLIUM_UNKNOWN: 'x' },
      kind: 'http',
      probe: answering({ healthy: true })(asked),
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toEqual([]);
    expect(result.stderr[0]).toBe('Die Konfiguration hat 2 Probleme:');
    expect(result.stderr.at(-1)).toBe(healthTexts.config_invalid);
    expect(asked).toEqual([]);
  });

  it('asks with the check of core when no other is given', async () => {
    // Nobody listens on port 1 of loopback, so the connection is refused at
    // once; the check of core itself is tested in core/http.
    const result = await check({
      environment: { ECCLIUM_HTTP_PORT: '1' },
      kind: 'http',
    });
    expect(result).toEqual({
      code: exitCodes.unavailable,
      stdout: [],
      stderr: [healthTexts.http_no_connection],
    });
  });
});

describe('ecclium health runner', () => {
  const start = Date.UTC(2026, 11, 5, 8, 0);
  const minute = 60_000;

  const routines = (count: number): RoutineMetrics[] =>
    Array.from({ length: count }, (_, index) => ({
      routineId: `routine-${String(index)}`,
      nextRun: start + 3_600_000,
    }));

  // A private folder with the metrics file, as the runner prepares them.
  const metricsFile = (text: string, folderMode = 0o700): string => {
    const base = mkdtempSync(join(tmpdir(), 'ecclium-health-'));
    cleanups.push(() => {
      rmSync(base, { recursive: true, force: true });
    });
    const folder = join(base, 'metrics');
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, folderMode);
    const path = join(folder, 'runner.prom');
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };

  const modifiedOf = (path: string): number => statSync(path).mtimeMs;

  it('needs the path of the metrics file', async () => {
    const result = await check({ environment: {}, kind: 'runner' });
    expect(result).toEqual({
      code: exitCodes.invalidConfig,
      stdout: [],
      stderr: [healthTexts.runner_unset],
    });
  });

  it('is healthy within 20 minutes plus 30 for each routine, and not after', async () => {
    const path = metricsFile(renderRunnerMetrics({ routines: routines(2) }));
    const written = modifiedOf(path);
    const limit = 20 + 2 * 30;
    const at = async (ms: number) =>
      check({
        environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
        kind: 'runner',
        now: () => written + ms,
      });
    expect(await at(3 * minute)).toEqual({
      code: exitCodes.ok,
      stdout: [runnerHealthyText(3, limit)],
      stderr: [],
    });
    expect((await at(limit * minute)).code).toBe(exitCodes.ok);
    expect(await at(limit * minute + 1)).toEqual({
      code: exitCodes.unavailable,
      stdout: [],
      stderr: [runnerStaleText(limit, limit)],
    });
  });

  it('reads the clock itself without a replacement', async () => {
    // The limit is at least 20 minutes, far beyond the time of the test.
    const path = metricsFile(renderRunnerMetrics({ routines: routines(1) }));
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
    });
    expect(result).toEqual({
      code: exitCodes.ok,
      stdout: [runnerHealthyText(0, 50)],
      stderr: [],
    });
  });

  it('ends with 78 for a path of the metrics file that is not absolute', async () => {
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: 'metrics/runner.prom' },
      kind: 'runner',
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toEqual([]);
    expect(result.stderr.at(-1)).toBe(healthTexts.config_invalid);
    expect(result.stderr.join('\n')).toContain('ECCLIUM_RUNNER_METRICS_FILE');
  });

  it('gives no time to a routine that does not start', async () => {
    const path = metricsFile(
      renderRunnerMetrics({
        // In the order of their IDs, as the runner writes them.
        routines: [
          {
            routineId: 'ohne-modell',
            lastStatus: 'refused',
            code: 'run_model_unknown',
          },
          ...routines(1),
        ],
      }),
    );
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
      now: () => modifiedOf(path) + 51 * minute,
    });
    expect(result.stderr).toEqual([runnerStaleText(51, 50)]);
  });

  it('allows 20 minutes for a file without routines', async () => {
    const path = metricsFile(renderRunnerMetrics({ routines: [] }));
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
      now: () => modifiedOf(path) + 21 * minute,
    });
    expect(result.stderr).toEqual([runnerStaleText(21, 20)]);
  });

  it('counts a time in the future as now', async () => {
    const path = metricsFile(renderRunnerMetrics({ routines: routines(1) }));
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
      now: () => modifiedOf(path) - 5 * minute,
    });
    expect(result.stdout).toEqual([runnerHealthyText(0, 50)]);
  });

  it('is not healthy without the file', async () => {
    const path = metricsFile('');
    rmSync(path);
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
    });
    expect(result).toEqual({
      code: exitCodes.unavailable,
      stdout: [],
      stderr: [healthTexts.runner_missing],
    });
  });

  it.each([
    ['a file the runner did not write', 'ecclium_runner_up 1\n', 0o700],
    ['a folder others may enter', renderRunnerMetrics({ routines: [] }), 0o755],
  ])('is not healthy for %s', async (_, text, mode) => {
    const path = metricsFile(text, mode);
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
    });
    expect(result).toEqual({
      code: exitCodes.unavailable,
      stdout: [],
      stderr: [healthTexts.runner_unreadable],
    });
  });

  it('is not healthy for a link in the place of the file or a file too large', async () => {
    const real = metricsFile(renderRunnerMetrics({ routines: [] }));
    const link = join(real, '..', 'link.prom');
    symlinkSync(real, link);
    const large = metricsFile('');
    writeFileSync(large, '#'.repeat(maxMetricsBytes + 1));
    for (const path of [link, large]) {
      const result = await check({
        environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
        kind: 'runner',
      });
      expect(result).toEqual({
        code: exitCodes.unavailable,
        stdout: [],
        stderr: [healthTexts.runner_unreadable],
      });
    }
  });

  it('is not healthy for bytes that are no UTF-8', async () => {
    const path = metricsFile('');
    writeFileSync(path, new Uint8Array([0xff, 0x0a]));
    const result = await check({
      environment: { ECCLIUM_RUNNER_METRICS_FILE: path },
      kind: 'runner',
    });
    expect(result.stderr).toEqual([healthTexts.runner_unreadable]);
  });

  it('judges the file it read, not a link or one that vanished', async () => {
    const text = new TextEncoder().encode(
      renderRunnerMetrics({ routines: [] }),
    );
    const files = (lstat: HealthFiles['lstat']): HealthFiles =>
      Object.freeze({ read: () => text, lstat });
    for (const lstat of [
      () => ({ isFile: () => false, mtimeMs: start }),
      () => {
        throw Object.assign(new Error('/data/metrics/runner.prom'), {
          code: 'ENOENT',
        });
      },
    ]) {
      const result = await check({
        environment: {
          ECCLIUM_RUNNER_METRICS_FILE: '/data/metrics/runner.prom',
        },
        kind: 'runner',
        files: files(lstat),
        now: () => start,
      });
      expect(result.stderr).toEqual([healthTexts.runner_unreadable]);
      expect(result.stderr.join('')).not.toContain('/data');
    }
  });

  it('keeps its limits on the wait of the daemon and the lock of a run', () => {
    // The daemon looks at least every 15 minutes; the check gives room.
    expect(runnerHealthLimits.quietMs).toBeGreaterThan(maxWaitMs);
    expect(runnerHealthLimits.perRoutineMs).toBe(30 * minute);
    expect(Object.isFrozen(runnerHealthLimits)).toBe(true);
  });
});
