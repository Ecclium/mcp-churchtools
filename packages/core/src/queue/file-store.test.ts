import {
  closeSync,
  fstatSync,
  linkSync,
  openSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type IsoDate,
  maxSealedQueueEntryLength,
  type QueueDecision,
  type SealedQueueEntry,
  type TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  approvalQueueChecks,
  quotaContext,
} from '@ecclium/mcp-churchtools-testkit';
import { afterAll, describe, expect, it } from 'vitest';

import {
  nodePrivateFileSystem,
  PrivateFileError,
  type PrivateFileSystem,
} from '../files/index.js';
import {
  createFileApprovalQueue,
  prepareQueueFolder,
  queueFolderName,
} from './index.js';

// The queue runs on disk, each test in a folder of state of its own, which
// the start prepares as it does for the server.

const base = mkdtempSync(join(tmpdir(), 'ecclium-queue-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

let count = 0;
const freshDir = (prepare = true): string => {
  count += 1;
  const dir = join(base, `q${String(count)}`);
  mkdirSync(dir, { mode: 0o700 });
  if (prepare) prepareQueueFolder(dir);
  return dir;
};

const pid = process.pid;
const ctx = quotaContext('demo-tenant', 'service', 'stdio:local-stdio');
const other = quotaContext('zeta', 'service', 'stdio:local-stdio');
// The line of the actor of `ctx` before the sealed entry in a file.
const actorLine =
  '{"v":2,"actor":{"kind":"service","id":"stdio:local-stdio"}}\n';
const actor = { kind: 'service', id: 'stdio:local-stdio' };
const day = '2026-11-03' as IsoDate;
const id = '0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0b';
const entry = (
  entryDay: IsoDate = day,
  sealed = 'v1.sealed-entry_A',
  entryId = id,
): SealedQueueEntry => ({ id: entryId, day: entryDay, sealed });
const decision = (
  kind: QueueDecision['decision'] = 'rejected',
  decisionDay: IsoDate = day,
): QueueDecision => ({
  id,
  day: decisionDay,
  decision: kind,
  decidedAt: '2026-11-03T18:00:00.000Z',
});
const fileOf = (
  dir: string,
  itemDay: string,
  kind: 'entry' | 'decision' = 'entry',
  tenant = 'demo-tenant',
): string => join(dir, queueFolderName, itemDay, `${tenant}.${id}.${kind}`);

// No error names a path: the messages are fixed.
const expectNoPath = (error: unknown): void => {
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).not.toContain(base);
  expect((error as Error).message).not.toContain('/');
};

describe('the queue of approvals in files', () => {
  it.each(approvalQueueChecks)('$name', async ({ run }) => {
    const stateDir = freshDir();
    await run(() => createFileApprovalQueue({ stateDir, pid }));
  });

  it('keeps an entry as a file with 0600 in a folder of its day with 0700, holding the line of its actor and the sealed entry and nothing else', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    const folder = join(stateDir, queueFolderName);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(readdirSync(folder)).toEqual([day]);
    expect(statSync(join(folder, day)).mode & 0o777).toBe(0o700);
    expect(readdirSync(join(folder, day))).toEqual([`demo-tenant.${id}.entry`]);
    const fd = openSync(fileOf(stateDir, day), 'r');
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      expect(readFileSync(fd, 'utf8')).toBe(`${actorLine}v1.sealed-entry_A`);
    } finally {
      closeSync(fd);
    }
  });

  it('keeps a decision as a small file with 0600 and destroys the entry, also its second name', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    const copy = join(base, `copy${String(count)}`);
    linkSync(fileOf(stateDir, day), copy);
    await queue.decide(ctx, decision());
    expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
      `demo-tenant.${id}.decision`,
    ]);
    // One descriptor for the check of the mode and the read, so that both
    // look at the same file.
    const fd = openSync(fileOf(stateDir, day, 'decision'), 'r');
    let text: string;
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
      text = readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
    expect(JSON.parse(text)).toEqual({
      v: 1,
      decision: 'rejected',
      decidedAt: '2026-11-03T18:00:00.000Z',
    });
    expect(readFileSync(copy)).toEqual(
      Buffer.alloc(`${actorLine}v1.sealed-entry_A`.length),
    );
    const item = await queue.get(ctx, id);
    expect(item).toEqual({ id, day, decision: decision() });
    expect(Object.isFrozen(item)).toBe(true);
    expect(Object.isFrozen(item?.decision)).toBe(true);
  });

  it('destroys the entry left by a stop between the decision and the destruction when it looks at the item, unread, and gives the decision alone', async () => {
    const approved = JSON.stringify({
      v: 1,
      decision: 'approved',
      decidedAt: '2026-11-03T17:00:00.000Z',
    });
    // A sound rest, and a rest of zeros as the destruction leaves it when
    // the process ends between the zeros and the removal of the name.
    for (const rest of ['sound', 'zeros'] as const) {
      for (const look of ['get', 'list'] as const) {
        const stateDir = freshDir();
        const queue = createFileApprovalQueue({ stateDir, pid });
        await queue.put(ctx, entry());
        const file = fileOf(stateDir, day);
        if (rest === 'zeros') {
          const size = readFileSync(file).length;
          rmSync(file);
          writeFileSync(file, new Uint8Array(size), { mode: 0o600 });
        }
        writeFileSync(fileOf(stateDir, day, 'decision'), approved, {
          mode: 0o600,
        });
        const item =
          look === 'get'
            ? await queue.get(ctx, id)
            : (await queue.list(ctx))[0];
        expect(item).toEqual({
          id,
          day,
          decision: {
            id,
            day,
            decision: 'approved',
            decidedAt: '2026-11-03T17:00:00.000Z',
          },
        });
        expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
          `demo-tenant.${id}.decision`,
        ]);
        await expect(queue.decide(ctx, decision())).rejects.toThrow(
          'The entry is decided already.',
        );
      }
    }
  });

  it('destroys the entry left beside its decision when it is decided again before a look, and rejects', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    writeFileSync(
      fileOf(stateDir, day, 'decision'),
      JSON.stringify({
        v: 1,
        decision: 'approved',
        decidedAt: decision().decidedAt,
      }),
      { mode: 0o600 },
    );
    await expect(queue.decide(ctx, decision())).rejects.toThrow(
      'The entry is decided already.',
    );
    expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
      `demo-tenant.${id}.decision`,
    ]);
    expect((await queue.get(ctx, id))?.decision?.decision).toBe('approved');
  });

  it('beside a decision removes a link without following it, and leaves a folder it cannot remove without failing the look', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    const file = fileOf(stateDir, day);
    const decided = JSON.stringify({
      v: 1,
      decision: 'rejected',
      decidedAt: decision().decidedAt,
    });
    const target = join(stateDir, 'target');
    writeFileSync(target, 'kept', { mode: 0o600 });
    rmSync(file);
    symlinkSync(target, file);
    writeFileSync(fileOf(stateDir, day, 'decision'), decided, { mode: 0o600 });
    expect(
      (await queue.list(ctx)).map((item) => item.decision?.decision),
    ).toEqual(['rejected']);
    expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
      `demo-tenant.${id}.decision`,
    ]);
    expect(readFileSync(target, 'utf8')).toBe('kept');
    mkdirSync(file, { mode: 0o700 });
    expect((await queue.get(ctx, id))?.decision?.decision).toBe('rejected');
    expect(readdirSync(join(stateDir, queueFolderName, day))).toHaveLength(2);
  });

  it('passes over an entry that goes between the listing and the reading', async () => {
    const stateDir = freshDir();
    await createFileApprovalQueue({ stateDir, pid }).put(ctx, entry());
    const going: PrivateFileSystem = Object.freeze({
      ...nodePrivateFileSystem,
      openSync: (path: string, flags: number, mode?: number) => {
        if (path.endsWith(`${id}.entry`)) {
          throw Object.assign(new Error('gone'), { code: 'ENOENT' });
        }
        return nodePrivateFileSystem.openSync(path, flags, mode);
      },
    });
    expect(
      await createFileApprovalQueue({ stateDir, pid, fs: going }).list(ctx),
    ).toEqual([]);
  });

  it('gives the decision when the rest beside it cannot be destroyed, and tries again at the next look', async () => {
    const stateDir = freshDir();
    await createFileApprovalQueue({ stateDir, pid }).put(ctx, entry());
    writeFileSync(
      fileOf(stateDir, day, 'decision'),
      JSON.stringify({
        v: 1,
        decision: 'rejected',
        decidedAt: decision().decidedAt,
      }),
      { mode: 0o600 },
    );
    const refusing: PrivateFileSystem = Object.freeze({
      ...nodePrivateFileSystem,
      unlinkSync: () => {
        throw Object.assign(new Error('stopped'), { code: 'EIO' });
      },
    });
    const stuck = createFileApprovalQueue({ stateDir, pid, fs: refusing });
    expect(
      (await stuck.list(ctx)).map((item) => item.decision?.decision),
    ).toEqual(['rejected']);
    expect(readdirSync(join(stateDir, queueFolderName, day))).toHaveLength(2);
    await createFileApprovalQueue({ stateDir, pid }).get(ctx, id);
    expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
      `demo-tenant.${id}.decision`,
    ]);
  });

  it('refuses a decision on a day without its folder and makes none', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await expect(queue.decide(ctx, decision())).rejects.toThrow(
      'There is no entry to decide.',
    );
    expect(readdirSync(join(stateDir, queueFolderName))).toEqual([]);
  });

  it('lists the entries of one tenant only and passes over names of other forms', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    await queue.put(other, entry());
    const dayFolder = join(stateDir, queueFolderName, day);
    // A tenant whose name starts the same, and names of no item.
    for (const name of [
      `demo-tenant-b.${id}.entry`,
      `demo-tenant.${id}.snapshot`,
      'demo-tenant.notes',
    ]) {
      writeFileSync(join(dayFolder, name), 'x', { mode: 0o600 });
    }
    expect(await queue.list(ctx)).toEqual([{ id, day, actor, entry: entry() }]);
    expect(await queue.list(other)).toEqual([
      { id, day, actor, entry: entry() },
    ]);
  });

  it('gives nothing and removes nothing without a folder of the queue, and writes nothing there', async () => {
    const stateDir = freshDir(false);
    const queue = createFileApprovalQueue({ stateDir, pid });
    expect(await queue.get(ctx, id)).toBeUndefined();
    expect(await queue.list(ctx)).toEqual([]);
    expect(await queue.purgeBefore(day)).toBe(0);
    const refusal = await queue
      .put(ctx, entry())
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PrivateFileError);
    expectNoPath(refusal);
    expect(readdirSync(stateDir)).toEqual([]);
    expect(
      await createFileApprovalQueue({ stateDir: '/', pid }).get(ctx, id),
    ).toBeUndefined();
  });

  it('passes over names in the folder of the queue that are no day', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const folder = join(stateDir, queueFolderName);
    for (const name of ['2026-02-30', 'notes', '2026-1-01']) {
      mkdirSync(join(folder, name), { mode: 0o700 });
      writeFileSync(fileOf(stateDir, name), 'v1.x', { mode: 0o600 });
    }
    writeFileSync(join(folder, 'readme'), 'x', { mode: 0o600 });
    expect(await queue.get(ctx, id)).toBeUndefined();
    expect(await queue.list(ctx)).toEqual([]);
    expect(await queue.purgeBefore('2999-01-01' as IsoDate)).toBe(0);
    expect(readdirSync(folder).sort()).toEqual([
      '2026-02-30',
      '2026-1-01',
      'notes',
      'readme',
    ]);
  });

  it('gives a file that holds no sealed entry as an item with neither entry nor decision, beside the sound ones', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const sound = '0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0c';
    await queue.put(ctx, entry());
    await queue.put(ctx, entry(day, 'v1.sealed-entry_B', sound));
    const file = fileOf(stateDir, day);
    const size = readFileSync(file).length;
    for (const damaged of [
      '',
      'a+b',
      'ä',
      'v1\n',
      // A byte that is no sign of a sealed entry in any reading.
      Uint8Array.of(0x61, 0xad, 0x62),
      // The zeros a destruction leaves when it stops before the removal.
      new Uint8Array(size),
    ]) {
      rmSync(file);
      writeFileSync(file, damaged, { mode: 0o600 });
      expect(await queue.get(ctx, id)).toEqual({ id, day });
      expect(await queue.list(ctx)).toEqual([
        { id, day },
        {
          id: sound,
          day,
          actor,
          entry: entry(day, 'v1.sealed-entry_B', sound),
        },
      ]);
    }
    // A further entry is kept, and the damaged one is decided and
    // destroyed without being read.
    const third = '0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0d';
    await queue.put(ctx, entry(day, 'v1.sealed-entry_C', third));
    await queue.decide(ctx, decision());
    expect((await queue.get(ctx, id))?.decision?.decision).toBe('rejected');
    expect(readdirSync(join(stateDir, queueFolderName, day))).not.toContain(
      `demo-tenant.${id}.entry`,
    );
  });

  it('takes a line of an actor in no other form than its own, and gives such a file as damaged', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    const file = fileOf(stateDir, day);
    for (const damaged of [
      // No line break, or the sealed entry missing or of another form.
      `${actorLine.trimEnd()}v1.sealed-entry_A`,
      actorLine,
      `${actorLine}a+b`,
      `${actorLine}${actorLine}v1.x`,
      // Another version, another order, spaces, more or fewer keys.
      '{"v":1,"actor":{"kind":"service","id":"stdio:local-stdio"}}\nv1.x',
      '{"actor":{"kind":"service","id":"stdio:local-stdio"},"v":2}\nv1.x',
      '{"v":2, "actor":{"kind":"service","id":"stdio:local-stdio"}}\nv1.x',
      '{"v":2,"actor":{"kind":"service","id":"stdio:local-stdio","x":1}}\nv1.x',
      '{"v":2,"actor":{"kind":"service"}}\nv1.x',
      '{"v":2}\nv1.x',
      // A kind or an ID the audit does not know.
      '{"v":2,"actor":{"kind":"robot","id":"stdio:local-stdio"}}\nv1.x',
      '{"v":2,"actor":{"kind":"service","id":"Stdio:x"}}\nv1.x',
      '{"v":2,"actor":{"kind":"service","id":5}}\nv1.x',
      // Not JSON, and a line longer than an actor ever needs.
      '{v:2}\nv1.x',
      `{"v":2,"actor":{"kind":"service","id":"stdio:local-stdio"}}${' '.repeat(300)}\nv1.x`,
    ]) {
      rmSync(file);
      writeFileSync(file, damaged, { mode: 0o600 });
      expect(await queue.get(ctx, id)).toEqual({ id, day });
      expect(await queue.list(ctx)).toEqual([{ id, day }]);
    }
  });

  it('reads an entry kept before the store kept actors, without an actor, and destroys it with a decision', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    mkdirSync(join(stateDir, queueFolderName, day), { mode: 0o700 });
    writeFileSync(fileOf(stateDir, day), 'v1.sealed-entry_A', { mode: 0o600 });
    const item = await queue.get(ctx, id);
    expect(item).toEqual({ id, day, entry: entry() });
    expect(item !== undefined && 'actor' in item).toBe(false);
    expect(await queue.list(ctx)).toEqual([{ id, day, entry: entry() }]);
    await queue.decide(ctx, decision());
    expect(await queue.get(ctx, id)).toEqual({ id, day, decision: decision() });
  });

  it('keeps, reads and destroys with zeros an entry of the greatest length with the line of its actor', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    // The longest actor the audit takes.
    const longest = quotaContext(
      'demo-tenant',
      'operator',
      `${'o'.repeat(32)}:${'p'.repeat(64)}`,
    );
    const sealed = 'A'.repeat(maxSealedQueueEntryLength);
    await queue.put(longest, entry(day, sealed));
    const item = await queue.get(longest, id);
    expect(item?.actor).toEqual(longest.actor);
    expect(item?.entry?.sealed.length).toBe(maxSealedQueueEntryLength);
    const copy = join(base, `copy${String(count)}`);
    linkSync(fileOf(stateDir, day), copy);
    // One descriptor for the size before and the bytes after, so that
    // both look at the same file.
    const fd = openSync(copy, 'r');
    try {
      const size = fstatSync(fd).size;
      expect(size).toBeGreaterThan(maxSealedQueueEntryLength + 100);
      await queue.decide(longest, decision());
      expect(readFileSync(fd).equals(Buffer.alloc(size))).toBe(true);
    } finally {
      closeSync(fd);
    }
  });

  it('refuses an actor of the context that does not fit and keeps nothing', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const tenantId = ctx.tenantId;
    for (const bad of [
      quotaContext('demo-tenant', 'robot' as 'service', 'stdio:local-stdio'),
      quotaContext('demo-tenant', 'service', 'Stdio:X'),
      quotaContext('demo-tenant', 'service', `x:${'y'.repeat(65)}`),
      { tenantId, actor: new Proxy(ctx.actor, {}) },
      {
        tenantId,
        actor: {
          kind: 'service',
          get id() {
            return 'stdio:local-stdio';
          },
        },
      },
      { tenantId },
    ] as unknown as TenantContext[]) {
      await expect(queue.put(bad, entry())).rejects.toThrow(
        'The actor is invalid.',
      );
    }
    expect(readdirSync(join(stateDir, queueFolderName))).toEqual([]);
  });

  it('gives a file that holds no decision as an item with neither, and destroys the entry beside it unread', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    const kept = readFileSync(fileOf(stateDir, day));
    await queue.decide(ctx, decision());
    const file = fileOf(stateDir, day, 'decision');
    const good = {
      v: 1,
      decision: 'rejected',
      decidedAt: decision().decidedAt,
    };
    for (const damaged of [
      '',
      'null',
      '5',
      '{',
      JSON.stringify({ ...good, v: 2 }),
      JSON.stringify({ ...good, decision: 'maybe' }),
      JSON.stringify({ ...good, decidedAt: 'now' }),
      JSON.stringify({ ...good, extra: true }),
      JSON.stringify({ decision: 'rejected', decidedAt: good.decidedAt }),
    ]) {
      rmSync(file);
      writeFileSync(file, damaged, { mode: 0o600 });
      // A sound entry beside it, as if the decision had stopped before
      // its destruction: never offered, and gone after the look.
      writeFileSync(fileOf(stateDir, day), kept, { mode: 0o600 });
      expect(await queue.get(ctx, id)).toEqual({ id, day });
      expect(await queue.list(ctx)).toEqual([{ id, day }]);
      expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
        `demo-tenant.${id}.decision`,
      ]);
    }
    // No entry comes under its ID again, and no second decision.
    await expect(queue.put(ctx, entry())).rejects.toThrow(
      'The entry is decided already.',
    );
    await expect(queue.decide(ctx, decision())).rejects.toThrow(
      'The entry is decided already.',
    );
    // A decision too large to be one is no private file of this queue.
    rmSync(file);
    writeFileSync(file, JSON.stringify({ ...good, pad: 'x'.repeat(300) }), {
      mode: 0o600,
    });
    await expect(queue.get(ctx, id)).rejects.toBeInstanceOf(PrivateFileError);
  });

  it('refuses a second entry under an ID that was decided', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    await queue.put(ctx, entry());
    await queue.decide(ctx, decision());
    await expect(queue.put(ctx, entry())).rejects.toThrow(
      'The entry is decided already.',
    );
    expect(readdirSync(join(stateDir, queueFolderName, day))).toEqual([
      `demo-tenant.${id}.decision`,
    ]);
  });

  it('refuses a folder of a day that is a file or a link', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const folder = join(stateDir, queueFolderName);
    writeFileSync(join(folder, day), 'x', { mode: 0o600 });
    await expect(queue.get(ctx, id)).rejects.toBeInstanceOf(PrivateFileError);
    await expect(queue.put(ctx, entry())).rejects.toBeInstanceOf(
      PrivateFileError,
    );
    rmSync(join(folder, day));
    const elsewhere = join(base, `elsewhere${String(count)}`);
    mkdirSync(elsewhere, { mode: 0o700 });
    symlinkSync(elsewhere, join(folder, day));
    await expect(queue.put(ctx, entry())).rejects.toBeInstanceOf(
      PrivateFileError,
    );
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('destroys every file of the days before the cut, counts the entries and decisions, removes their folders and keeps the day itself and later', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const old = '2026-10-01' as IsoDate;
    await queue.put(ctx, entry(old));
    await queue.put(other, entry(old));
    await queue.decide(other, decision('rejected', old));
    await queue.put(ctx, entry(day));
    await queue.put(other, entry('2026-11-05' as IsoDate));
    const folder = join(stateDir, queueFolderName);
    // A temporary name of a writer that stopped halfway, and a name that
    // is no item, both in a folder that goes.
    for (const name of [
      `.demo-tenant.${id}.entry.12.0123456789abcdef.tmp`,
      'notes.txt',
    ]) {
      writeFileSync(join(folder, old, name), 'x', { mode: 0o600 });
    }
    expect(await queue.purgeBefore(day)).toBe(2);
    expect(readdirSync(folder).sort()).toEqual([day, '2026-11-05']);
    expect(await queue.list(ctx)).toEqual([
      { id, day, actor, entry: entry(day) },
    ]);
    expect(await queue.purgeBefore(day)).toBe(0);
  });

  it('destroys every other old file when one entry stays, and then reports it', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const folder = join(stateDir, queueFolderName);
    // Sorted first: a day that is a file, then a day with a folder and a
    // name that no private file may have.
    writeFileSync(join(folder, '2026-09-01'), 'x', { mode: 0o600 });
    await queue.put(ctx, entry('2026-09-02' as IsoDate));
    mkdirSync(join(folder, '2026-09-02', 'aaa'), { mode: 0o700 });
    writeFileSync(join(folder, '2026-09-02', '.DS_Store'), 'x', {
      mode: 0o600,
    });
    await queue.put(ctx, entry('2026-09-03' as IsoDate));
    await queue.put(ctx, entry(day));
    const refusal = await queue
      .purgeBefore(day)
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PrivateFileError);
    expectNoPath(refusal);
    expect(readdirSync(folder).sort()).toEqual([
      '2026-09-01',
      '2026-09-02',
      day,
    ]);
    expect(readdirSync(join(folder, '2026-09-02')).sort()).toEqual([
      '.DS_Store',
      'aaa',
    ]);
  });

  it('leaves a name no private file may have, with its folder, and still purges the rest', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const folder = join(stateDir, queueFolderName);
    const old = '2026-09-02' as IsoDate;
    await queue.put(ctx, entry(old));
    writeFileSync(join(folder, old, '.DS_Store'), 'x', { mode: 0o600 });
    expect(await queue.purgeBefore(day)).toBe(1);
    expect(readdirSync(join(folder, old))).toEqual(['.DS_Store']);
    expect(await queue.purgeBefore(day)).toBe(0);
  });

  it('rejects with a code of its own when the system refuses a folder of a day', async () => {
    const refusing: PrivateFileSystem = Object.freeze({
      ...nodePrivateFileSystem,
      mkdirSync: () => {
        throw Object.assign(new Error('no'), { code: 'EACCES' });
      },
    });
    const queue = createFileApprovalQueue({
      stateDir: freshDir(),
      pid,
      fs: refusing,
    });
    await expect(queue.put(ctx, entry())).rejects.toBeInstanceOf(
      PrivateFileError,
    );
  });

  it('refuses a tenant that does not fit, for every call', async () => {
    const queue = createFileApprovalQueue({ stateDir: freshDir(), pid });
    for (const bad of [
      quotaContext('Demo', 'service', 'stdio:local-stdio'),
      new Proxy(ctx, {}),
      {
        get tenantId() {
          return 'demo-tenant';
        },
      } as unknown as TenantContext,
    ]) {
      for (const run of [
        () => queue.put(bad, entry()),
        () => queue.get(bad, id),
        () => queue.list(bad),
        () => queue.decide(bad, decision()),
      ]) {
        await expect(run()).rejects.toThrow('The tenant is invalid.');
      }
    }
  });

  it('reads every field of an entry and a decision once, as an own data property', async () => {
    const stateDir = freshDir();
    const queue = createFileApprovalQueue({ stateDir, pid });
    const plain = entry();
    for (const form of [
      new Proxy(plain, {}),
      {
        id,
        day,
        get sealed() {
          return plain.sealed;
        },
      },
      undefined,
      { ...plain, sealed: 5 },
    ]) {
      await expect(
        queue.put(ctx, form as unknown as SealedQueueEntry),
      ).rejects.toThrow(TypeError);
    }
    expect(readdirSync(join(stateDir, queueFolderName))).toEqual([]);
    await queue.put(ctx, plain);
    const kept = decision();
    for (const form of [
      new Proxy(kept, {}),
      {
        id,
        day,
        decidedAt: kept.decidedAt,
        get decision() {
          return 'rejected';
        },
      },
      { ...kept, decision: 'maybe' },
      { ...kept, decidedAt: 5 },
      { ...kept, id: 'x' },
    ]) {
      await expect(
        queue.decide(ctx, form as unknown as QueueDecision),
      ).rejects.toThrow(TypeError);
    }
    expect((await queue.get(ctx, id))?.entry).toEqual(plain);
  });

  it('needs a normalised absolute folder of state and the ID of a process', () => {
    for (const options of [
      { stateDir: 'state', pid },
      { stateDir: '/state/', pid },
      { stateDir: '/state/../x', pid },
      { stateDir: 5, pid },
      { stateDir: '/state', pid: 0 },
      { stateDir: '/state', pid: 1.5 },
      { stateDir: '/state', pid: '1' },
      new Proxy({ stateDir: '/state', pid }, {}),
    ]) {
      expect(() =>
        createFileApprovalQueue(
          options as unknown as Parameters<typeof createFileApprovalQueue>[0],
        ),
      ).toThrow(TypeError);
    }
    expect(
      Object.isFrozen(createFileApprovalQueue({ stateDir: '/state', pid })),
    ).toBe(true);
  });
});

describe('prepareQueueFolder', () => {
  it('creates the folder of the queue with 0700 and accepts it again', () => {
    const stateDir = freshDir(false);
    prepareQueueFolder(stateDir);
    prepareQueueFolder(stateDir);
    expect(readdirSync(stateDir)).toEqual([queueFolderName]);
    expect(statSync(join(stateDir, queueFolderName)).mode & 0o777).toBe(0o700);
  });

  it('refuses a link in its place and a folder of state of another form', () => {
    const stateDir = freshDir(false);
    const elsewhere = join(base, `target${String(count)}`);
    mkdirSync(elsewhere, { mode: 0o700 });
    symlinkSync(elsewhere, join(stateDir, queueFolderName));
    expect(() => {
      prepareQueueFolder(stateDir);
    }).toThrow(PrivateFileError);
    for (const bad of ['state', '/state/', 5]) {
      expect(() => {
        prepareQueueFolder(bad as string);
      }).toThrow(TypeError);
    }
  });
});
