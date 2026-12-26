/**
 * The pipeline of the tools as the composition root builds it (ADR 0056),
 * shared by the start over stdio and `ecclium policy init`, so that both
 * reach ChurchTools in the same way: the transport to the instance, the
 * keys for pseudonyms in the level `strict` (ADR 0069), the day keys in
 * the folder of keys and the snapshots of writes over them and the folder
 * of state (ADR 0031), the audit sink
 * with the audit file, which it hands out for the lines of failed
 * sign-ins over HTTP (ADR 0074), the store of the counters and the folder of the
 * kill switches in the folder of state (ADR 0028, ADR 0029, ADR 0063),
 * the policy (ADR 0032), and how writes are confirmed, with the stores of
 * plans and nonces of the questions before a write (ADR 0029) and the
 * queue of approvals over the day keys and the folder of state (ADR 0031).
 * The start over stdio reaches this module, so
 * it writes nothing to stdout and loads no module that does (ADR 0053).
 *
 * @packageDocumentation
 */
import { hostname } from 'node:os';

import {
  createToolPipeline,
  type EccliumConfig,
  type ToolCatalog,
  type ToolPipeline,
} from '@ecclium/mcp-churchtools-core';
import {
  type AuditFileWriter,
  type AuditSink,
  createAuditSink,
  createDefaultTenantLogger,
  createFileApprovalQueue,
  createFileDayKeys,
  createFileKeyProvider,
  createFileQuotaStore,
  createFileSnapshotStore,
  createMemoryNonceStore,
  createMemoryPlanStore,
  createQueueKeeper,
  createSnapshotKeeper,
  type DayKeys,
  type FileQuotaStore,
  type QueueKeeper,
  type SnapshotKeeper,
  type RequestThrottle,
  type StderrLineWriter,
  type WriteHalt,
} from '@ecclium/mcp-churchtools-core/composition';
import {
  createHttpTransport,
  type HttpTransport,
  type HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';
import type { Clock } from '@ecclium/mcp-churchtools-plugin-api';

import { userAgent } from '../version.js';
import { keepsSnapshots } from './snapshots.js';

/** What the pipeline is built from. */
export interface ComposeOptions {
  /** The checked configuration. */
  readonly config: EccliumConfig;
  /** The catalog of tools that the registry accepted. */
  readonly catalog: ToolCatalog;
  /** The one stderr writer of the process, for logs and the audit copy. */
  readonly writer: StderrLineWriter;
  /** The clock of the process. */
  readonly clock: Clock;
  /** The audit file of the process, if the folder of state is set. */
  readonly auditFile?: AuditFileWriter | undefined;
  /**
   * Replaces the factory of the transport, such as with the test double of
   * ChurchTools. It gets what the real factory would get.
   */
  readonly createTransport?:
    ((options: HttpTransportOptions) => HttpTransport) | undefined;
  /**
   * The halt of writes of the process, which the runner hands to the
   * pipeline of each run (ADR 0029). Without it the pipeline halts only
   * its own writes after a failed line of the audit.
   */
  readonly writeHalt?: WriteHalt | undefined;
  /**
   * The throttle of requests to ChurchTools of the process, which the
   * runner hands to the pipeline of each run (ADR 0034). Without it the
   * pipeline has its own.
   */
  readonly throttle?: RequestThrottle | undefined;
}

/**
 * The pipeline, the transport it sends through, its day keys and its
 * snapshots.
 */
export interface ComposedPipeline {
  /** The pipeline of the tools. */
  readonly pipeline: ToolPipeline;
  /** The transport, which the caller closes when it is done. */
  readonly transport: HttpTransport;
  /**
   * The audit sink the pipeline writes through, over the audit file if
   * there is one. The server over HTTP writes its lines of failed sign-ins
   * through it as well (ADR 0074).
   */
  readonly audit: AuditSink;
  /**
   * The day keys the pipeline got, over the folder of keys, or undefined
   * without one (ADR 0031). Without a folder of state the start over
   * stdio destroys those past their retention through them; with one it
   * goes through the snapshots, which destroy them as well.
   */
  readonly dayKeys: DayKeys | undefined;
  /**
   * The snapshots of writes over the folder of keys and the folder of
   * state, or undefined without one of them (ADR 0031). The start over
   * stdio removes those past their retention through them, records and
   * day keys alike, also while the server only reads. The pipeline got
   * them only when its writes keep snapshots, see `keepsSnapshots`.
   */
  readonly snapshots: SnapshotKeeper | undefined;
  /**
   * The queue of approvals over the folder of keys and the folder of
   * state, or undefined without one of them (ADR 0031). The pipeline gets
   * it whenever it exists: a server that only reads queues nothing, but
   * `ecclium queue` can still decide about entries of an earlier run, and
   * the start removes those past their retention.
   */
  readonly queue: QueueKeeper | undefined;
  /**
   * The store of the counters over the folder of state, or undefined
   * without it (ADR 0063). The server over HTTP notes the last use of each
   * token in the same store and removes those days past their retention
   * (ADR 0074).
   */
  readonly quota: FileQuotaStore | undefined;
}

/**
 * Builds the transport and the pipeline over it. When the pipeline cannot
 * be built, the transport closes again before the error goes on, so that
 * the caller holds nothing to close.
 *
 * @param options - Configuration, catalog, writer, clock, audit file and
 *   a replacement for tests.
 * @returns The pipeline, its transport, its day keys and its snapshots.
 * @throws {TypeError} When the level `strict` has no key, or when a factory
 *   of core refuses its options.
 * @example
 * ```ts
 * const { pipeline, transport } = composeToolPipeline({
 *   config, catalog, writer, clock: systemClock, auditFile,
 * });
 * ```
 */
export function composeToolPipeline(options: ComposeOptions): ComposedPipeline {
  const { config, catalog, writer, clock, auditFile } = options;
  const minLevel = config.logLevel;
  // Bound to the tenant default, so that the lines of the transport and of
  // the store of quotas name the same tenant as the lines and the audit of
  // a call.
  const logger = createDefaultTenantLogger({ writer, clock, minLevel });
  const transport = (options.createTransport ?? createHttpTransport)({
    origin: config.churchtoolsOrigin,
    token: config.churchtoolsToken,
    userAgent,
    logger,
    clock,
    // Every transport of the process goes through the proxy of the
    // configuration, when it has one (ADR 0035).
    proxy: config.egressProxy,
  });
  try {
    // The keys for the pseudonyms of the level strict, from the key files
    // the loader read (ADR 0069). The loader refuses strict without a key,
    // and so does this, so that no call runs without one.
    if (config.redaction === 'strict' && config.pseudonymKey === undefined) {
      throw new TypeError('The level strict has no key.');
    }
    // A run of the runner reads at the level its policy allows for the
    // model, `strict` unless an entry allows `standard` and the level of the
    // configuration is not `strict`, its upper bound (ADR 0033); with a
    // key, its pipeline has the keys for both.
    const strict =
      config.pseudonymKey !== undefined &&
      (config.redaction === 'strict' || config.transport === 'runner');
    // The day keys in the folder of keys, for the snapshots of writes and
    // the queue (ADR 0031). They hold the folder only, no key, and touch
    // the disk only when a key is wrapped, opened or destroyed. One
    // provider carries them and, in strict, the secrets of the pseudonyms.
    const dayKeys =
      config.keysDir === undefined
        ? undefined
        : createFileDayKeys({ keysDir: config.keysDir, pid: process.pid });
    const keys =
      strict || dayKeys !== undefined
        ? createFileKeyProvider({
            ...(strict
              ? {
                  current: config.pseudonymKey,
                  previous: config.pseudonymKeyPrevious,
                }
              : {}),
            ...(dayKeys === undefined ? {} : { dayKeys }),
          })
        : undefined;
    // The snapshots of writes: their records in the folder snapshots of
    // the folder of state, their keys wrapped by the day keys of the same
    // provider (ADR 0031). They exist with both folders, so that the start
    // removes records past their retention also in a run that only reads
    // or keeps none. The pipeline gets them only when its writes keep
    // snapshots, in a folder the first stage prepared; without them every
    // write is sealed as not reversible.
    const snapshots =
      dayKeys !== undefined &&
      keys !== undefined &&
      config.stateDir !== undefined
        ? createSnapshotKeeper({
            keys,
            store: createFileSnapshotStore({
              stateDir: config.stateDir,
              pid: process.pid,
            }),
            clock,
          })
        : undefined;
    const writeSnapshots = keepsSnapshots(config) ? snapshots : undefined;
    // The queue of approvals: its entries in the folder queue of the
    // folder of state, their keys wrapped by the day keys queue of the same
    // provider (ADR 0031). Over both folders, like the snapshots.
    const queue =
      dayKeys !== undefined &&
      keys !== undefined &&
      config.stateDir !== undefined
        ? createQueueKeeper({
            keys,
            store: createFileApprovalQueue({
              stateDir: config.stateDir,
              pid: process.pid,
            }),
            clock,
          })
        : undefined;
    // The counters of the read budget and of the writes, in the folder
    // the first stage prepared. Without the folder of state there is no
    // store: no tool with sensitivity special runs (ADR 0063), and no
    // write that an entry of the policy limits.
    const quota =
      config.stateDir === undefined
        ? undefined
        : createFileQuotaStore({
            stateDir: config.stateDir,
            clock,
            pid: process.pid,
            host: hostname(),
            logger,
          });
    // The one audit sink of the process, which the pipeline writes its
    // lines through and the server over HTTP its lines of failed sign-ins
    // (ADR 0074), so that one sink counts every line and every failure.
    const audit = createAuditSink({
      writer,
      clock,
      isKnownTool: catalog.has,
      ...(auditFile === undefined ? {} : { file: auditFile }),
    });
    const pipeline = createToolPipeline({
      catalog,
      audit,
      transport,
      origin: config.churchtoolsOrigin,
      requestsPerMinute: config.churchtoolsRequestsPerMinute,
      throttle: options.throttle,
      assignmentNames: config.assignmentNames,
      absenceDetails: config.absenceDetails,
      clock,
      logging: { writer, minLevel },
      // The checked policy, for the read budget and the limits of writes
      // (ADR 0032).
      policy: config.policy,
      // The note on every end of a run of a runner without its proxy
      // (ADR 0035); only the runner ends runs.
      egressOff: config.egressOff,
      ...(quota === undefined ? {} : { quota }),
      // The kill switches of writing, in the one folder the loader named
      // (ADR 0029): the folder of ECCLIUM_KILL_SWITCH_DIR or the folder
      // stop of the folder of state. Nothing makes it; without it, writing
      // stays off.
      ...(config.killSwitchDir === undefined
        ? {}
        : { killSwitchDir: config.killSwitchDir }),
      ...(keys === undefined ? {} : { keys }),
      ...(writeSnapshots === undefined ? {} : { snapshots: writeSnapshots }),
      // The key of the check codes, for the marking of what a write adds
      // to the wiki (ADR 0032).
      ...(config.markerKey === undefined
        ? {}
        : { markerKey: config.markerKey }),
      // The zone of the times in the texts of a confirmation, the queue
      // and an undo; UTC without it.
      timeZone: config.timeZone,
      // How a write is confirmed, and, for a server that writes, the plans
      // that wait for an answer and the nonces of the answers, in memory,
      // so that a restart forgets them (ADR 0029).
      confirmation: config.writeConfirmation,
      ...(config.readOnly
        ? {}
        : {
            plans: createMemoryPlanStore(clock),
            nonces: createMemoryNonceStore(clock),
          }),
      ...(queue === undefined ? {} : { queue }),
      ...(options.writeHalt === undefined
        ? {}
        : { writeHalt: options.writeHalt }),
    });
    return Object.freeze({
      pipeline,
      transport,
      audit,
      dayKeys,
      snapshots,
      queue,
      quota,
    });
  } catch (error) {
    // The caller never got the transport, so it closes here.
    void transport.close().catch(() => undefined);
    throw error;
  }
}
