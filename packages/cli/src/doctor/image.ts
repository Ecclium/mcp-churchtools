/**
 * The age of the image for `ecclium doctor` (ADR 0080). The build writes
 * the UTC day of the context into the file `ecclium-image-date`, which the
 * image keeps as `/app/ecclium-image-date`, beside the mark of the
 * official image (ADR 0038).
 *
 * The day of the context is the right measure, not the day of the build:
 * the base images are pinned by digest, so building again from the same
 * context later makes nothing in the image younger.
 *
 * Only the official image is checked, by its mark, and only a file of root
 * that no one else may write. Anything else is not checked and does not
 * count: outside the image there is nothing to age, and a file doctor
 * cannot trust is never taken as fine.
 *
 * @packageDocumentation
 */
import { lstatSync, readFileSync } from 'node:fs';

import {
  type ImageMarkerFileSystem,
  isOfficialImage,
} from '@ecclium/mcp-churchtools-core';
import { type IsoDate, isIsoDate } from '@ecclium/mcp-churchtools-plugin-api';

/** The file with the day of the context, in the official image. */
export const imageDateFile = '/app/ecclium-image-date';

/** The most days an image may be old before it is a finding. */
export const maxImageAgeDays = 90;

/** From this many days on doctor gives a hint, which never counts (ADR 0082). */
export const imageAgeHintDays = 30;

/** The file functions of the check, replaced in tests. */
export interface ImageFileSystem extends ImageMarkerFileSystem {
  readonly readFileSync: (path: string, encoding: 'utf8') => string;
}

const nodeFileSystem: ImageFileSystem = Object.freeze({
  lstatSync,
  readFileSync,
});

/** How the age of the image came out. */
export type ImageAgeCheck =
  /** Not in the official image. */
  | { readonly kind: 'outside' }
  /** The file is missing, not of root, or not one day. */
  | { readonly kind: 'unreadable' }
  /** The day lies after today, by the local clock. */
  | { readonly kind: 'future'; readonly day: IsoDate }
  | { readonly kind: 'dated'; readonly day: IsoDate; readonly days: number };

const dayMs = 86_400_000;
const dayLine = /^(\d{4}-\d{2}-\d{2})\n?$/u;

/**
 * Reads the day of the image and how many whole days ago it was.
 *
 * @param now - The local time, in milliseconds since 1970.
 * @param fs - The file functions, only for tests.
 * @returns The age of the image, or why it is not checked.
 * @example
 * ```ts
 * checkImageAge(Date.now());
 * ```
 */
export function checkImageAge(
  now: number,
  fs: ImageFileSystem = nodeFileSystem,
): ImageAgeCheck {
  if (!isOfficialImage(fs)) return Object.freeze({ kind: 'outside' });
  let text: string;
  try {
    // A file of root that neither the group nor others may write, as the
    // mark itself; no link.
    const stats = fs.lstatSync(imageDateFile);
    if (!stats.isFile() || stats.uid !== 0 || (stats.mode & 0o022) !== 0) {
      return Object.freeze({ kind: 'unreadable' });
    }
    text = fs.readFileSync(imageDateFile, 'utf8');
  } catch {
    return Object.freeze({ kind: 'unreadable' });
  }
  const day = dayLine.exec(text)?.[1];
  if (day === undefined || !isIsoDate(day)) {
    return Object.freeze({ kind: 'unreadable' });
  }
  const days = Math.floor((now - Date.parse(`${day}T00:00:00Z`)) / dayMs);
  return Object.freeze(
    days < 0 ? { kind: 'future', day } : { kind: 'dated', day, days },
  );
}
