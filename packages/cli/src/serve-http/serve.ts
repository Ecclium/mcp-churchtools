/**
 * `ecclium serve-http` (ADR 0073, ADR 0074): the server over HTTP with
 * static bearer tokens, the OAuth mode or both, as one process that runs
 * until a signal.
 *
 * The start runs in this order, and every check comes before the port:
 * the configuration over HTTP, which requires the folder of state and the
 * file of the tokens or the OAuth mode, and for a server that writes the
 * folders of keys and of the kill switches (78), the catalog of tools (70
 * for a refusal of the registry or a docs index that cannot be read), the
 * file of the tokens when it is set, the audit file, the folder of the
 * counters and, for writes, the folders of the day keys, the snapshots and
 * the queue (78), the proxy (69). Then come the stderr writer and, in the
 * OAuth mode, the metadata and the keys of the sign-in service (69 when it
 * does not answer, 78 when its answer does not fit, 70 for a fault), and
 * only then the pipeline and the binding; an error of the binding ends
 * with 78 as well.
 *
 * A server that writes confirms each write as its configuration says, by
 * default with a question in the client or in the queue of approvals,
 * never with the echo unless the operator sets it (ADR 0029, ADR 0073).
 * The key that signs the requestState of a question is drawn at random at
 * each start and never stored, so that no question of an earlier start or
 * of another process counts.
 *
 * Every failed sign-in that counts against the address of a client and
 * stays under its limit writes a line of the type auth into the audit
 * file, at most 60 per minute in the process (ADR 0074). A JWT while the
 * server holds no keys of the sign-in service gets 503 instead. In the
 * OAuth mode the server answers the metadata of the protected resource
 * without a sign-in and points every 401 to them, all from the
 * configuration (RFC 9728, ADR 0074).
 *
 * `/healthz` answers without a sign-in and asks nothing; `/readyz` asks
 * ChurchTools for the account of the server at most once a minute and
 * writes no line into the audit (ADR 0073).
 *
 * While it runs, the audit file of a new UTC day starts and the files past
 * their retention go, as over stdio, the day keys, snapshots and entries
 * of the queue past their retention go at the start and on each new UTC
 * day, and the days of the last use of the tokens that lie more than 365
 * days back go at the start and at every look of the timer of the day, at
 * least once an hour: a look with nothing to remove costs one read and no
 * lock. SIGTERM and SIGINT close the server: no new connection, the
 * running requests end within ten seconds, calls still on their way end
 * until shortly before the deadline, then the transport and the audit
 * file close, and the command ends with 143 or 130. A second signal
 * ends the process at once. SIGHUP is left to the process, so that a
 * server under `nohup` stays.
 *
 * @packageDocumentation
 */
import { randomBytes } from 'node:crypto';
import { isProxy } from 'node:util/types';

import {
  type ConfigResult,
  type ConfigSources,
  createBearerSignIn,
  createHttpSignIn,
  createHttpTenantResolver,
  type JwtCheck,
  loadConfig,
  pruneBearerLastUses,
  readBearerTokensFile,
  checkBearerTokensFolder,
  readinessAssignment,
  type RefusalReason,
  refusalReasons,
  RegistryRefusal,
  type ToolCatalog,
  type ToolOutcome,
  toolsetOf,
} from '@ecclium/mcp-churchtools-core';
import {
  type AuditFileWriter,
  anchorEventOf,
  createLogger,
  createSignInAudit,
  createStderrWriter,
  describeError,
  openAuditFile,
  prepareQuotaFolder,
  systemClock,
} from '@ecclium/mcp-churchtools-core/composition';
import {
  type HttpTransport,
  type HttpTransportOptions,
  type OAuthHttpTransportOptions,
  type OAuthTransport,
  type ProxyProbe,
  type ProxyProbeOptions,
  probeEgressProxy,
} from '@ecclium/mcp-churchtools-core/http';
import { DocsIndexError } from '@ecclium/mcp-churchtools-docs-index';
import type {
  Clock,
  ErrorCode,
  TenantId,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  createHttpMetrics,
  createHttpRateLimits,
  createHttpReadiness,
  HttpBindError,
  type HttpBindReason,
  type HttpBindTarget,
  type HttpListener,
  type HttpListenOptions,
  listenHttp,
} from '@ecclium/mcp-churchtools-server/http';

import { untilNextDay } from '../compose/day-timer.js';
import { composeToolPipeline } from '../compose/pipeline.js';
import { createRetentionSweep } from '../compose/retention.js';
import { prepareWriteFolders } from '../compose/write-folders.js';
import { type ExitCode, exitCodes } from '../exit-codes.js';
import {
  auditFileText,
  egressProxyText,
  emptyToolsetText,
  problemText,
  quotaFolderText,
  refusalText,
  startText,
  toolsetsText,
  warningText,
} from '../messages/index.js';
import type { Output } from '../output/index.js';
import type { WriteSyncFn } from '../send.js';
import {
  createStdioCatalog,
  type StdioCatalogOptions,
} from '../stdio/catalog.js';
import { tokensFileText } from '../token/texts.js';
import { version } from '../version.js';
import { countedPipeline } from './counted-pipeline.js';
import { lostLinesLook } from './lost-lines.js';
import { startOAuth } from './oauth.js';
import {
  bindText,
  listeningText,
  metricsListeningText,
  oauthText,
  serveHttpTexts,
  tokensText,
  writingText,
} from './texts.js';

/** What the server over HTTP needs of its process. Tests replace it. */
export interface ServeHttpHost {
  /**
   * Adds a listener for a signal.
   *
   * @param signal - SIGINT or SIGTERM.
   * @param listener - Runs on every delivery of the signal.
   * @returns A function that removes the listener again.
   */
  readonly onSignal: (
    signal: 'SIGINT' | 'SIGTERM',
    listener: () => void,
  ) => () => void;
  /**
   * Adds a listener for an exception or a rejection that nothing caught.
   *
   * @param listener - Gets which of the two it was and the thrown value.
   * @returns A function that removes the listener again.
   */
  readonly onFault: (
    listener: (kind: 'exception' | 'rejection', value: unknown) => void,
  ) => () => void;
  /**
   * Ends the process at once.
   *
   * @param code - The exit code.
   */
  readonly exit: (code: ExitCode) => void;
}

/** What `ecclium serve-http` needs, with replacements for tests. */
export interface ServeHttpOptions {
  /** The environment of the process, which the command line took over. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The options Node.js was started with, for the options of TLS. */
  readonly execArgv: readonly string[];
  /** Where the texts for the operator go. */
  readonly output: Output;
  /** Replaces the loader of the configuration. */
  readonly load?: (sources: ConfigSources) => ConfigResult;
  /** Replaces `writeSync` from `node:fs` for the stderr writer. */
  readonly writeSync?: WriteSyncFn;
  /** Replaces the factory of the transport, such as with a double. */
  readonly createTransport?: (options: HttpTransportOptions) => HttpTransport;
  /**
   * Replaces the factory of the transport to the sign-in service of the
   * OAuth mode, such as with a double (ADR 0074).
   */
  readonly createOAuthTransport?: (
    options: OAuthHttpTransportOptions,
  ) => OAuthTransport;
  /** Replaces the binding, such as with one on a port the system picks. */
  readonly listen?: (options: HttpListenOptions) => Promise<HttpListener>;
  /** Replaces the process for signals, faults and the exit. */
  readonly host?: ServeHttpHost;
  /** Replaces the clock. */
  readonly clock?: Clock;
  /** Replaces the check of the proxy at the start (ADR 0035). */
  readonly probeProxy?: (options: ProxyProbeOptions) => Promise<ProxyProbe>;
  /** Replaces the reader of the docs index. */
  readonly readDocs?: StdioCatalogOptions['readDocs'];
}

/**
 * How long the process may take to end after a signal, in milliseconds:
 * the ten seconds the running requests get, and five more.
 */
export const closeDeadlineMs = 15_000;

// How long before that deadline the close stops waiting for calls on their
// way, so that the audit file still closes with its anchor.
const closeMarginMs = 1_000;

// The highest count a log line takes.
const maxCount = 1_000_000;

// The process itself. Only properties of the global process are used, as
// in the rest of the command line.
const processHttpHost = (): ServeHttpHost =>
  Object.freeze({
    onSignal: (signal: 'SIGINT' | 'SIGTERM', listener: () => void) => {
      process.on(signal, listener);
      return () => {
        process.off(signal, listener);
      };
    },
    onFault: (
      listener: (kind: 'exception' | 'rejection', value: unknown) => void,
    ) => {
      const exception = (error: unknown): void => {
        listener('exception', error);
      };
      const rejection = (reason: unknown): void => {
        listener('rejection', reason);
      };
      process.on('uncaughtException', exception);
      process.on('unhandledRejection', rejection);
      return () => {
        process.off('uncaughtException', exception);
        process.off('unhandledRejection', rejection);
      };
    },
    exit: (code: ExitCode) => {
      process.exit(code);
    },
  });

// The code of a thrown value. describeError never throws, except with a
// RangeError when the stack is exhausted; then the code is internal
// (ADR 0054).
const codeOf = (value: unknown): ErrorCode => {
  try {
    return describeError(value).code;
  } catch {
    return 'internal';
  }
};

// Whether a thrown value is the refusal of the docs index, without running
// code of a proxy.
const isDocsIndexError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  !isProxy(error) &&
  error instanceof DocsIndexError;

// An own data property of an error of this workspace; a getter never runs.
const ownOf = (error: object, key: string): unknown =>
  Object.getOwnPropertyDescriptor(error, key)?.value;

// The reason of a refusal of the registry, or undefined for anything else.
const refusalOf = (error: unknown): RefusalReason | undefined => {
  if (
    typeof error !== 'object' ||
    error === null ||
    isProxy(error) ||
    !(error instanceof RegistryRefusal)
  ) {
    return undefined;
  }
  const reason = ownOf(error, 'reason');
  return refusalReasons.find((known) => known === reason);
};

// The reason and the code of the system of an error of the binding, or
// undefined for anything else.
const bindOf = (
  error: unknown,
):
  | {
      readonly reason: HttpBindReason;
      readonly code: string | undefined;
      readonly target: HttpBindTarget;
    }
  | undefined => {
  if (
    typeof error !== 'object' ||
    error === null ||
    isProxy(error) ||
    !(error instanceof HttpBindError)
  ) {
    return undefined;
  }
  const reason = ownOf(error, 'reason');
  const code = ownOf(error, 'code');
  const target: HttpBindTarget =
    ownOf(error, 'target') === 'metrics' ? 'metrics' : 'mcp';
  const reasons: readonly HttpBindReason[] = [
    'address',
    'allowed-hosts',
    'port',
    'listen',
  ];
  const known = reasons.find((item) => item === reason);
  return known === undefined
    ? undefined
    : {
        reason: known,
        code: typeof code === 'string' ? code : undefined,
        target,
      };
};

// The UTC day of the clock, as YYYY-MM-DD.
const dayOf = (clock: Clock): string =>
  new Date(clock.now()).toISOString().slice(0, 10);

/**
 * Runs `ecclium serve-http` until a signal ends it.
 *
 * @param options - Environment, output, and replacements for tests.
 * @returns The exit code: 143 after SIGTERM, 130 after SIGINT, 78 for an
 *   invalid configuration, a file of the tokens, an audit file or a folder
 *   that cannot be used, an address and port it cannot bind, or metadata
 *   or keys of the sign-in service that do not fit, 69 for a proxy without
 *   a tunnel to ChurchTools or a sign-in service that does not answer, 70
 *   for a refusal of the registry or a fault after the start notices.
 * @throws {TypeError} For an internal error before the stderr writer,
 *   which the command line turns into 70.
 * @example
 * ```ts
 * process.exitCode = await runServeHttp({ environment, execArgv, output });
 * ```
 */
export async function runServeHttp(
  options: ServeHttpOptions,
): Promise<ExitCode> {
  const { output } = options;
  const clock = options.clock ?? systemClock;
  const loaded = (options.load ?? loadConfig)({
    environment: options.environment,
    transport: 'http',
    execArgv: options.execArgv,
  });
  for (const problem of loaded.report.problems) {
    output.stderr(problemText(problem));
  }
  for (const code of loaded.report.warnings) output.stderr(warningText(code));
  if (!loaded.ok) return exitCodes.invalidConfig;
  const { config } = loaded;
  const { stateDir, httpTokensFile, oauth } = config;
  // The loader requires the folder of state and a way to sign in over
  // HTTP; this holds the types to it.
  if (
    stateDir === undefined ||
    (httpTokensFile === undefined && oauth === undefined)
  ) {
    return exitCodes.invalidConfig;
  }

  let catalog: ToolCatalog;
  try {
    catalog = createStdioCatalog(
      config,
      options.readDocs === undefined ? {} : { readDocs: options.readDocs },
    );
  } catch (error) {
    // With the toolset docs and no usable index the start stops, as over
    // stdio (ADR 0066).
    if (isDocsIndexError(error)) {
      output.stderr(startText('docs_index'));
      return exitCodes.internal;
    }
    const reason = refusalOf(error);
    if (reason === undefined) throw error;
    output.stderr(refusalText(reason));
    return exitCodes.internal;
  }
  // Which toolsets are on, and each one that brings no tool (ADR 0062).
  const { toolsets } = config;
  if (toolsets.length > 0) output.stderr(toolsetsText(toolsets));
  for (const name of toolsets) {
    if (
      !catalog.list().some((entry) => toolsetOf(entry.meta.domain) === name)
    ) {
      output.stderr(emptyToolsetText(name));
    }
  }

  // The file of the tokens, when it is set, must be valid at the start, so
  // that a typo does not wait for the first client. While the server runs
  // it reads the file anew for every request (ADR 0074).
  if (httpTokensFile !== undefined) {
    const tokens =
      checkBearerTokensFolder(httpTokensFile, config.secretFileCheck) ??
      readBearerTokensFile(httpTokensFile, undefined, config.secretFileCheck);
    if (!tokens.ok) {
      output.stderr(tokensFileText(tokens.code, tokens.field, tokens.line));
      return exitCodes.invalidConfig;
    }
    const today = dayOf(clock);
    const valid = tokens.entries.filter(
      (entry) => entry.createdAt <= today && today <= entry.expiresAt,
    );
    output.stderr(
      valid.length === 0
        ? serveHttpTexts.noToken
        : tokensText(
            valid.length,
            valid.filter((entry) => entry.scopes.includes('write')).length,
            config.readOnly,
          ),
    );
  }
  output.stderr(
    config.readOnly
      ? serveHttpTexts.readOnly
      : writingText(config.writeConfirmation),
  );

  // Every call over HTTP goes into the audit file before its result
  // (ADR 0028), and the counters and the last use lie next to it.
  const opened = openAuditFile({
    stateDir,
    clock,
    pid: process.pid,
    retentionMonths: config.auditRetentionMonths,
  });
  if (!opened.ok) {
    output.stderr(auditFileText(opened.code));
    return exitCodes.invalidConfig;
  }
  const auditFile = opened.writer;
  let handedOver = false;
  try {
    const prepared = prepareQuotaFolder(stateDir);
    if (!prepared.ok) {
      output.stderr(quotaFolderText(prepared.code));
      return exitCodes.invalidConfig;
    }
    // The folders of the day keys, the snapshots and the queue, before the
    // sweep destroys keys in them and before the first write (ADR 0031).
    const folderProblem = prepareWriteFolders(config);
    if (folderProblem !== undefined) {
      output.stderr(folderProblem);
      return exitCodes.invalidConfig;
    }
    // With a proxy, a tunnel to ChurchTools before the first call, without
    // a request to ChurchTools (ADR 0035).
    if (config.egressProxy !== undefined) {
      const checked = await (options.probeProxy ?? probeEgressProxy)({
        proxy: config.egressProxy,
        origin: config.churchtoolsOrigin,
      });
      if (!checked.ok) {
        output.stderr(egressProxyText(checked.reason));
        return exitCodes.unavailable;
      }
    }
    handedOver = true;
    return await serve({ ...options, clock, config, catalog, auditFile });
  } finally {
    if (!handedOver) auditFile.close();
  }
}

/** What the second part of the start gets. */
interface ServeParts extends ServeHttpOptions {
  readonly clock: Clock;
  readonly config: Extract<ConfigResult, { readonly ok: true }>['config'];
  readonly catalog: ToolCatalog;
  readonly auditFile: AuditFileWriter;
}

// The writer, the loggers, the pipeline and the binding, and then the
// wait for a signal. Every failure here writes a fixed line and closes
// what is open.
const serve = async (parts: ServeParts): Promise<ExitCode> => {
  const { output, clock, config, catalog, auditFile } = parts;
  const host = parts.host ?? processHttpHost();
  const writer = createStderrWriter(
    parts.writeSync === undefined ? {} : { writeSync: parts.writeSync },
  );
  const minLevel = config.logLevel;
  const prompts = new Set(catalog.prompts().map((prompt) => prompt.name));
  const logger = createLogger({ writer, clock, minLevel, prompts });
  // The fixed lines of a signal, of the end and of the sweeps, at every
  // level of the log (ADR 0054).
  const processLogger = createLogger({ writer, clock, minLevel: 'info' });
  const anchorLogger = createLogger({
    writer,
    clock,
    minLevel: 'info',
    anchors: true,
  });
  auditFile.attach({
    anchor: (anchor) => {
      const { file, seq, hash } = anchor;
      anchorLogger.info(anchorEventOf(anchor), { file, seq, hash });
    },
    swept: ({ deleted, kept, complete }) => {
      if (deleted > 0) {
        processLogger.info('audit_files_deleted', {
          count: Math.min(deleted, maxCount),
        });
      }
      if (kept > 0 || !complete) {
        processLogger.warn(
          'audit_files_not_deleted',
          kept > 0 ? { count: Math.min(kept, maxCount) } : {},
        );
      }
    },
  });

  let signalled: ExitCode | undefined;
  let wake: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const onSignal =
    (event: 'process_sigterm' | 'process_sigint', code: ExitCode) =>
    (): void => {
      if (signalled !== undefined) {
        host.exit(code);
        return;
      }
      signalled = code;
      processLogger.info(event);
      output.stderr(serveHttpTexts.signal);
      wake();
    };
  const removers = [
    host.onSignal('SIGTERM', onSignal('process_sigterm', exitCodes.terminated)),
    host.onSignal('SIGINT', onSignal('process_sigint', exitCodes.interrupted)),
    host.onFault((kind, value) => {
      try {
        logger.error(
          kind === 'exception'
            ? 'process_uncaught_exception'
            : 'process_unhandled_rejection',
          { code: codeOf(value) },
        );
      } finally {
        host.exit(exitCodes.internal);
      }
    }),
  ];
  const removeListeners = (): void => {
    for (const remove of removers) {
      try {
        remove();
      } catch {
        // The command ends either way.
      }
    }
  };

  let transport: HttpTransport | undefined;
  // The transport to the keys of the sign-in service, in the OAuth mode.
  let keysTransport: OAuthTransport | undefined;
  let dayTimer: ReturnType<typeof setTimeout> | undefined;
  // Each minute, a line when the audit file lost lines since the last
  // look, so that an operator sees it before the end of the process and
  // a full disk writes at most one line a minute (ADR 0028, ADR 0073).
  const lostTimer = setInterval(
    lostLinesLook(
      () => auditFile.counts().failed,
      (count) => {
        processLogger.warn('audit_lines_lost', {
          count: Math.min(count, maxCount),
        });
      },
    ),
    60_000,
  ).unref();
  // Set once the close begins, so that a look of the timer that was still
  // running then arms no new one.
  let closing = false;
  let listener: HttpListener | undefined;
  // The calls of the pipeline on their way, for the close.
  const running = new Set<Promise<ToolOutcome>>();
  const closeAll = async (): Promise<void> => {
    closing = true;
    clearTimeout(dayTimer);
    clearInterval(lostTimer);
    try {
      await transport?.close();
    } catch {
      // The process ends either way, and the reason names nothing an
      // operator could act on.
    }
    try {
      await keysTransport?.close();
    } catch {
      // As for the transport to ChurchTools.
    }
    processLogger.info('audit_file_closed', {
      count: Math.min(auditFile.counts().failed, maxCount),
    });
    auditFile.close();
  };
  // The counters of the process, also without a port for the metrics,
  // only numbers per kind of event; a restart resets them (ADR 0073). They
  // come first, so that the first fetch of the keys counts as well.
  const metrics = createHttpMetrics({
    auditLinesLost: () => auditFile.counts().failed,
  });
  let jwtCheck: JwtCheck | undefined;
  try {
    // The OAuth mode: the metadata and the keys of the sign-in service,
    // before anything else of the server runs, so that a service without
    // a usable key stops the start (ADR 0074).
    if (config.oauth !== undefined) {
      const started = await startOAuth({
        oauth: config.oauth,
        proxy: config.egressProxy,
        logger,
        clock,
        onFetch: (outcome) => {
          metrics.countKeyFetch(outcome);
        },
        ...(parts.createOAuthTransport === undefined
          ? {}
          : { createTransport: parts.createOAuthTransport }),
      });
      if (!started.ok) {
        output.stderr(started.text);
        await closeAll();
        removeListeners();
        return started.code;
      }
      keysTransport = started.transport;
      jwtCheck = started.check;
      output.stderr(
        oauthText(started.keys, config.httpTokensFile !== undefined),
      );
    }
    auditFile.sweep();
    // Transport, keys, audit sink, counters and pipeline, as for every
    // command that talks to ChurchTools (ADR 0056).
    const composed = composeToolPipeline({
      config,
      catalog,
      writer,
      clock,
      auditFile,
      createTransport: parts.createTransport,
    });
    transport = composed.transport;
    const quota = composed.quota;
    // The days of the last use past their retention, at the start and on
    // each new UTC day (ADR 0074). A store that fails never stops the
    // server, as with the note of a day.
    const prune = async (): Promise<void> => {
      if (quota === undefined) return;
      try {
        const count = await pruneBearerLastUses(quota);
        if (count > 0) {
          processLogger.info('http_last_use_pruned', {
            count: Math.min(count, maxCount),
          });
        }
      } catch {
        processLogger.warn('http_last_use_not_pruned');
      }
    };
    await prune();
    // The day keys of the snapshots and of the queue past their retention
    // go at the start and then once on each new UTC day, with their
    // records and entries, also while the server only reads (ADR 0031).
    const sweepDayKeys = createRetentionSweep({
      dayKeys: composed.dayKeys,
      snapshots: composed.snapshots,
      queue: composed.queue,
      clock,
      logger: processLogger,
    });
    sweepDayKeys?.();
    const armDayTimer = (): void => {
      if (closing) return;
      let now = Number.NaN;
      try {
        now = clock.now();
      } catch {
        // An hour, and then the clock again.
      }
      dayTimer = setTimeout(() => {
        try {
          auditFile.tick();
        } finally {
          try {
            sweepDayKeys?.();
          } finally {
            void prune().finally(armDayTimer);
          }
        }
      }, untilNextDay(now)).unref();
    };
    armDayTimer();

    // The ways of the sign-in the configuration sets, at least one: the
    // bearer tokens of the file and the JWT of the sign-in service, by the
    // prefix of the token (ADR 0074).
    const signIn = createHttpSignIn({
      ...(config.httpTokensFile === undefined
        ? {}
        : {
            bearer: createBearerSignIn({
              tokensFile: config.httpTokensFile,
              clock,
              check: config.secretFileCheck,
              ...(quota === undefined
                ? {}
                : { lastUse: { store: quota, logger } }),
            }),
          }),
      ...(jwtCheck === undefined ? {} : { jwt: jwtCheck }),
    });
    // The lines of the failed sign-ins, through the one audit sink of the
    // process into the audit file, at most 60 per minute (ADR 0074). The
    // place ingress gets only the function, never the audit.
    const signIns = createSignInAudit({
      audit: composed.audit,
      clock,
      logger,
    });
    listener = await (parts.listen ?? listenHttp)({
      catalog,
      // Each call over HTTP counts by its result (ADR 0073).
      pipeline: countedPipeline(composed.pipeline, metrics, running),
      authenticate: (request) => signIn(request.headers.get('authorization')),
      resolver: createHttpTenantResolver(),
      // Written here as a literal, never taken from the configuration, an
      // argument or a request (ADR 0003, ADR 0024).
      mode: 'interactive',
      redaction: config.redaction,
      readOnly: config.readOnly,
      logger,
      // The lines of a prompt name the tenant of the request (ADR 0065).
      promptLoggerFor: (tenantId: TenantId) =>
        createLogger({
          writer,
          clock,
          minLevel,
          prompts,
          bound: { tenantId },
        }),
      version,
      // The key of the questions before a write: random for this start
      // and never stored, so that no requestState of an earlier start or
      // of another process counts (ADR 0029, ADR 0073). A server that only
      // reads asks nothing.
      ...(config.readOnly ? {} : { requestStateKey: randomBytes(32) }),
      host: config.httpAddress,
      port: config.httpPort,
      ...(config.allowedHosts === undefined
        ? {}
        : { allowedHosts: config.allowedHosts }),
      // The counters of the rate limit, once per process, with the clock
      // of the start, and the proxies whose X-Forwarded-For counts (ADR
      // 0073). A restart resets them.
      rateLimits: createHttpRateLimits({
        requestsPerMinute: config.httpRequestsPerMinute,
        failedSignInsPerMinute: config.httpFailedSignInsPerMinute,
        clock,
      }),
      trustedProxies: config.trustedProxies,
      // What became of the line counts too: in the audit, not taken, or
      // left out over 60 in a minute (ADR 0073, ADR 0074).
      recordSignInRefusal: (refusal) => {
        const outcome = signIns.record(refusal);
        if (outcome !== 'skipped') metrics.countAuthLine(outcome);
      },
      // The readiness that /readyz asks, once per process: ChurchTools at
      // most once a minute, through the one client of the pipeline and its
      // throttle, with the server itself as the actor of the lines of the
      // probe and no line in the audit (ADR 0073). A restart forgets it.
      readiness: createHttpReadiness({
        probe: (signal) =>
          composed.pipeline.ready(
            Object.freeze({
              assignment: readinessAssignment,
              mode: 'interactive',
              redaction: config.redaction,
              readOnly: config.readOnly,
              features: Object.freeze([]),
              signal,
            }),
          ),
        clock,
        logger,
      }),
      metrics,
      // In the OAuth mode the metadata of the protected resource and the
      // pointer to them in every 401, from the configuration alone,
      // because the URL of a request never names the public name (ADR
      // 0073, ADR 0074).
      ...(config.oauth === undefined
        ? {}
        : {
            oauth: {
              resource: config.oauth.resource,
              issuer: config.oauth.issuer,
              scopes: config.oauth.scopes,
            },
          }),
      // The port for the metrics only when the operator sets one, on its
      // own address and hosts (ADR 0073).
      ...(config.httpMetricsPort === undefined
        ? {}
        : {
            metricsPort: config.httpMetricsPort,
            metricsHost: config.httpMetricsAddress,
            ...(config.metricsAllowedHosts === undefined
              ? {}
              : { metricsAllowedHosts: config.metricsAllowedHosts }),
          }),
    });
  } catch (error) {
    const bind = bindOf(error);
    if (bind === undefined) {
      logger.error('http_start_failed', { code: codeOf(error) });
    } else {
      output.stderr(bindText(bind.reason, bind.code, bind.target));
    }
    await closeAll();
    removeListeners();
    return bind === undefined ? exitCodes.internal : exitCodes.invalidConfig;
  }

  output.stderr(
    listeningText(listener, {
      bearer: config.httpTokensFile !== undefined,
      oauth: config.oauth !== undefined,
    }),
  );
  if (listener.metrics !== undefined) {
    output.stderr(metricsListeningText(listener.metrics));
  }
  await stopped;
  const code = signalled ?? exitCodes.internal;
  // Armed before the close, which waits for running requests, so that
  // nothing can hold the process past the deadline. unref, so that the
  // deadline itself holds nothing.
  setTimeout(() => {
    host.exit(code);
  }, closeDeadlineMs).unref();
  await listener.close();
  // A write keeps running once begun, also after its connection closed
  // (ADR 0029): its line must reach the audit file before the file closes.
  await Promise.race([
    Promise.allSettled(running),
    new Promise((resolve) => {
      setTimeout(resolve, closeDeadlineMs - closeMarginMs).unref();
    }),
  ]);
  await closeAll();
  processLogger.info('http_closed', {
    count: Math.min(writer.stats().failed, maxCount),
  });
  removeListeners();
  return code;
};
