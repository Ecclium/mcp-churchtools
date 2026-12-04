import type { Clock, Logger } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import { signInRefusals } from '../identity/refusals.js';
import type { LineWriter } from '../logger/index.js';
import { auditEventV1Schema } from './schema.js';
import {
  createSignInAudit,
  maxAuthLinesPerMinute,
  type SignInRefusalReport,
} from './sign-in-audit.js';
import { createAuditSink } from './sink.js';

// The lines of the type auth for failed sign-ins over HTTP (ADR 0074),
// written through a real sink into a list, with a clock the test moves.

const start = Date.parse('2026-11-30T10:00:00.000Z');

interface Made {
  readonly record: (refusal: SignInRefusalReport) => string;
  readonly dropped: () => number;
  readonly audit: () => Record<string, unknown>[];
  /** The log lines of the sink, which reports a field it repaired. */
  readonly sinkLogs: () => string[];
  /** The events the audit of sign-ins gave its logger. */
  readonly warnings: string[];
  readonly clock: { time: number | (() => number) };
}

function make(): Made {
  const lines: string[] = [];
  const writer: LineWriter = {
    write: (line) => {
      lines.push(line);
      return true;
    },
  };
  const clock: Made['clock'] = { time: start };
  const now: Clock = {
    now: () => (typeof clock.time === 'function' ? clock.time() : clock.time),
  };
  const sink = createAuditSink({
    writer,
    clock: now,
    isKnownTool: () => true,
  });
  const warnings: string[] = [];
  const logger: Logger = {
    debug: () => undefined,
    info: () => undefined,
    // The event alone: a field, even an empty one, would show here.
    warn: (...given: unknown[]) => {
      warnings.push(
        given.length === 1 ? String(given[0]) : JSON.stringify(given),
      );
    },
    error: () => undefined,
  };
  const signIns = createSignInAudit({ audit: sink, clock: now, logger });
  return {
    record: (refusal) => signIns.record(refusal),
    dropped: () => signIns.dropped(),
    audit: () =>
      lines
        .filter((line) => line.startsWith('{"v":1,'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    sinkLogs: () => lines.filter((line) => !line.startsWith('{"v":1,')),
    warnings,
    clock,
  };
}

const counted = [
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
] as const;

describe('a failed sign-in', () => {
  it.each(counted)(
    'with %s gives one line of the type auth that fits the schema, without one report of the sink',
    (reason) => {
      const { record, audit, sinkLogs } = make();
      expect(record({ reason })).toBe('recorded');
      const [line] = audit();
      expect(audit()).toHaveLength(1);
      expect(line).toMatchObject({
        v: 1,
        ts: '2026-11-30T10:00:00.000Z',
        type: 'auth',
        tenantId: 'default',
        actor: { kind: 'user', id: 'unauthenticated' },
        mode: 'interactive',
        outcome: 'denied',
        errorCode: 'auth',
        authReason: reason,
        objectRefs: [],
        durationMs: 0,
      });
      expect(auditEventV1Schema.safeParse(line).success).toBe(true);
      expect(sinkLogs()).toEqual([]);
    },
  );

  it('names the actor bearer:<name> only for a token whose entry was found', () => {
    const { record, audit } = make();
    record({ reason: 'expired', name: 'claude-code-office' });
    record({ reason: 'not_yet_valid', name: 'claude-code-office' });
    // Counter-checks: a name with any other reason, a name of another
    // form, and none.
    record({ reason: 'unknown', name: 'claude-code-office' } as never);
    record({ reason: 'form', name: 'claude-code-office' } as never);
    record({ reason: 'expired', name: 'Max.Mustermann' });
    record({ reason: 'expired', name: 'max.mustermann@example.org' });
    record({ reason: 'expired', name: 'a'.repeat(33) });
    record({ reason: 'expired' });
    expect(audit().map((line) => (line['actor'] as { id: string }).id)).toEqual(
      [
        'bearer:claude-code-office',
        'bearer:claude-code-office',
        'unauthenticated',
        'unauthenticated',
        'unauthenticated',
        'unauthenticated',
        'unauthenticated',
        'unauthenticated',
      ],
    );
    expect(JSON.stringify(audit())).not.toContain('Max.Mustermann');
    expect(JSON.stringify(audit())).not.toContain('example.org');
  });

  it.each([
    'missing',
    'scheme',
    'jwt_expired',
    'keys',
    'tokens_file',
    'failed',
  ] as const)('with %s, which does not count, gives no line', (reason) => {
    const { record, audit, dropped } = make();
    expect(record({ reason })).toBe('skipped');
    expect(audit()).toEqual([]);
    expect(dropped()).toBe(0);
  });

  it('decides every reason of the list: a line exactly for those that count', () => {
    const { record, audit } = make();
    for (const reason of signInRefusals) record({ reason });
    expect(audit().map((line) => line['authReason'])).toEqual([...counted]);
  });

  it('gives no line for a reason outside the list or a refusal it cannot read, and never throws', () => {
    const { record, audit } = make();
    const getter = Object.defineProperty({}, 'reason', {
      get: () => {
        throw new Error('getter');
      },
    });
    for (const refusal of [
      { reason: 'person-id-1' },
      { reason: undefined },
      null,
      undefined,
      'unknown',
      getter,
      new Proxy({ reason: 'unknown' }, {}),
    ]) {
      expect(() => record(refusal as never)).not.toThrow();
      expect(record(refusal as never)).toBe('skipped');
    }
    expect(audit()).toEqual([]);
  });
});

describe('the limit of lines per minute', () => {
  it(`writes at most ${String(maxAuthLinesPerMinute)} lines in a window of a minute, then counts the rest and logs once`, () => {
    const { record, audit, dropped, warnings, clock } = make();
    for (let index = 0; index < maxAuthLinesPerMinute; index += 1) {
      expect(record({ reason: 'unknown' })).toBe('recorded');
    }
    expect(warnings).toEqual([]);
    clock.time = start + 59_999;
    expect(record({ reason: 'unknown' })).toBe('limited');
    expect(record({ reason: 'expired', name: 'claude-code-office' })).toBe(
      'limited',
    );
    expect(audit()).toHaveLength(maxAuthLinesPerMinute);
    expect(dropped()).toBe(2);
    expect(warnings).toEqual(['audit_auth_lines_limited']);
    // A new window a minute after the first line: lines again, and the
    // log line once more when it is full.
    clock.time = start + 60_000;
    expect(record({ reason: 'unknown' })).toBe('recorded');
    for (let index = 1; index < maxAuthLinesPerMinute; index += 1) {
      record({ reason: 'unknown' });
    }
    expect(record({ reason: 'unknown' })).toBe('limited');
    expect(audit()).toHaveLength(2 * maxAuthLinesPerMinute);
    expect(dropped()).toBe(3);
    expect(warnings).toEqual([
      'audit_auth_lines_limited',
      'audit_auth_lines_limited',
    ]);
  });

  it('counts only lines of reasons that count', () => {
    const { record, audit } = make();
    for (let index = 0; index < 100; index += 1) record({ reason: 'missing' });
    for (let index = 0; index < maxAuthLinesPerMinute; index += 1) {
      expect(record({ reason: 'form' })).toBe('recorded');
    }
    expect(audit()).toHaveLength(maxAuthLinesPerMinute);
  });

  it('keeps the last time of a clock that throws or gives no number, and starts anew when it runs back', () => {
    const { record, dropped, clock } = make();
    for (let index = 0; index < maxAuthLinesPerMinute; index += 1) {
      record({ reason: 'unknown' });
    }
    for (const broken of [
      () => {
        throw new Error('clock');
      },
      () => Number.NaN,
      () => Number.POSITIVE_INFINITY,
    ]) {
      clock.time = broken;
      // No window ends with a broken clock.
      expect(record({ reason: 'unknown' })).not.toBe('recorded');
    }
    expect(dropped()).toBe(3);
    clock.time = start - 1;
    expect(record({ reason: 'unknown' })).toBe('recorded');
  });

  it('still counts a line when the logger throws', () => {
    const lines: string[] = [];
    const signIns = createSignInAudit({
      audit: createAuditSink({
        writer: {
          write: (line) => {
            lines.push(line);
            return true;
          },
        },
        clock: { now: () => start },
        isKnownTool: () => true,
      }),
      clock: { now: () => start },
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => {
          throw new Error('log');
        },
        error: () => undefined,
      },
    });
    for (let index = 0; index < maxAuthLinesPerMinute; index += 1) {
      signIns.record({ reason: 'unknown' });
    }
    expect(() => signIns.record({ reason: 'unknown' })).not.toThrow();
    expect(signIns.dropped()).toBe(1);
    expect(lines.filter((line) => line.startsWith('{"v":1,'))).toHaveLength(
      maxAuthLinesPerMinute,
    );
  });
});

describe('a sink that fails', () => {
  it('says failed for a line the sink did not take, and failed for one that throws', () => {
    for (const recordOf of [
      () => false,
      () => {
        throw new Error('sink');
      },
    ]) {
      const signIns = createSignInAudit({
        audit: { record: recordOf },
        clock: { now: () => start },
        logger: {
          debug: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
        },
      });
      expect(signIns.record({ reason: 'unknown' })).toBe('failed');
    }
  });
});

describe('createSignInAudit', () => {
  it('refuses options without a sink, a clock or a logger', () => {
    const audit = { record: () => true };
    const clock = { now: () => start };
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    };
    for (const options of [
      { clock, logger },
      { audit, logger },
      { audit, clock },
      { audit: {}, clock, logger },
      { audit, clock: {}, logger },
      { audit, clock, logger: null },
      { audit, clock, logger: 'log' },
    ]) {
      expect(() => createSignInAudit(options as never)).toThrow(TypeError);
    }
    expect(Object.isFrozen(createSignInAudit({ audit, clock, logger }))).toBe(
      true,
    );
  });
});
