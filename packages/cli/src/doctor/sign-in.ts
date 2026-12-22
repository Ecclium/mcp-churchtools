/**
 * The sign-in service of the server over HTTP for `ecclium doctor --http`
 * (ADR 0080, ADR 0074): whether its metadata and its keys can be read,
 * exactly as the start of `ecclium serve-http` reads them. It runs the
 * same start of the OAuth mode and ends its transports at once.
 *
 * A start that fails is a finding, whatever its exit code would be: with
 * it the server over HTTP does not start. The answers of the service do
 * not time the clock, which compares with ChurchTools alone.
 *
 * @packageDocumentation
 */
import type {
  EccliumConfig,
  OAuthClientDocuments,
} from '@ecclium/mcp-churchtools-core';
import {
  createLogger,
  createStderrWriter,
} from '@ecclium/mcp-churchtools-core/composition';
import type {
  OAuthHttpTransportOptions,
  OAuthTransport,
} from '@ecclium/mcp-churchtools-core/http';

import type { WriteSyncFn } from '../send.js';
import { startOAuth } from '../serve-http/oauth.js';

/** How the sign-in service came out. */
export type SignInCheck =
  /** `ECCLIUM_OAUTH_ISSUER` is not set: only bearer tokens sign in. */
  | { readonly kind: 'unset' }
  /** Metadata and keys read; how many keys the server may use. */
  | {
      readonly kind: 'ready';
      readonly issuer: string;
      readonly keys: number;
      /** What the metadata say about clients with a metadata document. */
      readonly clientDocuments: OAuthClientDocuments;
    }
  /** The start of the OAuth mode failed, with its text. */
  | { readonly kind: 'failed'; readonly issuer: string; readonly text: string };

/** What the check of the sign-in service needs. */
export interface SignInOptions {
  /** The configuration of the server over HTTP. */
  readonly config: Pick<EccliumConfig, 'oauth' | 'egressProxy'>;
  /** The local time, in milliseconds since 1970. */
  readonly now: () => number;
  /** Replaces `writeSync` of the stderr writer of the logs, for tests. */
  readonly writeSync?: WriteSyncFn | undefined;
  /** Replaces the factory of the transport to the service, for tests. */
  readonly createTransport?:
    ((options: OAuthHttpTransportOptions) => OAuthTransport) | undefined;
}

/**
 * Reads the metadata and the keys of the sign-in service, as the start of
 * the server does, and ends the transport of the keys.
 *
 * @param options - The configuration, the clock and, for tests, the
 *   writer and the factory of the transport.
 * @returns How the service came out, frozen. Its promise never rejects.
 * @example
 * ```ts
 * const signIn = await checkSignIn({ config, now: () => Date.now() });
 * ```
 */
export async function checkSignIn(
  options: SignInOptions,
): Promise<SignInCheck> {
  const { oauth, egressProxy } = options.config;
  if (oauth === undefined) return Object.freeze({ kind: 'unset' });
  const clock = { now: options.now };
  // Only warnings and errors: doctor speaks to a person in a terminal, and
  // the lines of a sign-in that went well tell its report nothing new.
  const logger = createLogger({
    writer: createStderrWriter(
      options.writeSync === undefined ? {} : { writeSync: options.writeSync },
    ),
    clock,
    minLevel: 'warn',
  });
  const started = await startOAuth({
    oauth,
    proxy: egressProxy,
    logger,
    clock,
    onFetch: () => undefined,
    createTransport: options.createTransport,
  });
  if (!started.ok) {
    return Object.freeze({
      kind: 'failed',
      issuer: oauth.issuer,
      text: started.text,
    });
  }
  try {
    await started.transport.destroy();
  } catch {
    // Nothing is left to end.
  }
  return Object.freeze({
    kind: 'ready',
    issuer: oauth.issuer,
    keys: started.keys,
    clientDocuments: started.clientDocuments,
  });
}
