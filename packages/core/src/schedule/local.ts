/**
 * The instant a clock of a zone shows a day and a time (ADR 0084): the
 * way back of `wall.ts`.
 *
 * Where it stands in a run: when a routine with an appointment runs. The
 * routine names the time as people in the parish read it, and ChurchTools
 * takes UTC. At a change of summer time a time may be missing or stand on
 * the clock twice; both have one fixed answer here, so that every run of
 * one period gives the same appointment.
 *
 * @packageDocumentation
 */
import { isTimeZone } from '../config/variables.js';
import { createWallClock, naiveOf } from './wall.js';

const dayMs = 86_400_000;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * The instant at which a clock of a zone shows a day and a time.
 *
 * @param day - The day as `YYYY-MM-DD`.
 * @param clock - The time as `HH:MM`.
 * @param timeZone - `UTC` or a name of the time zone database, as
 *   `ECCLIUM_TIME_ZONE` takes it.
 * @returns Milliseconds since the Unix epoch. A time that stands on the
 *   clock twice is the first one. A time the clock leaves out moves
 *   forward by as much as the clock does, such as 02:30 to 03:30.
 * @throws {TypeError} When the zone, the day or the time has another form.
 * @example
 * ```ts
 * localInstant('2026-11-15', '18:00', 'Europe/Zurich');
 * // Date.UTC(2026, 10, 15, 17)
 * ```
 */
export function localInstant(
  day: string,
  clock: string,
  timeZone: string,
): number {
  if (!isTimeZone(timeZone)) throw new TypeError('The time zone is invalid.');
  const naive =
    dayPattern.test(day) && clockPattern.test(clock)
      ? Date.parse(`${day}T${clock}:00Z`)
      : Number.NaN;
  if (Number.isNaN(naive)) throw new TypeError('The day or time is invalid.');
  const wallOf = createWallClock(timeZone);
  // The instant with the offset the zone has a day before, and a day after:
  // the same but around a change of summer time.
  const [before, after] = [naive - dayMs, naive + dayMs].map(
    (at) => naive - (naiveOf(wallOf(at)) - at),
  ) as [number, number];
  const shown = [before, after].filter((at) => naiveOf(wallOf(at)) === naive);
  return shown.length === 0 ? before : Math.min(...shown);
}
