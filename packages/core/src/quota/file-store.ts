/**
 * The store of quotas of the free core (ADR 0063): one file per tenant and
 * UTC day in the folder `quota` of the folder of state, the folder with
 * 0700, the file with 0600. It holds counters only, one per actor and key.
 *
 * The counters of decisions about entries of the queue of approvals (ADR
 * 0029) lie apart, in a file of their own per tenant and day of the entry,
 * `<tenant>-<day>.approvals.json`, without an actor and with nothing but
 * hashes and counts. So do the counters of the memory of runs of the
 * routines (ADR 0034), in `<tenant>-<day>.runs-<routine>.json` per tenant,
 * UTC day of the trigger and routine, so that no routine fills the file of
 * another, with nothing but the ID of the routine, its trigger and counts. The files of the other counters go on the first count of a new
 * day; those of decisions stay through the day 15 after their own, the 14
 * days an entry waits and one more, those of runs through the day 32
 * after their own, the 31 days a trigger can be due and one more, and go
 * after that.
 *
 * Two processes share the file. Every change runs under a lock file made
 * with O_EXCL, which holds the ID of the process, the host and the time,
 * and goes through a temporary file, `fsync` and a rename, so that a
 * reader always sees a whole file, and then a `fsync` of the folder, so
 * that the new name outlasts a crash of the system. A lock older than ten
 * seconds counts as left behind and is replaced. Within one process the
 * changes run one after the other. Like the audit file, every file is
 * opened without following a link and checked on its descriptor (ADR
 * 0028). Nothing here names a path in what it throws or returns.
 *
 * Only the composition root reaches it, through the subpath
 * `./composition` of core.
 *
 * @packageDocumentation
 */
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { isProxy } from 'node:util/types';

import {
  approvalCountDays,
  type Clock,
  type IsoDate,
  isApprovalQuotaKey,
  isIsoDate,
  isLastUseKey,
  isQuotaKey,
  isRunQuotaKey,
  lastUseKeepDays,
  type LastUseKey,
  type Logger,
  type QuotaKey,
  quotaKeys,
  type QuotaStore,
  runCountDays,
  runQuotaDayOf,
  type TenantContext,
  type TenantId,
} from '@ecclium/mcp-churchtools-plugin-api';

import { actorKinds, isActorId } from '../audit/schema.js';
import { isNormalizedAbsolutePath, quotaDirName } from '../config/state-dir.js';
import { isTenantId } from '../logger/index.js';

export { quotaDirName };

/** The mode of the folder `quota`. */
export const quotaDirMode = 0o700;

/** The mode of a file of quotas and of a lock file. */
export const quotaFileMode = 0o600;

/** How long a change waits for the lock of another before it fails. */
export const lockWaitMs = 2000;

/** The age from which a lock counts as left behind by a process. */
export const orphanLockMs = 10_000;

/** The largest file of quotas the store reads. */
export const maxQuotaFileBytes = 65_536;

/** The most actors one file of quotas holds. */
export const maxQuotaActors = 1000;

/**
 * The most counters of writes of the policy one actor has per day in a
 * file (ADR 0032), beside the read budget. A key only comes from an entry
 * of the policy that matched, so an actor rarely has more than a few; the
 * bound keeps one actor from filling the file that every actor shares.
 */
export const maxWriteKeysPerActor = 64;

/**
 * The most counters of decisions one file of a tenant holds for one day of
 * the queue. At most 100 entries wait at a time, and each decision counts
 * once, so a day rarely has more than a few hundred.
 */
export const maxApprovalKeys = 512;

/**
 * The most counters of the memory of runs one file holds, the file of one
 * routine of a tenant for one day of triggers (ADR 0034). A routine fires
 * at most once an hour and a trigger has at most five counters, so a
 * routine that fires every hour fits even when every trigger needs all its
 * tries, and no routine can fill the file of another.
 */
export const maxRunKeys = 128;

/**
 * The most keys of a last use the file of one tenant holds (ADR 0074). The
 * file of the tokens holds at most 64 entries, and a name that is gone
 * stays at most 365 days, so a tenant rarely has more than a few dozen.
 */
export const maxLastUseKeys = 512;

const dayMs = 86_400_000;

// How long to wait between two attempts at the lock.
const lockRetryMs = 25;

/**
 * Why the folder `quota` cannot be used, frozen. A code never carries the
 * path or the message of the file system.
 */
export const quotaFolderCodes = Object.freeze([
  'quota_folder_platform',
  'quota_folder_unavailable',
  'quota_folder_unsafe',
] as const);

/** Why the folder `quota` cannot be used. */
export type QuotaFolderCode = (typeof quotaFolderCodes)[number];

/** What the store learns about an open descriptor or a path. */
export interface QuotaFileStats {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  readonly uid: number;
  readonly mode: number;
  readonly nlink: number;
  readonly size: number;
  readonly dev: number;
  readonly ino: number;
  readonly mtimeMs: number;
}

/**
 * The file functions the store uses. A test passes its own for what it
 * cannot build on disk, such as a file of another owner.
 */
export interface QuotaFileSystem {
  readonly mkdirSync: (path: string, mode: number) => void;
  readonly openSync: (path: string, flags: number, mode?: number) => number;
  readonly fstatSync: (fd: number) => QuotaFileStats;
  readonly lstatSync: (path: string) => QuotaFileStats;
  readonly readSync: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => number;
  readonly writeSync: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
  ) => number;
  readonly fsyncSync: (fd: number) => void;
  readonly closeSync: (fd: number) => void;
  readonly renameSync: (from: string, to: string) => void;
  readonly linkSync: (existing: string, path: string) => void;
  readonly unlinkSync: (path: string) => void;
  readonly readdirSync: (path: string) => string[];
  /** The ID of the user, or undefined on a platform without one. */
  readonly getuid: () => number | undefined;
  readonly constants: Readonly<Record<string, number | undefined>>;
}

const nodeFileSystem: QuotaFileSystem = Object.freeze({
  mkdirSync: (path: string, mode: number) => {
    // Never recursive: a recursive mkdir succeeds silently when the path
    // is a link to a folder.
    mkdirSync(path, { mode });
  },
  openSync,
  fstatSync,
  lstatSync,
  readSync,
  writeSync,
  fsyncSync,
  closeSync,
  renameSync,
  linkSync,
  unlinkSync,
  readdirSync: (path: string) => readdirSync(path),
  getuid: () => process.getuid?.(),
  constants,
});

/** What {@link createFileQuotaStore} needs. */
export interface FileQuotaStoreOptions {
  /** The checked folder of state, an absolute normalised path. */
  readonly stateDir: string;
  /**
   * The clock for the age and the wait of a lock and for the day before
   * which {@link FileQuotaStore.pruneLastUses} removes the last uses.
   */
  readonly clock: Clock;
  /** The ID of the process, written into the lock. */
  readonly pid: number;
  /** The name of the host, written into the lock. */
  readonly host: string;
  /** The file functions, only for tests. */
  readonly fs?: QuotaFileSystem;
  /** Waits between two attempts at a lock, only for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * Receives `quota_file_full`, without a field, when a count does not fit
   * its file: past 64 KiB, the actors, the counters of writes of one actor
   * or the counters of a file of its own (ADR 0063). The count fails all
   * the same, as every other failure of the store.
   */
  readonly logger?: Logger;
}

/**
 * The store of quotas of the free core: the port, and for the composition
 * root the removal of the days of the last use past their retention by
 * the clock of the store (ADR 0074). The port has no such method, because
 * a store of another kind keeps its own retention.
 */
export interface FileQuotaStore extends QuotaStore {
  /**
   * Removes the days of the last use of a tenant that lie more than
   * `lastUseKeepDays` days before the UTC day of the clock, under the lock
   * of the file, so that a day stays at most that long also when no later
   * sign-in notes one. The file goes when no day is left. A file with
   * nothing to remove costs one read and no lock.
   *
   * @param tenantId - The tenant whose file is looked at.
   * @returns How many days it removed. It rejects with the fixed error
   *   when the file system fails, the file is not one the store wrote or
   *   the clock gives no day, and with a `TypeError` for a tenant that
   *   does not fit.
   */
  readonly pruneLastUses: (tenantId: TenantId) => Promise<number>;
}

// One error for every failure of the file system, so that no path and no
// message of the system leaves the store.
const unavailable = (): Error => new Error('The store of quotas failed.');

const errorCode = (error: unknown): unknown => {
  if (typeof error !== 'object' || error === null || isProxy(error)) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(error, 'code')?.value;
};

// An own data property; a getter of a caller never runs.
const ownData = (target: unknown, key: string): unknown => {
  if (typeof target !== 'object' || target === null || isProxy(target)) {
    return undefined;
  }
  const property = Object.getOwnPropertyDescriptor(target, key);
  return property !== undefined && Object.hasOwn(property, 'value')
    ? property.value
    : undefined;
};

// A folder or a file of the user, without rights for the group or others.
const isPrivate = (stats: QuotaFileStats, uid: number): boolean =>
  stats.uid === uid && (stats.mode & 0o077) === 0;

const platformFlags = (
  fs: QuotaFileSystem,
):
  | {
      readonly read: number;
      readonly create: number;
      readonly folder: number;
      readonly uid: number;
    }
  | undefined => {
  const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NOCTTY } =
    fs.constants;
  const { O_DIRECTORY, O_NONBLOCK } = fs.constants;
  const uid = fs.getuid();
  if (
    O_RDONLY === undefined ||
    O_WRONLY === undefined ||
    O_CREAT === undefined ||
    O_EXCL === undefined ||
    O_NOFOLLOW === undefined ||
    O_NOCTTY === undefined ||
    O_DIRECTORY === undefined ||
    O_NONBLOCK === undefined ||
    uid === undefined
  ) {
    return undefined;
  }
  return {
    // O_NONBLOCK, so that a FIFO in place of the file never holds the
    // open; a regular file reads as before.
    read: O_RDONLY | O_NOFOLLOW | O_NOCTTY | O_NONBLOCK,
    create: O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_NOCTTY,
    folder: O_RDONLY | O_DIRECTORY | O_NOFOLLOW,
    uid,
  };
};

const folderOf = (stateDir: string): string =>
  `${stateDir === '/' ? '' : stateDir}/${quotaDirName}`;

/**
 * Creates the folder `quota` with 0700 if it is missing, never
 * recursively, and checks it through a descriptor opened without following
 * a link: a folder of the user without rights for others. The first stage
 * of the start runs it before the second loads, with nothing but `node:fs`.
 *
 * @param stateDir - The checked folder of state.
 * @param fs - The file functions, only for tests.
 * @returns Whether the folder can be used, or the code of the first check
 *   that failed.
 * @throws {TypeError} When the folder of state is no absolute normalised
 *   path.
 * @example
 * ```ts
 * const prepared = prepareQuotaFolder(stateDir);
 * if (!prepared.ok) report(prepared.code);
 * ```
 */
export function prepareQuotaFolder(
  stateDir: string,
  fs: QuotaFileSystem = nodeFileSystem,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly code: QuotaFolderCode } {
  if (typeof stateDir !== 'string' || !isNormalizedAbsolutePath(stateDir)) {
    throw new TypeError('The store of quotas needs a folder of state.');
  }
  const refuse = (code: QuotaFolderCode) =>
    Object.freeze({ __proto__: null, ok: false as const, code });
  const flags = platformFlags(fs);
  if (flags === undefined) return refuse('quota_folder_platform');
  const folder = folderOf(stateDir);
  try {
    fs.mkdirSync(folder, quotaDirMode);
  } catch (error) {
    if (errorCode(error) !== 'EEXIST')
      return refuse('quota_folder_unavailable');
  }
  let fd: number;
  try {
    fd = fs.openSync(folder, flags.folder);
  } catch (error) {
    const code = errorCode(error);
    return refuse(
      code === 'ELOOP' || code === 'ENOTDIR' || code === 'EMLINK'
        ? 'quota_folder_unsafe'
        : 'quota_folder_unavailable',
    );
  }
  try {
    const stats = fs.fstatSync(fd);
    return stats.isDirectory() && isPrivate(stats, flags.uid)
      ? Object.freeze({ __proto__: null, ok: true as const })
      : refuse('quota_folder_unsafe');
  } catch {
    return refuse('quota_folder_unsafe');
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Only the folder was open, and its check is done.
    }
  }
}

/** Device and inode of a file or folder. */
interface Identity {
  readonly dev: number;
  readonly ino: number;
}

/** A lock this process holds: where it lies and what it wrote into it. */
interface HeldLock extends Identity {
  readonly bytes: Uint8Array;
}

/** The counters of one tenant and day: per actor, per key. */
type Counts = Record<string, Record<string, number>>;

// The counters of writes of the policy among the keys of one actor.
// The counters of writes of an actor: every key but the fixed ones.
const writeKeysOf = (entry: Readonly<Record<string, number>>): number =>
  Object.keys(entry).filter(
    (key) => !(quotaKeys as readonly string[]).includes(key),
  ).length;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

// A host as the lock records it: printable ASCII only, at most 255 signs.
const safeHost = (host: unknown): string =>
  typeof host === 'string' && /^[\x21-\x7e]{1,255}$/.test(host)
    ? host
    : 'unknown';

// What follows the day in the name of a lock moved aside and of a
// temporary file: the ID of the process and 16 hexadecimal signs.
const staleSuffix = /^\.json\.lock\.\d{1,10}\.[0-9a-f]{16}\.stale$/;
const temporarySuffix = /^\.\d{1,10}\.[0-9a-f]{16}\.tmp$/;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// The counters of a file, or undefined when the file is not one the store
// wrote for this tenant and day.
const parseCounts = (
  text: string,
  tenantId: string,
  day: IsoDate,
): Counts | undefined => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (
    ownData(data, 'v') !== 1 ||
    ownData(data, 'tenant') !== tenantId ||
    ownData(data, 'day') !== day
  ) {
    return undefined;
  }
  const counts = ownData(data, 'counts');
  if (typeof counts !== 'object' || counts === null || Array.isArray(counts)) {
    return undefined;
  }
  const actors = Object.keys(counts);
  if (actors.length > maxQuotaActors) return undefined;
  const result: Counts = Object.create(null) as Counts;
  for (const actor of actors) {
    const entry = ownData(counts, actor);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return undefined;
    }
    const kept = Object.create(null) as Record<string, number>;
    for (const key of Object.keys(entry)) {
      const value = ownData(entry, key);
      // A counter of a decision or of a run belongs in its own file only.
      if (
        !isQuotaKey(key) ||
        isApprovalQuotaKey(key) ||
        isRunQuotaKey(key) ||
        !isCount(value)
      ) {
        return undefined;
      }
      kept[key] = value;
    }
    if (writeKeysOf(kept) > maxWriteKeysPerActor) return undefined;
    result[actor] = kept;
  }
  return result;
};

/**
 * A kind of counters that belong to the tenant alone and stay for a fixed
 * number of days after their own, in a file of their own per tenant and
 * day: the decisions about entries of the queue, and the memory of runs
 * with a file per routine as well.
 */
interface KeptKind {
  /**
   * What the name of the file of a key holds between the day and
   * `.json`: `.approvals`, or `.runs-` and the ID of the routine.
   */
  readonly partOf: (key: string) => string;
  /** The field of its file that holds the counters. */
  readonly field: 'approvals' | 'runs';
  readonly isKey: (value: unknown) => boolean;
  readonly maxKeys: number;
  /** How many days after its day a file stays at least. */
  readonly keptDays: number;
  /**
   * What follows the day in the name of its file and of what a process
   * leaves of it: the file, its lock, a lock moved aside, and a temporary
   * file.
   */
  readonly leftOver: RegExp;
}

const keptKinds: readonly KeptKind[] = Object.freeze([
  Object.freeze({
    partOf: () => '.approvals',
    field: 'approvals',
    isKey: isApprovalQuotaKey,
    maxKeys: maxApprovalKeys,
    keptDays: approvalCountDays,
    leftOver:
      /^\.approvals\.(?:json(?:\.lock(?:\.\d{1,10}\.[0-9a-f]{16}\.stale)?)?|\d{1,10}\.[0-9a-f]{16}\.tmp)$/,
  } as const),
  Object.freeze({
    // The ID of the routine is the second part of the key, checked by its
    // pattern: letters, digits and dashes, no point and no slash.
    partOf: (key: string) => `.runs-${String(key.split(':')[1])}`,
    field: 'runs',
    isKey: isRunQuotaKey,
    maxKeys: maxRunKeys,
    keptDays: runCountDays,
    leftOver:
      /^\.runs-[a-z0-9][a-z0-9-]{0,62}\.(?:json(?:\.lock(?:\.\d{1,10}\.[0-9a-f]{16}\.stale)?)?|\d{1,10}\.[0-9a-f]{16}\.tmp)$/,
  } as const),
]);

// The counters of a file of a kept kind, or undefined when the file is not
// one the store wrote for this tenant, day and part of the name.
const parseKept = (
  kind: KeptKind,
  part: string,
  text: string,
  tenantId: string,
  day: IsoDate,
): Record<string, number> | undefined => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (
    ownData(data, 'v') !== 1 ||
    ownData(data, 'tenant') !== tenantId ||
    ownData(data, 'day') !== day
  ) {
    return undefined;
  }
  const counters = ownData(data, kind.field);
  if (
    typeof counters !== 'object' ||
    counters === null ||
    Array.isArray(counters)
  ) {
    return undefined;
  }
  const keys = Object.keys(counters);
  if (keys.length > kind.maxKeys) return undefined;
  const kept = Object.create(null) as Record<string, number>;
  for (const key of keys) {
    const value = ownData(counters, key);
    if (!kind.isKey(key) || kind.partOf(key) !== part || !isCount(value)) {
      return undefined;
    }
    kept[key] = value;
  }
  return kept;
};

// The days of the last uses in the file of a tenant, or undefined when the
// file is not one the store wrote for this tenant (ADR 0074).
const parseLastUses = (
  text: string,
  tenantId: string,
): Record<string, IsoDate> | undefined => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (ownData(data, 'v') !== 1 || ownData(data, 'tenant') !== tenantId) {
    return undefined;
  }
  const days = ownData(data, 'lastUse');
  if (typeof days !== 'object' || days === null || Array.isArray(days)) {
    return undefined;
  }
  const keys = Object.keys(days);
  if (keys.length > maxLastUseKeys) return undefined;
  const kept = Object.create(null) as Record<string, IsoDate>;
  for (const key of keys) {
    const value = ownData(days, key);
    if (!isLastUseKey(key) || !isIsoDate(value)) return undefined;
    kept[key] = value;
  }
  return kept;
};

/**
 * Builds the store of quotas over the folder `quota` of the folder of
 * state, which {@link prepareQuotaFolder} made. Each file belongs to one
 * tenant and UTC day; the store takes tenant and actor from the context
 * and checks them, the key and the day before it builds a name. Files of
 * the same tenant for earlier days it removes when it first counts on a
 * new day, files of decisions once they are older than
 * `approvalCountDays` and files of runs once they are older than
 * `runCountDays` by its clock.
 *
 * @param options - Folder of state, clock, process, host and, for tests,
 *   the file functions and the wait.
 * @returns The store, frozen. Its promises reject with a fixed error when
 *   the file system fails, the file is not one it wrote or the lock of
 *   another process does not clear in time, and with a `TypeError` for a
 *   tenant, actor, key or day that does not fit.
 * @throws {TypeError} When the folder of state, the clock or the process
 *   ID is invalid.
 * @example
 * ```ts
 * const store = createFileQuotaStore({ stateDir, clock: systemClock,
 *   pid: process.pid, host: hostname() });
 * await store.increment(ctx, 'special_reads', day);
 * ```
 */
export function createFileQuotaStore(
  options: FileQuotaStoreOptions,
): FileQuotaStore {
  const { stateDir, clock, pid, fs = nodeFileSystem } = options;
  if (
    typeof stateDir !== 'string' ||
    !isNormalizedAbsolutePath(stateDir) ||
    typeof (clock as Partial<Clock> | null)?.now !== 'function' ||
    !Number.isSafeInteger(pid) ||
    pid < 1
  ) {
    throw new TypeError(
      'The store of quotas needs a folder of state, a clock and a process ID.',
    );
  }
  const host = safeHost(options.host);
  // A count that does not fit its file fails closed like any other, with
  // a line of its own, so that the operator can tell a full file from a
  // broken one (ADR 0063).
  const full = (): Error => {
    options.logger?.warn('quota_file_full');
    return unavailable();
  };
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const folder = folderOf(stateDir);
  // The days already cleaned up, per tenant, so that the folder is listed
  // once a day and not on every call; the files of decisions and of runs
  // by the day of the clock.
  const cleaned = new Map<string, string>();
  const cleanedKept = new Map<string, string>();
  // The changes of this process, one after the other.
  let queue: Promise<unknown> = Promise.resolve();

  // Tenant, actor, key and day, checked before any name is built from
  // them, whoever calls the store.
  const subjectOf = (
    ctx: TenantContext,
    key: QuotaKey,
    day: IsoDate,
  ): { readonly tenantId: string; readonly actor: string } => {
    const tenantId = ownData(ctx, 'tenantId');
    const actor = ownData(ctx, 'actor');
    const kind = ownData(actor, 'kind');
    const id = ownData(actor, 'id');
    if (!isTenantId(tenantId)) throw new TypeError('The tenant is invalid.');
    if (!(actorKinds as readonly unknown[]).includes(kind) || !isActorId(id)) {
      throw new TypeError('The actor is invalid.');
    }
    if (!isQuotaKey(key)) throw new TypeError('The key is unknown.');
    if (!isIsoDate(day)) throw new TypeError('The day is invalid.');
    // A counter of a run lies in the file of the day of its trigger only,
    // so that it goes with that file and no other day holds a second one.
    if (isRunQuotaKey(key) && runQuotaDayOf(key) !== day) {
      throw new TypeError('The day is not the one of the trigger.');
    }
    return { tenantId, actor: `${String(kind)}:${id}` };
  };

  const flagsOrFail = () => {
    const flags = platformFlags(fs);
    if (flags === undefined) throw unavailable();
    return flags;
  };

  // The folder must still be a folder of the user and no link. Its device
  // and inode are kept, so that every later step can see whether the
  // folder was swapped in the meantime, as the audit file does (ADR 0028).
  const checkFolder = (uid: number): Identity => {
    let stats: QuotaFileStats;
    try {
      stats = fs.lstatSync(folder);
    } catch {
      throw unavailable();
    }
    if (
      stats.isSymbolicLink() ||
      !stats.isDirectory() ||
      !isPrivate(stats, uid)
    ) {
      throw unavailable();
    }
    return { dev: stats.dev, ino: stats.ino };
  };

  // The folder is still the one checked.
  const sameFolder = (checked: Identity): void => {
    let now: QuotaFileStats;
    try {
      now = fs.lstatSync(folder);
    } catch {
      throw unavailable();
    }
    if (
      now.isSymbolicLink() ||
      now.dev !== checked.dev ||
      now.ino !== checked.ino
    ) {
      throw unavailable();
    }
  };

  // The open descriptor is still what the path leads to, in the folder
  // checked.
  const samePlace = (
    stats: QuotaFileStats,
    path: string,
    checked: Identity,
  ): void => {
    let atPath: QuotaFileStats;
    try {
      atPath = fs.lstatSync(path);
    } catch {
      throw unavailable();
    }
    if (atPath.dev !== stats.dev || atPath.ino !== stats.ino) {
      throw unavailable();
    }
    sameFolder(checked);
  };

  const readAll = (fd: number, size: number): Uint8Array => {
    // One byte more than the size, so that a file that grew is noticed.
    const buffer = new Uint8Array(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const read = fs.readSync(
        fd,
        buffer,
        offset,
        buffer.length - offset,
        offset,
      );
      if (read === 0) break;
      offset += read;
    }
    if (offset !== size) throw unavailable();
    return buffer.subarray(0, size);
  };

  // The text of a file, or undefined when there is no file yet.
  const readText = (
    path: string,
    flags: { readonly read: number; readonly uid: number },
    checked: Identity,
  ): string | undefined => {
    let fd: number;
    try {
      fd = fs.openSync(path, flags.read);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw unavailable();
    }
    try {
      const stats = fs.fstatSync(fd);
      if (
        !stats.isFile() ||
        !isPrivate(stats, flags.uid) ||
        stats.nlink !== 1 ||
        stats.size > maxQuotaFileBytes
      ) {
        throw unavailable();
      }
      samePlace(stats, path, checked);
      try {
        return decoder.decode(readAll(fd, stats.size));
      } catch {
        throw unavailable();
      }
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // The file was only read.
      }
    }
  };

  // The counters in the file, or none when there is no file yet.
  const readCounts = (
    path: string,
    tenantId: string,
    day: IsoDate,
    flags: { readonly read: number; readonly uid: number },
    checked: Identity,
  ): Counts => {
    const text = readText(path, flags, checked);
    if (text === undefined) return Object.create(null) as Counts;
    const counts = parseCounts(text, tenantId, day);
    if (counts === undefined) throw unavailable();
    return counts;
  };

  // The counters of a kept kind in their file, or none without a file yet.
  const readKept = (
    kind: KeptKind,
    part: string,
    path: string,
    tenantId: string,
    day: IsoDate,
    flags: { readonly read: number; readonly uid: number },
    checked: Identity,
  ): Record<string, number> => {
    const text = readText(path, flags, checked);
    if (text === undefined)
      return Object.create(null) as Record<string, number>;
    const counters = parseKept(kind, part, text, tenantId, day);
    if (counters === undefined) throw unavailable();
    return counters;
  };

  const writeAll = (fd: number, bytes: Uint8Array): void => {
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (written <= 0) throw unavailable();
      offset += written;
    }
  };

  // Flushes the folder after a rename, so that the new name outlasts a
  // crash of the system: the fsync of a file keeps its bytes, not its name.
  // A file system that cannot flush a folder answers EINVAL or ENOTSUP and
  // is taken as it is. Any other failure is reported as one, although the
  // file already has its name: the count then fails after it was made, and
  // a second try counts once more, never less (ADR 0063).
  const flushFolder = (flags: { readonly folder: number }): void => {
    const fd = fs.openSync(folder, flags.folder);
    try {
      fs.fsyncSync(fd);
    } catch (error) {
      const code = errorCode(error);
      if (code !== 'EINVAL' && code !== 'ENOTSUP') throw unavailable();
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // The descriptor is given up either way.
      }
    }
  };

  // A new file under a name no other process uses, written whole and
  // flushed before the rename makes it the file, and the folder flushed
  // after it. `part` is what the name of the file holds between the day
  // and the end: nothing for the counters, `.approvals` for the decisions,
  // `.runs` for the memory of runs.
  const writeRecord = (
    path: string,
    tenantId: string,
    day: IsoDate,
    part: string,
    record: Readonly<Record<string, unknown>>,
    flags: { readonly create: number; readonly folder: number },
    checked: Identity,
  ): void => {
    replaceFile(
      path,
      `${tenantId}-${day}${part}`,
      { v: 1, tenant: tenantId, day, ...record },
      flags,
      checked,
    );
  };

  // The same for any file of the store: `stem` is its name without the
  // end, which the temporary file takes with a point before it.
  const replaceFile = (
    path: string,
    stem: string,
    record: Readonly<Record<string, unknown>>,
    flags: { readonly create: number; readonly folder: number },
    checked: Identity,
  ): void => {
    const bytes = encoder.encode(`${JSON.stringify(record)}\n`);
    if (bytes.length > maxQuotaFileBytes) throw full();
    const temporary = `${folder}/.${stem}.${String(pid)}.${randomBytes(8).toString('hex')}.tmp`;
    let fd: number;
    try {
      fd = fs.openSync(temporary, flags.create, quotaFileMode);
    } catch {
      throw unavailable();
    }
    let moved = false;
    try {
      samePlace(fs.fstatSync(fd), temporary, checked);
      writeAll(fd, bytes);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = -1;
      sameFolder(checked);
      fs.renameSync(temporary, path);
      moved = true;
      flushFolder(flags);
    } catch {
      throw unavailable();
    } finally {
      if (fd >= 0) {
        try {
          fs.closeSync(fd);
        } catch {
          // The file is removed below in any case.
        }
      }
      if (!moved) {
        try {
          fs.unlinkSync(temporary);
        } catch {
          // A file left behind holds only counters.
        }
      }
    }
  };

  // Takes the lock of a file, or fails once the wait is over. A lock older
  // than orphanLockMs is moved aside under a name of this process and
  // removed; if what was moved is not the lock that was judged old, another
  // process took the place in between, and it is put back. Every path
  // through the loop either waits, ends, or meets the deadline, so that a
  // lock it cannot clear never holds the process.
  const lock = async (
    path: string,
    flags: { readonly create: number },
    checked: Identity,
  ): Promise<HeldLock> => {
    const deadline = clock.now() + lockWaitMs;
    for (let attempt = 0; ; attempt += 1) {
      if (attempt > 0 && clock.now() >= deadline) throw unavailable();
      let fd: number | undefined;
      try {
        fd = fs.openSync(path, flags.create, quotaFileMode);
      } catch (error) {
        if (errorCode(error) !== 'EEXIST') throw unavailable();
      }
      if (fd !== undefined) {
        try {
          // The random ID makes the content of every lock its own, so that
          // unlock can tell it from a later lock on the same inode.
          const bytes = encoder.encode(
            `${JSON.stringify({ pid, host, ts: new Date(clock.now()).toISOString(), id: randomBytes(8).toString('hex') })}\n`,
          );
          writeAll(fd, bytes);
          const stats = fs.fstatSync(fd);
          samePlace(stats, path, checked);
          return { dev: stats.dev, ino: stats.ino, bytes };
        } catch {
          try {
            fs.unlinkSync(path);
          } catch {
            // The lock is left behind and ages out.
          }
          throw unavailable();
        } finally {
          try {
            fs.closeSync(fd);
          } catch {
            // The lock is in place whether or not the descriptor closes.
          }
        }
      }
      // Gone in between: try again at once. Any other failure ends here,
      // so that the loop never spins on a lock it cannot see.
      let held: QuotaFileStats | undefined;
      try {
        held = fs.lstatSync(path);
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw unavailable();
        held = undefined;
      }
      if (held !== undefined && clock.now() - held.mtimeMs > orphanLockMs) {
        const aside = `${path}.${String(pid)}.${randomBytes(8).toString('hex')}.stale`;
        try {
          fs.renameSync(path, aside);
        } catch (error) {
          // Only a lock another process cleared first is no failure.
          if (errorCode(error) !== 'ENOENT') throw unavailable();
          continue;
        }
        try {
          const moved = fs.lstatSync(aside);
          if (
            moved.dev !== held.dev ||
            moved.ino !== held.ino ||
            moved.mtimeMs !== held.mtimeMs
          ) {
            // A link, not a rename: a lock a third process made in the
            // meantime stays, and only this copy goes.
            try {
              fs.linkSync(aside, path);
            } catch (error) {
              if (errorCode(error) !== 'EEXIST') throw unavailable();
            }
          }
          fs.unlinkSync(aside);
        } catch {
          throw unavailable();
        }
        continue;
      }
      if (held !== undefined) await sleep(lockRetryMs);
    }
  };

  // Removes the lock only while it is still this one: the same device and
  // inode, and the same bytes. Linux often gives a new file the inode of
  // one just removed, so a lock another process set after taking this one
  // over can sit on the same inode (ADR 0063). Never throws, so that the
  // result of a count stands.
  const unlock = (
    path: string,
    mine: HeldLock,
    flags: { readonly read: number },
  ): void => {
    let fd: number;
    try {
      fd = fs.openSync(path, flags.read);
    } catch {
      // Gone already, or no longer a file this store may open.
      return;
    }
    let same = false;
    try {
      const stats = fs.fstatSync(fd);
      if (
        stats.isFile() &&
        stats.dev === mine.dev &&
        stats.ino === mine.ino &&
        stats.size === mine.bytes.length
      ) {
        const bytes = readAll(fd, stats.size);
        same = bytes.every((byte, index) => byte === mine.bytes[index]);
      }
    } catch {
      // Not readable as this lock: it stays.
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // The lock was only read.
      }
    }
    if (!same) return;
    try {
      fs.unlinkSync(path);
    } catch {
      // Gone already.
    }
  };

  // Removes the files of the tenant for earlier days, once per day: the
  // file, its lock, a lock moved aside and a temporary file a process left
  // behind. Only names of exactly these forms, and unlink never follows a
  // link.
  const cleanUp = (tenantId: string, day: IsoDate, checked: Identity): void => {
    if (cleaned.get(tenantId) === day) return;
    cleaned.set(tenantId, day);
    let names: string[];
    try {
      sameFolder(checked);
      names = fs.readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const temporary = name.startsWith(`.${tenantId}-`);
      if (!temporary && !name.startsWith(`${tenantId}-`)) continue;
      const rest = name.slice(tenantId.length + (temporary ? 2 : 1));
      const earlier = rest.slice(0, 10);
      const suffix = rest.slice(10);
      const leftOver = temporary
        ? temporarySuffix.test(suffix)
        : suffix === '.json' ||
          suffix === '.json.lock' ||
          staleSuffix.test(suffix);
      if (isIsoDate(earlier) && earlier < day && leftOver) {
        try {
          fs.unlinkSync(`${folder}/${name}`);
        } catch {
          // Tried again on the next day.
        }
      }
    }
  };

  // Removes the files of decisions and of runs of the tenant older than
  // their days by the clock, once per day of the clock: the file, its
  // lock, a lock moved aside and a temporary file. A clock that gives no
  // day removes nothing.
  const cleanUpKept = (tenantId: string, checked: Identity): void => {
    let today: string;
    let keptFrom: readonly string[];
    try {
      // A time that is no date throws here as well.
      const now = clock.now();
      today = new Date(now).toISOString().slice(0, 10);
      keptFrom = keptKinds.map((kind) =>
        new Date(now - kind.keptDays * dayMs).toISOString().slice(0, 10),
      );
    } catch {
      return;
    }
    if (cleanedKept.get(tenantId) === today) return;
    cleanedKept.set(tenantId, today);
    let names: string[];
    try {
      sameFolder(checked);
      names = fs.readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const temporary = name.startsWith(`.${tenantId}-`);
      if (!temporary && !name.startsWith(`${tenantId}-`)) continue;
      const rest = name.slice(tenantId.length + (temporary ? 2 : 1));
      const earlier = rest.slice(0, 10);
      const suffix = rest.slice(10);
      // A temporary file starts with a point, every other one does not.
      const old = keptKinds.some(
        (kind, index) =>
          kind.leftOver.test(suffix) &&
          temporary === suffix.endsWith('.tmp') &&
          earlier < String(keptFrom[index]),
      );
      if (isIsoDate(earlier) && old) {
        try {
          fs.unlinkSync(`${folder}/${name}`);
        } catch {
          // Tried again on the next day.
        }
      }
    }
  };

  // Counts a decision about an entry of the queue (ADR 0029) or a counter
  // of the memory of runs (ADR 0034): for the tenant, without an actor, in
  // the file of its kind for the day of the entry or of the trigger, for a
  // run in the file of its routine.
  const incrementKept = async (
    kind: KeptKind,
    tenantId: string,
    key: QuotaKey,
    day: IsoDate,
  ): Promise<number> => {
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    const part = kind.partOf(key);
    const path = `${folder}/${tenantId}-${day}${part}.json`;
    const mine = await lock(`${path}.lock`, flags, checked);
    try {
      const counters = readKept(
        kind,
        part,
        path,
        tenantId,
        day,
        flags,
        checked,
      );
      const value = (counters[key] ?? 0) + 1;
      if (!Number.isSafeInteger(value)) throw unavailable();
      counters[key] = value;
      if (Object.keys(counters).length > kind.maxKeys) throw full();
      writeRecord(
        path,
        tenantId,
        day,
        part,
        { [kind.field]: counters },
        flags,
        checked,
      );
      return value;
    } finally {
      unlock(`${path}.lock`, mine, flags);
      cleanUpKept(tenantId, checked);
    }
  };

  const increment = async (
    ctx: TenantContext,
    key: QuotaKey,
    day: IsoDate,
  ): Promise<number> => {
    const { tenantId, actor } = subjectOf(ctx, key, day);
    const kind = keptKinds.find((entry) => entry.isKey(key));
    if (kind !== undefined) return incrementKept(kind, tenantId, key, day);
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    const path = `${folder}/${tenantId}-${day}.json`;
    const mine = await lock(`${path}.lock`, flags, checked);
    try {
      const counts = readCounts(path, tenantId, day, flags, checked);
      const entry =
        counts[actor] ?? (Object.create(null) as Record<string, number>);
      const value = (entry[key] ?? 0) + 1;
      if (!Number.isSafeInteger(value)) throw unavailable();
      entry[key] = value;
      counts[actor] = entry;
      if (Object.keys(counts).length > maxQuotaActors) throw full();
      // A new counter of writes beyond the bound is not written; the
      // policy treats that as a write it could not count (ADR 0032).
      if (writeKeysOf(entry) > maxWriteKeysPerActor) throw full();
      writeRecord(path, tenantId, day, '', { counts }, flags, checked);
      return value;
    } finally {
      unlock(`${path}.lock`, mine, flags);
      cleanUp(tenantId, day, checked);
      cleanUpKept(tenantId, checked);
    }
  };

  const read = (
    ctx: TenantContext,
    key: QuotaKey,
    day: IsoDate,
  ): Promise<number> => {
    const { tenantId, actor } = subjectOf(ctx, key, day);
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    // A rename replaces the file whole, so a read needs no lock.
    const kind = keptKinds.find((entry) => entry.isKey(key));
    if (kind !== undefined) {
      const part = kind.partOf(key);
      const counters = readKept(
        kind,
        part,
        `${folder}/${tenantId}-${day}${part}.json`,
        tenantId,
        day,
        flags,
        checked,
      );
      return Promise.resolve(counters[key] ?? 0);
    }
    const counts = readCounts(
      `${folder}/${tenantId}-${day}.json`,
      tenantId,
      day,
      flags,
      checked,
    );
    return Promise.resolve(counts[actor]?.[key] ?? 0);
  };

  // The file of the last uses of a tenant (ADR 0074): one per tenant, not
  // per day, so that its name holds no day and the removal of the files
  // of earlier days never sees it.
  const lastUseStem = (tenantId: string): string => `${tenantId}.last-use`;

  // Tenant and key of a last use, checked before any name is built from
  // them.
  const lastUseTenant = (tenantId: unknown, key: unknown): string => {
    if (!isTenantId(tenantId)) throw new TypeError('The tenant is invalid.');
    if (!isLastUseKey(key)) throw new TypeError('The key is unknown.');
    return tenantId;
  };

  const readLastUses = (
    path: string,
    tenantId: string,
    flags: { readonly read: number; readonly uid: number },
    checked: Identity,
  ): Record<string, IsoDate> => {
    const text = readText(path, flags, checked);
    if (text === undefined)
      return Object.create(null) as Record<string, IsoDate>;
    const days = parseLastUses(text, tenantId);
    if (days === undefined) throw unavailable();
    return days;
  };

  // Removes what a process left of the file of the last uses: a temporary
  // file and a lock moved aside. Only under the lock of the file, which
  // every writer of such a file holds, and only names of exactly these
  // forms; unlink never follows a link.
  const cleanUpLastUses = (tenantId: string, checked: Identity): void => {
    let names: string[];
    try {
      sameFolder(checked);
      names = fs.readdirSync(folder);
    } catch {
      return;
    }
    const stem = lastUseStem(tenantId);
    for (const name of names) {
      const leftOver =
        (name.startsWith(`.${stem}.`) &&
          temporarySuffix.test(name.slice(stem.length + 1))) ||
        (name.startsWith(`${stem}.`) &&
          staleSuffix.test(name.slice(stem.length)));
      if (!leftOver) continue;
      try {
        fs.unlinkSync(`${folder}/${name}`);
      } catch {
        // Tried again with the next change.
      }
    }
  };

  const noteLastUse = async (
    tenantId: TenantId,
    key: LastUseKey,
    day: IsoDate,
  ): Promise<void> => {
    const tenant = lastUseTenant(tenantId, key);
    if (!isIsoDate(day)) throw new TypeError('The day is invalid.');
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    const path = `${folder}/${lastUseStem(tenant)}.json`;
    // A day already held, the common case, costs one read and no lock.
    const held = readLastUses(path, tenant, flags, checked)[key];
    if (held !== undefined && held >= day) return;
    const mine = await lock(`${path}.lock`, flags, checked);
    try {
      const days = readLastUses(path, tenant, flags, checked);
      const current = days[key];
      if (current !== undefined && current >= day) return;
      // A day more than lastUseKeepDays before the new one goes.
      const keptFrom = new Date(Date.parse(day) - lastUseKeepDays * dayMs)
        .toISOString()
        .slice(0, 10);
      const kept = Object.create(null) as Record<string, IsoDate>;
      for (const [other, value] of Object.entries(days)) {
        if (value >= keptFrom) kept[other] = value;
      }
      kept[key] = day;
      if (Object.keys(kept).length > maxLastUseKeys) throw unavailable();
      replaceFile(
        path,
        lastUseStem(tenant),
        { v: 1, tenant, lastUse: kept },
        flags,
        checked,
      );
      cleanUpLastUses(tenant, checked);
    } finally {
      unlock(`${path}.lock`, mine, flags);
    }
  };

  const pruneLastUses = async (tenantId: TenantId): Promise<number> => {
    if (!isTenantId(tenantId)) throw new TypeError('The tenant is invalid.');
    let today: string;
    try {
      // A time that is no date throws here as well.
      today = new Date(clock.now()).toISOString().slice(0, 10);
    } catch {
      throw unavailable();
    }
    // The same day noteLastUse keeps from, reckoned from today.
    const keptFrom = new Date(Date.parse(today) - lastUseKeepDays * dayMs)
      .toISOString()
      .slice(0, 10);
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    const path = `${folder}/${lastUseStem(tenantId)}.json`;
    const kept = (days: Record<string, IsoDate>): Record<string, IsoDate> => {
      const result = Object.create(null) as Record<string, IsoDate>;
      for (const [key, value] of Object.entries(days)) {
        if (value >= keptFrom) result[key] = value;
      }
      return result;
    };
    const before = readLastUses(path, tenantId, flags, checked);
    if (Object.keys(kept(before)).length === Object.keys(before).length) {
      return 0;
    }
    const mine = await lock(`${path}.lock`, flags, checked);
    try {
      const days = readLastUses(path, tenantId, flags, checked);
      const left = kept(days);
      const removed = Object.keys(days).length - Object.keys(left).length;
      if (removed === 0) return 0;
      if (Object.keys(left).length === 0) {
        try {
          sameFolder(checked);
          fs.unlinkSync(path);
        } catch {
          throw unavailable();
        }
      } else {
        replaceFile(
          path,
          lastUseStem(tenantId),
          { v: 1, tenant: tenantId, lastUse: left },
          flags,
          checked,
        );
      }
      cleanUpLastUses(tenantId, checked);
      return removed;
    } finally {
      unlock(`${path}.lock`, mine, flags);
    }
  };

  const readLastUse = (
    tenantId: TenantId,
    key: LastUseKey,
  ): IsoDate | undefined => {
    const tenant = lastUseTenant(tenantId, key);
    const flags = flagsOrFail();
    const checked = checkFolder(flags.uid);
    // A rename replaces the file whole, so a read needs no lock.
    return readLastUses(
      `${folder}/${lastUseStem(tenant)}.json`,
      tenant,
      flags,
      checked,
    )[key];
  };

  // Every call becomes a promise, also one whose check throws, and the
  // changes of this process run one after the other.
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };

  return Object.freeze({
    __proto__: null,
    increment: (ctx: TenantContext, key: QuotaKey, day: IsoDate) =>
      serial(() => increment(ctx, key, day)),
    read: (ctx: TenantContext, key: QuotaKey, day: IsoDate) =>
      Promise.resolve().then(() => read(ctx, key, day)),
    noteLastUse: (tenantId: TenantId, key: LastUseKey, day: IsoDate) =>
      serial(() => noteLastUse(tenantId, key, day)),
    readLastUse: (tenantId: TenantId, key: LastUseKey) =>
      Promise.resolve().then(() => readLastUse(tenantId, key)),
    pruneLastUses: (tenantId: TenantId) =>
      serial(() => pruneLastUses(tenantId)),
  });
}
