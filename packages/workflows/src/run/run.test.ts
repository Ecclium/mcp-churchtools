import type {
  Policy,
  RunCallOutcome,
  RunToolFacts,
  Trigger,
} from '@ecclium/mcp-churchtools-core';
import {
  guardModelProvider,
  ModelRejectionError,
  runSystemText,
} from '@ecclium/mcp-churchtools-core';
import { EccliumError, type Logger } from '@ecclium/mcp-churchtools-plugin-api';
import {
  createMockModelProvider,
  redactedOutcome,
} from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { checkRoutine } from '../routine/check.js';
import type { LoadedRoutine } from '../routine/loader.js';
import { parseTemplate } from '../routine/template.js';
import { checkAnswer, hiddenName, unnamedPerson } from './answer.js';
import { datesRule, isDay, relativeDayOf, runDaysOf } from './days.js';
import { executeRun } from './execute.js';
import { readInputs, type RunRead, runReadLimits } from './inputs.js';
import { outputSpecOf } from './output-spec.js';
import { type PreparedRun, prepareRun } from './prepare.js';
import { renderSection } from './render.js';

// The parts of the engine of a run on stand-ins (ADR 0033): the
// preparation against tools, policy and models, the schema of the answer,
// the reads, the check of the answer and the template. A whole run on the
// pipeline of the core runs in the tests of the composition root.

const facts = (over: Partial<RunToolFacts> = {}): RunToolFacts => ({
  capability: 'read',
  routineStable: true,
  unattended: 'policy',
  params: ['from', 'page', 'to'],
  list: 'events',
  entryFields: ['id', 'name'],
  paged: true,
  ...over,
});

const tools: Readonly<Record<string, RunToolFacts>> = {
  ct_events_list: facts(),
  ct_services_get_assignments: facts({
    params: ['eventId', 'page'],
    list: 'assignments',
    entryFields: ['serviceId'],
  }),
  ct_whoami: facts({ routineStable: false, params: [] }),
  ct_write: facts({ capability: 'write' }),
  ct_never: facts({ unattended: 'never' }),
};

const routineValue = (over: Record<string, unknown> = {}) => ({
  schema: 'routine.v1',
  id: 'bericht',
  schedule: '0 6 * * MON',
  inputs: [
    {
      name: 'termine',
      tool: 'ct_events_list',
      params: { from: '+0d', to: '+14d' },
      maxItems: 3,
    },
    {
      name: 'einteilungen',
      tool: 'ct_services_get_assignments',
      forEach: 'termine',
      params: { eventId: { field: 'id' } },
      maxItems: 5,
    },
  ],
  generate: {
    prompt: 'p.md',
    model: 'default',
    output: {
      blocks: {
        liste: {
          maxItems: 3,
          fields: {
            text: { type: 'text', maxLength: 40 },
            tag: { type: 'date' },
            zahl: { type: 'integer', min: 1, max: 9 },
            person: { type: 'person' },
          },
        },
      },
    },
  },
  template: 't.md',
  output: {
    target: 'draft',
    channel: 'file',
    idempotencyKey: 'bericht:{date}',
  },
  ...over,
});

const template = [
  '## Bericht {{period}}',
  '{{#liste}}',
  '- {{tag}} {{text}} ({{zahl}}) {{person}}',
  '{{/liste}}',
  '{{^liste}}',
  'Nichts.',
  '{{/liste}}',
  '',
].join('\n');

const loadedOf = (value: Record<string, unknown>): LoadedRoutine => {
  const checked = checkRoutine(value);
  if (!checked.ok) throw new Error(`invalid: ${checked.code}`);
  const parsed = parseTemplate(
    template,
    checked.routine.generate?.blocks ?? {},
  );
  if (!parsed.ok) throw new Error('invalid template');
  return {
    routine: checked.routine,
    prompt: 'Prompt.',
    template: parsed.template,
  };
};

const entry = (over: Record<string, unknown> = {}) => ({
  routine: 'bericht',
  credential: 'berichte',
  modelRedaction: 'strict' as const,
  target: { kind: 'wiki_category' as const, id: 7, name: 'Berichte' },
  tools: ['ct_wiki_page_append_section'],
  maxPerRun: 1,
  maxPerDay: 2,
  ...over,
});

const policyOf = (entries: readonly unknown[] = []): Policy =>
  ({
    schema: 'policy.v1',
    interactive: { readBudgetPerDay: 200, targets: [] },
    unattended: entries,
  }) as unknown as Policy;

const context = (policy = policyOf()) => ({
  tool: (name: string) => tools[name],
  policy,
  models: new Set(['default']),
});

const wikiOutput = {
  target: 'wiki',
  tool: 'ct_wiki_page_append_section',
  scope: { category: 'Berichte', page: 'Auswertung' },
  idempotencyKey: 'bericht:{isoWeek}',
};

describe('preparing a run', () => {
  it('settles the level, the target and the account', () => {
    const prepared = prepareRun(
      loadedOf(routineValue({ output: wikiOutput })),
      context(policyOf([entry({ modelRedaction: 'standard' })])),
    );
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run.redaction).toBe('standard');
    expect(prepared.run.credential).toBe('berichte');
    expect(prepared.run.target?.target.name).toBe('Berichte');
    expect(prepared.run.inputs.map((input) => input.facts.list)).toEqual([
      'events',
      'assignments',
    ]);
  });

  // ECCLIUM_REDACTION=strict is an upper bound for the runner: no entry of
  // the policy lowers the data of a model below it (ADR 0033).
  it('keeps the level strict of the configuration over an entry that allows standard', () => {
    const allowed = context(policyOf([entry({ modelRedaction: 'standard' })]));
    const strict = prepareRun(loadedOf(routineValue({ output: wikiOutput })), {
      ...allowed,
      redaction: 'strict',
    });
    if (!strict.ok) throw new Error(strict.code);
    expect(strict.run.redaction).toBe('strict');
    const standard = prepareRun(
      loadedOf(routineValue({ output: wikiOutput })),
      { ...allowed, redaction: 'standard' },
    );
    if (!standard.ok) throw new Error(standard.code);
    expect(standard.run.redaction).toBe('standard');
  });

  it('takes a target named as its page', () => {
    const prepared = prepareRun(
      loadedOf(routineValue({ output: wikiOutput })),
      context(
        policyOf([
          entry({
            target: {
              kind: 'wiki_page',
              categoryId: 7,
              guid: 'x',
              name: 'Auswertung',
            },
          }),
        ]),
      ),
    );
    expect(prepared.ok).toBe(true);
  });

  // An entry for another page of the same category is no entry for the
  // page of the routine: the routine does not start, as without any entry.
  it('refuses a target whose only entry names another page of its category', () => {
    const page = (name: string) =>
      context(
        policyOf([
          entry({
            target: {
              kind: 'wiki_page',
              categoryId: 7,
              guid: '00000000-0000-4000-8000-0000000000b2',
              name,
            },
          }),
        ]),
      );
    const routine = loadedOf(routineValue({ output: wikiOutput }));
    expect(prepareRun(routine, page('Andere Seite'))).toEqual({
      ok: false,
      code: 'run_target_unlisted',
      field: 'output.scope',
    });
    expect(prepareRun(routine, page('Auswertung')).ok).toBe(true);
  });

  it('starts a draft to a file without an entry, at strict and with the account of the runner', () => {
    const prepared = prepareRun(loadedOf(routineValue()), context());
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run.redaction).toBe('strict');
    expect(prepared.run).not.toHaveProperty('credential');
    expect(prepared.run).not.toHaveProperty('target');
  });

  const inputs = routineValue().inputs;
  it.each<[string, Record<string, unknown>, string, string | undefined]>([
    [
      'a tool the server does not have',
      { inputs: [{ ...inputs[0], tool: 'ct_none' }] },
      'run_tool_unknown',
      'inputs[0].tool',
    ],
    [
      'a tool not stable for routines',
      { inputs: [{ ...inputs[0], tool: 'ct_whoami' }] },
      'run_tool_unfit',
      'inputs[0].tool',
    ],
    [
      'a write tool',
      { inputs: [{ ...inputs[0], tool: 'ct_write' }] },
      'run_tool_unfit',
      'inputs[0].tool',
    ],
    [
      'a tool that never runs unattended',
      { inputs: [{ ...inputs[0], tool: 'ct_never' }] },
      'run_tool_unfit',
      'inputs[0].tool',
    ],
    [
      'a parameter the tool does not take',
      { inputs: [{ ...inputs[0], params: { tag: 'x' } }] },
      'run_param_unknown',
      'inputs[0].params.tag',
    ],
    [
      'a relative day too far away',
      { inputs: [{ ...inputs[0], params: { to: '+400d' } }] },
      'run_param_days',
      'inputs[0].params.to',
    ],
    [
      'a field an entry does not have',
      {
        inputs: [
          inputs[0],
          { ...inputs[1], params: { eventId: { field: 'calendarId' } } },
        ],
      },
      'run_field_unknown',
      'inputs[1].params.eventId',
    ],
    [
      'a model without a provider',
      {
        generate: { ...routineValue().generate, model: 'lang' },
      },
      'run_model_unknown',
      'generate.model',
    ],
    [
      'a target in ChurchTools without an entry',
      { output: wikiOutput },
      'run_target_unlisted',
      'output.scope',
    ],
  ])('refuses %s', (_case, change, code, field) => {
    expect(prepareRun(loadedOf(routineValue(change)), context())).toEqual({
      ok: false,
      code,
      field,
    });
  });

  it('refuses two accounts for one routine and an entry for another tool', () => {
    expect(
      prepareRun(
        loadedOf(routineValue()),
        context(policyOf([entry(), entry({ credential: 'zweites' })])),
      ),
    ).toEqual({ ok: false, code: 'run_credential_mixed' });
    expect(
      prepareRun(
        loadedOf(routineValue({ output: wikiOutput })),
        context(policyOf([entry({ tools: ['ct_wiki_page_create'] })])),
      ),
    ).toMatchObject({ ok: false, code: 'run_target_unlisted' });
  });

  it('prepares a preview of a target in the wiki before its entry, with every other check', () => {
    const prepared = prepareRun(
      loadedOf(routineValue({ output: wikiOutput })),
      {
        ...context(),
        preview: true,
      },
    );
    expect(prepared).toMatchObject({
      ok: true,
      run: { preview: true, redaction: 'strict', entries: [] },
    });
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run.target).toBeUndefined();
    expect(prepared.run.credential).toBeUndefined();
    // The other checks hold for a preview as well.
    expect(
      prepareRun(
        loadedOf(
          routineValue({
            output: wikiOutput,
            generate: { ...routineValue().generate, model: 'lang' },
          }),
        ),
        { ...context(), preview: true },
      ),
    ).toEqual({
      ok: false,
      code: 'run_model_unknown',
      field: 'generate.model',
    });
    // With the entry, the preview takes its target and its account.
    const listed = prepareRun(loadedOf(routineValue({ output: wikiOutput })), {
      ...context(policyOf([entry()])),
      preview: true,
    });
    expect(listed).toMatchObject({
      ok: true,
      run: {
        preview: true,
        credential: 'berichte',
        target: { routine: 'bericht' },
      },
    });
    // Without the option nothing is marked as a preview.
    const run = prepareRun(loadedOf(routineValue()), context());
    expect(run).toMatchObject({ ok: true });
    expect(run.ok && 'preview' in run.run).toBe(false);
  });

  it('passes a list on the name of its parameter, also on an input with forEach', () => {
    const value = routineValue();
    const withLists = loadedOf({
      ...value,
      inputs: [
        {
          ...value.inputs[0],
          params: { ...value.inputs[0]?.params, calendarIds: [3, 7] },
        },
        {
          ...value.inputs[1],
          params: { eventId: { field: 'id' }, serviceIds: [5] },
        },
      ],
    });
    const listTools: Readonly<Record<string, RunToolFacts>> = {
      ct_events_list: facts({ params: ['calendarIds', 'from', 'page', 'to'] }),
      ct_services_get_assignments: facts({
        params: ['eventId', 'page', 'serviceIds'],
        list: 'assignments',
        entryFields: ['serviceId'],
      }),
    };
    const prepared = prepareRun(withLists, {
      ...context(),
      tool: (name: string) => listTools[name],
    });
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run.inputs[0]?.input.params['calendarIds']).toEqual([3, 7]);
    expect(prepared.run.inputs[1]?.input.params['serviceIds']).toEqual([5]);
    // A list for a parameter the tool does not take is refused by its name.
    expect(prepareRun(withLists, context())).toEqual({
      ok: false,
      code: 'run_param_unknown',
      field: 'inputs[0].params.calendarIds',
    });
  });

  // A routine with the checks of the core, without inputs and a model.
  const checksOf = (
    checks: readonly unknown[] = [{ check: 'brokenLinks', maxItems: 5 }],
  ): LoadedRoutine => {
    const rest: Record<string, unknown> = { ...routineValue() };
    delete rest['generate'];
    delete rest['inputs'];
    const checked = checkRoutine({ ...rest, output: wikiOutput, checks });
    if (!checked.ok) throw new Error(checked.code);
    const parsed = parseTemplate(
      '{{#brokenLinks}}\n- {{page}}\n{{/brokenLinks}}\n',
      {
        brokenLinks: {
          maxItems: 5,
          fields: { page: { type: 'text', maxLength: 255 } },
        },
      },
    );
    if (!parsed.ok) throw new Error('invalid template');
    return { routine: checked.routine, template: parsed.template };
  };
  const wikiTools: Readonly<Record<string, RunToolFacts>> = {
    ct_wiki_categories_list: facts({ params: ['page'], list: 'categories' }),
    ct_wiki_pages_list: facts({
      params: ['categoryId', 'page'],
      list: 'pages',
    }),
    ct_wiki_page_get: facts({
      params: ['categoryId', 'guid', 'part', 'version'],
      list: undefined,
      paged: false,
    }),
  };
  const wikiContext = (
    over: Readonly<Record<string, RunToolFacts | undefined>> = {},
    policy = policyOf([entry()]),
  ) => ({
    tool: (name: string) =>
      name in over ? over[name] : (wikiTools[name] ?? tools[name]),
    policy,
    // No model at all: a routine with checks needs none.
    models: new Set<string>(),
  });

  it('prepares a routine with the checks of the core without a model, in standard', () => {
    const prepared = prepareRun(
      checksOf(),
      // Even an entry that asks for strict leaves the checks in standard:
      // they give their data to no model.
      wikiContext(),
    );
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run.inputs).toEqual([]);
    expect(prepared.run).not.toHaveProperty('model');
    expect(prepared.run.redaction).toBe('standard');
    expect(prepared.run.credential).toBe('berichte');
    expect(prepared.run.target?.target.name).toBe('Berichte');
  });

  it('refuses a check whose tool the server lacks or that does not fit', () => {
    expect(
      prepareRun(checksOf(), wikiContext({ ct_wiki_page_get: undefined })),
    ).toEqual({ ok: false, code: 'run_tool_unknown', field: 'checks[0]' });
    expect(
      prepareRun(
        checksOf([
          { check: 'stalePages', olderThanDays: 30, maxItems: 5 },
          { check: 'brokenLinks', maxItems: 5 },
        ]),
        wikiContext({
          ct_wiki_page_get: facts({ routineStable: false }),
        }),
      ),
    ).toEqual({ ok: false, code: 'run_tool_unfit', field: 'checks[1]' });
    // stalePages reads no page, so a missing ct_wiki_page_get keeps no
    // routine with only stalePages from starting.
    expect(
      prepareRun(
        checksOf([{ check: 'stalePages', olderThanDays: 30, maxItems: 5 }]),
        wikiContext({ ct_wiki_page_get: undefined }),
      ).ok,
    ).toBe(true);
    expect(
      prepareRun(
        checksOf(),
        wikiContext({ ct_wiki_pages_list: facts({ unattended: 'never' }) }),
      ),
    ).toEqual({ ok: false, code: 'run_tool_unfit', field: 'checks[0]' });
  });

  it('still asks a target in the wiki for its entry', () => {
    expect(prepareRun(checksOf(), wikiContext({}, policyOf()))).toEqual({
      ok: false,
      code: 'run_target_unlisted',
      field: 'output.scope',
    });
  });
});

describe('the schema of an answer', () => {
  const blocks = loadedOf(routineValue()).routine.generate?.blocks ?? {};
  const pseudonym = `p1_${'a'.repeat(39)}`;
  const valid = {
    liste: [{ text: 'Probe', tag: '2026-11-16', zahl: 3, person: pseudonym }],
  };

  const days = { first: '2026-11-15', last: '2026-11-30' };
  const checkOf = (spec: ReturnType<typeof outputSpecOf>) => (value: unknown) =>
    Promise.resolve(spec.validate['~standard'].validate(value));
  const withTag = (tag: string) => ({ liste: [{ ...valid.liste[0], tag }] });
  const tagSchema = (spec: ReturnType<typeof outputSpecOf>) =>
    (
      spec.jsonSchema as {
        properties: {
          liste: { items: { properties: { tag: Record<string, unknown> } } };
        };
      }
    ).properties.liste.items.properties.tag;

  it('takes a date only among the days of the run and names them to the vendor', async () => {
    const spec = outputSpecOf(blocks, 'strict', days);
    for (const tag of ['2026-11-15', '2026-11-22', '2026-11-30']) {
      expect((await checkOf(spec)(withTag(tag))).issues).toBeUndefined();
    }
    for (const tag of [
      '1800-11-22',
      '2026-11-14',
      '2026-12-01',
      '2027-11-22',
    ]) {
      expect((await checkOf(spec)(withTag(tag))).issues).toBeDefined();
    }
    expect(tagSchema(spec)).toEqual({
      type: 'string',
      pattern: '^(?:2026)-(\\d{2})-(\\d{2})$',
      description: 'A day from 2026-11-15 to 2026-11-30, as YYYY-MM-DD.',
    });
  });

  it('names each year of days over a new year, and any year over ten', async () => {
    const turn = outputSpecOf(blocks, 'strict', {
      first: '2026-12-30',
      last: '2027-01-02',
    });
    expect(tagSchema(turn)['pattern']).toBe(
      '^(?:2026|2027)-(\\d{2})-(\\d{2})$',
    );
    expect((await checkOf(turn)(withTag('2027-01-01'))).issues).toBeUndefined();
    const wide = outputSpecOf(blocks, 'strict', {
      first: '2016-01-01',
      last: '2026-11-30',
    });
    expect(tagSchema(wide)['pattern']).toBe('^\\d{4}-(\\d{2})-(\\d{2})$');
    expect((await checkOf(wide)(withTag('2016-01-01'))).issues).toBeUndefined();
    expect((await checkOf(wide)(withTag('2015-12-31'))).issues).toBeDefined();
  });

  it('takes no date when the run names no day', async () => {
    const spec = outputSpecOf(blocks, 'strict', undefined);
    expect((await checkOf(spec)(withTag('2026-11-16'))).issues).toBeDefined();
    await expect(checkOf(spec)({ liste: [] })).resolves.toEqual({
      value: { liste: [] },
    });
    expect(tagSchema(spec)).toEqual({
      type: 'string',
      pattern: '^\\d{4}-(\\d{2})-(\\d{2})$',
      description:
        'No day of this run fits: leave out every entry with a date.',
    });
  });

  it('takes exactly the blocks and fields, in strict a pseudonym for a person', async () => {
    const spec = outputSpecOf(blocks, 'strict', days);
    expect(spec.name).toBe('routine_output');
    expect(spec.jsonSchema).not.toHaveProperty('$schema');
    const check = (value: unknown) =>
      Promise.resolve(spec.validate['~standard'].validate(value));
    await expect(check(valid)).resolves.toEqual({ value: valid });
    for (const wrong of [
      { liste: [{ ...valid.liste[0], person: 12 }] },
      { liste: [{ ...valid.liste[0], tag: '2026-02-30' }] },
      { liste: [{ ...valid.liste[0], text: 'Zeile\neins' }] },
      { liste: [{ ...valid.liste[0], zahl: 10 }] },
      { liste: [{ ...valid.liste[0], extra: 1 }] },
      { liste: [], mehr: [] },
      { liste: Array.from({ length: 4 }, () => valid.liste[0]) },
      { liste: [{ ...valid.liste[0], text: 'a'.repeat(41) }] },
    ]) {
      expect((await check(wrong)).issues).toBeDefined();
    }
    // The length of a text holds at its limit and is named to the vendor,
    // so that a model cannot make a field longer than the routine allows.
    const atLimit = { liste: [{ ...valid.liste[0], text: 'a'.repeat(40) }] };
    await expect(check(atLimit)).resolves.toEqual({ value: atLimit });
    expect(
      (
        spec.jsonSchema as {
          properties: {
            liste: { items: { properties: { text: { maxLength: number } } } };
          };
        }
      ).properties.liste.items.properties.text.maxLength,
    ).toBe(40);
  });

  it('takes an ID for a person in standard', async () => {
    const spec = outputSpecOf(blocks, 'standard', days);
    const result = await Promise.resolve(
      spec.validate['~standard'].validate({
        liste: [{ ...valid.liste[0], person: 12 }],
      }),
    );
    expect(result.issues).toBeUndefined();
  });
});

describe('reading the inputs', () => {
  const trigger: Trigger = {
    at: Date.UTC(2026, 10, 9, 5),
    period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
  };
  const log: Logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
  const prepared = (): PreparedRun => {
    const result = prepareRun(loadedOf(routineValue()), context());
    if (!result.ok) throw new Error(result.code);
    return result.run;
  };
  const ok = (
    data: Readonly<Record<string, unknown>>,
    entries: number,
    more = false,
    persons: Record<string, string> = {},
  ): RunCallOutcome => {
    const outcome = redactedOutcome(data);
    if (!outcome.ok) throw new Error('no data');
    return { ok: true, data: outcome.data, entries, more, persons };
  };

  it('pages, calls once per entry of the source and keeps a name over an empty one', async () => {
    const calls: unknown[] = [];
    const read: RunRead = (tool, input, maxEntries) => {
      calls.push({ tool, input, maxEntries });
      if (tool === 'ct_events_list') {
        return Promise.resolve(
          input['page'] === 1
            ? ok({ events: [{ id: 1 }, { id: 2 }], more: true }, 2, true)
            : ok({ events: [{ id: null }] }, 1),
        );
      }
      return Promise.resolve(
        ok(
          { assignments: [] },
          0,
          false,
          input['eventId'] === 1 ? { p: '' } : { p: 'Max Muster' },
        ),
      );
    };
    const result = await readInputs(
      prepared(),
      trigger,
      read,
      log,
      new AbortController().signal,
    );
    if (!result.ok) throw new Error(result.code);
    expect(calls).toEqual([
      {
        tool: 'ct_events_list',
        input: { from: '2026-11-09', to: '2026-11-23', page: 1 },
        maxEntries: 3,
      },
      {
        tool: 'ct_events_list',
        input: { from: '2026-11-09', to: '2026-11-23', page: 2 },
        maxEntries: 1,
      },
      // The third event has no ID, so it gets no call.
      {
        tool: 'ct_services_get_assignments',
        input: { eventId: 1, page: 1 },
        maxEntries: 5,
      },
      {
        tool: 'ct_services_get_assignments',
        input: { eventId: 2, page: 1 },
        maxEntries: 5,
      },
    ]);
    expect(result.calls).toBe(4);
    expect([...result.persons]).toEqual([['p', 'Max Muster']]);
    expect(result.inputs.map((input) => input.values.length)).toEqual([2, 2]);
  });

  it('ends with the code of a failed read and whether it may pass', async () => {
    const read: RunRead = () =>
      Promise.resolve({ ok: false, code: 'rate_limited', transient: true });
    await expect(
      readInputs(prepared(), trigger, read, log, new AbortController().signal),
    ).resolves.toEqual({
      ok: false,
      code: 'rate_limited',
      transient: true,
      input: 'termine',
    });
  });

  it('ends for good when an input would need more calls than allowed', async () => {
    let calls = 0;
    const read: RunRead = () => {
      calls += 1;
      return Promise.resolve(ok({ events: [] }, 0, true));
    };
    await expect(
      readInputs(prepared(), trigger, read, log, new AbortController().signal),
    ).resolves.toMatchObject({
      ok: false,
      code: 'run_calls_exhausted',
      transient: false,
    });
    expect(calls).toBe(runReadLimits.callsPerInput);
  });

  it('counts a day back from the trigger', async () => {
    const value = routineValue();
    const back = loadedOf({
      ...value,
      inputs: [
        { ...value.inputs[0], params: { from: '-7d', to: '+0d', page: 2 } },
      ],
    });
    const result = prepareRun(back, context());
    if (!result.ok) throw new Error(result.code);
    const seen: unknown[] = [];
    const read: RunRead = (_tool, input) => {
      seen.push(input);
      return Promise.resolve(ok({ events: [] }, 0));
    };
    await readInputs(
      result.run,
      trigger,
      read,
      log,
      new AbortController().signal,
    );
    expect(seen).toEqual([{ from: '2026-11-02', to: '2026-11-09', page: 2 }]);
  });

  it('passes a page that is no number to the tool as it is, once', async () => {
    const value = routineValue();
    const withPage = loadedOf({
      ...value,
      inputs: [{ ...value.inputs[0], params: { from: '+0d', page: [2] } }],
    });
    const result = prepareRun(withPage, context());
    if (!result.ok) throw new Error(result.code);
    const seen: unknown[] = [];
    const read: RunRead = (_tool, input) => {
      seen.push(input);
      // Even a stand-in that says more gets no second call with this page.
      return Promise.resolve(ok({ events: [] }, 0, true));
    };
    await readInputs(
      result.run,
      trigger,
      read,
      log,
      new AbortController().signal,
    );
    // The pipeline refuses it with validation, as any value of the wrong
    // kind; the run never starts quietly at page 1.
    expect(seen).toEqual([{ from: '2026-11-09', page: [2] }]);
  });

  it('gives a list to every call as a list, not the one of the routine', async () => {
    const value = routineValue();
    const withList = loadedOf({
      ...value,
      inputs: [
        {
          ...value.inputs[0],
          params: { calendarIds: [3, 7], from: '+0d', to: '+14d' },
        },
      ],
    });
    const result = prepareRun(withList, {
      ...context(),
      tool: () => facts({ params: ['calendarIds', 'from', 'page', 'to'] }),
    });
    if (!result.ok) throw new Error(result.code);
    const seen: Readonly<Record<string, unknown>>[] = [];
    const read: RunRead = (_tool, input) => {
      seen.push(input);
      return Promise.resolve(
        input['page'] === 1
          ? ok({ events: [{ id: 1 }], more: true }, 1, true)
          : ok({ events: [{ id: 2 }] }, 1),
      );
    };
    const inputs = await readInputs(
      result.run,
      trigger,
      read,
      log,
      new AbortController().signal,
    );
    if (!inputs.ok) throw new Error(inputs.code);
    expect(seen).toEqual([
      { calendarIds: [3, 7], from: '2026-11-09', to: '2026-11-23', page: 1 },
      { calendarIds: [3, 7], from: '2026-11-09', to: '2026-11-23', page: 2 },
    ]);
    // The calls get a copy, as the input of a client is, never the frozen
    // list of the routine.
    const kept = result.run.inputs[0]?.input.params['calendarIds'];
    expect(seen[0]?.['calendarIds']).not.toBe(kept);
    expect(Object.isFrozen(seen[0]?.['calendarIds'])).toBe(false);
  });
});

describe('the check of an answer and the template', () => {
  const blocks = loadedOf(routineValue()).routine.generate?.blocks ?? {};
  const answer = {
    liste: [{ text: '*Probe*', tag: '2026-11-16', zahl: 3, person: 'p-12' }],
  };

  it('gives every value as plain text, a day as DD.MM.YYYY and a person by name', () => {
    const checked = checkAnswer(
      answer,
      blocks,
      new Map([['p-12', '']]),
      new Set(),
    );
    if (!checked.ok) throw new Error('refused');
    expect(checked.blocks['liste']).toEqual([
      { text: '*Probe*', tag: '16.11.2026', zahl: '3', person: unnamedPerson },
    ]);
    const section = renderSection(
      loadedOf(routineValue()).template,
      checked.blocks,
      '2026-11-09',
    );
    expect(section).toBe(
      // The text of the template stays as it is, every value is escaped.
      '## Bericht 2026\\-11\\-09\n- 16\\.11\\.2026 \\*Probe\\* (3) \\(ohne Namen\\)\n',
    );
  });

  it('renders the text for an empty block', () => {
    const checked = checkAnswer({ liste: [] }, blocks, new Map(), new Set());
    if (!checked.ok) throw new Error('refused');
    expect(
      renderSection(loadedOf(routineValue()).template, checked.blocks, 'W'),
    ).toBe('## Bericht W\nNichts.\n');
  });

  it('counts every field that fails, with the reasons of the content policy', () => {
    expect(
      checkAnswer(
        {
          liste: [
            { ...answer.liste[0], text: 'siehe gemeinde.example', person: 'x' },
          ],
        },
        blocks,
        new Map(),
        new Set(),
      ),
    ).toEqual({
      ok: false,
      fields: 2,
      unknownPerson: true,
      violations: ['webAddress'],
    });
  });

  it('holds the length of a text in its normal form, which can be longer than the answer', () => {
    // Fourteen ligatures fit the 40 signs of the field as the model wrote
    // them; their normal form has 42.
    const ligatures = 'ﬃ'.repeat(14);
    const answerWith = (text: string) => ({
      liste: [{ ...answer.liste[0], text }],
    });
    expect(
      checkAnswer(
        answerWith(ligatures),
        blocks,
        new Map([['p-12', '']]),
        new Set(),
      ),
    ).toEqual({
      ok: false,
      fields: 1,
      unknownPerson: false,
      violations: ['tooLong'],
    });
    const fits = checkAnswer(
      answerWith('ﬃ'.repeat(13)),
      blocks,
      new Map([['p-12', '']]),
      new Set(),
    );
    if (!fits.ok) throw new Error('refused');
    expect(fits.blocks['liste']?.[0]?.['text']).toBe('ffi'.repeat(13));
  });
});

describe('the limits of the reads and the names of persons', () => {
  const trigger: Trigger = {
    at: Date.UTC(2026, 10, 9, 5),
    period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
  };
  const quiet: Logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
  const list = facts({
    params: ['id'],
    list: 'items',
    entryFields: ['id'],
    paged: false,
  });
  const listContext = {
    tool: () => list,
    policy: policyOf(),
    models: new Set(['default']),
  };
  const items = (count: number) =>
    Array.from({ length: count }, (_value, index) => ({ id: index + 1 }));
  const outcomeOf = (
    data: Readonly<Record<string, unknown>>,
    entries: number,
  ): RunCallOutcome => {
    const outcome = redactedOutcome(data);
    if (!outcome.ok) throw new Error('no data');
    return { ok: true, data: outcome.data, entries, more: false, persons: {} };
  };
  const preparedWith = (inputs: readonly Record<string, unknown>[]) => {
    const result = prepareRun(loadedOf(routineValue({ inputs })), listContext);
    if (!result.ok) throw new Error(result.code);
    return result.run;
  };

  it('ends a run for good when a source has entries left beyond maxItems', async () => {
    const run = preparedWith([
      { name: 'quelle', tool: 'ct_list', maxItems: 5 },
      {
        name: 'je',
        tool: 'ct_list',
        forEach: 'quelle',
        params: { id: { field: 'id' } },
        maxItems: 2,
      },
    ]);
    let calls = 0;
    const read: RunRead = (_tool, input) => {
      calls += 1;
      return Promise.resolve(
        input['id'] === undefined
          ? outcomeOf({ items: items(5) }, 5)
          : outcomeOf({ items: items(1) }, 1),
      );
    };
    await expect(
      readInputs(run, trigger, read, quiet, new AbortController().signal),
    ).resolves.toEqual({
      ok: false,
      code: 'run_items_exhausted',
      transient: false,
      input: 'je',
    });
    expect(calls).toBe(3);
  });

  it('ends a run for good after 400 calls over all its inputs', async () => {
    const each = (name: string) => ({
      name,
      tool: 'ct_list',
      forEach: 'quelle',
      params: { id: { field: 'id' } },
      maxItems: 200,
    });
    const run = preparedWith([
      { name: 'quelle', tool: 'ct_list', maxItems: 199 },
      each('eins'),
      each('zwei'),
      each('drei'),
    ]);
    let calls = 0;
    const read: RunRead = (_tool, input) => {
      calls += 1;
      return Promise.resolve(
        input['id'] === undefined
          ? outcomeOf({ items: items(199) }, 199)
          : outcomeOf({ items: [] }, 0),
      );
    };
    await expect(
      readInputs(run, trigger, read, quiet, new AbortController().signal),
    ).resolves.toEqual({
      ok: false,
      code: 'run_calls_exhausted',
      transient: false,
      input: 'drei',
    });
    expect(calls).toBe(runReadLimits.callsPerRun);
  });

  it('refuses a relative day of five digits like one too far away', () => {
    const value = routineValue();
    expect(
      prepareRun(
        loadedOf({
          ...value,
          inputs: [{ ...value.inputs[0], params: { to: '+99999d' } }],
        }),
        context(),
      ),
    ).toMatchObject({ ok: false, code: 'run_param_days' });
  });

  it('puts a name of ChurchTools through the content policy like a text', () => {
    const blocks = loadedOf(routineValue()).routine.generate?.blocks ?? {};
    const answer = {
      liste: [{ text: 'Probe', tag: '2026-11-16', zahl: 3, person: 'p' }],
    };
    const nameOf = (name: string) => {
      const checked = checkAnswer(
        answer,
        blocks,
        new Map([['p', name]]),
        new Set(),
      );
      return checked.ok ? checked.blocks['liste']?.[0]?.['person'] : checked;
    };
    // The normal form turns signs of full width into those of ASCII, which
    // the template then escapes.
    expect(nameOf('＊＊Max＊＊')).toBe('**Max**');
    // A name the policy refuses is no fault of the model: the report shows
    // a fixed text for it, and the run counts it.
    for (const name of [
      'Max\n\n# Neu',
      'Max [ecclium: 1 hidden characters removed]',
      'Max v.Mustermann',
      'Anna [Beispiel]',
    ]) {
      expect(nameOf(name), name).toBe(hiddenName);
    }
    const checked = checkAnswer(
      {
        liste: [
          { text: 'Probe', tag: '2026-11-16', zahl: 3, person: 'p' },
          { text: 'Probe', tag: '2026-11-16', zahl: 3, person: 'p' },
          { text: 'Probe', tag: '2026-11-16', zahl: 3, person: 'q' },
        ],
      },
      blocks,
      new Map([
        ['p', 'Max v.Mustermann'],
        ['q', 'Max'],
      ]),
      new Set(),
    );
    expect(checked).toMatchObject({ ok: true, hiddenNames: 2, entries: 3 });
  });
});

describe('a run that ends at the section', () => {
  it('refuses a section the template makes a web address in', async () => {
    const checked = checkRoutine(routineValue());
    if (!checked.ok) throw new Error(checked.code);
    const parsed = parseTemplate(
      'Mehr unter gemeinde.example\n{{#liste}}\n- {{text}}\n{{/liste}}\n',
      checked.routine.generate?.blocks ?? {},
    );
    if (!parsed.ok) throw new Error(parsed.code);
    const prepared = prepareRun(
      {
        routine: checked.routine,
        prompt: 'Prompt.',
        template: parsed.template,
      },
      context(),
    );
    if (!prepared.ok) throw new Error(prepared.code);
    const warned: string[] = [];
    const log: Logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: (event) => {
        warned.push(event);
      },
      error: () => undefined,
    };
    const read: RunRead = () => {
      const outcome = redactedOutcome({ events: [] });
      if (!outcome.ok) throw new Error('no data');
      return Promise.resolve({
        ok: true,
        data: outcome.data,
        entries: 0,
        more: false,
        persons: {},
      });
    };
    const model = guardModelProvider(
      createMockModelProvider({
        kind: 'obedient',
        respond: () => ({ liste: [] }),
      }).provider,
    );
    const result = await executeRun(
      prepared.run,
      {
        at: Date.UTC(2026, 10, 9, 5),
        period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
      },
      {
        read,
        model,
        policy: policyOf(),
        log,
        clock: { now: () => Date.UTC(2026, 10, 9, 5) },
      },
      new AbortController().signal,
    );
    expect(result).toEqual({
      kind: 'failed',
      step: 'content',
      code: 'run_content_refused',
      final: true,
      violations: ['webAddress'],
    });
    expect(warned).toEqual(['run_section_refused']);
  });

  // Data beyond what the transport to a model takes end the run before
  // the call, for good, instead of as an internal fault (ADR 0033).
  it('ends a run whose request to the model would be too large, without asking the model', async () => {
    const prepared = prepareRun(loadedOf(routineValue()), context());
    if (!prepared.ok) throw new Error(prepared.code);
    const read: RunRead = () => {
      const outcome = redactedOutcome({
        events: [{ id: 1, name: 'x'.repeat(1_100_000) }],
      });
      if (!outcome.ok) throw new Error('no data');
      return Promise.resolve({
        ok: true,
        data: outcome.data,
        entries: 0,
        more: false,
        persons: {},
      });
    };
    let asked = 0;
    const model = guardModelProvider(
      createMockModelProvider({
        kind: 'obedient',
        respond: () => {
          asked += 1;
          return { liste: [] };
        },
      }).provider,
    );
    const warned: string[] = [];
    const result = await executeRun(
      prepared.run,
      {
        at: Date.UTC(2026, 10, 9, 5),
        period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
      },
      {
        read,
        model,
        policy: policyOf(),
        log: {
          debug: () => undefined,
          info: () => undefined,
          warn: (event) => {
            warned.push(event);
          },
          error: () => undefined,
        },
        clock: { now: () => Date.UTC(2026, 10, 9, 5) },
      },
      new AbortController().signal,
    );
    expect(result).toEqual({
      kind: 'failed',
      step: 'model',
      code: 'run_prompt_too_large',
      final: true,
    });
    expect(asked).toBe(0);
    expect(warned).toContain('run_prompt_too_large');
  });

  // Without the reason, an answer outside the schema of the routine looked
  // the same as a vendor that ignores the schema (ADR 0033).
  it.each([
    [
      'a rejection',
      new ModelRejectionError('schema', 'Off.'),
      { rejection: 'schema' },
    ],
    ['a plain error', new EccliumError('validation', 'Off.'), {}],
  ])(
    'logs why the answers of the model did not count, where the adapter knows it (%s)',
    async (_case, thrown, extra) => {
      const prepared = prepareRun(loadedOf(routineValue()), context());
      if (!prepared.ok) throw new Error(prepared.code);
      const read: RunRead = () => {
        const outcome = redactedOutcome({ events: [] });
        if (!outcome.ok) throw new Error('no data');
        return Promise.resolve({
          ok: true,
          data: outcome.data,
          entries: 0,
          more: false,
          persons: {},
        });
      };
      const mock = createMockModelProvider({
        kind: 'obedient',
        respond: () => ({ liste: [] }),
      }).provider;
      const model = guardModelProvider({
        ...mock,
        generate: () => Promise.reject(thrown),
      });
      const warned: [string, unknown][] = [];
      const result = await executeRun(
        prepared.run,
        {
          at: Date.UTC(2026, 10, 9, 5),
          period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
        },
        {
          read,
          model,
          policy: policyOf(),
          log: {
            debug: () => undefined,
            info: () => undefined,
            warn: (event, fields) => {
              warned.push([event, fields]);
            },
            error: () => undefined,
          },
          clock: { now: () => Date.UTC(2026, 10, 9, 5) },
        },
        new AbortController().signal,
      );
      expect(result).toEqual({
        kind: 'failed',
        step: 'model',
        code: 'validation',
        final: true,
      });
      expect(warned).toEqual([
        ['run_model_failed', { code: 'validation', ...extra, durationMs: 0 }],
      ]);
    },
  );

  it('renders a fixed text for a name the content policy refuses and logs how many', async () => {
    const prepared = prepareRun(loadedOf(routineValue()), context());
    if (!prepared.ok) throw new Error(prepared.code);
    const pseudonym = `p1_${'a'.repeat(39)}`;
    const read: RunRead = () => {
      const outcome = redactedOutcome({ events: [] });
      if (!outcome.ok) throw new Error('no data');
      return Promise.resolve({
        ok: true,
        data: outcome.data,
        entries: 0,
        more: false,
        persons: { [pseudonym]: 'Max v.Mustermann' },
      });
    };
    const warned: [string, unknown][] = [];
    const model = guardModelProvider(
      createMockModelProvider({
        kind: 'obedient',
        respond: () => ({
          liste: [
            { text: 'Probe', tag: '2026-11-16', zahl: 3, person: pseudonym },
          ],
        }),
      }).provider,
    );
    const result = await executeRun(
      prepared.run,
      {
        at: Date.UTC(2026, 10, 9, 5),
        period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
      },
      {
        read,
        model,
        policy: policyOf(),
        log: {
          debug: () => undefined,
          info: () => undefined,
          warn: (event, fields) => {
            warned.push([event, fields]);
          },
          error: () => undefined,
        },
        clock: { now: () => Date.UTC(2026, 10, 9, 5) },
      },
      new AbortController().signal,
    );
    expect(result.kind).toBe('rendered');
    expect(result.kind === 'rendered' && result.section).toContain(
      '(Name nicht darstellbar)',
    );
    expect(warned).toEqual([['run_names_hidden', { count: 1 }]]);
  });

  it('names a breach of the content policy before an unknown person in the same answer', async () => {
    const prepared = prepareRun(loadedOf(routineValue()), context());
    if (!prepared.ok) throw new Error(prepared.code);
    const read: RunRead = () => {
      const outcome = redactedOutcome({ events: [] });
      if (!outcome.ok) throw new Error('no data');
      return Promise.resolve({
        ok: true,
        data: outcome.data,
        entries: 0,
        more: false,
        persons: {},
      });
    };
    const model = guardModelProvider(
      createMockModelProvider({
        kind: 'obedient',
        respond: () => ({
          liste: [
            {
              text: 'siehe gemeinde.example',
              tag: '2026-11-16',
              zahl: 3,
              // A pseudonym of the right form that is none of the data.
              person: `p1_${'a'.repeat(39)}`,
            },
          ],
        }),
      }).provider,
    );
    const result = await executeRun(
      prepared.run,
      {
        at: Date.UTC(2026, 10, 9, 5),
        period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
      },
      {
        read,
        model,
        policy: policyOf(),
        log: {
          debug: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
        },
        clock: { now: () => Date.UTC(2026, 10, 9, 5) },
      },
      new AbortController().signal,
    );
    // Refused with its reasons, so that the audit says denied (ADR 0030).
    expect(result).toEqual({
      kind: 'failed',
      step: 'answer',
      code: 'run_content_refused',
      final: true,
      violations: ['webAddress'],
    });
  });
});

describe('the days of a run', () => {
  const trigger: Trigger = {
    at: Date.UTC(2026, 10, 9, 5),
    period: { isoWeek: '2026-W46', date: '2026-11-09', month: '2026-11' },
  };
  const runOf = (params: Record<string, unknown>): PreparedRun =>
    ({ inputs: [{ input: { params } }] }) as unknown as PreparedRun;

  it('counts the days the parameters name, with one day more on each side', () => {
    expect(
      runDaysOf(
        runOf({ calendarIds: [1], from: '+7d', to: '+35d' }),
        trigger,
        [],
      ),
    ).toEqual({ first: '2026-11-15', last: '2026-12-15' });
    expect(
      runDaysOf(
        runOf({ from: '2026-10-01', query: 'Gottesdienst', to: '-2d' }),
        trigger,
        [],
      ),
    ).toEqual({ first: '2026-09-30', last: '2026-11-08' });
  });

  it('counts a day or a moment in a field of the data named for a date, never a name, a text or a getter', () => {
    const behind = {};
    Object.defineProperty(behind, 'startDate', {
      enumerable: true,
      get: () => '1800-01-01',
    });
    const values = [
      {
        events: [
          { startDate: '2026-11-01T18:00:00Z', endDate: '2026-11-20' },
          {
            startDate: '2026-12-31T19:00:00Z',
            endDate: '2026-12-31T23:30:00Z',
          },
          { startDate: '2026-02-30T10:00:00Z', endDate: '1800-01-01 Fest' },
        ],
        assignments: [
          { person: { firstName: '1800-01-01', lastName: '1800-01-02' } },
        ],
        notes: [
          '<<data-abababababababab>>1800-01-01<</data-abababababababab>>',
          '1800-01-01',
        ],
        title: '1800-01-01',
        date: '1800-01-01',
        behind,
      },
    ];
    expect(
      runDaysOf(runOf({ from: '+0d', to: '+14d' }), trigger, [{ values }]),
    ).toEqual({ first: '2026-10-31', last: '2027-01-01' });
  });

  it('ends the days at the last day of the form', () => {
    expect(
      runDaysOf(runOf({ from: '+0d' }), trigger, [
        { values: [{ events: [{ endDate: '9999-12-31' }] }] },
      ]),
    ).toEqual({ first: '2026-11-08', last: '9999-12-31' });
  });

  it('names no days when neither the parameters nor the data name one', () => {
    expect(
      runDaysOf(runOf({ query: 'Gottesdienst' }), trigger, [
        { values: [{ events: [], more: false }] },
      ]),
    ).toBeUndefined();
  });

  it('turns a relative day and nothing else into a day', () => {
    expect(relativeDayOf('+14d', '2026-11-09')).toBe('2026-11-23');
    expect(relativeDayOf('-10d', '2026-03-05')).toBe('2026-02-23');
    expect(relativeDayOf('14d', '2026-11-09')).toBeUndefined();
    expect(isDay('2024-02-29')).toBe(true);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-11-09T10:00:00Z')).toBe(false);
  });

  it('says the days to the model in one line', () => {
    expect(datesRule({ first: '2026-11-15', last: '2026-12-15' })).toBe(
      'Every date in your answer is a day from 2026-11-15 to 2026-12-15, written as YYYY-MM-DD and taken from the data.',
    );
    expect(datesRule(undefined)).toBe(
      'The data of this run name no day. Write no entry that needs a date.',
    );
  });

  // A run with a block of a text and a date, on a model that answers the
  // day the test gives.
  const dated = (fields: Record<string, unknown>) => {
    const value = routineValue();
    return {
      ...value,
      generate: {
        ...value.generate,
        output: { blocks: { liste: { maxItems: 3, fields } } },
      },
    };
  };
  const execute = async (
    value: Record<string, unknown>,
    text: string,
    respond: () => unknown,
  ) => {
    const checked = checkRoutine(value);
    if (!checked.ok) throw new Error(checked.code);
    const parsed = parseTemplate(text, checked.routine.generate?.blocks ?? {});
    if (!parsed.ok) throw new Error(parsed.code);
    const prepared = prepareRun(
      {
        routine: checked.routine,
        prompt: 'Prompt.',
        template: parsed.template,
      },
      context(),
    );
    if (!prepared.ok) throw new Error(prepared.code);
    const read: RunRead = () => {
      const outcome = redactedOutcome({ events: [] });
      if (!outcome.ok) throw new Error('no data');
      return Promise.resolve({
        ok: true,
        data: outcome.data,
        entries: 0,
        more: false,
        persons: {},
      });
    };
    const mock = createMockModelProvider({ kind: 'obedient', respond });
    const result = await executeRun(
      prepared.run,
      trigger,
      {
        read,
        model: guardModelProvider(mock.provider),
        policy: policyOf(),
        log: {
          debug: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
        },
        clock: { now: () => trigger.at },
      },
      new AbortController().signal,
    );
    return { result, requests: mock.requests() };
  };

  it('gives the model the days and refuses an answer with a day outside them', async () => {
    const fields = {
      text: { type: 'text', maxLength: 40 },
      tag: { type: 'date' },
    };
    const text = '{{#liste}}\n- {{tag}} {{text}}\n{{/liste}}\n';
    const within = await execute(dated(fields), text, () => ({
      liste: [{ text: 'Gottesdienst', tag: '2026-11-15' }],
    }));
    expect(within.result).toMatchObject({ kind: 'rendered' });
    expect(within.result.kind === 'rendered' && within.result.section).toBe(
      '- 15\\.11.2026 Gottesdienst\n',
    );
    expect(within.requests[0]?.system).toBe(
      `${runSystemText}\nEvery date in your answer is a day from 2026-11-08 to 2026-11-24, written as YYYY-MM-DD and taken from the data.`,
    );

    const outside = await execute(dated(fields), text, () => ({
      liste: [{ text: 'Gottesdienst', tag: '1800-11-15' }],
    }));
    expect(outside.result).toEqual({
      kind: 'failed',
      step: 'model',
      code: 'validation',
      final: true,
    });
  });

  it('keeps the system text of the core for a routine without a date', async () => {
    const { result, requests } = await execute(
      dated({ text: { type: 'text', maxLength: 40 } }),
      '{{#liste}}\n- {{text}}\n{{/liste}}\n',
      () => ({ liste: [{ text: 'Gottesdienst' }] }),
    );
    expect(result).toMatchObject({ kind: 'rendered' });
    expect(requests[0]?.system).toBe(runSystemText);
  });
});
