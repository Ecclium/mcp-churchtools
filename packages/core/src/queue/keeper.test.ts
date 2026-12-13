import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  Actor,
  ApprovalQueue,
  Clock,
  IsoDate,
  QueueItem,
  TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  createMemoryApprovalQueue,
  createMemoryDayKeys,
} from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { nodePrivateFileSystem, PrivateFileError } from '../files/index.js';
import { createFileKeyProvider } from '../keys/file-provider.js';
import {
  createFileApprovalQueue,
  prepareQueueFolder,
  queueFolderName,
} from './file-store.js';
import {
  createQueueKeeper,
  firstKeptQueueDay,
  maxWaitingEntries,
  maxWaitingEntriesPerActor,
  type QueueLimits,
  queueRetentionDays,
} from './keeper.js';
import type { QueueEntryContent } from './seal.js';

const ctx = {
  tenantId: 'demo-tenant',
  instance: 'https://example.church.tools',
  actor: { kind: 'service', id: 'stdio:local-stdio' },
} as unknown as TenantContext;
const id = '11111111-2222-4333-8444-555555555555';
const second = '11111111-2222-4333-8444-555555555556';
const day = '2026-11-03' as IsoDate;
const content: QueueEntryContent = {
  tool: 'ct_wiki_page_create',
  origin: 'core',
  toolMeta: { sensitivity: 'personal', unattended: 'policy' },
  actor: { kind: 'service', id: 'stdio:local-stdio' },
  intent: {
    kind: 'wikiPageCreate',
    categoryId: 12,
    title: 'Bericht',
    text: '# Bericht\n',
  },
  planHash: 'b'.repeat(64),
  target: { kind: 'wiki_category', key: '12' },
  summary: 'Neue Seite «Bericht» in der Kategorie 12 mit 1 Zeile anlegen.',
  title: 'Bericht',
  diff: ['@@ -0,0 +1,1 @@', '+# Bericht'],
  reason: 'setting',
  queuedAt: Date.UTC(2026, 10, 3, 17),
};

// A clock at noon of a day, which a test can move.
const clockAt = (iso: string): Clock & { set: (next: string) => void } => {
  let now = Date.parse(`${iso}T12:00:00.000Z`);
  return {
    now: () => now,
    set: (next: string) => {
      now = Date.parse(`${next}T12:00:00.000Z`);
    },
  };
};

const setup = (
  store: ApprovalQueue = createMemoryApprovalQueue(),
  limits?: QueueLimits,
) => {
  const dayKeys = createMemoryDayKeys();
  const keys = createFileKeyProvider({ dayKeys });
  const clock = clockAt(day);
  return {
    keys,
    store,
    clock,
    keeper: createQueueKeeper({
      keys,
      store,
      clock,
      ...(limits === undefined ? {} : { limits }),
    }),
  };
};

// The context of another actor of the same tenant, and its content.
const actorCtx = (actor: Actor, tenantId = 'demo-tenant'): TenantContext =>
  ({ ...ctx, tenantId, actor }) as unknown as TenantContext;
const contentOf = (actor: Actor): QueueEntryContent => ({ ...content, actor });
const token = (name: string): Actor => ({ kind: 'user', id: `bearer:${name}` });

// IDs of their own for each entry of a test.
const idOf = (seed: number): string =>
  `00000000-0000-4000-8000-${seed.toString(16).padStart(12, '0')}`;

// Keeps entries straight in the store, as an earlier process did, without
// sealing: the keeper counts without opening.
const prefill = async (
  store: ApprovalQueue,
  owner: TenantContext,
  count: number,
  from: number,
): Promise<void> => {
  for (let index = 0; index < count; index += 1) {
    await store.put(owner, { id: idOf(from + index), day, sealed: 'x' });
  }
};

describe('firstKeptQueueDay', () => {
  it('is the day 14 days before, and none without a time', () => {
    expect(queueRetentionDays).toBe(14);
    expect(firstKeptQueueDay(Date.UTC(2026, 10, 15, 12))).toBe('2026-11-01');
    expect(firstKeptQueueDay(Date.UTC(2026, 10, 15, 0))).toBe('2026-11-01');
    expect(firstKeptQueueDay(Date.UTC(2026, 10, 14, 23, 59))).toBe(
      '2026-10-31',
    );
    expect(firstKeptQueueDay(Number.NaN)).toBeUndefined();
    expect(firstKeptQueueDay(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(firstKeptQueueDay(8.64e15 + 14 * 86_400_000 + 1)).toBeUndefined();
    // A year beyond 9999 gives no day of the form of the audit.
    expect(firstKeptQueueDay(Date.UTC(10_000, 0, 20))).toBeUndefined();
  });
});

describe('createQueueKeeper', () => {
  it('queues an entry, loads it again and lists it as open', async () => {
    const { keeper, store } = setup();
    expect(await keeper.load(ctx, id)).toEqual({ kind: 'missing' });
    expect(await keeper.enqueue(ctx, { id, day, content })).toBe('queued');
    const item = await store.get(ctx, id);
    expect(item?.entry?.sealed).not.toContain('Bericht');
    expect(item?.actor).toEqual(content.actor);
    expect(await keeper.load(ctx, id)).toEqual({
      kind: 'found',
      day,
      content,
    });
    const listed = await keeper.list(ctx);
    expect(listed).toEqual([{ state: 'open', id, day, content }]);
    expect(Object.isFrozen(listed)).toBe(true);
    expect(Object.isFrozen(listed[0])).toBe(true);
  });

  it('keeps a decision, destroys the entry and says so, and counts the entry no more', async () => {
    const { keeper, store } = setup(undefined, { perTenant: 1, perActor: 1 });
    await keeper.enqueue(ctx, { id, day, content });
    const decision = {
      id,
      day,
      decision: 'rejected',
      decidedAt: '2026-11-03T18:00:00.000Z',
    } as const;
    await keeper.decide(ctx, decision);
    expect((await store.get(ctx, id))?.entry).toBeUndefined();
    expect(await keeper.load(ctx, id)).toEqual({ kind: 'decided', decision });
    expect(await keeper.list(ctx)).toEqual([
      {
        state: 'rejected',
        id,
        day,
        decidedAt: '2026-11-03T18:00:00.000Z',
      },
    ]);
    expect(await keeper.enqueue(ctx, { id: second, day, content })).toBe(
      'queued',
    );
    await expect(keeper.decide(ctx, decision)).rejects.toThrow();
  });

  it('counts an entry past 14 days as expired by its day, while its day key is still there, and as waiting no more', async () => {
    const { keeper, clock } = setup(undefined, { perTenant: 1, perActor: 1 });
    await keeper.enqueue(ctx, { id, day, content });
    clock.set('2026-11-17');
    expect(await keeper.load(ctx, id)).toEqual({ kind: 'found', day, content });
    clock.set('2026-11-18');
    expect(await keeper.load(ctx, id)).toEqual({ kind: 'expired', day });
    expect(await keeper.list(ctx)).toEqual([{ state: 'expired', id, day }]);
    expect(
      await keeper.enqueue(ctx, {
        id: second,
        day: '2026-11-18' as IsoDate,
        content,
      }),
    ).toBe('queued');
  });

  it('counts an entry whose day key is gone as expired', async () => {
    const { keeper, keys } = setup();
    await keeper.enqueue(ctx, { id, day, content });
    expect(await keys.destroyBefore('queue', '2026-11-04' as IsoDate)).toBe(1);
    expect(await keeper.load(ctx, id)).toEqual({ kind: 'expired', day });
    expect(await keeper.list(ctx)).toEqual([{ state: 'expired', id, day }]);
  });

  it('lists an entry that does not open as damaged, its load rejects, and it counts as waiting', async () => {
    const store = createMemoryApprovalQueue();
    const { keeper } = setup(store, { perTenant: 2, perActor: 2 });
    await keeper.enqueue(ctx, { id, day, content });
    await store.put(ctx, { id: second, day, sealed: 'not.sealed' });
    expect(await keeper.list(ctx)).toEqual([
      { state: 'open', id, day, content },
      { state: 'damaged', id: second, day },
    ]);
    await expect(keeper.load(ctx, second)).rejects.toThrow('does not open');
    expect(await keeper.enqueue(ctx, { id: idOf(3), day, content })).toBe(
      'full',
    );
  });

  it('lists an item a store gives with neither entry nor decision as damaged, counts it for the tenant only, and loads it not', async () => {
    const memory = createMemoryApprovalQueue();
    // A store that cannot read the file of the entry `second`.
    const store: ApprovalQueue = {
      ...memory,
      list: async (c) => [
        ...(await memory.list(c)),
        Object.freeze({ id: second, day }),
      ],
      get: async (c, i) =>
        i === second ? Object.freeze({ id: second, day }) : memory.get(c, i),
    };
    const { keeper } = setup(store, { perTenant: 3, perActor: 1 });
    expect(await keeper.enqueue(ctx, { id, day, content })).toBe('queued');
    expect(await keeper.list(ctx)).toEqual([
      { state: 'open', id, day, content },
      { state: 'damaged', id: second, day },
    ]);
    await expect(keeper.load(ctx, second)).rejects.toThrow('does not open');
    // It counts for the tenant, not for the share of an actor.
    const other = token('other');
    expect(
      await keeper.enqueue(actorCtx(other), {
        id: idOf(3),
        day,
        content: contentOf(other),
      }),
    ).toBe('queued');
    expect(
      await keeper.enqueue(actorCtx(token('third')), {
        id: idOf(4),
        day,
        content: contentOf(token('third')),
      }),
    ).toBe('full');
  });

  it('keeps listing and queueing beside a file of the store that a stopped destruction left, alone or beside its decision', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'ecclium-keeper-damaged-'));
    try {
      chmodSync(stateDir, 0o700);
      prepareQueueFolder(stateDir);
      const { keys, clock, keeper } = setup(
        createFileApprovalQueue({ stateDir, pid: process.pid }),
      );
      const fileOf = (entryId: string, kind: 'entry' | 'decision') =>
        join(stateDir, queueFolderName, day, `demo-tenant.${entryId}.${kind}`);
      expect(await keeper.enqueue(ctx, { id, day, content })).toBe('queued');
      expect(await keeper.enqueue(ctx, { id: second, day, content })).toBe(
        'queued',
      );
      // A decision whose destruction stops between the zeros and the
      // removal of the name: a file of zeros beside its decision.
      const stopping = createFileApprovalQueue({
        stateDir,
        pid: process.pid,
        fs: Object.freeze({
          ...nodePrivateFileSystem,
          unlinkSync: (path: string) => {
            if (path.endsWith(`${id}.entry`)) {
              throw Object.assign(new Error('stopped'), { code: 'EIO' });
            }
            nodePrivateFileSystem.unlinkSync(path);
          },
        }),
      });
      await expect(
        stopping.decide(ctx, {
          id,
          day,
          decision: 'rejected',
          decidedAt: '2026-11-03T12:00:00.000Z',
        }),
      ).rejects.toBeInstanceOf(PrivateFileError);
      expect(readFileSync(fileOf(id, 'entry')).every((b) => b === 0)).toBe(
        true,
      );
      // A new process over the same folder.
      const next = createQueueKeeper({
        keys,
        store: createFileApprovalQueue({ stateDir, pid: process.pid }),
        clock,
      });
      expect((await next.list(ctx)).map((item) => item.state)).toEqual([
        'rejected',
        'open',
      ]);
      expect(existsSync(fileOf(id, 'entry'))).toBe(false);
      expect(await next.load(ctx, id)).toMatchObject({ kind: 'decided' });
      expect(await next.load(ctx, second)).toMatchObject({ kind: 'found' });
      // A file of zeros alone, without a decision.
      const third = idOf(7);
      expect(await next.enqueue(ctx, { id: third, day, content })).toBe(
        'queued',
      );
      const size = readFileSync(fileOf(third, 'entry')).length;
      rmSync(fileOf(third, 'entry'));
      writeFileSync(fileOf(third, 'entry'), new Uint8Array(size), {
        mode: 0o600,
      });
      expect(
        (await next.list(ctx)).map((item) => [item.id, item.state]),
      ).toEqual([
        [third, 'damaged'],
        [id, 'rejected'],
        [second, 'open'],
      ]);
      await expect(next.load(ctx, third)).rejects.toThrow('does not open');
      expect(await next.enqueue(ctx, { id: idOf(8), day, content })).toBe(
        'queued',
      );
      // Another tenant is not touched.
      expect(await next.list(actorCtx(content.actor, 'other-tenant'))).toEqual(
        [],
      );
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('counts every entry as expired and queues none with a clock that fails', async () => {
    const dayKeys = createMemoryDayKeys();
    const keys = createFileKeyProvider({ dayKeys });
    const store = createMemoryApprovalQueue();
    await createQueueKeeper({ keys, store, clock: clockAt(day) }).enqueue(ctx, {
      id,
      day,
      content,
    });
    for (const clock of [
      { now: () => Number.NaN },
      {
        now: () => {
          throw new Error('no clock');
        },
      },
    ]) {
      const keeper = createQueueKeeper({ keys, store, clock });
      expect(await keeper.load(ctx, id)).toEqual({ kind: 'expired', day });
      expect(await keeper.list(ctx)).toEqual([{ state: 'expired', id, day }]);
      await expect(
        keeper.enqueue(ctx, { id: second, day, content }),
      ).rejects.toThrow('The queue has no day.');
    }
    expect((await store.list(ctx)).map((item) => item.id)).toEqual([id]);
  });

  it('removes entries and day keys before a day, and says when one half failed', async () => {
    const { keeper, store, keys } = setup();
    await keeper.enqueue(ctx, { id, day, content });
    expect(await keeper.purgeBefore('2026-11-04' as IsoDate)).toEqual({
      records: 1,
      dayKeys: 1,
      complete: true,
    });
    expect(await store.list(ctx)).toEqual([]);
    const failing = createQueueKeeper({
      keys: {
        ...keys,
        destroyBefore: () => Promise.reject(new Error('stays')),
      },
      store: {
        ...store,
        purgeBefore: () => Promise.reject(new Error('stays')),
      },
      clock: clockAt(day),
    });
    expect(await failing.purgeBefore('2026-11-04' as IsoDate)).toEqual({
      records: 0,
      dayKeys: 0,
      complete: false,
    });
  });

  it('destroys an entry left next to its decision when it finds both', async () => {
    const store = createMemoryApprovalQueue();
    const { keeper } = setup(store);
    await keeper.enqueue(ctx, { id, day, content });
    const decision = {
      id,
      day,
      decision: 'rejected',
      decidedAt: '2026-11-03T18:00:00.000Z',
    } as const;
    const item = await store.get(ctx, id);
    if (item === undefined) throw new Error('no entry');
    // A store that stopped after keeping the decision gives both.
    const stopped: ApprovalQueue = {
      ...store,
      get: async (c, i) =>
        (await store.get(c, i)) === undefined
          ? undefined
          : { ...item, decision },
    };
    const decided: string[] = [];
    const watching: ApprovalQueue = {
      ...stopped,
      decide: (c, d) => {
        decided.push(d.decision);
        return store.decide(c, d);
      },
    };
    const healing = setup(watching).keeper;
    expect(await healing.load(ctx, id)).toEqual({ kind: 'decided', decision });
    expect(decided).toEqual(['rejected']);
    expect((await store.get(ctx, id))?.entry).toBeUndefined();
    // A second look finds the decision alone and decides nothing more.
    const failing = setup({
      ...stopped,
      decide: () => Promise.reject(new Error('decided')),
    }).keeper;
    expect(await failing.load(ctx, id)).toEqual({ kind: 'decided', decision });
  });

  it('counts an entry a store gives under another ID or day as damaged', async () => {
    const store = createMemoryApprovalQueue();
    const { keeper } = setup(store);
    await keeper.enqueue(ctx, { id, day, content });
    const sealed = (await store.get(ctx, id))?.entry;
    if (sealed === undefined) throw new Error('no entry');
    for (const item of [
      { id: second, day, entry: sealed },
      { id, day: '2026-11-04' as IsoDate, entry: sealed },
    ]) {
      const relabelled: ApprovalQueue = {
        ...store,
        get: () => Promise.resolve(item),
        list: () => Promise.resolve([item]),
      };
      const other = setup(relabelled).keeper;
      await expect(other.load(ctx, item.id)).rejects.toThrow('does not open');
      expect((await other.list(ctx))[0]?.state).toBe('damaged');
    }
  });

  it('has limits of 100 waiting entries per tenant and 20 per actor', () => {
    expect(maxWaitingEntries).toBe(100);
    expect(maxWaitingEntriesPerActor).toBe(20);
  });

  it('refuses the 21st waiting entry of an actor, while another actor still queues', async () => {
    const { keeper, store } = setup();
    for (let index = 0; index < 20; index += 1) {
      expect(await keeper.enqueue(ctx, { id: idOf(index), day, content })).toBe(
        'queued',
      );
    }
    expect(await keeper.enqueue(ctx, { id: idOf(20), day, content })).toBe(
      'share_full',
    );
    const office = actorCtx(token('office'));
    expect(
      await keeper.enqueue(office, {
        id: idOf(21),
        day,
        content: contentOf(token('office')),
      }),
    ).toBe('queued');
    // The same ID of another kind is another actor.
    const routine = actorCtx({ kind: 'runner', id: content.actor.id });
    expect(
      await keeper.enqueue(routine, {
        id: idOf(23),
        day,
        content: contentOf(routine.actor),
      }),
    ).toBe('queued');
    // The same actor of another tenant has its own share.
    const elsewhere = actorCtx(content.actor, 'other-tenant');
    expect(
      await keeper.enqueue(elsewhere, { id: idOf(22), day, content }),
    ).toBe('queued');
    expect((await store.list(ctx)).length).toBe(22);
    expect(await store.get(ctx, idOf(20))).toBeUndefined();
  });

  it('refuses the 101st waiting entry of a tenant over many actors, before the share', async () => {
    const { keeper, store } = setup();
    // Five tokens with 19 entries each and four of the actor of the call.
    for (let index = 0; index < 5; index += 1) {
      await prefill(
        store,
        actorCtx(token(`t${String(index)}`)),
        19,
        index * 19,
      );
    }
    await prefill(store, ctx, 4, 95);
    expect(await keeper.enqueue(ctx, { id: idOf(99), day, content })).toBe(
      'queued',
    );
    expect(await keeper.enqueue(ctx, { id: idOf(100), day, content })).toBe(
      'full',
    );
    const office = actorCtx(token('office'));
    expect(
      await keeper.enqueue(office, {
        id: idOf(101),
        day,
        content: contentOf(token('office')),
      }),
    ).toBe('full');
    // Both reached: the tenant comes first.
    const both = setup(createMemoryApprovalQueue(), {
      perTenant: 2,
      perActor: 2,
    });
    await prefill(both.store, ctx, 2, 0);
    expect(await both.keeper.enqueue(ctx, { id, day, content })).toBe('full');
  });

  it('counts an entry a store kept without an actor for its tenant only', async () => {
    const memory = createMemoryApprovalQueue();
    // A store that gives no actors, as for entries kept before stores
    // kept them.
    const drop = (item: QueueItem): QueueItem => ({
      id: item.id,
      day: item.day,
      ...(item.entry === undefined ? {} : { entry: item.entry }),
      ...(item.decision === undefined ? {} : { decision: item.decision }),
    });
    const store: ApprovalQueue = {
      ...memory,
      list: async (c) => (await memory.list(c)).map(drop),
    };
    const { keeper } = setup(store, { perTenant: 3, perActor: 1 });
    await prefill(memory, ctx, 2, 0);
    expect(await keeper.enqueue(ctx, { id: idOf(2), day, content })).toBe(
      'queued',
    );
    expect(await keeper.enqueue(ctx, { id: idOf(3), day, content })).toBe(
      'full',
    );
  });

  it('queues exactly up to the limits when many calls come at the same time', async () => {
    const { keeper, store } = setup();
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        keeper.enqueue(ctx, { id: idOf(index), day, content }),
      ),
    );
    expect(results.filter((result) => result === 'queued').length).toBe(20);
    expect(results.filter((result) => result === 'share_full').length).toBe(20);
    expect((await store.list(ctx)).length).toBe(20);

    const many = setup();
    const actors = Array.from({ length: 8 }, (_, index) =>
      token(`t${String(index)}`),
    );
    const all = await Promise.all(
      Array.from({ length: 160 }, (_, index) => {
        const actor = actors[index % 8] as Actor;
        return many.keeper.enqueue(actorCtx(actor), {
          id: idOf(index),
          day,
          content: contentOf(actor),
        });
      }),
    );
    expect(all.filter((result) => result === 'queued').length).toBe(100);
    // Each actor queued 12 or 13 when the tenant was full.
    expect(all.filter((result) => result === 'full').length).toBe(60);
    expect((await many.store.list(ctx)).length).toBe(100);
  });

  it('goes on after an enqueue that failed, and runs the tenants apart', async () => {
    const memory = createMemoryApprovalQueue();
    let fail = true;
    let hold: (() => void) | undefined;
    let entered: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const store: ApprovalQueue = {
      ...memory,
      put: async (c, entry) => {
        if (c.tenantId === ('stuck' as string)) {
          // A store that answers this tenant late.
          await new Promise<void>((resolve) => {
            hold = resolve;
            entered();
          });
        }
        if (fail) {
          fail = false;
          throw new Error('The disk is full.');
        }
        return memory.put(c, entry);
      },
    };
    const { keeper } = setup(store);
    await expect(keeper.enqueue(ctx, { id, day, content })).rejects.toThrow(
      'The disk is full.',
    );
    expect(await keeper.enqueue(ctx, { id: second, day, content })).toBe(
      'queued',
    );
    // An enqueue of one tenant that waits for its store does not hold up
    // another tenant.
    const stuck = keeper.enqueue(actorCtx(content.actor, 'stuck'), {
      id: idOf(1),
      day,
      content,
    });
    await waiting;
    expect(await keeper.enqueue(ctx, { id: idOf(2), day, content })).toBe(
      'queued',
    );
    hold?.();
    expect(await stuck).toBe('queued');
  });

  it('counts an entry next to its decision no more, as a stop between the two leaves it', async () => {
    const memory = createMemoryApprovalQueue();
    const decision = {
      id,
      day,
      decision: 'rejected',
      decidedAt: '2026-11-03T18:00:00.000Z',
    } as const;
    const store: ApprovalQueue = {
      ...memory,
      list: async (c) =>
        (await memory.list(c)).map((item) =>
          item.id === id ? { ...item, decision } : item,
        ),
    };
    const { keeper } = setup(store, { perTenant: 2, perActor: 2 });
    await prefill(memory, ctx, 1, 0);
    await memory.put(ctx, { id, day, sealed: 'x' });
    expect((await store.list(ctx)).find((item) => item.id === id)).toEqual(
      expect.objectContaining({ actor: content.actor, decision }),
    );
    // Only the entry without its decision counts, so one more fits.
    expect(await keeper.enqueue(ctx, { id: second, day, content })).toBe(
      'queued',
    );
    expect(await keeper.enqueue(ctx, { id: idOf(9), day, content })).toBe(
      'full',
    );
  });

  it('reads an entry of the file store without its line of the actor, counts it for the tenant only, and one under another actor as damaged', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'ecclium-keeper-'));
    try {
      chmodSync(stateDir, 0o700);
      prepareQueueFolder(stateDir);
      const store = createFileApprovalQueue({ stateDir, pid: process.pid });
      const { keeper, keys, clock } = setup(store, {
        perTenant: 3,
        perActor: 1,
      });
      expect(await keeper.enqueue(ctx, { id, day, content })).toBe('queued');
      const file = join(
        stateDir,
        queueFolderName,
        day,
        `demo-tenant.${id}.entry`,
      );
      const text = readFileSync(file, 'latin1');
      const sealed = text.slice(text.indexOf('\n') + 1);
      // As kept before the store kept actors.
      rmSync(file);
      writeFileSync(file, sealed, { mode: 0o600 });
      expect(await keeper.load(ctx, id)).toEqual({
        kind: 'found',
        day,
        content,
      });
      expect(await keeper.list(ctx)).toEqual([
        { state: 'open', id, day, content },
      ]);
      expect(await keeper.enqueue(ctx, { id: second, day, content })).toBe(
        'queued',
      );
      // Moved to another actor in the file: damaged, and not approvable.
      rmSync(file);
      writeFileSync(
        file,
        `{"v":2,"actor":{"kind":"user","id":"bearer:office"}}\n${sealed}`,
        { mode: 0o600 },
      );
      const other = createQueueKeeper({ keys, store, clock });
      await expect(other.load(ctx, id)).rejects.toThrow('does not open');
      expect((await other.list(ctx))[0]).toEqual({
        state: 'damaged',
        id,
        day,
      });
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('refuses content of another actor than the context and keeps nothing', async () => {
    const { keeper, store } = setup();
    await expect(
      keeper.enqueue(ctx, { id, day, content: contentOf(token('office')) }),
    ).rejects.toThrow('The entry names another actor.');
    expect(await store.list(ctx)).toEqual([]);
  });

  it('counts an entry a store keeps under another actor than the sealed one as damaged', async () => {
    const store = createMemoryApprovalQueue();
    const { keeper, keys, clock } = setup(store);
    await keeper.enqueue(ctx, { id, day, content });
    const kept = await store.get(ctx, id);
    if (kept === undefined) throw new Error('no entry');
    // The same entry opens with the same keys, under its own actor.
    expect(await keeper.load(ctx, id)).toMatchObject({ kind: 'found' });
    const moved = { ...kept, actor: token('office') };
    const relabelled: ApprovalQueue = {
      ...store,
      get: () => Promise.resolve(moved),
      list: () => Promise.resolve([moved]),
    };
    const other = createQueueKeeper({ keys, store: relabelled, clock });
    await expect(other.load(ctx, id)).rejects.toThrow('does not open');
    expect(await other.list(ctx)).toEqual([{ state: 'damaged', id, day }]);
  });

  it('refuses limits that are no whole numbers from 1 or a share above the whole', () => {
    for (const limits of [
      { perTenant: 0, perActor: 0 },
      { perTenant: 10, perActor: 0 },
      { perTenant: 10, perActor: 11 },
      { perTenant: 1.5, perActor: 1 },
      { perTenant: 10, perActor: Number.NaN },
    ]) {
      expect(() => setup(undefined, limits)).toThrow(TypeError);
    }
  });

  it('is frozen', () => {
    expect(Object.isFrozen(setup().keeper)).toBe(true);
  });
});
