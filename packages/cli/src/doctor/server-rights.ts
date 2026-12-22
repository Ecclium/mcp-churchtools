/**
 * The rights of the account of a server for `ecclium doctor` (ADR 0080):
 * which rights the tools it offers do not need, which they need and the
 * account lacks, and which rights to write it holds although the server
 * only reads.
 *
 * How it reads the rights: with `ct_whoami` through the pipeline with the
 * token of the server, in the mode `operator` and with a line in the
 * audit, like the check of the accounts of the runner. It judges them with
 * `serverRightsOf` of the core, the comparison of the write guard.
 *
 * The tools of the toolsets `docs` and `api` require no right of their
 * own (ADR 0066, ADR 0067), so the catalogs here leave them out, which
 * spares reading the docs index. The tools of `api` read whatever the
 * account may read, though, so with `api` no right to read counts as too
 * wide.
 *
 * @packageDocumentation
 */
import {
  type EccliumConfig,
  type ServerRights,
  serverRightsOf,
  type ToolsetName,
  toolsetNames,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';
import type { RightRef } from '@ecclium/mcp-churchtools-plugin-api';

import { composeToolPipeline } from '../compose/pipeline.js';
import type { Reading } from '../policy/names.js';
import { createStdioCatalog } from '../stdio/catalog.js';
import {
  type RightsRead,
  whoamiConfigOf,
  whoamiRights,
  withAssignmentNames,
  withCut,
} from './accounts.js';

/** How the rights of the account of the server came out. */
export type ServerRightsCheck =
  | {
      readonly kind: 'judged';
      readonly rights: ServerRights;
      /**
       * Whether the list of the categories of `edit category` was cut short
       * and the comparison found it fine: then it is not judged whole.
       */
      readonly cut: boolean;
      /** Whether the server reads with the toolset `api`. */
      readonly escapeHatch: boolean;
      /** Whether the server only reads. */
      readonly readOnly: boolean;
    }
  | Exclude<RightsRead, { readonly kind: 'read' | 'account' }>;

/** What the check of the rights of the server needs. */
export interface ServerRightsOptions {
  /** The configuration of the server. */
  readonly config: EccliumConfig;
  /** The audit file, the writer of the logs and the clock. */
  readonly reading: Reading;
  /** Replaces the factory of the transport, for tests. */
  readonly createTransport?:
    ((options: HttpTransportOptions) => HttpTransport) | undefined;
}

// The toolsets whose tools require rights of their own.
const withRights = (names: readonly ToolsetName[]): readonly ToolsetName[] =>
  names.filter((name) => name !== 'docs' && name !== 'api');

const isWikiEdit = ({ module, right }: RightRef): boolean =>
  module === 'churchwiki' && right === 'edit category';

// The tools the server offers that require rights of their own.
const offeredOf = (config: EccliumConfig) =>
  createStdioCatalog({
    readOnly: config.readOnly,
    toolsets: withRights(config.toolsets),
    writeConfirmation: config.writeConfirmation,
  }).list();

/**
 * Whether the server offers a tool that writes to ChurchTools. The tool
 * that confirms an echo writes nothing itself and requires no right, so
 * it does not count; nor does `ECCLIUM_READ_ONLY=false` with toolsets
 * that have no tool to write.
 *
 * @param config - The configuration of the server.
 * @returns Whether a write can reach ChurchTools.
 * @example
 * ```ts
 * if (offersWrites(config)) countEmptyInteractivePart();
 * ```
 */
export function offersWrites(config: EccliumConfig): boolean {
  return offeredOf(config).some(
    (tool) =>
      tool.meta.capability === 'write' && tool.meta.requiredRights.length > 0,
  );
}

/**
 * Reads the rights of the account whose token the configuration names,
 * with `ct_whoami` through a pipeline of its own and a line in the audit.
 *
 * @param options - Configuration, the audit file and a replacement of the
 *   transport.
 * @returns The rights as `whoamiRights` read them.
 * @throws {TypeError} When a factory of core refuses its options, as
 *   `composeToolPipeline` does.
 * @example
 * ```ts
 * const read = await readAccountRights({ config, reading });
 * ```
 */
export async function readAccountRights(
  options: ServerRightsOptions,
): Promise<Exclude<RightsRead, { readonly kind: 'account' }>> {
  const { config, reading } = options;
  const narrowed = whoamiConfigOf(config);
  const { pipeline, transport } = composeToolPipeline({
    config: narrowed,
    catalog: createStdioCatalog(narrowed),
    writer: reading.writer,
    clock: reading.clock,
    auditFile: reading.auditFile,
    createTransport: options.createTransport,
  });
  try {
    return await whoamiRights(pipeline, narrowed);
  } finally {
    await transport.close().catch(() => undefined);
  }
}

/**
 * Reads and judges the rights of the account of the server.
 *
 * @param options - Configuration, the audit file and a replacement of the
 *   transport.
 * @returns The judged rights, or why they were not judged, frozen.
 * @throws {TypeError} When a factory of core refuses its options, as
 *   `composeToolPipeline` does.
 * @example
 * ```ts
 * const rights = await checkServerRights({ config, reading });
 * ```
 */
export async function checkServerRights(
  options: ServerRightsOptions,
): Promise<ServerRightsCheck> {
  return judgeServerRights(options.config, await readAccountRights(options));
}

/**
 * Judges the rights `ct_whoami` gave for the account of a server: the
 * comparison of {@link checkServerRights} without the reading, for
 * `ecclium init`, which reads the rights once and also shows them.
 *
 * @param config - The configuration of the server.
 * @param read - The rights as `whoamiRights` read them.
 * @returns The judged rights, or why they were not judged, frozen.
 * @example
 * ```ts
 * const judged = judgeServerRights(config, await whoamiRights(pipeline, narrowed));
 * ```
 */
export function judgeServerRights(
  config: EccliumConfig,
  read: Exclude<RightsRead, { readonly kind: 'account' }>,
): ServerRightsCheck {
  if (read.kind !== 'read') return read;
  const offered = offeredOf(config);
  // Every tool that writes, to tell a right to write from one to read.
  const known = createStdioCatalog({
    readOnly: false,
    toolsets: withRights(toolsetNames),
  }).list();

  const judged = withCut(
    withAssignmentNames(
      serverRightsOf(offered, known, config.policy, read.granted),
      config,
      offered,
    ),
    read.cut,
  );
  // Without a target of the interactive part, a server that writes to the
  // wiki may write to every category (ADR 0032), so its list is not judged
  // and a list cut short leaves nothing open.
  const open =
    config.policy.interactive.targets.length === 0 &&
    offered.some(
      (tool) =>
        tool.meta.capability === 'write' &&
        tool.meta.requiredRights.some(isWikiEdit),
    );
  return Object.freeze({
    kind: 'judged',
    rights: judged.rights,
    cut: judged.cut && !open,
    escapeHatch: config.toolsets.includes('api'),
    readOnly: config.readOnly,
  });
}
