/**
 * The part of `ecclium doctor` for the accounts of the runner (ADR 0032,
 * ADR 0033): for its own account and each alias of the policy, which
 * routines it serves, which of them do not start, and which of its rights
 * its routines do not need.
 *
 * How it reads the rights: with `ct_whoami` through the pipeline with the
 * token of the account, in the mode `operator` and with a line in the
 * audit, like `ecclium policy init --routine`. It judges them with the
 * chain of the write guard: the tools of the routines that start, as the
 * runner hands them to every run, and `accountRightsOf` of the core. So a
 * right only a routine needs that does not start, such as one without its
 * provider, counts as too wide, as it does for the write of a run.
 *
 * What `ct_whoami` cannot give is never read as fine: rights in a form the
 * core does not know, an error, also the one for more than 150 rights,
 * and a list of categories or calendars cut short that `accountRightsOf`
 * cannot judge whole.
 *
 * @packageDocumentation
 */
import {
  type AccountRights,
  accountRightsOf,
  type CatalogEntry,
  createStdioIdentity,
  createStdioTenantResolver,
  type EccliumConfig,
  runnerOwnAlias,
  type ToolCatalog,
  type ToolPipeline,
  type ToolRequest,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';
import type {
  ErrorCode,
  GrantedRights,
  IsoDate,
  RightRef,
  RightValue,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  accountToolsOf,
  type PreparedRun,
  runCredentialOf,
} from '@ecclium/mcp-churchtools-workflows';

import {
  type AccountPipelineCode,
  composeAccountPipeline,
} from '../compose/run-pipeline.js';
import type { Reading } from '../policy/names.js';
import type { RefusedRoutine } from '../runner/start.js';
import { createStdioCatalog } from '../stdio/catalog.js';

/** The rights whose lists `accountRightsOf` compares (ADR 0084). */
const editRights = Object.freeze([
  'churchwiki\u0000edit category',
  'churchcal\u0000edit category',
]);

const keyOf = ({ module, right }: RightRef): string =>
  `${module}\u0000${right}`;

/** The rights `ct_whoami` gave, or why there are none. */
export type RightsRead =
  | {
      readonly kind: 'read';
      readonly granted: GrantedRights;
      /**
       * The person ID of the account, when the answer gave it as a number,
       * so that `ecclium init` can tell two tokens of one person.
       */
      readonly personId?: number;
      /** Module and right of each list `ct_whoami` cut short. */
      readonly cut: ReadonlySet<string>;
    }
  /** ChurchTools answered in a form the core does not know. */
  | { readonly kind: 'unknown' }
  /** The call failed, with the code of the pipeline. */
  | { readonly kind: 'failed'; readonly code: ErrorCode }
  /** The token file of the account could not be used. */
  | { readonly kind: 'account'; readonly code: AccountPipelineCode };

/** How the rights of an account came out. */
export type AccountRightsCheck =
  | {
      readonly kind: 'judged';
      readonly rights: AccountRights;
      /**
       * Whether the list of the categories or the calendars of
       * `edit category` was cut short and `accountRightsOf` found it fine:
       * then it is not judged whole.
       */
      readonly cut: boolean;
    }
  | Exclude<RightsRead, { readonly kind: 'read' }>;

/** What the check found for one account. */
export interface AccountCheck {
  /** The alias of the account, `runner` for the own account. */
  readonly credential: string;
  /** The routines of the account that start, in the order of their IDs. */
  readonly routines: readonly string[];
  /** The routines of the account that do not start. */
  readonly refused: readonly RefusedRoutine[];
  /** The rights, or why they were not judged. */
  readonly rights: AccountRightsCheck;
  /**
   * The person ID of the account, when `ct_whoami` gave one, so that the
   * report can name two aliases of one person (ADR 0033).
   */
  readonly personId?: number;
}

// A field of a plain object of the pipeline, read only when it is its own.
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;

/**
 * Turns the answer of `ct_whoami` back into the rights as the client reads
 * them: a right without IDs is `true`, one with IDs the IDs it lists,
 * which are its lowest ten when `idCount` says it has more.
 *
 * @param data - The data of the answer, as the pipeline gave it.
 * @returns The rights, `unknown` for the status unknown, or undefined for
 *   any other form.
 * @example
 * ```ts
 * grantedOf({ rights: { status: 'known', modules: [{ module: 'churchwiki', rights: [{ right: 'view' }] }] } });
 * ```
 */
export function grantedOf(
  data: unknown,
): Extract<RightsRead, { readonly kind: 'read' | 'unknown' }> | undefined {
  const rights = field(data, 'rights');
  const status = field(rights, 'status');
  if (status === 'unknown') return Object.freeze({ kind: 'unknown' });
  const modules = field(rights, 'modules');
  if (status !== 'known' || !Array.isArray(modules)) return undefined;
  const granted: [string, Readonly<Record<string, RightValue>>][] = [];
  const cut = new Set<string>();
  for (const entry of modules as readonly unknown[]) {
    const module = field(entry, 'module');
    const list = field(entry, 'rights');
    if (typeof module !== 'string' || !Array.isArray(list)) return undefined;
    const values: [string, RightValue][] = [];
    for (const item of list as readonly unknown[]) {
      const right = field(item, 'right');
      const ids = field(item, 'ids');
      const count = field(item, 'idCount');
      if (typeof right !== 'string') return undefined;
      if (ids === undefined) {
        values.push([right, true]);
        continue;
      }
      if (
        !Array.isArray(ids) ||
        !(ids as readonly unknown[]).every((id) => Number.isSafeInteger(id))
      ) {
        return undefined;
      }
      values.push([right, Object.freeze([...(ids as readonly number[])])]);
      if (typeof count === 'number' && count > ids.length) {
        cut.add(`${module}\u0000${right}`);
      }
    }
    // fromEntries makes own data properties, also for a name such as
    // __proto__.
    granted.push([module, Object.freeze(Object.fromEntries(values))]);
  }
  const personId = field(data, 'id');
  return Object.freeze({
    kind: 'read',
    granted: Object.freeze(Object.fromEntries(granted)),
    cut,
    ...(Number.isSafeInteger(personId) ? { personId: personId as number } : {}),
  });
}

/** What the check of the accounts needs, with replacements for tests. */
export interface AccountsOptions {
  /** The configuration of the runner. */
  readonly config: EccliumConfig;
  /** The catalog of the runner, whose tools the routines name. */
  readonly catalog: Pick<ToolCatalog, 'get'>;
  /** The routines that start, as the runner prepared them. */
  readonly routines: readonly PreparedRun[];
  /** The routines that do not start. */
  readonly refused: readonly RefusedRoutine[];
  /** The audit file, the writer of the logs and the clock. */
  readonly reading: Reading;
  /** The UTC day, for the exceptions of the policy. */
  readonly day: IsoDate;
  /** Replaces the factory of the transport, for tests. */
  readonly createTransport?:
    ((options: HttpTransportOptions) => HttpTransport) | undefined;
}

/**
 * The configuration of a reading of rights: only the tools that are always
 * there, among them `ct_whoami`, and none that writes.
 *
 * @param config - The checked configuration.
 * @returns The same configuration without toolsets and only reading.
 * @example
 * ```ts
 * createStdioCatalog(whoamiConfigOf(config)).has('ct_whoami'); // true
 * ```
 */
export function whoamiConfigOf(config: EccliumConfig): EccliumConfig {
  return Object.freeze({
    ...config,
    toolsets: Object.freeze([]),
    readOnly: true,
  });
}

/**
 * Asks for the rights of the account of a pipeline with `ct_whoami`, in
 * the mode `operator`, so that the call leaves a line in the audit.
 *
 * @param pipeline - A pipeline built from {@link whoamiConfigOf}.
 * @param config - The configuration the pipeline was built from.
 * @returns The rights, or why there are none.
 * @example
 * ```ts
 * const read = await whoamiRights(pipeline, whoamiConfigOf(config));
 * ```
 */
export async function whoamiRights(
  pipeline: Pick<ToolPipeline, 'call'>,
  config: EccliumConfig,
): Promise<Exclude<RightsRead, { readonly kind: 'account' }>> {
  // The mode is a literal of the command, never taken from the
  // configuration or a request (ADR 0024).
  const request: ToolRequest = Object.freeze({
    assignment: await createStdioTenantResolver().resolve(
      createStdioIdentity(config),
    ),
    mode: 'operator',
    redaction: config.redaction,
    readOnly: true,
    features: Object.freeze([]),
    signal: new AbortController().signal,
  });
  const outcome = await pipeline.call('ct_whoami', {}, request);
  if (!outcome.ok) {
    return Object.freeze({ kind: 'failed', code: outcome.error.code });
  }
  return (
    grantedOf(outcome.data) ??
    Object.freeze({ kind: 'failed', code: 'internal' })
  );
}

/**
 * Takes in a list of the categories or the calendars of `edit category`
 * that `ct_whoami` cut short. Such a list may hold one beyond its first
 * ten, so it never shows one as missing, and it is judged whole only when
 * one of the first ten is too wide already.
 *
 * @param judged - The rights as the chain of the write guard judged them.
 * @param cut - Module and right of each list `ct_whoami` cut short.
 * @returns The rights without what a list cut short may still hold, and
 *   whether a right is not judged whole.
 * @example
 * ```ts
 * const { rights, cut } = withCut(accountRightsOf(...), read.cut);
 * ```
 */
export function withCut<
  T extends {
    readonly beyond: readonly RightRef[];
    readonly missing: readonly RightRef[];
  },
>(
  judged: T,
  cut: ReadonlySet<string>,
): { readonly rights: T; readonly cut: boolean } {
  const short = editRights.filter((right) => cut.has(right));
  if (short.length === 0) return Object.freeze({ rights: judged, cut: false });
  return Object.freeze({
    rights: Object.freeze({
      ...judged,
      missing: Object.freeze(
        judged.missing.filter((ref) => !short.includes(keyOf(ref))),
      ),
    }),
    cut: short.some(
      (right) => !judged.beyond.some((ref) => keyOf(ref) === right),
    ),
  });
}

const assignmentsTool = 'ct_services_get_assignments';

const isPersonArea = ({ module, right }: RightRef): boolean =>
  module === 'churchdb' && right === 'view alldata';

/**
 * Takes in the setting of the names of assignments (ADR 0083). With `all`
 * the assignments name every person without the right to see persons, so
 * its lack is no finding when no other tool requires it.
 *
 * @param judged - The rights as the chain of the write guard judged them.
 * @param config - The configuration with the setting.
 * @param tools - The tools whose rights were judged.
 * @returns The rights without that missing right, or as they were.
 * @example
 * ```ts
 * withAssignmentNames(serverRightsOf(...), config, offered);
 * ```
 */
export function withAssignmentNames<
  T extends { readonly missing: readonly RightRef[] },
>(
  judged: T,
  config: Pick<EccliumConfig, 'assignmentNames'>,
  tools: readonly Pick<CatalogEntry, 'name' | 'meta'>[],
): T {
  if (
    config.assignmentNames !== 'all' ||
    tools.some(
      ({ name, meta }) =>
        name !== assignmentsTool && meta.requiredRights.some(isPersonArea),
    )
  ) {
    return judged;
  }
  return Object.freeze({
    ...judged,
    missing: Object.freeze(judged.missing.filter((ref) => !isPersonArea(ref))),
  });
}

// Reads the rights of one account with ct_whoami, through a pipeline that
// only reads, with the token of the account and a line in the audit.
const readRights = async (
  options: AccountsOptions,
  credential: string,
): Promise<RightsRead> => {
  const { config, reading } = options;
  const narrowed = whoamiConfigOf(config);
  const built = composeAccountPipeline({
    config: narrowed,
    catalog: createStdioCatalog(narrowed),
    writer: reading.writer,
    clock: reading.clock,
    auditFile: reading.auditFile,
    createTransport: options.createTransport,
    credential,
  });
  if (!built.ok) return Object.freeze({ kind: 'account', code: built.code });
  try {
    return await whoamiRights(built.pipeline, narrowed);
  } finally {
    await built.close().catch(() => undefined);
  }
};

// The alias of the account of a routine, as the runner settles it: the
// alias of its entries, or the own account of the runner without one.
const aliasOf = (config: EccliumConfig, routineId: string): string => {
  const settled = runCredentialOf(config.policy, routineId);
  return settled.ok ? (settled.credential ?? runnerOwnAlias) : runnerOwnAlias;
};

/**
 * Checks the own account of the runner and every alias of the policy, in
 * this order, the aliases sorted.
 *
 * @param options - Configuration, catalog, routines, the audit file and
 *   the day.
 * @returns What the check found for each account, frozen.
 * @example
 * ```ts
 * const accounts = await checkAccounts({ config, catalog, routines, refused, reading, day });
 * ```
 */
export async function checkAccounts(
  options: AccountsOptions,
): Promise<readonly AccountCheck[]> {
  const { config, routines, refused, catalog, day } = options;
  const aliases = [
    ...new Set(config.policy.unattended.map((entry) => entry.credential)),
  ]
    .filter((alias) => alias !== runnerOwnAlias)
    .sort();
  const checks: AccountCheck[] = [];
  for (const credential of [runnerOwnAlias, ...aliases]) {
    const read = await readRights(options, credential);
    let rights: AccountRightsCheck;
    if (read.kind === 'read') {
      const tools = accountToolsOf(routines, credential);
      const judged = accountRightsOf(
        catalog,
        config.policy,
        credential,
        tools,
        read.granted,
        day,
      );
      rights =
        judged === undefined
          ? Object.freeze({ kind: 'failed', code: 'internal' })
          : Object.freeze({
              kind: 'judged',
              ...withCut(
                withAssignmentNames(
                  judged,
                  config,
                  tools.flatMap((name) => catalog.get(name) ?? []),
                ),
                read.cut,
              ),
            });
    } else {
      rights = read;
    }
    checks.push(
      Object.freeze({
        credential,
        routines: Object.freeze(
          routines
            .filter((run) => (run.credential ?? runnerOwnAlias) === credential)
            .map((run) => run.loaded.routine.id)
            .sort(),
        ),
        refused: Object.freeze(
          refused.filter(
            (item) => aliasOf(config, item.routineId) === credential,
          ),
        ),
        rights,
        ...(read.kind === 'read' && read.personId !== undefined
          ? { personId: read.personId }
          : {}),
      }),
    );
  }
  return Object.freeze(checks);
}
