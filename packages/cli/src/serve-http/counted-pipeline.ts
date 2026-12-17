/**
 * The pipeline of `ecclium serve-http` with the count of its calls (ADR
 * 0073): every call of a tool over HTTP counts by its result, `ok`,
 * `question` for a write that waits for an answer, or the error code. The
 * place ingress does not read the outcomes of the pipeline, so the
 * composition root counts them here, around the pipeline it hands on.
 * Every other function of the pipeline stays as it is.
 *
 * @packageDocumentation
 */
import type { ToolOutcome, ToolPipeline } from '@ecclium/mcp-churchtools-core';
import type {
  HttpMetrics,
  ToolCallResult,
} from '@ecclium/mcp-churchtools-server/http';

/**
 * The result of one call for the counters: `ok`, `question` or the code.
 *
 * @param outcome - What the pipeline gave.
 * @returns The label of the call.
 * @example
 * ```ts
 * toolCallResultOf({ ok: false, error }); // 'policy_denied', say
 * ```
 */
export function toolCallResultOf(outcome: ToolOutcome): ToolCallResult {
  if (outcome.ok) return 'ok';
  return outcome.question === undefined ? outcome.error.code : 'question';
}

/**
 * Wraps a pipeline so that each call counts by its result. A counter that
 * fails changes no outcome.
 *
 * @param pipeline - The pipeline of the server.
 * @param metrics - The counters of the process.
 * @param running - Holds each call while it runs, so that the close of the
 *   server can wait for a write on its way (ADR 0073).
 * @returns The same pipeline with a counting `call`, frozen.
 * @example
 * ```ts
 * const counted = countedPipeline(composed.pipeline, metrics);
 * ```
 */
export function countedPipeline(
  pipeline: ToolPipeline,
  metrics: Pick<HttpMetrics, 'countToolCall'>,
  running?: Set<Promise<ToolOutcome>>,
): ToolPipeline {
  return Object.freeze({
    ...pipeline,
    call: async (
      name: string,
      input: unknown,
      request: Parameters<ToolPipeline['call']>[2],
    ): Promise<ToolOutcome> => {
      const pending = pipeline.call(name, input, request);
      running?.add(pending);
      let outcome: ToolOutcome;
      try {
        outcome = await pending;
      } finally {
        running?.delete(pending);
      }
      try {
        metrics.countToolCall(toolCallResultOf(outcome));
      } catch {
        // The outcome does not depend on the counters.
      }
      return outcome;
    },
  });
}
