/**
 * The queue of approvals of the free core as files (ADR 0031): per tenant
 * and entry one file for the sealed entry and, once the operator decided,
 * one for the decision, in a folder per UTC day under the folder `queue`
 * of the folder of state, at `<state>/queue/<day>/<tenant>.<id>.entry` and
 * `<tenant>.<id>.decision`, folders with 0700, files with 0600. An entry
 * holds one line with the actor of the call that queued it, as JSON with
 * `v: 2`, and then the sealed record, as the core encrypted it with a key
 * of its own that the day key `queue` of its day wraps; the store never
 * holds a key. The actor is a neutral name as in the audit, so that the
 * core counts the waiting entries of each actor without a key (ADR 0073);
 * it goes with the entry. An entry kept before that holds only the sealed
 * record and is read without an actor. A decision holds no content and no
 * actor: what was decided and when, as JSON.
 *
 * Where it stands in the way of a write: the pipeline queues a write here
 * that no person can confirm in the client or that the policy sends here;
 * `ecclium queue` lists and shows the entries and keeps a decision, after
 * which the entry is destroyed. A folder per day lets the retention remove
 * whole days.
 *
 * Every file is written once (files/): whole under a temporary name,
 * flushed, then given its name with `link`, which fails when the name is
 * taken. No file ever changes, so no lock file is needed: an entry is put
 * once and destroyed once, and of two decisions about the same entry only
 * the first gets its name, also in two processes (ADR 0031). Entries and
 * decisions of a day before the retention are destroyed with zeros over
 * the file and the removal of its name, then the empty folder of the day
 * goes. A file that holds no entry or decision of the form written here
 * is given as damaged, and an entry left beside its decision is destroyed
 * unread, so that one bad file never stops the listing of its tenant.
 * Nothing here names a path in what it throws.
 *
 * Only the composition root builds it, through the subpath `./composition`
 * of core.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import {
  type Actor,
  type ApprovalQueue,
  type IsoDate,
  isIsoDate,
  maxSealedQueueEntryLength,
  type QueueDecision,
  type QueueDecisionKind,
  queueDecisionKinds,
  type QueueItem,
  type SealedQueueEntry,
  type TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';

import { actorKinds, isActorId } from '../audit/schema.js';
import { isNormalizedAbsolutePath, stateFolders } from '../config/state-dir.js';
import {
  destroyPrivateFile,
  listPrivateFolder,
  nodePrivateFileSystem,
  preparePrivateFolder,
  PrivateFileError,
  type PrivateFileSystem,
  readPrivateFile,
  removePrivateFolder,
  writePrivateFileOnce,
} from '../files/index.js';
import { isTenantId, timestampPattern, uuidPattern } from '../logger/index.js';

/** The name of the folder of the queue in the folder of state. */
export const queueFolderName = stateFolders.queue;

/** What {@link createFileApprovalQueue} needs. */
export interface FileApprovalQueueOptions {
  /** The checked folder of state, an absolute normalised path. */
  readonly stateDir: string;
  /** The ID of the process, part of the temporary names. */
  readonly pid: number;
  /** The file functions, only for tests. */
  readonly fs?: PrivateFileSystem;
}

// An item as a file: the tenant, the ID of the entry and what it holds.
// Only such a name counts as a removed item.
const itemName =
  /^[a-z0-9][a-z0-9-]{0,62}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:entry|decision)$/;

// The largest file of a decision: a small JSON object.
const maxDecisionBytes = 256;

// The longest line with the actor before the sealed entry, its line break
// included; an actor of the longest form needs about 140 bytes.
const maxActorLineBytes = 256;

// The largest file of an entry: the line of the actor and the sealed
// entry. Reading and destroying are bounded by it, so that the zeros go
// over an entry of the greatest length too.
const maxEntryBytes = maxActorLineBytes + maxSealedQueueEntryLength;

// Letters, digits, `-`, `_` and `.`, as the port asks. The length is
// checked first, so that the pattern never runs over a huge string.
const sealedPattern = /^[A-Za-z0-9_.-]+$/;

// What the readers give for a file that holds nothing of the form this
// store writes.
const damaged = 'damaged';

const isSealed = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= maxSealedQueueEntryLength &&
  sealedPattern.test(value);

// A time as the audit writes it: ISO 8601 with milliseconds in UTC.
const isTime = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length === 24 &&
  timestampPattern.test(value);

// An own data property of a plain object, never through a getter or a
// proxy, which could give another value on every read.
const ownData = (target: unknown, key: string): unknown => {
  if (typeof target !== 'object' || target === null || isProxy(target)) {
    return undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  return descriptor !== undefined && 'value' in descriptor
    ? (descriptor.value as unknown)
    : undefined;
};

const tenantOf = (ctx: TenantContext): string => {
  const tenantId = ownData(ctx, 'tenantId');
  if (!isTenantId(tenantId)) throw new TypeError('The tenant is invalid.');
  return tenantId;
};

// The actor of an entry, of the kinds and in the form of the audit.
const isActorKind = (kind: unknown): kind is Actor['kind'] =>
  (actorKinds as readonly unknown[]).includes(kind);

// The actor of the context, read once as own data properties and checked
// before it goes into a file: the store takes it from the context, like
// the tenant, and from nothing an entry carries.
const actorOf = (ctx: TenantContext): Actor => {
  const actor = ownData(ctx, 'actor');
  const kind = ownData(actor, 'kind');
  const id = ownData(actor, 'id');
  if (!isActorKind(kind) || !isActorId(id)) {
    throw new TypeError('The actor is invalid.');
  }
  return Object.freeze({ kind, id });
};

// The line before the sealed entry, in the one form the store writes:
// `v`, then the actor with kind and ID, and a line break.
const actorLineOf = (actor: Actor): string =>
  `${JSON.stringify({ v: 2, actor: { kind: actor.kind, id: actor.id } })}\n`;

// Reads the text of an entry file: the line of the actor and the sealed
// entry, or, kept before the store kept actors, the sealed entry alone. A
// line counts only in the very form the store writes, so that nothing of
// another form is taken for an actor; a text of any other form gives
// nothing.
const entryTextOf = (
  text: string,
): { readonly actor?: Actor; readonly sealed: string } | undefined => {
  if (!text.startsWith('{')) return { sealed: text };
  const end = text.indexOf('\n');
  if (end < 0 || end >= maxActorLineBytes) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(0, end));
  } catch {
    return undefined;
  }
  const actor = ownData(parsed, 'actor');
  const kind = ownData(actor, 'kind');
  const id = ownData(actor, 'id');
  if (
    !isActorKind(kind) ||
    !isActorId(id) ||
    actorLineOf({ kind, id }) !== text.slice(0, end + 1)
  ) {
    return undefined;
  }
  return { actor: Object.freeze({ kind, id }), sealed: text.slice(end + 1) };
};

const checkId = (id: unknown): string => {
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    throw new TypeError('The ID of the entry is invalid.');
  }
  return id;
};

const checkDay = (day: unknown): IsoDate => {
  if (!isIsoDate(day)) throw new TypeError('The day is invalid.');
  return day;
};

// Every field is read once, as an own data property, and checked before a
// name is built from it.
const checkEntry = (entry: unknown): SealedQueueEntry => {
  const id = checkId(ownData(entry, 'id'));
  const day = checkDay(ownData(entry, 'day'));
  const sealed = ownData(entry, 'sealed');
  if (!isSealed(sealed)) throw new TypeError('The sealed entry is invalid.');
  return { id, day, sealed };
};

const checkDecision = (decision: unknown): QueueDecision => {
  const id = checkId(ownData(decision, 'id'));
  const day = checkDay(ownData(decision, 'day'));
  const kind = ownData(decision, 'decision');
  const decidedAt = ownData(decision, 'decidedAt');
  if (!(queueDecisionKinds as readonly unknown[]).includes(kind)) {
    throw new TypeError('The decision is invalid.');
  }
  if (!isTime(decidedAt)) throw new TypeError('The time is invalid.');
  return { id, day, decision: kind as QueueDecisionKind, decidedAt };
};

const folderOf = (stateDir: string): string =>
  `${stateDir === '/' ? '' : stateDir}/${queueFolderName}`;

const entryName = (tenant: string, id: string) => `${tenant}.${id}.entry`;
const decisionName = (tenant: string, id: string) => `${tenant}.${id}.decision`;

const checkStateDir = (stateDir: unknown): string => {
  if (typeof stateDir !== 'string' || !isNormalizedAbsolutePath(stateDir)) {
    throw new TypeError('The queue needs a folder of state.');
  }
  return stateDir;
};

// One sign per byte, so that a byte outside the signs of a sealed entry
// never turns into one of them.
const latin1 = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'latin1',
  );

/**
 * Prepares the folder of the queue in the folder of state, for the start:
 * creates it with 0700 if it is missing and checks it. The folders of the
 * days come inside on demand.
 *
 * @param stateDir - The checked folder of state.
 * @param fs - The file functions, only for tests.
 * @throws {PrivateFileError} When the folder cannot be used.
 * @throws {TypeError} When the folder of state is no absolute normalised
 *   path.
 * @example
 * ```ts
 * prepareQueueFolder('/srv/ecclium');
 * ```
 */
export function prepareQueueFolder(
  stateDir: string,
  fs: PrivateFileSystem = nodePrivateFileSystem,
): void {
  preparePrivateFolder(folderOf(checkStateDir(stateDir)), fs);
}

/**
 * Makes the queue of approvals of the free core over the folder of state.
 * Every promise rejects with a `TypeError` for a tenant, ID, day, sealed
 * entry or decision that does not fit, with a `PrivateFileError` when a
 * folder or a file cannot be used, `put` with an `Error` for an entry that
 * is kept or decided already, and `decide` with an `Error` for an entry
 * that is decided already or not there. `list` and `get` give a file that
 * holds no sealed entry or no decision as an item with neither, and
 * destroy an entry beside its decision without reading it.
 *
 * @param options - The folder of state, the ID of the process and, for
 *   tests, the file functions.
 * @returns The queue, frozen. It holds no entry, only the folder.
 * @throws {TypeError} When the folder of state or the ID of the process is
 *   invalid.
 * @example
 * ```ts
 * const queue = createFileApprovalQueue({ stateDir, pid: process.pid });
 * await queue.put(ctx, { id, day, sealed });
 * ```
 */
export function createFileApprovalQueue(
  options: FileApprovalQueueOptions,
): ApprovalQueue {
  const stateDir = ownData(options, 'stateDir');
  const pid = ownData(options, 'pid');
  const fs = (ownData(options, 'fs') ??
    nodePrivateFileSystem) as PrivateFileSystem;
  checkStateDir(stateDir);
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1) {
    throw new TypeError('The queue needs a process.');
  }
  const folder = folderOf(stateDir as string);
  const dayFolderOf = (day: IsoDate): string => `${folder}/${day}`;

  // The folders of the days, oldest first. A name that is no day is no
  // folder of this store and stays as it is.
  const days = (): IsoDate[] => listPrivateFolder(folder, fs).filter(isIsoDate);

  // An entry, nothing when its file is not there, or `damaged` when the
  // file holds no entry of the form this store writes.
  const readEntry = (
    tenant: string,
    id: string,
    day: IsoDate,
  ):
    | { readonly entry: SealedQueueEntry; readonly actor?: Actor }
    | typeof damaged
    | undefined => {
    const bytes = readPrivateFile(
      dayFolderOf(day),
      entryName(tenant, id),
      maxEntryBytes,
      fs,
    );
    if (bytes === undefined) return undefined;
    const text = entryTextOf(latin1(bytes));
    if (text === undefined || !isSealed(text.sealed)) return damaged;
    const entry = Object.freeze({ id, day, sealed: text.sealed });
    return text.actor === undefined ? { entry } : { entry, actor: text.actor };
  };

  // A decision, nothing when its file is not there, or `damaged` when the
  // file holds no decision of the form this store writes.
  const readDecision = (
    tenant: string,
    id: string,
    day: IsoDate,
  ): QueueDecision | typeof damaged | undefined => {
    const bytes = readPrivateFile(
      dayFolderOf(day),
      decisionName(tenant, id),
      maxDecisionBytes,
      fs,
    );
    if (bytes === undefined) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(latin1(bytes));
    } catch {
      return damaged;
    }
    const keys =
      typeof parsed === 'object' && parsed !== null
        ? Object.keys(parsed).sort().join(',')
        : '';
    const kind = ownData(parsed, 'decision');
    const decidedAt = ownData(parsed, 'decidedAt');
    if (
      keys !== 'decidedAt,decision,v' ||
      ownData(parsed, 'v') !== 1 ||
      !(queueDecisionKinds as readonly unknown[]).includes(kind) ||
      !isTime(decidedAt)
    ) {
      return damaged;
    }
    return Object.freeze({
      id,
      day,
      decision: kind as QueueDecisionKind,
      decidedAt,
    });
  };

  // One item. An entry beside its decision is what a stop between the two
  // left: it goes here, unread, so that neither a damaged rest nor a sound
  // one stops a listing; when that fails, the next look tries again (ADR
  // 0031). A file that holds no entry or no decision of this store's form
  // gives an item with neither, which the keeper lists as damaged and
  // nobody can approve; one damaged file stops no other item.
  const itemOf = (
    tenant: string,
    id: string,
    day: IsoDate,
  ): QueueItem | undefined => {
    const decision = readDecision(tenant, id, day);
    if (decision !== undefined) {
      try {
        destroyPrivateFile(
          dayFolderOf(day),
          entryName(tenant, id),
          maxEntryBytes,
          fs,
        );
      } catch {
        // The rest stays until the next look or the retention.
      }
      return Object.freeze(
        decision === damaged ? { id, day } : { id, day, decision },
      );
    }
    const kept = readEntry(tenant, id, day);
    if (kept === undefined) return undefined;
    if (kept === damaged) return Object.freeze({ id, day });
    return Object.freeze({
      id,
      day,
      ...(kept.actor === undefined ? {} : { actor: kept.actor }),
      entry: kept.entry,
    });
  };

  const put = (ctx: TenantContext, value: SealedQueueEntry): void => {
    const tenant = tenantOf(ctx);
    const actor = actorOf(ctx);
    const entry = checkEntry(value);
    const dayFolder = dayFolderOf(entry.day);
    // Only the folder of the day: the folder of the queue is the start's,
    // and without it nothing is queued.
    preparePrivateFolder(dayFolder, fs);
    // An ID that was decided stays decided: its entry is not put again.
    if (readDecision(tenant, entry.id, entry.day) !== undefined) {
      throw new Error('The entry is decided already.');
    }
    const written = writePrivateFileOnce(
      dayFolder,
      entryName(tenant, entry.id),
      Buffer.from(`${actorLineOf(actor)}${entry.sealed}`, 'utf8'),
      { pid, fs },
    );
    // The first entry stays; whatever the second holds is not compared.
    if (written === 'exists') throw new Error('The entry is kept already.');
  };

  const list = (ctx: TenantContext): readonly QueueItem[] => {
    const tenant = tenantOf(ctx);
    const prefix = `${tenant}.`;
    const items: QueueItem[] = [];
    for (const day of days()) {
      const ids = new Set<string>();
      for (const name of listPrivateFolder(dayFolderOf(day), fs)) {
        // Only names of this store and of this tenant: a tenant holds no
        // dot, so the first dot of a name ends its tenant.
        if (!name.startsWith(prefix) || !itemName.test(name)) continue;
        ids.add(name.slice(prefix.length, prefix.length + 36));
      }
      for (const id of [...ids].sort()) {
        const item = itemOf(tenant, id, day);
        if (item !== undefined) items.push(item);
      }
    }
    return Object.freeze(items);
  };

  const get = (ctx: TenantContext, id: string): QueueItem | undefined => {
    const tenant = tenantOf(ctx);
    const checked = checkId(id);
    for (const day of days()) {
      const item = itemOf(tenant, checked, day);
      if (item !== undefined) return item;
    }
    return undefined;
  };

  const decide = (ctx: TenantContext, value: QueueDecision): void => {
    const tenant = tenantOf(ctx);
    const decision = checkDecision(value);
    // A day without its folder holds no entry; the folder is not made.
    if (!days().includes(decision.day)) {
      throw new Error('There is no entry to decide.');
    }
    const dayFolder = dayFolderOf(decision.day);
    const name = entryName(tenant, decision.id);
    // Whether the entry is there, not what it holds: a damaged entry is
    // destroyed all the same.
    const there =
      readPrivateFile(dayFolder, name, maxEntryBytes, fs) !== undefined;
    if (!there) {
      throw new Error(
        readDecision(tenant, decision.id, decision.day) === undefined
          ? 'There is no entry to decide.'
          : 'The entry is decided already.',
      );
    }
    const written = writePrivateFileOnce(
      dayFolder,
      decisionName(tenant, decision.id),
      Buffer.from(
        JSON.stringify({
          v: 1,
          decision: decision.decision,
          decidedAt: decision.decidedAt,
        }),
        'utf8',
      ),
      { pid, fs },
    );
    // The content goes once the decision has its name, and also after a
    // second decision, so that whatever a stop between the two left is
    // gone now (ADR 0031).
    destroyPrivateFile(dayFolder, name, maxEntryBytes, fs);
    if (written === 'exists') throw new Error('The entry is decided already.');
  };

  // Destroys every file in the folders of the days before the cut and then
  // the empty folders. An entry that stays does not stop the others: the
  // loop goes on and only afterwards reports that one stayed, so that a
  // single bad entry never keeps every later one (ADR 0031).
  const purgeBefore = (day: IsoDate): number => {
    const cut = checkDay(day);
    let removed = 0;
    let stayed = false;
    for (const name of days()) {
      if (name >= cut) continue;
      const dayFolder = dayFolderOf(name);
      try {
        // A name no private file may have, such as `.DS_Store` that a file
        // manager leaves, is refused by its form and stays with its folder,
        // without failing the purge.
        let foreign = false;
        for (const entry of listPrivateFolder(dayFolder, fs)) {
          try {
            if (
              destroyPrivateFile(dayFolder, entry, maxEntryBytes, fs) &&
              itemName.test(entry)
            ) {
              removed += 1;
            }
          } catch (error) {
            if (error instanceof TypeError) foreign = true;
            else stayed = true;
          }
        }
        if (!foreign) removePrivateFolder(dayFolder, fs);
      } catch {
        stayed = true;
      }
    }
    if (stayed) throw new PrivateFileError('unsafe');
    return removed;
  };

  // Every refusal is a rejected promise, as for a store that keeps its
  // entries elsewhere: what the executor throws rejects the promise.
  return Object.freeze({
    __proto__: null,
    put: (ctx: TenantContext, entry: SealedQueueEntry): Promise<void> =>
      new Promise((resolve) => {
        put(ctx, entry);
        resolve();
      }),
    list: (ctx: TenantContext): Promise<readonly QueueItem[]> =>
      new Promise((resolve) => {
        resolve(list(ctx));
      }),
    get: (ctx: TenantContext, id: string): Promise<QueueItem | undefined> =>
      new Promise((resolve) => {
        resolve(get(ctx, id));
      }),
    decide: (ctx: TenantContext, decision: QueueDecision): Promise<void> =>
      new Promise((resolve) => {
        decide(ctx, decision);
        resolve();
      }),
    purgeBefore: (day: IsoDate): Promise<number> =>
      new Promise((resolve) => {
        resolve(purgeBefore(day));
      }),
  });
}
