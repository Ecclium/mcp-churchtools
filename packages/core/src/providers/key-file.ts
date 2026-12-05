/**
 * Reads the key of a provider of a language model from its file (ADR
 * 0033), with the checks of the token file of ChurchTools: an absolute
 * path, opened without following a link, a regular file of the user
 * without rights for group and others, visible ASCII only. The key stays
 * a `Secret`, which only the outbound path opens.
 *
 * Only the composition root reads it, when it builds the transport of the
 * provider, so the server over stdio never holds the key of a model.
 *
 * @packageDocumentation
 */
import type { SecretFileCheck } from '../config/secret-files.js';
import { Secret } from '../http/index.js';
import {
  readTokenFile,
  type TokenFileResult,
  type TokenFileSystem,
} from '../config/token-file.js';

/**
 * Reads the file of the key of a provider.
 *
 * @param path - The absolute path of the file, from the file of the
 *   providers.
 * @param fs - The file functions, only for tests.
 * @param check - How owner and rights are checked (ADR 0038).
 * @returns The key as a `Secret`, or the code of the first check of the
 *   token file that failed, such as `token_file_mode`.
 * @throws {TypeError} When the path is not a string.
 * @example
 * ```ts
 * const key = readProviderKey(provider.apiKeyFile, undefined, config.secretFileCheck);
 * if (!key.ok) report(key.code);
 * ```
 */
export function readProviderKey(
  path: string,
  fs: TokenFileSystem | undefined,
  check: SecretFileCheck,
): TokenFileResult<Secret> {
  return readTokenFile(path, (value) => new Secret(value), fs, check);
}
