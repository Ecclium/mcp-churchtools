/**
 * The contract of a write (ADR 0029): what a tool may plan, what it gets
 * back, and the two ports that keep plans and nonces between the rounds of
 * a confirmation.
 *
 * Where it stands in the way of a write: a tool that writes never writes
 * itself. It describes an intent, one of the kinds of writes the core
 * knows and runs itself, and hands it to `plan`. The core checks it, reads
 * the target and seals a plan, which it then gets confirmed and commits
 * with a proof that only the core makes. A plugin plans the same intents
 * as the tools of the core and nothing else; target, rights, whether the
 * write can be undone and what keeps it from taking effect twice follow
 * from the intent, never from what the tool says (ADR 0071).
 *
 * @packageDocumentation
 */
import { type ZodType, z } from 'zod';

import type { TenantContext } from './context.js';
import { classify } from './data-class.js';
import type {
  ObjectSchema,
  ToolCall,
  ToolDefinition,
  ToolDescription,
  ToolName,
  WriteToolMeta,
} from './tool.js';

/** Creates a Markdown page in a category of the wiki. */
export interface WikiPageCreateIntent {
  readonly kind: 'wikiPageCreate';
  /** The category, a whole number from 1. */
  readonly categoryId: number;
  /** The title, unique in the category. */
  readonly title: string;
  /** The text of the page in Markdown. */
  readonly text: string;
}

/** Replaces the text of a Markdown page of the wiki. */
export interface WikiPageUpdateIntent {
  readonly kind: 'wikiPageUpdate';
  /** The category of the page. */
  readonly categoryId: number;
  /** The GUID of the page. */
  readonly guid: string;
  /** The new text of the page in Markdown. */
  readonly text: string;
  /**
   * The version of the page the new text is based on, as a read returned
   * it. A page with another version ends the write in a conflict.
   */
  readonly baseVersion: number;
}

/** Adds a section at the end of a Markdown page of the wiki. */
export interface WikiSectionAppendIntent {
  readonly kind: 'wikiSectionAppend';
  /** The category of the page. */
  readonly categoryId: number;
  /** The GUID of the page. */
  readonly guid: string;
  /** The section in Markdown, added after the text of the page. */
  readonly section: string;
  /** The version of the page the section is based on. */
  readonly baseVersion: number;
}

/**
 * Creates a single appointment in a calendar, without an event and without
 * a series. An appointment of the same title and times in the calendar
 * counts as written already.
 */
export interface AppointmentCreateIntent {
  readonly kind: 'appointmentCreate';
  /** The calendar. */
  readonly calendarId: number;
  /** The title of the appointment. */
  readonly title: string;
  /** The start, a time in UTC such as `2026-11-08T09:00:00Z`. */
  readonly startDate: string;
  /** The end, a time in UTC after the start. */
  readonly endDate: string;
  /** A description, if any. */
  readonly description?: string;
}

/**
 * Changes a single appointment. ChurchTools replaces an appointment as a
 * whole (F41), so the core sends every field it read and the ones given
 * here. It moves the start and the end only of an appointment the account
 * of the server created, since linked events and bookings follow a new time.
 */
export interface AppointmentUpdateIntent {
  readonly kind: 'appointmentUpdate';
  /** The calendar of the appointment. */
  readonly calendarId: number;
  /** The appointment. */
  readonly appointmentId: number;
  /** The version of the appointment the change is based on (F42). */
  readonly baseVersion: number;
  /** The new title. */
  readonly title: string;
  /** The new start, a time in UTC. */
  readonly startDate: string;
  /** The new end, a time in UTC. */
  readonly endDate: string;
  /** The new description; without one the current stays. */
  readonly description?: string;
}

/**
 * Requests a booking of a resource. A booking is only ever requested; the
 * managers of the resource approve it in ChurchTools (F45), who get its
 * title and description by mail (F48), so it is never confirmed by echo.
 */
export interface BookingCreateIntent {
  readonly kind: 'bookingCreate';
  /** The resource. */
  readonly resourceId: number;
  /** The title of the booking. */
  readonly title: string;
  /** The start, a time in UTC. */
  readonly startDate: string;
  /** The end, a time in UTC after the start. */
  readonly endDate: string;
  /** A description, if any. It reaches the managers by mail (F48). */
  readonly description?: string;
}

/**
 * Adds a person to a group. An intent of the Pro module: always special,
 * never unattended, never by echo. The core runs it from phase 9 on at the
 * earliest; until then every plan of it is refused.
 */
export interface GroupMemberAddIntent {
  readonly kind: 'groupMemberAdd';
  /** The group. */
  readonly groupId: number;
  /** The person. */
  readonly personId: number;
}

/** Removes a person from a group. As {@link GroupMemberAddIntent}. */
export interface GroupMemberRemoveIntent {
  readonly kind: 'groupMemberRemove';
  /** The group. */
  readonly groupId: number;
  /** The person. */
  readonly personId: number;
}

/**
 * Asks a person to fill one place of a service of an event. It only ever
 * asks and never accepts for the person (ADR 0071). As
 * {@link GroupMemberAddIntent}.
 */
export interface ServiceRequestIntent {
  readonly kind: 'serviceRequest';
  /** The event. */
  readonly eventId: number;
  /**
   * The place of the event, by the `requestId` that a read of the
   * assignments gives, not the ID of the service. ChurchTools replaces it
   * with every request.
   */
  readonly requestId: number;
  /** The person asked. */
  readonly personId: number;
}

/**
 * A write of the escape hatch by the ID of an operation. As
 * {@link GroupMemberAddIntent}, and it always goes to the operator's queue
 * of approvals.
 */
export interface ApiOperationIntent {
  readonly kind: 'apiOperation';
  /** The ID of the operation. */
  readonly operationId: string;
  /** The values of the parameters of the path, by name. */
  readonly path?: Readonly<Record<string, number | string>>;
  /** The body as JSON text, if the operation takes one. */
  readonly body?: string;
}

/**
 * Every kind of write the core knows. The first six are the writes of the
 * core, the last four those of the Pro module, whose rules live in the
 * core as well (ADR 0071).
 */
export type WriteIntent =
  | WikiPageCreateIntent
  | WikiPageUpdateIntent
  | WikiSectionAppendIntent
  | AppointmentCreateIntent
  | AppointmentUpdateIntent
  | BookingCreateIntent
  | GroupMemberAddIntent
  | GroupMemberRemoveIntent
  | ServiceRequestIntent
  | ApiOperationIntent;

/** The kind of a {@link WriteIntent}. */
export type WriteIntentKind = WriteIntent['kind'];

/** Every {@link WriteIntentKind}, frozen, for checks at run time. */
export const writeIntentKinds: readonly WriteIntentKind[] = Object.freeze([
  'wikiPageCreate',
  'wikiPageUpdate',
  'wikiSectionAppend',
  'appointmentCreate',
  'appointmentUpdate',
  'bookingCreate',
  'groupMemberAdd',
  'groupMemberRemove',
  'serviceRequest',
  'apiOperation',
]);

/**
 * A plan the core sealed. A tool can hand it on but cannot read, change or
 * make one: the core checks at run time that it made the value itself.
 * The brand exists in the types only, so that every copy of this package
 * agrees on it.
 */
export interface PlannedWrite {
  readonly __ecclium: 'PlannedWrite';
}

/**
 * Why a plan changes nothing: the target already holds what the intent
 * would write, or an earlier write with the same marker exists.
 */
export type SkipReason = 'unchanged' | 'already_written';

/**
 * What `plan` gives back. A refused plan does not come back as a value:
 * `plan` rejects with an `EccliumError` and a fixed sentence.
 */
export type PlanOutcome =
  | { readonly kind: 'planned'; readonly plan: PlannedWrite }
  | { readonly kind: 'skipped'; readonly reason: SkipReason };

/**
 * How a tool that writes plans. Only a tool with `capability: 'write'`
 * gets one, and only for the call it was given for.
 */
export interface WritePort {
  /**
   * Checks an intent and seals a plan for it: rights, policy, idempotency,
   * and a read of the target. It never writes. A tool calls it once per
   * call and returns what it gives back; the core then gets the plan
   * confirmed and commits it.
   *
   * @param intent - What to write.
   * @returns The sealed plan, or why nothing needs to be written.
   * @throws {EccliumError} `policy_denied` when writing is off or the
   *   intent is not allowed, `permission` with the missing rights,
   *   `conflict` when the target changed since the tool read it,
   *   `validation` for an intent of the wrong form, and the codes of a
   *   failed read.
   */
  plan(intent: WriteIntent): Promise<PlanOutcome>;
}

/**
 * Keeps sealed plans between planning and committing, for the second round
 * of a confirmation (ADR 0029). Plans carry content, so the store of the
 * free core keeps them in memory only. Each plan is bound to the tenant
 * and the actor of the context and can be taken once.
 */
export interface PlanStore {
  /**
   * Keeps a plan for a time.
   *
   * @param ctx - The context of the call, for tenant and actor.
   * @param planHash - The hash of the plan, the key to take it by.
   * @param plan - The sealed plan, which the store keeps as it is.
   * @param ttlMs - How long the plan may be taken, in milliseconds.
   * @returns `stored`, or `full` when the store holds as many plans as it
   *   may, in all or for this tenant and actor, whose share lies below
   *   the whole so that one principal never fills it alone; the plan is
   *   then not kept, and no older plan is dropped for it. The same hash
   *   for the same tenant and actor takes the place of its plan and counts
   *   once.
   * @throws {TypeError} For a time that is no whole number from 1 or longer
   *   than a plan may live, and when the store cannot tell the time. A
   *   caller treats a rejection as a plan that was not kept.
   */
  put(
    ctx: TenantContext,
    planHash: string,
    plan: PlannedWrite,
    ttlMs: number,
  ): Promise<'stored' | 'full'>;
  /**
   * Takes a plan out of the store, once.
   *
   * @param ctx - The context of the call, for tenant and actor.
   * @param planHash - The hash of the plan.
   * @returns The plan, or undefined when there is none for this tenant
   *   and actor, it expired or it was taken before.
   * @throws {TypeError} When the store cannot tell the time. A caller
   *   treats a rejection as no plan.
   */
  take(ctx: TenantContext, planHash: string): Promise<PlannedWrite | undefined>;
}

/**
 * Remembers the nonces that were used, so that a token of a confirmation
 * counts only once (ADR 0029). Only random values, no content. Each nonce
 * is bound to the tenant and the actor of the context.
 */
export interface NonceStore {
  /**
   * Uses a nonce.
   *
   * @param ctx - The context of the call, for tenant and actor.
   * @param nonce - The nonce.
   * @param ttlMs - How long the store must remember it, in milliseconds.
   * @returns `fresh` the first time, `replayed` every later time and when
   *   the store is full; a full store forgets no nonce before its time.
   * @throws {TypeError} For an empty nonce, a time that is no whole number
   *   from 1 or longer than a token lives, and when the store cannot tell
   *   the time. A caller treats a rejection as a nonce that was used.
   */
  consume(
    ctx: TenantContext,
    nonce: string,
    ttlMs: number,
  ): Promise<'fresh' | 'replayed'>;
}

/**
 * What a write changes, as the policy, the audit and the result of a write
 * name it: a category or a page of the wiki, a calendar, an appointment, a
 * resource, a booking, a group, a service of an event, one place of such
 * a service, or an operation of the escape hatch. A request of a person
 * targets the place; an entry of the policy names the service (ADR 0071).
 */
export type WriteTargetKind =
  | 'wiki_category'
  | 'wiki_page'
  | 'calendar'
  | 'appointment'
  | 'resource'
  | 'booking'
  | 'group'
  | 'service'
  | 'service_place'
  | 'operation';

/** Every {@link WriteTargetKind}, frozen, for checks at run time. */
export const writeTargetKinds: readonly WriteTargetKind[] = Object.freeze([
  'wiki_category',
  'wiki_page',
  'calendar',
  'appointment',
  'resource',
  'booking',
  'group',
  'service',
  'service_place',
  'operation',
]);

/**
 * The result of a write tool as the model gets it. The core builds it
 * from the plan and the outcome of the commit; the tool never shapes it.
 * A write that ended otherwise comes back as an error with a fixed
 * sentence.
 */
export interface WriteResult {
  /**
   * `verified` when the core wrote and read the change back, `skipped`
   * when the target already held what the intent would write, `planned`
   * when the write waits for its confirmation by echo, with `confirm`,
   * and `queued` when it waits for the operator in the queue of
   * approvals, with `queueId`.
   */
  readonly state: 'verified' | 'skipped' | 'planned' | 'queued';
  /** What the write changed. */
  readonly target: {
    readonly kind: WriteTargetKind;
    /** The IDs of the target, such as `12/<GUID>` for a page. */
    readonly key: string;
  };
  /** The version of the target after the write, when it has one. */
  readonly version?: number;
  /**
   * The ID to take the write back with `ecclium undo`, when the core kept
   * a snapshot of what it changed (ADR 0031).
   */
  readonly undoId?: string;
  /**
   * The ID of the entry in the queue of approvals, for a write that waits
   * there (ADR 0031): the operator approves or rejects it with
   * `ecclium queue`.
   */
  readonly queueId?: string;
  /**
   * For a write that waits for its confirmation by echo (ADR 0029): the
   * token and the summary to send back with `ct_write_confirm`, the diff
   * and, for a new page, its whole title. Summary, diff and title are text
   * of the core with text of ChurchTools in it.
   */
  readonly confirm?: {
    readonly token: string;
    readonly summary: string;
    readonly diff: readonly string[];
    readonly title?: string;
  };
}

/**
 * The schema of {@link WriteResult}, the output of every write tool. The
 * registry of the core uses its own copy, whatever a tool declares.
 *
 * A new schema on each call: the core and every tool share this module,
 * and a shared schema could be widened after it is made (ADR 0022).
 *
 * @returns The schema.
 * @example
 * ```ts
 * writeResultSchema().safeParse(result);
 * ```
 */
export function writeResultSchema(): ZodType<WriteResult, WriteResult> {
  return z.object({
    state: classify(
      z.enum(['verified', 'skipped', 'planned', 'queued']),
      'none',
    ),
    target: z.object({
      kind: classify(z.enum(writeTargetKinds), 'none'),
      key: classify(z.string().min(1).max(200), 'none'),
    }),
    version: classify(z.int().min(0), 'none').optional(),
    undoId: classify(
      z
        .string()
        .regex(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        ),
      'none',
    ).optional(),
    queueId: classify(
      z
        .string()
        .regex(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        ),
      'none',
    ).optional(),
    confirm: z
      .object({
        token: classify(z.string().min(1).max(1024), 'none'),
        summary: classify(z.string().min(1).max(2000), 'untrusted'),
        diff: z
          .array(classify(z.string().max(65_536), 'untrusted'))
          .max(10_000),
        title: classify(z.string().max(12_000), 'untrusted').optional(),
      })
      .optional(),
  });
}

/** What a write tool receives for one call: a read tool's call and `write`. */
export interface WriteToolCall<Input> extends ToolCall<Input> {
  /** The way to plan a write, valid only during this call. */
  readonly write: WritePort;
}

/** A write tool as its author writes it, for {@link defineWriteTool}. */
export interface WriteToolSpec<InputSchema extends ObjectSchema> {
  /** Name of the tool. */
  readonly name: ToolName;
  /** Metadata of the tool, with `capability: 'write'`. */
  readonly meta: WriteToolMeta;
  /** Description for the model. */
  readonly description: ToolDescription;
  /** Schema of the input. */
  readonly input: InputSchema;
  /**
   * Plans one write: hands an intent to `write.plan` and returns what it
   * gave back. It never writes and never shapes the result.
   */
  readonly execute: (
    call: WriteToolCall<z.output<InputSchema>>,
  ) => Promise<PlanOutcome>;
}

/**
 * Makes a write tool. Its output is always {@link writeResultSchema}: the
 * core builds the result after the commit, from the plan the tool
 * returned.
 *
 * @param tool - The tool.
 * @returns The tool as the core keeps it.
 * @example
 * ```ts
 * const append = defineWriteTool({
 *   name: 'ct_example_note_append',
 *   meta: { capability: 'write', domain: 'wiki', requiredRights: [],
 *     tier: 'free', sensitivity: 'personal', unattended: 'policy',
 *     routineStable: false, reversible: 'snapshot', replayGuard: 'marker' },
 *   description: { purpose: '…', useWhen: '…', avoidWhen: '…', limits: '…' },
 *   input: z.object({ section: classify(z.string().max(2000), 'untrusted') }),
 *   execute: ({ input, write }) => write.plan({ kind: 'wikiSectionAppend',
 *     categoryId: 12, guid, section: input.section, baseVersion: 3 }),
 * });
 * ```
 */
export function defineWriteTool<InputSchema extends ObjectSchema>(
  tool: WriteToolSpec<InputSchema>,
): ToolDefinition<z.output<InputSchema>, PlanOutcome> {
  // The core calls execute with a WriteToolCall for a write tool; the
  // definition the core keeps takes any call, so the tool is widened.
  const kept = {
    name: tool.name,
    meta: tool.meta,
    description: tool.description,
    input: tool.input,
    output: writeResultSchema(),
    execute: tool.execute,
  };
  return kept as unknown as ToolDefinition<z.output<InputSchema>, PlanOutcome>;
}
