/**
 * The queue of approvals as the composition root hands it to the pipeline
 * and the command line (ADR 0031): the provider of keys, a store and the
 * clock, joined.
 *
 * Where it stands in the way of a write: the pipeline queues a write
 * through `enqueue` when no person can confirm it in the client or the
 * policy sends it here, as long as its tenant has fewer than 100 waiting
 * entries and its actor fewer than 20 of them; `ecclium queue list` and
 * `show` read the entries
 * through `list` and `load`; `reject` keeps a decision through `decide`,
 * which destroys the entry; the start and the day timer remove what is
 * past its retention through `purgeBefore`, entries and day keys alike.
 *
 * The retention of 14 days is checked here by the day of an entry, not by
 * whether its day key still exists: an entry older than that counts as
 * expired also while the day timer has not yet destroyed its day key, and
 * a store of a plugin that keeps an entry longer changes nothing (ADR
 * 0029, ADR 0031).
 *
 * Beyond the two ports and the clock it was given, it holds only the order
 * of the enqueues that run for a tenant through it: each counts the
 * waiting entries and keeps its own after the one before it is done, so
 * that calls at the same time never pass the limits together. The order
 * holds the tenant while an enqueue runs and nothing once none does, no
 * entry and no actor; it is the exception ADR 0073 names to ADR 0051. The
 * composition root builds one keeper per process over stdio and HTTP and
 * one per run in the runner, whose runs follow one another. Processes that
 * share the folder of state have no common order and can pass the limits
 * by a few entries.
 *
 * @packageDocumentation
 */
import {
  type Actor,
  type ApprovalQueue,
  type Clock,
  type QueueItem,
  isIsoDate,
  type IsoDate,
  type KeyProvider,
  type QueueDecision,
  type TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';

import {
  openQueueEntry,
  type QueueEntryContent,
  type QueueEntryToSeal,
  sealQueueEntry,
} from './seal.js';

/**
 * How many days after its own an entry of the queue stays: an entry of a
 * day D can be approved through D+14, and from D+15 on it is expired, its
 * day key destroyed at the next look of the start or the day timer.
 */
export const queueRetentionDays = 14;

const dayMs = 86_400_000;

/**
 * How many entries of a tenant wait for the operator at most; a write
 * beyond them is refused, so that the queue cannot fill the disk (ADR
 * 0031).
 */
export const maxWaitingEntries = 100;

/**
 * How many of them one actor of the tenant has at most, so that no token,
 * routine or person fills the queue alone and locks the others out (ADR
 * 0073).
 */
export const maxWaitingEntriesPerActor = 20;

/** The limits of the waiting entries, only lower ones for tests. */
export interface QueueLimits {
  /** How many entries of a tenant wait at most. */
  readonly perTenant: number;
  /** How many of them one actor has at most, up to the whole. */
  readonly perActor: number;
}

/**
 * What {@link QueueKeeper.enqueue} did: kept the entry, or kept nothing
 * because the tenant has as many waiting entries as it may (`full`) or the
 * actor of the call has (`share_full`). The tenant comes first.
 */
export type EnqueueResult = 'queued' | 'full' | 'share_full';

/**
 * The first UTC day whose entries of the queue are still valid at a time:
 * the day of the time less {@link queueRetentionDays}.
 *
 * @param now - The time, in milliseconds since the Unix epoch.
 * @returns The day, or undefined for a time that gives none.
 * @example
 * ```ts
 * firstKeptQueueDay(Date.UTC(2026, 10, 15, 12)); // '2026-11-01'
 * ```
 */
export const firstKeptQueueDay = (now: number): IsoDate | undefined => {
  if (!Number.isFinite(now)) return undefined;
  // A day in UTC has no change of the clock, so 14 times its length back
  // is the same time of the day 14 days before.
  const cut = new Date(now - queueRetentionDays * dayMs);
  if (Number.isNaN(cut.getTime())) return undefined;
  const day = cut.toISOString().slice(0, 10);
  return isIsoDate(day) ? day : undefined;
};

/**
 * What {@link QueueKeeper.load} finds for an ID: `missing` when the queue
 * holds neither an entry nor a decision of it; `expired` when its retention
 * is over, by its day or because its day key is gone; `decided` with the
 * decision, once there is one; `found` with what the entry holds.
 */
export type LoadedQueueEntry =
  | { readonly kind: 'missing' }
  | { readonly kind: 'expired'; readonly day: IsoDate }
  | { readonly kind: 'decided'; readonly decision: QueueDecision }
  | {
      readonly kind: 'found';
      readonly day: IsoDate;
      readonly content: QueueEntryContent;
    };

/**
 * One entry as `ecclium queue list` shows it: waiting, with what it holds;
 * expired; damaged, because it does not open; decided, with when; or used,
 * when the core counted a decision about it but no decision was kept, as
 * after a stop between the two, so that its outcome stands only in the
 * audit (ADR 0029). The keeper itself gives no entry as used: only the
 * pipeline knows the counters of decisions.
 */
export type QueueListing =
  | {
      readonly state: 'open';
      readonly id: string;
      readonly day: IsoDate;
      readonly content: QueueEntryContent;
    }
  | {
      readonly state: 'expired' | 'damaged' | 'used';
      readonly id: string;
      readonly day: IsoDate;
    }
  | {
      readonly state: 'approved' | 'rejected';
      readonly id: string;
      readonly day: IsoDate;
      readonly decidedAt: string;
    };

/** What {@link QueueKeeper.purgeBefore} removed. */
export interface QueuePurge {
  /** How many entries and decisions went, as far as they were counted. */
  readonly records: number;
  /** How many day keys of the queue went, as far as they were counted. */
  readonly dayKeys: number;
  /**
   * Whether the store and the provider of keys both removed everything
   * before the day. When not, the start tries again later, and a count of
   * the half that failed is 0, because a refusal carries none.
   */
  readonly complete: boolean;
}

/** The queue of approvals over a provider of keys, a store and a clock. */
export interface QueueKeeper {
  /**
   * Counts the entries of the tenant of the context and of its actor that
   * wait for a decision and are not past their retention, without opening
   * one, and seals and keeps the entry when both are below their limits.
   * The enqueues of one tenant run in this process one after the other.
   *
   * @param ctx - The context of the call that queues, for the tenant and
   *   the actor, which the content must name as well.
   * @param entry - ID, day and content.
   * @returns Whether the entry is kept, see {@link EnqueueResult}.
   * @throws {Error} Rejects without a clock that gives a day, for content
   *   of another actor, and when the store or the provider of keys fails.
   */
  enqueue(ctx: TenantContext, entry: QueueEntryToSeal): Promise<EnqueueResult>;
  /**
   * Gives every entry of the tenant of the context, the oldest first,
   * each opened where it waits.
   *
   * @param ctx - The context, for tenant and instance.
   * @returns The entries as the command line lists them.
   */
  list(ctx: TenantContext): Promise<readonly QueueListing[]>;
  /**
   * Finds and opens one entry of the tenant of the context.
   *
   * @param ctx - The context, for tenant and instance.
   * @param id - The ID of the entry.
   * @returns What there is, see {@link LoadedQueueEntry}.
   */
  load(ctx: TenantContext, id: string): Promise<LoadedQueueEntry>;
  /**
   * Keeps a decision about an entry and destroys the entry.
   *
   * @param ctx - The context, for the tenant.
   * @param decision - The decision.
   * @returns Nothing once the decision is kept and the entry gone.
   */
  decide(ctx: TenantContext, decision: QueueDecision): Promise<void>;
  /**
   * Removes the entries and decisions and destroys the day keys of the
   * days before one. It never rejects: what could not go is in the result.
   *
   * @param day - The first UTC day that stays.
   * @returns How many entries and day keys went, and whether all did.
   */
  purgeBefore(day: IsoDate): Promise<QueuePurge>;
}

const missing: LoadedQueueEntry = Object.freeze({ kind: 'missing' });

// Whether a store gives the sealed entry under the ID and day it was asked
// about: the sealing binds the entry to the ID and day it names itself, so
// a store of a plugin must not label it otherwise (ADR 0029).
const named = (item: QueueItem, id: string): boolean =>
  item.id === id && item.entry?.id === id && item.entry.day === item.day;

const sameActor = (one: Actor | undefined, other: Actor): boolean =>
  one !== undefined && one.kind === other.kind && one.id === other.id;

// Whether the actor a store keeps beside an entry is the one sealed into
// it: a store must not move an entry to another actor, and an entry kept
// before stores kept actors has none to compare (ADR 0073).
const ownActor = (item: QueueItem, content: QueueEntryContent): boolean =>
  item.actor === undefined || sameActor(item.actor, content.actor);

const checkLimits = (limits: QueueLimits): QueueLimits => {
  const { perTenant, perActor } = limits;
  if (
    !Number.isSafeInteger(perTenant) ||
    perTenant < 1 ||
    !Number.isSafeInteger(perActor) ||
    perActor < 1 ||
    perActor > perTenant
  ) {
    throw new TypeError(
      'The limits are whole numbers from 1, the share of an actor up to the whole.',
    );
  }
  return Object.freeze({ perTenant, perActor });
};

/**
 * Joins a provider of keys, a store and a clock into the queue of
 * approvals.
 *
 * @param ports - The provider of keys, the store and the clock.
 * @param ports.keys - The provider of keys with the day keys.
 * @param ports.store - The store of sealed entries.
 * @param ports.clock - The clock, for the retention.
 * @param ports.limits - Lower limits than {@link maxWaitingEntries} and
 *   {@link maxWaitingEntriesPerActor}, only for tests.
 * @returns The queue, frozen.
 * @throws {TypeError} For limits that are no whole numbers from 1, or a
 *   share of an actor above the whole.
 * @example
 * ```ts
 * const queue = createQueueKeeper({ keys, store, clock });
 * await queue.enqueue(ctx, { id: eventId, day, content });
 * ```
 */
export function createQueueKeeper(ports: {
  readonly keys: KeyProvider;
  readonly store: ApprovalQueue;
  readonly clock: Clock;
  readonly limits?: QueueLimits;
}): QueueKeeper {
  const { keys, store, clock } = ports;
  const limits = checkLimits(
    ports.limits ?? {
      perTenant: maxWaitingEntries,
      perActor: maxWaitingEntriesPerActor,
    },
  );
  // The last enqueue of each tenant that runs or waits to run, settled
  // either way, so that the next one starts after it. A tenant leaves the
  // map once its last enqueue is done; nothing of an entry is kept here.
  const running = new Map<string, Promise<void>>();
  const inTurn = <T>(tenant: string, work: () => Promise<T>): Promise<T> => {
    const turn = (running.get(tenant) ?? Promise.resolve()).then(work);
    const done = turn.then(
      () => undefined,
      () => undefined,
    );
    running.set(tenant, done);
    void done.then(() => {
      if (running.get(tenant) === done) running.delete(tenant);
    });
    return turn;
  };
  // The first day that is still valid; a clock that fails gives none, and
  // then every entry counts as expired, so that none is approved past its
  // time.
  const cut = (): IsoDate | undefined => {
    try {
      return firstKeptQueueDay(clock.now());
    } catch {
      return undefined;
    }
  };
  const valid = (day: IsoDate, from: IsoDate | undefined): boolean =>
    from !== undefined && day >= from;

  return Object.freeze({
    enqueue: (
      ctx: TenantContext,
      entry: QueueEntryToSeal,
    ): Promise<EnqueueResult> =>
      inTurn(String(ctx.tenantId), async () => {
        // An entry names the actor of its call; one of another actor would
        // count for the wrong share and open as damaged.
        if (!sameActor(entry.content.actor, ctx.actor)) {
          throw new Error('The entry names another actor.');
        }
        const from = cut();
        if (from === undefined) throw new Error('The queue has no day.');
        // Expired entries and decisions do not count; an entry without an
        // actor counts for its tenant only.
        const waiting = (await store.list(ctx)).filter(
          (item) => item.decision === undefined && item.day >= from,
        );
        if (waiting.length >= limits.perTenant) return 'full';
        const own = waiting.filter((item) => sameActor(item.actor, ctx.actor));
        if (own.length >= limits.perActor) return 'share_full';
        await store.put(ctx, await sealQueueEntry(keys, ctx, entry));
        return 'queued';
      }),
    list: async (ctx: TenantContext): Promise<readonly QueueListing[]> => {
      const from = cut();
      const listed: QueueListing[] = [];
      for (const item of await store.list(ctx)) {
        const { id, day } = item;
        if (item.decision !== undefined) {
          listed.push(
            Object.freeze({
              state: item.decision.decision,
              id,
              day,
              decidedAt: item.decision.decidedAt,
            }),
          );
          continue;
        }
        // An item without an entry here is one the store cannot read, and
        // `named` finds it damaged before anything opens it.
        const entry = item.entry as NonNullable<typeof item.entry>;
        let content: QueueEntryContent | undefined;
        let damaged = !named(item, id);
        try {
          content =
            valid(day, from) && !damaged
              ? await openQueueEntry(keys, ctx, entry)
              : undefined;
        } catch {
          damaged = true;
        }
        if (content !== undefined && !ownActor(item, content)) {
          content = undefined;
          damaged = true;
        }
        listed.push(
          content === undefined
            ? Object.freeze({ state: damaged ? 'damaged' : 'expired', id, day })
            : Object.freeze({ state: 'open', id, day, content }),
        );
      }
      // In the order of the store: the oldest day first.
      return Object.freeze(listed);
    },
    load: async (ctx: TenantContext, id: string): Promise<LoadedQueueEntry> => {
      const item = await store.get(ctx, id);
      if (item === undefined) return missing;
      if (item.decision !== undefined) {
        // An entry next to its decision is what a stop between the two
        // left; deciding again destroys it, and the store refuses the
        // second decision as expected (ADR 0031).
        if (item.entry !== undefined) {
          await store.decide(ctx, item.decision).catch(() => undefined);
        }
        return Object.freeze({ kind: 'decided', decision: item.decision });
      }
      const { day } = item;
      const expired = Object.freeze({ kind: 'expired', day } as const);
      if (!valid(day, cut())) return expired;
      if (!named(item, id)) throw new Error('The entry does not open.');
      // `named` refused an item without an entry above.
      const content = await openQueueEntry(
        keys,
        ctx,
        item.entry as NonNullable<typeof item.entry>,
      );
      if (content === undefined) return expired;
      if (!ownActor(item, content)) throw new Error('The entry does not open.');
      return Object.freeze({ kind: 'found', day, content });
    },
    decide: async (ctx: TenantContext, decision: QueueDecision) => {
      await store.decide(ctx, decision);
    },
    // Entries first, then the keys, also when the entries could not all
    // go: an entry whose file stays is still unreadable once its day key
    // is gone. Both counts are kept, so that a day key without an entry is
    // reported too.
    purgeBefore: async (day: IsoDate): Promise<QueuePurge> => {
      const records = await store.purgeBefore(day).then(
        (count) => count,
        () => undefined,
      );
      const dayKeys = await keys.destroyBefore('queue', day).then(
        (count) => count,
        () => undefined,
      );
      return Object.freeze({
        records: records ?? 0,
        dayKeys: dayKeys ?? 0,
        complete: records !== undefined && dayKeys !== undefined,
      });
    },
  });
}
