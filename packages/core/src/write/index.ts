/**
 * The entry of the write guard for the pipeline (ADR 0029): planning,
 * committing and taking back (ADR 0031), the ways of the confirmation with
 * their text and the state of a question, the entry of the queue of
 * approvals made from a plan, and what the pipeline derives from an intent
 * for the result and the audit. The sealed plan and the
 * proof stay inside the write guard; the stores of plans and nonces reach
 * the composition root through the subpath `./composition`.
 *
 * @packageDocumentation
 */
export {
  type AnswerResult,
  type AskResult,
  type ConfirmationAnswer,
  type ConfirmationQuestion,
  type ConfirmationRoute,
  confirmationRouteOf,
  confirmationSentence,
  confirmationSentences,
  type Confirmations,
  type ConfirmationWay,
  confirmationWayOf,
  createConfirmations,
  questionSentence,
} from './confirm.js';
export {
  type ConfirmationForm,
  type ConfirmationText,
  confirmationField,
  shownDiffOf,
} from './confirmation-text.js';
export type { ConfirmationState } from './request-state.js';
export { ContentRefusal } from './content-gate.js';
export {
  type AdoptionShown,
  type AdoptRequest,
  type AdoptResult,
  type ApprovedEntry,
  type ApproveRequest,
  type ApproveResult,
  type BeforeSend,
  type CommitResult,
  createWriteGuard,
  type PlanQueueReason,
  type PlanRequest,
  replaceSection,
  type RunPlanRequest,
  type UndoChange,
  type UndoRequest,
  type UndoResult,
  type WriteClient,
  type WriteGuard,
  type WriteGuardOptions,
  type WriteSnapshots,
  writeSentences,
} from './guard.js';
export { approvalKeyOf, queueApprovalCheckOf } from './plan-hash.js';
export type { AdoptionUnclear } from './adopt.js';
export { checkRunKillSwitches, routineKillSwitchOf } from './kill-switch.js';
export {
  editCalendarsOf,
  editCategoriesOf,
  rightsBeyond,
  rightsDriftAccepted,
  type RunAccountNeeds,
} from './rights-drift.js';
export { createRunWrites, isRunWrites, type RunWrites } from './run-writes.js';
export { type WriteHalt } from './write-halt.js';
export { queueEntryOf } from './queue-entry.js';
export { objectRefsOfTarget, type WriteTarget } from './rules.js';
export {
  type SnapshotToUndo,
  type UndoSubject,
  undoSubjectOf,
} from './undo.js';
