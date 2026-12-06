/**
 * The bearer tokens of the server over HTTP for `ecclium doctor --http`
 * (ADR 0080, ADR 0074): which name stops holding soon or holds no more,
 * and which name no client has used for long.
 *
 * It reads the file as the server reads it, with the check of owner and
 * rights the loader allowed (ADR 0038), so that doctor refuses what the
 * start refuses and nothing more. A file the server would refuse is a
 * finding: the server over HTTP then does not start.
 *
 * Each name is judged by the entries that hold today, so that the seven
 * days of a rotation, with two entries of one name, give no false
 * finding: the day it stops holding is the latest of them, the day it came
 * into being the earliest. A name whose entries all ended is judged by the
 * last of them. A name whose entries all lie ahead is not judged; that
 * happens only with a clock that was or is wrong.
 *
 * The last use comes from the store of quotas in the folder of state,
 * where the server notes it per name (ADR 0074). A name without a kept day
 * counts from the day it came into being. When the store cannot be read
 * for a name, the use of that name is not checked; the expiry still is.
 *
 * @packageDocumentation
 */
import {
  type BearerTokenEntry,
  type BearerTokensCode,
  type ConfigFileSystem,
  type EccliumConfig,
  readBearerLastUse,
  readBearerTokensFile,
} from '@ecclium/mcp-churchtools-core';
import { createFileQuotaStore } from '@ecclium/mcp-churchtools-core/composition';
import type { IsoDate, QuotaStore } from '@ecclium/mcp-churchtools-plugin-api';

/** A name is a finding when it holds for at most this many more days. */
export const expiringWithinDays = 30;

/** A name is a finding when no client used it for more days than this. */
export const unusedAfterDays = 90;

/** How one name of the file came out. */
export type TokenJudgement =
  | {
      readonly kind: 'judged';
      readonly name: string;
      /** The last day a token of the name holds. */
      readonly expiresAt: IsoDate;
      /** Days from today to that day, below zero when it lies behind. */
      readonly daysLeft: number;
      /**
       * The day of the last use: null when none is kept, undefined when
       * the store could not be read, or when the name holds no more.
       */
      readonly lastUse: IsoDate | null | undefined;
      /** The day the oldest entry that holds today came into being. */
      readonly createdAt: IsoDate;
      /**
       * Days since the last use or, without one, since that day;
       * undefined when the use is not checked.
       */
      readonly daysUnused: number | undefined;
    }
  /** Every entry of the name lies ahead of today. */
  | { readonly kind: 'ahead'; readonly name: string };

/** How the bearer tokens came out. */
export type HttpTokensCheck =
  /** `ECCLIUM_HTTP_TOKENS_FILE` is not set: only OAuth signs in. */
  | { readonly kind: 'unset' }
  /** The server would refuse the file, with the code of the reader. */
  | {
      readonly kind: 'refused';
      readonly code: BearerTokensCode;
      readonly field?: string;
      readonly line?: number;
    }
  /** The names, sorted as `ecclium token list` sorts them. */
  | { readonly kind: 'read'; readonly names: readonly TokenJudgement[] };

/** What the check of the bearer tokens needs. */
export interface HttpTokensOptions {
  /** The configuration of the server over HTTP. */
  readonly config: Pick<
    EccliumConfig,
    'httpTokensFile' | 'secretFileCheck' | 'stateDir'
  >;
  /** The local time, in milliseconds since 1970; it gives the UTC day. */
  readonly now: () => number;
  /** Replaces the store of the last uses, for tests. */
  readonly store?: QuotaStore | undefined;
  /** Replaces the file functions of the reader, for tests. */
  readonly fs?: ConfigFileSystem | undefined;
}

const dayMs = 86_400_000;

const daysBetween = (from: string, to: string): number =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs,
  );

const latest = (days: readonly string[]): string =>
  days.reduce((left, right) => (right > left ? right : left));
const earliest = (days: readonly string[]): string =>
  days.reduce((left, right) => (right < left ? right : left));

// The store of the last uses over the folder of state, or undefined when
// there is none or it cannot be made. It is only read.
const storeOf = (options: HttpTokensOptions): QuotaStore | undefined => {
  if (options.store !== undefined) return options.store;
  const { stateDir } = options.config;
  if (stateDir === undefined) return undefined;
  try {
    return createFileQuotaStore({
      stateDir,
      clock: { now: options.now },
      pid: process.pid,
      host: 'ecclium-doctor',
    });
  } catch {
    return undefined;
  }
};

/**
 * Reads the file of the bearer tokens and judges each name.
 *
 * @param options - The configuration, the clock and, for tests, the store
 *   and the file functions.
 * @returns How the tokens came out, frozen. Its promise never rejects.
 * @example
 * ```ts
 * const tokens = await checkHttpTokens({ config, now: () => Date.now() });
 * ```
 */
export async function checkHttpTokens(
  options: HttpTokensOptions,
): Promise<HttpTokensCheck> {
  const { httpTokensFile, secretFileCheck } = options.config;
  if (httpTokensFile === undefined) return Object.freeze({ kind: 'unset' });
  const read = readBearerTokensFile(
    httpTokensFile,
    options.fs,
    secretFileCheck,
  );
  if (!read.ok) {
    return Object.freeze({
      kind: 'refused',
      code: read.code,
      ...(read.field === undefined ? {} : { field: read.field }),
      ...(read.line === undefined ? {} : { line: read.line }),
    });
  }
  const today = new Date(options.now()).toISOString().slice(0, 10);
  const byName = new Map<string, BearerTokenEntry[]>();
  for (const entry of read.entries) {
    const entries = byName.get(entry.name) ?? [];
    entries.push(entry);
    byName.set(entry.name, entries);
  }
  const store = storeOf(options);
  const names: TokenJudgement[] = [];
  for (const name of [...byName.keys()].sort()) {
    const entries = byName.get(name) ?? [];
    const holding = entries.filter(
      (entry) => entry.createdAt <= today && today <= entry.expiresAt,
    );
    const ended = entries.filter((entry) => entry.expiresAt < today);
    if (holding.length === 0 && ended.length === 0) {
      names.push(Object.freeze({ kind: 'ahead', name }));
      continue;
    }
    const judged = holding.length > 0 ? holding : ended;
    const expiresAt = latest(judged.map((entry) => entry.expiresAt));
    const createdAt = earliest(judged.map((entry) => entry.createdAt));
    let lastUse: IsoDate | null | undefined;
    if (holding.length > 0 && store !== undefined) {
      try {
        lastUse = (await readBearerLastUse(store, name)) ?? null;
      } catch {
        // Not checked for this name; the others may still read.
        lastUse = undefined;
      }
    }
    names.push(
      Object.freeze({
        kind: 'judged',
        name,
        expiresAt: expiresAt as IsoDate,
        daysLeft: daysBetween(today, expiresAt),
        lastUse,
        createdAt: createdAt as IsoDate,
        daysUnused:
          lastUse === undefined
            ? undefined
            : daysBetween(lastUse ?? createdAt, today),
      }),
    );
  }
  return Object.freeze({ kind: 'read', names: Object.freeze(names) });
}
