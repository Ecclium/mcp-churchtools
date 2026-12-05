import { describe, expect, it } from 'vitest';

import {
  type ImageMarkerFileSystem,
  type ImageMarkerStats,
  isOfficialImage,
  isSecretFileCheck,
  officialImageMarker,
  secretFileChecks,
} from './secret-files.js';

// The marker only says that the switch may relax (ADR 0038). Each way it
// can be wrong must keep the strict check: a link, a folder, a file of
// another user or one that others may write.

const marker = (
  stats: Partial<Omit<ImageMarkerStats, 'isFile'>> & {
    readonly isFile?: boolean;
  } = {},
): ImageMarkerFileSystem & { readonly asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    lstatSync: (path) => {
      asked.push(path);
      return {
        isFile: () => stats.isFile ?? true,
        uid: stats.uid ?? 0,
        mode: stats.mode ?? 0o100444,
      };
    },
  };
};

const failing = (code: string): ImageMarkerFileSystem => ({
  lstatSync: () => {
    throw Object.assign(new Error(`${code}: lstat`), { code });
  },
});

describe('isOfficialImage', () => {
  it('finds the marker of the image as a file of root that nobody else may write', () => {
    const fs = marker();
    expect(isOfficialImage(fs)).toBe(true);
    expect(fs.asked).toEqual(['/app/ecclium-image']);
    expect(officialImageMarker).toBe('/app/ecclium-image');
    expect(isOfficialImage(marker({ mode: 0o100400 }))).toBe(true);
    expect(isOfficialImage(marker({ mode: 0o100555 }))).toBe(true);
  });

  it.each([
    ['a link or a folder', { isFile: false }],
    ['a file of another user', { uid: 65532 }],
    ['a file of the user 1000', { uid: 1000 }],
    ['a file the group may write', { mode: 0o100464 }],
    ['a file others may write', { mode: 0o100446 }],
    ['a file all may write', { mode: 0o100666 }],
  ])('refuses %s', (_name, stats) => {
    expect(isOfficialImage(marker(stats))).toBe(false);
  });

  it.each(['ENOENT', 'EACCES', 'ENOTDIR', 'ELOOP', 'EIO'])(
    'refuses when the marker cannot be seen: %s',
    (code) => {
      expect(isOfficialImage(failing(code))).toBe(false);
    },
  );

  it('refuses a marker that throws something that is not an error', () => {
    expect(
      isOfficialImage({
        lstatSync: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
          throw 'odd';
        },
      }),
    ).toBe(false);
  });

  it('finds no marker on the system of the tests', () => {
    expect(isOfficialImage()).toBe(false);
  });
});

describe('isSecretFileCheck', () => {
  it('knows exactly strict and relaxed', () => {
    expect(secretFileChecks).toEqual(['strict', 'relaxed']);
    expect(Object.isFrozen(secretFileChecks)).toBe(true);
    for (const value of secretFileChecks) {
      expect(isSecretFileCheck(value)).toBe(true);
    }
    for (const value of ['RELAXED', 'Strict', 'relaxed ', '', 'off', 0, true]) {
      expect(isSecretFileCheck(value)).toBe(false);
    }
    expect(isSecretFileCheck(undefined)).toBe(false);
    expect(isSecretFileCheck(null)).toBe(false);
  });
});
