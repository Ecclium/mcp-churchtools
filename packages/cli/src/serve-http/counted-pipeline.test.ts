import type {
  ToolOutcome,
  ToolPipeline,
  ToolRequest,
} from '@ecclium/mcp-churchtools-core';
import { createHttpMetrics } from '@ecclium/mcp-churchtools-server/http';
import { redactedOutcome } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { countedPipeline, toolCallResultOf } from './counted-pipeline.js';

// The count of the calls over HTTP by result (ADR 0073), around the
// pipeline the composition root hands on; every other function stays.

const failed = (code: 'policy_denied' | 'network'): ToolOutcome =>
  Object.freeze({
    ok: false,
    error: Object.freeze({ code, message: 'A fixed sentence.' }),
  });

const question = Object.freeze({
  ok: false,
  error: Object.freeze({
    code: 'confirmation_required',
    message: 'A fixed sentence.',
  }),
  question: Object.freeze({}),
}) as unknown as ToolOutcome;

const pipelineOf = (outcomes: ToolOutcome[]): ToolPipeline =>
  Object.freeze({
    __proto__: null,
    call: () => Promise.resolve(outcomes.shift() as ToolOutcome),
    callForRun: () =>
      Promise.resolve({ ok: false, code: 'internal', transient: false }),
    writeForRun: () =>
      Promise.resolve({
        ok: false,
        code: 'internal',
        sent: false,
        transient: false,
      }),
    endRun: () => false,
    undo: () => Promise.resolve({ kind: 'off' }),
    adopt: () => Promise.resolve({ kind: 'off' }),
    reject: () => Promise.resolve({ kind: 'off' }),
    approve: () => Promise.resolve({ kind: 'off' }),
    listQueue: () => Promise.resolve({ kind: 'off' }),
    showQueue: () => Promise.resolve({ kind: 'off' }),
    ready: () => Promise.resolve(true),
  }) as unknown as ToolPipeline;

const request = {} as ToolRequest;

const countOf = (text: string, result: string): number =>
  Number(
    new RegExp(
      `^ecclium_http_tool_calls_total\\{result="${result}"\\} (\\d+)$`,
      'm',
    ).exec(text)?.[1],
  );

describe('the result of a call', () => {
  it('is ok, question or the code of the error', () => {
    expect(toolCallResultOf(redactedOutcome({ text: 'a' }))).toBe('ok');
    expect(toolCallResultOf(failed('policy_denied'))).toBe('policy_denied');
    expect(toolCallResultOf(question)).toBe('question');
  });
});

describe('the counted pipeline', () => {
  it('counts each call by its result and hands the outcome on unchanged', async () => {
    const outcomes = [
      redactedOutcome({ text: 'a' }),
      failed('network'),
      question,
    ];
    const given = [...outcomes];
    const metrics = createHttpMetrics();
    const counted = countedPipeline(pipelineOf(outcomes), metrics);
    for (const outcome of given) {
      expect(await counted.call('ct_example_echo', {}, request)).toBe(outcome);
    }
    const text = metrics.render(undefined);
    expect(countOf(text, 'ok')).toBe(1);
    expect(countOf(text, 'network')).toBe(1);
    expect(countOf(text, 'question')).toBe(1);
    expect(countOf(text, 'confirmation_required')).toBe(0);
  });

  it('keeps every other function of the pipeline', () => {
    const inner = pipelineOf([]);
    const counted = countedPipeline(inner, createHttpMetrics());
    expect(Object.keys(counted).sort()).toEqual(Object.keys(inner).sort());
    // The same functions, read as properties without calling them.
    expect(Object.getOwnPropertyDescriptor(counted, 'ready')?.value).toBe(
      Object.getOwnPropertyDescriptor(inner, 'ready')?.value,
    );
    expect(Object.getOwnPropertyDescriptor(counted, 'undo')?.value).toBe(
      Object.getOwnPropertyDescriptor(inner, 'undo')?.value,
    );
    expect(Object.isFrozen(counted)).toBe(true);
  });

  it('holds each call in running while it runs', async () => {
    const running = new Set<Promise<ToolOutcome>>();
    const outcome = redactedOutcome({ text: 'a' });
    const counted = countedPipeline(
      pipelineOf([outcome]),
      createHttpMetrics(),
      running,
    );
    const call = counted.call('ct_example_echo', {}, request);
    expect(running.size).toBe(1);
    expect(await call).toBe(outcome);
    expect(running.size).toBe(0);
  });

  it('hands the outcome on when the counter throws', async () => {
    const outcome = redactedOutcome({ text: 'a' });
    const counted = countedPipeline(pipelineOf([outcome]), {
      countToolCall: () => {
        throw new Error('no counter');
      },
    });
    expect(await counted.call('ct_example_echo', {}, request)).toBe(outcome);
  });
});
