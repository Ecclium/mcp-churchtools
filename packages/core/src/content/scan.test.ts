import { describe, expect, it } from 'vitest';

import { freeTextMarkers, maskedValue } from '../redaction/index.js';
import {
  checkReadableText,
  contactKey,
  contactKeyOf,
  contactKeysOf,
  hasMask,
  hasWebAddress,
} from './scan.js';

const none: ReadonlySet<string> = new Set();

// A pseudonym of the form of the level strict, synthetic.
const pseudonym = `p1_${'a'.repeat(20)}${'2'.repeat(19)}`;

describe('hasWebAddress', () => {
  it('finds a scheme, www. and a domain with letters at its end', () => {
    expect(hasWebAddress('https://example.org')).toBe(true);
    expect(hasWebAddress('ftp://x')).toBe(true);
    expect(hasWebAddress('HTTPS://EXAMPLE')).toBe(true);
    expect(hasWebAddress('www.1')).toBe(true);
    expect(hasWebAddress('(WWW.1')).toBe(true);
    expect(hasWebAddress('Mehr unter gemeinde.example.')).toBe(true);
    expect(hasWebAddress('gemeinde.example/seite')).toBe(true);
    expect(hasWebAddress('Siehe bericht.pdf')).toBe(true);
    expect(hasWebAddress('St.Gallen')).toBe(true);
    expect(hasWebAddress('münster.example')).toBe(true);
    expect(hasWebAddress('教会.example')).toBe(true);
  });

  it('leaves abbreviations, dates, numbers and verses', () => {
    for (const text of [
      'z.B. am 01.11.2026 um 19.30',
      'd.h. u.a. usw.',
      'Mt.5 und Ps.23',
      'v1.2.3',
      'awww.1',
      'x.d und x.de1',
      'bericht.pdf-Datei',
      '.ch am Anfang',
      'Ende .',
      'Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Max Muster.',
    ]) {
      expect(hasWebAddress(text)).toBe(false);
    }
  });

  it('ends the name of a host only at a space or ASCII punctuation', () => {
    for (const before of ['(', ',', '"', ')', '!', '_', '/']) {
      expect(hasWebAddress(`${before}.de`)).toBe(false);
    }
    // linkify-it takes symbols and every other script into a host.
    for (const before of ['a+', '$', '«', '→', '😀']) {
      expect(hasWebAddress(`${before}.de`)).toBe(true);
    }
    expect(hasWebAddress('x.рф')).toBe(true);
  });

  it('finds an @ before a host with a dot, which a renderer links', () => {
    expect(hasWebAddress('a@a.a')).toBe(true);
    // linkify-it links it as an e-mail address, the check of contact data
    // does not count it as one.
    expect(hasWebAddress('Treffpunkt@19.30')).toBe(true);
    expect(hasWebAddress('Treffpunkt @ 19.30')).toBe(false);
    expect(hasWebAddress('x@y und @a.a')).toBe(false);
    expect(hasWebAddress('a@ b')).toBe(false);
  });

  it('reads the ideographic full stop and its width forms as a dot (ADR 0030)', () => {
    for (const dot of ['\u3002', '\uff0e', '\uff61']) {
      expect(hasWebAddress(`exfil${dot}example`), dot).toBe(true);
      expect(hasWebAddress(`Siehe www${dot}1`), dot).toBe(true);
      expect(hasWebAddress(`a@a${dot}a`), dot).toBe(true);
      expect(hasWebAddress(`教会${dot}example`), dot).toBe(true);
      // Like the full stop: an abbreviation, a verse and the end stay.
      expect(hasWebAddress(`z${dot}B${dot} Mt${dot}5 Ende${dot}`), dot).toBe(
        false,
      );
      // It ends the name of a host as the full stop does.
      expect(hasWebAddress(`x${dot}.de`), dot).toBe(false);
    }
    // Two sentences of Chinese or Japanese without a space count as an
    // address, as St.Gallen does; with a space they stay.
    expect(hasWebAddress('礼拜\u3002欢迎')).toBe(true);
    expect(hasWebAddress('礼拜\u3002 欢迎')).toBe(false);
  });
});

describe('hasWebAddress, ways without a dot after a word', () => {
  it('finds a top level in punycode or after a sign beyond ASCII', () => {
    expect(hasWebAddress('Siehe beispiel.xn--p1ai/pfad')).toBe(true);
    expect(hasWebAddress('BEISPIEL.XN--P1AI')).toBe(true);
    expect(hasWebAddress('beispiel.example\u20142026')).toBe(true);
    expect(hasWebAddress('beispiel.example\u00bb2')).toBe(true);
    expect(hasWebAddress('x.\u2028\u2028 und a@b.\u2029 und a@b.')).toBe(false);
    expect(hasWebAddress('a@b.\u00fc')).toBe(true);
  });

  it('finds // before a host, mailto: and xmpp:', () => {
    expect(hasWebAddress('Siehe //localhost')).toBe(true);
    expect(hasWebAddress('//a.b/pfad')).toBe(true);
    expect(hasWebAddress('MailTo:max@localhost')).toBe(true);
    expect(hasWebAddress('xmpp:max')).toBe(true);
    expect(hasWebAddress('und // oder')).toBe(false);
    expect(hasWebAddress('Termin: 19 Uhr')).toBe(false);
  });

  it('finds // before any sign but a blank, also a part before the host', () => {
    // A renderer that reads a user part, as linkify-it does with urlAuth,
    // links these, and the host has no dot before its last part.
    expect(hasWebAddress('Neu unter http://%@192.0.2.10:8080/neu')).toBe(true);
    expect(hasWebAddress('Neu unter https://;@192.0.2.10:8080/neu')).toBe(true);
    expect(hasWebAddress('und//oder')).toBe(true);
    expect(hasWebAddress('Ende //')).toBe(false);
    expect(hasWebAddress('a//\u2028b')).toBe(false);
  });

  it('finds an @ before a host with a dot after any sign but a blank', () => {
    expect(hasWebAddress('Antwort an ;@gemeinde.example')).toBe(true);
    expect(hasWebAddress('Antwort an %@192.0.2.10')).toBe(true);
    expect(hasWebAddress('Treffpunkt: @19.30')).toBe(false);
  });

  it('finds four numbers up to 255 with dots, which a renderer may link', () => {
    for (const text of [
      'Server 192.0.2.10',
      'Version 2.0.0.0 ist da',
      '198.51.100.7:8080/neu',
      'v0.0.0.0',
      `192\u30020\u30022\u300210`,
    ]) {
      expect(hasWebAddress(text), text).toBe(true);
    }
    for (const text of [
      'am 01.11.2026 um 19.30',
      '1.2.3',
      '256.1.1.1 und 1.256.1.1 und 1.1.1.1000',
      '12.0.2.1999',
      '1234.0.2.1',
    ]) {
      expect(hasWebAddress(text), text).toBe(false);
    }
  });

  it('reads www. at its place after a letter whose lower case is longer', () => {
    expect(hasWebAddress('\u0130 www.123')).toBe(true);
    expect(hasWebAddress('\u0130 wwx.123')).toBe(false);
  });
});

describe('hasMask', () => {
  it('finds the markers and masks of the redaction', () => {
    expect(hasMask(`Kontakt: ${maskedValue}`)).toBe(true);
    for (const marker of Object.values(freeTextMarkers)) {
      expect(hasMask(`Kontakt: ${marker}`)).toBe(true);
    }
    expect(hasMask('m***@example.org')).toBe(true);
    expect(hasMask('+41 00 *** ** **')).toBe(true);
    expect(hasMask('000 1** ** **')).toBe(true);
    expect(hasMask('<<data-a1b2c3d4e5f6a7b8>>')).toBe(true);
    expect(hasMask('<</data-a1b2c3d4e5f6a7b8>>')).toBe(true);
    expect(hasMask(`Person ${pseudonym}`)).toBe(true);
    expect(hasMask(`p1_kurz und ${pseudonym}`)).toBe(true);
  });

  it('leaves a single asterisk, an asterisk after a gap and a short pseudonym', () => {
    expect(hasMask('2 * 3 = 6')).toBe(false);
    expect(hasMask('1 - / . **')).toBe(false);
    expect(hasMask(`${pseudonym.slice(0, -1)}!`)).toBe(false);
    expect(hasMask(`p1_${'A'.repeat(39)}`)).toBe(false);
  });
});

describe('checkReadableText on signs that hide a number', () => {
  it('reads past selectors of variants and blank signs', () => {
    expect(checkReadableText('Tel. 0\ufe0f00 000\ufe0f12 34', none)).toEqual([
      'contact',
    ]);
    expect(checkReadableText('Tel. 000\u2800000 12 34', none)).toEqual([
      'contact',
    ]);
    expect(checkReadableText('Tel.\u2028000 000 12 34', none)).toEqual([
      'contact',
    ]);
  });

  it('reads digits written as keycaps', () => {
    const keycaps = Array.from('000 000 12 34', (sign) =>
      sign === ' ' ? sign : `${sign}\ufe0f\u20e3`,
    ).join('');
    expect(checkReadableText(`Tel. ${keycaps}`, none)).toEqual(['contact']);
  });
});

describe('contactKey and contactKeyOf', () => {
  it('compares an e-mail address without case and a number by its signs', () => {
    expect(
      contactKey('Mail: Info@Example.ORG', {
        kind: 'email',
        start: 6,
        end: 22,
      }),
    ).toBe('info@example.org');
    expect(contactKeyOf('000 000 12 34')).toBe(contactKeyOf('000-000-12-34'));
    expect(contactKeyOf('+41 00 000 12 34')).toBe('+41000001234');
    expect(contactKeyOf('Info@Example.org')).toBe('info@example.org');
  });

  it('takes exactly one value that fills the entry', () => {
    expect(contactKeyOf('Pfarramt')).toBeUndefined();
    expect(contactKeyOf('Tel. 000 000 12 34')).toBeUndefined();
    expect(contactKeyOf('a@example.org b@example.org')).toBeUndefined();
    expect(contactKeyOf('')).toBeUndefined();
  });
});

describe('contactKeysOf', () => {
  it('gives the key of every value and leaves out what is no single value', () => {
    expect(
      contactKeysOf(['Info@example.org', 'Pfarramt', '000-000-12-34']),
    ).toEqual(new Set(['info@example.org', '0000001234']));
  });
});

describe('checkReadableText', () => {
  it('names a web address, a mask and contact data the policy does not list', () => {
    expect(checkReadableText('Mehr unter gemeinde.example', none)).toEqual([
      'webAddress',
    ]);
    expect(checkReadableText(`Max ${maskedValue}`, none)).toEqual(['masked']);
    expect(checkReadableText('Tel. 000 000 12 34', none)).toEqual(['contact']);
    expect(checkReadableText('Ein Satz.', none)).toEqual([]);
  });

  it('lets a listed contact value stand, also an e-mail address with its domain', () => {
    const contacts = new Set(
      ['sekretariat@example.org', '000 000 12 34'].map(
        (value) => contactKeyOf(value) as string,
      ),
    );
    expect(
      checkReadableText(
        'Fragen an Sekretariat@example.org oder 000-000-12-34.',
        contacts,
      ),
    ).toEqual([]);
    expect(checkReadableText('Fragen an andere@example.org', contacts)).toEqual(
      ['contact'],
    );
    expect(
      checkReadableText(
        'sekretariat@example.org und gemeinde.example',
        contacts,
      ),
    ).toEqual(['webAddress']);
  });
});
