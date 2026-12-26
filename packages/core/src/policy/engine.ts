/**
 * The policy engine (ADR 0032): decides from the checked policy whether a
 * write may go ahead, goes to the queue of approvals or is refused.
 *
 * Where it stands in the way of a write: the write guard asks it twice,
 * when it plans, after it read the target, and when it commits, after it
 * read the target again. Each time in two steps, both pure functions
 * without any read or write of their own:
 *
 * 1. {@link matchPolicy} finds the entry of the interactive part that
 *    covers the tool and the target, and says which names the guard has
 *    to read and which counter of the day counts the write.
 * 2. {@link judgeMatch} compares the names the guard read with the ones
 *    the operator expects and the counter with the limit of the entry.
 *
 * Why it is split: everything that reads ChurchTools or the store of
 * quotas stays in the write guard, so that the rules here can be tested
 * on their own, also with generated inputs.
 *
 * What it decides: an operation of the escape hatch always goes to the
 * queue. Without entries, everything the account may goes ahead except
 * writes to groups and services, which go to the queue. With entries the
 * list is final: a target without an entry, a name that changed or a
 * limit reached goes to the queue, not to a refusal, so that the person
 * stays able to act. So does a write of a run after the last day of its
 * entry (ADR 0084). A run of a routine writes in the mode `unattended`
 * only within the entries of its routine in the unattended part, each with
 * a limit per run and per day; there is no default that allows more, and
 * everything else goes to the queue (ADR 0032). Any other write outside
 * the interactive mode is refused.
 *
 * {@link standingApproves} answers a question of its own: whether the entry
 * that covers a write also approves it for the caller until a day, so that
 * nobody is asked (ADR 0085). It allows no write the two steps above do not.
 *
 * @packageDocumentation
 */
import {
  type IsoDate,
  type Mode,
  writeQuotaKey,
  type WriteQuotaKey,
  type WriteTargetKind,
} from '@ecclium/mcp-churchtools-plugin-api';

import { targetKeyOf } from './check.js';
import type {
  InteractiveEntry,
  InteractiveTarget,
  Policy,
  UnattendedEntry,
} from './schema.js';

/** Why a write goes to the queue instead of ahead. */
export type PolicyQueueReason =
  /** An operation of the escape hatch, or a group or service without entry. */
  | 'queue_only'
  /** The interactive part has entries, but none for this tool and target. */
  | 'no_entry'
  /** The last day of the entry of a routine has passed (ADR 0084). */
  | 'entry_expired'
  /** A name in ChurchTools is not the one the operator expects. */
  | 'name_changed'
  /** The limit of the entry for the day is reached. */
  | 'limit_reached'
  /** The counter of the day could not be read or written. */
  | 'count_unavailable';

/** Every {@link PolicyQueueReason}, frozen. */
export const policyQueueReasons: readonly PolicyQueueReason[] = Object.freeze([
  'queue_only',
  'no_entry',
  'entry_expired',
  'name_changed',
  'limit_reached',
  'count_unavailable',
]);

/** What a write asks of the policy: who, how, which tool, which target. */
export interface PolicyRequest {
  /** The mode of the call. */
  readonly mode: Mode;
  /** The name of the tool that plans. */
  readonly tool: string;
  /**
   * The target as the core derives it from the intent, such as
   * `{ kind: 'wiki_page', key: '12/<GUID>' }` with the GUID in lower case.
   */
  readonly target: { readonly kind: WriteTargetKind; readonly key: string };
  /** Whether the kind of write always goes to the queue. */
  readonly alwaysQueue: boolean;
  /**
   * The ID of the routine of a run, in the mode `unattended` only: its
   * entries of the unattended part decide. Without it, a write in that
   * mode is refused, so that no call outside a run of a routine reaches an
   * entry (ADR 0032).
   */
  readonly routine?: string;
}

/**
 * A name the write guard has to read and compare: of which object, and
 * the name the operator expects, in NFC.
 */
export interface ExpectedName {
  /** Whose name: a category or page of the wiki, or another target. */
  readonly of:
    | { readonly kind: 'wiki_category'; readonly id: number }
    | {
        readonly kind: 'wiki_page';
        readonly categoryId: number;
        readonly guid: string;
      }
    | {
        readonly kind: 'calendar' | 'resource' | 'group' | 'event';
        readonly id: number;
      }
    | {
        readonly kind: 'service';
        readonly eventId: number;
        readonly id: number;
      };
  /** The name the operator expects. */
  readonly name: string;
}

/** What {@link matchPolicy} finds. */
export type PolicyMatch =
  /** No entries and a target that needs none: no limit, no counter. */
  | { readonly kind: 'allow' }
  /** An entry covers the write; its names and counters decide. */
  | {
      readonly kind: 'entry';
      readonly entry: InteractiveEntry | UnattendedEntry;
      /** The names to read and compare, in the order of the target. */
      readonly names: readonly ExpectedName[];
      /** The counter of the day of this tool on the target of the entry. */
      readonly counter: WriteQuotaKey;
      readonly maxPerDay: number;
      /** For an entry of the unattended part, its limit per run. */
      readonly maxPerRun?: number;
    }
  | { readonly kind: 'queue'; readonly reason: PolicyQueueReason }
  /** Outside the interactive mode and outside a run of a routine. */
  | { readonly kind: 'deny'; readonly reason: 'not_interactive' };

/** How a write ends with the policy. */
export type PolicyVerdict =
  | { readonly kind: 'allow' }
  | { readonly kind: 'queue'; readonly reason: PolicyQueueReason }
  | { readonly kind: 'deny'; readonly reason: 'not_interactive' };

const allow = Object.freeze({ kind: 'allow' } as const);
const queue = (reason: PolicyQueueReason) =>
  Object.freeze({ kind: 'queue', reason } as const);
const notInteractive = Object.freeze({
  kind: 'deny',
  reason: 'not_interactive',
} as const);

// The parts of the key of a target of the core, as whole numbers, and the
// GUID of a page as it stands.
const idsOf = (key: string): readonly string[] => key.split('/');

// The targets of writes that concern persons.
const personal: readonly WriteTargetKind[] = Object.freeze([
  'group',
  'service',
  'service_place',
]);

// Whether an entry covers a target of a write: the same object, or for a
// page its category, for an appointment its calendar. No entry covers a
// place of a service: its ID is not the one of the service an entry names,
// so such a write waits in the queue until the core reads the service of
// the place (ADR 0071).
const covers = (
  entry: InteractiveTarget,
  target: PolicyRequest['target'],
): 'exact' | 'container' | undefined => {
  const [first = '', second = ''] = idsOf(target.key);
  switch (entry.kind) {
    case 'wiki_category':
      if (target.kind === 'wiki_category' && String(entry.id) === first) {
        return 'exact';
      }
      return target.kind === 'wiki_page' && String(entry.id) === first
        ? 'container'
        : undefined;
    case 'wiki_page':
      return target.kind === 'wiki_page' &&
        String(entry.categoryId) === first &&
        entry.guid === second
        ? 'exact'
        : undefined;
    case 'calendar':
      if (target.kind === 'calendar' && String(entry.id) === first) {
        return 'exact';
      }
      return target.kind === 'appointment' && String(entry.id) === first
        ? 'container'
        : undefined;
    case 'resource':
    case 'group':
      return target.kind === entry.kind && String(entry.id) === first
        ? 'exact'
        : undefined;
    case 'service':
      return target.kind === 'service' &&
        String(entry.event.id) === first &&
        String(entry.service.id) === second
        ? 'exact'
        : undefined;
  }
};

// The names an entry expects, in the order of its target.
const namesOf = (target: InteractiveTarget): readonly ExpectedName[] => {
  switch (target.kind) {
    case 'wiki_category':
      return [
        { of: { kind: 'wiki_category', id: target.id }, name: target.name },
      ];
    case 'wiki_page':
      return [
        {
          of: {
            kind: 'wiki_page',
            categoryId: target.categoryId,
            guid: target.guid,
          },
          name: target.name,
        },
      ];
    case 'service':
      return [
        { of: { kind: 'event', id: target.event.id }, name: target.event.name },
        {
          of: {
            kind: 'service',
            eventId: target.event.id,
            id: target.service.id,
          },
          name: target.service.name,
        },
      ];
    default:
      return [{ of: { kind: target.kind, id: target.id }, name: target.name }];
  }
};

/**
 * Finds what the policy says about a write before any name or counter is
 * read. An entry for a page replaces the entry of its category for that
 * page, so its tools and its limit count, not those of the category.
 *
 * @param policy - The checked policy.
 * @param request - Mode, tool and target of the write.
 * @returns The entry with the names and counter to check, or the end.
 * @example
 * ```ts
 * matchPolicy(defaultPolicy, { mode: 'interactive', tool, target, alwaysQueue: false });
 * // { kind: 'allow' } for a page of the wiki
 * ```
 */
export function matchPolicy(
  policy: Policy,
  request: PolicyRequest,
): PolicyMatch {
  // A run of a routine: only its own entries of the unattended part, and
  // without them nothing, since nobody confirms there (ADR 0032).
  if (request.mode === 'unattended' && request.routine !== undefined) {
    if (request.alwaysQueue) return queue('queue_only');
    const own = policy.unattended.filter(
      (entry) => entry.routine === request.routine,
    );
    return matchEntries(own, request) ?? queue('no_entry');
  }
  if (request.mode !== 'interactive') return notInteractive;
  if (request.alwaysQueue) return queue('queue_only');
  const { targets } = policy.interactive;
  if (targets.length === 0) {
    // Writes to groups and services concern persons and need an entry
    // (ADR 0071).
    return personal.includes(request.target.kind) ? queue('queue_only') : allow;
  }
  return matchEntries(targets, request) ?? queue('no_entry');
}

// The entry among some that covers the tool and the target, with the
// names to compare and the counters, or undefined.
const matchEntries = (
  entries: readonly (InteractiveEntry | UnattendedEntry)[],
  request: PolicyRequest,
): PolicyMatch | undefined => {
  const covering = entries.flatMap((entry) => {
    const how = covers(entry.target, request.target);
    return how === undefined ? [] : [{ entry, how }];
  });
  const exact = covering.filter((item) => item.how === 'exact');
  // An entry for this page under another category: the page moved, or the
  // operator named it there. The entry of its category now must not widen
  // to it unseen, so the write waits for the operator.
  if (exact.length === 0 && request.target.kind === 'wiki_page') {
    const [, pageGuid] = idsOf(request.target.key);
    const named = entries.some(
      (entry) =>
        entry.target.kind === 'wiki_page' && entry.target.guid === pageGuid,
    );
    if (named) return undefined;
  }
  // The most specific entries alone: those of the page, else those of its
  // category.
  const candidates = exact.length > 0 ? exact : covering;
  // The check of the policy allows one entry per target and tool.
  const found = candidates.find((item) =>
    item.entry.tools.includes(request.tool),
  );
  if (found === undefined) return undefined;
  const { entry } = found;
  return Object.freeze({
    kind: 'entry',
    entry,
    names: Object.freeze(namesOf(entry.target)),
    counter: writeQuotaKey(request.tool, targetKeyOf(entry.target)),
    maxPerDay: entry.maxPerDay,
    ...('maxPerRun' in entry ? { maxPerRun: entry.maxPerRun } : {}),
  });
};

/**
 * Tells whether the entry a match found approves its writes for an actor on
 * a day without a question (ADR 0085). Only an entry of the interactive part
 * has standing approvals, so a run of a routine never gets one.
 *
 * @param match - What {@link matchPolicy} found.
 * @param actorId - The ID of the actor of the call, compared exactly.
 * @param day - The UTC day; without one every approval counts as expired.
 * @returns Whether a standing approval covers the write.
 * @example
 * ```ts
 * standingApproves(match, 'stdio:geplante-aufgabe', '2027-01-10');
 * ```
 */
export function standingApproves(
  match: PolicyMatch,
  actorId: string,
  day: IsoDate | undefined,
): boolean {
  const approvals =
    match.kind === 'entry' && 'standing' in match.entry
      ? match.entry.standing
      : undefined;
  return (
    approvals !== undefined &&
    day !== undefined &&
    approvals.some(
      ({ identity, until }) => identity === actorId && day <= until,
    )
  );
}

/** What the write guard read for a match of an entry. */
export interface PolicyFacts {
  /**
   * The names it read, in the order of `names` of the match, undefined
   * for a name it could not find.
   */
  readonly names: readonly (string | undefined)[];
  /**
   * The counter of the day: before the write when planning, after adding
   * this write when committing; undefined when it could not be read.
   */
  readonly count: number | undefined;
  /** Whether the count already holds this write. */
  readonly counted: boolean;
  /**
   * For an entry with a limit per run: the writes of the run under it,
   * counted like the counter of the day; undefined when the run has no
   * counter.
   */
  readonly runCount?: number;
  /**
   * The UTC day of the write. Without it, as with a clock that gives none,
   * an entry with a last day counts as expired.
   */
  readonly day?: IsoDate;
}

/**
 * Judges a match with what the write guard read. The names are compared
 * in the normal form NFC, exactly. When planning, a counter that already
 * stands at the limit sends the write to the queue, so that nobody
 * confirms in vain; when committing, the counter holds this write and may
 * reach the limit but not pass it.
 *
 * @param match - What {@link matchPolicy} found.
 * @param facts - The names and the counter the guard read, for an entry.
 * @returns Whether the write goes ahead, to the queue or is refused.
 * @example
 * ```ts
 * judgeMatch(match, { names: ['Berichte'], count: 3, counted: false });
 * ```
 */
export function judgeMatch(
  match: PolicyMatch,
  facts: PolicyFacts,
): PolicyVerdict {
  if (match.kind !== 'entry') return match;
  const until = 'until' in match.entry ? match.entry.until : undefined;
  // Days of the form YYYY-MM-DD compare as text in the order of time.
  if (until !== undefined && (facts.day === undefined || facts.day > until)) {
    return queue('entry_expired');
  }
  const changed = match.names.some(
    (expected, index) =>
      facts.names[index]?.normalize('NFC') !== expected.name.normalize('NFC'),
  );
  if (changed) return queue('name_changed');
  const usable = (value: number | undefined): value is number =>
    value !== undefined && Number.isSafeInteger(value) && value >= 0;
  // Planning sends a write to the queue at the limit; committing holds the
  // write and may reach the limit but not pass it.
  const beyond = (value: number, limit: number): boolean =>
    facts.counted ? value > limit : value >= limit;
  const { count, runCount } = facts;
  if (!usable(count)) return queue('count_unavailable');
  if (match.maxPerRun !== undefined) {
    if (!usable(runCount)) return queue('count_unavailable');
    if (beyond(runCount, match.maxPerRun)) return queue('limit_reached');
  }
  return beyond(count, match.maxPerDay) ? queue('limit_reached') : allow;
}
