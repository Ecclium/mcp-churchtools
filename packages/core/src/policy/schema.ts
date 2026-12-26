/**
 * The schema of the file of the policy, `policy.v1` (ADR 0032).
 *
 * Where it stands: at the start, after the reader of YAML. The schema
 * checks the plain values strictly: an unknown field, a wrong type or a
 * value out of its range fails the file, and the server does not start.
 * What passes is the policy that planning and committing a write consult
 * later, and its interactive part holds the daily read budget.
 *
 * The file has two parts. `interactive` limits what a person may write
 * through a client: targets as IDs with the name the operator expects,
 * the tools for each, and a limit per principal and UTC day. Without
 * entries the server writes what its account may, except for groups and
 * services. `unattended` binds a routine to its targets for the runner of
 * a later phase; the core checks it already, so that a file stays valid.
 * Groups and services of events are targets of the interactive part only.
 *
 * Only plain data and functions leave the core, never a zod schema, which
 * a caller could widen.
 *
 * @packageDocumentation
 */
import {
  type IsoDate,
  isIsoDate,
  maxWikiTitleLength,
  wikiPageGuidPattern,
} from '@ecclium/mcp-churchtools-plugin-api';
import { z } from 'zod';

import { tenantIdPattern, toolNamePattern } from '../logger/index.js';

/** The limits of a policy, frozen. */
export const policyLimits = Object.freeze({
  /** The most entries of one part. */
  entries: 200,
  /** The most tools of one entry. */
  tools: 20,
  /** The highest read budget per actor and UTC day. */
  readBudgetPerDay: 1000,
  /** The read budget without a value in the file. */
  defaultReadBudgetPerDay: 200,
  /** The highest limit of writes per day of one entry. */
  maxPerDay: 1000,
  /** The highest limit of writes per run of one entry. */
  maxPerRun: 100,
  /** The highest ID of an object of ChurchTools. */
  id: 2_147_483_647,
  /** The longest name of a target. */
  name: maxWikiTitleLength,
  /** The most contact values of the interactive part. */
  contacts: 100,
  /** The longest contact value, as long as the longest e-mail address. */
  contactLength: 254,
  /** The longest text of whom to ask in the line of the marking. */
  inquiriesToLength: 200,
  /**
   * The most days an exception for rights an account should not have may
   * span, its first and its last day included.
   */
  rightsDriftDays: 30,
  /** The most days from today to the last day of an unattended entry. */
  untilDays: 366,
  /** The most standing approvals of one entry. */
  standing: 20,
  /** The most days from today to the last day of a standing approval. */
  standingDays: 90,
} as const);

/**
 * The alias of the own account of the runner (ADR 0023, ADR 0033): a
 * routine without an entry in the policy reads with the file
 * `ct_token_runner`. No entry of the unattended part names it, so that no
 * routine writes with the account every routine without an entry reads
 * with (ADR 0032).
 */
export const runnerOwnAlias = 'runner';

/** The levels of redaction a routine may ask for its call of the model. */
export const modelRedactionLevels = Object.freeze([
  'strict',
  'standard',
] as const);

/** The level of redaction of the call of the model of a routine. */
export type ModelRedaction = (typeof modelRedactionLevels)[number];

// A name as ChurchTools shows it: at least one character and no control
// character. The core compares it in the normal form NFC.
const namePattern = /^\P{Cc}+$/u;

const id = z.int().min(1).max(policyLimits.id);
const name = z.string().min(1).max(policyLimits.name).regex(namePattern);
const toolName = z.string().max(63).regex(toolNamePattern);
const slug = z.string().max(63).regex(tenantIdPattern);

const objectWithName = z.strictObject({ id, name });

const wikiCategoryTarget = z.strictObject({
  kind: z.literal('wiki_category'),
  id,
  name,
});
const wikiPageTarget = z.strictObject({
  kind: z.literal('wiki_page'),
  categoryId: id,
  guid: z.string().max(36).regex(wikiPageGuidPattern()),
  name,
});
const calendarTarget = z.strictObject({
  kind: z.literal('calendar'),
  id,
  name,
});
const resourceTarget = z.strictObject({
  kind: z.literal('resource'),
  id,
  name,
});
const groupTarget = z.strictObject({ kind: z.literal('group'), id, name });
const serviceTarget = z.strictObject({
  kind: z.literal('service'),
  event: objectWithName,
  service: objectWithName,
});

// The targets of both parts, and those only the interactive part knows:
// writes to groups and services concern persons and never run unattended
// (ADR 0071).
const sharedTargets = [
  wikiCategoryTarget,
  wikiPageTarget,
  calendarTarget,
  resourceTarget,
] as const;
const interactiveTarget = z.discriminatedUnion('kind', [
  ...sharedTargets,
  groupTarget,
  serviceTarget,
]);
const unattendedTarget = z.discriminatedUnion('kind', [...sharedTargets]);

const tools = z.array(toolName).min(1).max(policyLimits.tools);
const maxPerDay = z.int().min(1).max(policyLimits.maxPerDay);

// A day as YYYY-MM-DD that the calendar has.
const day = z
  .string()
  .max(10)
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isIsoDate);

// The whole subject of one identity as the audit names it, in the forms the
// three ways to sign in give it: no wildcard, and nothing no caller can have.
const identityPattern =
  /^(?:(?:stdio|bearer):[a-z][a-z0-9-]{0,31}|oauth:[a-z0-9_-]{1,64})$/;

const interactiveEntry = z.strictObject({
  target: interactiveTarget,
  tools,
  maxPerDay,
  // Who writes with this entry without a question, and until which UTC day
  // (ADR 0085).
  standing: z
    .array(
      z.strictObject({
        identity: z.string().max(70).regex(identityPattern),
        until: day,
      }),
    )
    .min(1)
    .max(policyLimits.standing)
    .optional(),
});

const unattendedEntry = z.strictObject({
  routine: slug,
  // The JSON Schema forbids the own account of the runner, so that an
  // editor marks it; the check refuses it with a code of its own, which
  // the schema of zod would hide behind policy_invalid (ADR 0032).
  credential: slug.meta({ not: { const: runnerOwnAlias } }),
  modelRedaction: z.enum(modelRedactionLevels).optional(),
  target: unattendedTarget,
  tools,
  maxPerRun: z.int().min(1).max(policyLimits.maxPerRun),
  maxPerDay,
  // The last UTC day the entry lets a run write (ADR 0084).
  until: day.optional(),
  // The exception for rights the account should not have, from its first
  // to its last UTC day (ADR 0032).
  acceptRightsDrift: z.strictObject({ from: day, until: day }).optional(),
});

/**
 * The file of the policy as the operator writes it. Strict at every level;
 * the parts and the read budget may be left out.
 */
export const policyFileSchema = z.strictObject({
  schema: z.literal('policy.v1'),
  interactive: z
    .strictObject({
      readBudgetPerDay: z
        .int()
        .min(0)
        .max(policyLimits.readBudgetPerDay)
        .optional(),
      targets: z.array(interactiveEntry).max(policyLimits.entries).optional(),
      contacts: z
        .array(z.string().min(1).max(policyLimits.contactLength))
        .max(policyLimits.contacts)
        .optional(),
      inquiriesTo: z
        .string()
        .min(1)
        .max(policyLimits.inquiriesToLength)
        .regex(namePattern)
        .optional(),
    })
    .optional(),
  unattended: z.array(unattendedEntry).max(policyLimits.entries).optional(),
});

/** The file of the policy as the schema returns it. */
export type PolicyFile = z.output<typeof policyFileSchema>;

/** A target of the interactive part. */
export type InteractiveTarget = z.output<typeof interactiveTarget>;

/** A target of the unattended part. */
export type UnattendedTarget = z.output<typeof unattendedTarget>;

/** A kind of target of the policy. */
export type PolicyTargetKind = InteractiveTarget['kind'];

/** An entry of the interactive part. */
export interface InteractiveEntry {
  readonly target: Readonly<InteractiveTarget>;
  readonly tools: readonly string[];
  readonly maxPerDay: number;
  /**
   * The identities whose writes with this entry need no confirmation, each
   * until its last day (ADR 0085). Only when the file names some, so that
   * the hash of a policy without them stays the same.
   */
  readonly standing?: readonly StandingApproval[];
}

/** A standing approval of an entry for one identity (ADR 0085). */
export interface StandingApproval {
  /** The ID of the actor, such as `stdio:local-stdio`, compared exactly. */
  readonly identity: string;
  /** The last UTC day on which the identity writes without a question. */
  readonly until: IsoDate;
}

/** An entry of the unattended part, with its level of redaction. */
export interface UnattendedEntry {
  readonly routine: string;
  /** The alias of the account of the runs, never {@link runnerOwnAlias}. */
  readonly credential: string;
  readonly modelRedaction: ModelRedaction;
  readonly target: Readonly<UnattendedTarget>;
  readonly tools: readonly string[];
  readonly maxPerRun: number;
  readonly maxPerDay: number;
  /**
   * The last UTC day on which the entry lets a run write (ADR 0084). After
   * it the routine still runs, and what it writes waits in the queue. Only
   * when the file names it, so that the hash of a policy without it stays
   * the same.
   */
  readonly until?: IsoDate;
  /**
   * The days on which the runs of the routine write although the account
   * has rights no tool of its routines needs, with a note in the audit
   * (ADR 0032). The same on every entry of the routine, at most
   * {@link policyLimits.rightsDriftDays} days; only when the file names it,
   * so that the hash of a policy without it stays the same.
   */
  readonly acceptRightsDrift?: {
    readonly from: IsoDate;
    readonly until: IsoDate;
  };
}

/**
 * A checked policy with every default in place, deeply frozen: what the
 * core reads after the start.
 */
export interface Policy {
  readonly schema: 'policy.v1';
  readonly interactive: {
    /** Calls per actor and UTC day of the tools in the read budget. */
    readonly readBudgetPerDay: number;
    /** Empty: what the account may, except for groups and services. */
    readonly targets: readonly InteractiveEntry[];
    /**
     * The e-mail addresses, phone numbers, IBAN and AHV numbers of the
     * church that a text Ecclium writes may hold, in the normal form of
     * the content policy (ADR 0030). Only when the file lists some, so
     * that the hash of a policy without them stays the same.
     */
    readonly contacts?: readonly string[];
    /**
     * Whom to ask, for the line of the marking at the end of every page and
     * section Ecclium adds to the wiki (ADR 0032), in the normal form of
     * the content policy. Only when the file names it, so that the hash of
     * a policy without it stays the same. Without it, Ecclium adds no page
     * and no section.
     */
    readonly inquiriesTo?: string;
  };
  readonly unattended: readonly UnattendedEntry[];
}

/**
 * The JSON Schema of the file of the policy, made with `z.toJSONSchema`
 * from the schema of zod on each call. Editors can check a file and
 * complete it with it. It describes what the operator writes, so the parts
 * and the read budget are optional; the contradictions the core refuses
 * as well, such as one target with two names, it does not express.
 *
 * @returns The schema in JSON Schema 2020-12, a new object each time.
 * @example
 * ```ts
 * policyJsonSchema().type; // 'object'
 * ```
 */
export function policyJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(policyFileSchema, {
    target: 'draft-2020-12',
    io: 'input',
  });
}
