/**
 * The clock of `ecclium doctor` (ADR 0080): how far the local clock is from
 * the clock of ChurchTools. It asks nothing of its own. It times the
 * answers the check of the rights reads anyway and takes the time
 * ChurchTools sent in their header `Date`.
 *
 * The header counts whole seconds, so the time of ChurchTools lies in the
 * second it names, and the answer may have come at any moment between
 * sending and receiving. The estimate takes the middle of both and keeps
 * half of each span as its uncertainty. A finding needs more than 60
 * seconds beyond that uncertainty, so a slow network never makes one.
 *
 * @packageDocumentation
 */
import {
  createHttpTransport,
  type HttpResponse,
  type HttpTransport,
  type HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';

/** The most a clock may be off before it is a finding, in milliseconds. */
export const maxClockOffsetMs = 60_000;

/** How the clock came out. */
export type ClockCheck =
  /** No answer of ChurchTools came. */
  | { readonly kind: 'none' }
  /** Answers came, none with a time doctor could read. */
  | { readonly kind: 'no_date' }
  | {
      readonly kind: 'measured';
      /**
       * The local clock minus the clock of ChurchTools, in milliseconds:
       * above zero the local clock is ahead.
       */
      readonly offsetMs: number;
      /** How far the true offset may lie from it, in milliseconds. */
      readonly uncertaintyMs: number;
    };

/**
 * Whether a measured clock is off by more than {@link maxClockOffsetMs},
 * whatever its uncertainty.
 *
 * @param check - How the clock came out.
 * @returns Whether it is a finding.
 * @example
 * ```ts
 * clockIsOff({ kind: 'measured', offsetMs: 120_500, uncertaintyMs: 500 }); // true
 * ```
 */
export function clockIsOff(check: ClockCheck): boolean {
  return (
    check.kind === 'measured' &&
    Math.abs(check.offsetMs) - check.uncertaintyMs > maxClockOffsetMs
  );
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const httpDate =
  /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/u;

/**
 * Reads a time in the one form HTTP sends today, such as
 * `Sun, 06 Dec 2026 10:00:00 GMT` (RFC 9110, section 5.6.7). Any other
 * form, a day that does not exist or a weekday that does not fit gives
 * undefined: a time doctor cannot read is never taken as fine.
 *
 * @param value - The value of the header, if there was one.
 * @returns The time in milliseconds since 1970, or undefined.
 * @example
 * ```ts
 * httpDateOf('Sun, 06 Dec 2026 10:00:00 GMT'); // 1796551200000
 * ```
 */
export function httpDateOf(value: string | undefined): number | undefined {
  const match = value === undefined ? null : httpDate.exec(value);
  if (match === null) return undefined;
  const [, weekday, day, month, year, hours, minutes, seconds] = match;
  const time = Date.UTC(
    Number(year),
    months.indexOf(month ?? ''),
    Number(day),
    Number(hours),
    Number(minutes),
    Number(seconds),
  );
  const date = new Date(time);
  // Date.UTC rolls a day such as 31 Feb or an hour 24 over into the next;
  // the parts read back then differ.
  return date.getUTCDate() === Number(day) &&
    date.getUTCHours() === Number(hours) &&
    date.getUTCMinutes() === Number(minutes) &&
    date.getUTCSeconds() === Number(seconds) &&
    weekdays[date.getUTCDay()] === weekday
    ? time
    : undefined;
}

/** A transport factory that times the answers, and what it measured. */
export interface ClockWatch {
  /** Builds the transport through the given factory, timing each answer. */
  readonly createTransport: (options: HttpTransportOptions) => HttpTransport;
  /** How the clock came out with the answers so far. */
  readonly check: () => ClockCheck;
}

/** One answer with the time of ChurchTools. */
interface Sample {
  readonly sent: number;
  readonly received: number;
  readonly date: number;
}

// The time of ChurchTools lies somewhere in the second the header names.
const halfSecond = 500;

/**
 * Wraps a factory of the transport so that it times every answer by the
 * local clock and keeps the one with the shortest wait, which gives the
 * smallest uncertainty. Answers with an error status count too: they carry
 * the time as well.
 *
 * @param now - The local clock, in milliseconds since 1970.
 * @param inner - The factory to wrap, by default the transport of core.
 * @returns The wrapping factory and the check of what it measured.
 * @example
 * ```ts
 * const clock = watchClock(() => Date.now());
 * await checkServerRights({ config, reading, createTransport: clock.createTransport });
 * clock.check();
 * ```
 */
export function watchClock(
  now: () => number,
  inner: (options: HttpTransportOptions) => HttpTransport = createHttpTransport,
): ClockWatch {
  let answers = 0;
  let best: Sample | undefined;
  const timed = async (
    send: () => Promise<HttpResponse>,
  ): Promise<HttpResponse> => {
    const sent = now();
    const response = await send();
    const received = now();
    answers += 1;
    const date = httpDateOf(response.headers.date);
    // A clock that stepped back during the call measures nothing.
    if (
      date !== undefined &&
      received >= sent &&
      (best === undefined || received - sent < best.received - best.sent)
    ) {
      best = { sent, received, date };
    }
    return response;
  };
  return Object.freeze({
    createTransport: (options: HttpTransportOptions): HttpTransport => {
      const transport = inner(options);
      const watched: HttpTransport = {
        get: (url, call) => timed(() => transport.get(url, call)),
        post: (url, call) => timed(() => transport.post(url, call)),
        put: (url, call) => timed(() => transport.put(url, call)),
        patch: (url, call) => timed(() => transport.patch(url, call)),
        delete: (url, call) => timed(() => transport.delete(url, call)),
        close: () => transport.close(),
        destroy: () => transport.destroy(),
      };
      return Object.freeze(watched);
    },
    check: (): ClockCheck => {
      if (best === undefined) {
        return Object.freeze({ kind: answers === 0 ? 'none' : 'no_date' });
      }
      const { sent, received, date } = best;
      return Object.freeze({
        kind: 'measured',
        offsetMs: (sent + received) / 2 - (date + halfSecond),
        uncertaintyMs: (received - sent) / 2 + halfSecond,
      });
    },
  });
}
