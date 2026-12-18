import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  approvalQuotaKey,
  bearerLastUseKey,
  type Clock,
  type IsoDate,
  type Logger,
  type QuotaKey,
  runQuotaKey,
  type TenantId,
  writeQuotaKey,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  quotaContext,
  quotaStoreChecks,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, describe, expect, it } from 'vitest';

import {
  createFileQuotaStore,
  type FileQuotaStoreOptions,
  maxApprovalKeys,
  maxLastUseKeys,
  maxQuotaActors,
  maxQuotaFileBytes,
  maxRunKeys,
  maxWriteKeysPerActor,
  orphanLockMs,
  prepareQuotaFolder,
  type QuotaFileSystem,
} from './index.js';

// The store against real folders in the temporary folder, and with file
// functions of its own where the disk cannot show a case, such as a file
// of another owner (ADR 0063).

const base = mkdtempSync(join(tmpdir(), 'ecclium-quota-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

let folders = 0;
// A folder of state with 0700 and its folder quota, made by the start.
const freshState = (): string => {
  folders += 1;
  const state = join(base, `state-${String(folders)}`);
  mkdirSync(state, { mode: 0o700 });
  const prepared = prepareQuotaFolder(state);
  if (!prepared.ok) throw new Error(prepared.code);
  return state;
};

const clock: Clock = Object.freeze({ now: () => Date.now() });
// A clock that runs from a fixed time on, so that the deadline of a lock
// passes as it would, and the files of decisions are judged by a day the
// test chose rather than by today.
const clockFrom = (start: number): Clock => {
  const began = Date.now();
  return Object.freeze({ now: () => start + (Date.now() - began) });
};
const day = '2026-10-24' as IsoDate;
const key: QuotaKey = 'special_reads';
const ctx = quotaContext('demo-tenant', 'service', 'stdio:local-stdio');
const failure = 'The store of quotas failed.';

const nodeFs: QuotaFileSystem = Object.freeze({
  mkdirSync: (path: string, mode: number) => {
    mkdirSync(path, { mode });
  },
  openSync,
  fstatSync,
  lstatSync,
  readSync,
  writeSync,
  fsyncSync,
  closeSync,
  renameSync,
  linkSync,
  unlinkSync,
  readdirSync: (path: string) => readdirSync(path),
  getuid: () => process.getuid?.(),
  constants,
});

const open = (stateDir: string, extra: Partial<FileQuotaStoreOptions> = {}) =>
  createFileQuotaStore({
    stateDir,
    clock,
    pid: 4242,
    host: 'example-host',
    ...extra,
  });

const fileOf = (state: string, name = `demo-tenant-${day}.json`) =>
  join(state, 'quota', name);

const countsOf = (counter: number) =>
  JSON.stringify({
    v: 1,
    tenant: 'demo-tenant',
    day,
    counts: { 'service:stdio:local-stdio': { special_reads: counter } },
  });

describe('the file of the last uses', () => {
  // The last day a sign-in was used, one file per tenant (ADR 0074).
  const tenant = 'demo-tenant' as TenantId;
  const lastUse = bearerLastUseKey('claude-code-office');
  const lastUseFile = (state: string) =>
    join(state, 'quota', 'demo-tenant.last-use.json');

  it('writes keys and days only, in a file of the user with 0600 without a day in its name, and leaves no lock', async () => {
    const state = freshState();
    await open(state).noteLastUse(tenant, lastUse, day);
    const fd = openSync(lastUseFile(state), 'r');
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(fd, 'utf8'))).toEqual({
        v: 1,
        tenant: 'demo-tenant',
        lastUse: { 'bearer:claude-code-office': day },
      });
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(join(state, 'quota'))).toEqual([
      'demo-tenant.last-use.json',
    ]);
  });

  it('writes only when the day changes, and takes no lock for a day it holds', async () => {
    const state = freshState();
    let renames = 0;
    let creates = 0;
    const counting: QuotaFileSystem = Object.freeze({
      ...nodeFs,
      renameSync: (from: string, to: string) => {
        renames += 1;
        renameSync(from, to);
      },
      openSync: (path: string, flags: number, mode?: number) => {
        if ((flags & constants.O_CREAT) !== 0) creates += 1;
        return openSync(path, flags, mode);
      },
    });
    const store = open(state, { fs: counting });
    await store.noteLastUse(tenant, lastUse, day);
    expect([renames, creates]).toEqual([1, 2]);
    for (let index = 0; index < 5; index += 1) {
      await store.noteLastUse(tenant, lastUse, day);
    }
    await store.noteLastUse(tenant, lastUse, '2026-10-01' as IsoDate);
    // Neither a lock nor a temporary file nor a rename for a day it holds.
    expect([renames, creates]).toEqual([1, 2]);
    await store.noteLastUse(tenant, lastUse, '2026-10-25' as IsoDate);
    expect([renames, creates]).toEqual([2, 4]);
  });

  it.each([
    ['no JSON', '{'],
    [
      'another tenant',
      JSON.stringify({ v: 1, tenant: 'other-tenant', lastUse: {} }),
    ],
    [
      'a key of another form',
      JSON.stringify({ v: 1, tenant: 'demo-tenant', lastUse: { x: day } }),
    ],
    [
      'a day that is none',
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        lastUse: { 'bearer:claude-code-office': '2026-02-30' },
      }),
    ],
    [
      'another version',
      JSON.stringify({ v: 2, tenant: 'demo-tenant', lastUse: {} }),
    ],
  ])('refuses a file with %s', async (_name, text) => {
    const state = freshState();
    writeFileSync(lastUseFile(state), text, { mode: 0o600 });
    chmodSync(lastUseFile(state), 0o600);
    const store = open(state);
    await expect(store.readLastUse(tenant, lastUse)).rejects.toThrow(failure);
    await expect(store.noteLastUse(tenant, lastUse, day)).rejects.toThrow(
      failure,
    );
  });

  it('refuses a file of the last uses that group or others may read, and a link in its place, as the counters do', async () => {
    const loose = freshState();
    writeFileSync(
      lastUseFile(loose),
      JSON.stringify({ v: 1, tenant: 'demo-tenant', lastUse: {} }),
      { mode: 0o644 },
    );
    chmodSync(lastUseFile(loose), 0o644);
    await expect(open(loose).readLastUse(tenant, lastUse)).rejects.toThrow(
      failure,
    );
    await expect(open(loose).noteLastUse(tenant, lastUse, day)).rejects.toThrow(
      failure,
    );
    const linked = freshState();
    const target = join(linked, 'elsewhere.json');
    writeFileSync(
      target,
      JSON.stringify({ v: 1, tenant: 'demo-tenant', lastUse: {} }),
      { mode: 0o600 },
    );
    symlinkSync(target, lastUseFile(linked));
    await expect(open(linked).readLastUse(tenant, lastUse)).rejects.toThrow(
      failure,
    );
    // Counter-check: the same content with 0600 and no link reads.
    const fine = freshState();
    writeFileSync(
      lastUseFile(fine),
      JSON.stringify({ v: 1, tenant: 'demo-tenant', lastUse: {} }),
      { mode: 0o600 },
    );
    chmodSync(lastUseFile(fine), 0o600);
    await expect(open(fine).readLastUse(tenant, lastUse)).resolves.toBe(
      undefined,
    );
  });

  // A file with the given number of keys of other tokens, all on one day.
  const fileWithKeys = (state: string, count: number, on: string) => {
    const days: Record<string, string> = {};
    for (let index = 0; index < count; index += 1) {
      days[`bearer:client-${String(index)}`] = on;
    }
    writeFileSync(
      lastUseFile(state),
      JSON.stringify({ v: 1, tenant: 'demo-tenant', lastUse: days }),
      { mode: 0o600 },
    );
    chmodSync(lastUseFile(state), 0o600);
  };

  it('holds at most 512 keys: refuses a file with more and a new key beyond them, and takes one once old days went', async () => {
    expect(maxLastUseKeys).toBe(512);
    const over = freshState();
    fileWithKeys(over, maxLastUseKeys + 1, day);
    await expect(open(over).readLastUse(tenant, lastUse)).rejects.toThrow(
      failure,
    );
    const full = freshState();
    fileWithKeys(full, maxLastUseKeys, day);
    await expect(open(full).readLastUse(tenant, lastUse)).resolves.toBe(
      undefined,
    );
    await expect(open(full).noteLastUse(tenant, lastUse, day)).rejects.toThrow(
      failure,
    );
    // Days more than 365 days before the new one go first, and make room.
    const stale = freshState();
    fileWithKeys(stale, maxLastUseKeys, '2025-10-23');
    await open(stale).noteLastUse(tenant, lastUse, day);
    await expect(open(stale).readLastUse(tenant, lastUse)).resolves.toBe(day);
    await expect(
      open(stale).readLastUse(tenant, bearerLastUseKey('client-0')),
    ).resolves.toBeUndefined();
  });

  it('fails when the lock of another does not clear in time, and writes nothing', async () => {
    const state = freshState();
    const lock = `${lastUseFile(state)}.lock`;
    writeFileSync(lock, '{}', { mode: 0o600 });
    let now = Date.now();
    const store = open(state, {
      clock: { now: () => now },
      sleep: () => {
        now += 500;
        return Promise.resolve();
      },
    });
    await expect(store.noteLastUse(tenant, lastUse, day)).rejects.toThrow(
      failure,
    );
    expect(readdirSync(join(state, 'quota'))).toEqual([
      'demo-tenant.last-use.json.lock',
    ]);
  });

  it('removes a temporary file and a lock moved aside that a process left of it, and nothing else', async () => {
    const state = freshState();
    const folder = join(state, 'quota');
    const left = [
      '.demo-tenant.last-use.99.0123456789abcdef.tmp',
      'demo-tenant.last-use.json.lock.99.0123456789abcdef.stale',
    ];
    const kept = [
      '.other-tenant.last-use.99.0123456789abcdef.tmp',
      'demo-tenant.last-use.notes',
    ];
    for (const name of [...left, ...kept]) {
      writeFileSync(join(folder, name), '', { mode: 0o600 });
    }
    await open(state).noteLastUse(tenant, lastUse, day);
    expect(readdirSync(folder).sort()).toEqual(
      [...kept, 'demo-tenant.last-use.json'].sort(),
    );
  });

  it('keeps the file of the last uses when the files of earlier days go', async () => {
    const state = freshState();
    const store = open(state);
    await store.noteLastUse(tenant, lastUse, day);
    await store.increment(ctx, key, day);
    await store.increment(ctx, key, '2026-10-25' as IsoDate);
    expect(readdirSync(join(state, 'quota')).sort()).toEqual([
      'demo-tenant-2026-10-25.json',
      'demo-tenant.last-use.json',
    ]);
    await expect(store.readLastUse(tenant, lastUse)).resolves.toBe(day);
  });

  // The days go after 365 days by the clock of the store, also without a
  // later sign-in that would note a day (ADR 0074).
  describe('pruneLastUses', () => {
    const at = (isoDay: string): Clock =>
      Object.freeze({ now: () => Date.parse(`${isoDay}T12:00:00Z`) });
    const other = bearerLastUseKey('client-other');

    it('keeps a day of exactly 365 days ago and removes one of 366, under the lock of the file', async () => {
      const state = freshState();
      const writer = open(state);
      await writer.noteLastUse(tenant, lastUse, '2025-11-27' as IsoDate);
      await writer.noteLastUse(tenant, other, '2025-11-26' as IsoDate);
      const store = open(state, { clock: at('2026-11-27') });
      await expect(store.pruneLastUses(tenant)).resolves.toBe(1);
      await expect(store.readLastUse(tenant, lastUse)).resolves.toBe(
        '2025-11-27',
      );
      await expect(store.readLastUse(tenant, other)).resolves.toBeUndefined();
      expect(readdirSync(join(state, 'quota'))).toEqual([
        'demo-tenant.last-use.json',
      ]);
      // Counter-check: one day later the other day goes as well, and with
      // it the file.
      const later = open(state, { clock: at('2026-11-28') });
      await expect(later.pruneLastUses(tenant)).resolves.toBe(1);
      expect(readdirSync(join(state, 'quota'))).toEqual([]);
      await expect(later.readLastUse(tenant, lastUse)).resolves.toBeUndefined();
    });

    it('changes nothing and takes no lock when no day is past its time, also without a file', async () => {
      const state = freshState();
      let creates = 0;
      let renames = 0;
      const counting: QuotaFileSystem = Object.freeze({
        ...nodeFs,
        renameSync: (from: string, to: string) => {
          renames += 1;
          renameSync(from, to);
        },
        openSync: (path: string, flags: number, mode?: number) => {
          if ((flags & constants.O_CREAT) !== 0) creates += 1;
          return openSync(path, flags, mode);
        },
      });
      const store = open(state, { clock: at('2026-11-27'), fs: counting });
      await expect(store.pruneLastUses(tenant)).resolves.toBe(0);
      await open(state).noteLastUse(tenant, lastUse, '2026-01-01' as IsoDate);
      await expect(store.pruneLastUses(tenant)).resolves.toBe(0);
      expect([creates, renames]).toEqual([0, 0]);
      await expect(store.readLastUse(tenant, lastUse)).resolves.toBe(
        '2026-01-01',
      );
    });

    it('fails with the fixed error when the clock gives no day, a file is foreign or the lock does not clear', async () => {
      const state = freshState();
      await open(state).noteLastUse(tenant, lastUse, '2024-01-01' as IsoDate);
      const broken = open(state, { clock: { now: () => Number.NaN } });
      await expect(broken.pruneLastUses(tenant)).rejects.toThrow(failure);
      const foreign = freshState();
      writeFileSync(
        lastUseFile(foreign),
        JSON.stringify({ v: 1, tenant: 'other-tenant', lastUse: {} }),
        { mode: 0o600 },
      );
      await expect(
        open(foreign, { clock: at('2026-11-27') }).pruneLastUses(tenant),
      ).rejects.toThrow(failure);
      // The clock of the lock is the real one, so that the lock is fresh.
      writeFileSync(`${lastUseFile(state)}.lock`, '{}', { mode: 0o600 });
      let now = Date.now();
      const waiting = open(state, {
        clock: { now: () => now },
        sleep: () => {
          now += 500;
          return Promise.resolve();
        },
      });
      await expect(waiting.pruneLastUses(tenant)).rejects.toThrow(failure);
      await expect(open(state).readLastUse(tenant, lastUse)).resolves.toBe(
        '2024-01-01',
      );
    });

    it('refuses a tenant that does not fit', async () => {
      const store = open(freshState());
      await expect(
        store.pruneLastUses('../tenant' as TenantId),
      ).rejects.toThrow(TypeError);
    });
  });
});

describe('the file of quotas', () => {
  it.each(quotaStoreChecks)('$name', async ({ run }) => {
    const state = freshState();
    // The real clock, as a plugin author would run the checks.
    await run(() => open(state));
  });

  it('writes counters only, in a file of the user with 0600, and leaves no lock', async () => {
    const state = freshState();
    await open(state).increment(ctx, key, day);
    await open(state).increment(
      quotaContext('demo-tenant', 'user', 'stdio:other'),
      key,
      day,
    );
    // Mode and content from one descriptor, so that both are of one file.
    const fd = openSync(fileOf(state), 'r');
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(fd, 'utf8'))).toEqual({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: {
          'service:stdio:local-stdio': { special_reads: 1 },
          'user:stdio:other': { special_reads: 1 },
        },
      });
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(join(state, 'quota'))).toEqual([
      `demo-tenant-${day}.json`,
    ]);
  });

  it('counts on from a file it wrote before', async () => {
    const state = freshState();
    writeFileSync(fileOf(state), countsOf(199), { mode: 0o600 });
    await expect(open(state).increment(ctx, key, day)).resolves.toBe(200);
    await expect(open(state).read(ctx, key, day)).resolves.toBe(200);
  });

  it('removes the files of the tenant for earlier days, and nothing else', async () => {
    const state = freshState();
    const names = [
      'demo-tenant-2026-10-23.json',
      'demo-tenant-2026-10-23.json.lock',
      'demo-tenant-2026-10-25.json',
      'other-tenant-2026-10-23.json',
      'demo-tenant-2026-10-23.json.bak',
      'demo-tenant-2026-10-23.json.lock.4242.0123456789abcdef.stale',
      'demo-tenant-2026-10-23.json.lock.x.stale',
      '.demo-tenant-2026-10-23.4242.0123456789abcdef.tmp',
      '.demo-tenant-2026-10-24.4242.0123456789abcdef.tmp',
      'notes.txt',
    ];
    for (const name of names) {
      writeFileSync(fileOf(state, name), '{}', { mode: 0o600 });
    }
    await open(state).increment(ctx, key, day);
    expect(readdirSync(join(state, 'quota')).sort()).toEqual(
      [
        `demo-tenant-${day}.json`,
        'demo-tenant-2026-10-23.json.bak',
        'demo-tenant-2026-10-23.json.lock.x.stale',
        '.demo-tenant-2026-10-24.4242.0123456789abcdef.tmp',
        'demo-tenant-2026-10-25.json',
        'notes.txt',
        'other-tenant-2026-10-23.json',
      ].sort(),
    );
  });

  // The counters of decisions about entries of the queue (ADR 0029).
  const decision = approvalQuotaKey('5e'.repeat(32));
  const approvalsOf = (approvals: Record<string, unknown>) =>
    JSON.stringify({ v: 1, tenant: 'demo-tenant', day, approvals });

  it('keeps the counters of decisions in a file of their own, without an actor', async () => {
    const state = freshState();
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await open(state, { clock: at }).increment(ctx, decision, day);
    await open(state, { clock: at }).increment(
      quotaContext('demo-tenant', 'user', 'stdio:operator'),
      decision,
      day,
    );
    const fd = openSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      'r',
    );
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(fd, 'utf8'))).toEqual({
        v: 1,
        tenant: 'demo-tenant',
        day,
        approvals: { [decision]: 2 },
      });
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(join(state, 'quota'))).toEqual([
      `demo-tenant-${day}.approvals.json`,
    ]);
  });

  it('counts on from a file of decisions it wrote before', async () => {
    const state = freshState();
    writeFileSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      approvalsOf({ [decision]: 1 }),
      { mode: 0o600 },
    );
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await expect(
      open(state, { clock: at }).read(ctx, decision, day),
    ).resolves.toBe(1);
    await expect(
      open(state, { clock: at }).increment(ctx, decision, day),
    ).resolves.toBe(2);
  });

  // Whether a descriptor belongs to a folder, for fakes that watch or fail
  // only the flush of the folder.
  const isFolderFd = (fd: number): boolean => fstatSync(fd).isDirectory();
  const systemError = (code: string): Error =>
    Object.assign(new Error('from the system'), { code });

  it('flushes the folder after the rename of every file of counts', async () => {
    const state = freshState();
    const calls: string[] = [];
    const fs: QuotaFileSystem = Object.freeze({
      ...nodeFs,
      fsyncSync: (fd: number) => {
        calls.push(isFolderFd(fd) ? 'fsync folder' : 'fsync file');
        fsyncSync(fd);
      },
      renameSync: (from: string, to: string) => {
        calls.push('rename');
        renameSync(from, to);
      },
    });
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await open(state, { fs, clock: at }).increment(ctx, key, day);
    await open(state, { fs, clock: at }).increment(ctx, decision, day);
    expect(calls).toEqual([
      'fsync file',
      'rename',
      'fsync folder',
      'fsync file',
      'rename',
      'fsync folder',
    ]);
  });

  it('fails a count whose folder does not open or flush, and counts on from it', async () => {
    const state = freshState();
    const failing = (changes: Partial<QuotaFileSystem>) =>
      open(state, { fs: Object.freeze({ ...nodeFs, ...changes }) }).increment(
        ctx,
        key,
        day,
      );
    await expect(
      failing({
        openSync: (path: string, flags: number, mode?: number) => {
          if (path === join(state, 'quota')) throw systemError('EMFILE');
          return openSync(path, flags, mode);
        },
      }),
    ).rejects.toThrow(failure);
    await expect(
      failing({
        fsyncSync: (fd: number) => {
          if (isFolderFd(fd)) throw systemError('EIO');
          fsyncSync(fd);
        },
      }),
    ).rejects.toThrow(failure);
    // Both counts stand under the name of the file, and no lock is left: a
    // count that failed this way is counted once more, never lost.
    expect(readdirSync(join(state, 'quota'))).toEqual([
      `demo-tenant-${day}.json`,
    ]);
    await expect(open(state).increment(ctx, key, day)).resolves.toBe(3);
  });

  it('takes a file system that cannot flush a folder, and a folder that does not close', async () => {
    const state = freshState();
    const counts: number[] = [];
    for (const refusal of ['EINVAL', 'ENOTSUP']) {
      counts.push(
        await open(state, {
          fs: Object.freeze({
            ...nodeFs,
            fsyncSync: (fd: number) => {
              if (isFolderFd(fd)) throw systemError(refusal);
              fsyncSync(fd);
            },
          }),
        }).increment(ctx, key, day),
      );
    }
    counts.push(
      await open(state, {
        fs: Object.freeze({
          ...nodeFs,
          closeSync: (fd: number) => {
            const folder = isFolderFd(fd);
            closeSync(fd);
            if (folder) throw systemError('EIO');
          },
        }),
      }).increment(ctx, key, day),
    );
    expect(counts).toEqual([1, 2, 3]);
  });

  it('refuses a counter of a decision in the file of the other counters', async () => {
    const state = freshState();
    writeFileSync(
      fileOf(state),
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: { 'service:stdio:local-stdio': { [decision]: 1 } },
      }),
      { mode: 0o600 },
    );
    await expect(open(state).read(ctx, key, day)).rejects.toThrow(failure);
    await expect(open(state).increment(ctx, key, day)).rejects.toThrow(failure);
  });

  it.each([
    ['another key', { special_reads: 1 }],
    ['a count that is no count', { [approvalQuotaKey('5e'.repeat(32))]: -1 }],
  ])('refuses a file of decisions with %s', async (_name, approvals) => {
    const state = freshState();
    writeFileSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      approvalsOf(approvals),
      { mode: 0o600 },
    );
    await expect(open(state).read(ctx, decision, day)).rejects.toThrow(failure);
    await expect(open(state).increment(ctx, decision, day)).rejects.toThrow(
      failure,
    );
  });

  it.each([
    ['of another tenant', { v: 1, tenant: 'other-tenant', day, approvals: {} }],
    [
      'of another day',
      { v: 1, tenant: 'demo-tenant', day: '2026-10-25', approvals: {} },
    ],
    ['of another version', { v: 2, tenant: 'demo-tenant', day, approvals: {} }],
    ['without counters', { v: 1, tenant: 'demo-tenant', day }],
    [
      'with a list of counters',
      { v: 1, tenant: 'demo-tenant', day, approvals: [] },
    ],
  ])('refuses a file of decisions %s', async (_name, record) => {
    const state = freshState();
    writeFileSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      JSON.stringify(record),
      { mode: 0o600 },
    );
    await expect(open(state).read(ctx, decision, day)).rejects.toThrow(failure);
  });

  it('refuses a file of decisions that is no JSON', async () => {
    const state = freshState();
    writeFileSync(fileOf(state, `demo-tenant-${day}.approvals.json`), '{', {
      mode: 0o600,
    });
    await expect(open(state).read(ctx, decision, day)).rejects.toThrow(failure);
  });

  it('holds at most 512 counters of decisions per day and refuses a file with more', async () => {
    const state = freshState();
    // The clock on the day of the file: by the real clock its 15 days are
    // over, and the first count would sweep the file away.
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    const keyOf = (index: number) =>
      approvalQuotaKey(index.toString(16).padStart(64, '0'));
    const full = Object.fromEntries(
      Array.from({ length: maxApprovalKeys }, (_, index) => [keyOf(index), 1]),
    );
    writeFileSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      approvalsOf(full),
      { mode: 0o600 },
    );
    await expect(
      open(state, { clock: at }).increment(ctx, keyOf(0), day),
    ).resolves.toBe(2);
    await expect(
      open(state, { clock: at }).increment(ctx, keyOf(maxApprovalKeys), day),
    ).rejects.toThrow(failure);
    writeFileSync(
      fileOf(state, `demo-tenant-${day}.approvals.json`),
      approvalsOf({ ...full, [keyOf(maxApprovalKeys)]: 1 }),
      { mode: 0o600 },
    );
    await expect(
      open(state, { clock: at }).read(ctx, keyOf(0), day),
    ).rejects.toThrow(failure);
  });

  it('keeps the files of decisions 15 days after their day by its clock, and removes those before', async () => {
    const state = freshState();
    const names = [
      'demo-tenant-2026-10-08.approvals.json',
      'demo-tenant-2026-10-08.approvals.json.lock',
      'demo-tenant-2026-10-08.approvals.json.lock.4242.0123456789abcdef.stale',
      '.demo-tenant-2026-10-08.approvals.4242.0123456789abcdef.tmp',
      'demo-tenant-2026-10-09.approvals.json',
      'demo-tenant-2026-10-09.approvals.json.lock',
      '.demo-tenant-2026-10-09.approvals.4242.0123456789abcdef.tmp',
      'demo-tenant-2026-10-08.approvals.4242.0123456789abcdef.tmp',
      '.demo-tenant-2026-10-08.approvals.json',
      'demo-tenant-2026-10-08.approvals.json.bak',
      'demo-tenant-2026-10-08.approvals.json.lock.x.stale',
      'other-tenant-2026-10-08.approvals.json',
      'demo-tenant-x-2026-10-08.approvals.json',
    ];
    for (const name of names) {
      writeFileSync(fileOf(state, name), '{}', { mode: 0o600 });
    }
    // The clock on 24.10.2026: an entry of 09.10. expired today, but its
    // file of decisions stays one more day as a margin; the one of 08.10.
    // goes.
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await open(state, { clock: at }).increment(ctx, decision, day);
    expect(readdirSync(join(state, 'quota')).sort()).toEqual(
      [
        `demo-tenant-${day}.approvals.json`,
        'demo-tenant-2026-10-09.approvals.json',
        'demo-tenant-2026-10-09.approvals.json.lock',
        '.demo-tenant-2026-10-09.approvals.4242.0123456789abcdef.tmp',
        'demo-tenant-2026-10-08.approvals.4242.0123456789abcdef.tmp',
        '.demo-tenant-2026-10-08.approvals.json',
        'demo-tenant-2026-10-08.approvals.json.bak',
        'demo-tenant-2026-10-08.approvals.json.lock.x.stale',
        'other-tenant-2026-10-08.approvals.json',
        'demo-tenant-x-2026-10-08.approvals.json',
      ].sort(),
    );
  });

  // Whether the old file of decisions is there, from a listing of the
  // folder rather than a look at its path, so that no test checks a path
  // and then writes it.
  const oldName = 'demo-tenant-2026-10-08.approvals.json';
  const hasOld = (state: string): boolean =>
    readdirSync(join(state, 'quota')).includes(oldName);

  it('removes old files of decisions also when only the other counters count, once per day of its clock', async () => {
    const state = freshState();
    const old = fileOf(state, oldName);
    let now = Date.UTC(2026, 9, 24, 12);
    const store = open(state, { clock: { now: () => now } });
    writeFileSync(old, '{}', { mode: 0o600 });
    await store.increment(ctx, key, day);
    expect(hasOld(state)).toBe(false);
    // The same day of the clock: the folder is not listed again.
    writeFileSync(old, '{}', { mode: 0o600 });
    await store.increment(ctx, key, day);
    expect(hasOld(state)).toBe(true);
    now += 86_400_000;
    await store.increment(ctx, key, day);
    expect(hasOld(state)).toBe(false);
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('clock');
      },
    ],
    ['gives no time', () => Number.NaN],
  ])('removes no file of decisions when its clock %s', async (_name, now) => {
    const state = freshState();
    writeFileSync(fileOf(state, oldName), '{}', { mode: 0o600 });
    const fs: QuotaFileSystem = { ...nodeFs };
    // The lock waits by the clock too, so the clock fails only for the
    // look at the files of decisions, after the count.
    let calls = 0;
    const store = open(state, {
      fs,
      clock: {
        now: () => {
          calls += 1;
          return calls > 2 ? now() : Date.now();
        },
      },
    });
    await store.increment(ctx, key, day);
    expect(hasOld(state)).toBe(true);
  });

  // The counters of the memory of runs of the routines (ADR 0034).
  const runOf = (counter: 'done' | 'tries' | number, on = day) =>
    runQuotaKey('report', Date.parse(`${on}T06:00:00Z`), counter);
  const runsOf = (runs: Record<string, unknown>) =>
    JSON.stringify({ v: 1, tenant: 'demo-tenant', day, runs });
  const runsName = `demo-tenant-${day}.runs-report.json`;
  const runner = quotaContext('demo-tenant', 'runner', 'runner:report');

  it('keeps the counters of runs in a file of their own, without an actor', async () => {
    const state = freshState();
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await open(state, { clock: at }).increment(runner, runOf('tries'), day);
    await open(state, { clock: at }).increment(ctx, runOf('tries'), day);
    await open(state, { clock: at }).increment(runner, runOf(0), day);
    const fd = openSync(fileOf(state, runsName), 'r');
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(fd, 'utf8'))).toEqual({
        v: 1,
        tenant: 'demo-tenant',
        day,
        runs: {
          'run:report:20261024T0600:tries': 2,
          'run:report:20261024T0600:try:0': 1,
        },
      });
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(join(state, 'quota'))).toEqual([runsName]);
    await expect(
      open(state, { clock: at }).read(runner, runOf('done'), day),
    ).resolves.toBe(0);
  });

  it('counts on from a file of runs it wrote before', async () => {
    const state = freshState();
    writeFileSync(fileOf(state, runsName), runsOf({ [runOf('done')]: 1 }), {
      mode: 0o600,
    });
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await expect(
      open(state, { clock: at }).read(ctx, runOf('done'), day),
    ).resolves.toBe(1);
    await expect(
      open(state, { clock: at }).increment(ctx, runOf('done'), day),
    ).resolves.toBe(2);
  });

  it('counts a run under the day of its trigger only', async () => {
    const state = freshState();
    const store = open(state, { clock: clockFrom(Date.UTC(2026, 9, 24, 12)) });
    const other = '2026-10-25' as IsoDate;
    await expect(store.increment(ctx, runOf('tries'), other)).rejects.toThrow(
      TypeError,
    );
    await expect(store.read(ctx, runOf('tries'), other)).rejects.toThrow(
      TypeError,
    );
    expect(readdirSync(join(state, 'quota'))).toEqual([]);
  });

  it.each([
    [
      'the file of the other counters',
      `demo-tenant-${day}.json`,
      () =>
        JSON.stringify({
          v: 1,
          tenant: 'demo-tenant',
          day,
          counts: { 'service:stdio:local-stdio': { [runOf('done')]: 1 } },
        }),
      key,
    ],
    [
      'the file of decisions',
      `demo-tenant-${day}.approvals.json`,
      () => approvalsOf({ [runOf('done')]: 1 }),
      decision,
    ],
  ])(
    'refuses a counter of a run in %s',
    async (_name, name, content, counter) => {
      const state = freshState();
      writeFileSync(fileOf(state, name), content(), { mode: 0o600 });
      const at = clockFrom(Date.UTC(2026, 9, 24, 12));
      await expect(
        open(state, { clock: at }).read(ctx, counter, day),
      ).rejects.toThrow(failure);
    },
  );

  it.each([
    ['another key', { special_reads: 1 }],
    ['a counter of a decision', { [decision]: 1 }],
    ['a count that is no count', { [runOf('done')]: 1.5 }],
  ])('refuses a file of runs with %s', async (_name, runs) => {
    const state = freshState();
    writeFileSync(fileOf(state, runsName), runsOf(runs), { mode: 0o600 });
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await expect(
      open(state, { clock: at }).read(ctx, runOf('done'), day),
    ).rejects.toThrow(failure);
    await expect(
      open(state, { clock: at }).increment(ctx, runOf('done'), day),
    ).rejects.toThrow(failure);
  });

  it('refuses a file of runs that keeps its counters under the field of decisions', async () => {
    const state = freshState();
    writeFileSync(fileOf(state, runsName), approvalsOf({}), { mode: 0o600 });
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await expect(
      open(state, { clock: at }).read(ctx, runOf('done'), day),
    ).rejects.toThrow(failure);
  });

  it('holds at most 128 counters of runs per routine and day and refuses a file with more', async () => {
    const state = freshState();
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    const full = Object.fromEntries(
      Array.from({ length: maxRunKeys }, (_, index) => [runOf(index), 1]),
    );
    writeFileSync(fileOf(state, runsName), runsOf(full), { mode: 0o600 });
    await expect(
      open(state, { clock: at }).increment(ctx, runOf(0), day),
    ).resolves.toBe(2);
    await expect(
      open(state, { clock: at }).increment(ctx, runOf('done'), day),
    ).rejects.toThrow(failure);
    writeFileSync(
      fileOf(state, runsName),
      runsOf({ ...full, [runOf('done')]: 1 }),
      { mode: 0o600 },
    );
    await expect(
      open(state, { clock: at }).read(ctx, runOf(0), day),
    ).rejects.toThrow(failure);
    // The full file of one routine leaves another routine its own.
    const other = runQuotaKey('other', Date.UTC(2026, 9, 24, 6), 'done');
    await expect(
      open(state, { clock: at }).increment(ctx, other, day),
    ).resolves.toBe(1);
    expect(readdirSync(join(state, 'quota')).sort()).toEqual(
      [runsName, `demo-tenant-${day}.runs-other.json`].sort(),
    );
  });

  it('refuses a counter of another routine in the file of a routine', async () => {
    const state = freshState();
    const other = runQuotaKey('other', Date.UTC(2026, 9, 24, 6), 'done');
    writeFileSync(fileOf(state, runsName), runsOf({ [other]: 1 }), {
      mode: 0o600,
    });
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await expect(
      open(state, { clock: at }).read(ctx, runOf('done'), day),
    ).rejects.toThrow(failure);
  });

  it('keeps the files of runs 32 days after their day by its clock, and removes those before', async () => {
    const state = freshState();
    const names = [
      'demo-tenant-2026-09-21.runs-report.json',
      'demo-tenant-2026-09-21.runs-report.json.lock',
      'demo-tenant-2026-09-21.runs-report.json.lock.4242.0123456789abcdef.stale',
      '.demo-tenant-2026-09-21.runs-report.4242.0123456789abcdef.tmp',
      'demo-tenant-2026-09-22.runs-report.json',
      'demo-tenant-2026-09-22.runs-report.json.lock',
      '.demo-tenant-2026-09-22.runs-report.4242.0123456789abcdef.tmp',
      'demo-tenant-2026-09-21.runs-report.4242.0123456789abcdef.tmp',
      '.demo-tenant-2026-09-21.runs-report.json',
      'demo-tenant-2026-09-21.runs-report.json.bak',
      'other-tenant-2026-09-21.runs-report.json',
      // A file of decisions of the same days goes by its own 15 days.
      'demo-tenant-2026-10-09.approvals.json',
    ];
    for (const name of names) {
      writeFileSync(fileOf(state, name), '{}', { mode: 0o600 });
    }
    // The clock on 24.10.2026: a trigger of 22.09. was due until 23.10.,
    // and its file stays one more day as a margin; the one of 21.09. goes.
    const at = clockFrom(Date.UTC(2026, 9, 24, 12));
    await open(state, { clock: at }).increment(ctx, runOf('done'), day);
    expect(readdirSync(join(state, 'quota')).sort()).toEqual(
      [
        runsName,
        'demo-tenant-2026-09-22.runs-report.json',
        'demo-tenant-2026-09-22.runs-report.json.lock',
        '.demo-tenant-2026-09-22.runs-report.4242.0123456789abcdef.tmp',
        'demo-tenant-2026-09-21.runs-report.4242.0123456789abcdef.tmp',
        '.demo-tenant-2026-09-21.runs-report.json',
        'demo-tenant-2026-09-21.runs-report.json.bak',
        'other-tenant-2026-09-21.runs-report.json',
        'demo-tenant-2026-10-09.approvals.json',
      ].sort(),
    );
  });

  it('writes the process, the host and the time into the lock, and a safe host only', async () => {
    const written: string[] = [];
    const lockFds = new Set<number>();
    const watching: QuotaFileSystem = {
      ...nodeFs,
      openSync: (path, flags, mode) => {
        const fd = openSync(path, flags, mode);
        // Only the lock as it is made; unlock opens it again to read it.
        if (path.endsWith('.lock') && (flags & constants.O_CREAT) !== 0) {
          lockFds.add(fd);
        }
        return fd;
      },
      writeSync: (fd, buffer, offset, length) => {
        if (lockFds.delete(fd)) {
          written.push(
            new TextDecoder().decode(buffer.subarray(offset, offset + length)),
          );
        }
        return writeSync(fd, buffer, offset, length);
      },
    };
    const state = freshState();
    await open(state, { fs: watching }).increment(ctx, key, day);
    await open(state, { fs: watching, host: 'max mustermann' }).increment(
      ctx,
      key,
      day,
    );
    const [first, second] = written.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(first).toMatchObject({ pid: 4242, host: 'example-host' });
    expect(String(first?.['ts'])).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(second?.['host']).toBe('unknown');
  });

  it('waits for the lock of another and counts once it is gone', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    writeFileSync(lock, '{}', { mode: 0o600 });
    let waits = 0;
    const store = open(state, {
      sleep: () => {
        waits += 1;
        if (waits === 3) unlinkSync(lock);
        return Promise.resolve();
      },
    });
    await expect(store.increment(ctx, key, day)).resolves.toBe(1);
    expect(waits).toBe(3);
    expect(existsSync(lock)).toBe(false);
  });

  it('fails when the lock of another does not clear in time', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    writeFileSync(lock, '{}', { mode: 0o600 });
    let now = Date.now();
    const store = open(state, {
      clock: { now: () => now },
      sleep: () => {
        now += 500;
        return Promise.resolve();
      },
    });
    await expect(store.increment(ctx, key, day)).rejects.toThrow(failure);
    expect(existsSync(lock)).toBe(true);
    expect(existsSync(fileOf(state))).toBe(false);
  });

  it('replaces a lock left behind and removes its own after counting', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    writeFileSync(lock, '{}', { mode: 0o600 });
    const old = (Date.now() - orphanLockMs - 5000) / 1000;
    utimesSync(lock, old, old);
    await expect(open(state).increment(ctx, key, day)).resolves.toBe(1);
    expect(readdirSync(join(state, 'quota'))).toEqual([
      `demo-tenant-${day}.json`,
    ]);
  });

  it('fails at once, and holds nothing, when it cannot move a lock left behind', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    writeFileSync(lock, '{}', { mode: 0o600 });
    const old = (Date.now() - orphanLockMs - 5000) / 1000;
    utimesSync(lock, old, old);
    const refusing: QuotaFileSystem = {
      ...nodeFs,
      renameSync: () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const started = Date.now();
    await expect(
      open(state, { fs: refusing }).increment(ctx, key, day),
    ).rejects.toThrow(failure);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(existsSync(lock)).toBe(true);
  });

  it('meets the deadline also when the lock comes and goes', async () => {
    const state = freshState();
    let now = Date.now();
    const flickering: QuotaFileSystem = {
      ...nodeFs,
      openSync: (path, flags, mode) => {
        if (path.endsWith('.lock')) {
          now += 300;
          throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
        }
        return openSync(path, flags, mode);
      },
    };
    await expect(
      open(state, { fs: flickering, clock: { now: () => now } }).increment(
        ctx,
        key,
        day,
      ),
    ).rejects.toThrow(failure);
  });

  it('leaves a lock that is no longer its own', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    const taking: QuotaFileSystem = {
      ...nodeFs,
      renameSync: (from, to) => {
        renameSync(from, to);
        if (to === fileOf(state)) {
          // Another process took the lock over in the meantime.
          unlinkSync(lock);
          writeFileSync(lock, 'other', { mode: 0o600 });
        }
      },
    };
    await open(state, { fs: taking }).increment(ctx, key, day);
    expect(readFileSync(lock, 'utf8')).toBe('other');
  });

  // Linux often gives the new lock the inode of the one just removed. The
  // lock written in place stands for that on every platform.
  it('leaves a lock of another on the inode of its own', async () => {
    const state = freshState();
    const lock = `${fileOf(state)}.lock`;
    const taking: QuotaFileSystem = {
      ...nodeFs,
      renameSync: (from, to) => {
        renameSync(from, to);
        if (to === fileOf(state)) writeFileSync(lock, 'other');
      },
    };
    await open(state, { fs: taking }).increment(ctx, key, day);
    expect(readFileSync(lock, 'utf8')).toBe('other');
  });

  it.each<[string, (file: string) => void]>([
    [
      'a file with rights for others',
      (file) => {
        writeFileSync(file, countsOf(1), { mode: 0o644 });
        chmodSync(file, 0o644);
      },
    ],
    [
      'a link in place of the file',
      (file) => {
        const target = `${file}.target`;
        writeFileSync(target, countsOf(1), { mode: 0o600 });
        symlinkSync(target, file);
      },
    ],
    [
      'a file larger than the bound',
      (file) => {
        writeFileSync(file, ' '.repeat(maxQuotaFileBytes + 1), {
          mode: 0o600,
        });
      },
    ],
    [
      'a file that is no JSON',
      (file) => {
        writeFileSync(file, '{', { mode: 0o600 });
      },
    ],
    [
      'a file of another tenant',
      (file) => {
        writeFileSync(
          file,
          JSON.stringify({ v: 1, tenant: 'other', day, counts: {} }),
          { mode: 0o600 },
        );
      },
    ],
    [
      'a file with a negative counter',
      (file) => {
        writeFileSync(file, countsOf(-1), { mode: 0o600 });
      },
    ],
    [
      'a file with a key it does not know',
      (file) => {
        writeFileSync(
          file,
          JSON.stringify({
            v: 1,
            tenant: 'demo-tenant',
            day,
            counts: { 'service:stdio:local-stdio': { reads: 1 } },
          }),
          { mode: 0o600 },
        );
      },
    ],
  ])('refuses %s, also to read, and changes nothing', async (_, plant) => {
    const state = freshState();
    const file = fileOf(state);
    plant(file);
    const before = lstatSync(file);
    await expect(open(state).increment(ctx, key, day)).rejects.toThrow(failure);
    await expect(open(state).read(ctx, key, day)).rejects.toThrow(failure);
    expect(lstatSync(file).ino).toBe(before.ino);
    expect(existsSync(`${file}.lock`)).toBe(false);
  });

  it('refuses a file with more actors than the bound, and the actor beyond it', async () => {
    const state = freshState();
    const actors = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `user:stdio:a${String(index)}`,
          { special_reads: 1 },
        ]),
      );
    writeFileSync(
      fileOf(state),
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: actors(maxQuotaActors + 1),
      }),
      { mode: 0o600 },
    );
    await expect(open(state).read(ctx, key, day)).rejects.toThrow(failure);
    writeFileSync(
      fileOf(state),
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: actors(maxQuotaActors),
      }),
      { mode: 0o600 },
    );
    await expect(open(state).increment(ctx, key, day)).rejects.toThrow(failure);
    await expect(
      open(state).increment(
        quotaContext('demo-tenant', 'user', 'stdio:a7'),
        key,
        day,
      ),
    ).resolves.toBe(2);
  });

  // A full file fails closed like a broken one, but with a line of its
  // own, so that the operator can tell the two apart (ADR 0063).
  it('logs a count that does not fit its file, and nothing for a broken file', async () => {
    const state = freshState();
    const events: string[] = [];
    const logger = {
      warn: (event: string) => events.push(event),
    } as unknown as Logger;
    writeFileSync(
      fileOf(state),
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: Object.fromEntries(
          Array.from({ length: maxQuotaActors }, (_, index) => [
            `user:stdio:a${String(index)}`,
            { special_reads: 1 },
          ]),
        ),
      }),
      { mode: 0o600 },
    );
    await expect(
      open(state, { logger }).increment(
        quotaContext('demo-tenant', 'user', 'stdio:new'),
        key,
        day,
      ),
    ).rejects.toThrow(failure);
    expect(events).toEqual(['quota_file_full']);
    writeFileSync(fileOf(state), '{', { mode: 0o600 });
    await expect(
      open(state, { logger }).increment(ctx, key, day),
    ).rejects.toThrow(failure);
    expect(events).toEqual(['quota_file_full']);
  });

  // The counters of the policy (ADR 0032): at most 64 per actor and day.
  it('holds at most 64 counters of writes per actor and refuses a file with more', async () => {
    const state = freshState();
    const store = open(state);
    const writeKey = (index: number) =>
      writeQuotaKey(
        'ct_wiki_page_create',
        `wiki_category:${String(index + 1)}`,
      );
    for (let index = 0; index < maxWriteKeysPerActor; index += 1) {
      await expect(store.increment(ctx, writeKey(index), day)).resolves.toBe(1);
    }
    await expect(store.increment(ctx, key, day)).resolves.toBe(1);
    await expect(
      store.increment(ctx, writeKey(maxWriteKeysPerActor), day),
    ).rejects.toThrow(failure);
    // An existing counter still counts, and the file holds what it did.
    await expect(store.increment(ctx, writeKey(0), day)).resolves.toBe(2);
    await expect(open(state).read(ctx, writeKey(63), day)).resolves.toBe(1);
    const counts = Object.fromEntries(
      Array.from({ length: maxWriteKeysPerActor + 1 }, (_, index) => [
        writeKey(index),
        1,
      ]),
    );
    writeFileSync(
      fileOf(state),
      JSON.stringify({
        v: 1,
        tenant: 'demo-tenant',
        day,
        counts: { 'service:stdio:local-stdio': counts },
      }),
      { mode: 0o600 },
    );
    await expect(open(state).read(ctx, key, day)).rejects.toThrow(failure);
  });

  it('refuses to go on when the folder is swapped after its check', async () => {
    const state = freshState();
    const folder = join(state, 'quota');
    let looks = 0;
    const swapping: QuotaFileSystem = {
      ...nodeFs,
      lstatSync: (path) => {
        const stats = lstatSync(path);
        if (path !== folder) return stats;
        looks += 1;
        return looks === 1
          ? stats
          : {
              isFile: () => stats.isFile(),
              isDirectory: () => stats.isDirectory(),
              isSymbolicLink: () => stats.isSymbolicLink(),
              uid: stats.uid,
              mode: stats.mode,
              nlink: stats.nlink,
              size: stats.size,
              dev: stats.dev,
              ino: stats.ino + 1,
              mtimeMs: stats.mtimeMs,
            };
      },
    };
    await expect(
      open(state, { fs: swapping }).increment(ctx, key, day),
    ).rejects.toThrow(failure);
    expect(existsSync(fileOf(state))).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('refuses a folder quota that became a link', async () => {
    const state = freshState();
    const other = join(base, `elsewhere-${String(folders)}`);
    mkdirSync(other, { mode: 0o700 });
    rmSync(join(state, 'quota'), { recursive: true });
    symlinkSync(other, join(state, 'quota'));
    await expect(open(state).increment(ctx, key, day)).rejects.toThrow(failure);
    expect(readdirSync(other)).toEqual([]);
  });

  it('refuses a file of another user in its own folder', async () => {
    const state = freshState();
    await open(state).increment(ctx, key, day);
    // Only the file on its descriptor names another owner.
    const stranger: QuotaFileSystem = {
      ...nodeFs,
      fstatSync: (fd) => {
        const stats = fstatSync(fd);
        return {
          isFile: () => stats.isFile(),
          isDirectory: () => stats.isDirectory(),
          isSymbolicLink: () => stats.isSymbolicLink(),
          uid: stats.uid + 1,
          mode: stats.mode,
          nlink: stats.nlink,
          size: stats.size,
          dev: stats.dev,
          ino: stats.ino,
          mtimeMs: stats.mtimeMs,
        };
      },
    };
    await expect(
      open(state, { fs: stranger }).read(ctx, key, day),
    ).rejects.toThrow(failure);
  });

  it.each([
    [
      'a tenant that does not fit',
      quotaContext('Demo Tenant', 'service', 'stdio:x'),
    ],
    ['a tenant with a path', quotaContext('../x', 'service', 'stdio:x')],
    [
      'an actor of an unknown kind',
      quotaContext('demo-tenant', 'admin' as never, 'stdio:x'),
    ],
    [
      'an actor that is an address',
      quotaContext('demo-tenant', 'user', 'max.mustermann@example.org'),
    ],
  ])('refuses %s before it builds a name', async (_, bad) => {
    const state = freshState();
    await expect(open(state).increment(bad, key, day)).rejects.toThrow(
      TypeError,
    );
    await expect(open(state).read(bad, key, day)).rejects.toThrow(TypeError);
    expect(readdirSync(join(state, 'quota'))).toEqual([]);
  });

  it('refuses a platform without the safe ways to open a file', async () => {
    const state = freshState();
    const windows: QuotaFileSystem = {
      ...nodeFs,
      constants: { ...constants, O_NOFOLLOW: undefined },
    };
    await expect(
      open(state, { fs: windows }).increment(ctx, key, day),
    ).rejects.toThrow(failure);
  });

  it.each<[string, Partial<FileQuotaStoreOptions>]>([
    ['a relative folder', { stateDir: 'state' }],
    ['a clock without now', { clock: {} as Clock }],
    ['a process ID of 0', { pid: 0 }],
  ])('throws for %s', (_, extra) => {
    expect(() => open(freshState(), extra)).toThrow(TypeError);
  });
});

describe('prepareQuotaFolder', () => {
  const freshParent = (): string => {
    folders += 1;
    const state = join(base, `parent-${String(folders)}`);
    mkdirSync(state, { mode: 0o700 });
    return state;
  };

  it('creates the folder quota with 0700 and takes it again', () => {
    const state = freshParent();
    expect(prepareQuotaFolder(state)).toEqual({ ok: true });
    expect(statSync(join(state, 'quota')).mode & 0o777).toBe(0o700);
    expect(prepareQuotaFolder(state)).toEqual({ ok: true });
  });

  it('refuses a folder with rights for others', () => {
    const state = freshParent();
    mkdirSync(join(state, 'quota'), { mode: 0o750 });
    chmodSync(join(state, 'quota'), 0o750);
    expect(prepareQuotaFolder(state)).toEqual({
      ok: false,
      code: 'quota_folder_unsafe',
    });
  });

  it('refuses a link in place of the folder', () => {
    const state = freshParent();
    const other = join(base, `target-${String(folders)}`);
    mkdirSync(other, { mode: 0o700 });
    symlinkSync(other, join(state, 'quota'));
    expect(prepareQuotaFolder(state)).toEqual({
      ok: false,
      code: 'quota_folder_unsafe',
    });
  });

  it('reports a folder of state that is gone', () => {
    expect(prepareQuotaFolder(join(base, 'missing'))).toEqual({
      ok: false,
      code: 'quota_folder_unavailable',
    });
  });

  it('refuses a folder of another user and a platform without the checks', () => {
    const state = freshParent();
    expect(
      prepareQuotaFolder(state, {
        ...nodeFs,
        getuid: () => (process.getuid?.() ?? 0) + 1,
      }),
    ).toEqual({ ok: false, code: 'quota_folder_unsafe' });
    expect(
      prepareQuotaFolder(state, { ...nodeFs, getuid: () => undefined }),
    ).toEqual({ ok: false, code: 'quota_folder_platform' });
  });

  it('throws for a folder of state that is no absolute normalised path', () => {
    expect(() => prepareQuotaFolder('state')).toThrow(TypeError);
    expect(() => prepareQuotaFolder('/a/../b')).toThrow(TypeError);
  });
});
