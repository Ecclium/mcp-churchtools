/**
 * The appointment or the booking of a run, from the routine and the period
 * alone (ADR 0084).
 *
 * Where it stands in a run: in place of the inputs, the model and the
 * template. The routine states title, day, times and description itself;
 * this module counts the day from the start of the period, fills the
 * placeholders and turns the times on the clock of the configured zone
 * into UTC, as ChurchTools takes them.
 *
 * Why the day counts from the start of the period and not from the
 * trigger: the write guard knows an appointment again by its title, its
 * start and its end, and a booking alike. Two runs of one period must therefore
 * give exactly the same three, also when the schedule fires more than once in
 * it or an operator runs the routine by hand on another day.
 *
 * @packageDocumentation
 */
import {
  checkRunLines,
  checkRunText,
  localInstant,
  spanTextOf,
  type Trigger,
} from '@ecclium/mcp-churchtools-core';
import type { ContentViolationKind } from '@ecclium/mcp-churchtools-plugin-api';

import type { RoutineOutput } from '../routine/schema.js';
import { relativeDayOf } from './days.js';

/** An appointment or a booking as a run writes it, its times in UTC. */
export interface RunAppointment {
  readonly title: string;
  /** Such as `2026-11-15T17:00:00Z`. */
  readonly startDate: string;
  readonly endDate: string;
  readonly description?: string;
}

/** The appointment with the text a preview shows, or why there is none. */
export type AppointmentResult =
  | {
      readonly ok: true;
      readonly appointment: RunAppointment;
      readonly preview: string;
    }
  | {
      readonly ok: false;
      readonly code: 'run_content_refused';
      readonly violations: readonly ContentViolationKind[];
    }
  | { readonly ok: false; readonly code: 'run_appointment_past' };

/** The output of a routine that writes an appointment or a booking. */
export type CalendarOutput = Extract<
  RoutineOutput,
  { readonly target: 'calendar' | 'resource' }
>;

// A fixed list and not the locale data of the runtime: the month stands in
// the title, by which a later run finds the appointment again.
const months: readonly string[] = Object.freeze([
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
]);

// The first day of the period of a key: the first of the month, the Monday
// of the week or the day itself.
const firstDayOf = (
  period: CalendarOutput['period'],
  { date, month }: Trigger['period'],
): string => {
  if (period === 'month') return `${month}-01`;
  if (period === 'date') return date;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return relativeDayOf(`-${String(weekday)}d`, date) as string;
};

const utc = (ms: number): string =>
  new Date(ms).toISOString().replace('.000Z', 'Z');

/**
 * Makes the appointment or the booking of a run.
 *
 * @param output - The output of the routine.
 * @param trigger - The trigger the run serves.
 * @param options - The zone of the times, the contact values the texts may
 *   hold and the time of the run.
 * @param options.timeZone - The zone of the configuration.
 * @param options.contacts - The keys of the contact values of the policy.
 * @param options.now - Milliseconds since the Unix epoch.
 * @param options.preview - Whether the run only shows the appointment.
 * @returns The appointment with its preview, `run_content_refused` with
 *   the reasons of the content policy, or `run_appointment_past` for one
 *   that has ended already, which no one could still attend. A preview
 *   shows that one as well and says so: the last trigger, whose period it
 *   takes, may lie weeks back.
 * @example
 * ```ts
 * const made = appointmentOf(output, trigger, { timeZone, contacts, now, preview: false });
 * if (made.ok) show(made.preview);
 * ```
 */
export function appointmentOf(
  output: CalendarOutput,
  trigger: Trigger,
  options: {
    readonly timeZone: string;
    readonly contacts: ReadonlySet<string>;
    readonly now: number;
    readonly preview: boolean;
  },
): AppointmentResult {
  const { timeZone, contacts } = options;
  const booking = output.target === 'resource';
  const stated = booking ? output.booking : output.appointment;
  const day = relativeDayOf(
    stated.day,
    firstDayOf(output.period, trigger.period),
  ) as string;
  const fill = (text: string): string =>
    text
      .replaceAll('{{period}}', trigger.period[output.period])
      .replaceAll(
        '{{month}}',
        `${months[Number(day.slice(5, 7)) - 1] as string} ${day.slice(0, 4)}`,
      );

  const title = checkRunText(fill(stated.title), contacts);
  const description =
    stated.description === undefined
      ? undefined
      : checkRunLines(fill(stated.description), contacts);
  const violations = [title, description].flatMap((checked) =>
    checked === undefined || checked.ok ? [] : checked.violations,
  );
  if (!title.ok || (description !== undefined && !description.ok)) {
    return Object.freeze({
      ok: false,
      code: 'run_content_refused',
      violations: Object.freeze([...new Set(violations)]),
    });
  }

  const start = localInstant(day, stated.start, timeZone);
  let end = localInstant(day, stated.end, timeZone);
  // Only when the clock leaves out the hour of the start but not that of
  // the end: the appointment then keeps its length.
  if (end <= start) {
    end =
      start +
      localInstant(day, stated.end, 'UTC') -
      localInstant(day, stated.start, 'UTC');
  }
  const past = end <= options.now;
  if (past && !options.preview) {
    return Object.freeze({ ok: false, code: 'run_appointment_past' });
  }

  const appointment: RunAppointment = Object.freeze({
    title: title.text,
    startDate: utc(start),
    endDate: utc(end),
    ...(description === undefined ? {} : { description: description.text }),
  });
  const preview = [
    booking
      ? `Buchungsanfrage für die Ressource «${output.scope.resource}»`
      : `Termin im Kalender «${output.scope.calendar}»`,
    `Titel: ${appointment.title}`,
    `Zeit: ${spanTextOf(appointment.startDate, appointment.endDate, timeZone)}`,
    ...(description === undefined ? [] : ['Beschreibung:', description.text]),
    ...(past
      ? [
          booking
            ? 'Diese Zeit ist schon vorbei. Ein Lauf fragt die Buchung nicht an.'
            : 'Dieser Termin ist schon vorbei. Ein Lauf legt ihn nicht an.',
        ]
      : []),
  ].join('\n');
  return Object.freeze({ ok: true, appointment, preview });
}
