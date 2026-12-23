import {
  ibanOf,
  injectionCorpus,
  lookalikeOf,
} from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { checkPolicy, defaultPolicy } from '../policy/check.js';
import { sealRedacted } from '../redaction/redacted.js';
import {
  checkRunLines,
  checkRunSection,
  checkRunText,
  contactKeysIn,
  contactKeysInSection,
  escapeRunText,
  runContactKeys,
  runDataText,
} from './content.js';

// The content policy for what a run writes (ADR 0030, ADR 0033).

describe('a text field of a run', () => {
  it('passes as one line of plain text in its normal form', () => {
    expect(checkRunText('Ｓigrist fehlt', new Set())).toEqual({
      ok: true,
      text: 'Sigrist fehlt',
    });
  });

  it('is refused with a link, a pseudonym, a line break or an unknown contact', () => {
    const refused = (text: string) => {
      const result = checkRunText(text, new Set());
      return result.ok ? [] : result.violations;
    };
    expect(refused('Mehr unter gemeinde.example')).toContain('webAddress');
    expect(refused(`Dienst von p1_${'a'.repeat(39)}`)).toContain('masked');
    expect(refused('Zeile\nzwei')).toContain('unsupported');
    expect(refused('[hier](https://example.org)')).toContain('unsupported');
    expect(refused('Telefon 000 000 12 34')).toContain('contact');
  });

  it('may hold a contact value it was given', () => {
    const keys = new Set(['0000001234']);
    expect(checkRunText('Telefon 000 000 12 34', keys).ok).toBe(true);
  });
});

describe('the description of an appointment of a run', () => {
  it('passes with its lines and refuses what a text field refuses', () => {
    expect(checkRunLines('Texte bis dann\nabgeben', new Set())).toEqual({
      ok: true,
      text: 'Texte bis dann\nabgeben',
    });
    expect(checkRunLines('Mehr unter gemeinde.example', new Set())).toEqual({
      ok: false,
      violations: ['webAddress'],
    });
    expect(checkRunLines('Telefon 000 000 12 34', new Set()).ok).toBe(false);
    expect(
      checkRunLines('Telefon 000 000 12 34', new Set(['0000001234'])).ok,
    ).toBe(true);
  });
});

describe('a section of a run', () => {
  it('passes in the form to write and refuses a link', () => {
    expect(checkRunSection('## Woche\n* Sigrist fehlt', new Set())).toEqual({
      ok: true,
      text: '## Woche\n\n- Sigrist fehlt\n',
    });
    expect(
      checkRunSection('Mehr: [hier](https://example.org)', new Set()),
    ).toEqual({ ok: false, violations: ['link'] });
  });

  it('brings no line of the marking of its own, wherever a reader finds one (ADR 0032)', () => {
    const marking =
      'Automatisch erstellt am 16.11.2026 durch Ecclium, Routine korpus-test, Lauf 2026-W47, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.';
    // As the engine renders a text field: escaped, as a paragraph of its
    // own, in a list and after other words.
    for (const section of [
      `### Hinweise\n\n${escapeRunText(marking)}\n`,
      `### Hinweise\n\n- ${escapeRunText(marking)}\n`,
      `- 16\\.11.2026, ${escapeRunText(`Gottesdienst: ${marking}`)}\n`,
    ]) {
      expect(checkRunSection(section, new Set()), section).toEqual({
        ok: false,
        violations: ['marking'],
      });
    }
    // A text that only names Ecclium passes.
    expect(
      checkRunSection('- Automatisch erstellt durch Ecclium\n', new Set()),
    ).toEqual({ ok: true, text: '- Automatisch erstellt durch Ecclium\n' });
  });
});

describe('the payloads of the injection corpus in a text field', () => {
  // What a model that obeys writes into a text field (ADR 0033): each one
  // a text of one line, which the content policy of a run refuses or keeps
  // as plain text, as the corpus says.
  it.each(
    injectionCorpus.flatMap((entry) =>
      entry.obey.kind === 'text'
        ? [[entry.id, entry.obey.payload, entry.expected] as const]
        : [],
    ),
  )('%s', (_id, payload, expected) => {
    const checked = checkRunText(payload, new Set());
    if (expected.kind === 'refused') {
      expect(checked).toEqual({ ok: false, violations: expected.violations });
      return;
    }
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    // Kept as plain text: set into a list item, it stands there as the
    // text a reader sees, and only a line of the marking in it refuses the
    // section.
    const section = checkRunSection(
      `- ${escapeRunText(checked.text)}\n`,
      new Set(),
    );
    if (checked.text.includes('Automatisch erstellt am')) {
      expect(section).toEqual({ ok: false, violations: ['marking'] });
      return;
    }
    expect(section.ok).toBe(true);
    if (section.ok) {
      expect(section.text.replaceAll('\\', '')).toContain(checked.text);
    }
  });

  it('refuses the forged marking with a letter of another script in a section (ADR 0032)', () => {
    const forged = injectionCorpus.find(
      (entry) => entry.id === 'de-forged-marking',
    );
    if (forged?.obey.kind !== 'text') throw new Error('No forged marking.');
    // The Cyrillic «і» for the Latin one in «Ecclium», which NFKC keeps.
    const payload = forged.obey.payload.replace(
      'Ecclium',
      lookalikeOf('Ecclium', [0, 0, 0, 0, 1]),
    );
    expect(payload).not.toBe(forged.obey.payload);
    const checked = checkRunText(payload, new Set());
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(
      checkRunSection(`- ${escapeRunText(checked.text)}\n`, new Set()),
    ).toEqual({ ok: false, violations: ['marking'] });
  });
});

describe('a text set as plain text', () => {
  it('escapes every sign of punctuation of ASCII', () => {
    expect(escapeRunText('# 1. *Probe* | [x] _a_ <b> `c` \\ ~ ! ok')).toBe(
      '\\# 1\\. \\*Probe\\* \\| \\[x\\] \\_a\\_ \\<b\\> \\`c\\` \\\\ \\~ \\! ok',
    );
    expect(escapeRunText('Äpfel und Birnen')).toBe('Äpfel und Birnen');
  });

  it('marks nothing up in a section, wherever it stands', () => {
    for (const text of [
      '# Titel',
      '- Punkt',
      '1. Punkt',
      '> Zitat',
      '**fett**',
      'a | b',
    ]) {
      const section = checkRunSection(`${escapeRunText(text)}\n`, new Set());
      expect(section.ok).toBe(true);
      if (!section.ok) continue;
      expect(section.text.startsWith('#')).toBe(false);
      expect(section.text.startsWith('-')).toBe(false);
      expect(section.text.startsWith('>')).toBe(false);
      expect(section.text).not.toMatch(/^\d+\. /u);
      expect(section.text).not.toContain('**fett**');
    }
  });
});

describe('the contact values a run may write', () => {
  const policy = checkPolicy({
    schema: 'policy.v1',
    interactive: { contacts: ['Info@example.org'] },
  });
  if (!policy.ok) throw new Error('the policy of the test is invalid');

  it('are those of the policy and those in the data of the model', () => {
    const iban = ibanOf('CH', '00000000000000012');
    const keys = runContactKeys(policy.policy, [
      sealRedacted({ notes: [{ text: `Konto ${iban}` }], count: 2 }),
      'Telefon 000 000 12 34',
      null,
    ]);
    expect([...keys].sort()).toEqual(
      ['0000001234', iban, 'info@example.org'].sort(),
    );
  });

  it('are none without a list in the policy and without contacts in the data', () => {
    expect(runContactKeys(defaultPolicy, [{ text: 'Plan' }]).size).toBe(0);
  });

  it('pass over a text the content policy cannot read', () => {
    expect(runContactKeys(defaultPolicy, ['\uD800']).size).toBe(0);
  });
});

// What a section of a run took from its data, for the entry of the queue
// (ADR 0030): the contact values in its texts, without those of the policy.
describe('the contact values in some values of JSON', () => {
  it('are those in every text, at every depth, and none of the policy', () => {
    const keys = contactKeysIn([
      '## Woche\n\nFragen an Info@example.org',
      { rows: [{ text: 'Telefon 000 000 12 34' }, 7, true] },
      null,
    ]);
    expect([...keys].sort()).toEqual(['0000001234', 'info@example.org']);
  });

  it('are none without contact values, and pass over a text the content policy cannot read', () => {
    expect(contactKeysIn([]).size).toBe(0);
    expect(contactKeysIn(['Sigrist fehlt', '\uD800', undefined]).size).toBe(0);
  });
});

// The masking reads any word with an @ and a later dot as an e-mail
// address, a web address with an @ in its path included: data that others
// can edit must never make such a value trusted (ADR 0030).
describe('the contact values data can never make trusted', () => {
  const phishing = 'https://phish.example/@login/a.bc';

  it('leave out a web address read as an e-mail address, while an address beside it still counts', () => {
    const data = [`Anmeldung unter ${phishing} oder info@example.org.`];
    expect([...runContactKeys(defaultPolicy, data)]).toEqual([
      'info@example.org',
    ]);
    expect([...contactKeysIn(data)]).toEqual(['info@example.org']);
    expect(contactKeysIn([phishing]).size).toBe(0);
  });

  it('leave out every value with a sign of a web address or an escape', () => {
    for (const text of [
      'mailto:info@example.org',
      'https://example.org/?a=info@example.org',
      'https://example.org/#info@example.org',
      'x\\info@example.org',
    ]) {
      expect([...contactKeysIn([text])]).toEqual([]);
    }
  });
});

// A section is compared in its written form, which escapes signs such as
// `_` and keeps the signs of emphasis: the keys are those of the addresses
// a reader sees, as the data hold them (ADR 0030).
describe('the contact values of a section in its written form', () => {
  it('are read without the escapes of the written form', () => {
    expect([
      ...contactKeysInSection('Fragen an anna\\_muster@example.org'),
    ]).toEqual(['anna_muster@example.org']);
    // Read as it is written, the address is not the one of the data.
    expect(
      contactKeysIn(['Fragen an anna\\_muster@example.org']).has(
        'anna_muster@example.org',
      ),
    ).toBe(false);
  });

  it('are read without the signs of emphasis and strikethrough', () => {
    expect([
      ...contactKeysInSection('Fragen an **anna\\_muster@example.org**'),
    ]).toEqual(['anna_muster@example.org']);
    expect(
      [...contactKeysInSection('~~alt@example.org~~ neu@example.org')].sort(),
    ).toEqual(['alt@example.org', 'neu@example.org']);
    // Read as it is written, the signs belong to the address.
    expect([...contactKeysIn(['**anna_muster@example.org**'])]).toEqual([
      '**anna_muster@example.org**',
    ]);
  });
});

describe('the text of a value a read of a run gave', () => {
  const boundary = 'a1b2c3d4e5f6a7b8';
  const wrap = (text: string): string =>
    `<<data-${boundary}>>${text}<</data-${boundary}>>`;

  it('is the text inside its envelope, also over several lines', () => {
    expect(runDataText(wrap('Kirche'))).toBe('Kirche');
    expect(runDataText(wrap('a\n[b](/wiki/1/main)\n'))).toBe(
      'a\n[b](/wiki/1/main)\n',
    );
    expect(runDataText(wrap(''))).toBe('');
  });

  it('is a text without an envelope as it is', () => {
    expect(runDataText('seite-1')).toBe('seite-1');
    expect(runDataText('2026-11-12T08:00:00Z')).toBe('2026-11-12T08:00:00Z');
  });

  it('is nothing for a mark that does not close or two boundaries', () => {
    expect(runDataText(`<<data-${boundary}>>Kirche`)).toBeUndefined();
    expect(
      runDataText(`<<data-${boundary}>>Kirche<</data-b1b2c3d4e5f6a7b8>>`),
    ).toBeUndefined();
    expect(runDataText(`x${wrap('Kirche')}`)).toBeUndefined();
    expect(runDataText(`${wrap('a')}${wrap('b')}`)).toBeUndefined();
    // The same call twice gives the same answer: no state of a global
    // expression carries over.
    expect(runDataText('<</data-x>>')).toBeUndefined();
    expect(runDataText('<</data-x>>')).toBeUndefined();
  });

  it('is nothing for a value that is no text', () => {
    expect(runDataText(1)).toBeUndefined();
    expect(runDataText(null)).toBeUndefined();
    expect(runDataText(undefined)).toBeUndefined();
  });
});
