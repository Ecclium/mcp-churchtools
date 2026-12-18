import { createHash } from 'node:crypto';

import type { WriteState } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import type { AuditFileRead, AuditFolder, AuditLine } from './reader.js';
import { writeStateOutcomes } from './schema.js';
import { collectWriteTargets } from './write-targets.js';

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const nameOf = (number: number): string =>
  `audit-2026-10-30-120000-4242-${String(number)}.jsonl`;

const create = 'ct_wiki_page_create';
const update = 'ct_wiki_page_update';
const guid = '0000000a-0000-4000-8000-000000000001';

let events = 0;

/** A line of a call of a write tool, with the fields an event needs. */
const write = (
  writeState: WriteState,
  fields: Record<string, unknown> = {},
): string => {
  events += 1;
  const outcome = writeStateOutcomes[writeState];
  return JSON.stringify({
    v: 1,
    eventId: `00000000-0000-4000-8000-${String(events).padStart(12, '0')}`,
    ts: '2026-10-30T08:00:00.000Z',
    type: 'tool_call',
    tenantId: 'default',
    actor: { kind: 'service', id: 'stdio:local-stdio' },
    mode: 'interactive',
    tool: create,
    outcome,
    writeState,
    objectRefs: ['wiki_category:12'],
    ...(outcome === 'ok' ? {} : { errorCode: 'policy_denied' }),
    durationMs: 4,
    ...fields,
  });
};

const line = (text: string, number: number): AuditLine => ({
  number,
  hash: sha256(text),
  text: /^[ -~]*$/.test(text) ? text : undefined,
  tooLong: false,
  piece: text.endsWith('~'),
});

const folderOf = (
  files: Readonly<Record<string, readonly string[] | AuditFileRead>>,
): AuditFolder => ({
  names: Object.keys(files).sort(),
  others: 0,
  read: (name, onLine) => {
    const file = files[name];
    if (file === undefined) return 'gone';
    if (typeof file === 'string') return file;
    file.forEach((text, index) => {
      onLine(line(text, index + 1));
    });
    return 'read';
  },
});

describe('collectWriteTargets', () => {
  it('collects the categories with their tools and the highest day of one tool', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('planned'),
          write('verified'),
          write('planned', { tool: update }),
          write('planned', {
            ts: '2026-10-31T09:00:00.000Z',
            objectRefs: ['wiki_category:20', `wiki_page:${guid}`],
            tool: update,
          }),
        ],
        [nameOf(2)]: [
          write('conflict', { ts: '2026-10-31T10:00:00.000Z' }),
          write('failed', { ts: '2026-10-31T11:00:00.000Z' }),
          write('verified', { ts: '2026-10-31T12:00:00.000Z' }),
        ],
      }),
    );
    expect(targets).toEqual({
      categories: [
        { id: 12, tools: [create, update], highestPerDay: 3 },
        { id: 20, tools: [update], highestPerDay: 0 },
      ],
      calendars: [],
      resources: [],
      days: { first: '2026-10-30', last: '2026-10-31' },
      read: 2,
      unread: 0,
      moved: false,
    });
    expect(Object.isFrozen(targets.categories[0])).toBe(true);
  });

  it('collects the calendars of appointments and the resources of bookings like categories', () => {
    const appointments = 'ct_appointments_create';
    const bookings = 'ct_bookings_create';
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('verified', {
            tool: appointments,
            objectRefs: ['calendar:8', 'appointment:21'],
          }),
          write('queued', { tool: appointments, objectRefs: ['calendar:8'] }),
          write('denied', {
            tool: 'ct_appointments_update',
            objectRefs: ['calendar:3', 'appointment:22'],
          }),
          write('verified', {
            tool: bookings,
            objectRefs: ['resource:13', 'booking:51'],
          }),
          // An appointment or a booking alone names no entry of the policy.
          write('verified', {
            tool: appointments,
            objectRefs: ['appointment:23', 'booking:52', 'calendar:0'],
          }),
        ],
      }),
    );
    expect(targets.categories).toEqual([]);
    expect(targets.calendars).toEqual([
      {
        id: 3,
        tools: [],
        refusedTools: ['ct_appointments_update'],
        highestPerDay: 0,
      },
      { id: 8, tools: [appointments], highestPerDay: 2 },
    ]);
    expect(targets.resources).toEqual([
      { id: 13, tools: [bookings], highestPerDay: 1 },
    ]);
    expect(Object.isFrozen(targets.calendars)).toBe(true);
    expect(Object.isFrozen(targets.resources[0])).toBe(true);
  });

  it('names a refused target but does not count it for the limit', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('denied'),
          write('denied'),
          write('skipped', { objectRefs: ['wiki_category:13'] }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [], refusedTools: [create], highestPerDay: 0 },
      { id: 13, tools: [], refusedTools: [create], highestPerDay: 0 },
    ]);
  });

  it('sets a tool the audit shows on a target only refused or skipped apart', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('verified'),
          write('denied', { tool: update }),
          write('skipped', { tool: update }),
          // A refused call of a tool that also wrote elsewhere on it.
          write('denied'),
          // A question without an answer is no refusal.
          write('planned', { tool: 'ct_wiki_page_append_section' }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      {
        id: 12,
        tools: ['ct_wiki_page_append_section', create],
        refusedTools: [update],
        highestPerDay: 1,
      },
    ]);
    expect(Object.isFrozen(targets.categories[0]?.refusedTools)).toBe(true);
  });

  it('sets a queued call apart whose entry the operator rejected, also in a later file (ADR 0031)', () => {
    const queuedLine = write('queued', { tool: update });
    const eventId = (JSON.parse(queuedLine) as { eventId: string }).eventId;
    const kept = write('queued');
    const decision = (
      queueId: string,
      decided: 'approved' | 'rejected',
      fields: Record<string, unknown> = {},
    ): string => {
      events += 1;
      return JSON.stringify({
        v: 1,
        eventId: `00000000-0000-4000-8000-${String(events).padStart(12, '0')}`,
        ts: '2026-10-31T08:00:00.000Z',
        type: 'approval',
        tenantId: 'default',
        actor: { kind: 'service', id: 'stdio:local-stdio' },
        mode: 'operator',
        outcome: 'ok',
        queueId,
        decision: decided,
        objectRefs: [],
        durationMs: 4,
        ...fields,
      });
    };
    const keptId = (JSON.parse(kept) as { eventId: string }).eventId;
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [queuedLine, kept],
        [nameOf(2)]: [
          decision(eventId, 'rejected'),
          // A second rejection that failed decides nothing.
          decision(keptId, 'rejected', {
            outcome: 'error',
            errorCode: 'conflict',
          }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], refusedTools: [update], highestPerDay: 1 },
    ]);
  });

  it('leaves out other modes, reading tools, other IDs and broken lines', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('planned', { mode: 'unattended' }),
          write('planned', { mode: 'operator' }),
          write('planned', { writeState: undefined, outcome: 'ok' }),
          write('planned', { tool: undefined }),
          write('planned', {
            objectRefs: [
              'person:7',
              'wiki_category:0',
              'wiki_category:2147483648',
              `wiki_page:${guid}`,
            ],
          }),
          'not json',
          'not ASCII: \u00e4',
          `${write('planned')}~`,
          '{"v":1}',
        ],
      }),
    );
    expect(targets.categories).toEqual([]);
    expect(targets.days).toEqual({ first: '2026-10-30', last: '2026-10-30' });
  });

  it('leaves out an undo, which is no write of the model, but reads its day (ADR 0031)', () => {
    const undo = (fields: Record<string, unknown>): string =>
      write('verified', {
        type: 'undo',
        undoes: '00000000-0000-4000-8000-0000000000aa',
        tool: undefined,
        confirmation: 'operator',
        objectRefs: ['wiki_category:14', `wiki_page:${guid}`],
        ...fields,
      });
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('verified'),
          undo({ ts: '2026-10-31T09:00:00.000Z', mode: 'operator' }),
          // Not a line ecclium undo writes: one in the interactive mode,
          // which its type keeps out of the proposal all the same.
          undo({ mode: 'interactive' }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], highestPerDay: 1 },
    ]);
    expect(targets.days).toEqual({ first: '2026-10-30', last: '2026-10-31' });
  });

  it('leaves out an adoption, which signs a section of a run anew and writes no text of the model (ADR 0032)', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('verified'),
          write('verified', {
            ts: '2026-10-31T09:00:00.000Z',
            type: 'adoption',
            mode: 'operator',
            runId: '00000000-0000-4000-8000-0000000000ab',
            routineId: 'weekly-report',
            tool: undefined,
            confirmation: 'operator',
            objectRefs: ['wiki_category:14', `wiki_page:${guid}`],
          }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], highestPerDay: 1 },
    ]);
    expect(targets.days).toEqual({ first: '2026-10-30', last: '2026-10-31' });
  });

  it('leaves out a failed sign-in, which writes nothing, but reads its day (ADR 0074)', () => {
    const failedSignIn = write('denied', {
      type: 'auth',
      ts: '2026-10-31T09:00:00.000Z',
      actor: { kind: 'user', id: 'unauthenticated' },
      tool: undefined,
      writeState: undefined,
      errorCode: 'auth',
      authReason: 'unknown',
      objectRefs: [],
      durationMs: 0,
    });
    const targets = collectWriteTargets(
      folderOf({ [nameOf(1)]: [write('verified'), failedSignIn] }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], highestPerDay: 1 },
    ]);
    expect(targets.days).toEqual({ first: '2026-10-30', last: '2026-10-31' });
  });

  it('counts files it could not read, and notices a folder that moved', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: 'unreadable',
        [nameOf(2)]: 'unsafe',
        [nameOf(3)]: 'gone',
        [nameOf(4)]: 'moved',
        [nameOf(5)]: [write('verified', { objectRefs: ['wiki_category:9'] })],
      }),
    );
    expect(targets).toMatchObject({ read: 1, unread: 2, moved: true });
    expect(targets.categories).toEqual([
      { id: 9, tools: [create], highestPerDay: 1 },
    ]);
  });

  it('counts a confirmed write once, not its question as well (ADR 0029)', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('planned'),
          write('verified'),
          write('planned', { objectRefs: ['wiki_category:13'] }),
          write('denied', { objectRefs: ['wiki_category:13'] }),
          // The line before a send counts never, its end does.
          write('started', { objectRefs: ['wiki_category:13'] }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], highestPerDay: 1 },
      { id: 13, tools: [create], highestPerDay: 0 },
    ]);
  });

  it('names no ct_write_confirm, whose write belongs to the tool that planned it', () => {
    const targets = collectWriteTargets(
      folderOf({
        [nameOf(1)]: [
          write('planned'),
          write('verified', { tool: 'ct_write_confirm', confirmation: 'echo' }),
        ],
      }),
    );
    expect(targets.categories).toEqual([
      { id: 12, tools: [create], highestPerDay: 0 },
    ]);
  });

  it('has no days without a valid line', () => {
    const targets = collectWriteTargets(folderOf({}));
    expect(targets).toEqual({
      categories: [],
      calendars: [],
      resources: [],
      read: 0,
      unread: 0,
      moved: false,
    });
  });
});
