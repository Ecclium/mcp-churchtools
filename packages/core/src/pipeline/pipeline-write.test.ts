import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '@ecclium/mcp-churchtools-core';
import {
  classify,
  defineTool,
  defineWriteTool,
  EccliumError,
  type IsoDate,
  type NonceStore,
  type PlanStore,
  type Plugin,
  type PluginHost,
  type TenantAssignment,
  type ToolDefinition,
  type WritePort,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  assertOnlyReads,
  createChurchToolsDouble,
  createMemoryQuotaStore,
  doubleOrigin,
  examplePlugin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createAuditSink } from '../audit/index.js';
import type { WriteConfirmation } from '../config/index.js';
import { canonicalOfWritten, contentSentences } from '../content/index.js';
import { checkPolicy, defaultPolicy } from '../policy/check.js';
import { policyHashOf } from '../policy/hash.js';
import type { Policy } from '../policy/schema.js';
import { KeyMaterial } from '../keys/index.js';
import { checkCodeOf, markingLineOf } from '../marker/index.js';
import { createToolCatalog } from '../registry/index.js';
import {
  confirmationSentence,
  confirmationSentences,
} from '../write/confirm.js';
import { type WriteSnapshots, writeSentences } from '../write/guard.js';
import { createMemoryNonceStore } from '../write/nonce-store.js';
import { createMemoryPlanStore } from '../write/plan-store.js';
import { createWriteHalt, type WriteHalt } from '../write/write-halt.js';
import { policySentences } from '../write/policy-gate.js';
import {
  createToolPipeline,
  type ToolOutcome,
  type ToolPipeline,
  type ToolRequest,
} from './pipeline.js';

// Two answers of the write guard that its contract allows but no real
// plan gives: a sealed plan without its text, and a refused commit that
// names no target. Off unless a test turns them on.

// The key of the check codes and whom to ask, which a write that adds a
// page or a section to the wiki needs (ADR 0032).
const markerKey = new KeyMaterial('0123456789abcdef'.repeat(4));
const marking = (policy: Policy): Policy =>
  policy.interactive.inquiriesTo === undefined
    ? Object.freeze({
        ...policy,
        interactive: Object.freeze({
          ...policy.interactive,
          inquiriesTo: 'Sekretariat',
        }),
      })
    : policy;

// A section as the write guard adds it: the written text and its line of
// the marking, interactive, of the day of the test (ADR 0032).
const marked = (written: string): string => {
  const day = '2026-11-02' as IsoDate;
  const origin = { kind: 'interactive', day } as const;
  const code = checkCodeOf(
    markerKey,
    'default',
    origin,
    canonicalOfWritten(written),
  );
  return `${written}\n${markingLineOf({ date: day, origin, code }, 'Sekretariat')}`;
};

const gaps = vi.hoisted(() => ({
  dropText: false,
  commitWithoutTarget: false,
}));
vi.mock('../write/guard.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../write/guard.js')>();
  return {
    ...original,
    createWriteGuard: (
      options: Parameters<typeof original.createWriteGuard>[0],
    ) => {
      const guard = original.createWriteGuard(options);
      return Object.freeze({
        ...guard,
        plan: async (...args: Parameters<typeof guard.plan>) => {
          const result = await guard.plan(...args);
          return gaps.dropText
            ? { outcome: result.outcome, target: result.target }
            : result;
        },
        commit: (...args: Parameters<typeof guard.commit>) =>
          gaps.commitWithoutTarget
            ? Promise.resolve({
                ok: false,
                state: 'denied',
                error: new EccliumError('internal'),
                sent: false,
              } as const)
            : guard.commit(...args),
      });
    },
  };
});

const loaded = loadConfig({
  environment: {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN: makeCanary('token').value,
  },
  transport: 'stdio',
});
if (!loaded.ok) throw new Error('the configuration of the test is invalid');
const token = loaded.config.churchtoolsToken;

const now = Date.UTC(2026, 10, 2, 8, 0, 0);
const clock = Object.freeze({ now: Object.freeze(() => now) });
const guid = '00000000-0000-4000-8000-0000000000ab';
const pagePath = `/api/wiki/categories/12/pages/${guid}`;
const json = {
  headers: {
    'content-type': 'application/json',
    date: new Date(now).toUTCString(),
  },
};
const rights = JSON.stringify({
  data: { churchwiki: { 'edit category': [12] } },
});
const page = (version: number, text: string): string =>
  JSON.stringify({
    data: {
      title: 'Dienstplan',
      isMarkdown: true,
      version,
      text,
      wikiCategory: { id: 12 },
    },
  });
const note = { categoryId: 12, guid, baseVersion: 3, note: 'Hallo' };

const assignment = {
  tenantId: 'default',
  actor: { kind: 'user', id: 'stdio:local-stdio' },
} as unknown as TenantAssignment;

const request = (extra: Partial<ToolRequest> = {}): ToolRequest => ({
  assignment,
  mode: 'interactive',
  redaction: 'standard',
  readOnly: false,
  // The sign-in of these tests may write; the gate of the scopes has
  // tests of its own in pipeline.test.ts (ADR 0074).
  scopes: ['read', 'write'],
  features: [],
  signal: new AbortController().signal,
  ...extra,
});

const pluginOf = (...tools: ToolDefinition[]): Plugin => ({
  name: 'test-plugin',
  version: '1.0.0',
  register(host: PluginHost): undefined {
    for (const tool of tools) host.addTool(tool);
    return undefined;
  },
});

// A write tool of the test that plans an update and returns what the
// given function makes of the port and its outcome.
const customTool = (
  name: `ct_${string}`,
  run: (write: WritePort) => Promise<unknown>,
): ToolDefinition =>
  defineWriteTool({
    name,
    meta: {
      capability: 'write',
      domain: 'wiki',
      requiredRights: [],
      tier: 'free',
      sensitivity: 'personal',
      unattended: 'policy',
      routineStable: false,
      reversible: 'snapshot',
      replayGuard: 'baseVersion',
    },
    description: {
      purpose: 'Serves a test.',
      useWhen: 'A test needs it.',
      avoidWhen: 'Anything else.',
      limits: 'None.',
    },
    input: z.object({ text: classify(z.string().max(100), 'untrusted') }),
    execute: ({ write }) => run(write) as never,
  });

const update = {
  kind: 'wikiPageUpdate',
  categoryId: 12,
  guid,
  text: '# Neu\n',
  baseVersion: 3,
} as const;

let dir: string;
const open: { close(): Promise<void> }[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecclium-pipeline-write-'));
  gaps.dropText = false;
  gaps.commitWithoutTarget = false;
});

// A write confirmed by the person: the first round asks a client that
// declared elicitation, the second brings a yes (ADR 0029). The first
// round leaves the audit line `planned`, the second the line of the write.
const confirmed = async (
  pipeline: ToolPipeline,
  name: string,
  input: unknown,
  change: Partial<ToolRequest> = {},
): Promise<ToolOutcome> => {
  const asked = await pipeline.call(
    name,
    input,
    request({ elicitation: true, ...change }),
  );
  if (asked.ok || asked.question === undefined) return asked;
  return pipeline.call(
    name,
    input,
    request({
      answer: {
        state: asked.question.state,
        action: 'accept',
        content: { bestaetigen: true },
      },
      ...change,
    }),
  );
};

afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  await Promise.all(open.splice(0).map((item) => item.close()));
});

const setup = (
  options: {
    readonly tools?: readonly ToolDefinition[];
    readonly killSwitchDir?: string | null;
    readonly policy?: Policy;
    readonly snapshots?: WriteSnapshots;
    readonly nonces?: NonceStore;
    readonly plans?: PlanStore;
    readonly confirmation?: WriteConfirmation;
    /** False for a pipeline without the stores of questions. */
    readonly stores?: false;
    /** Whether the catalog offers the tool of the echo. */
    readonly echo?: boolean;
    /** Write tools the core brings besides those of the example. */
    readonly coreTools?: readonly ToolDefinition[];
    /** Plugins before the one with `tools`. */
    readonly firstPlugins?: readonly Plugin[];
    /** The halt of writes of the process, shared with other pipelines. */
    readonly writeHalt?: WriteHalt;
    /** The rate of the own throttle of the client. */
    readonly requestsPerMinute?: number;
  } = {},
) => {
  const double = createChurchToolsDouble({ token });
  open.push(double);
  const coreTools = options.coreTools ?? [];
  const catalog = createToolCatalog({
    core:
      coreTools.length === 0
        ? examplePlugin
        : {
            name: examplePlugin.name,
            version: examplePlugin.version,
            register(host: PluginHost): undefined {
              examplePlugin.register(host);
              for (const tool of coreTools) host.addTool(tool);
              return undefined;
            },
          },
    plugins: [
      ...(options.firstPlugins ?? []),
      pluginOf(...(options.tools ?? [])),
    ],
    readOnly: false,
    toolsets: new Set(['wiki', 'persons'] as const),
    ...(options.echo === undefined ? {} : { echo: options.echo }),
  });
  const auditLines: string[] = [];
  const logLines: string[] = [];
  const file = { ok: true, started: true, ready: true, anchors: 0 };
  const startedLines: { line: string; sentBefore: number }[] = [];
  const audit = createAuditSink({
    writer: { write: () => true },
    file: {
      write: (line: string) => {
        // The line before a send goes apart, with the writes sent by then,
        // so that a test can check it came first (ADR 0029).
        if (line.includes('"writeState":"started"')) {
          startedLines.push({
            line,
            sentBefore: double.calls().filter((call) => call.method !== 'GET')
              .length,
          });
          return file.started;
        }
        auditLines.push(line);
        return file.ok;
      },
      ready: () => file.ready,
      sync: () => true,
      anchor: () => {
        file.anchors += 1;
      },
    },
    clock,
    isKnownTool: catalog.has,
  });
  const pipeline = createToolPipeline({
    policy: marking(options.policy ?? defaultPolicy),
    markerKey,
    catalog,
    audit,
    quota: createMemoryQuotaStore(),
    transport: double.transport,
    origin: doubleOrigin,
    requestsPerMinute: options.requestsPerMinute ?? 300,
    clock,
    logging: {
      writer: Object.freeze({
        write: (line: string) => {
          logLines.push(line);
          return true;
        },
      }),
      minLevel: 'debug',
    },
    ...(options.killSwitchDir === null
      ? {}
      : { killSwitchDir: options.killSwitchDir ?? dir }),
    ...(options.snapshots === undefined
      ? {}
      : { snapshots: options.snapshots }),
    ...(options.stores === false
      ? {}
      : {
          plans: options.plans ?? createMemoryPlanStore(clock),
          nonces: options.nonces ?? createMemoryNonceStore(clock),
        }),
    ...(options.confirmation === undefined
      ? {}
      : { confirmation: options.confirmation }),
    ...(options.writeHalt === undefined
      ? {}
      : { writeHalt: options.writeHalt }),
  });
  const events = () =>
    auditLines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const logs = () =>
    logLines.map((line) => (JSON.parse(line) as { event: string }).event);
  // The reads of a plan of the example: the rights, then the page.
  const planReads = (version = 3, text = '# Plan') => {
    double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(200, rights, json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(version, text), json);
  };
  const started = () =>
    startedLines.map(({ line, sentBefore }) => ({
      event: JSON.parse(line) as Record<string, unknown>,
      sentBefore,
    }));
  return { double, pipeline, events, logs, file, planReads, started };
};

describe('a write tool in the pipeline', () => {
  it('plans, finds no way to confirm, and writes nothing: a dry run', async () => {
    const { double, pipeline, events, file, planReads } = setup();
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
    assertOnlyReads(double);
    expect(events()[0]).toMatchObject({
      tool: 'ct_example_note_write',
      outcome: 'denied',
      errorCode: 'confirmation_required',
      writeState: 'denied',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    expect(events()[0]).not.toHaveProperty('confirmation');
    expect(file.anchors).toBe(0);
  });

  it('commits after a yes, reads the change back and gives the fixed result', async () => {
    const { double, pipeline, events, file, logs, planReads, started } =
      setup();
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    expect(outcome.ok && outcome.data).toMatchObject({
      state: 'verified',
      target: { kind: 'wiki_page', key: `12/${guid}` },
      version: 4,
    });
    // One line for each of the two calls, and only the second writes.
    expect(events()).toHaveLength(2);
    expect(events()[0]).toMatchObject({ outcome: 'ok', writeState: 'planned' });
    expect(events()[1]).toMatchObject({
      outcome: 'ok',
      confirmation: 'elicitation',
      writeState: 'verified',
      policyHash: policyHashOf(marking(defaultPolicy)),
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    expect(file.anchors).toBe(1);
    expect(logs()).toContain('write_committed');
    // Before the send, a line of its own under the same event, without
    // content, flushed before ChurchTools got the write (ADR 0029).
    expect(started()).toEqual([
      {
        event: {
          v: 1,
          eventId: events()[1]?.['eventId'],
          ts: expect.any(String) as unknown,
          type: 'tool_call',
          tenantId: events()[1]?.['tenantId'],
          actor: events()[1]?.['actor'],
          mode: 'interactive',
          tool: 'ct_example_note_write',
          outcome: 'ok',
          writeState: 'started',
          confirmation: 'elicitation',
          policyHash: policyHashOf(marking(defaultPolicy)),
          objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
          durationMs: 0,
        },
        sentBefore: 0,
      },
    ]);
  });

  it('sends nothing when the line before the send does not reach the disk, and then writes no more', async () => {
    const { double, pipeline, events, file, logs, planReads } = setup();
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    file.started = false;
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    expect(!outcome.ok && outcome.error.message).toBe(writeSentences.blocked);
    expect(double.calls().filter((call) => call.method !== 'GET')).toEqual([]);
    expect(events()[1]).toMatchObject({
      outcome: 'error',
      writeState: 'failed',
      sent: false,
      errorCode: 'policy_denied',
    });
    expect(logs()).toContain('write_audit_failed');
    file.started = true;
    const next = await pipeline.call('ct_example_note_write', note, request());
    expect(!next.ok && next.error.message).toBe(writeSentences.blocked);
  });

  // The clock of the test stands, so the throttle never fills up again.
  // At 18 requests a minute it has three places: the rights and the page
  // of the plan, and the page read again before the write. The write
  // finds no place, and nothing left the process (ADR 0029, ADR 0072).
  it('reports a write its own throttle stopped as not sent, with the wait', async () => {
    const { double, pipeline, events, logs, planReads } = setup({
      requestsPerMinute: 18,
    });
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    assertOnlyReads(double);
    expect(!outcome.ok && outcome.error.code).toBe('rate_limited');
    expect(!outcome.ok && outcome.error.message).toBe(
      `${writeSentences.notSent} Ecclium limits its own requests to ChurchTools. Wait 4 seconds, then try again.`,
    );
    expect(logs()).toContain('churchtools_throttled');
    expect(logs()).not.toContain('write_outcome_unknown');
    expect(events()[1]).toMatchObject({
      outcome: 'error',
      errorCode: 'rate_limited',
      writeState: 'failed',
      sent: false,
    });
  });

  // The line of a failed write says whether its target needs a look
  // (ADR 0029): here the answer was lost and the read after it finds the
  // page unchanged, so the write may still land.
  it('marks the audit line of a write whose answer was lost as possibly sent', async () => {
    const { double, pipeline, events, logs, planReads } = setup();
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .replyWithError(new Error('socket hang up'));
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    expect(!outcome.ok && outcome.error.message).toBe(writeSentences.unknown);
    expect(logs()).toContain('write_outcome_unknown');
    expect(events()[1]).toMatchObject({
      outcome: 'error',
      writeState: 'failed',
      sent: true,
    });
  });

  it('keeps a snapshot under the ID of the audit event and gives that ID to undo the write', async () => {
    const saved: { eventId: string; part: string }[] = [];
    const { double, pipeline, events, planReads } = setup({
      snapshots: {
        save: (_ctx, snapshot) => {
          saved.push({ eventId: snapshot.eventId, part: snapshot.part });
          return Promise.resolve();
        },
        load: () => Promise.resolve({ kind: 'missing' }),
      },
    });
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    // The snapshot names the line of the round that wrote.
    const eventId = events()[1]?.['eventId'];
    expect(saved).toEqual([{ eventId, part: 'before' }]);
    expect(outcome.ok && outcome.data).toMatchObject({
      state: 'verified',
      version: 4,
      undoId: eventId,
    });
  });

  it('creates a page and names the new page in the audit', async () => {
    const tool = customTool('ct_test_create', (write) =>
      write.plan({
        kind: 'wikiPageCreate',
        categoryId: 12,
        title: 'Bericht',
        text: '# Bericht\n',
      }),
    );
    const { double, pipeline, events } = setup({ tools: [tool] });
    const created = '00000000-0000-4000-8000-0000000000cd';
    const list = JSON.stringify({
      data: [],
      meta: {
        count: 0,
        pagination: { total: 0, limit: 25, current: 1, lastPage: 1 },
      },
    });
    double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(200, rights, json);
    // The list of the category is read when planning and right before
    // the write.
    for (let read = 0; read < 2; read += 1) {
      double
        .intercept({
          path: (path: string) => path.split('?')[0] === '/api/wiki/pages',
          method: 'GET',
        })
        .reply(200, list, json);
    }
    double
      .intercept({ path: '/api/wiki/categories/12/pages', method: 'POST' })
      .reply(
        201,
        JSON.stringify({
          data: {
            guid: created,
            title: 'Bericht',
            version: 1,
            isMarkdown: true,
            wikiCategory: { id: 12 },
          },
        }),
        json,
      );
    double
      .intercept({
        path: `/api/wiki/categories/12/pages/${created}`,
        method: 'GET',
      })
      .reply(
        200,
        JSON.stringify({
          data: {
            title: 'Bericht',
            isMarkdown: true,
            version: 1,
            text: marked('# Bericht\n'),
            wikiCategory: { id: 12 },
          },
        }),
        json,
      );
    const outcome = await confirmed(pipeline, 'ct_test_create', { text: 'x' });
    expect(outcome.ok && outcome.data).toMatchObject({
      state: 'verified',
      target: { kind: 'wiki_page', key: `12/${created}` },
      version: 1,
    });
    expect(events()[0]).toMatchObject({
      writeState: 'planned',
      objectRefs: ['wiki_category:12'],
    });
    expect(events()[1]).toMatchObject({
      writeState: 'verified',
      objectRefs: ['wiki_category:12', `wiki_page:${created}`],
    });
  });

  it('skips a write that changes nothing, without asking for a confirmation', async () => {
    const tool = customTool('ct_test_same', (write) =>
      write.plan({ ...update, text: '# Plan\n' }),
    );
    const { pipeline, events, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_same',
      { text: 'x' },
      request(),
    );
    expect(outcome.ok && outcome.data).toMatchObject({
      state: 'skipped',
      target: { kind: 'wiki_page', key: `12/${guid}` },
    });
    expect(events()[0]).toMatchObject({ outcome: 'ok', writeState: 'skipped' });
  });

  it('reports a conflict after a write, with its anchor', async () => {
    const { double, pipeline, events, file, planReads } = setup({
      snapshots: {
        save: () => Promise.resolve(),
        load: () => Promise.resolve({ kind: 'missing' }),
      },
    });
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(5, '# Anders'), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note);
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'conflict',
      message: writeSentences.notAsPlanned,
    });
    expect(events()[1]).toMatchObject({
      outcome: 'error',
      errorCode: 'conflict',
      confirmation: 'elicitation',
      writeState: 'conflict',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    expect(file.anchors).toBe(1);
  });

  it('gives the result of a write whose line failed, and then writes no more', async () => {
    const { double, pipeline, file, logs, planReads } = setup();
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    // The line of the second round, which writes, fails.
    const asked = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ elicitation: true }),
    );
    if (asked.ok || asked.question === undefined) {
      throw new Error('no question');
    }
    file.ok = false;
    const written = await pipeline.call(
      'ct_example_note_write',
      note,
      request({
        answer: {
          state: asked.question.state,
          action: 'accept',
          content: { bestaetigen: true },
        },
      }),
    );
    expect(written.ok).toBe(true);
    expect(logs()).toContain('write_audit_failed');
    file.ok = true;
    const next = await pipeline.call('ct_example_note_write', note, request());
    expect(!next.ok && next.error.message).toBe(writeSentences.blocked);
  });

  it('writes no more in another pipeline of the process once a line failed', async () => {
    // The runner builds a pipeline per run with the same halt (ADR 0029).
    const writeHalt = createWriteHalt();
    const first = setup({ writeHalt });
    const later = setup({ writeHalt });
    first.planReads();
    first.double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    first.double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    first.double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    const asked = await first.pipeline.call(
      'ct_example_note_write',
      note,
      request({ elicitation: true }),
    );
    if (asked.ok || asked.question === undefined) {
      throw new Error('no question');
    }
    first.file.ok = false;
    await first.pipeline.call(
      'ct_example_note_write',
      note,
      request({
        answer: {
          state: asked.question.state,
          action: 'accept',
          content: { bestaetigen: true },
        },
      }),
    );
    expect(first.logs()).toContain('write_audit_failed');
    const next = await later.pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(!next.ok && next.error.message).toBe(writeSentences.blocked);
    expect(later.double.calls()).toEqual([]);
  });

  it('runs no write tool without an audit file that can take its line', async () => {
    const { double, pipeline, file } = setup();
    file.ready = false;
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('policy_denied');
    expect(double.calls()).toEqual([]);
  });

  it('refuses every write without a folder of kill switches, and with a switch', async () => {
    const none = setup({ killSwitchDir: null });
    const first = await none.pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(!first.ok && first.error.message).toBe(writeSentences.switchUnknown);
    expect(none.events()[0]).toMatchObject({
      outcome: 'denied',
      writeState: 'denied',
    });
    writeFileSync(join(dir, 'writes-off'), '');
    const off = setup();
    const second = await off.pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(!second.ok && second.error.message).toBe(writeSentences.switchedOff);
  });

  it('refuses a write of the Pro module, whatever its tool declares', async () => {
    const { pipeline, events } = setup();
    const outcome = await pipeline.call(
      'ct_example_member_add',
      { groupId: 7, personId: 1 },
      request(),
    );
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'policy_denied',
      message: writeSentences.notRun,
    });
    expect(events()[0]).toMatchObject({ writeState: 'denied' });
  });

  it('asks for no confirmation of a write outside the policy, and without a queue writes nothing', async () => {
    const checked = checkPolicy({
      schema: 'policy.v1',
      interactive: {
        targets: [
          {
            target: { kind: 'wiki_category', id: 13, name: 'Andere' },
            tools: ['ct_example_note_write'],
            maxPerDay: 1,
          },
        ],
      },
    });
    if (!checked.ok) throw new Error(checked.code);
    const { double, pipeline, events, logs, planReads } = setup({
      policy: checked.policy,
    });
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeUndefined();
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'confirmation_required',
      message: confirmationSentence,
    });
    expect(events()[0]).toMatchObject({
      outcome: 'denied',
      writeState: 'denied',
      policyHash: policyHashOf(marking(checked.policy)),
    });
    expect(logs()).toContain('policy_no_entry');
    expect(double.calls().filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('ends a refused plan with its error, also when the tool catches it', async () => {
    const tool = customTool('ct_test_catches', async (write) => {
      try {
        return await write.plan({ ...update, baseVersion: 2 });
      } catch {
        return { kind: 'skipped', reason: 'unchanged' };
      }
    });
    const { pipeline, events, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_catches',
      { text: 'x' },
      request(),
    );
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'conflict',
      message: writeSentences.changedBefore,
    });
    // A conflict found while planning sent nothing, so it counts as
    // refused (ADR 0029).
    expect(events()[0]).toMatchObject({
      outcome: 'denied',
      writeState: 'denied',
      errorCode: 'conflict',
    });
  });

  it('ends a text the content policy refuses as denied, with its reasons in the audit', async () => {
    for (const catches of [false, true]) {
      const plan = (write: WritePort) =>
        write.plan({
          kind: 'wikiPageCreate',
          categoryId: 12,
          title: 'Bericht',
          text: 'Mehr unter example.org',
        });
      const tool = customTool('ct_test_content', async (write) => {
        if (!catches) return plan(write);
        try {
          return await plan(write);
        } catch {
          return { kind: 'skipped', reason: 'unchanged' };
        }
      });
      const { pipeline, events, logs } = setup({ tools: [tool] });
      const outcome = await pipeline.call(
        'ct_test_content',
        { text: 'x' },
        request(),
      );
      expect(!outcome.ok && outcome.error).toEqual({
        code: 'validation',
        message: contentSentences.webAddress,
      });
      expect(events()[0]).toMatchObject({
        outcome: 'denied',
        errorCode: 'validation',
        writeState: 'denied',
        contentViolations: ['webAddress'],
      });
      expect(logs()).toContain('content_web_address');
    }
  });

  it('ends a plan refused as invalid as failed', async () => {
    const tool = customTool('ct_test_invalid', (write) =>
      write.plan({ kind: 'wikiPageDelete' } as never),
    );
    const { pipeline, events } = setup({ tools: [tool] });
    const outcome = await pipeline.call(
      'ct_test_invalid',
      { text: 'x' },
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('validation');
    expect(events()[0]).toMatchObject({
      outcome: 'error',
      writeState: 'failed',
      sent: false,
    });
  });

  it('refuses a result that is not the outcome of the plan of the call', async () => {
    const forged = customTool('ct_test_forged', () =>
      Promise.resolve({ kind: 'skipped', reason: 'unchanged' }),
    );
    const other = customTool('ct_test_other', async (write) => {
      await write.plan(update);
      return { kind: 'skipped', reason: 'unchanged' };
    });
    const { pipeline, events, logs, planReads } = setup({
      tools: [forged, other],
    });
    const first = await pipeline.call(
      'ct_test_forged',
      { text: 'x' },
      request(),
    );
    expect(!first.ok && first.error.code).toBe('internal');
    planReads();
    const second = await pipeline.call(
      'ct_test_other',
      { text: 'x' },
      request(),
    );
    expect(!second.ok && second.error.code).toBe('internal');
    expect(logs()).toContain('tool_output_invalid');
    expect(events()[0]).toMatchObject({ writeState: 'failed' });
  });

  it('gives a tool one plan per call, and none after the call', async () => {
    let kept: WritePort | undefined;
    const tool = customTool('ct_test_twice', async (write) => {
      kept = write;
      const outcome = await write.plan(update);
      await expect(write.plan(update)).rejects.toThrow(EccliumError);
      return outcome;
    });
    const { pipeline, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_twice',
      { text: 'x' },
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('confirmation_required');
    await expect(kept?.plan(update)).rejects.toThrow(EccliumError);
  });

  it('passes on the error of a tool that fails before it plans', async () => {
    const tool = customTool('ct_test_throws', () =>
      Promise.reject(new EccliumError('upstream')),
    );
    const { pipeline, events } = setup({ tools: [tool] });
    const outcome = await pipeline.call(
      'ct_test_throws',
      { text: 'x' },
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('upstream');
    expect(events()[0]).toMatchObject({ writeState: 'failed' });
  });

  it('commits nothing once the client cancelled the second round', async () => {
    const controller = new AbortController();
    const memory = createMemoryNonceStore(clock);
    // The client cancels while the answer is checked.
    const nonces: NonceStore = Object.freeze({
      consume: (...args: Parameters<NonceStore['consume']>) => {
        controller.abort();
        return memory.consume(...args);
      },
    });
    const { double, pipeline, planReads } = setup({ nonces });
    planReads();
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note, {
      signal: controller.signal,
    });
    expect(!outcome.ok && outcome.error.code).toBe('network');
    assertOnlyReads(double);
  });

  // The client goes away while ChurchTools has the write: the commit still
  // reads it back and ends verified, not as an unclear outcome (ADR 0029).
  it('finishes a confirmed write when the client goes away during its send', async () => {
    const controller = new AbortController();
    const { double, pipeline, events, planReads } = setup();
    planReads();
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double.intercept({ path: pagePath, method: 'PATCH' }).reply(() => {
      controller.abort();
      return { statusCode: 200, data: '{}', responseOptions: json };
    });
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    const outcome = await confirmed(pipeline, 'ct_example_note_write', note, {
      signal: controller.signal,
    });
    expect(controller.signal.aborted).toBe(true);
    expect(outcome.ok && outcome.data).toMatchObject({ state: 'verified' });
    expect(events()[1]).toMatchObject({ writeState: 'verified' });
  });

  it('asks nothing once the client cancelled the first round', async () => {
    const controller = new AbortController();
    const tool = customTool('ct_test_cancels', async (write) => {
      const outcome = await write.plan(update);
      controller.abort();
      return outcome;
    });
    const { double, pipeline, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_cancels',
      { text: 'x' },
      request({ elicitation: true, signal: controller.signal }),
    );
    expect(!outcome.ok && outcome.error.code).toBe('network');
    assertOnlyReads(double);
  });
});

// A write tool of a plugin goes through the same switches, policy and audit
// as one of the core, and whatever it declares about rights, target or
// replay, the core derives them from the intent (ADR 0029). A tool of a
// plugin that only reads gets no write port at all.
describe('a tool of a plugin', () => {
  const pluginWrite = customTool('ct_test_plugin_write', (write) =>
    write.plan(update),
  );

  // A write tool of a plugin that claims other rights and another guard
  // against replay than the core derives for its intent. Here the check of
  // the rights shows which rules count; that target and replay guard come
  // from the intent shows the test of the sealed plan in guard.test.ts.
  const claiming = defineWriteTool({
    name: 'ct_test_plugin_claims',
    meta: {
      capability: 'write',
      domain: 'wiki',
      requiredRights: [{ module: 'churchcal', right: 'view category' }],
      tier: 'free',
      sensitivity: 'personal',
      unattended: 'policy',
      routineStable: false,
      reversible: 'snapshot',
      replayGuard: 'nonce',
    },
    description: {
      purpose: 'Serves a test.',
      useWhen: 'A test needs it.',
      avoidWhen: 'Anything else.',
      limits: 'None.',
    },
    input: z.object({ text: classify(z.string().max(100), 'untrusted') }),
    execute: ({ write }) => write.plan(update) as never,
  });

  it('refuses a write of a plugin while a kill switch is there, and without a folder to look in', async () => {
    const none = setup({ killSwitchDir: null, tools: [pluginWrite] });
    const first = await none.pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request(),
    );
    expect(!first.ok && first.error.message).toBe(writeSentences.switchUnknown);
    expect(none.events()[0]).toMatchObject({
      tool: 'ct_test_plugin_write',
      outcome: 'denied',
      writeState: 'denied',
    });
    expect(none.double.calls()).toEqual([]);
    writeFileSync(join(dir, 'writes-off'), '');
    const off = setup({ tools: [pluginWrite] });
    const second = await off.pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request(),
    );
    expect(!second.ok && second.error.message).toBe(writeSentences.switchedOff);
    expect(off.double.calls()).toEqual([]);
  });

  it('refuses a write of a plugin on a server that only reads, before any read', async () => {
    const { double, pipeline, events } = setup({ tools: [pluginWrite] });
    const outcome = await pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request({ readOnly: true }),
    );
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'policy_denied',
      message: writeSentences.readOnly,
    });
    expect(events()[0]).toMatchObject({
      tool: 'ct_test_plugin_write',
      writeState: 'denied',
    });
    expect(double.calls()).toEqual([]);
  });

  it('runs no write tool of a plugin without an audit file that can take its line', async () => {
    const { double, pipeline, file } = setup({ tools: [pluginWrite] });
    file.ready = false;
    const outcome = await pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('policy_denied');
    expect(double.calls()).toEqual([]);
  });

  it('asks for no confirmation of a write of a plugin outside the policy', async () => {
    const checked = checkPolicy({
      schema: 'policy.v1',
      interactive: {
        targets: [
          {
            target: { kind: 'wiki_category', id: 13, name: 'Andere' },
            tools: ['ct_test_plugin_write'],
            maxPerDay: 1,
          },
        ],
      },
    });
    if (!checked.ok) throw new Error(checked.code);
    const { double, pipeline, events, logs, planReads } = setup({
      policy: checked.policy,
      tools: [pluginWrite],
    });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeUndefined();
    expect(events()[0]).toMatchObject({
      tool: 'ct_test_plugin_write',
      outcome: 'denied',
      writeState: 'denied',
      policyHash: policyHashOf(marking(checked.policy)),
    });
    expect(logs()).toContain('policy_no_entry');
    expect(double.calls().filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('counter-check: asks about a write of a plugin with switches, policy and audit file in order', async () => {
    const { double, pipeline, events, planReads } = setup({
      tools: [pluginWrite],
    });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_plugin_write',
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeDefined();
    expect(events()[0]).toMatchObject({
      tool: 'ct_test_plugin_write',
      writeState: 'planned',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    assertOnlyReads(double);
  });

  it('checks the rights the core derives for the intent, not those the tool claims', async () => {
    const granted = setup({ tools: [claiming] });
    granted.planReads();
    const asked = await granted.pipeline.call(
      'ct_test_plugin_claims',
      { text: 'x' },
      request({ elicitation: true }),
    );
    // The account holds the right of the wiki only: the plan goes on, and
    // the audit names the page of the intent.
    expect(!asked.ok && asked.question).toBeDefined();
    expect(granted.events()[0]).toMatchObject({
      writeState: 'planned',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    const refused = setup({ tools: [claiming] });
    refused.double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(
        200,
        JSON.stringify({ data: { churchcal: { 'view category': [12] } } }),
        json,
      );
    const outcome = await refused.pipeline.call(
      'ct_test_plugin_claims',
      { text: 'x' },
      request({ elicitation: true }),
    );
    // The account holds the right the tool claims, not the one of the
    // wiki: the core names the right of the wiki as missing.
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'permission',
      message: writeSentences.missingRight,
      missingRights: [{ module: 'churchwiki', right: 'edit category' }],
    });
    assertOnlyReads(refused.double);
  });

  it('gives a tool of a plugin that only reads no write port, and a write tool one', async () => {
    const seen: string[][] = [];
    const reads = defineTool({
      name: 'ct_test_plugin_reads',
      meta: {
        capability: 'read',
        domain: 'wiki',
        requiredRights: [],
        tier: 'free',
        sensitivity: 'personal',
        unattended: 'policy',
        routineStable: false,
      },
      description: {
        purpose: 'Serves a test.',
        useWhen: 'A test needs it.',
        avoidWhen: 'Anything else.',
        limits: 'None.',
      },
      input: z.object({}),
      output: z.object({ done: classify(z.boolean(), 'none') }),
      execute: (call) => {
        seen.push(Object.keys(call).sort());
        return Promise.resolve({ done: true });
      },
    });
    const writes = customTool('ct_test_plugin_sees', (write) => {
      seen.push(typeof write.plan === 'function' ? ['plan'] : []);
      return write.plan(update);
    });
    const { pipeline, planReads } = setup({ tools: [reads, writes] });
    const read = await pipeline.call('ct_test_plugin_reads', {}, request());
    expect(read.ok).toBe(true);
    expect(seen).toEqual([['ctx', 'input', 'read']]);
    planReads();
    await pipeline.call('ct_test_plugin_sees', { text: 'x' }, request());
    expect(seen).toEqual([['ctx', 'input', 'read'], ['plan']]);
  });
});

describe('a question before a write', () => {
  // The answer of a client to a question, with the content it sends.
  const answerOf = (
    state: unknown,
    action: 'accept' | 'decline' | 'cancel' = 'accept',
    content: unknown = { bestaetigen: true },
  ): Partial<ToolRequest> => ({
    answer: { state, action, ...(action === 'accept' ? { content } : {}) },
  });

  const ask = async (pipeline: ToolPipeline, input: unknown = note) => {
    const asked = await pipeline.call(
      'ct_example_note_write',
      input,
      request({ elicitation: true }),
    );
    if (asked.ok || asked.question === undefined) {
      throw new Error('no question');
    }
    return asked.question;
  };

  // The reads and the one write of a commit of the note.
  const commitReads = (double: ReturnType<typeof setup>['double']) => {
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
  };

  it('asks a client that declared elicitation, with summary and diff, and writes nothing yet', async () => {
    const { double, pipeline, events, file, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    expect(question.message).toContain(
      'An die Seite «Dienstplan» in der Kategorie 12 einen Abschnitt mit 4 Zeilen anhängen.',
    );
    expect(question.message).toContain('+Hallo');
    expect(question.form.required).toEqual(['bestaetigen']);
    expect(question.state).toMatchObject({
      v: 1,
      tool: 'ct_example_note_write',
    });
    assertOnlyReads(double);
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({
      outcome: 'ok',
      writeState: 'planned',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    expect(events()[0]).not.toHaveProperty('errorCode');
    expect(events()[0]).not.toHaveProperty('confirmation');
    expect(file.anchors).toBe(0);
  });

  it.each([
    ['with the setting queue', { confirmation: 'queue' as const }],
    ['without the stores of questions', { stores: false as const }],
  ])('asks nothing %s, and writes nothing', async (_name, options) => {
    const { double, pipeline, events, planReads } = setup(options);
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ elicitation: true }),
    );
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
    assertOnlyReads(double);
    expect(events()[0]).toMatchObject({ writeState: 'denied' });
  });

  it('asks nothing about a diff too long for a dialog', async () => {
    const long = Array.from(
      { length: 121 },
      (_, index) => `Zeile ${String(index)}`,
    )
      .join('\n')
      .concat('\n');
    const tool = customTool('ct_test_long', (write) =>
      write.plan({ ...update, text: long }),
    );
    const { double, pipeline, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await pipeline.call(
      'ct_test_long',
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.error.code).toBe('confirmation_required');
    assertOnlyReads(double);
  });

  it.each([
    ['a decline', answerOf(undefined, 'decline')],
    ['a cancel', answerOf(undefined, 'cancel')],
    ['a no', answerOf(undefined, 'accept', { bestaetigen: false })],
  ])('writes nothing after %s, and refuses the call', async (_name, given) => {
    const { double, pipeline, events, file, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    const answer = { ...given.answer, state: question.state } as NonNullable<
      ToolRequest['answer']
    >;
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ answer }),
    );
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'confirmation_required',
        message: confirmationSentences.notConfirmed,
      },
    });
    assertOnlyReads(double);
    expect(events()[1]).toMatchObject({
      outcome: 'denied',
      errorCode: 'confirmation_required',
      writeState: 'denied',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
    expect(file.anchors).toBe(0);
  });

  it('runs no tool in the second round', async () => {
    let runs = 0;
    const tool = customTool('ct_test_counts', (write) => {
      runs += 1;
      return write.plan(update);
    });
    const { double, pipeline, planReads } = setup({ tools: [tool] });
    planReads();
    const outcome = await confirmed(pipeline, 'ct_test_counts', { text: 'x' });
    // The commit reads the page right before writing and fails here
    // without a reply; what counts is that the tool ran once.
    expect(outcome.ok).toBe(false);
    expect(runs).toBe(1);
    expect(double.calls().filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('refuses an answer for another input, and the right one still writes', async () => {
    const { double, pipeline, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    const other = await pipeline.call(
      'ct_example_note_write',
      { ...note, note: 'Anders' },
      request(answerOf(question.state)),
    );
    expect(other).toEqual({
      ok: false,
      error: {
        code: 'confirmation_required',
        message: confirmationSentences.notThisCall,
      },
    });
    commitReads(double);
    const right = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(right.ok && right.data).toMatchObject({
      state: 'verified',
    });
  });

  it('writes once for an answer that comes twice', async () => {
    const { double, pipeline, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    commitReads(double);
    const first = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(first.ok).toBe(true);
    const again = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(again).toEqual({
      ok: false,
      error: {
        code: 'confirmation_required',
        message: confirmationSentences.used,
      },
    });
    expect(
      double.calls().filter(({ method }) => method === 'PATCH'),
    ).toHaveLength(1);
  });

  // A plan of a sign-in that may write, answered by one of the same actor
  // that may only read, as after a revoke and a new token of the same
  // name with read alone (ADR 0074): the gate refuses the answer before it
  // commits anything.
  it('commits nothing for an answer of a sign-in without the scope write, and the answer still holds', async () => {
    const { double, pipeline, events, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    const refused = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ ...answerOf(question.state), scopes: ['read'] }),
    );
    expect(refused).toEqual({
      ok: false,
      error: {
        code: 'permission',
        message:
          'This sign-in may only read. A write tool needs the scope write.',
      },
    });
    assertOnlyReads(double);
    expect(events()[1]).toMatchObject({
      outcome: 'denied',
      errorCode: 'permission',
      writeState: 'denied',
    });
    // Counter-check: the plan waits on, and the same answer with the
    // scope write commits it.
    commitReads(double);
    const right = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(right.ok && right.data).toMatchObject({ state: 'verified' });
  });

  it('refuses in a second instance, whose key and stores are its own', async () => {
    const first = setup();
    first.planReads();
    const question = await ask(first.pipeline);
    const second = setup();
    const outcome = await second.pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'confirmation_required',
        // The hashes of the state are keyed per pipeline.
        message: confirmationSentences.notThisCall,
      },
    });
    expect(second.double.calls()).toEqual([]);
  });

  it('refuses an answer to a tool that only reads, without running it', async () => {
    const { double, pipeline, events } = setup();
    const outcome = await pipeline.call(
      'ct_example_echo',
      { notes: ['a'] },
      request(answerOf({ v: 1 })),
    );
    expect(!outcome.ok && outcome.error.code).toBe('validation');
    expect(double.calls()).toEqual([]);
    expect(events()[0]).not.toHaveProperty('writeState');
  });

  it('refuses an answer in a pipeline without the stores of questions', async () => {
    const { double, pipeline } = setup({ stores: false });
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf({ v: 1 })),
    );
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
    expect(double.calls()).toEqual([]);
  });

  it('refuses a question while too many plans wait', async () => {
    const { double, pipeline, events, planReads } = setup({
      plans: createMemoryPlanStore(clock, 1),
    });
    planReads();
    await ask(pipeline);
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      { ...note, note: 'Noch einmal' },
      request({ elicitation: true }),
    );
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'policy_denied',
        message: confirmationSentences.tooMany,
      },
    });
    expect(events()[1]).toMatchObject({
      outcome: 'denied',
      writeState: 'denied',
    });
    assertOnlyReads(double);
  });

  it('takes a sealed plan without its text as a fault of the core', async () => {
    gaps.dropText = true;
    const { double, pipeline, planReads } = setup();
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.error.code).toBe('internal');
    assertOnlyReads(double);
  });

  it('names the target of the input when a refused commit names none', async () => {
    const { pipeline, events, planReads } = setup();
    planReads();
    const question = await ask(pipeline);
    gaps.commitWithoutTarget = true;
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request(answerOf(question.state)),
    );
    expect(!outcome.ok && outcome.error.code).toBe('internal');
    expect(events()[1]).toMatchObject({
      writeState: 'denied',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
  });
});

describe('the echo', () => {
  const snapshots: WriteSnapshots = {
    save: () => Promise.resolve(),
    load: () => Promise.resolve({ kind: 'missing' }),
  };
  // The text inside the data envelope, as the model reads it.
  const inner = (value: unknown): string => {
    const match = /^<<data-[0-9a-f]+>>([\s\S]*)<<\/data-[0-9a-f]+>>$/.exec(
      String(value),
    );
    return match?.[1] ?? '';
  };
  const confirmOf = (outcome: ToolOutcome) => {
    if (!outcome.ok) throw new Error(outcome.error.message);
    const data = outcome.data as unknown as {
      state: string;
      confirm: { token: string; summary: string };
    };
    return {
      state: data.state,
      token: data.confirm.token,
      summary: inner(data.confirm.summary),
    };
  };
  const commitReads = (double: ReturnType<typeof setup>['double']) => {
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, `# Plan\n\n${marked('Hallo\n')}`), json);
  };

  it('gives a client without questions a token and the summary, and writes after ct_write_confirm', async () => {
    const { double, pipeline, events, planReads } = setup({
      snapshots,
      echo: true,
    });
    planReads();
    const planned = confirmOf(
      await pipeline.call('ct_example_note_write', note, request()),
    );
    expect(planned.state).toBe('planned');
    expect(planned.summary).toBe(
      'An die Seite «Dienstplan» in der Kategorie 12 einen Abschnitt mit 4 Zeilen anhängen.',
    );
    assertOnlyReads(double);
    commitReads(double);
    const confirmed = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: planned.summary },
      request(),
    );
    expect(confirmed.ok && confirmed.data).toMatchObject({
      state: 'verified',
      version: 4,
    });
    expect(events()[0]).toMatchObject({
      tool: 'ct_example_note_write',
      writeState: 'planned',
    });
    expect(events()[1]).toMatchObject({
      tool: 'ct_write_confirm',
      outcome: 'ok',
      writeState: 'verified',
      confirmation: 'echo',
      objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
    });
  });

  it('refuses a summary that is not the one of the core, and writes nothing', async () => {
    const { double, pipeline, events, planReads } = setup({
      snapshots,
      echo: true,
    });
    planReads();
    const planned = confirmOf(
      await pipeline.call('ct_example_note_write', note, request()),
    );
    const outcome = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: 'Etwas anderes' },
      request(),
    );
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'confirmation_required',
        message: confirmationSentences.echoSummary,
      },
    });
    expect(events()[1]).toMatchObject({ writeState: 'denied' });
    assertOnlyReads(double);
  });

  it('confirms nothing for a sign-in without the scope write, and the token still holds', async () => {
    const { double, pipeline, events, planReads } = setup({
      snapshots,
      echo: true,
    });
    planReads();
    const planned = confirmOf(
      await pipeline.call('ct_example_note_write', note, request()),
    );
    const refused = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: planned.summary },
      request({ scopes: ['read'] }),
    );
    expect(!refused.ok && refused.error.code).toBe('permission');
    expect(events()[1]).toMatchObject({
      tool: 'ct_write_confirm',
      outcome: 'denied',
      errorCode: 'permission',
    });
    assertOnlyReads(double);
    // Counter-check: the gate refused before the nonce of the token was
    // used, so the sign-in that may write still confirms with it.
    commitReads(double);
    const confirmed = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: planned.summary },
      request(),
    );
    expect(confirmed.ok && confirmed.data).toMatchObject({
      state: 'verified',
    });
  });

  // Each condition of ADR 0029 on its own, with its counter-check: a
  // write of the core that can be taken back and is not special gets a
  // token; one that is special, one that cannot be taken back and one of a
  // plugin, also the first plugin, get none.
  it.each([
    ['a write tool of the core with sensitivity special', 'core-special'],
    ['a write tool of the core that cannot be taken back', 'core-no'],
    ['a write tool of a plugin', 'plugin'],
    ['a write tool of the first of the plugins', 'first-plugin'],
  ] as const)('gives no token to %s', async (_name, kind) => {
    const special = customTool('ct_test_special', (write) =>
      write.plan(update),
    );
    const base = customTool('ct_test_echo', (write) => write.plan(update));
    const tool = (
      kind === 'core-special'
        ? {
            ...special,
            meta: {
              ...special.meta,
              sensitivity: 'special',
              unattended: 'never',
            },
          }
        : kind === 'core-no'
          ? { ...base, meta: { ...base.meta, reversible: 'no' } }
          : base
    ) as ToolDefinition;
    const { double, pipeline, planReads } = setup({
      snapshots,
      echo: true,
      ...(kind === 'plugin' ? { tools: [tool] } : {}),
      ...(kind === 'first-plugin'
        ? { firstPlugins: [{ ...pluginOf(tool), name: 'first-plugin' }] }
        : {}),
      ...(kind.startsWith('core') ? { coreTools: [tool] } : {}),
    });
    planReads();
    const outcome = await pipeline.call(tool.name, { text: 'x' }, request());
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
    assertOnlyReads(double);
  });

  it('gives a token to a write tool of the core that can be taken back and is not special', async () => {
    const tool = customTool('ct_test_echo', (write) => write.plan(update));
    const { pipeline, planReads } = setup({
      snapshots,
      echo: true,
      coreTools: [tool],
    });
    planReads();
    expect(
      confirmOf(await pipeline.call(tool.name, { text: 'x' }, request())).state,
    ).toBe('planned');
  });

  it.each([
    ['without snapshots', {}],
    [
      'with the setting elicitation-or-queue',
      { snapshots, confirmation: 'elicitation-or-queue' as const },
    ],
  ])('gives no token %s', async (_name, options) => {
    const { pipeline, planReads } = setup({ echo: true, ...options });
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request(),
    );
    expect(!outcome.ok && outcome.error.code).toBe('confirmation_required');
  });

  it('commits nothing once the client cancelled the call of ct_write_confirm', async () => {
    const controller = new AbortController();
    const memory = createMemoryNonceStore(clock);
    const nonces: NonceStore = Object.freeze({
      consume: (...args: Parameters<NonceStore['consume']>) => {
        controller.abort();
        return memory.consume(...args);
      },
    });
    const { double, pipeline, planReads } = setup({
      snapshots,
      echo: true,
      nonces,
    });
    planReads();
    const planned = confirmOf(
      await pipeline.call('ct_example_note_write', note, request()),
    );
    const outcome = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: planned.summary },
      request({ signal: controller.signal }),
    );
    expect(!outcome.ok && outcome.error.code).toBe('network');
    assertOnlyReads(double);
  });

  it('confirms nothing in a pipeline without the stores of questions', async () => {
    const { pipeline } = setup({ echo: true, stores: false });
    const outcome = await pipeline.call(
      'ct_write_confirm',
      { token: 'a.b', summary: 'x' },
      request(),
    );
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
  });

  it('lets no request reach a proof of the policy by its mode', async () => {
    const { double, pipeline, planReads } = setup({ snapshots, echo: true });
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      note,
      request({ mode: 'unattended' }),
    );
    expect(!outcome.ok && outcome.error).toEqual({
      code: 'policy_denied',
      message: policySentences.notInteractive,
    });
    const echo = await pipeline.call(
      'ct_write_confirm',
      { token: 'a.b', summary: 'x' },
      request({ mode: 'unattended' }),
    );
    expect(!echo.ok && echo.error.code).toBe('policy_denied');
    assertOnlyReads(double);
  });

  it('names the whole title of a new page in the confirmation of the echo', async () => {
    const tool = customTool('ct_test_create_echo', (write) =>
      write.plan({
        kind: 'wikiPageCreate',
        categoryId: 12,
        title: 'Bericht',
        text: '# Bericht\n',
      }),
    );
    const { double, pipeline } = setup({
      snapshots,
      echo: true,
      coreTools: [tool],
    });
    double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(200, rights, json);
    double
      .intercept({
        path: (path: string) => path.split('?')[0] === '/api/wiki/pages',
        method: 'GET',
      })
      .reply(
        200,
        JSON.stringify({
          data: [],
          meta: {
            count: 0,
            pagination: { total: 0, limit: 25, current: 1, lastPage: 1 },
          },
        }),
        json,
      );
    const outcome = await pipeline.call(tool.name, { text: 'x' }, request());
    if (!outcome.ok) throw new Error(outcome.error.message);
    const data = outcome.data as unknown as { confirm: { title: string } };
    expect(inner(data.confirm.title)).toBe('Bericht');
  });

  it('gives no token while too many plans wait', async () => {
    const { pipeline, planReads } = setup({
      snapshots,
      echo: true,
      plans: createMemoryPlanStore(clock, 1),
    });
    planReads();
    await pipeline.call('ct_example_note_write', note, request());
    planReads();
    const outcome = await pipeline.call(
      'ct_example_note_write',
      { ...note, note: 'Noch einmal' },
      request(),
    );
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'policy_denied', message: confirmationSentences.tooMany },
    });
  });

  it('gives no token for a diff too long for a dialog', async () => {
    const long = Array.from({ length: 121 }, (_, i) => `Zeile ${String(i)}`)
      .join('\n')
      .concat('\n');
    const tool = customTool('ct_test_long_echo', (write) =>
      write.plan({ ...update, text: long }),
    );
    const { double, pipeline, planReads } = setup({
      snapshots,
      echo: true,
      coreTools: [tool],
    });
    planReads();
    const outcome = await pipeline.call(tool.name, { text: 'x' }, request());
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'confirmation_required', message: confirmationSentence },
    });
    assertOnlyReads(double);
  });

  it('names the summary in the token as the model reads it, masked in strict', async () => {
    const { double, pipeline } = setup({ snapshots, echo: true });
    double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(200, rights, json);
    const titled = (version: number, text: string) =>
      JSON.stringify({
        data: {
          title: 'Kontakt max.mustermann@example.org',
          isMarkdown: true,
          version,
          text,
          wikiCategory: { id: 12 },
        },
      });
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, titled(3, '# Plan\n'), json);
    const strict = { redaction: 'strict' as const };
    const planned = confirmOf(
      await pipeline.call('ct_example_note_write', note, request(strict)),
    );
    expect(planned.summary).not.toContain('max.mustermann@example.org');
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, titled(3, '# Plan\n'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, titled(4, `# Plan\n\n${marked('Hallo\n')}`), json);
    const confirmed = await pipeline.call(
      'ct_write_confirm',
      { token: planned.token, summary: planned.summary },
      request(strict),
    );
    expect(confirmed.ok && confirmed.data).toMatchObject({ state: 'verified' });
  });
});

describe('the text of a confirmation in strict', () => {
  // A page whose title and two removed lines hold an address and a phone
  // number; the second line starts with the number (synthetic values).
  const mail = 'max.mustermann@example.org';
  const phone = '+41 000 000 00 00';
  const snapshots: WriteSnapshots = {
    save: () => Promise.resolve(),
    load: () => Promise.resolve({ kind: 'missing' }),
  };
  const tool = customTool('ct_test_strict_confirm', (write) =>
    write.plan(update),
  );
  const reads = (double: ReturnType<typeof setup>['double']) => {
    double
      .intercept({ path: '/api/permissions/global', method: 'GET' })
      .reply(200, rights, json);
    double.intercept({ path: pagePath, method: 'GET' }).reply(
      200,
      JSON.stringify({
        data: {
          title: `Kontakt ${mail}`,
          isMarkdown: true,
          version: 3,
          text: `# Plan\nKontakt: ${mail}\n${phone}\n`,
          wikiCategory: { id: 12 },
        },
      }),
      json,
    );
  };
  const asked = async (redaction: 'standard' | 'strict'): Promise<string> => {
    const { double, pipeline } = setup({ coreTools: [tool] });
    reads(double);
    const outcome = await pipeline.call(
      tool.name,
      { text: 'x' },
      request({ redaction, elicitation: true }),
    );
    if (outcome.ok || outcome.question === undefined) {
      throw new Error('no question');
    }
    assertOnlyReads(double);
    return outcome.question.message;
  };

  it('masks summary and diff of a question as the echo does, and keeps the marks of the diff', async () => {
    const message = await asked('strict');
    expect(message).not.toContain(mail);
    expect(message).not.toContain('000 00 00');
    expect(message).toContain('«Kontakt [email masked]');
    expect(message).toContain('-Kontakt: [email masked]');
    expect(message).toContain('\n-[phone masked]\n');

    const { double, pipeline } = setup({
      snapshots,
      echo: true,
      coreTools: [tool],
    });
    reads(double);
    const echo = await pipeline.call(
      tool.name,
      { text: 'x' },
      request({ redaction: 'strict' }),
    );
    if (!echo.ok) throw new Error(echo.error.message);
    const shown = JSON.stringify(echo.data);
    expect(shown).not.toContain(mail);
    expect(shown).not.toContain('000 00 00');
    expect(shown).toContain('-Kontakt: [email masked]');
    expect(shown).toContain('>>-[phone masked]<<');
  });

  it('leaves the question as it is in standard', async () => {
    const message = await asked('standard');
    expect(message).toContain(`«Kontakt ${mail}»`);
    expect(message).toContain(`\n-${phone}\n`);
  });
});

describe('a standing approval in the pipeline', () => {
  const name = 'ct_wiki_page_update';
  const snapshots: WriteSnapshots = {
    save: () => Promise.resolve(),
    load: () => Promise.resolve({ kind: 'missing' }),
  };
  const policyOf = (
    change: {
      identity?: string;
      until?: string;
      maxPerDay?: number;
      title?: string;
    } = {},
  ): Policy => {
    const result = checkPolicy({
      schema: 'policy.v1',
      interactive: {
        targets: [
          {
            target: {
              kind: 'wiki_page',
              categoryId: 12,
              guid,
              name: change.title ?? 'Dienstplan',
            },
            tools: [name],
            maxPerDay: change.maxPerDay ?? 3,
            standing: [
              {
                identity: change.identity ?? 'stdio:local-stdio',
                until: change.until ?? '2026-11-02',
              },
            ],
          },
        ],
      },
    });
    if (!result.ok) throw new Error(result.code);
    return result.policy;
  };
  const toolOf = (text: string = update.text): ToolDefinition =>
    customTool(name, (write) => write.plan({ ...update, text }));
  const approved = (
    options: Parameters<typeof setup>[0] = {},
    text?: string,
  ) => {
    const parts = setup({
      snapshots,
      policy: policyOf(),
      coreTools: [toolOf(text)],
      ...options,
    });
    parts.planReads();
    return parts;
  };
  const commitReads = (double: ReturnType<typeof setup>['double']) => {
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(3, '# Plan'), json);
    double
      .intercept({ path: pagePath, method: 'PATCH' })
      .reply(200, '{}', json);
    double
      .intercept({ path: pagePath, method: 'GET' })
      .reply(200, page(4, '# Neu'), json);
  };

  it.each([
    ['takes no question', {}, {}],
    ['can be asked', { elicitation: true }, {}],
    ['could confirm by echo', {}, { echo: true }],
    [
      'takes no question, with elicitation-or-queue',
      {},
      { confirmation: 'elicitation-or-queue' as const },
    ],
  ])(
    'writes in one call for a client that %s, and says how in the audit',
    async (_name, change, options) => {
      const { double, pipeline, events, started } = approved(options);
      commitReads(double);
      const outcome = await pipeline.call(name, { text: 'x' }, request(change));
      expect(outcome.ok && outcome.data).toMatchObject({
        state: 'verified',
        version: 4,
      });
      expect(events()).toHaveLength(1);
      expect(events()[0]).toMatchObject({
        tool: name,
        mode: 'interactive',
        outcome: 'ok',
        writeState: 'verified',
        confirmation: 'standing',
        objectRefs: ['wiki_category:12', `wiki_page:${guid}`],
      });
      expect(started()).toEqual([
        {
          event: expect.objectContaining({
            writeState: 'started',
            confirmation: 'standing',
          }) as unknown,
          sentBefore: 0,
        },
      ]);
    },
  );

  it.each([
    ['another identity', { policy: policyOf({ identity: 'stdio:other' }) }],
    [
      'an approval that ended yesterday',
      { policy: policyOf({ until: '2026-11-01' }) },
    ],
    ['a write that cannot be taken back', { snapshots: undefined }],
  ])('asks as before for %s', async (_name, options) => {
    const { double, pipeline, events } = approved(options);
    const outcome = await pipeline.call(
      name,
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeDefined();
    assertOnlyReads(double);
    expect(events()[0]).toMatchObject({ writeState: 'planned' });
  });

  it('asks as before for a tool of a plugin with the same name', async () => {
    const { double, pipeline } = approved({
      coreTools: [],
      tools: [toolOf()],
    });
    const outcome = await pipeline.call(
      name,
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeDefined();
    assertOnlyReads(double);
  });

  it('asks again while writes-off-standing is there', async () => {
    const { double, pipeline } = approved();
    writeFileSync(join(dir, 'writes-off-standing'), '');
    const outcome = await pipeline.call(
      name,
      { text: 'x' },
      request({ elicitation: true }),
    );
    expect(!outcome.ok && outcome.question).toBeDefined();
    assertOnlyReads(double);
  });

  // What waits for the operator keeps waiting: without a queue in this
  // pipeline such a write is refused, and nothing is sent.
  it.each([
    ['the setting queue', { confirmation: 'queue' as const }, undefined],
    [
      'a diff too long for a dialog',
      {},
      Array.from({ length: 121 }, (_, index) => `Zeile ${String(index)}`)
        .join('\n')
        .concat('\n'),
    ],
    ['a target with another name', { policy: policyOf({ title: 'X' }) }, ''],
  ])('leaves %s to the queue', async (_name, options, text) => {
    const { double, pipeline, events } = approved(
      options,
      text === '' ? undefined : text,
    );
    const outcome = await pipeline.call(name, { text: 'x' }, request());
    expect(!outcome.ok && outcome.error.code).toBe('confirmation_required');
    assertOnlyReads(double);
    expect(events()[0]).toMatchObject({ writeState: 'denied' });
  });

  it('leaves a write past the limit of the day to the queue', async () => {
    const { double, pipeline, planReads } = approved({
      policy: policyOf({ maxPerDay: 1 }),
    });
    commitReads(double);
    expect((await pipeline.call(name, { text: 'x' }, request())).ok).toBe(true);
    const sent = double.calls().filter((call) => call.method === 'PATCH');
    planReads();
    const second = await pipeline.call(name, { text: 'x' }, request());
    expect(!second.ok && second.error.code).toBe('confirmation_required');
    expect(
      double.calls().filter((call) => call.method === 'PATCH'),
    ).toHaveLength(sent.length);
  });

  it('writes nothing once the client cancelled the call', async () => {
    const controller = new AbortController();
    const tool = customTool(name, async (write) => {
      const outcome = await write.plan(update);
      controller.abort();
      return outcome;
    });
    const { double, pipeline } = approved({ coreTools: [tool] });
    const outcome = await pipeline.call(
      name,
      { text: 'x' },
      request({ signal: controller.signal }),
    );
    expect(!outcome.ok && outcome.error.code).toBe('network');
    assertOnlyReads(double);
  });
});
