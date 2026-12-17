/**
 * The hash of a plan (ADR 0029): SHA-256 over tenant, actor, tool, kind of
 * intent, target, base version and the hash of the new content.
 *
 * Where it stands in the way of a write: planning computes it when it
 * seals a plan, and committing computes it again from the state of the
 * target right before it writes. Only when both are equal does the core
 * write; a target that changed in between gives another hash and ends the
 * write in a conflict. A confirmation and an approval of the queue name
 * the hash, so they hold for exactly this plan.
 *
 * The key of the counter of a decision about an entry of the queue hashes
 * the ID of the entry and the hash of its plan the same way, so that an
 * approval counts for exactly this entry and this plan (ADR 0029).
 *
 * The encoding is fixed and leaves no room for two inputs to meet: the
 * first field is a tag of the version of the encoding, the others follow
 * in a fixed order, and each field, the tag included, is its length in
 * bytes as a decimal number, a colon and its bytes in UTF-8. No value can
 * end one field and start the next, whatever it holds.
 *
 * @packageDocumentation
 */
import { createHash } from 'node:crypto';

import {
  type ActorKind,
  type ApprovalQuotaKey,
  approvalQuotaKey,
} from '@ecclium/mcp-churchtools-plugin-api';

import type { TargetKind } from './rules.js';

// The tags of the two encodings. A later change of either gets a new tag,
// so that no hash of one version equals one of another.
const planTag = 'ecclium.plan.v1';
const contentTag = 'ecclium.content.v1';
const approvalTag = 'ecclium.approval.v1';
const adoptionTag = 'ecclium.adoption.v1';
const queueCheckTag = 'ecclium.queue-check.v1';

const encoder = new TextEncoder();

// The fields after the tag, each with its length in bytes before it.
const hashOf = (tag: string, fields: readonly string[]): string => {
  const hash = createHash('sha256');
  for (const field of [tag, ...fields]) {
    if (!field.isWellFormed()) {
      throw new TypeError('A field of a hash is well-formed text.');
    }
    const bytes = encoder.encode(field);
    hash.update(`${String(bytes.byteLength)}:`);
    hash.update(bytes);
  }
  return hash.digest('hex');
};

/**
 * Hashes the content a plan would write, in the order its kind gives, such
 * as title and text of a new page.
 *
 * @param parts - The parts of the content.
 * @returns SHA-256 in lowercase hex.
 * @throws {TypeError} For a part with a lone surrogate.
 * @example
 * ```ts
 * contentHashOf(['Plan', '# Plan']);
 * ```
 */
export function contentHashOf(parts: readonly string[]): string {
  return hashOf(contentTag, [String(parts.length), ...parts]);
}

/** What the hash of a plan covers. */
export interface PlanHashInput {
  /** The tenant. */
  readonly tenantId: string;
  /** The kind of the actor. */
  readonly actorKind: ActorKind;
  /** The ID of the actor. */
  readonly actorId: string;
  /** The tool that planned. */
  readonly tool: string;
  /** The kind of the intent. */
  readonly intentKind: string;
  /** The kind of the target. */
  readonly targetKind: TargetKind;
  /** The key of the target. */
  readonly targetKey: string;
  /** The version the write is based on, or null for one without. */
  readonly baseVersion: number | null;
  /** The hash of the new content, from {@link contentHashOf}. */
  readonly contentHash: string;
}

/**
 * Computes the hash of a plan.
 *
 * @param input - Tenant, actor, tool, intent, target, base version and
 *   hash of the content.
 * @returns SHA-256 in lowercase hex.
 * @throws {TypeError} For a base version that is no whole number from 0
 *   and for a field with a lone surrogate.
 * @example
 * ```ts
 * planHashOf({ tenantId: 'default', actorKind: 'service',
 *   actorId: 'stdio:local-stdio', tool: 'ct_wiki_page_update',
 *   intentKind: 'wikiPageUpdate', targetKind: 'wiki_page',
 *   targetKey: '12/<guid>', baseVersion: 3, contentHash });
 * ```
 */
export function planHashOf(input: PlanHashInput): string {
  const { baseVersion } = input;
  if (
    baseVersion !== null &&
    (!Number.isSafeInteger(baseVersion) || baseVersion < 0)
  ) {
    throw new TypeError('A base version is a whole number from 0.');
  }
  return hashOf(planTag, [
    input.tenantId,
    input.actorKind,
    input.actorId,
    input.tool,
    input.intentKind,
    input.targetKind,
    input.targetKey,
    // Empty for a write without a base version, which no number writes as.
    baseVersion === null ? '' : String(baseVersion),
    input.contentHash,
  ]);
}

// The ID of an entry as the pipeline draws it, and a hash of a plan.
const entryIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const planHashPattern = /^[0-9a-f]{64}$/;

/**
 * The key under which the core counts a decision about an entry of the
 * queue of approvals in the store of quotas (ADR 0029): a hash of the ID
 * of the entry and the hash of its plan. An approval and a rejection count
 * under the same key, and only the one that counts 1 decides.
 *
 * @param queueId - The ID of the entry, a UUID in lower case.
 * @param planHash - The hash of the plan of the entry.
 * @returns The key.
 * @throws {TypeError} For an ID or a hash of another form.
 * @example
 * ```ts
 * approvalKeyOf(queueId, content.planHash); // 'approval:…'
 * ```
 */
export function approvalKeyOf(
  queueId: string,
  planHash: string,
): ApprovalQuotaKey {
  if (!entryIdPattern.test(queueId) || !planHashPattern.test(planHash)) {
    throw new TypeError('The key of a decision needs an ID and a hash.');
  }
  return approvalQuotaKey(hashOf(approvalTag, [queueId, planHash]));
}

/** What the check value of an adoption covers (ADR 0032). */
export interface AdoptionCheckInput {
  /** The GUID of the page, in lower case. */
  readonly guid: string;
  /** The version of the page as read. */
  readonly version: number;
  /** The lines of the section as they stand on the page. */
  readonly section: string;
  /** The new line of the marking. */
  readonly line: string;
}

/**
 * The check value of an adoption (ADR 0032): the first 16 hex digits of
 * the hash over the page, its version, the section and the new line. The
 * operator sees it in the preview of `ecclium marker adopt` and gives it
 * back with `--confirm`, so that the second call writes only what the
 * first one showed. It is no secret and no proof of a person; it ties the
 * confirmation to the state of the page that was shown.
 *
 * @param input - Page, version, section and new line.
 * @returns 16 hex digits in lower case.
 * @throws {TypeError} For a field with a lone surrogate.
 * @example
 * ```ts
 * adoptionCheckOf({ guid, version: 4, section: '## W46', line }).length; // 16
 * ```
 */
export function adoptionCheckOf(input: AdoptionCheckInput): string {
  return hashOf(adoptionTag, [
    input.guid,
    String(input.version),
    input.section,
    input.line,
  ]).slice(0, 16);
}

/** What the check value of an approval from the queue is made of. */
export interface QueueApprovalCheckInput {
  /** The ID of the entry, in lower case. */
  readonly queueId: string;
  /** The hash of the plan the entry holds. */
  readonly planHash: string;
  /** The summary the entry holds, as `ecclium queue show` shows it. */
  readonly summary: string;
}

/**
 * The check value of an approval from the queue (ADR 0029): the first 16
 * hex digits of the hash over the ID of the entry, the hash of its plan
 * and its summary. `ecclium queue show` shows it, and `ecclium queue
 * approve` writes only with it, so that an approval names the entry the
 * operator read. It is no secret and no proof of a person: whoever can
 * call `queue show` can read it.
 *
 * @param input - ID, hash of the plan and summary of the entry.
 * @returns 16 hex digits in lower case.
 * @throws {TypeError} For a field with a lone surrogate.
 * @example
 * ```ts
 * queueApprovalCheckOf({ queueId, planHash, summary }).length; // 16
 * ```
 */
export function queueApprovalCheckOf(input: QueueApprovalCheckInput): string {
  return hashOf(queueCheckTag, [
    input.queueId,
    input.planHash,
    input.summary,
  ]).slice(0, 16);
}
