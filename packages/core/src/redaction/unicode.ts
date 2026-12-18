/**
 * Removes characters a reader cannot see from text of ChurchTools (ADR
 * 0024). Tag characters, controls of the writing direction and characters
 * of zero width can carry instructions to a model that a person reading the
 * same text never sees.
 *
 * @packageDocumentation
 */

/** What {@link removeHiddenCharacters} returns. */
export interface CleanedText {
  /** The text without hidden characters. */
  readonly text: string;
  /** How many characters were removed, counted in code points. */
  readonly removed: number;
}

// Character by character instead of a regular expression, because the text
// comes from the tenant and the legacy statics of RegExp such as RegExp.$_
// would keep it. Code points, not code units: the tag characters lie
// outside the basic plane.
const isVariationSelector = (codePoint: number): boolean =>
  codePoint >= 0xfe00 && codePoint <= 0xfe0f;

// A space or a line break, which a variation selector does not change.
const blankBefore = /^[\s\u2800]$/u;

// `previous` is the last code point kept, undefined at the start.
const isHidden = (
  codePoint: number,
  next: number | undefined,
  previous: number | undefined,
): boolean => {
  // One variation selector changes the sign before it; a run of them, or
  // one with no sign or a blank before it, shows nothing and can carry a
  // message.
  if (isVariationSelector(codePoint)) {
    return (
      previous === undefined ||
      isVariationSelector(previous) ||
      blankBefore.test(String.fromCodePoint(previous))
    );
  }
  // A carriage return stays only as part of a line break CR LF, so that
  // text written on Windows gets no note for every line.
  if (codePoint === 0x0d) return next !== 0x0a;
  // Other controls of C0, DEL and C1. Line feed and tab stay.
  if (codePoint < 0x20) return codePoint !== 0x0a && codePoint !== 0x09;
  if (codePoint >= 0x7f && codePoint <= 0x9f) return true;
  // Controls of the writing direction.
  if (codePoint === 0x061c || codePoint === 0x200e || codePoint === 0x200f) {
    return true;
  }
  if (codePoint >= 0x202a && codePoint <= 0x202e) return true;
  if (codePoint >= 0x2066 && codePoint <= 0x2069) return true;
  // Characters of zero width, invisible operators and the byte order mark.
  if (codePoint >= 0x200b && codePoint <= 0x200d) return true;
  // Invisible operators and the deprecated controls of shaping and digits.
  if (codePoint >= 0x2060 && codePoint <= 0x206f) return true;
  if (codePoint === 0xfeff) return true;
  // Other characters that show nothing: the soft hyphen, the grapheme
  // joiner, the Mongolian vowel separator, the Hangul fillers and the
  // interlinear annotation marks.
  if (
    codePoint === 0xad ||
    codePoint === 0x034f ||
    codePoint === 0x180e ||
    codePoint === 0x115f ||
    codePoint === 0x1160 ||
    codePoint === 0x3164 ||
    codePoint === 0xffa0
  ) {
    return true;
  }
  if (codePoint >= 0xfff9 && codePoint <= 0xfffb) return true;
  // More characters that Unicode marks as ignorable by default and that no
  // text in use needs: the inherent vowels of Khmer, the selectors of
  // Mongolian, unassigned specials, the format controls of shorthand and
  // of musical notation. They can split a number for the eye of a check.
  if (codePoint === 0x17b4 || codePoint === 0x17b5) return true;
  if (codePoint >= 0x180b && codePoint <= 0x180f) return true;
  if (codePoint >= 0xfff0 && codePoint <= 0xfff8) return true;
  if (codePoint >= 0x1bca0 && codePoint <= 0x1bca3) return true;
  if (codePoint >= 0x1d173 && codePoint <= 0x1d17a) return true;
  // The format controls of Egyptian hieroglyphs, which shape a group of
  // signs and show nothing of their own.
  if (codePoint >= 0x13430 && codePoint <= 0x1343f) return true;
  // The whole block of tag characters and the supplement of variation
  // selectors, with the code points Unicode keeps there as ignorable by
  // default. None serves a text in use, and they can hide a whole message
  // in one visible character.
  return codePoint >= 0xe0000 && codePoint <= 0xe0fff;
};

/**
 * Removes, as ADR 0024 lists them in full, the block of tag characters and
 * the supplement of variation selectors (U+E0000 to U+E0FFF), controls of
 * the writing direction (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066
 * to U+2069), characters of zero width (such as U+200B to U+200D, U+FEFF),
 * other characters that show nothing (such as U+00AD, U+034F, U+3164,
 * U+FFA0, U+13430 to U+1343F), every variation selector U+FE00 to U+FE0F
 * but one right after a sign that is no blank, and controls other than
 * line feed, tab and the carriage return of a CR LF.
 * The text is not normalised otherwise, so names keep their spelling.
 *
 * @param text - Any text.
 * @returns The text without those characters and how many were removed.
 * @example
 * ```ts
 * const zeroWidthSpace = String.fromCodePoint(0x200b);
 * removeHiddenCharacters(`a${zeroWidthSpace}b`); // { text: 'ab', removed: 1 }
 * ```
 */
export function removeHiddenCharacters(text: string): CleanedText {
  let kept = '';
  let removed = 0;
  // The start of the run of kept code units that is not copied yet.
  let runStart = 0;
  let index = 0;
  let previous: number | undefined;
  while (index < text.length) {
    const codePoint = text.codePointAt(index) as number;
    const size = codePoint > 0xffff ? 2 : 1;
    if (isHidden(codePoint, text.codePointAt(index + size), previous)) {
      kept += text.slice(runStart, index);
      runStart = index + size;
      removed += 1;
    } else {
      previous = codePoint;
    }
    index += size;
  }
  if (removed === 0) return { text, removed };
  return { text: kept + text.slice(runStart), removed };
}

/** A text as the checks for personal data read it, and where each part came from. */
export interface ReadableView {
  /** The text the checks read. */
  readonly text: string;
  /**
   * For each code unit of {@link ReadableView.text} the index of the code
   * unit it came from, and at the end the length of the source, so that
   * a find in the view can be cut out of the source.
   */
  readonly at: readonly number[];
}

/**
 * The view of a text that the checks for personal data read, on the way
 * to a reader and on the way to a write alike (ADR 0030, ADR 0069). It
 * leaves out the variation selectors U+FE00 to U+FE0F, which the cleaning
 * keeps for emoji but which can stand unseen between two digits, and the
 * enclosing keycap U+20E3, which turns a digit into an emoji that still
 * reads as the digit. It reads the line and paragraph separators, the
 * ogham space mark and the braille blank as spaces, which NFKC leaves as
 * they are, so that a number or an address they split is found.
 *
 * @param text - A text, normalised and without hidden characters.
 * @returns The view and where each of its code units came from.
 * @example
 * ```ts
 * readableView('0\ufe0f\u20e30').text; // '00'
 * ```
 */
export function readableView(text: string): ReadableView {
  let view = '';
  const at: number[] = [];
  let index = 0;
  for (const sign of text) {
    const code = sign.codePointAt(0) as number;
    if (!((code >= 0xfe00 && code <= 0xfe0f) || code === 0x20e3)) {
      const blank =
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x1680 ||
        code === 0x2800;
      view += blank ? ' ' : sign;
      at.push(index);
      if (sign.length === 2) at.push(index + 1);
    }
    index += sign.length;
  }
  at.push(text.length);
  return { text: view, at };
}

/**
 * The note at the end of a text from which hidden characters were removed,
 * so that the model knows the text was changed.
 *
 * @param removed - How many characters were removed, at least 1.
 * @returns The note, starting with a space.
 * @example
 * ```ts
 * hiddenCharactersNote(2); // ' [ecclium: 2 hidden characters removed]'
 * ```
 */
export function hiddenCharactersNote(removed: number): string {
  return ` [ecclium: ${String(removed)} hidden characters removed]`;
}

const notePrefix = ' [ecclium: ';
const noteSuffix = ' hidden characters removed]';

/**
 * The text without the {@link hiddenCharactersNote} at its end, if it
 * ends with one, so that a title that lost hidden characters compares
 * with the same title in a link (ADR 0024). A note elsewhere stays.
 *
 * @param text - A text the cleaning may have ended with its note.
 * @returns The text without that note.
 * @example
 * ```ts
 * withoutHiddenCharactersNote('Protokoll [ecclium: 1 hidden characters removed]');
 * // 'Protokoll'
 * ```
 */
export function withoutHiddenCharactersNote(text: string): string {
  if (!text.endsWith(noteSuffix)) return text;
  const start = text.lastIndexOf(notePrefix);
  if (start === -1) return text;
  const count = text.slice(start + notePrefix.length, -noteSuffix.length);
  // The count as hiddenCharactersNote writes it: digits, no leading zero.
  let digits = count.length > 0 && count[0] !== '0';
  for (const sign of count) digits &&= sign >= '0' && sign <= '9';
  return digits ? text.slice(0, start) : text;
}

/**
 * Removes hidden characters and, if it removed any, ends the text with
 * {@link hiddenCharactersNote}. The note holds no hidden character, so
 * cleaning a cleaned text changes nothing.
 *
 * @param text - Any text.
 * @returns The cleaned text.
 * @example
 * ```ts
 * cleanText(`Hallo${String.fromCodePoint(0x202e)}welt`);
 * // 'Hallowelt [ecclium: 1 hidden characters removed]'
 * ```
 */
export function cleanText(text: string): string {
  const cleaned = removeHiddenCharacters(text);
  return cleaned.removed === 0
    ? cleaned.text
    : cleaned.text + hiddenCharactersNote(cleaned.removed);
}
