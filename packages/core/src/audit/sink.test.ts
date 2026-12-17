import { runInNewContext } from 'node:vm';

import type { AuditEventV1 } from '@ecclium/mcp-churchtools-plugin-api';
import { assertNoCanary, makeCanaries } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { LineWriter } from '../logger/index.js';
import {
  type AuditDraft,
  auditEventV1Schema,
  auditFieldSchemas,
  type AuditFileTarget,
  auditLimits,
  type AuditSinkOptions,
  createAuditSink,
} from './index.js';

const firstId = 'a1b2c3d4-0000-4000-8000-000000000001';
const secondId = 'a1b2c3d4-0000-4000-8000-000000000002';
const nilId = '00000000-0000-0000-0000-000000000000';
const now = Date.parse('2026-10-13T08:00:00.000Z');

const base: AuditDraft = {
  type: 'tool_call',
  tenantId: 'demo-tenant',
  actor: { kind: 'user', id: 'stdio:local-stdio' },
  mode: 'interactive',
  tool: 'ct_group_search',
  outcome: 'ok',
  objectRefs: ['group:12'],
  durationMs: 12,
};

// The line on the stream of the logger, which never holds an ID, and the
// line of the audit file (ADR 0028).
const baseLine =
  '{"v":1,"eventId":"a1b2c3d4-0000-4000-8000-000000000001","ts":"2026-10-13T08:00:00.000Z","type":"tool_call","tenantId":"demo-tenant","actor":{"kind":"user","id":"stdio:local-stdio"},"mode":"interactive","tool":"ct_group_search","outcome":"ok","objectRefs":[],"durationMs":12}';
const fileLine = baseLine.replace(
  '"objectRefs":[]',
  '"objectRefs":["group:12"]',
);

interface LogLine {
  readonly event: string;
  readonly [key: string]: unknown;
}

/** A sink that writes into a list, with fixed time and IDs. */
function make(options: Partial<AuditSinkOptions> = {}): {
  readonly sink: ReturnType<typeof createAuditSink>;
  readonly lines: string[];
  readonly audit: () => string[];
  readonly logs: () => LogLine[];
  readonly toolChecks: string[];
} {
  const lines: string[] = [];
  const writer: LineWriter = {
    write: (line) => {
      lines.push(line);
      return true;
    },
  };
  const ids = [firstId, secondId];
  const toolChecks: string[] = [];
  const sink = createAuditSink({
    writer,
    clock: { now: () => now },
    isKnownTool: (name) => {
      toolChecks.push(name);
      return name === 'ct_group_search';
    },
    newId: () => ids.shift() ?? nilId,
    ...options,
  });
  return {
    sink,
    lines,
    audit: () => lines.filter((line) => line.startsWith('{"v":1,')),
    logs: () =>
      lines
        .filter((line) => !line.startsWith('{"v":1,'))
        .map((line) => JSON.parse(line) as LogLine),
    toolChecks,
  };
}

/** The one audit line, parsed. */
const event = (lines: readonly string[]): Record<string, unknown> => {
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0] ?? '') as Record<string, unknown>;
};

const events = (logs: readonly LogLine[]): string[] =>
  logs.map((line) => line.event);

/** A sink with an audit file that takes every line, as make() without. */
function makeWithFile(): ReturnType<typeof make> & {
  readonly file: () => string[];
} {
  const fileLines: string[] = [];
  const made = make({
    file: {
      write: (line) => {
        fileLines.push(line);
        return true;
      },
      ready: () => true,
      sync: () => true,
    },
  });
  return { ...made, file: () => [...fileLines] };
}

describe('a valid event', () => {
  it('gives exactly one line, and no log line', () => {
    const { sink, lines } = make();
    sink.record(base);
    expect(lines).toEqual([baseLine]);
    expect(auditEventV1Schema.safeParse(JSON.parse(baseLine)).success).toBe(
      true,
    );
  });

  it('is written in a fixed order, whatever the order of the draft', () => {
    const reversed = Object.fromEntries(
      Object.entries(base).reverse(),
    ) as unknown as AuditDraft;
    const { sink, lines } = make();
    sink.record(reversed);
    expect(lines).toEqual([baseLine]);
  });

  it('is written with every optional field in its place', () => {
    const { sink, lines, logs } = make();
    sink.record({
      ...base,
      runId: '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11',
      routineId: 'weekly-report',
      outcome: 'error',
      confirmation: 'policy',
      writeState: 'failed',
      policyHash: 'a'.repeat(64),
      provider: {
        vendor: 'example-ai',
        model: 'example-model-1',
        hostingCountry: 'CH',
        endpointHost: 'api.example.org',
        transferBasis: 'adequacy_decision',
      },
      pluginHashes: ['b'.repeat(64)],
      dataProtectionRegime: 'ch_dsg',
      errorCode: 'upstream',
    });
    expect(Object.keys(event(lines))).toEqual([
      'v',
      'eventId',
      'ts',
      'type',
      'tenantId',
      'actor',
      'mode',
      'runId',
      'routineId',
      'tool',
      'outcome',
      'confirmation',
      'writeState',
      'policyHash',
      'provider',
      'pluginHashes',
      'dataProtectionRegime',
      'objectRefs',
      'errorCode',
      'durationMs',
    ]);
    expect(logs()).toEqual([]);
  });

  it('stays one bounded line at its largest', () => {
    const { sink, file, logs } = makeWithFile();
    sink.record({
      ...base,
      objectRefs: Array.from(
        { length: auditLimits.objectRefs },
        () => 'wiki_category:0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11',
      ),
      objectRefsOmitted: auditLimits.objectRefsOmitted,
      pluginHashes: Array.from({ length: auditLimits.pluginHashes }, () =>
        'f'.repeat(64),
      ),
    });
    expect(file()).toHaveLength(1);
    expect(file()[0]?.length).toBeLessThan(16_384);
    expect(logs()).toEqual([]);
  });

  it('takes the time and an ID once per record, synchronously', () => {
    let clockCalls = 0;
    let idCalls = 0;
    const { sink, audit } = make({
      clock: {
        now: () => {
          clockCalls += 1;
          return now;
        },
      },
      newId: () => {
        idCalls += 1;
        return idCalls === 1 ? firstId : secondId;
      },
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- record is a closure and works detached
    const record: (draft: AuditDraft) => unknown = sink.record;
    expect(record(base)).toBe(true);
    expect(audit()).toHaveLength(1);
    sink.record(base);
    expect(clockCalls).toBe(2);
    expect(idCalls).toBe(2);
    expect(audit()[1]).toContain(secondId);
  });

  it('treats an optional field set to undefined as absent', () => {
    const { sink, lines } = make();
    sink.record({ ...base, runId: undefined, provider: undefined });
    expect(lines).toEqual([baseLine]);
  });

  it('accepts a draft without prototype and a class instance', () => {
    class Draft {
      readonly type = 'tool_call';
      readonly tenantId = 'demo-tenant';
      readonly actor = { kind: 'user', id: 'stdio:local-stdio' };
      readonly mode = 'interactive';
      readonly tool = 'ct_group_search';
      readonly outcome = 'ok';
      readonly objectRefs = ['group:12'];
      readonly durationMs = 12;
    }
    const bare = Object.assign(Object.create(null) as object, base);
    for (const draft of [bare, new Draft()]) {
      const { sink, lines } = make();
      sink.record(draft as AuditDraft);
      expect(lines).toEqual([baseLine]);
    }
  });
});

describe('fields the sink sets itself', () => {
  it('overwrites v, eventId and ts and drops seq and prevHash, each reported', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      v: 2,
      eventId: secondId,
      ts: '2000-01-01T00:00:00.000Z',
      seq: 7,
      prevHash: 'a'.repeat(64),
    } as AuditDraft);
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual([
      'audit_reserved_v',
      'audit_reserved_event_id',
      'audit_reserved_ts',
      'audit_reserved_seq',
      'audit_reserved_prev_hash',
    ]);
  });
});

describe('the ID of a tool call', () => {
  const callId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

  /** A sink that counts the calls of its ID source. */
  const counting = (): ReturnType<typeof make> & {
    readonly idCalls: () => number;
  } => {
    let calls = 0;
    return {
      ...make({
        newId: () => {
          calls += 1;
          return firstId;
        },
      }),
      idCalls: () => calls,
    };
  };

  it('writes the given ID and draws none of its own', () => {
    const { sink, audit, logs, idCalls } = counting();
    sink.record(base, callId);
    expect(audit()).toEqual([baseLine.replace(firstId, callId)]);
    expect(logs()).toEqual([]);
    expect(idCalls()).toBe(0);
  });

  it('names the given ID in its reports', () => {
    const { sink, logs } = make();
    sink.record({ ...base, mode: 'admin' } as unknown as AuditDraft, callId);
    expect(logs()).toEqual([
      {
        ts: '2026-10-13T08:00:00.000Z',
        level: 'error',
        event: 'audit_invalid_mode',
        tenantId: 'demo-tenant',
        eventId: callId,
        code: 'validation',
      },
    ]);
  });

  it('keeps a field eventId of the draft reserved, also next to a given ID', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, eventId: secondId } as AuditDraft, callId);
    expect(event(audit())['eventId']).toBe(callId);
    expect(logs()).toEqual([
      expect.objectContaining({
        event: 'audit_reserved_event_id',
        eventId: callId,
      }),
    ]);
  });

  it.each([
    ['in upper case', callId.toUpperCase()],
    ['no UUID', 'event-1'],
    ['empty', ''],
    ['the nil UUID', nilId],
    ['a number', 7],
    ['an object that reads as the ID', { toString: () => callId }],
  ])(
    'uses the nil UUID for a given ID that is %s, and draws none',
    (_what, given) => {
      const { sink, audit, logs, idCalls } = counting();
      sink.record(base, given as string);
      expect(event(audit())['eventId']).toBe(nilId);
      expect(logs()).toEqual([
        expect.objectContaining({
          event: 'audit_invalid_event_id',
          eventId: nilId,
          code: 'validation',
        }),
      ]);
      expect(idCalls()).toBe(0);
    },
  );

  it('draws its own ID when the given one is undefined', () => {
    const { sink, audit, logs, idCalls } = counting();
    sink.record(base, undefined);
    expect(audit()).toEqual([baseLine]);
    expect(logs()).toEqual([]);
    expect(idCalls()).toBe(1);
  });
});

describe('an invalid event', () => {
  it('is written with placeholders and one log line per field, in order', () => {
    const { sink, lines } = make();
    sink.record({
      type: 'other',
      tenantId: 'Demo',
      actor: { kind: 'person', id: 'max.mustermann@example.org' },
      mode: 'admin',
      tool: 'ct_max_mustermann',
      outcome: 'maybe',
      objectRefs: ['Max Mustermann'],
      durationMs: -1,
    } as unknown as AuditDraft);
    expect(lines[0]).toBe(
      '{"v":1,"eventId":"a1b2c3d4-0000-4000-8000-000000000001","ts":"2026-10-13T08:00:00.000Z","type":"tool_call","tenantId":"invalid","actor":{"kind":"service","id":"invalid"},"mode":"unattended","tool":"ct_unknown","outcome":"error","objectRefs":[],"errorCode":"internal","durationMs":0}',
    );
    const logs = lines.slice(1).map((line) => JSON.parse(line) as LogLine);
    expect(events(logs)).toEqual([
      'audit_invalid_type',
      'audit_invalid_tenant_id',
      'audit_invalid_actor_kind',
      'audit_invalid_actor_id',
      'audit_invalid_mode',
      'audit_invalid_tool',
      'audit_invalid_outcome',
      'audit_invalid_object_refs',
      'audit_missing_error_code',
      'audit_invalid_duration_ms',
    ]);
    for (const log of logs) {
      expect(log).toMatchObject({
        level: 'error',
        eventId: firstId,
        code: 'validation',
      });
      expect(log).not.toHaveProperty('tenantId');
      expect(log).not.toHaveProperty('dropped');
    }
    expect(lines.join('\n')).not.toMatch(/mustermann|Mustermann|admin|maybe/);
  });

  it('names the valid tenant in its log lines', () => {
    const { sink, logs } = make();
    sink.record({ ...base, mode: 'admin' } as unknown as AuditDraft);
    expect(logs()).toEqual([
      {
        ts: '2026-10-13T08:00:00.000Z',
        level: 'error',
        event: 'audit_invalid_mode',
        tenantId: 'demo-tenant',
        eventId: firstId,
        code: 'validation',
      },
    ]);
  });

  it.each([
    ['upper case', 'Demo-Tenant'],
    ['a trailing line break', 'demo-tenant\n'],
    ['an underscore', 'demo_tenant'],
    ['a dot', 'demo.tenant'],
    ['a number', 7],
    ['nothing', undefined],
  ])('replaces a tenant with %s', (_what, tenantId) => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, tenantId } as unknown as AuditDraft);
    expect(event(audit())['tenantId']).toBe('invalid');
    expect(events(logs())).toEqual(['audit_invalid_tenant_id']);
  });

  it('replaces a huge tenant at once', () => {
    const { sink, audit } = make();
    const huge = `a${'b'.repeat(10_000_000)}`;
    const started = performance.now();
    sink.record({ ...base, tenantId: huge });
    // Work that grows faster than the tenant would take minutes, one pass
    // over it a few milliseconds: the bound catches the first and leaves a
    // loaded runner room.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(event(audit())['tenantId']).toBe('invalid');
  });

  it.each([
    ['an e-mail address', { kind: 'user', id: 'max.mustermann@example.org' }],
    ['a name', { kind: 'user', id: 'Max Mustermann' }],
    ['a name after a source', { kind: 'user', id: 'stdio:max.mustermann' }],
  ])('replaces the whole actor for %s', (_what, actor) => {
    const { sink, lines } = make();
    sink.record({ ...base, actor } as AuditDraft);
    expect(event(lines.slice(0, 1))['actor']).toEqual({
      kind: 'service',
      id: 'invalid',
    });
    expect(lines.join('\n')).not.toMatch(/mustermann|Mustermann/);
  });

  it.each([
    ['null', null],
    ['a string', 'service'],
    ['an array', ['service', 'x']],
    ['a proxy', new Proxy({ kind: 'service', id: 'x' }, {})],
  ])('replaces an actor that is %s', (_what, actor) => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, actor } as unknown as AuditDraft);
    expect(event(audit())['actor']).toEqual({ kind: 'service', id: 'invalid' });
    expect(events(logs())[0]).toMatch(/^audit_invalid_actor/);
  });

  it('keeps an error code only where the outcome needs one', () => {
    const okWithCode = make();
    okWithCode.sink.record({ ...base, errorCode: 'internal' });
    expect(event(okWithCode.audit())).not.toHaveProperty('errorCode');
    expect(events(okWithCode.logs())).toEqual(['audit_invalid_error_code']);

    const errorWithout = make();
    errorWithout.sink.record({ ...base, outcome: 'error' });
    expect(event(errorWithout.audit())['errorCode']).toBe('internal');
    expect(events(errorWithout.logs())).toEqual(['audit_missing_error_code']);

    const deniedWithCode = make();
    deniedWithCode.sink.record({
      ...base,
      outcome: 'denied',
      errorCode: 'policy_denied',
    });
    expect(event(deniedWithCode.audit())['errorCode']).toBe('policy_denied');
    expect(deniedWithCode.logs()).toEqual([]);
  });

  it.each(['toString', 'constructor', '__proto__', 'INTERNAL', 'teapot', 7])(
    'replaces the error code %j',
    (errorCode) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...base,
        outcome: 'error',
        errorCode,
      } as unknown as AuditDraft);
      expect(event(audit())['errorCode']).toBe('internal');
      expect(events(logs())).toEqual(['audit_invalid_error_code']);
    },
  );

  it.each([-1, 86_400_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '12'])(
    'replaces the duration %j with 0, never with null',
    (durationMs) => {
      const { sink, audit, logs } = make();
      sink.record({ ...base, durationMs } as unknown as AuditDraft);
      expect(audit()[0]).toContain('"durationMs":0}');
      expect(events(logs())).toEqual(['audit_invalid_duration_ms']);
    },
  );

  it('writes -0 as 0', () => {
    const { sink, audit } = make();
    sink.record({ ...base, durationMs: -0 });
    expect(audit()[0]).toContain('"durationMs":0}');
  });
});

describe('tool names', () => {
  it('asks the registry only about names that fit the pattern', () => {
    const { sink, audit, logs, toolChecks } = make();
    for (const tool of [
      'ct_max_mustermann',
      'ct_getPerson',
      'max.mustermann@example.org',
      'ct_unknown',
    ]) {
      sink.record({ ...base, tool });
    }
    expect(toolChecks).toEqual(['ct_max_mustermann']);
    expect(
      audit().map((line) => (JSON.parse(line) as AuditEventV1).tool),
    ).toEqual(['ct_unknown', 'ct_unknown', 'ct_unknown', 'ct_unknown']);
    expect(events(logs())).toEqual([
      'audit_invalid_tool',
      'audit_invalid_tool',
      'audit_invalid_tool',
    ]);
    expect(audit().join('\n')).not.toMatch(/mustermann|getPerson/);
  });

  it('counts only a true answer of the registry, and survives its failure', () => {
    for (const isKnownTool of [
      () => 'yes' as unknown as boolean,
      () => 1 as unknown as boolean,
      () => {
        throw new Error('registry broken');
      },
    ]) {
      const { sink, audit } = make({ isKnownTool });
      sink.record(base);
      expect(event(audit())['tool']).toBe('ct_unknown');
    }
  });
});

describe('lists', () => {
  it.each([
    ['a name', ['Max Mustermann']],
    ['an e-mail address', ['max.mustermann@example.org']],
    ['a name as ID', ['person:max']],
    ['a name as kind', ['mustermann:1']],
    ['a number', [12]],
    ['a hole', Object.assign([], { 1: 'group:12' })],
    ['one entry too many', Array.from({ length: 101 }, () => 'group:12')],
    ['no array', { length: 1, 0: 'group:12' }],
    ['a string', 'group:12'],
  ])('drop the whole object references for %s', (_what, objectRefs) => {
    const { sink, audit, file, logs } = makeWithFile();
    sink.record({ ...base, objectRefs } as unknown as AuditDraft);
    expect(event(file())['objectRefs']).toEqual([]);
    expect(events(logs())).toEqual(['audit_invalid_object_refs']);
    expect(file()[0]).not.toMatch(/ustermann/);
    expect(audit()[0]).not.toMatch(/ustermann/);
  });

  it('report the length of a list that is too long, capped', () => {
    const sparse: string[] = [];
    sparse.length = 2 ** 32 - 1;
    const { sink, logs } = make();
    const started = performance.now();
    sink.record({ ...base, objectRefs: sparse });
    // Walking every index of the list would take minutes; the bound leaves
    // a loaded runner room.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(logs()).toMatchObject([
      { event: 'audit_invalid_object_refs', count: 1_000_000 },
    ]);
    expect(logs()[0]).not.toHaveProperty('dropped');
  });

  it('read a list by index only, with no iterator, getter or trap', () => {
    let calls = 0;
    const iterated = ['group:12'];
    Object.defineProperty(iterated, Symbol.iterator, {
      value: () => {
        calls += 1;
        return ['person:max'][Symbol.iterator]();
      },
    });
    const withGetter = ['group:12'];
    Object.defineProperty(withGetter, 0, {
      get: () => {
        calls += 1;
        return 'group:12';
      },
    });
    const proxy = new Proxy(['group:12'], {
      getOwnPropertyDescriptor: () => {
        calls += 1;
        return undefined;
      },
    });
    const { sink, file } = makeWithFile();
    sink.record({ ...base, objectRefs: iterated });
    sink.record({ ...base, objectRefs: withGetter });
    sink.record({ ...base, objectRefs: proxy });
    expect(calls).toBe(0);
    expect(
      file().map((line) => (JSON.parse(line) as AuditEventV1).objectRefs),
    ).toEqual([['group:12'], [], []]);
  });

  it('copy no other property of a list', () => {
    const canary = makeCanaries().token;
    const refs = Object.assign(['group:12'], { note: canary.value });
    const { sink, lines, file } = makeWithFile();
    sink.record({ ...base, objectRefs: refs });
    expect(file()).toEqual([fileLine]);
    expect(lines).toEqual([baseLine]);
  });

  it('drop the plugin hashes for a bad entry, as an optional field', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, pluginHashes: ['a'.repeat(64), 'not a hash'] });
    expect(event(audit())).not.toHaveProperty('pluginHashes');
    expect(events(logs())).toEqual(['audit_invalid_plugin_hashes']);
  });

  it('drop plugin hashes past their bound', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      pluginHashes: Array.from({ length: auditLimits.pluginHashes + 1 }, () =>
        'a'.repeat(64),
      ),
    });
    expect(event(audit())).not.toHaveProperty('pluginHashes');
    expect(logs()).toMatchObject([
      { event: 'audit_invalid_plugin_hashes', count: 65 },
    ]);
  });
});

describe('the provider', () => {
  const provider = {
    vendor: 'example-ai',
    model: 'example-model-1',
    hostingCountry: 'CH',
    endpointHost: 'api.example.org',
  };

  it.each([
    ['endpointHost', 'https://api.example.org/v1?key=x', 'endpoint_host'],
    ['model', 'sk-ant-api-key with spaces', 'model'],
    ['hostingCountry', 'Switzerland', 'hosting_country'],
    ['vendor', 'Example Inc.', 'vendor'],
    ['transferBasis', 'Art. 46 DSGVO', 'transfer_basis'],
  ])('is left out when %s is %j', (key, value, name) => {
    const { sink, audit, logs, lines } = make();
    sink.record({ ...base, provider: { ...provider, [key]: value } });
    expect(event(audit())).not.toHaveProperty('provider');
    expect(events(logs())).toEqual([`audit_invalid_provider_${name}`]);
    expect(lines.join('\n')).not.toContain(value);
  });

  it.each([
    ['a string', 'example-ai'],
    ['null', null],
    ['a proxy', new Proxy({ ...provider }, {})],
  ])('is left out and reported when it is %s', (_name, value) => {
    const { sink, audit, logs } = make();
    expect(
      sink.record({ ...base, provider: value } as unknown as AuditDraft),
    ).toBe(false);
    expect(event(audit())).not.toHaveProperty('provider');
    expect(events(logs())).toEqual(['audit_invalid_provider']);
  });

  it('is written with its known keys only', () => {
    const canary = makeCanaries().token;
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      provider: { ...provider, apiKey: canary.value },
    } as AuditDraft);
    expect(event(audit())['provider']).toEqual(provider);
    expect(logs()).toMatchObject([{ event: 'audit_unknown_fields', count: 1 }]);
    assertNoCanary([audit(), logs()], [canary], 'lines');
  });
});

describe('the anchor after a write', () => {
  it('asks the audit file for its anchor, and does nothing without one', () => {
    let asked = 0;
    const file = {
      write: () => true,
      ready: () => true,
      sync: () => true,
      anchor: () => {
        asked += 1;
      },
    };
    make({ file }).sink.anchor?.();
    expect(asked).toBe(1);
    expect(() => make().sink.anchor?.()).not.toThrow();
    expect(() =>
      make({
        file: { write: () => true, ready: () => true, sync: () => true },
      }).sink.anchor?.(),
    ).not.toThrow();
  });

  it('never throws when the file does', () => {
    const file = {
      write: () => true,
      ready: () => true,
      sync: () => true,
      anchor: () => {
        throw new Error('EIO');
      },
    };
    expect(() => make({ file }).sink.anchor?.()).not.toThrow();
  });
});

describe('a line that must be on the disk', () => {
  const started: AuditDraft = { ...base, writeState: 'started' };
  const withSync = (write: boolean, sync: () => boolean) => {
    let synced = 0;
    const made = make({
      file: {
        write: () => write,
        ready: () => true,
        sync: () => {
          synced += 1;
          return sync();
        },
      },
    });
    return { ...made, synced: () => synced };
  };

  it('counts only once the file is flushed', () => {
    const flushed = withSync(true, () => true);
    expect(flushed.sink.record(started, firstId, { durable: true })).toBe(true);
    expect(flushed.synced()).toBe(1);
    expect(
      withSync(true, () => false).sink.record(started, firstId, {
        durable: true,
      }),
    ).toBe(false);
    const throwing = withSync(true, () => {
      throw new Error('EIO');
    });
    expect(throwing.sink.record(started, firstId, { durable: true })).toBe(
      false,
    );
    expect(throwing.sink.failures()).toBe(0);
  });

  it('flushes nothing for a line that did not reach the file, or one not durable', () => {
    const lost = withSync(false, () => true);
    expect(lost.sink.record(started, firstId, { durable: true })).toBe(false);
    expect(lost.synced()).toBe(0);
    const plain = withSync(true, () => true);
    expect(plain.sink.record(started, firstId)).toBe(true);
    expect(plain.synced()).toBe(0);
  });

  it('never counts without an audit file', () => {
    expect(make().sink.record(started, firstId, { durable: true })).toBe(false);
  });
});

describe('the state of a write', () => {
  it.each([
    ['started', 'ok', undefined],
    ['planned', 'ok', undefined],
    ['queued', 'ok', undefined],
    ['verified', 'ok', undefined],
    ['skipped', 'ok', undefined],
    ['denied', 'denied', 'confirmation_required'],
    ['conflict', 'error', 'conflict'],
    ['failed', 'error', 'network'],
    ['rolledBack', 'error', 'upstream'],
  ] as const)(
    'keeps %s with the outcome %s',
    (writeState, outcome, errorCode) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...base,
        outcome,
        writeState,
        ...(errorCode === undefined ? {} : { errorCode }),
      });
      expect(event(audit())).toMatchObject({ outcome, writeState });
      expect(logs()).toEqual([]);
    },
  );

  it.each([
    ['verified', 'error', 'conflict'],
    ['conflict', 'ok', undefined],
    ['denied', 'error', 'internal'],
  ] as const)(
    'leaves out %s with the outcome %s and reports it',
    (writeState, outcome, errorCode) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...base,
        outcome,
        writeState,
        ...(errorCode === undefined ? {} : { errorCode }),
      });
      expect(event(audit())).not.toHaveProperty('writeState');
      expect(logs().map((line) => line.event)).toEqual([
        'audit_invalid_write_state',
      ]);
    },
  );

  it('keeps sent beside a failed write, after its state', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      outcome: 'error',
      errorCode: 'network',
      writeState: 'failed',
      sent: true,
    });
    expect(audit()[0]).toContain('"writeState":"failed","sent":true');
    expect(logs()).toEqual([]);
  });

  it.each([
    ['conflict', 'error', 'conflict', true],
    ['failed', 'error', 'network', 'yes'],
  ] as const)(
    'leaves sent out beside %s and reports it',
    (writeState, outcome, errorCode, sent) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...base,
        outcome,
        writeState,
        errorCode,
        sent: sent as boolean,
      });
      expect(event(audit())).not.toHaveProperty('sent');
      expect(logs().map((line) => line.event)).toEqual(['audit_invalid_sent']);
    },
  );

  it('says denied for a write whose required line was held back', () => {
    const { sink, audit } = make();
    sink.record(
      { ...base, writeState: 'verified', confirmation: 'shout' as 'echo' },
      undefined,
      { required: true },
    );
    expect(event(audit())).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      writeState: 'denied',
    });
  });
});

describe('the reasons of a refused text', () => {
  it('keeps the reasons on a refusal', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      outcome: 'denied',
      errorCode: 'validation',
      writeState: 'denied',
      contentViolations: ['webAddress', 'contact'],
    });
    expect(event(audit())).toMatchObject({
      contentViolations: ['webAddress', 'contact'],
    });
    expect(logs()).toEqual([]);
  });

  it.each([
    ['on an outcome other than denied', 'ok', ['link']],
    ['as an empty list', 'denied', []],
    ['as no list', 'denied', 'link'],
    ['with an unknown reason', 'denied', ['shout']],
  ] as const)('leaves them out %s and reports it', (_, outcome, reasons) => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      outcome,
      ...(outcome === 'ok' ? {} : { errorCode: 'validation' as const }),
      contentViolations: reasons as unknown as readonly ['link'],
    });
    expect(event(audit())).not.toHaveProperty('contentViolations');
    expect(logs().map((line) => line.event)).toEqual([
      'audit_invalid_content_violations',
    ]);
  });
});

describe('an undo (ADR 0031)', () => {
  const undoneId = 'a1b2c3d4-0000-4000-8000-0000000000aa';
  // The draft before it names the write it takes back.
  const unnamed: AuditDraft = {
    type: 'undo',
    tenantId: 'demo-tenant',
    actor: { kind: 'operator', id: 'stdio:local-stdio' },
    mode: 'operator',
    outcome: 'ok',
    confirmation: 'operator',
    writeState: 'verified',
    objectRefs: ['wiki_category:12', 'wiki_page:34'],
    durationMs: 40,
  };
  const undo: AuditDraft = { ...unnamed, undoes: undoneId };
  const undoLine = `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"undo","undoes":"${undoneId}","tenantId":"demo-tenant","actor":{"kind":"operator","id":"stdio:local-stdio"},"mode":"operator","outcome":"ok","confirmation":"operator","writeState":"verified","objectRefs":["wiki_category:12","wiki_page:34"],"durationMs":40}`;

  it('is written without a tool, with the write it takes back after its type', () => {
    const { sink, file, lines, logs, toolChecks } = makeWithFile();
    expect(sink.record(undo)).toBe(true);
    expect(file()).toEqual([undoLine]);
    expect(lines[0]).toBe(
      undoLine.replace(
        '"objectRefs":["wiki_category:12","wiki_page:34"]',
        '"objectRefs":[]',
      ),
    );
    expect(auditEventV1Schema.safeParse(JSON.parse(undoLine)).success).toBe(
      true,
    );
    expect(logs()).toEqual([]);
    expect(toolChecks).toEqual([]);
  });

  it('keeps an undo that failed, with its error code', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...undo,
      outcome: 'error',
      writeState: 'conflict',
      errorCode: 'conflict',
    });
    expect(event(audit())).toMatchObject({
      type: 'undo',
      undoes: undoneId,
      outcome: 'error',
      writeState: 'conflict',
      errorCode: 'conflict',
    });
    expect(logs()).toEqual([]);
  });

  it('gives an undo without the write it takes back the zero UUID', () => {
    const { sink, audit, logs } = make();
    expect(sink.record(unnamed)).toBe(false);
    expect(event(audit())).toMatchObject({ type: 'undo', undoes: nilId });
    expect(events(logs())).toEqual(['audit_missing_undoes']);
    expect(logs()[0]).toMatchObject({
      level: 'error',
      code: 'validation',
      eventId: firstId,
      tenantId: 'demo-tenant',
    });
  });

  it.each([
    ['of another form', 'undo-of-yesterday'],
    ['in capitals', undoneId.toUpperCase()],
    ['as a number', 42],
    ['as an object', { id: undoneId }],
  ])('replaces the write it takes back %s by the zero UUID', (_, undoes) => {
    const { sink, audit, logs } = make();
    sink.record({ ...undo, undoes } as unknown as AuditDraft);
    const line = event(audit());
    expect(line).toMatchObject({ type: 'undo', undoes: nilId });
    expect(auditEventV1Schema.safeParse(line).success).toBe(true);
    expect(events(logs())).toEqual(['audit_invalid_undoes']);
    expect(audit()[0]).not.toContain('yesterday');
  });

  it('takes the zero UUID the pipeline writes for an ID that was none', () => {
    const { sink, audit, logs } = make();
    expect(
      sink.record({
        ...undo,
        undoes: nilId,
        outcome: 'error',
        writeState: 'failed',
        errorCode: 'validation',
      }),
    ).toBe(true);
    expect(event(audit())).toMatchObject({ type: 'undo', undoes: nilId });
    expect(logs()).toEqual([]);
  });

  it('runs no getter on undoes and counts it as invalid', () => {
    const { sink, audit, logs } = make();
    const draft = { ...undo };
    let reads = 0;
    Object.defineProperty(draft, 'undoes', {
      enumerable: true,
      get: () => {
        reads += 1;
        return undoneId;
      },
    });
    sink.record(draft);
    expect(reads).toBe(0);
    expect(event(audit())['undoes']).toBe(nilId);
    expect(events(logs())).toEqual(['audit_invalid_undoes']);
  });

  it('leaves undoes out of a tool call and reports it', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, undoes: undoneId });
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual(['audit_invalid_undoes']);
  });

  it('leaves undoes out of a line whose type is invalid', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      type: 'Undo',
      undoes: undoneId,
    } as unknown as AuditDraft);
    expect(event(audit())).toMatchObject({ type: 'tool_call' });
    expect(event(audit())).not.toHaveProperty('undoes');
    expect(events(logs())).toEqual([
      'audit_invalid_type',
      'audit_invalid_undoes',
    ]);
  });

  it.each([
    ['a registered tool', 'ct_group_search'],
    ['the placeholder of a tool', 'ct_unknown'],
    ['a tool of another form', 'Wiki Page Update'],
  ])('leaves out %s, without asking the registry', (_, tool) => {
    const { sink, file, logs, toolChecks } = makeWithFile();
    sink.record({ ...undo, tool });
    expect(file()).toEqual([undoLine]);
    expect(events(logs())).toEqual(['audit_invalid_tool']);
    expect(toolChecks).toEqual([]);
  });

  it('says denied when its required line had to be changed', () => {
    const { sink, file } = makeWithFile();
    sink.record(unnamed, undefined, { required: true });
    expect(JSON.parse(file()[0] ?? '')).toMatchObject({
      type: 'undo',
      undoes: nilId,
      outcome: 'denied',
      errorCode: 'policy_denied',
      writeState: 'denied',
      withheldAfterRead: true,
    });
  });
});

describe('a decision about an entry of the queue (ADR 0031)', () => {
  const queueId = 'a1b2c3d4-0000-4000-8000-0000000000bb';
  // The draft before it names the entry and what was decided.
  const unnamed: AuditDraft = {
    type: 'approval',
    tenantId: 'demo-tenant',
    actor: { kind: 'operator', id: 'stdio:local-stdio' },
    mode: 'operator',
    outcome: 'ok',
    objectRefs: ['wiki_category:12'],
    durationMs: 9,
  };
  const rejection: AuditDraft = {
    ...unnamed,
    queueId,
    decision: 'rejected',
  };
  const rejectionLine = `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"approval","queueId":"${queueId}","decision":"rejected","tenantId":"demo-tenant","actor":{"kind":"operator","id":"stdio:local-stdio"},"mode":"operator","outcome":"ok","objectRefs":["wiki_category:12"],"durationMs":9}`;

  it('is written without a tool, with the entry and the decision after its type', () => {
    const { sink, file, lines, logs, toolChecks } = makeWithFile();
    expect(sink.record(rejection)).toBe(true);
    expect(file()).toEqual([rejectionLine]);
    expect(lines[0]).toBe(
      rejectionLine.replace(
        '"objectRefs":["wiki_category:12"]',
        '"objectRefs":[]',
      ),
    );
    expect(
      auditEventV1Schema.safeParse(JSON.parse(rejectionLine)).success,
    ).toBe(true);
    expect(logs()).toEqual([]);
    expect(toolChecks).toEqual([]);
  });

  it('keeps an approval with the state and the way of its write', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...rejection,
      decision: 'approved',
      confirmation: 'operator',
      writeState: 'verified',
    });
    expect(event(audit())).toMatchObject({
      type: 'approval',
      decision: 'approved',
      confirmation: 'operator',
      writeState: 'verified',
    });
    expect(logs()).toEqual([]);
  });

  it('gives a decision without its entry the zero UUID and without its decision a rejection', () => {
    const { sink, audit, logs } = make();
    expect(sink.record(unnamed)).toBe(false);
    expect(event(audit())).toMatchObject({
      type: 'approval',
      queueId: nilId,
      decision: 'rejected',
    });
    expect(events(logs())).toEqual([
      'audit_missing_queue_id',
      'audit_missing_decision',
    ]);
  });

  it.each([
    ['of another form', 'entry-of-yesterday', 'approved-later'],
    ['in capitals', queueId.toUpperCase(), 'Rejected'],
    ['as a number', 42, 1],
  ])(
    'replaces an entry and a decision %s by the zero UUID and a rejection',
    (_, badId, badDecision) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...rejection,
        queueId: badId,
        decision: badDecision,
      } as unknown as AuditDraft);
      const line = event(audit());
      expect(line).toMatchObject({
        type: 'approval',
        queueId: nilId,
        decision: 'rejected',
      });
      expect(auditEventV1Schema.safeParse(line).success).toBe(true);
      expect(events(logs())).toEqual([
        'audit_invalid_queue_id',
        'audit_invalid_decision',
      ]);
      expect(audit()[0]).not.toContain('yesterday');
    },
  );

  it('leaves the state and the way of a write out of a rejection and reports them', () => {
    const { sink, file, logs } = makeWithFile();
    sink.record({
      ...rejection,
      confirmation: 'operator',
      writeState: 'verified',
    });
    expect(file()).toEqual([rejectionLine]);
    expect(events(logs())).toEqual([
      'audit_invalid_confirmation',
      'audit_invalid_write_state',
    ]);
  });

  it('leaves queueId and decision out of a tool call and reports them', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, queueId, decision: 'approved' });
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual([
      'audit_invalid_queue_id',
      'audit_invalid_decision',
    ]);
  });

  it('runs no getter on queueId or decision and counts them as invalid', () => {
    const { sink, audit, logs } = make();
    const draft = { ...rejection };
    let reads = 0;
    for (const key of ['queueId', 'decision']) {
      Object.defineProperty(draft, key, {
        enumerable: true,
        get: () => {
          reads += 1;
          return key === 'queueId' ? queueId : 'rejected';
        },
      });
    }
    sink.record(draft);
    expect(reads).toBe(0);
    expect(event(audit())).toMatchObject({
      queueId: nilId,
      decision: 'rejected',
    });
    expect(events(logs())).toEqual([
      'audit_invalid_queue_id',
      'audit_invalid_decision',
    ]);
  });

  it('leaves out a tool, without asking the registry', () => {
    const { sink, file, logs, toolChecks } = makeWithFile();
    sink.record({ ...rejection, tool: 'ct_group_search' });
    expect(file()).toEqual([rejectionLine]);
    expect(events(logs())).toEqual(['audit_invalid_tool']);
    expect(toolChecks).toEqual([]);
  });
});

describe('the end of a run (ADR 0033)', () => {
  const runId = '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11';
  const runEnd: AuditDraft = {
    type: 'run',
    tenantId: 'default',
    actor: { kind: 'runner', id: 'runner:weekly-report' },
    mode: 'unattended',
    runId,
    routineId: 'weekly-report',
    outcome: 'ok',
    objectRefs: [],
    runResult: 'written',
    durationMs: 30,
  };
  const runLine = `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"run","tenantId":"default","actor":{"kind":"runner","id":"runner:weekly-report"},"mode":"unattended","runId":"${runId}","routineId":"weekly-report","outcome":"ok","objectRefs":[],"runResult":"written","durationMs":30}`;
  // A run that failed while it asked the model.
  const failed: AuditDraft = {
    ...runEnd,
    outcome: 'error',
    errorCode: 'upstream',
    runResult: 'failed',
    runStep: 'model',
  };

  // The sink checks the whole line against the schema at the end and
  // writes placeholders with audit_schema_mismatch when it does not pass,
  // so every line it builds for a run has to pass on its own.
  const passesSchema = (line: Record<string, unknown>): boolean =>
    auditEventV1Schema.safeParse(line).success;

  // The end of a run holds back no result, and a line that said denied
  // with written would fail the schema, so required counts for nothing.
  it('is never held back, also when required and changed', () => {
    const { sink, file } = makeWithFile();
    sink.record({ ...runEnd, attempt: 9 }, undefined, {
      required: true,
    });
    const line = JSON.parse(file()[0] ?? '') as Record<string, unknown>;
    expect(line).toMatchObject({ outcome: 'ok', runResult: 'written' });
    expect(line).not.toHaveProperty('withheldAfterRead');
    expect(passesSchema(line)).toBe(true);
  });

  it('is written without a tool, with its result before the duration', () => {
    const { sink, file, lines, logs, toolChecks } = makeWithFile();
    expect(sink.record(runEnd)).toBe(true);
    expect(file()).toEqual([runLine]);
    // The end of a run names no object, so file and copy are the same.
    expect(lines).toEqual([runLine]);
    expect(passesSchema(JSON.parse(runLine) as Record<string, unknown>)).toBe(
      true,
    );
    expect(logs()).toEqual([]);
    expect(toolChecks).toEqual([]);
  });

  it.each(['written', 'unchanged', 'queued', 'drafted', 'preview'] as const)(
    'keeps the result %s with the outcome ok',
    (runResult) => {
      const { sink, audit, logs } = make();
      expect(sink.record({ ...runEnd, runResult })).toBe(true);
      const line = event(audit());
      expect(line).toMatchObject({ type: 'run', outcome: 'ok', runResult });
      expect(passesSchema(line)).toBe(true);
      expect(logs()).toEqual([]);
    },
  );

  it('keeps a failed run with its step, error code, try and period, in the order of the schema', () => {
    const { sink, file, logs } = makeWithFile();
    expect(
      sink.record({
        ...failed,
        outcome: 'denied',
        errorCode: 'validation',
        runStep: 'content',
        contentViolations: ['link', 'contact'],
        policyHash: 'a'.repeat(64),
        provider: {
          vendor: 'example-ai',
          model: 'example-model-1',
          hostingCountry: 'CH',
          endpointHost: 'api.example.org',
        },
        attempt: 2,
        period: '2026-W46',
      }),
    ).toBe(true);
    const line = event(file());
    expect(Object.keys(line)).toEqual([
      'v',
      'eventId',
      'ts',
      'type',
      'tenantId',
      'actor',
      'mode',
      'runId',
      'routineId',
      'outcome',
      'policyHash',
      'provider',
      'objectRefs',
      'errorCode',
      'contentViolations',
      'runResult',
      'runStep',
      'attempt',
      'period',
      'durationMs',
    ]);
    expect(line).toMatchObject({
      outcome: 'denied',
      errorCode: 'validation',
      contentViolations: ['link', 'contact'],
      runResult: 'failed',
      runStep: 'content',
      attempt: 2,
      period: '2026-W46',
    });
    expect(passesSchema(line)).toBe(true);
    expect(logs()).toEqual([]);
  });

  it('keeps a run without a routine, as the pipeline writes it for an ID that was none', () => {
    const { sink, audit, logs } = make();
    expect(sink.record({ ...runEnd, routineId: undefined })).toBe(true);
    expect(event(audit())).not.toHaveProperty('routineId');
    expect(passesSchema(event(audit()))).toBe(true);
    expect(logs()).toEqual([]);
  });

  it('gives an end of a run without its run the zero UUID', () => {
    const { sink, audit, logs } = make();
    // Set to undefined, a field counts as absent.
    expect(sink.record({ ...runEnd, runId: undefined })).toBe(false);
    const line = event(audit());
    expect(line).toMatchObject({ type: 'run', runId: nilId });
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual(['audit_missing_run_id']);
    expect(logs()[0]).toMatchObject({
      level: 'error',
      code: 'validation',
      eventId: firstId,
      tenantId: 'default',
    });
  });

  it.each([
    ['of another form', 'run-of-yesterday'],
    ['in capitals', runId.toUpperCase()],
    ['as a number', 42],
    ['as an object', { id: runId }],
  ])('replaces a run %s by the zero UUID', (_, value) => {
    const { sink, audit, logs } = make();
    sink.record({ ...runEnd, runId: value } as unknown as AuditDraft);
    const line = event(audit());
    expect(line).toMatchObject({ type: 'run', runId: nilId });
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual(['audit_invalid_run_id']);
    expect(audit()[0]).not.toContain('yesterday');
  });

  it('runs no getter on runId and counts it as invalid, not as missing', () => {
    const { sink, audit, logs } = make();
    const draft = { ...runEnd };
    let reads = 0;
    Object.defineProperty(draft, 'runId', {
      enumerable: true,
      get: () => {
        reads += 1;
        return runId;
      },
    });
    sink.record(draft);
    expect(reads).toBe(0);
    expect(event(audit())['runId']).toBe(nilId);
    expect(events(logs())).toEqual(['audit_invalid_run_id']);
  });

  it('says failed and error for a run without its result, so that no line claims a write', () => {
    const { sink, audit, logs } = make();
    expect(sink.record({ ...runEnd, runResult: undefined })).toBe(false);
    const line = event(audit());
    expect(line).toMatchObject({
      type: 'run',
      outcome: 'error',
      errorCode: 'internal',
      runResult: 'failed',
    });
    expect(passesSchema(line)).toBe(true);
    // An ok that became error needs an error code, which the sink then
    // reports as missing.
    expect(events(logs())).toEqual([
      'audit_missing_run_result',
      'audit_missing_error_code',
    ]);
  });

  it('keeps the outcome and error code of a failed run without its result', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...failed, runResult: undefined });
    const line = event(audit());
    expect(line).toMatchObject({
      outcome: 'error',
      errorCode: 'upstream',
      runResult: 'failed',
      // The line says failed, so the step it names stays.
      runStep: 'model',
    });
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual(['audit_missing_run_result']);
  });

  it.each([
    ['of another form', 'done'],
    ['in capitals', 'Written'],
    ['inherited', 'toString'],
    ['as a number', 1],
    ['as null', null],
  ])('says failed and error for a result %s', (_, runResult) => {
    const { sink, audit, logs } = make();
    sink.record({ ...runEnd, runResult } as unknown as AuditDraft);
    const line = event(audit());
    expect(line).toMatchObject({
      outcome: 'error',
      errorCode: 'internal',
      runResult: 'failed',
    });
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual([
      'audit_invalid_run_result',
      'audit_missing_error_code',
    ]);
  });

  it('says failed for a result that does not go with the outcome', () => {
    // A written run whose line says error: the write may not have
    // happened, so the line says failed and keeps its error code.
    const written = make();
    written.sink.record({
      ...runEnd,
      outcome: 'error',
      errorCode: 'upstream',
    });
    expect(event(written.audit())).toMatchObject({
      outcome: 'error',
      errorCode: 'upstream',
      runResult: 'failed',
    });
    expect(passesSchema(event(written.audit()))).toBe(true);
    expect(events(written.logs())).toEqual(['audit_invalid_run_result']);

    // A queued run whose line says denied keeps denied.
    const queued = make();
    queued.sink.record({
      ...runEnd,
      runResult: 'queued',
      outcome: 'denied',
      errorCode: 'policy_denied',
    });
    expect(event(queued.audit())).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      runResult: 'failed',
    });
    expect(events(queued.logs())).toEqual(['audit_invalid_run_result']);

    // A failed run whose line says ok: ok becomes error with the
    // placeholder of an error code.
    const ok = make();
    ok.sink.record({ ...runEnd, runResult: 'failed' });
    expect(event(ok.audit())).toMatchObject({
      outcome: 'error',
      errorCode: 'internal',
      runResult: 'failed',
    });
    expect(passesSchema(event(ok.audit()))).toBe(true);
    expect(events(ok.logs())).toEqual([
      'audit_invalid_run_result',
      'audit_missing_error_code',
    ]);

    // The same with an error code: ok becomes error and keeps the code.
    const coded = make();
    coded.sink.record({
      ...runEnd,
      runResult: 'failed',
      errorCode: 'upstream',
    });
    expect(event(coded.audit())).toMatchObject({
      outcome: 'error',
      errorCode: 'upstream',
      runResult: 'failed',
    });
    expect(passesSchema(event(coded.audit()))).toBe(true);
    expect(events(coded.logs())).toEqual(['audit_invalid_run_result']);
  });

  it('says failed when the outcome itself is invalid', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...runEnd, outcome: 'maybe' } as unknown as AuditDraft);
    const line = event(audit());
    expect(line).toMatchObject({
      outcome: 'error',
      errorCode: 'internal',
      runResult: 'failed',
    });
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual([
      'audit_invalid_outcome',
      'audit_invalid_run_result',
      'audit_missing_error_code',
    ]);
  });

  it.each([
    ['a registered tool', 'ct_group_search'],
    ['the placeholder of a tool', 'ct_unknown'],
  ])('leaves out %s, without asking the registry', (_, tool) => {
    const { sink, file, logs, toolChecks } = makeWithFile();
    sink.record({ ...runEnd, tool });
    expect(file()).toEqual([runLine]);
    expect(events(logs())).toEqual(['audit_invalid_tool']);
    expect(toolChecks).toEqual([]);
  });

  it('leaves the state and the way of a write out and reports them, which stand on the line of the write', () => {
    const { sink, file, logs } = makeWithFile();
    // The state fits the outcome, so only the rule of the run drops it.
    sink.record({ ...runEnd, confirmation: 'policy', writeState: 'verified' });
    expect(file()).toEqual([runLine]);
    expect(events(logs())).toEqual([
      'audit_invalid_confirmation',
      'audit_invalid_write_state',
    ]);
  });

  it('keeps a step only on a failed run', () => {
    const notFailed = make();
    notFailed.sink.record({ ...runEnd, runStep: 'write' });
    expect(notFailed.audit()).toEqual([runLine]);
    expect(events(notFailed.logs())).toEqual(['audit_invalid_run_step']);

    for (const runStep of ['output', 'Write', 'toString', 1]) {
      const { sink, audit, logs } = make();
      sink.record({ ...failed, runStep } as unknown as AuditDraft);
      const line = event(audit());
      expect(line, String(runStep)).not.toHaveProperty('runStep');
      expect(line).toMatchObject({ runResult: 'failed', outcome: 'error' });
      expect(passesSchema(line)).toBe(true);
      expect(events(logs())).toEqual(['audit_invalid_run_step']);
    }
  });

  it.each([
    ['attempt', 0, 'audit_invalid_attempt'],
    ['attempt', 4, 'audit_invalid_attempt'],
    ['attempt', 1.5, 'audit_invalid_attempt'],
    ['attempt', '2', 'audit_invalid_attempt'],
    ['period', '2026-W5', 'audit_invalid_period'],
    ['period', '2026-11-10T08:00', 'audit_invalid_period'],
    ['period', 'weekly', 'audit_invalid_period'],
    ['period', 202_611, 'audit_invalid_period'],
    ['egressOff', false, 'audit_invalid_egress_off'],
    ['egressOff', 'true', 'audit_invalid_egress_off'],
  ])('leaves out %s %j when it is invalid', (key, value, name) => {
    const { sink, audit, logs } = make();
    expect(sink.record({ ...runEnd, [key]: value })).toBe(false);
    expect(audit()).toEqual([runLine]);
    expect(events(logs())).toEqual([name]);
  });

  it.each([
    ['a try', { attempt: 3 }],
    ['a week', { period: '2026-W46' }],
    ['a day', { period: '2026-11-10' }],
    ['a month', { period: '2026-11' }],
    ['the note of a runner without its proxy', { egressOff: true as const }],
  ])('keeps %s right before the duration', (_, field) => {
    const { sink, audit, logs } = make();
    expect(sink.record({ ...runEnd, ...field })).toBe(true);
    const line = event(audit());
    expect(Object.keys(line).slice(-3)).toEqual([
      'runResult',
      ...Object.keys(field),
      'durationMs',
    ]);
    expect(line).toMatchObject(field);
    expect(passesSchema(line)).toBe(true);
    expect(logs()).toEqual([]);
  });

  const undoDraft: AuditDraft = {
    type: 'undo',
    undoes: secondId,
    tenantId: 'demo-tenant',
    actor: { kind: 'operator', id: 'stdio:local-stdio' },
    mode: 'operator',
    outcome: 'ok',
    objectRefs: [],
    durationMs: 5,
  };

  it.each([
    ['a call of a tool', base, baseLine],
    [
      'an undo',
      undoDraft,
      `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"undo","undoes":"${secondId}","tenantId":"demo-tenant","actor":{"kind":"operator","id":"stdio:local-stdio"},"mode":"operator","outcome":"ok","objectRefs":[],"durationMs":5}`,
    ],
  ])(
    'leaves the result, the step, the try and the period out of %s and reports them',
    (_, draft, expected) => {
      const { sink, audit, logs } = make();
      sink.record({
        ...draft,
        runResult: 'written',
        runStep: 'model',
        attempt: 1,
        period: '2026-W46',
      });
      expect(audit()).toEqual([expected]);
      expect(events(logs())).toEqual([
        'audit_invalid_run_result',
        'audit_invalid_run_step',
        'audit_invalid_attempt',
        'audit_invalid_period',
      ]);
    },
  );

  it('treats a line whose type is invalid as a call of a tool, without the fields of a run', () => {
    const { sink, audit, logs } = make();
    sink.record({
      ...failed,
      type: 'Run',
      attempt: 1,
      period: '2026-W46',
    } as unknown as AuditDraft);
    const line = event(audit());
    expect(line).toMatchObject({ type: 'tool_call', outcome: 'error' });
    for (const key of ['runResult', 'runStep', 'attempt', 'period']) {
      expect(line).not.toHaveProperty(key);
    }
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual([
      'audit_invalid_type',
      'audit_invalid_run_result',
      'audit_invalid_run_step',
      'audit_invalid_attempt',
      'audit_invalid_period',
    ]);
  });

  it('runs no getter on the result, the step, the try or the period and counts them as invalid', () => {
    const { sink, audit, logs } = make();
    const draft = { ...failed };
    let reads = 0;
    const values: Record<string, unknown> = {
      runResult: 'failed',
      runStep: 'model',
      attempt: 1,
      period: '2026-W46',
    };
    for (const [key, value] of Object.entries(values)) {
      Object.defineProperty(draft, key, {
        enumerable: true,
        get: () => {
          reads += 1;
          return value;
        },
      });
    }
    sink.record(draft);
    expect(reads).toBe(0);
    const line = event(audit());
    // The result behind a getter is invalid, so the line says failed; the
    // outcome was error already and keeps its code.
    expect(line).toMatchObject({
      outcome: 'error',
      errorCode: 'upstream',
      runResult: 'failed',
    });
    for (const key of ['runStep', 'attempt', 'period']) {
      expect(line).not.toHaveProperty(key);
    }
    expect(passesSchema(line)).toBe(true);
    expect(events(logs())).toEqual([
      'audit_invalid_run_result',
      'audit_invalid_run_step',
      'audit_invalid_attempt',
      'audit_invalid_period',
    ]);
  });

  it('leaks no canary from a field of a run into any line', () => {
    const canaries = makeCanaries();
    const { sink, lines } = make();
    for (const canary of canaries.all) {
      sink.record({
        ...runEnd,
        runId: canary.value,
        routineId: canary.value,
        runResult: canary.value,
        runStep: canary.value,
        attempt: canary.value,
        period: canary.value,
      } as unknown as AuditDraft);
    }
    const written = lines.filter((line) => line.startsWith('{"v":1,'));
    expect(written).toHaveLength(canaries.all.length);
    for (const line of written) {
      expect(passesSchema(JSON.parse(line) as Record<string, unknown>)).toBe(
        true,
      );
    }
    expect(lines.join('\n')).not.toContain('audit_schema_mismatch');
    assertNoCanary(lines, canaries.all, 'lines');
  });
});

describe('an adoption (ADR 0032)', () => {
  const runId = '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11';
  const adoption: AuditDraft = {
    type: 'adoption',
    tenantId: 'default',
    actor: { kind: 'operator', id: 'stdio:local-stdio' },
    mode: 'operator',
    runId,
    routineId: 'weekly-report',
    outcome: 'ok',
    confirmation: 'operator',
    writeState: 'verified',
    objectRefs: [],
    durationMs: 30,
  };
  const adoptionLine = `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"adoption","tenantId":"default","actor":{"kind":"operator","id":"stdio:local-stdio"},"mode":"operator","runId":"${runId}","routineId":"weekly-report","outcome":"ok","confirmation":"operator","writeState":"verified","objectRefs":[],"durationMs":30}`;

  it('writes an adoption as it is', () => {
    const { sink, file, logs } = makeWithFile();
    expect(sink.record(adoption)).toBe(true);
    expect(file()).toEqual([adoptionLine]);
    expect(logs()).toEqual([]);
  });

  it('gives an adoption without its run the zero UUID, and one of another form as well', () => {
    for (const runIdOf of [
      undefined,
      'run-of-yesterday',
      runId.toUpperCase(),
    ]) {
      const { sink, audit, logs } = make();
      sink.record({ ...adoption, runId: runIdOf });
      const line = event(audit());
      expect(line, String(runIdOf)).toMatchObject({
        type: 'adoption',
        runId: nilId,
      });
      expect(auditEventV1Schema.safeParse(line).success).toBe(true);
      expect(events(logs())).toEqual([
        runIdOf === undefined ? 'audit_missing_run_id' : 'audit_invalid_run_id',
      ]);
    }
  });

  it.each([
    ['a registered tool', 'ct_group_search'],
    ['the placeholder of a tool', 'ct_unknown'],
  ])('leaves out %s, without asking the registry', (_, tool) => {
    const { sink, file, logs, toolChecks } = makeWithFile();
    sink.record({ ...adoption, tool });
    expect(file()).toEqual([adoptionLine]);
    expect(events(logs())).toEqual(['audit_invalid_tool']);
    expect(toolChecks).toEqual([]);
  });
});

describe('a failed sign-in (ADR 0074)', () => {
  const auth: AuditDraft = {
    type: 'auth',
    tenantId: 'default',
    actor: { kind: 'user', id: 'unauthenticated' },
    mode: 'interactive',
    outcome: 'denied',
    errorCode: 'auth',
    authReason: 'checksum',
    objectRefs: [],
    durationMs: 0,
  };
  const authLine = `{"v":1,"eventId":"${firstId}","ts":"2026-10-13T08:00:00.000Z","type":"auth","tenantId":"default","actor":{"kind":"user","id":"unauthenticated"},"mode":"interactive","outcome":"denied","objectRefs":[],"errorCode":"auth","authReason":"checksum","durationMs":0}`;

  it('writes a failed sign-in as it is, into the file and as its copy, without one report', () => {
    const { sink, file, audit, logs } = makeWithFile();
    expect(sink.record(auth)).toBe(true);
    expect(file()).toEqual([authLine]);
    expect(audit()).toEqual([authLine]);
    expect(logs()).toEqual([]);
  });

  it('records a failed sign-in without a valid reason with unknown and reports it', () => {
    for (const authReason of [undefined, 'missing', 'failed', 'x', 3]) {
      const { sink, audit, logs } = make();
      sink.record({ ...auth, authReason } as unknown as AuditDraft);
      const line = event(audit());
      expect(line, String(authReason)).toMatchObject({
        type: 'auth',
        authReason: 'unknown',
      });
      expect(auditEventV1Schema.safeParse(line).success).toBe(true);
      expect(events(logs())).toEqual([
        authReason === undefined
          ? 'audit_missing_auth_reason'
          : 'audit_invalid_auth_reason',
      ]);
    }
  });

  it('leaves out the reason of a sign-in on any other line', () => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, authReason: 'unknown' });
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual(['audit_invalid_auth_reason']);
  });

  it.each([
    ['a registered tool', 'ct_group_search'],
    ['the placeholder of a tool', 'ct_unknown'],
  ])('leaves out %s, without asking the registry', (_, tool) => {
    const { sink, file, logs, toolChecks } = makeWithFile();
    sink.record({ ...auth, tool });
    expect(file()).toEqual([authLine]);
    expect(events(logs())).toEqual(['audit_invalid_tool']);
    expect(toolChecks).toEqual([]);
  });
});

describe('other optional fields', () => {
  it.each([
    ['runId', 'not-a-uuid', 'audit_invalid_run_id'],
    ['routineId', 'Weekly Report', 'audit_invalid_routine_id'],
    ['confirmation', 'shout', 'audit_invalid_confirmation'],
    ['writeState', 'written', 'audit_invalid_write_state'],
    ['policyHash', 'abc', 'audit_invalid_policy_hash'],
    [
      'dataProtectionRegime',
      'Swiss data protection act',
      'audit_invalid_data_protection_regime',
    ],
  ])('leave out %s when it is invalid', (key, value, name) => {
    const { sink, audit, logs } = make();
    sink.record({ ...base, [key]: value });
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual([name]);
  });
});

describe('unknown keys', () => {
  it('are counted, never named', () => {
    const canaries = makeCanaries();
    const { sink, audit, logs } = make();
    sink.record({
      ...base,
      body: canaries.token.value,
      email: canaries.email.value,
      [canaries.name.value]: 1,
      [Symbol('x')]: 1,
      actor: { ...base.actor, name: canaries.name.value },
    } as AuditDraft);
    expect(audit()).toEqual([baseLine]);
    expect(logs()).toEqual([
      {
        ts: '2026-10-13T08:00:00.000Z',
        level: 'error',
        event: 'audit_unknown_fields',
        tenantId: 'demo-tenant',
        eventId: firstId,
        code: 'validation',
        count: 5,
      },
    ]);
    assertNoCanary([audit(), logs()], canaries.all, 'lines');
  });
});

describe('a hostile draft', () => {
  it('runs no code of an object given as the value of a field', () => {
    let calls = 0;
    const count = (): number => {
      calls += 1;
      return 3;
    };
    const hostile = (): object => ({
      get length() {
        return count();
      },
      toString: () => String(count()),
      valueOf: count,
      [Symbol.toPrimitive]: count,
    });
    const trapped = new Proxy(
      {},
      {
        get: () => count(),
        getOwnPropertyDescriptor: () => {
          count();
          return undefined;
        },
      },
    );
    const { sink, audit } = make();
    sink.record({
      ...base,
      type: hostile(),
      tenantId: hostile(),
      actor: { kind: hostile(), id: trapped },
      mode: hostile(),
      runId: trapped,
      tool: hostile(),
      outcome: hostile(),
      confirmation: hostile(),
      provider: {
        vendor: hostile(),
        model: trapped,
        hostingCountry: 'CH',
        endpointHost: 'api.example.org',
      },
      dataProtectionRegime: hostile(),
      durationMs: hostile(),
    } as unknown as AuditDraft);
    expect(calls).toBe(0);
    expect(event(audit())).toMatchObject({
      tenantId: 'invalid',
      actor: { kind: 'service', id: 'invalid' },
      durationMs: 0,
    });
  });

  it('has no getter run, and a field behind one counts as invalid', () => {
    const canary = makeCanaries().token;
    let calls = 0;
    const draft = { ...base };
    Object.defineProperty(draft, 'tenantId', {
      enumerable: true,
      get: () => {
        calls += 1;
        throw new Error(canary.value);
      },
    });
    const { sink, audit, logs } = make();
    sink.record(draft);
    expect(calls).toBe(0);
    expect(event(audit())['tenantId']).toBe('invalid');
    expect(events(logs())).toEqual(['audit_invalid_tenant_id']);
    assertNoCanary([audit(), logs()], [canary], 'lines');
  });

  it('reports a getter on an optional field instead of skipping it', () => {
    let calls = 0;
    const draft = { ...base };
    Object.defineProperty(draft, 'runId', {
      enumerable: true,
      get: () => {
        calls += 1;
        return '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11';
      },
    });
    const { sink, audit, logs } = make();
    sink.record(draft);
    expect(calls).toBe(0);
    expect(audit()).toEqual([baseLine]);
    expect(events(logs())).toEqual(['audit_invalid_run_id']);
  });

  it.each([
    ['a proxy', new Proxy({ ...base }, {})],
    [
      'a revoked proxy',
      (() => {
        const revoked = Proxy.revocable({ ...base }, {});
        revoked.revoke();
        return revoked.proxy;
      })(),
    ],
    ['null', null],
    ['a string', 'tool_call'],
    ['a number', 7],
    ['a function', () => base],
  ])(
    'that is %s gives a line of placeholders and one log line',
    (_what, draft) => {
      const { sink, lines } = make();
      sink.record(draft as unknown as AuditDraft);
      expect(lines).toEqual([
        '{"v":1,"eventId":"a1b2c3d4-0000-4000-8000-000000000001","ts":"2026-10-13T08:00:00.000Z","type":"tool_call","tenantId":"invalid","actor":{"kind":"service","id":"invalid"},"mode":"unattended","outcome":"error","objectRefs":[],"errorCode":"internal","durationMs":0}',
        `{"ts":"2026-10-13T08:00:00.000Z","level":"error","event":"audit_unreadable","eventId":"${firstId}","code":"validation"}`,
      ]);
    },
  );

  it('runs no trap of a proxy', () => {
    let traps = 0;
    const trap = (): never => {
      traps += 1;
      throw new Error('trap');
    };
    const { sink } = make();
    sink.record(
      new Proxy(
        { ...base },
        {
          get: trap,
          getOwnPropertyDescriptor: trap,
          ownKeys: trap,
          getPrototypeOf: trap,
        },
      ),
    );
    expect(traps).toBe(0);
  });

  it('reads no inherited field', () => {
    const draft = Object.create({
      errorCode: 'internal',
      runId: '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11',
      seq: 3,
    }) as Record<string, unknown>;
    Object.assign(draft, base);
    const { sink, lines } = make();
    sink.record(draft as unknown as AuditDraft);
    expect(lines).toEqual([baseLine]);
  });

  it('is not changed by keys added to Object.prototype', () => {
    const prototype = Object.prototype as Record<string, unknown>;
    const added: Record<string, PropertyDescriptor> = {
      polluted: { value: 1, enumerable: true },
      runId: { value: '0b0e9a3c-3f7e-4c62-9a55-6a1f0d2c7e11' },
      transferBasis: { value: 'polluted' },
      errorCode: { value: 'internal' },
      toJSON: { value: () => ({ pwned: true }) },
    };
    const { sink, lines } = make();
    for (const [key, descriptor] of Object.entries(added)) {
      Object.defineProperty(prototype, key, {
        ...descriptor,
        configurable: true,
        writable: true,
      });
    }
    try {
      sink.record(base);
      sink.record({
        ...base,
        provider: {
          vendor: 'example-ai',
          model: 'example-model-1',
          hostingCountry: 'CH',
          endpointHost: 'api.example.org',
        },
      });
    } finally {
      for (const key of Object.keys(added)) {
        Reflect.deleteProperty(prototype, key);
      }
    }
    expect(lines[0]).toBe(baseLine);
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).not.toMatch(/polluted|pwned|runId|errorCode/);
  });

  it('counts an own key __proto__ from JSON as unknown', () => {
    const draft = JSON.parse(
      `{"__proto__":{"seq":1,"errorCode":"internal"},${JSON.stringify(base).slice(1)}`,
    ) as AuditDraft;
    const { sink, audit, logs } = make();
    sink.record(draft);
    expect(audit()).toEqual([baseLine]);
    expect(logs()).toMatchObject([{ event: 'audit_unknown_fields', count: 1 }]);
  });

  it('is not changed and not frozen by the sink', () => {
    const draft = structuredClone(base);
    const { sink } = make();
    sink.record(draft);
    expect(draft).toEqual(base);
    expect(Object.isFrozen(draft)).toBe(false);
    expect(Object.isFrozen(draft.actor)).toBe(false);
    expect(Object.isFrozen(draft.objectRefs)).toBe(false);
  });

  it('works from another realm', () => {
    const draft = runInNewContext(`(${JSON.stringify(base)})`) as AuditDraft;
    const { sink, lines } = make();
    sink.record(draft);
    expect(lines).toEqual([baseLine]);
  });
});

describe('time and ID', () => {
  it.each([
    ['NaN', Number.NaN],
    ['a string', '5'],
    ['null', null],
    ['a year beyond 9999', 253_402_300_800_000],
    ['a bigint', 5n],
  ])('fall back when the clock gives %s', (_what, value) => {
    const { sink, audit, logs } = make({
      clock: { now: () => value as number },
    });
    sink.record(base);
    expect(event(audit())['ts']).toBe('1970-01-01T00:00:00.000Z');
    expect(events(logs())).toEqual(['audit_invalid_ts']);
  });

  it('fall back when the clock throws', () => {
    const canary = makeCanaries().token;
    const { sink, lines } = make({
      clock: {
        now: () => {
          throw new Error(canary.value);
        },
      },
    });
    sink.record(base);
    expect(event(lines.slice(0, 1))['ts']).toBe('1970-01-01T00:00:00.000Z');
    assertNoCanary(lines, [canary], 'lines');
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('no entropy');
      },
    ],
    ['is in upper case', () => firstId.toUpperCase()],
    ['is no UUID', () => 'event-1'],
  ])('use the nil UUID when the ID source %s', (_what, newId) => {
    const { sink, lines } = make({ newId });
    sink.record(base);
    const [line, log] = lines.map((text) => JSON.parse(text) as LogLine);
    expect(line?.['eventId']).toBe(nilId);
    expect(log).toMatchObject({
      event: 'audit_invalid_event_id',
      eventId: nilId,
    });
  });
});

describe('writing', () => {
  it('counts a line the writer could not write, and goes on', () => {
    let answer: () => boolean = () => false;
    const lines: string[] = [];
    const { sink } = make({
      writer: {
        write: (line) => {
          lines.push(line);
          return answer();
        },
      },
    });
    sink.record(base);
    answer = () => {
      throw new Error('writer broken');
    };
    sink.record(base);
    answer = () => true;
    sink.record(base);
    expect(sink.failures()).toBe(2);
    expect(lines).toHaveLength(3);
  });

  it('writes the audit line before any log line, and survives a failing log', () => {
    const lines: string[] = [];
    const { sink } = make({
      writer: {
        write: (line) => {
          lines.push(line);
          if (lines.length > 1) throw new Error('log broken');
          return true;
        },
      },
    });
    sink.record({ ...base, mode: 'admin' } as unknown as AuditDraft);
    expect(lines[0]).toMatch(/^\{"v":1,/);
    expect(sink.failures()).toBe(0);
  });

  it('keeps audit and log lines apart on one stream', () => {
    const { sink, lines } = make();
    sink.record({ ...base, mode: 'admin' } as unknown as AuditDraft);
    sink.record(base);
    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      const isAudit = 'v' in parsed;
      expect(isAudit).toBe('type' in parsed);
      expect(isAudit).toBe(!('level' in parsed) && !('event' in parsed));
    }
    expect(lines.filter((line) => line.startsWith('{"v":1,'))).toHaveLength(2);
  });

  it('shares no count between two sinks', () => {
    const failing = make({ writer: { write: () => false } });
    const working = make();
    failing.sink.record(base);
    failing.sink.record(base);
    working.sink.record(base);
    expect(failing.sink.failures()).toBe(2);
    expect(working.sink.failures()).toBe(0);
  });
});

describe('createAuditSink', () => {
  it('refuses missing options with a fixed message', () => {
    const writer: LineWriter = { write: () => true };
    const clock = { now: () => now };
    const isKnownTool = () => true;
    for (const options of [
      { clock, isKnownTool },
      { writer, isKnownTool },
      { writer, clock },
      { writer, clock, isKnownTool, newId: 'x' },
      { writer, clock, isKnownTool, file: { write: () => true } },
      { writer, clock, isKnownTool, file: { ready: () => true } },
      { writer, clock, isKnownTool, file: null },
    ]) {
      expect(() => createAuditSink(options as never)).toThrow(
        new TypeError(
          'The audit sink needs a writer, a clock, a tool check and an ID source.',
        ),
      );
    }
  });

  it('gives a frozen sink', () => {
    const { sink } = make();
    expect(Object.isFrozen(sink)).toBe(true);
  });
});

describe('with an audit file', () => {
  interface Target {
    readonly lines: string[];
    readonly order: string[];
    readonly file: AuditFileTarget;
    readonly writer: LineWriter;
  }

  /** A file and a writer that record their lines and their order. */
  const targets = (
    fileWrite: (line: string) => boolean = () => true,
    writerWrite: (line: string) => boolean = () => true,
    ready: () => boolean = () => true,
  ): Target & { lines: string[]; copies: string[] } => {
    const lines: string[] = [];
    const copies: string[] = [];
    const order: string[] = [];
    return {
      lines,
      copies,
      order,
      file: {
        write: (line) => {
          order.push('file');
          lines.push(line);
          return fileWrite(line);
        },
        ready,
        sync: () => true,
      },
      writer: {
        write: (line) => {
          order.push('stderr');
          copies.push(line);
          return writerWrite(line);
        },
      },
    };
  };

  const sinkOver = (target: Target, extra: Partial<AuditSinkOptions> = {}) =>
    createAuditSink({
      writer: target.writer,
      file: target.file,
      clock: { now: () => now },
      isKnownTool: (name) => name === 'ct_group_search',
      newId: () => firstId,
      ...extra,
    });

  const parsed = (line: string | undefined): Record<string, unknown> =>
    JSON.parse(line ?? '') as Record<string, unknown>;

  it('writes the line into the file first, then the copy, and counts it', () => {
    const target = targets();
    const sink = sinkOver(target);
    expect(sink.record(base)).toBe(true);
    expect(target.order).toEqual(['file', 'stderr']);
    expect(target.lines).toEqual([fileLine]);
    expect(target.copies).toEqual([baseLine]);
    expect(sink.failures()).toBe(0);
    expect(sink.hasFile).toBe(true);
  });

  it('counts a line the file did not take, and still writes the copy', () => {
    const target = targets(() => false);
    const sink = sinkOver(target);
    expect(sink.record(base)).toBe(false);
    expect(target.copies).toEqual([baseLine]);
    expect(sink.failures()).toBe(1);
  });

  it.each([
    [
      'throws',
      (): boolean => {
        throw new Error('file');
      },
    ],
    ['answers with no boolean', () => 1 as unknown as boolean],
  ])('counts a line as lost when the file %s', (_name, write) => {
    const sink = sinkOver(targets(write));
    expect(sink.record(base)).toBe(false);
    expect(sink.failures()).toBe(1);
  });

  it('lets a lost copy change nothing when the file took the line', () => {
    const target = targets(
      () => true,
      () => false,
    );
    const sink = sinkOver(target);
    expect(sink.record(base)).toBe(true);
    expect(sink.failures()).toBe(0);
    const throwing = targets(
      () => true,
      () => {
        throw new Error('stderr');
      },
    );
    expect(sinkOver(throwing).record(base)).toBe(true);
  });

  it('copies a required line the file did not take as held back', () => {
    const target = targets(() => false);
    const sink = sinkOver(target);
    expect(sink.record(base, firstId, { required: true })).toBe(false);
    expect(parsed(target.lines[0])).toMatchObject({ outcome: 'ok' });
    const copy = target.copies[0] ?? '';
    expect(parsed(copy)).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      durationMs: 12,
    });
    // The error code stands before the duration, as in any denied line.
    expect(copy.indexOf('"errorCode"')).toBeLessThan(
      copy.indexOf('"durationMs"'),
    );
    expect(auditEventV1Schema.safeParse(parsed(copy)).success).toBe(true);
  });

  it('writes a required line it had to change as held back, in file and copy', () => {
    const target = targets();
    const sink = sinkOver(target);
    expect(
      sink.record({ ...base, tenantId: 'Demo Tenant' }, firstId, {
        required: true,
      }),
    ).toBe(false);
    for (const line of [target.lines[0], target.copies[0]]) {
      expect(parsed(line)).toMatchObject({
        outcome: 'denied',
        errorCode: 'policy_denied',
        tenantId: 'invalid',
      });
    }
    expect(sink.failures()).toBe(0);
  });

  it('holds back a required line when the clock fails', () => {
    const target = targets();
    const sink = sinkOver(target, {
      clock: {
        now: () => {
          throw new Error('clock');
        },
      },
    });
    expect(sink.record(base, firstId, { required: true })).toBe(false);
    expect(parsed(target.lines[0])).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      ts: '1970-01-01T00:00:00.000Z',
    });
  });

  it('keeps ok in a line that is not required, also when it reports', () => {
    const target = targets(() => false);
    const sink = sinkOver(target);
    expect(sink.record({ ...base, tenantId: 'Demo Tenant' })).toBe(false);
    expect(parsed(target.lines[0])).toMatchObject({ outcome: 'ok' });
    expect(parsed(target.copies[0])).toMatchObject({ outcome: 'ok' });
  });

  it('never changes a required line with another outcome', () => {
    const target = targets(() => false);
    const sink = sinkOver(target);
    sink.record({ ...base, outcome: 'error', errorCode: 'upstream' }, firstId, {
      required: true,
    });
    expect(parsed(target.copies[0])).toMatchObject({
      outcome: 'error',
      errorCode: 'upstream',
    });
  });

  it.each([
    [true, true],
    [false, false],
    [1 as unknown as boolean, false],
  ])('passes on ready of the file: %s gives %s', (answer, expected) => {
    expect(sinkOver(targets(undefined, undefined, () => answer)).ready()).toBe(
      expected,
    );
  });

  it('is not ready when ready of the file throws', () => {
    const sink = sinkOver(
      targets(undefined, undefined, () => {
        throw new Error('ready');
      }),
    );
    expect(sink.ready()).toBe(false);
  });
});

describe('IDs and the other fields only for the file', () => {
  const hundred = Array.from(
    { length: auditLimits.objectRefs },
    (_, index) => `person:${String(index + 1)}`,
  );

  it('keep the IDs in the file and write the copy with an empty list', () => {
    const { sink, file, audit, logs } = makeWithFile();
    expect(
      sink.record({ ...base, objectRefs: hundred, objectRefsOmitted: 7 }),
    ).toBe(true);
    const line = event(file());
    expect(line['objectRefs']).toEqual(hundred);
    expect(line['objectRefsOmitted']).toBe(7);
    const copy = event(audit());
    expect(copy['objectRefs']).toEqual([]);
    expect(copy).not.toHaveProperty('objectRefsOmitted');
    expect(audit()[0]).not.toMatch(/person:/u);
    expect(logs()).toEqual([]);
    expect(auditEventV1Schema.safeParse(copy).success).toBe(true);
  });

  it('write no ID onto the stream without a file either', () => {
    const { sink, audit } = make();
    expect(
      sink.record({ ...base, objectRefs: hundred, objectRefsOmitted: 7 }),
    ).toBe(true);
    expect(event(audit())['objectRefs']).toEqual([]);
    expect(audit()[0]).not.toMatch(/person:|objectRefsOmitted/u);
  });

  it('put the count of left out IDs right after the IDs', () => {
    const { sink, file } = makeWithFile();
    sink.record({
      ...base,
      outcome: 'error',
      errorCode: 'upstream',
      objectRefs: hundred,
      objectRefsOmitted: 1,
    });
    const keys = Object.keys(event(file()));
    expect(keys.slice(keys.indexOf('objectRefs'))).toEqual([
      'objectRefs',
      'objectRefsOmitted',
      'errorCode',
      'durationMs',
    ]);
  });

  it.each([
    ['fewer than 100 IDs', { objectRefsOmitted: 3 }],
    ['zero', { objectRefs: hundred, objectRefsOmitted: 0 }],
    ['a fraction', { objectRefs: hundred, objectRefsOmitted: 1.5 }],
    ['text', { objectRefs: hundred, objectRefsOmitted: '3' }],
    ['too large', { objectRefs: hundred, objectRefsOmitted: 1_000_001 }],
  ])('drop a count of left out IDs with %s, reported', (_what, fields) => {
    const { sink, file, logs } = makeWithFile();
    sink.record({ ...base, ...fields } as unknown as AuditDraft);
    expect(event(file())).not.toHaveProperty('objectRefsOmitted');
    expect(events(logs())).toEqual(['audit_invalid_object_refs_omitted']);
  });

  it('keep the mark of a held back result reserved for the sink', () => {
    const { sink, file, logs } = makeWithFile();
    sink.record({ ...base, withheldAfterRead: true } as unknown as AuditDraft);
    expect(event(file())).not.toHaveProperty('withheldAfterRead');
    expect(events(logs())).toEqual(['audit_reserved_withheld_after_read']);
  });

  it('mark a required line it had to change as read, in the file only', () => {
    const { sink, file, audit } = makeWithFile();
    expect(
      sink.record({ ...base, tenantId: 'Demo Tenant' }, firstId, {
        required: true,
      }),
    ).toBe(false);
    const line = file()[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      withheldAfterRead: true,
      objectRefs: ['group:12'],
    });
    expect(line.indexOf('"errorCode"')).toBeLessThan(
      line.indexOf('"withheldAfterRead"'),
    );
    expect(line.indexOf('"withheldAfterRead"')).toBeLessThan(
      line.indexOf('"durationMs"'),
    );
    expect(auditEventV1Schema.safeParse(JSON.parse(line)).success).toBe(true);
    const copy = event(audit());
    expect(copy).toMatchObject({ outcome: 'denied', objectRefs: [] });
    expect(copy).not.toHaveProperty('withheldAfterRead');
  });

  it('never mark a copy of a line the file did not take', () => {
    const copies: string[] = [];
    const sink = createAuditSink({
      writer: {
        write: (line) => {
          copies.push(line);
          return true;
        },
      },
      file: { write: () => false, ready: () => true, sync: () => true },
      clock: { now: () => now },
      isKnownTool: (name) => name === 'ct_group_search',
      newId: () => firstId,
    });
    expect(sink.record(base, firstId, { required: true })).toBe(false);
    expect(copies).toHaveLength(1);
    expect(JSON.parse(copies[0] ?? '')).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
      objectRefs: [],
    });
    expect(copies[0]).not.toContain('withheldAfterRead');
  });

  it('mark no line of a call that is not required', () => {
    const { sink, file } = makeWithFile();
    sink.record({ ...base, tenantId: 'Demo Tenant' });
    expect(event(file())).toMatchObject({ outcome: 'ok' });
    expect(event(file())).not.toHaveProperty('withheldAfterRead');
  });
});

describe('without an audit file', () => {
  it('has no file, is never ready and returns whether the writer took the line', () => {
    const { sink } = make();
    expect(sink.hasFile).toBe(false);
    expect(sink.ready()).toBe(false);
    expect(sink.record(base)).toBe(true);
    const lost = make({ writer: { write: () => false } });
    expect(lost.sink.record(base)).toBe(false);
  });

  it('writes a required line it had to change as held back', () => {
    const { sink, audit } = make();
    expect(
      sink.record({ ...base, tenantId: 'Demo Tenant' }, firstId, {
        required: true,
      }),
    ).toBe(false);
    expect(event(audit())).toMatchObject({
      outcome: 'denied',
      errorCode: 'policy_denied',
    });
  });

  it('writes a required line the writer did not take unchanged', () => {
    const lines: string[] = [];
    const { sink } = make({
      writer: {
        write: (line) => {
          lines.push(line);
          return false;
        },
      },
    });
    expect(sink.record(base, firstId, { required: true })).toBe(false);
    expect(lines).toEqual([baseLine]);
  });
});

describe('zod inside the sink', () => {
  // zod answers yes or no for a primitive and does not throw; should it
  // ever throw, the value counts as invalid and the record goes on.
  it('counts a value as invalid when zod throws while it checks it', () => {
    const spy = vi
      .spyOn(auditFieldSchemas.mode, 'safeParse')
      .mockImplementation(() => {
        throw new Error('zod');
      });
    try {
      const { sink, audit, logs } = make();
      expect(sink.record(base)).toBe(false);
      expect(event(audit())).toMatchObject({ mode: 'unattended' });
      expect(events(logs())).toEqual(['audit_invalid_mode']);
    } finally {
      spy.mockRestore();
    }
  });

  it('is never asked for an error, so no error map sees a value', () => {
    const canary = makeCanaries().token;
    let calls = 0;
    z.config({
      customError: () => {
        calls += 1;
        return canary.value;
      },
    });
    try {
      const { sink, lines } = make();
      sink.record({
        ...base,
        tenantId: 'Demo',
        objectRefs: ['Max Mustermann'],
      });
      expect(calls).toBe(0);
      assertNoCanary(lines, [canary], 'lines');
    } finally {
      z.config({ customError: undefined });
    }
  });
});

describe('the sink over hostile values', () => {
  it('leaks no canary from any field into any line', () => {
    const canaries = makeCanaries();
    const { sink, lines } = make();
    for (const canary of canaries.all) {
      sink.record({
        type: canary.value,
        tenantId: canary.value,
        actor: { kind: canary.value, id: canary.value },
        mode: canary.value,
        runId: canary.value,
        routineId: canary.value,
        tool: canary.value,
        outcome: canary.value,
        confirmation: canary.value,
        policyHash: canary.value,
        provider: {
          vendor: canary.value,
          model: canary.value,
          hostingCountry: canary.value,
          endpointHost: canary.value,
          transferBasis: canary.value,
        },
        pluginHashes: [canary.value],
        dataProtectionRegime: canary.value,
        objectRefs: [canary.value],
        errorCode: canary.value,
        durationMs: canary.value,
        [canary.value]: canary.value,
      } as unknown as AuditDraft);
    }
    expect(lines.filter((line) => line.startsWith('{"v":1,'))).toHaveLength(4);
    assertNoCanary(lines, canaries.all, 'lines');
    for (const line of lines) expect(line).toMatch(/^[\x20-\x7e]+$/);
  });
});
