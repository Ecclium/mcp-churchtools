/**
 * How the readers of the files with a secret check their owner and their
 * rights (ADR 0038), and the mark of the official image that allows the
 * relaxed check.
 *
 * The files with a secret are the token for ChurchTools, the folder of the
 * tokens of the runner and the files in it, the file of the HTTP tokens,
 * the keys for pseudonyms and for the marking, the keys of the models and
 * the file of the ping URL. By default each must belong to the user of the
 * process and give the group and others no right. Docker Desktop and some
 * NAS do not map the owner and the rights of mounted files that way, so
 * the official image may relax exactly these two checks. Every other check
 * of a reader stays: no link at the last part, a regular file, the size
 * and the characters.
 *
 * Its only runtime imports are built-in modules, so a test can run it from
 * source in a child process.
 *
 * @packageDocumentation
 */
import { lstatSync } from 'node:fs';

/**
 * The ways to check owner and rights of a file with a secret, frozen:
 * `strict` checks both, `relaxed` neither.
 */
export const secretFileChecks = Object.freeze(['strict', 'relaxed'] as const);

/** How owner and rights of a file with a secret are checked. */
export type SecretFileCheck = (typeof secretFileChecks)[number];

/**
 * Whether a value is a way to check owner and rights. The readers throw
 * for anything else, so that a mistake in the code never reads as relaxed.
 *
 * @param value - The value.
 * @returns Whether it is `strict` or `relaxed`.
 * @example
 * ```ts
 * isSecretFileCheck('relaxed'); // true
 * ```
 */
export function isSecretFileCheck(value: unknown): value is SecretFileCheck {
  return value === 'strict' || value === 'relaxed';
}

/**
 * The file that marks the official image. Its build stage creates it under
 * `/app`, which belongs to root and nobody else may write. The mark is a
 * feature and no enforcement: whoever is root on the host can make the
 * same file.
 */
export const officialImageMarker = '/app/ecclium-image';

/** What the check of the mark needs to know of the file. */
export interface ImageMarkerStats {
  isFile(): boolean;
  readonly uid: number;
  readonly mode: number;
}

/** The file functions the check of the mark uses, replaced in tests. */
export interface ImageMarkerFileSystem {
  /** Must not follow a link at the last part of the path. */
  readonly lstatSync: (path: string) => ImageMarkerStats;
}

const nodeFileSystem: ImageMarkerFileSystem = Object.freeze({ lstatSync });

/**
 * Whether the process runs in the official image: the mark is a regular
 * file, no link, belongs to root, and neither the group nor others may
 * write it. Any error, such as a missing file, reads as no.
 *
 * @param fs - The file functions, only for tests.
 * @returns Whether the mark of the official image is there.
 * @example
 * ```ts
 * if (!isOfficialImage()) report('secret_file_check_outside_image');
 * ```
 */
export function isOfficialImage(
  fs: ImageMarkerFileSystem = nodeFileSystem,
): boolean {
  try {
    const stats = fs.lstatSync(officialImageMarker);
    return stats.isFile() && stats.uid === 0 && (stats.mode & 0o022) === 0;
  } catch {
    return false;
  }
}
