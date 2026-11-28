/**
 * The folders a server needs before its first call when it may write, for
 * the start over stdio and `ecclium serve-http` alike (ADR 0031, ADR 0073):
 * the folder of the day keys of the snapshots in the folder of keys, also
 * while the server only reads, so that keys of an earlier run that wrote
 * still go once their retention is over; the folder of the snapshots of
 * writes in the folder of state, where the writes keep snapshots; and the
 * folder of the queue of approvals, for a server that writes. Each is made
 * and checked here, and a folder that cannot be used stops the start,
 * because a write whose snapshot or queue entry cannot be kept is never
 * sent. The folder of the queue gets its day keys with its first entry.
 *
 * It loads nothing but core and the texts, so that the first stage of the
 * start over stdio can use it before the server, its SDK and undici
 * (ADR 0054).
 *
 * @packageDocumentation
 */
import type {
  EccliumConfig,
  PrivateFileCode,
} from '@ecclium/mcp-churchtools-core';
import {
  prepareDayKeyFolder,
  prepareQueueFolder,
  prepareSnapshotFolder,
} from '@ecclium/mcp-churchtools-core/composition';

import {
  dayKeyFolderText,
  type MessageText,
  queueFolderText,
  snapshotFolderText,
} from '../messages/index.js';
import { privateFileCodeOf } from './private-file-code.js';
import { keepsQueue } from './queue.js';
import { keepsSnapshots } from './snapshots.js';

/** Replacements of the preparations, for tests. */
export interface WriteFolderPreparers {
  /** Replaces the check of the folder of the day keys of snapshots. */
  readonly prepareDayKeyFolder?: typeof prepareDayKeyFolder;
  /** Replaces the check of the folder of the snapshots of writes. */
  readonly prepareSnapshotFolder?: typeof prepareSnapshotFolder;
  /** Replaces the check of the folder of the queue of approvals. */
  readonly prepareQueueFolder?: typeof prepareQueueFolder;
}

// Runs one preparation and gives the text of its refusal by core, if any.
// Anything else it throws goes on.
const refusalOf = (
  prepare: () => void,
  text: (code: PrivateFileCode) => MessageText,
): MessageText | undefined => {
  try {
    prepare();
    return undefined;
  } catch (error) {
    const code = privateFileCodeOf(error);
    if (code === undefined) throw error;
    return text(code);
  }
};

/**
 * Makes and checks the folders of the day keys, the snapshots and the
 * queue, in this order, each only where the configuration needs it.
 *
 * @param config - The checked configuration.
 * @param preparers - Replacements for tests.
 * @returns Undefined when every folder can be used, or the text of the
 *   first that cannot.
 * @throws {Error} What a preparation throws that is no refusal of core;
 *   the caller reports it as an internal error.
 * @example
 * ```ts
 * const problem = prepareWriteFolders(config);
 * if (problem !== undefined) output.stderr(problem);
 * ```
 */
export function prepareWriteFolders(
  config: EccliumConfig,
  preparers: WriteFolderPreparers = {},
): MessageText | undefined {
  const keys = preparers.prepareDayKeyFolder ?? prepareDayKeyFolder;
  const snapshots = preparers.prepareSnapshotFolder ?? prepareSnapshotFolder;
  const queue = preparers.prepareQueueFolder ?? prepareQueueFolder;
  const { keysDir } = config;
  const refused =
    (keysDir === undefined
      ? undefined
      : refusalOf(() => {
          keys(keysDir, 'snapshot');
        }, dayKeyFolderText)) ??
    (keepsSnapshots(config)
      ? refusalOf(() => {
          snapshots(config.stateDir);
        }, snapshotFolderText)
      : undefined) ??
    (keepsQueue(config)
      ? refusalOf(() => {
          queue(config.stateDir);
        }, queueFolderText)
      : undefined);
  return refused;
}
