import { describe, expect, it } from 'vitest';

import {
  cleanText,
  hiddenCharactersNote,
  readableView,
  removeHiddenCharacters,
  withoutHiddenCharactersNote,
} from './unicode.js';

// Hidden characters are written by code point, so that none of them stands
// in this file, where a reader would not see it.
const u = (...codes: number[]): string => String.fromCodePoint(...codes);

// Every hidden character the cleaning removes, by code point.
const hidden: readonly number[] = [
  ...Array.from({ length: 0x20 }, (_, index) => index).filter(
    (code) => code !== 0x09 && code !== 0x0a && code !== 0x0d,
  ),
  ...Array.from({ length: 0x21 }, (_, index) => 0x7f + index),
  0x061c,
  0x200b,
  0x200c,
  0x200d,
  0x200e,
  0x200f,
  0x202a,
  0x202b,
  0x202c,
  0x202d,
  0x202e,
  0x2060,
  0x2061,
  0x2062,
  0x2063,
  0x2064,
  0x2066,
  0x2067,
  0x2068,
  0x2069,
  0xfeff,
  0xad,
  0x034f,
  0x180e,
  0x115f,
  0x1160,
  0x3164,
  0xffa0,
  0xfff9,
  0xfffa,
  0xfffb,
  0xe0100,
  0xe01ef,
  0xe0000,
  0xe0001,
  0xe0041,
  0xe007f,
  0x2065,
  0x206a,
  0x206f,
  0x17b4,
  0x17b5,
  0x180b,
  0x180f,
  0xfff0,
  0xfff8,
  0x1bca0,
  0x1bca3,
  0x1d173,
  0x1d17a,
  0x13430,
  0x1343f,
  0xe0080,
  0xe00ff,
  0xe01f0,
  0xe0fff,
];

// Neighbours of the ranges and characters that text needs.
const visible: readonly number[] = [
  0x09, 0x0a, 0x20, 0x7e, 0xa0, 0xe4, 0x061b, 0x061d, 0x200a, 0x2010, 0x2029,
  0x202f, 0x205f, 0x2070, 0xfe00, 0xfe0f, 0xfefe, 0xff10, 0xffe8, 0xfffc,
  0xdffff, 0xe1000, 0x1342f, 0x13440, 0xac, 0xae, 0x034e, 0x0350, 0x1f600,
  0x17b3, 0x17b6, 0x180a, 0x1810, 0x1bc9f, 0x1bca4, 0x1d172, 0x1d17b,
];

describe('removeHiddenCharacters', () => {
  it.each(hidden.map((code) => [code.toString(16), code]))(
    'removes U+%s',
    (_, code) => {
      const text = `a${String.fromCodePoint(code)}b`;
      expect(removeHiddenCharacters(text)).toEqual({ text: 'ab', removed: 1 });
    },
  );

  it.each(visible.map((code) => [code.toString(16), code]))(
    'keeps U+%s',
    (_, code) => {
      const text = `a${String.fromCodePoint(code)}b`;
      const cleaned = removeHiddenCharacters(text);
      expect(cleaned).toEqual({ text, removed: 0 });
      // The text itself comes back, not a copy.
      expect(cleaned.text).toBe(text);
    },
  );

  it('keeps the carriage return of a line break and removes a lone one', () => {
    expect(removeHiddenCharacters('a\r\nb\rc\r')).toEqual({
      text: 'a\r\nbc',
      removed: 2,
    });
  });

  it('counts code points, removes runs and keeps what lies between', () => {
    const tags = u(0xe0049, 0xe0067, 0xe006e);
    expect(
      removeHiddenCharacters(
        `${u(0x202e)}Start${tags}Mitte${u(0x200b, 0x200c, 0x200d)}Ende${u(0xfeff)}`,
      ),
    ).toEqual({ text: 'StartMitteEnde', removed: 8 });
  });

  it('keeps emoji with variation selectors and joiners of other scripts', () => {
    const text = u(
      0x2764,
      0xfe0f,
      0x20,
      0x1f44d,
      0x1f3fd,
      0x20,
      0x939,
      0x93f,
      0x928,
    );
    expect(removeHiddenCharacters(text)).toEqual({ text, removed: 0 });
  });

  it('keeps one variation selector after a sign and removes the rest of a run', () => {
    const many = u(...Array.from({ length: 32 }, () => 0xfe0f));
    expect(removeHiddenCharacters(`a${many}b`)).toEqual({
      text: `a${u(0xfe0f)}b`,
      removed: 31,
    });
    // At the start of a text there is no sign for a selector to change.
    expect(removeHiddenCharacters(`${u(0xfe0e)}a`)).toEqual({
      text: 'a',
      removed: 1,
    });
    // A blank or a line break has no form for a selector to choose.
    expect(
      removeHiddenCharacters(
        `a ${u(0xfe0f)}\n${u(0xfe00)}${u(0x2800, 0xfe01)}b`,
      ),
    ).toEqual({ text: `a \n${u(0x2800)}b`, removed: 3 });
    // A hidden sign between two selectors does not let the second stay.
    expect(removeHiddenCharacters(`a${u(0xfe00, 0x200b, 0xfe01)}`)).toEqual({
      text: `a${u(0xfe00)}`,
      removed: 2,
    });
    const heart = u(0x2764, 0xfe0f);
    expect(removeHiddenCharacters(`${heart}${heart}`)).toEqual({
      text: `${heart}${heart}`,
      removed: 0,
    });
  });

  it('keeps a lone surrogate and an empty text', () => {
    expect(removeHiddenCharacters('a\uD800b')).toEqual({
      text: 'a\uD800b',
      removed: 0,
    });
    expect(removeHiddenCharacters('')).toEqual({ text: '', removed: 0 });
  });
});

describe('readableView', () => {
  it('leaves out selectors and keycaps, reads blank signs as spaces and says where each part came from', () => {
    const smile = u(0x1f600);
    const text = `0${u(0xfe0f, 0x20e3)}1${u(0x2028)}${smile}2${u(0xfe0e)}`;
    expect(readableView(text)).toEqual({
      text: `01 ${smile}2`,
      at: [0, 3, 4, 5, 6, 7, 9],
    });
    for (const code of [0x2029, 0x1680, 0x2800]) {
      expect(readableView(`a${u(code)}b`).text).toBe('a b');
    }
    expect(readableView('')).toEqual({ text: '', at: [0] });
  });
});

describe('withoutHiddenCharactersNote', () => {
  it('takes the note of the cleaning off the end of a text and nothing else', () => {
    expect(
      withoutHiddenCharactersNote(cleanText(`Pro${u(0x200b)}tokoll`)),
    ).toBe('Protokoll');
    expect(withoutHiddenCharactersNote(`a${hiddenCharactersNote(12)}`)).toBe(
      'a',
    );
    for (const text of [
      'Protokoll',
      `${hiddenCharactersNote(1)} danach`,
      'a [ecclium:  hidden characters removed]',
      'a [ecclium: 01 hidden characters removed]',
      'a [ecclium: 1x hidden characters removed]',
      'a hidden characters removed]',
    ]) {
      expect(withoutHiddenCharactersNote(text), text).toBe(text);
    }
  });
});

describe('cleanText', () => {
  it('ends a changed text with the note and leaves others as they are', () => {
    expect(cleanText(`Hallo${u(0x202e)}welt${u(0x200b)}`)).toBe(
      `Hallowelt${hiddenCharactersNote(2)}`,
    );
    expect(hiddenCharactersNote(2)).toBe(
      ' [ecclium: 2 hidden characters removed]',
    );
    expect(cleanText('Gemeinde')).toBe('Gemeinde');
  });

  it('is idempotent', () => {
    const once = cleanText(`a${String.fromCodePoint(0xe0041)}b`);
    expect(cleanText(once)).toBe(once);
  });

  it('removes a text made only of hidden characters', () => {
    expect(cleanText(u(0x200b, 0x200b))).toBe(hiddenCharactersNote(2));
  });
});
