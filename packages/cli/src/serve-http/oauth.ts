/**
 * The start of the OAuth mode of `ecclium serve-http` (ADR 0074): the
 * metadata of the sign-in service, then its keys, both through the
 * outbound path and before the port opens, so that a server whose sign-in
 * service gives no usable key does not start.
 *
 * Two transports, each with fixed paths: the one of the metadata knows
 * only their places and is destroyed once they are read; the one of the
 * keys knows only the path of `jwks_uri`, also on the origin of the
 * metadata, and lives with the server, which closes it at the end. Both
 * go through the proxy of the configuration when one is set (ADR 0035).
 *
 * The exit codes: 69 when the service does not answer or no place has the
 * metadata, 78 when what it answers does not fit the configuration, 70 for
 * a fault of the code. The texts name neither the issuer nor the address
 * of the keys.
 *
 * @packageDocumentation
 */
import {
  createJwtCheck,
  createOAuthKeyCache,
  type JwtCheck,
  type OAuthKeysFetchOutcome,
  type OAuthKeysProblem,
  type OAuthMetadataProblem,
  type OAuthMetadataResult,
  type OAuthClientDocuments,
  oauthMetadataPaths,
  type OAuthSettings,
  readOAuthMetadata,
} from '@ecclium/mcp-churchtools-core';
import {
  createOAuthHttpTransport,
  type OAuthHttpTransportOptions,
  type OAuthTransport,
} from '@ecclium/mcp-churchtools-core/http';
import type { Clock, Logger } from '@ecclium/mcp-churchtools-plugin-api';

import { type ExitCode, exitCodes } from '../exit-codes.js';
import { userAgent } from '../version.js';
import { oauthKeysText, oauthMetadataText } from './texts.js';

/** What the start of the OAuth mode needs. */
export interface OAuthStartOptions {
  /** The OAuth mode of the configuration. */
  readonly oauth: OAuthSettings;
  /** The proxy of the configuration, or undefined for none (ADR 0035). */
  readonly proxy: string | undefined;
  /** The logger of the server, for the lines of the outbound path. */
  readonly logger: Logger;
  /** The clock of the server, for the hour of the keys and the check. */
  readonly clock: Clock;
  /** Hears of every fetch of the keys, for the counters of the process. */
  readonly onFetch: (outcome: OAuthKeysFetchOutcome) => void;
  /** Replaces the factory of the transport to the sign-in service. */
  readonly createTransport?: (
    options: OAuthHttpTransportOptions,
  ) => OAuthTransport;
}

/** The started OAuth mode, or the code and text the start ends with. */
export type OAuthStart =
  | {
      readonly ok: true;
      /** The check of a JWT over the cache of the keys. */
      readonly check: JwtCheck;
      /** The transport of the keys, which the server closes at its end. */
      readonly transport: OAuthTransport;
      /** How many keys the first fetch brought that the server may use. */
      readonly keys: number;
      /** What the metadata say about clients with a metadata document. */
      readonly clientDocuments: OAuthClientDocuments;
    }
  | { readonly ok: false; readonly code: ExitCode; readonly text: string };

// The exit code of each problem of the metadata and of the keys.
const metadataCodes: Readonly<Record<OAuthMetadataProblem, ExitCode>> =
  Object.freeze({
    unreachable: exitCodes.unavailable,
    missing: exitCodes.unavailable,
    form: exitCodes.invalidConfig,
    issuer: exitCodes.invalidConfig,
    keys_address: exitCodes.invalidConfig,
    keys_origin: exitCodes.invalidConfig,
    internal: exitCodes.internal,
  });
const keysCodes: Readonly<Record<OAuthKeysProblem, ExitCode>> = Object.freeze({
  unreachable: exitCodes.unavailable,
  form: exitCodes.invalidConfig,
  none: exitCodes.invalidConfig,
  internal: exitCodes.internal,
});

// Closes every connection of a transport at once. A failure changes
// nothing: the start ends either way, or the server goes on without it.
const destroy = async (
  transport: OAuthTransport | undefined,
): Promise<void> => {
  try {
    await transport?.destroy();
  } catch {
    // Nothing is left to end.
  }
};

/**
 * Starts the OAuth mode: reads the metadata of the sign-in service at the
 * places of its issuer, pins the address of its keys, fetches them once
 * and builds the check of a JWT over the cache of the keys.
 *
 * @param options - The OAuth mode of the configuration, the proxy, the
 *   logger, the clock, the counter of the fetches and, for tests, the
 *   factory of the transport.
 * @returns The check, the transport of the keys and how many keys the
 *   server may use, or the exit code and the text the start ends with. Its
 *   promise never rejects.
 * @example
 * ```ts
 * const started = await startOAuth({ oauth, proxy, logger, clock, onFetch });
 * if (!started.ok) return started.code;
 * ```
 */
export async function startOAuth(
  options: OAuthStartOptions,
): Promise<OAuthStart> {
  const { oauth, proxy, logger, clock, onFetch } = options;
  const create = options.createTransport ?? createOAuthHttpTransport;
  const settingsOf = (
    origin: string,
    paths: readonly string[],
  ): OAuthHttpTransportOptions => ({
    origin,
    paths,
    userAgent,
    logger,
    clock,
    ...(proxy === undefined ? {} : { proxy }),
  });

  // The metadata, through a transport that lives only for the start.
  let metadata: OAuthMetadataResult;
  let metadataTransport: OAuthTransport | undefined;
  try {
    const transport = create(
      settingsOf(oauth.issuerOrigin, oauthMetadataPaths(oauth.issuer)),
    );
    metadataTransport = transport;
    metadata = await readOAuthMetadata({
      issuer: oauth.issuer,
      keysOrigin: oauth.keysOrigin,
      read: async (path) => (await transport.get(path)).body,
    });
  } catch {
    metadata = Object.freeze({ ok: false, problem: 'internal' });
  } finally {
    await destroy(metadataTransport);
  }
  if (!metadata.ok) {
    return Object.freeze({
      ok: false,
      code: metadataCodes[metadata.problem],
      text: oauthMetadataText(metadata.problem),
    });
  }

  // The keys, through a transport of their own with exactly the path of
  // jwks_uri, which the server keeps until its end.
  const { keysOrigin, keysPath } = metadata;
  let keysTransport: OAuthTransport | undefined;
  try {
    const transport = create(settingsOf(keysOrigin, [keysPath]));
    keysTransport = transport;
    const cache = createOAuthKeyCache({
      read: async () => (await transport.get(keysPath)).body,
      algorithms: oauth.algorithms,
      clock,
      logger,
      onFetch,
    });
    const loaded = await cache.load();
    if (!loaded.ok) {
      await destroy(transport);
      return Object.freeze({
        ok: false,
        code: keysCodes[loaded.problem],
        text: oauthKeysText(loaded.problem),
      });
    }
    const check = createJwtCheck({
      issuer: oauth.issuer,
      resource: oauth.resource,
      algorithms: oauth.algorithms,
      allowJwtType: oauth.allowJwtType,
      scopes: oauth.scopes,
      clock,
      keys: cache,
    });
    return Object.freeze({
      ok: true,
      check,
      transport,
      keys: loaded.size,
      clientDocuments: metadata.clientDocuments,
    });
  } catch {
    await destroy(keysTransport);
    return Object.freeze({
      ok: false,
      code: exitCodes.internal,
      text: oauthKeysText('internal'),
    });
  }
}
