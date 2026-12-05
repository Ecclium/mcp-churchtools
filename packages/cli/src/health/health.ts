/**
 * `ecclium health http` and `ecclium health runner` (ADR 0038): the check
 * behind the healthcheck of the images, which Docker runs in the
 * container every few seconds. It needs neither ChurchTools nor a token
 * and writes nothing.
 *
 * `http` asks the server over HTTP in the same container once for
 * `/healthz`, as `core/http` does it: healthy is 200.
 *
 * `runner` reads the metrics file of the runner. The daemon writes it at
 * its start and after every pass, and it looks at its routines at least
 * every 15 minutes, while a run of a routine takes at most 30 minutes. So
 * a file older than 20 minutes plus 30 minutes for each routine it names
 * that starts comes from a daemon that hangs or no longer runs.
 *
 * Its exit code follows sysexits, not the 1 of Docker, which the command
 * line keeps for a crash of Node.js: 0 when healthy, 69 when not, 78 for
 * an invalid configuration. Docker counts every code but 0 as a failed
 * check.
 *
 * @packageDocumentation
 */
import { lstatSync } from 'node:fs';

import {
  type HealthKind,
  loadHealthConfig,
} from '@ecclium/mcp-churchtools-core';
import {
  readPrivateFile,
  routineLockLimits,
} from '@ecclium/mcp-churchtools-core/composition';
import {
  type HealthProbe,
  type HealthProbeOptions,
  probeHealth,
} from '@ecclium/mcp-churchtools-core/http';
import { readRunnerMetrics } from '@ecclium/mcp-churchtools-runner';

import { problemLines } from '../commands/audit-texts.js';
import { type ExitCode, exitCodes } from '../exit-codes.js';
import type { Output } from '../output/index.js';
import { maxMetricsBytes, metricsFolderOf } from '../runner/metrics-file.js';
import {
  healthTexts,
  httpStatusText,
  runnerHealthyText,
  runnerStaleText,
} from './texts.js';

/** What the check of the runner learns about the metrics file. */
export interface MetricsFileStats {
  isFile(): boolean;
  /** When it was last written, in milliseconds since the Unix epoch. */
  readonly mtimeMs: number;
}

/** The file functions of the check of the runner, for tests. */
export interface HealthFiles {
  /** Reads a private file whole, as the runner reads its last file. */
  readonly read: (
    folder: string,
    name: string,
    maxBytes: number,
  ) => Uint8Array | undefined;
  /** The state of the file at the path, without following a link. */
  readonly lstat: (path: string) => MetricsFileStats;
}

const nodeHealthFiles: HealthFiles = Object.freeze({
  read: (folder: string, name: string, maxBytes: number) =>
    readPrivateFile(folder, name, maxBytes),
  lstat: (path: string) => lstatSync(path),
});

/**
 * The limits of the check of the runner. `quietMs`: the longest wait of
 * the daemon between two passes, 15 minutes, with room for the ping and a
 * slow disk. `perRoutineMs`: the longest run of one routine, the limit of
 * its lock.
 */
export const runnerHealthLimits = Object.freeze({
  quietMs: 20 * 60_000,
  perRoutineMs: routineLockLimits.maxRunMs,
});

/** Options of {@link runHealth}. */
export interface HealthOptions {
  /** The copy of the environment, as the command line took it over. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** Which process to check. */
  readonly kind: HealthKind;
  readonly output: Output;
  /** Replaces the check of the server, for tests. */
  readonly probe?: (options: HealthProbeOptions) => Promise<HealthProbe>;
  /** Replaces the file functions, for tests. */
  readonly files?: HealthFiles;
  /** Replaces the clock, in milliseconds since the Unix epoch, for tests. */
  readonly now?: () => number;
}

const minutesOf = (ms: number): number => Math.floor(ms / 60_000);

// The verdict on the metrics file at the path: 0 with a line for stdout,
// or 69 with a line for stderr.
const checkMetricsFile = (
  path: string,
  files: HealthFiles,
  now: number,
): { readonly code: ExitCode; readonly line: string } => {
  const unhealthy = (line: string) =>
    ({ code: exitCodes.unavailable, line }) as const;
  const name = path.slice(path.lastIndexOf('/') + 1);
  let text: string;
  let modifiedMs: number;
  try {
    const bytes = files.read(metricsFolderOf(path), name, maxMetricsBytes);
    if (bytes === undefined) return unhealthy(healthTexts.runner_missing);
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // After the read, so that a file the checks refused is never looked at
    // further. A file replaced in between is newer, never older.
    const stats = files.lstat(path);
    if (!stats.isFile()) return unhealthy(healthTexts.runner_unreadable);
    modifiedMs = stats.mtimeMs;
  } catch {
    // The error is never looked at: it could name the path.
    return unhealthy(healthTexts.runner_unreadable);
  }
  const metrics = readRunnerMetrics(text);
  if (metrics === undefined) return unhealthy(healthTexts.runner_unreadable);
  // A routine that does not start never runs, so it adds no time.
  const running = metrics.routines.filter(
    (routine) => routine.lastStatus !== 'refused',
  ).length;
  const limitMs =
    runnerHealthLimits.quietMs + running * runnerHealthLimits.perRoutineMs;
  // A time in the future, after the clock went back, counts as now.
  const ageMs = Math.max(0, now - modifiedMs);
  const minutes = minutesOf(ageMs);
  const limit = minutesOf(limitMs);
  return ageMs <= limitMs
    ? { code: exitCodes.ok, line: runnerHealthyText(minutes, limit) }
    : unhealthy(runnerStaleText(minutes, limit));
};

/**
 * Checks the server over HTTP or the runner once.
 *
 * @param options - Environment, kind, output and replacements for tests.
 * @returns 0, 69 or 78, see above.
 * @throws {TypeError} Only for an internal error; the command line turns
 *   it into one.
 * @example
 * ```ts
 * process.exitCode = await runHealth({ environment, kind: 'http', output });
 * ```
 */
export async function runHealth(options: HealthOptions): Promise<ExitCode> {
  const { output } = options;
  const loaded = loadHealthConfig({
    environment: options.environment,
    kind: options.kind,
  });
  if (!loaded.ok) {
    for (const line of problemLines(loaded.problems, loaded.omittedProblems)) {
      output.stderr(line);
    }
    output.stderr(healthTexts.config_invalid);
    return exitCodes.invalidConfig;
  }
  const { config } = loaded;
  if (config.kind === 'runner') {
    if (config.metricsFile === undefined) {
      output.stderr(healthTexts.runner_unset);
      return exitCodes.invalidConfig;
    }
    const verdict = checkMetricsFile(
      config.metricsFile,
      options.files ?? nodeHealthFiles,
      (options.now ?? Date.now)(),
    );
    if (verdict.code === exitCodes.ok) output.stdout(verdict.line);
    else output.stderr(verdict.line);
    return verdict.code;
  }
  const probe = await (options.probe ?? probeHealth)({
    address: config.address,
    port: config.port,
    host: config.host,
  });
  if (probe.healthy) {
    output.stdout(healthTexts.http_healthy);
    return exitCodes.ok;
  }
  output.stderr(
    probe.reason === 'status'
      ? httpStatusText(probe.status)
      : healthTexts[`http_${probe.reason}`],
  );
  return exitCodes.unavailable;
}
