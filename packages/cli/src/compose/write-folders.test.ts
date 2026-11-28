import { type EccliumConfig, loadConfig } from '@ecclium/mcp-churchtools-core';
import { PrivateFileError } from '@ecclium/mcp-churchtools-core/composition';
import { doubleOrigin, makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import {
  dayKeyFolderText,
  queueFolderText,
  snapshotFolderText,
} from '../messages/index.js';
import { prepareWriteFolders } from './write-folders.js';

// The folders a server needs to write, shared by the start over stdio and
// `ecclium serve-http` (ADR 0031, ADR 0073): which it prepares, in which
// order, and what a refusal gives. The preparations are replaced, so that
// nothing touches the disk.

const loaded = loadConfig({
  environment: {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN: makeCanary('token').value,
  },
  transport: 'stdio',
});
if (!loaded.ok) throw new Error('the configuration of the test is invalid');

const configOf = (change: Partial<EccliumConfig>): EccliumConfig => ({
  ...loaded.config,
  ...change,
});

const writing = configOf({
  readOnly: false,
  snapshots: true,
  keysDir: '/path/to/keys',
  stateDir: '/path/to/state',
});

// Records each preparation and refuses the one named.
const preparers = (refuse?: 'keys' | 'snapshots' | 'queue', error?: Error) => {
  const done: string[] = [];
  const step = (name: 'keys' | 'snapshots' | 'queue') => () => {
    done.push(name);
    if (name === refuse) throw error ?? new PrivateFileError('unsafe');
  };
  return {
    done,
    options: {
      prepareDayKeyFolder: step('keys'),
      prepareSnapshotFolder: step('snapshots'),
      prepareQueueFolder: step('queue'),
    },
  };
};

describe('the folders a server needs to write', () => {
  it('prepares the day keys, the snapshots and the queue, in this order, for a server that writes', () => {
    const { done, options } = preparers();
    expect(prepareWriteFolders(writing, options)).toBeUndefined();
    expect(done).toEqual(['keys', 'snapshots', 'queue']);
  });

  it('prepares only the folder of the day keys for a server that reads with a folder of keys', () => {
    const { done, options } = preparers();
    expect(
      prepareWriteFolders(configOf({ ...writing, readOnly: true }), options),
    ).toBeUndefined();
    expect(done).toEqual(['keys']);
  });

  it('keeps no folder of snapshots when the snapshots are off, and none at all without a folder of keys', () => {
    const off = preparers();
    prepareWriteFolders(
      configOf({ ...writing, snapshots: false }),
      off.options,
    );
    expect(off.done).toEqual(['keys', 'queue']);
    const none = preparers();
    prepareWriteFolders(
      configOf({ ...writing, keysDir: undefined }),
      none.options,
    );
    expect(none.done).toEqual([]);
  });

  it.each([
    ['keys', dayKeyFolderText('unsafe'), ['keys']],
    ['snapshots', snapshotFolderText('unsafe'), ['keys', 'snapshots']],
    ['queue', queueFolderText('unsafe'), ['keys', 'snapshots', 'queue']],
  ] as const)(
    'gives the text of a refused folder of %s and prepares nothing after it',
    (refuse, text, steps) => {
      const { done, options } = preparers(refuse);
      expect(prepareWriteFolders(writing, options)).toBe(text);
      expect(done).toEqual(steps);
    },
  );

  it('throws on what is no refusal of core', () => {
    const { options } = preparers('snapshots', new TypeError('other'));
    expect(() => prepareWriteFolders(writing, options)).toThrow('other');
  });
});
