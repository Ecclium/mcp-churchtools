import { isIsoDate, type IsoDate } from '@ecclium/mcp-churchtools-plugin-api';
import { lookalikeOf } from '@ecclium/mcp-churchtools-testkit';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  canonicalMarkdown,
  checkMarkdown,
  checkPlainText,
} from '../content/index.js';
import type { MarkingOrigin } from './code.js';
import {
  draftMarkingLineOf,
  type Marking,
  markingLineOf,
  markingTextsOf,
  readMarkingLine,
} from './line.js';
import { findMarkings } from './sections.js';

const dayOf = (value: string): IsoDate => {
  if (!isIsoDate(value)) throw new TypeError('No day.');
  return value;
};

const day = dayOf('2026-11-05');
const code = 'k1:ABCDEFGHIJKLM';
const interactive: Marking = {
  date: day,
  origin: { kind: 'interactive', day },
  code,
};
const routine: Marking = {
  date: dayOf('2026-09-28'),
  origin: { kind: 'routine', routine: 'dienstplan-report', run: '2026-W40' },
  code,
};

describe('markingLineOf', () => {
  // The wording of brand/README.md, chapter 9, and its interactive form
  // (ADR 0032).
  it('writes the fixed wording of the brand', () => {
    expect(markingLineOf(interactive, 'Sekretariat')).toBe(
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    );
    expect(markingLineOf(routine, 'Sekretariat')).toBe(
      'Automatisch erstellt am 28.09.2026 durch Ecclium, Routine dienstplan-report, Lauf 2026-W40, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    );
  });

  it('adds no second full stop after a sentence the operator ends', () => {
    for (const end of ['.', '!', '?']) {
      expect(
        markingLineOf(interactive, `Sekretariat${end}`).endsWith(
          `Rückfragen an Sekretariat${end}`,
        ),
      ).toBe(true);
    }
  });

  it('escapes the text of the operator like every text it writes', () => {
    expect(markingLineOf(interactive, 'Team *Wiki* & Co')).toBe(
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Team \\*Wiki\\* \\& Co.',
    );
  });

  it('refuses a marking of another form and an empty or broken text of the operator', () => {
    const bad: readonly [Marking, string][] = [
      [{ ...interactive, date: '2026-02-30' as IsoDate }, 'Sekretariat'],
      [{ ...interactive, code: 'k1:abcdefghijklm' }, 'Sekretariat'],
      [{ ...interactive, code: 'k2:ABCDEFGHIJKLM' }, 'Sekretariat'],
      [
        {
          ...interactive,
          origin: { kind: 'interactive', day: dayOf('2026-11-06') },
        },
        'Sekretariat',
      ],
      [
        {
          ...routine,
          origin: { kind: 'routine', routine: 'Dienstplan', run: 'x' },
        },
        'Sekretariat',
      ],
      [
        { ...routine, origin: { kind: 'routine', routine: 'a', run: 'a b' } },
        'Sekretariat',
      ],
      [interactive, ''],
      [interactive, '   '],
      [interactive, 'Sekretariat\noder Pfarramt'],
      [interactive, `Sekretariat${String.fromCodePoint(0x2028)}Pfarramt`],
    ];
    for (const [marking, inquiriesTo] of bad) {
      expect(() => markingLineOf(marking, inquiriesTo)).toThrow(TypeError);
    }
  });

  // A page that carries the line can still be changed: the content policy
  // takes it as it is, and its canonical form is the line itself.
  it('writes a line the content policy takes unchanged', () => {
    const line = markingLineOf(interactive, 'Team *Wiki*');
    expect(checkMarkdown(line, { contacts: new Set() })).toEqual({
      ok: true,
      text: `${line}\n`,
    });
    expect(canonicalMarkdown(line)).toBe(`${line}\n`);
  });
});

describe('draftMarkingLineOf', () => {
  const draft = {
    date: dayOf('2026-11-10'),
    routine: 'termin-vorschau',
    run: '2026-W46',
  };

  // The wording the project owner decided on 10.11.2026.
  it('writes the line of a marking without the check code', () => {
    expect(draftMarkingLineOf(draft, 'Sekretariat')).toBe(
      'Automatisch erstellt am 10.11.2026 durch Ecclium, Routine termin-vorschau, Lauf 2026-W46. Rückfragen an Sekretariat.',
    );
  });

  it('writes the day as day, month and year', () => {
    expect(
      draftMarkingLineOf({ ...draft, date: dayOf('2027-01-02') }, 'Pfarramt'),
    ).toContain('am 02.01.2027 durch');
  });

  it('escapes the text of the operator like markingLineOf', () => {
    expect(draftMarkingLineOf(draft, ' Team *Wiki* & Co ')).toBe(
      'Automatisch erstellt am 10.11.2026 durch Ecclium, Routine termin-vorschau, Lauf 2026-W46. Rückfragen an Team \\*Wiki\\* \\& Co.',
    );
  });

  it('adds no second full stop after a sentence the operator ends', () => {
    for (const end of ['.', '!', '?']) {
      expect(
        draftMarkingLineOf(draft, `Sekretariat${end}`).endsWith(
          `Rückfragen an Sekretariat${end}`,
        ),
      ).toBe(true);
    }
  });

  it('refuses a draft of another form and an empty or broken text of the operator', () => {
    const bad: readonly [typeof draft, string][] = [
      [{ ...draft, date: '2026-02-30' as IsoDate }, 'Sekretariat'],
      [{ ...draft, routine: 'Termin' }, 'Sekretariat'],
      [{ ...draft, routine: '' }, 'Sekretariat'],
      [{ ...draft, run: 'a b' }, 'Sekretariat'],
      [{ ...draft, run: '' }, 'Sekretariat'],
      [draft, ''],
      [draft, '   '],
      [draft, 'Sekretariat\noder Pfarramt'],
      [draft, `Sekretariat${String.fromCodePoint(0x2028)}Pfarramt`],
    ];
    for (const [value, inquiriesTo] of bad) {
      expect(() => draftMarkingLineOf(value, inquiriesTo)).toThrow(TypeError);
    }
  });

  // A draft goes to a file, so Ecclium never takes it for a section of its
  // own on a page (ADR 0032, ADR 0033).
  it('is never read as a marking and never found as a section', () => {
    const line = draftMarkingLineOf(draft, 'Sekretariat');
    expect(readMarkingLine(line)).toBeUndefined();
    expect(findMarkings(`## Vorschau\n\nText.\n\n${line}\n`)).toEqual([]);
    expect(findMarkings(`## Vorschau\n\nText.\n\n${line}`)).toEqual([]);
  });
});

describe('readMarkingLine', () => {
  it('reads both forms', () => {
    expect(readMarkingLine(markingLineOf(interactive, 'Sekretariat'))).toEqual(
      interactive,
    );
    expect(readMarkingLine(markingLineOf(routine, 'Sekretariat'))).toEqual(
      routine,
    );
  });

  it('takes spaces at the end, decomposed umlauts and a link after Rückfragen an', () => {
    const line = markingLineOf(interactive, 'sekretariat@example.org');
    expect(readMarkingLine(`${line}  `)).toEqual(interactive);
    expect(readMarkingLine(line.normalize('NFD'))).toEqual(interactive);
    expect(
      readMarkingLine(
        line.replace(
          'sekretariat@example.org.',
          '[sekretariat@example.org](mailto:sekretariat@example.org).',
        ),
      ),
    ).toEqual(interactive);
  });

  it.each([
    [
      'another wording',
      'Automatisch erzeugt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'a code in lower case',
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:abcdefghijklm. Rückfragen an Sekretariat.',
    ],
    [
      'another prefix',
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k2:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'a short code',
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKL. Rückfragen an Sekretariat.',
    ],
    [
      'a day that does not exist',
      'Automatisch erstellt am 30.02.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'a day before 1970',
      'Automatisch erstellt am 31.12.1969 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'text before it',
      'Siehe: Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'nobody to ask',
      'Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an ',
    ],
    [
      'a routine in capitals',
      'Automatisch erstellt am 28.09.2026 durch Ecclium, Routine Dienstplan, Lauf 2026-W40, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
    [
      'a routine without a run',
      'Automatisch erstellt am 28.09.2026 durch Ecclium, Routine dienstplan-report, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
    ],
  ])('refuses %s', (_name, line) => {
    expect(readMarkingLine(line)).toBeUndefined();
  });

  // Generated texts of the operator (ADR 0070): whatever passes the
  // content policy as plain text reads back as the same marking.
  it('reads back every line it writes', async () => {
    const origin = fc.oneof(
      fc.constant<MarkingOrigin>({ kind: 'interactive', day }),
      fc
        .tuple(
          fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,20}$/),
          fc.stringMatching(/^[0-9A-Za-z][0-9A-Za-z-]{0,10}$/),
        )
        .map(([name, run]): MarkingOrigin => ({
          kind: 'routine',
          routine: name,
          run,
        })),
    );
    await fc.assert(
      fc.property(
        origin,
        fc.string({ minLength: 1, maxLength: 60 }),
        (from, inquiries) => {
          const checked = checkPlainText(inquiries, { contacts: new Set() });
          fc.pre(checked.ok && checked.text.trim() !== '');
          const marking: Marking = {
            date: from.kind === 'interactive' ? from.day : day,
            origin: from,
            code,
          };
          expect(readMarkingLine(markingLineOf(marking, checked.text))).toEqual(
            marking,
          );
        },
      ),
      { seed: 32_010, numRuns: 400 },
    );
  });
});

describe('markingTextsOf', () => {
  it('finds what a reader takes for a marking, however it is written', () => {
    const line = markingLineOf(interactive, 'Sekretariat');
    for (const text of [
      line,
      `- ${line}`,
      `1. ${line}`,
      `> ${line}`,
      `| ${line} |`,
      `## ${line}`,
      `Siehe ${line}`,
      line.replace('durch Ecclium', 'durch  Ecclium'),
      line.replace('durch Ecclium', 'durch\tEcclium'),
      line.replace('Ecclium', '**Ecclium**'),
      line.replace('Automatisch erstellt', '*Automatisch erstellt*'),
      line.replace('am 05.11.2026', 'am\n05.11.2026'),
      line.replace('Ecclium', '\\_Ecclium'),
    ]) {
      expect(markingTextsOf(`Text.\n\n${text}\n\nMehr.`), text).toHaveLength(1);
    }
    expect(
      markingTextsOf('Nur Text.\n\nAutomatisch erstellt von Hand.'),
    ).toEqual([]);
  });

  it('finds the start of a marking with signs of another script in it, but never reads it as one (ADR 0032)', () => {
    const line = markingLineOf(interactive, 'Sekretariat');
    const start = 'Automatisch erstellt am 05.11.2026 durch Ecclium';
    expect(line.startsWith(start)).toBe(true);
    // Each sign with a look-alike in another script on its own, then all
    // of them together, a letter with a combining mark and the ideographic
    // full stop in the date.
    const variants: string[] = [];
    for (let at = 0; at < start.length; at += 1) {
      const variant = lookalikeOf(
        start,
        Array.from(start, (_, index) => (index === at ? 1 : 0)),
      );
      if (variant !== start) variants.push(variant);
    }
    variants.push(
      lookalikeOf(
        start,
        Array.from(start, () => 1),
      ),
      start.replace('Ecclium', 'Eccli\u0307um'),
      start.replace('05.11', '05\u300211'),
      // A space as another sign, and braille blanks, which no font draws.
      start.replace('am ', 'am\u00b7'),
      start.replaceAll(' ', '\u2800'),
      start.replace(' erstellt', '\u2800\u2800erstellt'),
    );
    expect(variants.length).toBeGreaterThan(20);
    for (const variant of variants) {
      const text = line.replace(start, variant);
      expect(
        markingTextsOf(`Text.\n\n- ${text}\n\nMehr.`),
        variant,
      ).toHaveLength(1);
      expect(readMarkingLine(text), variant).toBeUndefined();
    }
  });

  it('leaves a text that shares only some of the words of a marking', () => {
    for (const text of [
      'Automatisch erstellt am 05.11.2026 durch Max Muster.',
      'Automatisch erstellt am Montag durch Ecclium.',
      'Automatisch erstellt am 05.11.2026 durch Ecclesia.',
      'Automatisch erstellt am 5.11.2026 durch Ecclium.',
      `${lookalikeOf('Automatisch', [1])} erstellt durch Ecclium.`,
    ]) {
      expect(markingTextsOf(text), text).toEqual([]);
    }
  });

  it('gives the same form for the same line written another way', () => {
    const line = markingLineOf(interactive, 'Sekretariat');
    expect(
      markingTextsOf(line.replace('durch Ecclium', 'durch  **Ecclium**')),
    ).toEqual(markingTextsOf(line));
  });
});
