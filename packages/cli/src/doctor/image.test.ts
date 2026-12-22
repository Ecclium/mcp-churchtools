import type { IsoDate } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import {
  checkImageAge,
  type ImageFileSystem,
  imageDateFile,
  maxImageAgeDays,
} from './image.js';
import { imageAgeSection } from './texts.js';

// The age of the official image, with a file system the test plays. No
// test depends on the date of today.

interface Played {
  readonly isFile: boolean;
  readonly uid: number;
  readonly mode: number;
}

const rootFile: Played = { isFile: true, uid: 0, mode: 0o100444 };

/** Plays the mark of the image and the file with its day. */
const files = (options: {
  readonly marker?: Played | undefined;
  readonly date?: Played | undefined;
  readonly text?: string;
}): ImageFileSystem & { readonly read: string[] } => {
  const read: string[] = [];
  const entries = new Map<string, Played | undefined>([
    ['/app/ecclium-image', 'marker' in options ? options.marker : rootFile],
    [imageDateFile, 'date' in options ? options.date : rootFile],
  ]);
  return {
    read,
    lstatSync: (path) => {
      const entry = entries.get(path);
      if (entry === undefined) {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }
      return { isFile: () => entry.isFile, uid: entry.uid, mode: entry.mode };
    },
    readFileSync: (path) => {
      read.push(path);
      return options.text ?? '2026-12-06\n';
    },
  };
};

const day = (text: string): number => Date.parse(`${text}Z`);

describe('checkImageAge', () => {
  it('counts the whole days since the day of the image, by UTC', () => {
    const fs = files({});
    expect(checkImageAge(day('2026-12-06T00:00:00'), fs)).toEqual({
      kind: 'dated',
      day: '2026-12-06',
      days: 0,
    });
    expect(checkImageAge(day('2026-12-06T23:59:59'), fs)).toMatchObject({
      days: 0,
    });
    expect(checkImageAge(day('2027-03-06T00:00:00'), fs)).toMatchObject({
      days: 90,
    });
    expect(checkImageAge(day('2027-03-07T00:00:00'), fs)).toMatchObject({
      days: 91,
    });
    expect(fs.read).toEqual([
      imageDateFile,
      imageDateFile,
      imageDateFile,
      imageDateFile,
    ]);
    expect(imageDateFile).toBe('/app/ecclium-image-date');
  });

  it('reads the day also without the line break', () => {
    expect(
      checkImageAge(day('2026-12-07T00:00:00'), files({ text: '2026-12-06' })),
    ).toMatchObject({ kind: 'dated', days: 1 });
  });

  it('reads nothing outside the official image', () => {
    const fs = files({ marker: undefined });
    expect(checkImageAge(day('2026-12-06T00:00:00'), fs)).toEqual({
      kind: 'outside',
    });
    expect(fs.read).toEqual([]);
    expect(
      checkImageAge(
        day('2026-12-06T00:00:00'),
        files({ marker: { ...rootFile, uid: 65532 } }),
      ),
    ).toEqual({ kind: 'outside' });
  });

  it.each([
    ['a missing file', { date: undefined }],
    ['a link or a folder', { date: { ...rootFile, isFile: false } }],
    ['a file of another user', { date: { ...rootFile, uid: 65532 } }],
    ['a file the group may write', { date: { ...rootFile, mode: 0o100464 } }],
    ['a file others may write', { date: { ...rootFile, mode: 0o100446 } }],
  ])('does not trust %s', (_name, options) => {
    const fs = files(options);
    expect(checkImageAge(day('2026-12-06T00:00:00'), fs)).toEqual({
      kind: 'unreadable',
    });
    expect(fs.read).toEqual([]);
  });

  it.each([
    '',
    '6.12.2026\n',
    '2026-12-06\n\n',
    ' 2026-12-06\n',
    '2026-12-06T00:00:00Z\n',
    '2026-02-30\n',
    '2026-13-01\n',
  ])('takes no day from %j', (text) => {
    expect(checkImageAge(day('2026-12-06T00:00:00'), files({ text }))).toEqual({
      kind: 'unreadable',
    });
  });

  it('takes a file it cannot read as unreadable', () => {
    const fs: ImageFileSystem = {
      ...files({}),
      readFileSync: () => {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    };
    expect(checkImageAge(day('2026-12-06T00:00:00'), fs)).toEqual({
      kind: 'unreadable',
    });
  });

  it('says when the day lies after today', () => {
    expect(
      checkImageAge(
        day('2026-12-05T23:59:59'),
        files({ text: '2026-12-06\n' }),
      ),
    ).toEqual({ kind: 'future', day: '2026-12-06' });
  });
});

const built = '2026-12-06' as IsoDate;

describe('imageAgeSection', () => {
  it('names the age, and up to 29 days nothing else', () => {
    expect(imageAgeSection({ kind: 'dated', day: built, days: 0 })).toEqual({
      lines: ['Alter des Images: 0 Tage, Kontext vom 06.12.2026.'],
      findings: 0,
    });
    expect(imageAgeSection({ kind: 'dated', day: built, days: 1 })).toEqual({
      lines: ['Alter des Images: 1 Tag, Kontext vom 06.12.2026.'],
      findings: 0,
    });
    expect(imageAgeSection({ kind: 'dated', day: built, days: 29 })).toEqual({
      lines: ['Alter des Images: 29 Tage, Kontext vom 06.12.2026.'],
      findings: 0,
    });
  });

  it.each([30, maxImageAgeDays])(
    'gives a hint that does not count for an image of %i days',
    (days) => {
      expect(imageAgeSection({ kind: 'dated', day: built, days })).toEqual({
        lines: [
          `Hinweis: Das Image ist ${String(days)} Tage alt, Kontext vom 06.12.2026. Prüfen Sie, ob es eine neuere Fassung von Ecclium gibt, beim Self-Hosting mit «./update.sh --check». Ab 91 Tagen ist das Alter ein Befund.`,
        ],
        findings: 0,
      });
    },
  );

  it('makes an image older than 90 days a finding', () => {
    expect(imageAgeSection({ kind: 'dated', day: built, days: 91 })).toEqual({
      lines: [
        'Befund: Das Image ist älter als 90 Tage: 91 Tage, Kontext vom 06.12.2026. Seine Basis-Images von Node.js und Debian sind per Digest fest, darum macht ein neues Bauen aus demselben Kontext nichts jünger. Aktualisieren Sie Ecclium auf eine neuere Fassung.',
      ],
      findings: 1,
    });
  });

  it('says why it checked nothing, without a finding', () => {
    expect(imageAgeSection({ kind: 'outside' })).toEqual({
      lines: [
        'Alter des Images: nicht geprüft, weil ‹ecclium doctor› nicht im offiziellen Image läuft.',
      ],
      findings: 0,
    });
    expect(imageAgeSection({ kind: 'unreadable' })).toEqual({
      lines: [
        'Alter des Images: nicht geprüft, weil die Datei mit dem Tag des Images fehlt, nicht dem Benutzer root gehört, von anderen beschrieben werden darf oder keinen Tag enthält.',
      ],
      findings: 0,
    });
    expect(
      imageAgeSection({ kind: 'future', day: '2026-12-07' as IsoDate }),
    ).toEqual({
      lines: [
        'Alter des Images: nicht geprüft, weil der Tag des Images, der 07.12.2026, nach dem heutigen liegt. Prüfen Sie die Uhr.',
      ],
      findings: 0,
    });
  });
});
