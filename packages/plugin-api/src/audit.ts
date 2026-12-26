/**
 * The audit event, version 1.
 *
 * @packageDocumentation
 */

import type { QueueDecisionKind } from './approval-queue.js';
import type { Actor, Mode } from './context.js';
import type { ErrorCode } from './errors.js';

/**
 * What an audit event records: a call of a tool, the run of
 * `ecclium undo` that takes back a write of Ecclium from its snapshot, a
 * decision of the operator about an entry of the queue of approvals
 * (ADR 0031), the end of a run of a routine with how it ended
 * (ADR 0028, ADR 0033), the run of `ecclium marker adopt` that signs
 * the section of a run anew after the key of the check codes was lost
 * (ADR 0032), or a failed sign-in over HTTP (ADR 0074). Grows with the
 * phases that add actions.
 */
export type AuditType =
  'tool_call' | 'undo' | 'approval' | 'run' | 'adoption' | 'auth';

/**
 * Why a sign-in over HTTP failed, on a line of the type `auth` (ADR 0074).
 * For a static bearer token: what followed the scheme `Bearer` had not the
 * form of a token, its checksum was wrong, no entry had its hash (also
 * after a revoke), its last day was over, or its first day lay ahead. For a
 * JWT of the OAuth mode: its form, a time ahead (`nbf`), its algorithm,
 * its type, no fitting key, its signature, its issuer, its audience, its
 * subject or no known scope. Only the reasons that count against the
 * address of a client, never a value of the request.
 */
export type AuditAuthReason =
  | 'form'
  | 'checksum'
  | 'unknown'
  | 'expired'
  | 'not_yet_valid'
  | 'algorithm'
  | 'type'
  | 'key'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'subject'
  | 'scope';

/**
 * How a run of a routine ended (ADR 0033): its section written, the page
 * holding it as written already, its write queued for the operator, a
 * draft written to a file, a preview that wrote nothing, or failed.
 */
export type AuditRunResult =
  'written' | 'unchanged' | 'queued' | 'drafted' | 'preview' | 'failed';

/**
 * The step a failed run of a routine ended in: reading its inputs, asking
 * the model, checking the answer, checking the content, or writing.
 */
export type AuditRunStep = 'input' | 'model' | 'answer' | 'content' | 'write';

/**
 * How an action ended: done, failed with an error code, or refused before it
 * ran, for example by the read-only switch or a policy.
 */
export type AuditOutcome = 'ok' | 'error' | 'denied';

/** How a write was confirmed: by the client, by echo, by policy or by the operator. */
export type ConfirmationPath =
  'elicitation' | 'echo' | 'policy' | 'standing' | 'operator';

/**
 * The state of a write at the end of a call (ADR 0029): planned and
 * waiting for a confirmation, queued for the operator, written and read
 * back, not needed, refused, ended in a conflict, failed, or taken back
 * after a failure in a run. The outcome of the line follows from it:
 * `ok` for the first four, `denied` for `denied`, `error` for the rest.
 * `denied` means nothing was sent, also for a conflict found before the
 * write, which carries the code `conflict`; the state `conflict` means the
 * write was sent and the target does not read back as planned.
 *
 * `started` is no end: it stands on a line of its own, written and
 * flushed right before the one send, with the same `eventId` as the line
 * that ends the call, so that a write whose process ended before that
 * line is still found. Its outcome is `ok`, and whoever counts calls
 * leaves it out (ADR 0028, ADR 0029).
 */
export type WriteState =
  | 'started'
  | 'planned'
  | 'queued'
  | 'verified'
  | 'skipped'
  | 'denied'
  | 'conflict'
  | 'failed'
  | 'rolledBack';

/** One reason why the content policy of the core refuses a text (ADR 0030). */
export type ContentViolationKind =
  | 'tooLong'
  | 'unparsable'
  | 'html'
  | 'image'
  | 'link'
  | 'mention'
  | 'reference'
  | 'webAddress'
  | 'contact'
  | 'masked'
  | 'unsupported'
  | 'tooDeep'
  | 'marking';

/**
 * Every {@link ContentViolationKind}, in a fixed order. Readers of the
 * audit see these names, never the text.
 */
export const contentViolationKinds: readonly ContentViolationKind[] =
  Object.freeze([
    'tooLong',
    'unparsable',
    'html',
    'image',
    'link',
    'mention',
    'reference',
    'webAddress',
    'contact',
    'masked',
    'unsupported',
    'tooDeep',
    'marking',
  ]);

/** The language model a run of the runner used, as its configuration names it. */
export interface ProviderInfo {
  /** Vendor of the model. */
  readonly vendor: string;
  /** Name of the model at the vendor. */
  readonly model: string;
  /** Country where the model is hosted. */
  readonly hostingCountry: string;
  /** Host name of the endpoint, never a URL with a path or a key. */
  readonly endpointHost: string;
  /** Legal basis of a transfer outside Switzerland and the EEA. */
  readonly transferBasis?: string;
}

/**
 * One entry of the audit: who did what for which tenant, and how it ended.
 *
 * It never holds content: no response bodies, no personal data except IDs
 * of affected objects, no tokens. Fields are added only as optional ones, so
 * that every reader of version 1 keeps working.
 */
export interface AuditEventV1 {
  /** Version of the event format. */
  readonly v: 1;
  /** Unique ID of the event. */
  readonly eventId: string;
  /** Time of the event in ISO 8601, in UTC. */
  readonly ts: string;
  /** What the event records. */
  readonly type: AuditType;
  /**
   * The `eventId` of the line of the write that an undo takes back
   * (ADR 0031). Always on a line of the type `undo` and never on another
   * one, so that each undo names the write it reverts.
   */
  readonly undoes?: string;
  /**
   * The ID of the entry of the queue of approvals that the operator
   * decided about, which is the `eventId` of the line of the call that
   * queued it (ADR 0031). Always on a line of the type `approval` and
   * never on another one.
   */
  readonly queueId?: string;
  /**
   * What the operator decided about the entry, on every line of the type
   * `approval` and never on another one. A line with `rejected` wrote
   * nothing and has neither `writeState` nor `confirmation`.
   */
  readonly decision?: QueueDecisionKind;
  /** The tenant. */
  readonly tenantId: string;
  /** Who acted. */
  readonly actor: Actor;
  /** How the request ran. */
  readonly mode: Mode;
  /** The run of the runner, if any. */
  readonly runId?: string;
  /** The routine of the run, if any. */
  readonly routineId?: string;
  /**
   * Name of the tool, if the event concerns one. Never on a line of the
   * type `undo` or `approval`: neither calls a tool, and the tool of the
   * write may no longer be registered. Never on a line of the type `run`,
   * `adoption` or `auth` either.
   */
  readonly tool?: string;
  /** How the action ended. */
  readonly outcome: AuditOutcome;
  /** How a write was confirmed, for writes only. */
  readonly confirmation?: ConfirmationPath;
  /** The state of a write at the end of the call, for writes only. */
  readonly writeState?: WriteState;
  /**
   * With the state failed only: whether the write may have reached
   * ChurchTools, so that its target needs a look.
   */
  readonly sent?: boolean;
  /**
   * Hash of the policy in force, for every call of a write tool and later
   * for runs of the runner.
   */
  readonly policyHash?: string;
  /** The language model of a run, if it used one. */
  readonly provider?: ProviderInfo;
  /** Hashes of the loaded plugins. */
  readonly pluginHashes?: readonly string[];
  /** Data protection law that applies to the tenant, in hosted operation. */
  readonly dataProtectionRegime?: string;
  /**
   * IDs of the objects a call asks for and of the persons and groups its
   * result names, as `<domain>:<ID>`, never names or content. Only the
   * audit file holds them; the copy on the stream of the logger has an
   * empty list (ADR 0028).
   */
  readonly objectRefs: readonly string[];
  /**
   * How many further IDs the call named beyond the 100 in `objectRefs`,
   * only in the audit file.
   */
  readonly objectRefsOmitted?: number;
  /** Code of the error when the outcome is `error` or `denied`. */
  readonly errorCode?: ErrorCode;
  /**
   * Why a sign-in over HTTP failed, on every line of the type `auth` and
   * never on another one (ADR 0074). Such a line names the actor
   * `bearer:<name>` when the entry of the token was found and only its
   * days did not hold, else `unauthenticated`; never an address and never
   * a token.
   */
  readonly authReason?: AuditAuthReason;
  /**
   * Why the content policy refused the text of a write, in the order of
   * {@link contentViolationKinds}, only on a line with the outcome
   * `denied` (ADR 0030).
   */
  readonly contentViolations?: readonly ContentViolationKind[];
  /**
   * Set only by the sink, only in the audit file: the server read the
   * result but held it back, because its line could not be recorded as it
   * was. The line then says `denied` with `policy_denied`.
   */
  readonly withheldAfterRead?: true;
  /**
   * A write of a run of a routine whose account has rights its routines do
   * not need, which went past the check of those rights under the
   * exception of the policy, whatever its `writeState` (ADR 0032).
   */
  readonly rightsDriftAccepted?: true;
  /**
   * How a run of a routine ended, on every line of the type `run` and
   * never on another one (ADR 0033). The outcome is `ok` for every result
   * but `failed`.
   */
  readonly runResult?: AuditRunResult;
  /** The step a failed run ended in, only with the result `failed`. */
  readonly runStep?: AuditRunStep;
  /**
   * Which try of a trigger of the schedule the run was, from 1 to 3, only
   * on a line of the type `run`; a run by hand has none (ADR 0034).
   */
  readonly attempt?: number;
  /**
   * The period of the run, such as `2026-W46`, `2026-11-10` or `2026-11`,
   * only on a line of the type `run` (ADR 0034).
   */
  readonly period?: string;
  /**
   * Set only on a line of the type `run`: the runner ran without its
   * proxy, because `ECCLIUM_EGRESS` is `off` (ADR 0035).
   */
  readonly egressOff?: true;
  /** Duration of the action in milliseconds. */
  readonly durationMs: number;
  /** Position in a hash chain, set only by a sink that chains, never by the producer. */
  readonly seq?: number;
  /** Hash of the previous event in the chain, set only by a sink that chains. */
  readonly prevHash?: string;
}
