/**
 * The pipeline of tools (ADR 0024). Only its factory and types leave core;
 * the read access and the raw client stay inside.
 *
 * @packageDocumentation
 */
export {
  type AdoptCall,
  type AdoptOutcome,
  type ApproveOutcome,
  type ApproveReason,
  type ConfirmationAnswer,
  type ConfirmationQuestion,
  createToolPipeline,
  type QueueCall,
  type QueueListOutcome,
  type QueueShowOutcome,
  type RejectOutcome,
  type RunCallOutcome,
  type RunAppointmentRequest,
  type RunBookingRequest,
  type RunCallRequest,
  type RunEndRequest,
  type RunTag,
  type RunWriteOutcome,
  type RunWriteRequest,
  type ToolOutcome,
  type ToolPipeline,
  type ToolPipelineOptions,
  type ToolRequest,
  maxAdoptionWrites,
  readinessAssignment,
  scopesOf,
  tenantOfAssignment,
  type UndoCall,
  type UndoOutcome,
  type UndoReason,
  type UndoSubject,
} from './pipeline.js';
export {
  type AccountRights,
  accountRightsOf,
  type RightsException,
  type RunPageRef,
  type ServerRights,
  serverRightsOf,
  type ServerTool,
} from './run-write.js';
