import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '@ecclium/mcp-churchtools-core';
import {
  classify,
  defineWriteTool,
  type IsoDate,
  type Plugin,
  type PluginHost,
  refersTo,
  type TenantAssignment,
  type TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  assertOnlyReads,
  createChurchToolsDouble,
  createMemoryApprovalQueue,
  createMemoryDayKeys,
  createMemoryQuotaStore,
  doubleOrigin,
  examplePlugin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createAuditSink } from '../audit/index.js';
import { createFileKeyProvider } from '../keys/file-provider.js';
import { checkPolicy } from '../policy/check.js';
import { createQueueKeeper } from '../queue/index.js';
import { createToolCatalog } from '../registry/index.js';
import { createMemoryNonceStore } from '../write/nonce-store.js';
import { createMemoryPlanStore } from '../write/plan-store.js';
import { createRunWrites } from '../write/run-writes.js';
import {
  createToolPipeline,
  type RunAppointmentRequest,
  type RunWriteRequest,
} from './pipeline.js';
import { maxRunWriteRequests } from './run-write.js';

// A new appointment of a run of a routine through the whole pipeline (ADR
// 0084). ChurchTools is the double, which keeps the appointments of
// calendar 8 as state, so that a second run meets what the first wrote.

const loaded = loadConfig({
  environment: {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN: makeCanary('token').value,
  },
  transport: 'stdio',
});
if (!loaded.ok) throw new Error('the configuration of the test is invalid');
const token = loaded.config.churchtoolsToken;

const now = Date.UTC(2026, 10, 10, 6, 0, 0);
const day = '2026-11-10' as IsoDate;
const clock = Object.freeze({ now: Object.freeze(() => now) });
const json = {
  headers: {
    'content-type': 'application/json',
    date: new Date(now).toUTCString(),
  },
};
const routine = 'redaktionsschluss';
const toolName = 'ct_test_run_appointment';
const runId = '00000000-0000-4000-8000-0000000000a1';
const runner = {
  tenantId: 'default',
  actor: { kind: 'runner', id: `runner:${routine}` },
} as unknown as TenantAssignment;
const operator = {
  tenantId: 'default',
  actor: { kind: 'user', id: 'stdio:local-stdio' },
} as unknown as TenantAssignment;
const ctxOf = {
  tenantId: 'default',
  instance: doubleOrigin,
  actor: { kind: 'runner', id: `runner:${routine}` },
} as unknown as TenantContext;

const time = () => classify(z.string().max(20), 'none');
const corePlugin: Plugin = {
  name: examplePlugin.name,
  version: examplePlugin.version,
  register(host: PluginHost): undefined {
    examplePlugin.register(host);
    host.addTool(
      defineWriteTool({
        name: toolName,
        meta: {
          capability: 'write',
          domain: 'appointments',
          requiredRights: [
            { module: 'churchcal', right: 'edit category' },
            { module: 'churchcal', right: 'view category' },
          ],
          tier: 'free',
          sensitivity: 'personal',
          unattended: 'policy',
          routineStable: true,
          reversible: 'snapshot',
          replayGuard: 'nonce',
        },
        description: {
          purpose: 'Serves a test.',
          useWhen: 'A test needs it.',
          avoidWhen: 'Anything else.',
          limits: 'None.',
        },
        input: z.strictObject({
          calendarId: refersTo(z.number().int().positive(), 'calendar'),
          title: classify(z.string().max(255), 'untrusted'),
          startDate: time(),
          endDate: time(),
          description: classify(z.string().max(2000), 'untrusted').optional(),
        }),
        execute: ({ input: { description, ...input }, write }) =>
          write.plan({
            kind: 'appointmentCreate',
            ...input,
            ...(description === undefined ? {} : { description }),
          }),
      }),
    );
    return undefined;
  },
};

interface Stored {
  readonly id: number;
  readonly title: string;
  readonly description: string | null;
  readonly startDate: string;
  readonly endDate: string;
}

let dir: string;
const open: { close(): Promise<void> }[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecclium-pipeline-run-appointment-'));
});

afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  await Promise.all(open.splice(0).map((item) => item.close()));
});

const setup = (entry: Record<string, unknown> = {}) => {
  const double = createChurchToolsDouble({ token });
  open.push(double);
  const stored: Stored[] = [];
  const answer = (data: unknown, statusCode = 200) => ({
    statusCode,
    data: JSON.stringify({ data }),
    responseOptions: json,
  });
  const full = (item: Stored) => ({
    ...item,
    version: 0,
    calendar: { id: 8 },
    subtitle: null,
    allDay: false,
    isInternal: false,
    repeatId: 0,
    additionals: [],
    exceptions: [],
    address: null,
    link: null,
    image: null,
    signup: null,
    onBehalfOfPid: null,
    meta: { createdPerson: { id: 41 } },
  });
  const at = (test: (path: string) => boolean) => (path: string) =>
    test(path.split('?')[0] ?? '');
  double
    .intercept({ path: '/api/permissions/global', method: 'GET' })
    .reply(() =>
      answer({
        churchcal: { 'edit category': [8], 'view category': [8] },
      }),
    )
    .persist();
  double
    .intercept({ path: '/api/calendars', method: 'GET' })
    .reply(() =>
      answer([{ id: 8, name: 'Redaktion', isPublic: false, isPrivate: false }]),
    )
    .persist();
  double
    .intercept({
      path: at((path) => path === '/api/calendars/appointments'),
      method: 'GET',
    })
    .reply(() =>
      answer(
        stored.map((item) => ({
          appointment: {
            base: full(item),
            calculated: { startDate: item.startDate, endDate: item.endDate },
          },
        })),
      ),
    )
    .persist();
  double
    .intercept({ path: '/api/calendars/8/appointments', method: 'POST' })
    .reply((opts) => {
      const { title, description, startDate, endDate } = JSON.parse(
        typeof opts.body === 'string'
          ? opts.body
          : Buffer.from(opts.body as unknown as Uint8Array).toString('utf8'),
      ) as Omit<Stored, 'id'>;
      const item = {
        id: 21 + stored.length,
        title,
        description,
        startDate,
        endDate,
      };
      stored.push(item);
      return answer(full(item), 201);
    })
    .persist();
  double
    .intercept({
      path: at((path) => /^\/api\/calendars\/8\/appointments\/\d+$/.test(path)),
      method: 'GET',
    })
    .reply((opts) => {
      const id = Number(opts.path.split('?')[0]?.split('/').at(-1));
      const item = stored.find((one) => one.id === id);
      return item === undefined
        ? answer(null, 404)
        : answer({
            appointment: full(item),
            additionalInfos: [],
            calculatedDates: {},
          });
    })
    .persist();
  const checked = checkPolicy({
    schema: 'policy.v1',
    unattended: [
      {
        routine,
        credential: 'termine',
        target: { kind: 'calendar', id: 8, name: 'Redaktion' },
        tools: [toolName],
        maxPerRun: 1,
        maxPerDay: 2,
        ...entry,
      },
    ],
  });
  if (!checked.ok) throw new Error(checked.code);
  const catalog = createToolCatalog({
    core: corePlugin,
    plugins: [],
    readOnly: false,
    toolsets: new Set(['wiki', 'calendars'] as const),
  });
  const auditLines: string[] = [];
  const quota = createMemoryQuotaStore();
  const keeper = createQueueKeeper({
    keys: createFileKeyProvider({ dayKeys: createMemoryDayKeys() }),
    store: createMemoryApprovalQueue(),
    clock,
  });
  const pipeline = createToolPipeline({
    policy: checked.policy,
    catalog,
    audit: createAuditSink({
      writer: { write: () => true },
      file: {
        write: (line: string) => {
          auditLines.push(line);
          return true;
        },
        ready: () => true,
        sync: () => true,
        anchor: () => undefined,
      },
      clock,
      isKnownTool: catalog.has,
    }),
    quota,
    transport: double.transport,
    origin: doubleOrigin,
    requestsPerMinute: 6000,
    clock,
    logging: { writer: { write: () => true }, minLevel: 'debug' },
    killSwitchDir: dir,
    plans: createMemoryPlanStore(clock),
    nonces: createMemoryNonceStore(clock),
    queue: keeper,
    snapshots: {
      save: () => Promise.resolve(),
      load: () => Promise.resolve({ kind: 'missing' } as const),
    },
  });
  return {
    double,
    stored,
    pipeline,
    keeper,
    events: () =>
      auditLines.map((line) => JSON.parse(line) as Record<string, unknown>),
    dayCount: () =>
      quota.read(ctxOf, `write:${toolName}:calendar:8` as never, day),
  };
};

const appointment = {
  calendarId: 8,
  title: 'Redaktionsschluss Gemeindebrief Dezember 2026',
  startDate: '2026-11-20T11:00:00Z',
  endDate: '2026-11-20T11:30:00Z',
  description: 'Texte bitte bis dann abgeben.',
};

const requestOf = (
  extra: Partial<RunAppointmentRequest> = {},
): RunAppointmentRequest => ({
  assignment: runner,
  features: [],
  signal: new AbortController().signal,
  run: { runId, routineId: routine },
  readOnly: false,
  tool: toolName,
  period: '2026-12',
  appointment,
  accountTools: [toolName],
  runWrites: createRunWrites(),
  ...extra,
});

describe('a new appointment of a run', () => {
  it('is written with the proof of the policy, and a second run of the period adds none', async () => {
    const { pipeline, stored, events, dayCount } = setup();
    expect(await pipeline.writeForRun(requestOf())).toEqual({
      ok: true,
      state: 'verified',
      target: { kind: 'appointment', key: '8/21' },
      version: 0,
      undoId: expect.any(String) as unknown,
    });
    expect(stored).toEqual([
      {
        id: 21,
        title: appointment.title,
        description: appointment.description,
        startDate: appointment.startDate,
        endDate: appointment.endDate,
      },
    ]);
    expect(events().at(-1)).toMatchObject({
      tool: toolName,
      writeState: 'verified',
      confirmation: 'policy',
      runId,
    });
    expect(await dayCount()).toBe(1);
    expect(await pipeline.writeForRun(requestOf())).toMatchObject({
      ok: true,
      state: 'skipped',
    });
    expect(stored).toHaveLength(1);
    expect(await dayCount()).toBe(1);
  });

  it('is written without a description when the routine states none', async () => {
    const { pipeline, stored } = setup();
    const { description, ...bare } = appointment;
    expect(description).toBeDefined();
    expect(
      await pipeline.writeForRun(requestOf({ appointment: bare })),
    ).toMatchObject({ ok: true, state: 'verified' });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.description ?? null).toBeNull();
  });

  it('sends no more requests than a stopping container waits for', async () => {
    const { double, pipeline } = setup();
    await pipeline.writeForRun(requestOf());
    expect(
      double
        .calls()
        .map(({ method, path }) => `${method} ${path.split('?')[0] ?? ''}`),
    ).toEqual([
      'GET /api/permissions/global',
      'GET /api/calendars/appointments',
      'GET /api/calendars',
      'GET /api/calendars/appointments',
      'GET /api/calendars',
      'POST /api/calendars/8/appointments',
      'GET /api/calendars/8/appointments/21',
    ]);
    expect(double.calls()).toHaveLength(maxRunWriteRequests);
  });

  it('waits in the queue after the last day of its entry, until the operator approves it', async () => {
    const { double, pipeline, keeper, events, stored, dayCount } = setup({
      until: '2026-11-09',
    });
    expect(await pipeline.writeForRun(requestOf())).toMatchObject({
      ok: true,
      state: 'queued',
    });
    expect(
      await keeper.load(ctxOf, events()[0]?.['eventId'] as string),
    ).toMatchObject({ content: { reason: 'entry_expired' } });
    assertOnlyReads(double);
    expect(
      await pipeline.approve(
        { queueId: events()[0]?.['eventId'] },
        {
          assignment: operator,
          mode: 'operator',
          redaction: 'standard',
          readOnly: false,
          features: [],
          signal: new AbortController().signal,
        },
      ),
    ).toMatchObject({ kind: 'approved', version: 0 });
    expect(stored.map(({ title }) => title)).toEqual([appointment.title]);
    expect(await dayCount()).toBe(1);
  });

  it('ends as internal and reads nothing when the composition root built it wrong', async () => {
    const { double, pipeline } = setup();
    for (const wrong of [
      requestOf({ appointment: null as never }),
      requestOf({ accountTools: 'x' as never }),
      // An appointment and a page at once.
      { ...requestOf(), page: { categoryId: 12, title: 'Dienstplan' } },
      {
        ...requestOf(),
        appointment: undefined,
        booking: null,
      } as unknown as RunWriteRequest,
      // An appointment and a booking at once.
      {
        ...requestOf(),
        booking: { ...appointment, resourceId: 13 },
      } as unknown as RunWriteRequest,
      { ...requestOf(), appointment: undefined } as unknown as RunWriteRequest,
    ]) {
      expect(await pipeline.writeForRun(wrong)).toEqual({
        ok: false,
        code: 'internal',
        sent: false,
        transient: false,
      });
    }
    expect(double.calls()).toHaveLength(0);
  });
});
