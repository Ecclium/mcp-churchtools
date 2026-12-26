/**
 * The check of free text in the level `strict` (ADR 0026, ADR 0069). A text
 * of the class `untrusted`, such as a page of the wiki or a note, has no
 * fields that say what it holds, so this check looks for what has the form
 * of an e-mail address, a phone number, an IBAN or a Swiss AHV number and
 * puts a visible marker in its place. It finds no names and no address of
 * a house: personal data in free text are only caught by their form.
 *
 * An IBAN counts only with a valid check sum and an AHV number only with a
 * valid check digit, so that not every run of digits goes. A phone number
 * starts with `+`, `(` or `0` and is never a date, as in the mask of the
 * escape hatch.
 *
 * Like the other masks it reads the text after NFKC and without hidden
 * characters, here in the readable view that the content policy reads as
 * well, character by character, without a regular expression over values
 * of the tenant.
 *
 * @packageDocumentation
 */
import {
  dateAt,
  isDayOfMonth,
  isPlausibleDate,
  phoneEndAt,
  textSeparatorRun,
} from './message.js';
import { readableView, removeHiddenCharacters } from './unicode.js';

/** What takes the place of each kind of find, in English like every text for the model. */
export const freeTextMarkers = Object.freeze({
  email: '[email masked]',
  phone: '[phone masked]',
  iban: '[IBAN masked]',
  ahv: '[AHV number masked]',
} as const);

/** The fewest characters of an IBAN, letters and digits counted. */
export const minIbanLength = 15;

/** The most characters of an IBAN, letters and digits counted. */
export const maxIbanLength = 34;

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;

const isUpper = (code: number): boolean => code >= 0x41 && code <= 0x5a;

const isLower = (code: number): boolean => code >= 0x61 && code <= 0x7a;

const isLetter = (code: number): boolean => isUpper(code) || isLower(code);

const isAlnum = (code: number): boolean => isDigit(code) || isLetter(code);

const isSpace = (code: number): boolean =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

const allDigits = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    if (!isDigit(text.charCodeAt(index))) return false;
  }
  return true;
};

// Characters that enclose an address in a sentence, as in the mask of
// messages.
const openers = '(<["\'';
const closers = ')>]"\'.,;:!?';

// An address: at least one character before the last @, and after it a
// dot with a last part of at least two characters that does not start
// with a digit, so that «Treffpunkt@19.30» stays. The last @, so that a
// handle such as @max@example.org counts as well. The domain may be in
// any script: strict hides more than the mask of standard reads.
const isAddress = (text: string): boolean => {
  const at = text.lastIndexOf('@');
  if (at < 1) return false;
  const domain = text.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  if (dot < 1) return false;
  const last = domain.slice(dot + 1);
  return last.length >= 2 && !isDigit(last.charCodeAt(0));
};

/** What a find in free text is. */
export type PersonalDataKind = keyof typeof freeTextMarkers;

/** One find in a normalised text: what it is and where it stands. */
export interface PersonalDataFind {
  /** What the find is. */
  readonly kind: PersonalDataKind;
  /** The index of its first character. */
  readonly start: number;
  /** The index after its last character. */
  readonly end: number;
}

// The address in a word, without what encloses it, or undefined.
const addressIn = (
  text: string,
  wordStart: number,
  wordEnd: number,
): PersonalDataFind | undefined => {
  let start = wordStart;
  let end = wordEnd;
  while (start < end && openers.includes(text.charAt(start))) start += 1;
  while (end > start && closers.includes(text.charAt(end - 1))) end -= 1;
  return isAddress(text.slice(start, end))
    ? { kind: 'email', start, end }
    : undefined;
};

const findAddresses = (text: string): PersonalDataFind[] => {
  const finds: PersonalDataFind[] = [];
  let index = 0;
  while (index < text.length) {
    if (isSpace(text.charCodeAt(index))) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < text.length && !isSpace(text.charCodeAt(end))) end += 1;
    const find = text.slice(index, end).includes('@')
      ? addressIn(text, index, end)
      : undefined;
    if (find !== undefined) finds.push(find);
    index = end;
  }
  return finds;
};

// The value of a letter or digit in the check sum of an IBAN: a digit is
// itself, a letter 10 for A up to 35 for Z, in either case.
const ibanValue = (code: number): number =>
  isDigit(code)
    ? code - 0x30
    : (isUpper(code) ? code - 0x41 : code - 0x61) + 10;

/**
 * Whether letters and digits pass the check of ISO 7064 that an IBAN
 * carries: the first four moved to the end, every letter as two digits,
 * the whole number leaves 1 when divided by 97.
 *
 * @param chars - The letters and digits of the IBAN, without spaces.
 * @returns Whether the check sum fits.
 * @example
 * ```ts
 * ibanCheckSumFits(candidate); // true for an IBAN without a typo
 * ```
 */
export function ibanCheckSumFits(chars: string): boolean {
  let rest = 0;
  for (let step = 0; step < chars.length; step += 1) {
    const value = ibanValue(chars.charCodeAt((step + 4) % chars.length));
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

// The end of an IBAN that starts at the index, or -1. It reads two
// letters, two digits and then letters and digits, either in one run, as
// an IBAN is stored, or in groups of four with one space between them and
// a last group of one to four, as it is printed. From the longest printed
// form down to the shortest, the first that has a valid check sum counts,
// so that a word of four characters after the IBAN is no part of it.
const ibanEndAt = (text: string, start: number): number => {
  if (
    !isLetter(text.charCodeAt(start)) ||
    !isLetter(text.charCodeAt(start + 1)) ||
    !isDigit(text.charCodeAt(start + 2)) ||
    !isDigit(text.charCodeAt(start + 3))
  ) {
    return -1;
  }
  let end = start + 4;
  if (isAlnum(text.charCodeAt(end))) {
    while (isAlnum(text.charCodeAt(end))) end += 1;
    const chars = text.slice(start, end);
    return chars.length >= minIbanLength &&
      chars.length <= maxIbanLength &&
      ibanCheckSumFits(chars)
      ? end
      : -1;
  }
  // The printed form: the ends of the groups and the letters and digits
  // up to each.
  const ends: { readonly end: number; readonly chars: string }[] = [];
  let chars = text.slice(start, end);
  while (text.charCodeAt(end) === 0x20 && chars.length < maxIbanLength) {
    let groupEnd = end + 1;
    while (groupEnd - end - 1 < 5 && isAlnum(text.charCodeAt(groupEnd))) {
      groupEnd += 1;
    }
    const size = groupEnd - end - 1;
    if (size < 1 || size > 4) break;
    chars += text.slice(end + 1, groupEnd);
    end = groupEnd;
    ends.push({ end, chars });
    if (size < 4) break;
  }
  for (let index = ends.length - 1; index >= 0; index -= 1) {
    const candidate = ends[index] as (typeof ends)[number];
    if (
      candidate.chars.length >= minIbanLength &&
      candidate.chars.length <= maxIbanLength &&
      ibanCheckSumFits(candidate.chars)
    ) {
      return candidate.end;
    }
  }
  return -1;
};

/**
 * Whether thirteen digits pass the check digit of EAN-13 that an AHV
 * number carries: the first twelve weighted 1 and 3 in turn, and the last
 * digit brings their sum to a multiple of ten.
 *
 * @param digits - Exactly thirteen digits.
 * @returns Whether the check digit fits.
 * @example
 * ```ts
 * ahvCheckDigitFits(candidate); // true for an AHV number without a typo
 * ```
 */
export function ahvCheckDigitFits(digits: string): boolean {
  if (digits.length !== 13 || !allDigits(digits)) return false;
  let sum = 0;
  for (let index = 0; index < 12; index += 1) {
    sum += (digits.charCodeAt(index) - 0x30) * (index % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10 === digits.charCodeAt(12) - 0x30;
}

// The lengths of the groups of a printed AHV number: 756.1234.5678.97.
const ahvGroups: readonly number[] = Object.freeze([3, 4, 4, 2]);

// The end of an AHV number that starts at the index, or -1: 756 and ten
// more digits, in one run or in the groups 3, 4, 4 and 2 with the same dot,
// space or hyphen between them, with a valid check digit and no digit right
// after it.
const ahvEndAt = (text: string, start: number): number => {
  if (text.slice(start, start + 3) !== '756') return -1;
  let digits: string;
  let end: number;
  const separator = text.charCodeAt(start + 3);
  if (separator === 0x2e || separator === 0x20 || separator === 0x2d) {
    digits = '';
    end = start;
    for (const [index, size] of ahvGroups.entries()) {
      if (index > 0) {
        if (text.charCodeAt(end) !== separator) return -1;
        end += 1;
      }
      const group = text.slice(end, end + size);
      if (group.length !== size || !allDigits(group)) return -1;
      digits += group;
      end += size;
    }
  } else {
    end = start + 13;
    digits = text.slice(start, end);
  }
  if (isDigit(text.charCodeAt(end))) return -1;
  return ahvCheckDigitFits(digits) ? end : -1;
};

// A run of digits and the signs after it, up to the next digit.
interface RunPart {
  readonly digits: string;
  readonly after: string;
}

const partsOf = (run: string): readonly RunPart[] => {
  const parts: RunPart[] = [];
  let index = 0;
  while (index < run.length) {
    let end = index;
    while (end < run.length && isDigit(run.charCodeAt(end))) end += 1;
    let next = end;
    while (next < run.length && !isDigit(run.charCodeAt(next))) next += 1;
    parts.push({ digits: run.slice(index, end), after: run.slice(end, next) });
    index = next;
  }
  return parts;
};

// The value of a part of one or two digits, or -1 for a longer one.
const shortValue = (part: RunPart | undefined): number =>
  part !== undefined && part.digits.length <= 2 ? Number(part.digits) : -1;

const isDateSign = (after: string): boolean =>
  after === '.' || after === '/' || after === '-';

// The hyphen and the dashes that NFKC leaves, between two days of a range.
const isRangeMark = (code: number): boolean =>
  code === 0x2d ||
  code === 0x2010 ||
  code === 0x2012 ||
  code === 0x2013 ||
  code === 0x2014 ||
  code === 0x2212;

// How many parts from the index make one date or time, in each way they
// can, with the ranges of the date check of the masks:
// - 3: a date with its year, 01.10.2026, the same sign twice, the year from
//   1000 to 2999;
// - 2: a day and a month, 05.03., the last part of the run or followed by
//   a dot;
// - 2: a time, 19.30, the hour up to 23 and the minute in two digits up to
//   59;
// - 1: a day that opens a range of days, 01.- in 01.-03.10.2026, also with
//   spaces around the hyphen.
const datePartSizes = (
  parts: readonly RunPart[],
  index: number,
): readonly number[] => {
  const first = parts[index] as RunPart;
  const second = parts[index + 1];
  const third = parts[index + 2];
  const one = shortValue(first);
  const two = shortValue(second);
  const range = first.after.slice(1).trim();
  const sizes: number[] = [];
  if (
    second !== undefined &&
    third !== undefined &&
    isDateSign(first.after) &&
    second.after === first.after &&
    third.digits.length === 4 &&
    isPlausibleDate(third.digits, two, one)
  ) {
    sizes.push(3);
  }
  if (
    second !== undefined &&
    first.after === '.' &&
    (index + 2 === parts.length || second.after.startsWith('.')) &&
    isDayOfMonth(two, one)
  ) {
    sizes.push(2);
  }
  if (
    second !== undefined &&
    first.after === '.' &&
    one >= 0 &&
    one <= 23 &&
    second.digits.length === 2 &&
    two <= 59
  ) {
    sizes.push(2);
  }
  if (
    first.after.startsWith('.') &&
    range.length === 1 &&
    isRangeMark(range.charCodeAt(0)) &&
    one >= 1 &&
    one <= 31
  ) {
    sizes.push(1);
  }
  return sizes;
};

// Whether a run that starts with a digit is a date, a range of days or a
// time rather than a phone number: every part of it belongs to a date with its
// year, a day and a month, a time or the first day of a range, as in
// 01.-03.10.2026, 05.03. 19.30 or 09.30-10.30. A part that cannot be a
// day, a month, a year from 1000 to 2999, an hour or a minute makes it a
// phone number, as does a group of three digits or a run with spaces only.
const isDateOrTime = (run: string): boolean => {
  const parts = partsOf(run);
  // Whether the parts from each index on read as dates and times, from the
  // end, so that each index is looked at once.
  const read = Array.from({ length: parts.length + 1 }, () => false);
  read[parts.length] = true;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    read[index] = datePartSizes(parts, index).some(
      (size) => read[index + size] === true,
    );
  }
  return read[0] === true;
};

/**
 * Looks for a phone number in a text of ChurchTools that starts at the
 * index with a `+`, an opening bracket or a `0`, and tells it from dates
 * and times such as `01.10. - 03.10.2026` or `(09.30 - 10.30)`. The check
 * of `strict` and the mask of the escape hatch share it (ADR 0067, ADR
 * 0069).
 *
 * A caller goes on after the run in both cases. Read again from every 0 in
 * it, a long run would take time that grows with the square of its length.
 *
 * @param text - A text.
 * @param index - Where the number would start.
 * @returns The end of the run and whether it is a phone number, or
 *   `undefined` when no run with enough digits starts there.
 */
export const phoneRunAt = (
  text: string,
  index: number,
): { readonly end: number; readonly phone: boolean } | undefined => {
  const code = text.charCodeAt(index);
  if (code !== 0x2b && code !== 0x28 && code !== 0x30) return undefined;
  // A bracket opens a number such as (000) 000 12 34, not a date in
  // brackets, which the next sign starts.
  const digits = code === 0x28 ? index + 1 : index;
  if (code === 0x28 && dateAt(text, digits) !== undefined) return undefined;
  const end = phoneEndAt(text, index, textSeparatorRun);
  if (end === -1) return undefined;
  return {
    end,
    phone: code === 0x2b || !isDateOrTime(text.slice(digits, end)),
  };
};

// IBAN, AHV numbers and phone numbers in a text whose addresses are
// already masked. An IBAN starts where no letter or digit stands before
// it, a number where no digit does. A date is passed over as it is, so
// that 01.10.2026 never reads as a phone number, as in the mask of the
// escape hatch, also in brackets, and a range of days or a time that
// starts with 0 stays as well.
const findNumbers = (text: string): PersonalDataFind[] => {
  const finds: PersonalDataFind[] = [];
  let index = 0;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    const before = index === 0 ? 0x20 : text.charCodeAt(index - 1);
    if (isLetter(code) && !isAlnum(before)) {
      const end = ibanEndAt(text, index);
      if (end !== -1) {
        finds.push({ kind: 'iban', start: index, end });
        index = end;
        continue;
      }
    }
    const runStart = !isDigit(before);
    if (runStart && isDigit(code)) {
      const end = ahvEndAt(text, index);
      if (end !== -1) {
        finds.push({ kind: 'ahv', start: index, end });
        index = end;
        continue;
      }
      const date = dateAt(text, index);
      if (date !== undefined) {
        index = date.end;
        continue;
      }
    }
    // An AHV number in brackets starts at the next sign.
    const bracketed = code === 0x28 && ahvEndAt(text, index + 1) !== -1;
    const run = runStart && !bracketed ? phoneRunAt(text, index) : undefined;
    if (run !== undefined) {
      if (run.phone) finds.push({ kind: 'phone', start: index, end: run.end });
      index = run.end;
      continue;
    }
    index += 1;
  }
  return finds;
};

/**
 * Finds every e-mail address, IBAN, AHV number and phone number in a text
 * that is already normalised with NFKC and free of hidden characters, as
 * the check of `strict` reads it (ADR 0069). The content policy uses the
 * same finds to keep contact data out of texts that Ecclium writes (ADR
 * 0030), so that both see exactly the same.
 *
 * Numbers are looked for in the text with a marker in place of each
 * address, as the mask has always read it: a digit of an address never
 * starts or continues a number, and no number reaches into an address.
 *
 * @param value - The normalised text.
 * @returns The finds, ordered by where they start, without overlaps.
 * @example
 * ```ts
 * findPersonalData('Kontakt: max.mustermann@example.org');
 * // [{ kind: 'email', start: 9, end: 35 }]
 * ```
 */
export function findPersonalData(value: string): readonly PersonalDataFind[] {
  const addresses = findAddresses(value);
  let masked = '';
  let from = 0;
  // Where each marker stands in the masked text, and the address it covers.
  const markers: { readonly at: number; readonly address: PersonalDataFind }[] =
    [];
  for (const address of addresses) {
    masked += value.slice(from, address.start);
    markers.push({ at: masked.length, address });
    masked += freeTextMarkers.email;
    from = address.end;
  }
  masked += value.slice(from);
  // A number never touches a marker: it ends on a digit and has none
  // inside, so every index of a find lies before or after each marker. The
  // finds come in order, so the shift only grows.
  let passed = 0;
  let shift = 0;
  const original = (index: number): number => {
    while (passed < markers.length) {
      const { at, address } = markers[passed] as (typeof markers)[number];
      if (at >= index) break;
      shift += address.end - address.start - freeTextMarkers.email.length;
      passed += 1;
    }
    return index + shift;
  };
  const numbers = findNumbers(masked).map((find): PersonalDataFind => ({
    kind: find.kind,
    start: original(find.start),
    end: original(find.end),
  }));
  return [...addresses, ...numbers].sort((a, b) => a.start - b.start);
}

/**
 * Checks a free text of the level `strict` and puts a marker in place of
 * every e-mail address, IBAN, AHV number and phone number it finds (ADR
 * 0069). It looks at the text after NFKC, without hidden characters and
 * in the {@link readableView} the content policy reads as well, so that
 * digits and signs of full width, an invisible character, a selector of a
 * variant, a keycap or a blank sign inside a number do not slip past. A
 * text it finds nothing in comes back as it was; one it finds something in
 * comes back normalised, with the markers.
 *
 * @param text - A text of the class `untrusted`, already cleaned of hidden
 *   characters.
 * @returns The text, with {@link freeTextMarkers} where it found something.
 * @example
 * ```ts
 * maskFreeText('Kontakt: max.mustermann@example.org, 000 000 12 34');
 * // 'Kontakt: [email masked], [phone masked]'
 * ```
 */
export function maskFreeText(text: string): string {
  const value = removeHiddenCharacters(text.normalize('NFKC')).text;
  const view = readableView(value);
  const finds = findPersonalData(view.text);
  if (finds.length === 0) return text;
  // Each find is cut out of the normalised text, so that a selector of an
  // emoji elsewhere stays. Its end reaches to the next sign the view kept,
  // so a selector or keycap after its last digit goes with it.
  const at = (index: number): number => view.at[index] as number;
  let masked = '';
  let from = 0;
  for (const find of finds) {
    masked += value.slice(from, at(find.start)) + freeTextMarkers[find.kind];
    from = at(find.end);
  }
  return masked + value.slice(from);
}
