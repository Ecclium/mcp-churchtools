import { describe, expect, it } from 'vitest';

import { localInstant } from './local.js';

const zone = 'Europe/Zurich';

// The clock of Central Europe goes from 02:00 to 03:00 on 28.03.2027 and
// from 03:00 back to 02:00 on 25.10.2026.
describe('a time on the clock of a zone', () => {
  it.each([
    ['2026-11-15', '18:00', zone, Date.UTC(2026, 10, 15, 17)],
    ['2026-07-15', '18:00', zone, Date.UTC(2026, 6, 15, 16)],
    ['2026-07-15', '18:00', 'UTC', Date.UTC(2026, 6, 15, 18)],
    ['2026-07-15', '18:00', 'America/New_York', Date.UTC(2026, 6, 15, 22)],
    // The day of a change, before and after it.
    ['2026-10-25', '01:30', zone, Date.UTC(2026, 9, 24, 23, 30)],
    ['2026-10-25', '18:00', zone, Date.UTC(2026, 9, 25, 17)],
    ['2027-03-28', '18:00', zone, Date.UTC(2027, 2, 28, 16)],
    // The day before a change.
    ['2027-03-27', '18:00', zone, Date.UTC(2027, 2, 27, 17)],
  ])('reads %s %s in %s', (day, clock, timeZone, expected) => {
    expect(localInstant(day, clock, timeZone)).toBe(expected);
  });

  it('takes the first of two times the clock shows', () => {
    expect(localInstant('2026-10-25', '02:30', zone)).toBe(
      Date.UTC(2026, 9, 25, 0, 30),
    );
  });

  it('moves a time the clock leaves out by as much as the clock', () => {
    // 03:30 in summer time.
    expect(localInstant('2027-03-28', '02:30', zone)).toBe(
      Date.UTC(2027, 2, 28, 1, 30),
    );
  });

  it.each([
    ['2026-11-15', '18:00', 'Mars/Olympus'],
    ['2026-11-15', '24:00', zone],
    ['2026-11-15', '6:00', zone],
    ['15.11.2026', '18:00', zone],
    ['2026-13-01', '18:00', zone],
  ])('refuses %s %s in %s', (day, clock, timeZone) => {
    expect(() => localInstant(day, clock, timeZone)).toThrow(TypeError);
  });
});
