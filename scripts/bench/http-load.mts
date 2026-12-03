/**
 * The measurement of the server over HTTP under load (ADR 0073): whether
 * the synchronous accesses to the audit file, the store of quotas and the
 * file of the tokens hold up the event loop while 20 clients call at once.
 *
 *   pnpm build
 *   node scripts/bench/http-load.mts > bench.log
 *
 * The script starts `ecclium serve-http` from the built package in its own
 * main thread: with the double of ChurchTools from `testkit`, which answers
 * after a fixed wait, with the real binding on 127.0.0.1 and a port the
 * system picks, and with the real audit file, store of quotas, file of the
 * tokens and policy in a temporary folder that it removes at the end. The
 * log of the server goes into a file in that folder, written as the server
 * writes to stderr. The clients run in a worker thread (`clients.mts`), so
 * that the histogram of `perf_hooks` sees only the event loop of the
 * server. Each client has a token of its own.
 *
 * The phases (`stats.mts`): `ruhe` without clients, `takt` under the
 * throttle to ChurchTools, `grenze` with every token at the default rate
 * limit of 120 requests per minute, which decides, and `dauerlast` without
 * a pause. The start raises the rate limit to 10'000 requests per minute,
 * which only `dauerlast` uses, the throttle to ChurchTools to 500 per
 * minute and the read budget to 1'000 a day.
 *
 * Afterwards it checks the chains of the audit files against the anchors
 * in the log, that the store counted every call and that the counters of
 * `/metrics` match the answers of the clients. It writes JSON with German
 * keys to stdout: numbers, fixed words, the version of Node.js and the
 * platform, never a token, a path or a host. It ends with 0 when the 99th
 * percentile of the delay of the event loop in `grenze` stays at or under
 * 100 ms and every check holds, 1 otherwise, 64 for wrong arguments and 70
 * when the build is missing or the run failed.
 *
 * @packageDocumentation
 */
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync,
  writeSync as fsWriteSync,
} from 'node:fs';
import { arch, availableParallelism, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type EventLoopUtilization,
  monitorEventLoopDelay,
  performance,
} from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

import type { CallRecord, ClientsData, ClientsMessage } from './clients.mts';
import {
  difference,
  loopSummary,
  type LoopSummary,
  parseBenchArgs,
  type Phase,
  phasesOf,
  resolutionMs,
  type Summary,
  summarize,
  thresholdMs,
  toolCallsOf,
  verdictOf,
} from './stats.mts';

type Json = Readonly<Record<string, unknown>>;

/** The limits of the start, raised where the comment of the file says. */
const limits = Object.freeze({
  anfragenJeMinuteUndToken: 10_000,
  churchToolsJeMinute: 500,
  lesebudgetJeTag: 1000,
});

/** What one phase gives. */
interface PhaseResult {
  readonly name: Phase['name'];
  readonly dauerS: number;
  readonly aufrufe: number;
  readonly aufrufeJeSekunde: number;
  readonly client: {
    readonly ok: Summary;
    readonly fehler: Summary;
    readonly andere: Readonly<Record<string, number>>;
  };
  readonly server: {
    readonly ergebnisse: Readonly<Record<string, number>>;
    readonly dauer: Readonly<Record<string, Summary>>;
  };
  readonly eventLoop: LoopSummary;
  readonly auslastung: number;
}

// A folder only the user of the process reads.
const privateDir = (path: string): string => {
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
};
const privateFile = (path: string, text: string): string => {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
};

const hundredth = (value: number): number => Math.round(value * 100) / 100;

// The modules of the built package and of the workspace, loaded here so
// that a missing build ends with a sentence instead of a stack.
const loadBuilt = async () => {
  const [serve, output, verify, server, testkit, core] = await Promise.all([
    import('../../packages/cli/dist/serve-http/serve.js'),
    import('../../packages/cli/dist/output/index.js'),
    import('../../packages/cli/dist/commands/audit-verify.js'),
    import('@ecclium/mcp-churchtools-server/http'),
    import('@ecclium/mcp-churchtools-testkit'),
    import('@ecclium/mcp-churchtools-core'),
  ]);
  return { serve, output, verify, server, testkit, core };
};
type Built = Awaited<ReturnType<typeof loadBuilt>>;

// The calls of tools per result from /metrics of the server.
const readMetrics = async (port: number): Promise<Record<string, number>> => {
  const response = await fetch(`http://127.0.0.1:${String(port)}/metrics`);
  return toolCallsOf(await response.text());
};

// The lines of the calls in the audit files, in the order of the files.
const auditLines = (stateDir: string): readonly Json[] => {
  const folder = join(stateDir, 'audit');
  return readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) =>
      readFileSync(join(folder, name), 'utf8')
        .split('\n')
        .filter((line) => line !== ''),
    )
    .map((line) => JSON.parse(line) as Json)
    .filter((line) => line['type'] === 'tool_call');
};

// Every count of the read budget in every file of the store.
const countedReads = (stateDir: string): number => {
  const folder = join(stateDir, 'quota');
  let total = 0;
  for (const name of readdirSync(folder)) {
    if (!/^default-\d{4}-\d{2}-\d{2}\.json$/v.test(name)) continue;
    const file = JSON.parse(readFileSync(join(folder, name), 'utf8')) as {
      readonly counts?: Readonly<
        Record<string, Readonly<Record<string, number>>>
      >;
    };
    for (const entry of Object.values(file.counts ?? {})) {
      total += entry['special_reads'] ?? 0;
    }
  }
  return total;
};

// One phase with clients: the worker starts, the histogram begins anew
// once it is ready, and ends when the worker reports its calls.
const runClients = async (
  data: ClientsData,
): Promise<{
  readonly calls: readonly CallRecord[];
  readonly startedAt: number;
  readonly endedAt: number;
  readonly loop: LoopSummary;
  readonly utilization: EventLoopUtilization;
}> => {
  const worker = new Worker(new URL('./clients.mts', import.meta.url), {
    workerData: data,
  });
  try {
    const histogram = monitorEventLoopDelay({ resolution: resolutionMs });
    let startedAt = 0;
    let before: EventLoopUtilization | undefined;
    const calls = await new Promise<readonly CallRecord[]>(
      (resolve, reject) => {
        worker.on('error', reject);
        // A worker that ends without its report would leave the run waiting.
        worker.on('exit', () => {
          reject(new Error('Der Worker endete ohne Bericht.'));
        });
        worker.on('message', (message: ClientsMessage) => {
          if (message.type === 'bereit') {
            histogram.enable();
            before = performance.eventLoopUtilization();
            startedAt = Date.now();
            worker.postMessage('los');
          } else {
            resolve(message.calls);
          }
        });
      },
    );
    const endedAt = Date.now();
    histogram.disable();
    const utilization = performance.eventLoopUtilization(before);
    return {
      calls,
      startedAt,
      endedAt,
      loop: loopSummary(histogram),
      utilization,
    };
  } finally {
    await worker.terminate();
  }
};

// The phase without clients, as the line the others are read against.
const runIdle = async (
  durationMs: number,
): Promise<{
  readonly startedAt: number;
  readonly endedAt: number;
  readonly loop: LoopSummary;
  readonly utilization: EventLoopUtilization;
}> => {
  const histogram = monitorEventLoopDelay({ resolution: resolutionMs });
  histogram.enable();
  const before = performance.eventLoopUtilization();
  const startedAt = Date.now();
  await sleep(durationMs);
  const endedAt = Date.now();
  histogram.disable();
  return {
    startedAt,
    endedAt,
    loop: loopSummary(histogram),
    utilization: performance.eventLoopUtilization(before),
  };
};

// The durations of the audit lines of a phase, per result.
const serverDurations = (
  lines: readonly Json[],
  startedAt: number,
  endedAt: number,
): Record<string, Summary> => {
  const byResult = new Map<string, number[]>();
  for (const line of lines) {
    const at = Date.parse(String(line['ts']));
    if (at < startedAt || at > endedAt) continue;
    const result =
      typeof line['errorCode'] === 'string'
        ? line['errorCode']
        : String(line['outcome']);
    const list = byResult.get(result) ?? [];
    list.push(Number(line['durationMs']));
    byResult.set(result, list);
  }
  return Object.fromEntries(
    [...byResult].map(([result, values]) => [result, summarize(values)]),
  );
};

// The start of the server over the files of a temporary installation, and
// the phases against it.
const measure = async (
  built: Built,
  phaseList: ReturnType<typeof phasesOf>,
  clients: number,
  delayMs: number,
  base: string,
): Promise<{
  readonly phases: readonly PhaseResult[];
  readonly checks: Readonly<Record<string, string>>;
  readonly fileSystem: string;
}> => {
  const { serve, output, verify, server, testkit, core } = built;
  const folder = privateDir(join(base, 'files'));
  const stateDir = privateDir(join(base, 'state'));
  const names = Array.from(
    { length: clients },
    (_, index) => `client-${String(index + 1).padStart(2, '0')}`,
  );
  const tokens = names.map(() => core.createBearerToken());
  const today = new Date().toISOString().slice(0, 10);
  // Valid for a month, so that a run over midnight keeps its tokens. The
  // counters of the earlier day go at the first count of the new one, so
  // the check of the read budget compares nothing after a change of day.
  const until = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const environment = {
    ECCLIUM_CHURCHTOOLS_URL: testkit.doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: privateFile(
      join(folder, 'ct-token'),
      `${randomBytes(24).toString('hex')}\n`,
    ),
    ECCLIUM_STATE_DIR: stateDir,
    ECCLIUM_HTTP_TOKENS_FILE: privateFile(
      join(folder, 'http-tokens.yaml'),
      core.serializeBearerTokens(
        names.map((name, index) => ({
          name,
          sha256: core.hashBearerToken(tokens[index] ?? ''),
          scopes: ['read'] as const,
          createdAt: today,
          expiresAt: until,
        })),
      ),
    ),
    ECCLIUM_TOOLSETS: 'persons',
    // JSON is YAML, so the loader of the policy reads it as it is.
    ECCLIUM_POLICY_FILE: privateFile(
      join(folder, 'policy.json'),
      JSON.stringify({
        schema: 'policy.v1',
        interactive: { readBudgetPerDay: limits.lesebudgetJeTag },
      }),
    ),
    ECCLIUM_HTTP_REQUESTS_PER_MINUTE: String(limits.anfragenJeMinuteUndToken),
    ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE: String(limits.churchToolsJeMinute),
    // Any port for the loader; the binding below takes one of the system.
    ECCLIUM_HTTP_METRICS_PORT: '9464',
  };
  const logPath = join(folder, 'server.log');
  const logFd = openSync(logPath, 'a', 0o600);
  const writeSync = (
    _fd: number,
    buffer: Uint8Array,
    offset?: number,
    length?: number,
  ): number =>
    fsWriteSync(
      logFd,
      buffer,
      offset ?? 0,
      length ?? buffer.length - (offset ?? 0),
    );
  const signals = new Map<string, () => void>();
  let listener: Awaited<ReturnType<typeof server.listenHttp>> | undefined;
  let ready: () => void = () => undefined;
  const listening = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const doubles: { close(): Promise<void> }[] = [];
  const run = serve.runServeHttp({
    environment,
    execArgv: [],
    output: output.createOutput({ writeSync }),
    writeSync,
    host: {
      onSignal: (signal, listen) => {
        signals.set(signal, listen);
        return () => {
          signals.delete(signal);
        };
      },
      // A fault of the server writes its fixed line into the log and ends
      // the run with a fixed sentence, without a stack and its paths.
      onFault: (listen) => {
        const exception = (error: unknown): void => {
          listen('exception', error);
        };
        const rejection = (reason: unknown): void => {
          listen('rejection', reason);
        };
        process.on('uncaughtException', exception);
        process.on('unhandledRejection', rejection);
        return () => {
          process.off('uncaughtException', exception);
          process.off('unhandledRejection', rejection);
        };
      },
      // The server ends the process after a fault with 70, and after its
      // deadline of closing with the code of the signal.
      exit: (exitCode) => {
        process.stderr.write(
          exitCode === 70
            ? 'Abbruch: Der Server meldete einen Fehler.\n'
            : 'Abbruch: Der Server schloss nicht rechtzeitig.\n',
        );
        process.exit(70);
      },
    },
    createTransport: (settings) => {
      const double = testkit.createChurchToolsDouble({
        token: settings.token,
        origin: settings.origin,
        logger: settings.logger,
      });
      const personPath = /^\/api\/persons\/(\d+)$/v;
      double
        .intercept({
          path: (path: string) => personPath.test(path.split('?')[0] ?? ''),
          method: 'GET',
        })
        .reply((opts) => {
          const id = Number(
            personPath.exec(opts.path.split('?')[0] ?? '')?.[1],
          );
          return {
            statusCode: 200,
            data: JSON.stringify({
              data: {
                id,
                firstName: 'Person',
                lastName: `P${String(id)}`,
                isArchived: false,
              },
            }),
            responseOptions: {
              headers: { 'content-type': 'application/json' },
            },
          };
        })
        .delay(delayMs)
        .persist();
      doubles.push(double);
      return double.transport;
    },
    listen: async (settings) => {
      listener = await server.listenHttp({
        ...settings,
        port: 0,
        ...(settings.metricsPort === undefined ? {} : { metricsPort: 0 }),
      });
      ready();
      return listener;
    },
  });
  // Stops the server once, whatever happened before, so that no listener
  // keeps the process alive after a failed phase.
  const stop = async (): Promise<number | undefined> => {
    signals.get('SIGTERM')?.();
    try {
      // unref, so that the wait itself never holds the process.
      return await Promise.race([
        run,
        sleep(20_000, undefined, { ref: false }),
      ]);
    } catch {
      return undefined;
    } finally {
      // The transport closed its double with the server already.
      await Promise.all(
        doubles.map((double) => double.close().catch(() => undefined)),
      );
      closeSync(logFd);
    }
  };

  const results: {
    readonly phase: Phase;
    readonly calls: readonly CallRecord[];
    readonly startedAt: number;
    readonly endedAt: number;
    readonly loop: LoopSummary;
    readonly utilization: EventLoopUtilization;
    readonly metrics: Readonly<Record<string, number>>;
  }[] = [];
  let code: number | undefined;
  try {
    const started = await Promise.race([
      listening.then(() => 'bereit' as const),
      run,
    ]);
    const port = listener?.port;
    const metricsPort = listener?.metrics?.port;
    if (
      started !== 'bereit' ||
      port === undefined ||
      metricsPort === undefined
    ) {
      throw new Error(`Der Server startete nicht (${String(started)}).`);
    }
    for (const phase of phaseList) {
      if (phase.kind === 'idle') {
        results.push({
          phase,
          calls: [],
          metrics: {},
          ...(await runIdle(phase.durationMs)),
        });
        continue;
      }
      const before = await readMetrics(metricsPort);
      const measured = await runClients({ port, tokens, phase });
      const after = await readMetrics(metricsPort);
      results.push({ phase, metrics: difference(before, after), ...measured });
    }
  } finally {
    code = await stop();
  }
  const sameDay = new Date().toISOString().slice(0, 10) === today;

  // The chains against the anchors of the log, as `ecclium audit verify`.
  const verified: string[] = [];
  const verifyCode = verify.verifyAudit({
    environment: { ECCLIUM_STATE_DIR: stateDir },
    logs: [logPath],
    output: output.createOutput({
      writeSync: (fd, buffer, offset, length) => {
        verified.push(
          Buffer.from(buffer)
            .subarray(offset, offset + length)
            .toString('utf8'),
        );
        return length;
      },
    }),
  });
  const lines = auditLines(stateDir);
  const answered = results.flatMap((entry) =>
    entry.calls.filter((call) => call.art === 'ok' || call.art === 'fehler'),
  ).length;
  const metricsMatch = results.every((entry) => {
    const total = Object.values(entry.metrics).reduce((a, b) => a + b, 0);
    const answers = entry.calls.filter(
      (call) => call.art === 'ok' || call.art === 'fehler',
    );
    return (
      total === answers.length &&
      (entry.metrics['ok'] ?? 0) ===
        answers.filter((call) => call.art === 'ok').length
    );
  });
  const checks = {
    ende: code === 143 ? 'ok' : `code ${String(code)}`,
    kette:
      verifyCode === 0 &&
      verified.join('').includes('passen zu den Ankern aus dem Log')
        ? 'ganz'
        : 'gebrochen',
    zeilen: lines.length === answered ? 'stimmen' : 'weichen ab',
    lesebudget: !sameDay
      ? 'nicht vergleichbar'
      : countedReads(stateDir) === answered
        ? 'stimmt'
        : 'weicht ab',
    metriken: metricsMatch ? 'stimmen' : 'weichen ab',
  };

  const phases = results.map(
    ({ phase, calls, startedAt, endedAt, loop, utilization, metrics }) => {
      const seconds = (endedAt - startedAt) / 1000;
      const others: Record<string, number> = {};
      for (const call of calls) {
        if (call.art !== 'ok' && call.art !== 'fehler') {
          others[call.art] = (others[call.art] ?? 0) + 1;
        }
      }
      return {
        name: phase.name,
        dauerS: hundredth(seconds),
        aufrufe: calls.length,
        aufrufeJeSekunde: seconds > 0 ? hundredth(calls.length / seconds) : 0,
        client: {
          ok: summarize(
            calls.filter((call) => call.art === 'ok').map((call) => call.ms),
          ),
          fehler: summarize(
            calls
              .filter((call) => call.art === 'fehler')
              .map((call) => call.ms),
          ),
          andere: others,
        },
        server: {
          ergebnisse: metrics,
          dauer: serverDurations(lines, startedAt, endedAt),
        },
        eventLoop: loop,
        auslastung: hundredth(utilization.utilization),
      };
    },
  );
  return {
    phases,
    checks,
    fileSystem: `0x${statfsSync(stateDir).type.toString(16)}`,
  };
};

const main = async (): Promise<number> => {
  const parsed = parseBenchArgs(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(`${parsed.message}\n`);
    return 64;
  }
  const { options } = parsed;
  let built: Built;
  try {
    built = await loadBuilt();
  } catch {
    process.stderr.write(
      'Abbruch: Der gebaute Server fehlt. Bauen Sie zuerst mit pnpm build.\n',
    );
    return 70;
  }
  let base: string;
  try {
    base = mkdtempSync(join(tmpdir(), 'ecclium-bench-'));
    chmodSync(base, 0o700);
  } catch {
    process.stderr.write(
      'Abbruch: Der temporäre Ordner liess sich nicht anlegen.\n',
    );
    return 70;
  }
  // Also when a fault of the server ends the process early.
  const removeBase = (): void => {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {
      // What stays is synthetic: hashes of tokens of this run.
    }
  };
  process.once('exit', removeBase);
  try {
    const { phases, checks, fileSystem } = await measure(
      built,
      phasesOf(options),
      options.clients,
      options.delayMs,
      base,
    );
    const decisive =
      phases.find((phase) => phase.name === 'grenze')?.eventLoop.p99 ?? null;
    const checksHold = Object.values(checks).every((value) =>
      ['ok', 'ganz', 'stimmen', 'stimmt', 'nicht vergleichbar'].includes(value),
    );
    const code = verdictOf(decisive, checksHold);
    process.stdout.write(
      `${JSON.stringify(
        {
          messung: 'http-last',
          datum: new Date().toISOString().slice(0, 10),
          umgebung: {
            node: process.version,
            plattform: platform(),
            version: release(),
            architektur: arch(),
            kerne: availableParallelism(),
            dateisystem: fileSystem,
          },
          einstellungen: {
            clients: options.clients,
            verzoegerungMs: options.delayMs,
            schwelleMs: thresholdMs,
            entscheidendePhase: 'grenze',
            grenzen: limits,
          },
          phasen: phases,
          pruefungen: checks,
          ergebnis: {
            p99Grenze: decisive,
            unterSchwelle: decisive !== null && decisive <= thresholdMs,
            code,
          },
        },
        null,
        2,
      )}\n`,
    );
    return code;
  } catch (error) {
    process.stderr.write(
      `Abbruch: Die Messung scheiterte (${error instanceof Error ? error.name : 'unbekannt'}).\n`,
    );
    return 70;
  } finally {
    removeBase();
  }
};

process.exitCode = await main();
