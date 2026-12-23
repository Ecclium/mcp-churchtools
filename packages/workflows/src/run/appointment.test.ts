import type { Policy, Trigger } from '@ecclium/mcp-churchtools-core';
import { describe, expect, it } from 'vitest';

import { checkRoutine } from '../routine/check.js';
import { appointmentOf, type CalendarOutput } from './appointment.js';
import { executeRun, type RunPorts } from './execute.js';
import { prepareRun } from './prepare.js';

// The appointment of a run, from a routine as the check returns it
// (ADR 0084). The write with the core behind it is covered in the tests of
// the composition root.

const zone = 'Europe/Zurich';

const routineOf = (
  appointment: Record<string, unknown> = {},
  key = 'month',
) => {
  const checked = checkRoutine({
    schema: 'routine.v1',
    id: 'redaktionsschluss',
    schedule: '0 6 1 * *',
    output: {
      target: 'calendar',
      tool: 'ct_appointments_create',
      scope: { calendar: 'Redaktion' },
      appointment: {
        title: 'Redaktionsschluss Gemeindebrief {{month}}',
        day: '+14d',
        start: '18:00',
        end: '18:30',
        ...appointment,
      },
      idempotencyKey: `redaktionsschluss:{${key}}`,
    },
  });
  if (!checked.ok) throw new Error(`${checked.code} ${checked.field ?? ''}`);
  return checked.routine;
};

const outputOf = (...args: Parameters<typeof routineOf>): CalendarOutput => {
  const { output } = routineOf(...args);
  if (output.target !== 'calendar') throw new Error('no appointment');
  return output;
};

// The same texts and times as a request for a booking of a resource.
const bookingRoutine = () => {
  const { output } = routineOf();
  if (output.target !== 'calendar') throw new Error('no appointment');
  const checked = checkRoutine({
    schema: 'routine.v1',
    id: 'saal-reservation',
    schedule: '0 6 1 * *',
    output: {
      target: 'resource',
      tool: 'ct_bookings_create',
      scope: { resource: 'Saal' },
      booking: output.appointment,
      idempotencyKey: 'saal-reservation:{month}',
    },
  });
  if (!checked.ok) throw new Error(`${checked.code} ${checked.field ?? ''}`);
  return checked.routine;
};

const triggerOf = (date: string, isoWeek = '2026-W46'): Trigger => ({
  at: Date.parse(`${date}T05:00:00Z`),
  period: { isoWeek, date, month: date.slice(0, 7) },
});

const make = (
  output: CalendarOutput,
  trigger: Trigger,
  over: Partial<Parameters<typeof appointmentOf>[2]> = {},
) =>
  appointmentOf(output, trigger, {
    timeZone: zone,
    contacts: new Set(),
    now: trigger.at,
    preview: false,
    ...over,
  });

describe('the appointment of a run', () => {
  it('counts the day from the first of the month and names its month', () => {
    const made = make(outputOf(), triggerOf('2026-11-01'));
    expect(made).toEqual({
      ok: true,
      appointment: {
        title: 'Redaktionsschluss Gemeindebrief November 2026',
        startDate: '2026-11-15T17:00:00Z',
        endDate: '2026-11-15T17:30:00Z',
      },
      preview: [
        'Termin im Kalender «Redaktion»',
        'Titel: Redaktionsschluss Gemeindebrief November 2026',
        'Zeit: Sonntag, 15.11.2026, 18:00 bis 18:30 (Europe/Zurich)',
      ].join('\n'),
    });
  });

  // A later run of the same period must give the same title, start and end,
  // by which the write guard knows the appointment again.
  it('gives the same appointment for every trigger of a period', () => {
    const first = make(outputOf(), triggerOf('2026-11-01'));
    expect(make(outputOf(), triggerOf('2026-11-12', '2026-W46'))).toEqual(
      first,
    );
    const week = outputOf({ day: '+3d', title: 'Probe {{period}}' }, 'isoWeek');
    const monday = make(week, triggerOf('2026-11-09'));
    expect(monday).toMatchObject({
      appointment: {
        title: 'Probe 2026-W46',
        startDate: '2026-11-12T17:00:00Z',
      },
    });
    // The Sunday that ends the week.
    expect(
      make(week, triggerOf('2026-11-15'), { now: Date.UTC(2026, 10, 9) }),
    ).toEqual(monday);
  });

  it('counts from the day itself, over the end of a year, and names the month of the appointment', () => {
    expect(
      make(outputOf({ day: '+30d' }, 'date'), triggerOf('2026-12-15')),
    ).toMatchObject({
      appointment: {
        title: 'Redaktionsschluss Gemeindebrief Januar 2027',
        startDate: '2027-01-14T17:00:00Z',
      },
    });
  });

  it('keeps the time on the clock in summer and in winter', () => {
    for (const [date, start] of [
      ['2026-07-01', '2026-07-15T16:00:00Z'],
      ['2026-12-01', '2026-12-15T17:00:00Z'],
    ] as const) {
      expect(make(outputOf(), triggerOf(date))).toMatchObject({
        appointment: { startDate: start },
      });
    }
  });

  it('keeps the length when the clock leaves out the start', () => {
    // On 28.03.2027 the clock goes from 02:00 to 03:00.
    expect(
      make(
        outputOf({ day: '+27d', start: '02:30', end: '03:15' }),
        triggerOf('2027-03-01'),
      ),
    ).toMatchObject({
      appointment: {
        startDate: '2027-03-28T01:30:00Z',
        endDate: '2027-03-28T02:15:00Z',
      },
    });
  });

  it('fills the placeholders of a description of several lines', () => {
    const made = make(
      outputOf({ description: 'Texte für {{month}}.\nLauf {{period}}.' }),
      triggerOf('2026-11-01'),
    );
    expect(made).toMatchObject({
      appointment: { description: 'Texte für November 2026.\nLauf 2026-11.' },
    });
    expect(made.ok && made.preview).toContain(
      'Beschreibung:\nTexte für November 2026.\nLauf 2026-11.',
    );
  });

  it('refuses an appointment that has ended, and shows it in a preview', () => {
    const trigger = triggerOf('2026-11-01');
    const end = Date.parse('2026-11-15T17:30:00Z');
    expect(make(outputOf(), trigger, { now: end - 1 }).ok).toBe(true);
    expect(make(outputOf(), trigger, { now: end })).toEqual({
      ok: false,
      code: 'run_appointment_past',
    });
    const shown = make(outputOf(), trigger, { now: end, preview: true });
    expect(shown.ok && shown.preview.split('\n').at(-1)).toBe(
      'Dieser Termin ist schon vorbei. Ein Lauf legt ihn nicht an.',
    );
  });

  it('gives a booking the same texts and times, and names its resource', () => {
    const { output } = bookingRoutine();
    if (output.target !== 'resource') throw new Error('no booking');
    const trigger = triggerOf('2026-11-01');
    const booked = make(output, trigger);
    const appointed = make(outputOf(), trigger);
    if (!booked.ok || !appointed.ok) throw new Error('refused');
    expect(booked.appointment).toEqual(appointed.appointment);
    expect(booked.preview.split('\n')[0]).toBe(
      'Buchungsanfrage für die Ressource «Saal»',
    );
    const end = Date.parse('2026-11-15T17:30:00Z');
    expect(make(output, trigger, { now: end })).toEqual({
      ok: false,
      code: 'run_appointment_past',
    });
    const shown = make(output, trigger, { now: end, preview: true });
    expect(shown.ok && shown.preview.split('\n').at(-1)).toBe(
      'Diese Zeit ist schon vorbei. Ein Lauf fragt die Buchung nicht an.',
    );
  });

  it('refuses texts the content policy refuses, each reason once', () => {
    expect(
      make(
        outputOf({
          title: 'Infos auf www.example.org',
          description: 'Siehe www.example.org',
        }),
        triggerOf('2026-11-01'),
      ),
    ).toEqual({
      ok: false,
      code: 'run_content_refused',
      violations: ['webAddress'],
    });
    const mail = outputOf({ description: 'An max.mustermann@example.org' });
    expect(make(mail, triggerOf('2026-11-01')).ok).toBe(false);
  });
});

describe('a run with an appointment', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    routine: 'redaktionsschluss',
    credential: 'termine',
    modelRedaction: 'strict',
    target: { kind: 'calendar', id: 8, name: 'Redaktion' },
    tools: ['ct_appointments_create'],
    maxPerRun: 1,
    maxPerDay: 2,
    ...over,
  });
  const policyOf = (...entries: readonly unknown[]) =>
    ({
      schema: 'policy.v1',
      interactive: { readBudgetPerDay: 200, targets: [] },
      unattended: entries,
    }) as unknown as Policy;
  const prepare = (policy: Policy, preview = false, appointment = {}) =>
    prepareRun(
      { routine: routineOf(appointment) },
      { tool: () => undefined, policy, models: new Set(), preview },
    );
  const portsOf = (policy: Policy) => {
    const events: string[] = [];
    const log = (event: string) => void events.push(event);
    const never = () => Promise.reject(new Error('A run read or asked.'));
    const ports: RunPorts = {
      read: never,
      checks: { timeZone: zone } as unknown as NonNullable<RunPorts['checks']>,
      policy,
      log: { debug: log, info: log, warn: log, error: log },
      clock: { now: () => Date.UTC(2026, 10, 1, 5) },
    };
    return { ports, events };
  };
  const trigger = triggerOf('2026-11-01');
  const { signal } = new AbortController();

  it('starts with the entry of its calendar, also past the last day of it', () => {
    for (const over of [{}, { until: '2026-01-31' }]) {
      const prepared = prepare(policyOf(entry(over)));
      if (!prepared.ok) throw new Error(prepared.code);
      expect(prepared.run).toMatchObject({
        credential: 'termine',
        target: { target: { kind: 'calendar', id: 8 } },
      });
      expect(prepared.run).not.toHaveProperty('model');
    }
  });

  it.each([
    ['no entry', []],
    [
      'an entry for another calendar',
      [entry({ target: { kind: 'calendar', id: 9, name: 'Jugend' } })],
    ],
    [
      'an entry for a category of the same name',
      [entry({ target: { kind: 'wiki_category', id: 8, name: 'Redaktion' } })],
    ],
    ['an entry for another tool', [entry({ tools: ['ct_other'] })]],
  ])('does not start with %s, but shows a preview', (_case, entries) => {
    expect(prepare(policyOf(...entries))).toEqual({
      ok: false,
      code: 'run_target_unlisted',
      field: 'output.scope',
    });
    expect(prepare(policyOf(...entries), true).ok).toBe(true);
  });

  it('starts a booking only with the entry of its resource', () => {
    const target = { kind: 'resource', id: 13, name: 'Saal' };
    const start = (over: Record<string, unknown>) =>
      prepareRun(
        { routine: bookingRoutine() },
        {
          tool: () => undefined,
          policy: policyOf(
            entry({
              routine: 'saal-reservation',
              tools: ['ct_bookings_create'],
              target,
              ...over,
            }),
          ),
          models: new Set(),
          preview: false,
        },
      );
    const prepared = start({});
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.run).toMatchObject({ target: { target } });
    for (const over of [
      { target: { ...target, name: 'Beamer' } },
      { target: { kind: 'calendar', id: 13, name: 'Saal' } },
      { tools: ['ct_appointments_create'] },
    ]) {
      expect(start(over)).toMatchObject({
        ok: false,
        code: 'run_target_unlisted',
      });
    }
  });

  it('gives the appointment without a read and without a model', async () => {
    const policy = policyOf(entry());
    const prepared = prepare(policy);
    if (!prepared.ok) throw new Error(prepared.code);
    const { ports, events } = portsOf(policy);
    const result = await executeRun(prepared.run, trigger, ports, signal);
    expect(result).toMatchObject({
      kind: 'rendered',
      routineId: 'redaktionsschluss',
      period: '2026-11',
      section: expect.stringContaining('Termin im Kalender') as string,
      appointment: {
        title: 'Redaktionsschluss Gemeindebrief November 2026',
        startDate: '2026-11-15T17:00:00Z',
        endDate: '2026-11-15T17:30:00Z',
      },
      credential: 'termine',
      calls: 0,
    });
    expect(result).not.toHaveProperty('provider');
    expect(events).toEqual(['run_rendered']);
  });

  it('ends for good with a text the content policy refuses, and takes a contact of the policy', async () => {
    const run = async (policy: Policy) => {
      const prepared = prepare(policy, false, {
        description: 'Fragen an Telefon 000 000 12 34',
      });
      if (!prepared.ok) throw new Error(prepared.code);
      const { ports, events } = portsOf(policy);
      return {
        result: await executeRun(prepared.run, trigger, ports, signal),
        events,
      };
    };
    expect(await run(policyOf(entry()))).toEqual({
      result: {
        kind: 'failed',
        step: 'content',
        code: 'run_content_refused',
        final: true,
        violations: ['contact'],
      },
      events: ['run_appointment_refused'],
    });
    const named = {
      ...policyOf(entry()),
      interactive: {
        readBudgetPerDay: 200,
        targets: [],
        contacts: ['000 000 12 34'],
      },
    } as unknown as Policy;
    expect((await run(named)).result.kind).toBe('rendered');
  });
});
