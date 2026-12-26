/**
 * The schema of an audit event of version 1 (ADR 0028, ADR 0054). Every
 * field has a pattern or a closed list. The patterns keep out e-mail
 * addresses, spaces, line breaks and other free text. A name written as a
 * slug, such as max-mustermann, still fits the ID of a tenant, a routine or
 * an actor, so these come only from the configuration and the identity.
 *
 * @packageDocumentation
 */
import {
  type ActorKind,
  type AuditAuthReason,
  type AuditOutcome,
  type AuditRunResult,
  type AuditRunStep,
  type AuditType,
  type ConfirmationPath,
  type WriteState,
  contentViolationKinds,
  queueDecisionKinds,
  errorCodes,
  objectKinds,
} from '@ecclium/mcp-churchtools-plugin-api';
import { z } from 'zod';

import {
  hostPattern,
  modes,
  sha256Pattern,
  tenantIdPattern,
  timestampPattern,
  toolNamePattern,
  uuidPattern,
} from '../logger/index.js';

/** Every {@link ActorKind}, frozen. */
export const actorKinds: readonly ActorKind[] = Object.freeze([
  'service',
  'user',
  'runner',
  'operator',
]);

/**
 * Every {@link AuditType}, frozen: a call of a tool, the run of
 * `ecclium undo` that takes back a write from its snapshot, a decision
 * of the operator about an entry of the queue of approvals (ADR 0031),
 * the end of a run of a routine (ADR 0033), the run of `ecclium marker
 * adopt` that signs the section of a run anew (ADR 0032), and a failed
 * sign-in over HTTP (ADR 0074). `ecclium audit show` sorts the rows of a
 * day in this order.
 */
export const auditTypes: readonly AuditType[] = Object.freeze([
  'tool_call',
  'undo',
  'approval',
  'run',
  'adoption',
  'auth',
]);

/**
 * Every {@link AuditAuthReason}, frozen: the reasons of a refused sign-in
 * that count against the address of a client (ADR 0073, ADR 0074), in the
 * order of the list of the core. A test holds both lists alike, so that a
 * reason gives a line exactly when it counts.
 */
export const auditAuthReasons: readonly AuditAuthReason[] = Object.freeze([
  'form',
  'checksum',
  'unknown',
  'expired',
  'not_yet_valid',
  'algorithm',
  'type',
  'key',
  'signature',
  'issuer',
  'audience',
  'subject',
  'scope',
]);

/**
 * The ID of the actor of a failed sign-in whose token is not known
 * (ADR 0074). The factory of the tenant context refuses it, as it refuses
 * the placeholder, so that no call of a tool is ever recorded under it.
 */
export const unauthenticatedActorId = 'unauthenticated';

/** Every {@link AuditRunResult}, frozen. */
export const auditRunResults: readonly AuditRunResult[] = Object.freeze([
  'written',
  'unchanged',
  'queued',
  'drafted',
  'preview',
  'failed',
]);

/** Every {@link AuditRunStep}, frozen, in the order of a run. */
export const auditRunSteps: readonly AuditRunStep[] = Object.freeze([
  'input',
  'model',
  'answer',
  'content',
  'write',
]);

/** The most tries of one trigger of a schedule (ADR 0034). */
const maxAttempt = 3;

// The period of a run: a week after ISO 8601, a day or a month (ADR 0034).
const periodPattern = /^\d{4}-(?:W\d{2}|\d{2}(?:-\d{2})?)$/;

/** Every {@link AuditOutcome}, frozen. */
export const auditOutcomes: readonly AuditOutcome[] = Object.freeze([
  'ok',
  'error',
  'denied',
]);

/** Every {@link ConfirmationPath}, frozen. */
export const confirmationPaths: readonly ConfirmationPath[] = Object.freeze([
  'elicitation',
  'echo',
  'policy',
  'standing',
  'operator',
]);

/**
 * The outcome each {@link WriteState} goes with (ADR 0029), frozen: a
 * write that is planned, queued, written or not needed ended well, one
 * that was refused was denied, and every other one is an error.
 */
export const writeStateOutcomes: Readonly<Record<WriteState, AuditOutcome>> =
  Object.freeze({
    __proto__: null,
    started: 'ok',
    planned: 'ok',
    queued: 'ok',
    verified: 'ok',
    skipped: 'ok',
    denied: 'denied',
    conflict: 'error',
    failed: 'error',
    rolledBack: 'error',
  });

/** Every {@link WriteState}, frozen. */
export const writeStates: readonly WriteState[] = Object.freeze(
  Object.keys(writeStateOutcomes) as WriteState[],
);

/** The most entries a list in an audit event may have. */
export const auditLimits = Object.freeze({
  objectRefs: 100,
  pluginHashes: 64,
  /** The largest count of IDs left out of `objectRefs`. */
  objectRefsOmitted: 1_000_000,
});

/**
 * The fields a line of the audit file has and its copy on the stream of
 * the logger has not, frozen. The copy has an empty `objectRefs` instead
 * of the IDs (ADR 0028).
 */
export const fileOnlyFields: readonly string[] = Object.freeze([
  'objectRefsOmitted',
  'withheldAfterRead',
  'seq',
  'prevHash',
]);

/**
 * The kinds of objects an entry of `objectRefs` may name, frozen: persons
 * and groups, and the kinds of object the input of a tool can name. A
 * closed list, so that the part before the colon cannot carry a name
 * (ADR 0028).
 */
export const objectDomains: readonly string[] = Object.freeze([
  'person',
  'group',
  ...objectKinds,
]);

// Regular expressions without flags, like those of the logger. An actor ID
// is a neutral name such as stdio:local-stdio, never an e-mail address: no
// capital letter, no dot, no @ and no space. A name as a slug would fit, so
// the identity must not make one (ADR 0003).
const actorIdPattern = /^[a-z][a-z0-9_-]{0,31}(?::[a-z0-9_-]{1,64})?$/;

/**
 * Tells whether a value is the ID of an actor as the audit takes it, such
 * as `stdio:local-stdio`. The store of quotas checks it before it keeps a
 * counter for the actor (ADR 0063).
 *
 * @param value - Any value.
 * @returns Whether it fits.
 */
export const isActorId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 97 && actorIdPattern.test(value);
const vendorPattern = /^[a-z][a-z0-9-]{0,31}$/;
// A model as the vendor names it, at most 64 characters with the limit of
// the field, such as example-model-1 or, with one slash between maker and
// model, example-maker/example-model-1 (ADR 0033). A slash never stands at
// either end or twice, so no address passes for a model.
const modelPattern =
  /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)?$/;
const countryPattern = /^[A-Z]{2}$/;
// A term such as eu_gdpr, never text with spaces or dots. Which terms exist
// is still open; until then any term of this form fits.
const termPattern = /^[a-z][a-z0-9_]{0,31}$/;
// A kind from objectDomains and the ID of an object, such as person:1, never
// its name. A test keeps the alternatives in line with the list.
const objectRefPattern =
  /^(?:person|group|event|appointment|calendar|resource|booking|service|song|wiki_category|wiki_page):(?:[0-9]{1,16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

// The length is checked first and stops the check, so that a huge string
// never reaches its pattern.
const text = (maxLength: number, pattern: RegExp) =>
  z.string().max(maxLength, { abort: true }).regex(pattern);

/** The schemas of the single fields, which the sink checks one by one. */
export const auditFieldSchemas = Object.freeze({
  eventId: text(36, uuidPattern),
  ts: text(24, timestampPattern),
  type: z.enum(auditTypes),
  undoes: text(36, uuidPattern),
  queueId: text(36, uuidPattern),
  decision: z.enum(queueDecisionKinds),
  tenantId: text(63, tenantIdPattern),
  actorKind: z.enum(actorKinds),
  actorId: text(97, actorIdPattern),
  mode: z.enum(modes),
  runId: text(36, uuidPattern),
  routineId: text(63, tenantIdPattern),
  tool: text(63, toolNamePattern),
  outcome: z.enum(auditOutcomes),
  confirmation: z.enum(confirmationPaths),
  writeState: z.enum(writeStates),
  sent: z.boolean(),
  hash: text(64, sha256Pattern),
  vendor: text(32, vendorPattern),
  model: text(64, modelPattern),
  hostingCountry: text(2, countryPattern),
  endpointHost: text(253, hostPattern),
  term: text(32, termPattern),
  objectRef: text(50, objectRefPattern),
  objectRefsOmitted: z.int().min(1).max(auditLimits.objectRefsOmitted),
  withheldAfterRead: z.literal(true),
  rightsDriftAccepted: z.literal(true),
  errorCode: z.enum(errorCodes),
  authReason: z.enum(auditAuthReasons),
  contentViolation: z.enum(contentViolationKinds),
  runResult: z.enum(auditRunResults),
  runStep: z.enum(auditRunSteps),
  attempt: z.int().min(1).max(maxAttempt),
  period: text(10, periodPattern),
  egressOff: z.literal(true),
  durationMs: z.int().min(0).max(86_400_000),
  seq: z.int().min(1),
});

const fields = auditFieldSchemas;

/**
 * An audit event of version 1, a line of the audit file. Strict: an
 * unknown key fails it. An event with the outcome `ok` has no error code,
 * and one with `error` or `denied` has one. A line of the type `undo`
 * names the write it takes back in `undoes` and has no tool; no other line
 * has `undoes` (ADR 0031). A line of the type `approval` names the entry
 * of the queue in `queueId` and what was decided in `decision`, has no
 * tool, and a rejection has neither the state of a write nor a way of a
 * confirmation; no other line has `queueId` or `decision` (ADR 0031). A
 * line of the type `run` ends a run of a routine: it names the run and
 * how it ended in `runResult`, `failed` exactly when the outcome is not
 * `ok`, with the step of a failure, the try and the period, and has no
 * tool, no state of a write and no way of a confirmation; no other line
 * has these fields (ADR 0033). A line of the type `adoption` signs the
 * section of a run anew for the operator: it always names the run, which
 * the operator named, and has no tool (ADR 0032). A line of the type
 * `auth` records a failed sign-in over HTTP: it names its reason in
 * `authReason`, says `denied` with `auth`, is interactive, by a user, with
 * no ID, and has nothing of a call, a write or a run; no other line has a
 * reason of a sign-in (ADR 0074). A count of left out
 * IDs comes only with 100 IDs, and the mark of a result read but held back
 * only with `denied` and `policy_denied`. The copy on the stream of the logger is the same line
 * without the IDs and without the fields in {@link fileOnlyFields}.
 */
export const auditEventV1Schema = z
  .strictObject({
    v: z.literal(1),
    eventId: fields.eventId,
    ts: fields.ts,
    type: fields.type,
    undoes: fields.undoes.optional(),
    queueId: fields.queueId.optional(),
    decision: fields.decision.optional(),
    tenantId: fields.tenantId,
    actor: z
      .strictObject({ kind: fields.actorKind, id: fields.actorId })
      .readonly(),
    mode: fields.mode,
    runId: fields.runId.optional(),
    routineId: fields.routineId.optional(),
    tool: fields.tool.optional(),
    outcome: fields.outcome,
    confirmation: fields.confirmation.optional(),
    writeState: fields.writeState.optional(),
    sent: fields.sent.optional(),
    policyHash: fields.hash.optional(),
    provider: z
      .strictObject({
        vendor: fields.vendor,
        model: fields.model,
        hostingCountry: fields.hostingCountry,
        endpointHost: fields.endpointHost,
        transferBasis: fields.term.optional(),
      })
      .readonly()
      .optional(),
    pluginHashes: z
      .array(fields.hash)
      .max(auditLimits.pluginHashes)
      .readonly()
      .optional(),
    dataProtectionRegime: fields.term.optional(),
    objectRefs: z
      .array(fields.objectRef)
      .max(auditLimits.objectRefs)
      .readonly(),
    objectRefsOmitted: fields.objectRefsOmitted.optional(),
    errorCode: fields.errorCode.optional(),
    authReason: fields.authReason.optional(),
    contentViolations: z
      .array(fields.contentViolation)
      .min(1)
      .max(contentViolationKinds.length)
      .readonly()
      .optional(),
    withheldAfterRead: fields.withheldAfterRead.optional(),
    rightsDriftAccepted: fields.rightsDriftAccepted.optional(),
    runResult: fields.runResult.optional(),
    runStep: fields.runStep.optional(),
    attempt: fields.attempt.optional(),
    period: fields.period.optional(),
    egressOff: fields.egressOff.optional(),
    durationMs: fields.durationMs,
    seq: fields.seq.optional(),
    prevHash: fields.hash.optional(),
  })
  // The output of zod is an ordinary object, so only an own error code
  // counts: one added to Object.prototype must not fail a valid event.
  .refine(
    (event) =>
      (event.outcome === 'ok') ===
      (!Object.hasOwn(event, 'errorCode') || event.errorCode === undefined),
  )
  // An undo always names the write it takes back, and only an undo does
  // (ADR 0031).
  .refine(
    (event) =>
      (event.type === 'undo') ===
      (Object.hasOwn(event, 'undoes') && event.undoes !== undefined),
  )
  // A decision about an entry of the queue always names the entry and what
  // was decided, and only such a line does (ADR 0031).
  .refine(
    (event) =>
      (event.type === 'approval') ===
        (Object.hasOwn(event, 'queueId') && event.queueId !== undefined) &&
      (event.type === 'approval') ===
        (Object.hasOwn(event, 'decision') && event.decision !== undefined),
  )
  // An undo and a decision call no tool, and the tool of the write may no
  // longer be registered (ADR 0031). The end of a run calls none either:
  // its reads and its write have lines of their own (ADR 0033), nor does an
  // adoption, which the core writes itself (ADR 0032), nor a failed
  // sign-in (ADR 0074).
  .refine(
    (event) =>
      (event.type !== 'undo' &&
        event.type !== 'approval' &&
        event.type !== 'run' &&
        event.type !== 'adoption' &&
        event.type !== 'auth') ||
      !Object.hasOwn(event, 'tool') ||
      event.tool === undefined,
  )
  // A failed sign-in always names its reason, and only such a line does
  // (ADR 0074).
  .refine(
    (event) =>
      (event.type === 'auth') ===
      (Object.hasOwn(event, 'authReason') && event.authReason !== undefined),
  )
  // A failed sign-in is a refusal with the code auth, of a user in the
  // interactive mode, and names no object. It calls no tool and holds
  // nothing of a call, a write or a run, so that its line can carry no
  // value of the request (ADR 0074).
  .refine((event) => {
    if (event.type !== 'auth') return true;
    const has = (key: keyof typeof event): boolean =>
      Object.hasOwn(event, key) && event[key] !== undefined;
    return (
      event.outcome === 'denied' &&
      event.errorCode === 'auth' &&
      event.mode === 'interactive' &&
      event.actor.kind === 'user' &&
      event.objectRefs.length === 0 &&
      ![
        'tool',
        'runId',
        'routineId',
        'confirmation',
        'writeState',
        'sent',
        'policyHash',
        'provider',
        'contentViolations',
        'rightsDriftAccepted',
        'withheldAfterRead',
      ].some((key) => has(key as keyof typeof event))
    );
  })
  // An adoption always names the run whose section it signs (ADR 0032).
  .refine(
    (event) =>
      event.type !== 'adoption' ||
      (Object.hasOwn(event, 'runId') && event.runId !== undefined),
  )
  // The end of a run always says how it ended and names its run, and only
  // such a line has a result, a step, a try, a period or the note that the
  // runner ran without its proxy (ADR 0035). Its routine comes
  // from the run; a placeholder for it could be the ID of a real routine,
  // so an invalid one is left out instead. It holds no state of a write
  // and no way of a confirmation, which stand on the line of the write
  // (ADR 0033).
  .refine((event) => {
    const has = (key: keyof typeof event): boolean =>
      Object.hasOwn(event, key) && event[key] !== undefined;
    if (event.type !== 'run') {
      return (
        !has('runResult') &&
        !has('runStep') &&
        !has('attempt') &&
        !has('period') &&
        !has('egressOff')
      );
    }
    return (
      has('runResult') &&
      has('runId') &&
      !has('writeState') &&
      !has('confirmation')
    );
  })
  // A run failed exactly when its line does not say ok, and only a failed
  // run names the step it ended in.
  .refine(
    (event) =>
      event.type !== 'run' ||
      ((event.runResult === 'failed') === (event.outcome !== 'ok') &&
        (event.runStep === undefined || event.runResult === 'failed')),
  )
  // A rejection wrote nothing: it has no state of a write and no way of a
  // confirmation (ADR 0031).
  .refine(
    (event) =>
      event.decision !== 'rejected' ||
      ((!Object.hasOwn(event, 'writeState') ||
        event.writeState === undefined) &&
        (!Object.hasOwn(event, 'confirmation') ||
          event.confirmation === undefined)),
  )
  .refine(
    (event) =>
      !Object.hasOwn(event, 'objectRefsOmitted') ||
      event.objectRefsOmitted === undefined ||
      event.objectRefs.length === auditLimits.objectRefs,
  )
  // Whether a write may have been sent, only on a line of a failed one,
  // which alone does not say it (ADR 0029).
  .refine(
    (event) =>
      !Object.hasOwn(event, 'sent') ||
      event.sent === undefined ||
      event.writeState === 'failed',
  )
  // The state of a write goes with its outcome (ADR 0029).
  .refine(
    (event) =>
      !Object.hasOwn(event, 'writeState') ||
      event.writeState === undefined ||
      writeStateOutcomes[event.writeState] === event.outcome,
  )
  // The reasons of a refused text go only with a refusal (ADR 0030).
  .refine(
    (event) =>
      !Object.hasOwn(event, 'contentViolations') ||
      event.contentViolations === undefined ||
      event.outcome === 'denied',
  )
  .refine(
    (event) =>
      !Object.hasOwn(event, 'withheldAfterRead') ||
      event.withheldAfterRead === undefined ||
      (event.outcome === 'denied' && event.errorCode === 'policy_denied'),
  )
  .readonly();

/**
 * The JSON Schema of a line of the audit file, made with `z.toJSONSchema`
 * from {@link auditEventV1Schema} on each call (ADR 0028). Only this plain
 * object leaves the core, never the zod schema, which a caller could
 * widen.
 *
 * @returns The schema in JSON Schema 2020-12, a new object each time.
 * @example
 * ```ts
 * auditEventJsonSchema().type; // 'object'
 * ```
 */
export function auditEventJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(auditEventV1Schema, {
    target: 'draft-2020-12',
    io: 'output',
  });
}

/**
 * Values the sink writes instead of an invalid required field. Each one
 * passes the schema. The factory of the tenant context refuses the tenant
 * `invalid`, the actor `invalid`, the zero UUID as run or event and the
 * tool `ct_unknown`, and the registry will refuse that tool as well, so
 * that a placeholder is never taken for a real value. The zero UUID in
 * `undoes` of an undo therefore names no write. On the end of a run, the
 * zero UUID names no run, and the result `failed` claims nothing was
 * written. A failed sign-in without a valid reason still records the
 * failed sign-in, with `unknown`: no reason of the list is neutral, and
 * the line must not be lost.
 */
export const auditPlaceholders = Object.freeze({
  eventId: '00000000-0000-0000-0000-000000000000',
  ts: '1970-01-01T00:00:00.000Z',
  type: 'tool_call',
  undoes: '00000000-0000-0000-0000-000000000000',
  queueId: '00000000-0000-0000-0000-000000000000',
  decision: 'rejected',
  runId: '00000000-0000-0000-0000-000000000000',
  runResult: 'failed',
  authReason: 'unknown',
  tenantId: 'invalid',
  actor: Object.freeze({ kind: 'service', id: 'invalid' }),
  mode: 'unattended',
  tool: 'ct_unknown',
  outcome: 'error',
  objectRefs: Object.freeze([]),
  errorCode: 'internal',
  durationMs: 0,
} as const);
