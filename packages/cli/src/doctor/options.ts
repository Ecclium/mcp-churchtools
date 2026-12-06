/**
 * The kind and the options of `ecclium doctor` (ADR 0080), apart from the
 * checks, so that the checks of the server, the texts and the command can
 * share them without importing each other in a circle.
 *
 * @packageDocumentation
 */
import type {
  ConfigResult,
  ConfigSources,
  readProviderKey,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
  OAuthHttpTransportOptions,
  OAuthTransport,
} from '@ecclium/mcp-churchtools-core/http';
import type { QuotaStore } from '@ecclium/mcp-churchtools-plugin-api';
import type { RoutineFileSystem } from '@ecclium/mcp-churchtools-workflows';

import type { Output } from '../output/index.js';
import type { RunnerStartOptions } from '../runner/start.js';
import type { WriteSyncFn } from '../send.js';
import type { EgressProbes } from './egress.js';
import type { ImageFileSystem } from './image.js';

/**
 * The kind of the check (ADR 0080): the server over stdio, the server
 * over HTTP, or the runner.
 */
export type DoctorTarget = 'stdio' | 'http' | 'runner';

/** What `ecclium doctor` needs, with replacements for tests. */
export interface DoctorOptions {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly execArgv: readonly string[];
  /** The kind of the check, from `--http` and `--runner`. */
  readonly target: DoctorTarget;
  /**
   * Whether to name hosts, ports, the names of the tokens and exact
   * deviations and days, which the report hides by default.
   */
  readonly showValues: boolean;
  readonly output: Output;
  /** Replaces the loader of the configuration. */
  readonly load?: ((sources: ConfigSources) => ConfigResult) | undefined;
  /** Replaces the file functions of the loader of the routines. */
  readonly routineFiles?: RoutineFileSystem | undefined;
  /** Replaces the catalog of the runner. */
  readonly createCatalog?: RunnerStartOptions['createCatalog'] | undefined;
  /** Replaces the reading of the file of a key of a model. */
  readonly readModelKey?: typeof readProviderKey | undefined;
  /** Replaces the checks of the outbound path. */
  readonly probes?: EgressProbes | undefined;
  /** Replaces the factory of the transport, such as with the double. */
  readonly createTransport?:
    ((options: HttpTransportOptions) => HttpTransport) | undefined;
  /** Replaces `writeSync` of the stderr writer of the logs. */
  readonly writeSync?: WriteSyncFn | undefined;
  /**
   * Replaces the time, for the day of the exceptions of the policy, the
   * clock and the age of the image.
   */
  readonly now?: (() => number) | undefined;
  /** Replaces the file functions of the check of the age of the image. */
  readonly imageFiles?: ImageFileSystem | undefined;
  /** Replaces the store of the last uses of the bearer tokens. */
  readonly lastUseStore?: QuotaStore | undefined;
  /** Replaces the factory of the transport to the sign-in service. */
  readonly createOAuthTransport?:
    ((options: OAuthHttpTransportOptions) => OAuthTransport) | undefined;
}
