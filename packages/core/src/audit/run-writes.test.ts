import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { AuditFileRead, AuditFolder, AuditLine } from './reader.js';
import {
  findRoutineWrites,
  findRunOfWrite,
  findRunWrites,
} from './run-writes.js';

// The writes of one run of a routine in the audit files, from synthetic
// lines. All data are made up.

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const runId = '00000000-0000-4000-8000-0000000000cc';
const otherRun = '00000000-0000-4000-8000-0000000000dd';

const nameOf = (day: string, number: number): string =>
  `audit-${day}-120000-4242-${String(number)}.jsonl`;

let events = 0;

const idOf = (number: number): string =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

/** A line of the run, by default a read, with the fields an event needs. */
const event = (fields: Record<string, unknown>): string => {
  events += 1;
  const outcome = fields['outcome'] ?? 'ok';
  return JSON.stringify({
    v: 1,
    eventId: idOf(events),
    ts: '2026-11-09T05:00:01.000Z',
    type: 'tool_call',
    tenantId: 'default',
    actor: { kind: 'runner', id: 'runner:weekly-report' },
    mode: 'unattended',
    runId,
    routineId: 'weekly-report',
    tool: 'ct_events_list',
    outcome,
    objectRefs: [],
    ...(outcome === 'ok' ? {} : { errorCode: 'conflict' }),
    durationMs: 4,
    ...fields,
  });
};

/** A write of the run. */
const write = (fields: Record<string, unknown> = {}): string =>
  event({
    ts: '2026-11-09T05:00:09.000Z',
    tool: 'ct_wiki_page_append_section',
    writeState: 'verified',
    confirmation: 'policy',
    policyHash: 'a'.repeat(64),
    ...fields,
  });

/** The end of the run. */
const runEnd = (fields: Record<string, unknown> = {}): string =>
  event({
    ts: '2026-11-09T05:00:10.000Z',
    type: 'run',
    tool: undefined,
    runResult: 'queued',
    attempt: 1,
    period: '2026-W46',
    durationMs: 9000,
    ...fields,
  });

/** A decision of the operator about an entry of the queue. */
const decision = (
  queueId: string,
  fields: Record<string, unknown> = {},
): string =>
  event({
    ts: '2026-11-10T08:00:00.000Z',
    type: 'approval',
    actor: { kind: 'operator', id: 'local-stdio' },
    mode: 'operator',
    runId: undefined,
    routineId: undefined,
    tool: undefined,
    queueId,
    decision: 'approved',
    writeState: 'verified',
    confirmation: 'operator',
    policyHash: 'a'.repeat(64),
    ...fields,
  });

const line = (text: string, number: number): AuditLine => ({
  number,
  hash: sha256(text),
  text: /^[ -~]*$/u.test(text) ? text : undefined,
  tooLong: false,
  piece: text.endsWith('~'),
});

const folderOf = (
  files: Readonly<Record<string, readonly string[] | AuditFileRead>>,
  opened: string[] = [],
): AuditFolder => ({
  names: Object.keys(files).sort(),
  others: 0,
  read: (name, onLine) => {
    opened.push(name);
    const file = files[name];
    if (file === undefined) return 'gone';
    if (typeof file === 'string') return file;
    file.forEach((text, index) => {
      onLine(line(text, index + 1));
    });
    return 'read';
  },
});

const idIn = (text: string): string =>
  (JSON.parse(text) as { eventId: string }).eventId;

describe('findRunWrites', () => {
  it('finds the write of the run with its routine, begin, end and period', () => {
    const own = write();
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [
          write({ runId: otherRun }),
          event({ ts: '2026-11-09T05:00:02.000Z' }),
          event({ ts: '2026-11-09T05:00:00.500Z' }),
          own,
          runEnd(),
        ],
      }),
      runId,
    });
    expect(found).toEqual({
      files: 1,
      read: 1,
      unread: 0,
      moved: false,
      skipped: 0,
      lines: 4,
      routineId: 'weekly-report',
      begin: '2026-11-09T05:00:00.500Z',
      ended: '2026-11-09T05:00:10.000Z',
      period: '2026-W46',
      written: [
        {
          eventId: idIn(own),
          ts: '2026-11-09T05:00:09.000Z',
          way: 'run',
          writeState: 'verified',
        },
      ],
      undecided: [],
    });
    expect(Object.isFrozen(found)).toBe(true);
    expect(Object.isFrozen(found.written)).toBe(true);
    expect(Object.isFrozen(found.written[0])).toBe(true);
    expect(Object.isFrozen(found.undecided)).toBe(true);
  });

  it('finds the approval of an entry the run queued, even in an earlier file', () => {
    const queued = write({ writeState: 'queued', confirmation: undefined });
    const approved = decision(idIn(queued));
    const found = findRunWrites({
      folder: folderOf({
        // The name of the file of the approval sorts first.
        [nameOf('2026-11-09', 0)]: [approved],
        [nameOf('2026-11-09', 1)]: [queued, runEnd()],
      }),
      runId,
    });
    expect(found.written).toEqual([
      {
        eventId: idIn(approved),
        ts: '2026-11-10T08:00:00.000Z',
        way: 'approval',
        writeState: 'verified',
      },
    ]);
    expect(found.undecided).toEqual([]);
  });

  it('names entries without a decision, and none that was rejected', () => {
    const first = write({
      ts: '2026-11-09T05:00:05.000Z',
      writeState: 'queued',
      confirmation: undefined,
    });
    const second = write({
      ts: '2026-11-09T05:00:05.000Z',
      writeState: 'queued',
      confirmation: undefined,
    });
    const earlier = write({
      ts: '2026-11-09T05:00:04.000Z',
      writeState: 'queued',
      confirmation: undefined,
    });
    const rejected = write({ writeState: 'queued', confirmation: undefined });
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [second, first, earlier, rejected],
        [nameOf('2026-11-10', 1)]: [
          decision(idIn(rejected), {
            decision: 'rejected',
            writeState: undefined,
            confirmation: undefined,
            policyHash: undefined,
          }),
          // An approval that wrote nothing decides, but is no write.
          decision(idIn(earlier), { writeState: 'skipped' }),
          // An approval of an entry of another run is none of this run.
          decision(idOf(999_999)),
        ],
      }),
      runId,
    });
    expect(found.written).toEqual([]);
    expect(found.undecided).toEqual([idIn(first), idIn(second)]);
  });

  it('counts writes that may have reached ChurchTools, the newest first', () => {
    const verified = write({ ts: '2026-11-09T05:00:07.000Z' });
    const conflict = write({
      ts: '2026-11-09T05:00:09.000Z',
      writeState: 'conflict',
      outcome: 'error',
    });
    const failed = write({
      ts: '2026-11-09T05:00:09.000Z',
      writeState: 'failed',
      outcome: 'error',
    });
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [
          verified,
          conflict,
          failed,
          write({ writeState: 'skipped' }),
          write({ writeState: 'planned', confirmation: undefined }),
          write({
            writeState: 'denied',
            outcome: 'denied',
            confirmation: undefined,
          }),
          // A line of an undo that names the run is one of its lines, but
          // no write of it.
          event({
            type: 'undo',
            tool: undefined,
            undoes: idIn(verified),
            actor: { kind: 'operator', id: 'local-stdio' },
            mode: 'operator',
            writeState: 'verified',
            confirmation: 'operator',
          }),
        ],
      }),
      runId,
    });
    // The same time: the higher ID first.
    expect(found.written.map((found) => found.eventId)).toEqual([
      idIn(failed),
      idIn(conflict),
      idIn(verified),
    ]);
    expect(found.written.map((found) => found.writeState)).toEqual([
      'failed',
      'conflict',
      'verified',
    ]);
    expect(found.lines).toBe(7);
    expect(found.ended).toBeUndefined();
    expect(found.period).toBeUndefined();
  });

  it('counts a write by its line before the send only when no line ended it, also of an approval (ADR 0029)', () => {
    // The line before the send of a write, under its ID, without an end.
    const started = (line: string): string =>
      JSON.stringify({
        ...(JSON.parse(line) as Record<string, unknown>),
        outcome: 'ok',
        errorCode: undefined,
        writeState: 'started',
        durationMs: 0,
      });
    const unsent = (fields: Record<string, unknown>) =>
      write({ ts: '2026-11-09T05:00:08.000Z', ...fields });
    const ended = unsent({});
    const open = unsent({ writeState: 'failed', outcome: 'error' });
    const queued = write({ writeState: 'queued', confirmation: undefined });
    const approved = decision(idIn(queued));
    const found = findRunWrites({
      folder: folderOf({
        // The end of a write sorts into a file before its line started.
        [nameOf('2026-11-09', 0)]: [ended, approved],
        [nameOf('2026-11-09', 1)]: [
          started(ended),
          started(open),
          queued,
          started(approved),
        ],
      }),
      runId,
    });
    expect(
      found.written.map(({ eventId, way, writeState }) => ({
        eventId,
        way,
        writeState,
      })),
    ).toEqual([
      { eventId: idIn(approved), way: 'approval', writeState: 'verified' },
      { eventId: idIn(open), way: 'run', writeState: 'started' },
      { eventId: idIn(ended), way: 'run', writeState: 'verified' },
    ]);
    // Every line that names the run counts, its line before a send too.
    expect(found.lines).toBe(4);

    // An approval whose end is lost counts by its line before the send.
    const lost = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [queued, started(approved)],
      }),
      runId,
    });
    expect(lost.written).toEqual([
      {
        eventId: idIn(approved),
        ts: '2026-11-10T08:00:00.000Z',
        way: 'approval',
        writeState: 'started',
      },
    ]);
    expect(lost.undecided).toEqual([]);
  });

  it('passes over a failed sign-in between the lines of the run (ADR 0074)', () => {
    const failedSignIn = (): string =>
      event({
        type: 'auth',
        actor: { kind: 'user', id: 'unauthenticated' },
        mode: 'interactive',
        runId: undefined,
        routineId: undefined,
        tool: undefined,
        outcome: 'denied',
        errorCode: 'auth',
        authReason: 'unknown',
        durationMs: 0,
      });
    const own = [event({}), write(), runEnd()];
    const name = nameOf('2026-11-09', 1);
    const plain = findRunWrites({ folder: folderOf({ [name]: own }), runId });
    expect(
      findRunWrites({
        folder: folderOf({
          [name]: [
            failedSignIn(),
            ...own.flatMap((text) => [text, failedSignIn()]),
          ],
        }),
        runId,
      }),
    ).toEqual(plain);
    expect(
      findRoutineWrites({
        folder: folderOf({ [name]: [failedSignIn(), ...own, failedSignIn()] }),
        routineId: 'weekly-report',
        period: '2026-W46',
      }),
    ).toEqual(
      findRoutineWrites({
        folder: folderOf({ [name]: own }),
        routineId: 'weekly-report',
        period: '2026-W46',
      }),
    );
  });

  it('takes the last end, should a run have two', () => {
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [
          runEnd({ ts: '2026-11-09T06:00:00.000Z', period: '2026-W46' }),
          runEnd({ ts: '2026-11-09T05:00:00.000Z', period: '2026-W45' }),
        ],
      }),
      runId,
    });
    expect(found.ended).toBe('2026-11-09T06:00:00.000Z');
    expect(found.period).toBe('2026-W46');
  });

  it('opens no file of a day before the first, and drops earlier lines', () => {
    const opened: string[] = [];
    const found = findRunWrites({
      folder: folderOf(
        {
          [nameOf('2026-11-08', 1)]: [
            write({ ts: '2026-11-08T05:00:00.000Z' }),
          ],
          [nameOf('2026-11-09', 1)]: [
            write({ ts: '2026-11-08T23:59:59.000Z' }),
            decision(idOf(999_998), { ts: '2026-11-08T23:59:59.000Z' }),
          ],
          // A name without a day is read.
          'audit-current.jsonl': [],
        },
        opened,
      ),
      runId,
      since: '2026-11-09',
    });
    expect(opened).toEqual([nameOf('2026-11-09', 1), 'audit-current.jsonl']);
    expect(found.written).toEqual([]);
    expect(found.lines).toBe(0);
  });

  it('counts pieces and lines that are no audit events as skipped', () => {
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [
          'not json',
          '{"v":1}',
          `${write().slice(0, 20)}~`,
          write({ tool: 'ct_wiki_page_append_sectionä' }),
          write(),
        ],
      }),
      runId,
    });
    expect(found.skipped).toBe(4);
    expect(found.written).toHaveLength(1);
  });

  it('counts files it could not read whole and stops when the folder moves', () => {
    const found = findRunWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: 'unreadable',
        [nameOf('2026-11-09', 2)]: 'gone',
        [nameOf('2026-11-09', 3)]: 'moved',
        [nameOf('2026-11-09', 4)]: [write()],
      }),
      runId,
    });
    expect(found).toMatchObject({
      files: 4,
      read: 0,
      unread: 1,
      moved: true,
      written: [],
    });
  });

  it.each([
    { runId: 'run-alpha' },
    { runId: runId.toUpperCase() },
    { runId, since: '2026-02-30' },
    { runId, since: 'yesterday' },
  ])('refuses %j', (wrong) => {
    expect(() => findRunWrites({ folder: folderOf({}), ...wrong })).toThrow(
      TypeError,
    );
  });
});

describe('findRoutineWrites', () => {
  const routineId = 'weekly-report';
  const period = '2026-W46';

  it('finds the writes of every run of the routine, its own and those of approvals, the newest first', () => {
    // A run of the period that wrote, one of the period whose entry an
    // approval wrote, one of an earlier period, and one without an end.
    const own = write({ ts: '2026-11-09T05:00:09.000Z' });
    const queued = write({
      ts: '2026-11-10T05:00:09.000Z',
      runId: otherRun,
      writeState: 'queued',
      confirmation: undefined,
    });
    const earlier = write({
      ts: '2026-11-02T05:00:09.000Z',
      runId: '00000000-0000-4000-8000-0000000000e1',
    });
    const unended = write({
      ts: '2026-11-11T05:00:09.000Z',
      runId: '00000000-0000-4000-8000-0000000000e2',
      writeState: 'conflict',
      outcome: 'error',
    });
    const approval = decision(idIn(queued), { ts: '2026-11-10T08:00:00.000Z' });
    const found = findRoutineWrites({
      folder: folderOf({
        [nameOf('2026-11-02', 1)]: [
          earlier,
          runEnd({
            runId: '00000000-0000-4000-8000-0000000000e1',
            period: '2026-W45',
          }),
        ],
        [nameOf('2026-11-09', 1)]: [own, runEnd()],
        [nameOf('2026-11-10', 1)]: [
          queued,
          runEnd({ runId: otherRun }),
          approval,
        ],
        [nameOf('2026-11-11', 1)]: [
          unended,
          // A write of another routine, a read and a write refused before.
          write({ routineId: 'other-report' }),
          event({}),
          write({ writeState: 'denied', outcome: 'denied' }),
        ],
      }),
      routineId,
      period,
    });
    expect(found.written).toEqual([
      {
        eventId: idIn(unended),
        ts: '2026-11-11T05:00:09.000Z',
        way: 'run',
        writeState: 'conflict',
        runId: '00000000-0000-4000-8000-0000000000e2',
      },
      {
        eventId: idIn(approval),
        ts: '2026-11-10T08:00:00.000Z',
        way: 'approval',
        writeState: 'verified',
        runId: otherRun,
      },
      {
        eventId: idIn(own),
        ts: '2026-11-09T05:00:09.000Z',
        way: 'run',
        writeState: 'verified',
        runId,
      },
      {
        eventId: idIn(earlier),
        ts: '2026-11-02T05:00:09.000Z',
        way: 'run',
        writeState: 'verified',
        runId: '00000000-0000-4000-8000-0000000000e1',
      },
    ]);
    expect(found.undecided).toEqual([]);
    expect(found).toMatchObject({
      files: 4,
      read: 4,
      unread: 0,
      moved: false,
      skipped: 0,
    });
    expect(Object.isFrozen(found)).toBe(true);
    expect(Object.isFrozen(found.written)).toBe(true);
    expect(Object.isFrozen(found.written[0])).toBe(true);
  });

  it('names the waiting entries of runs of the period only, in the order they were queued', () => {
    const queuedBy = (run: string, ts: string): string =>
      write({ ts, runId: run, writeState: 'queued', confirmation: undefined });
    const second = queuedBy(otherRun, '2026-11-10T05:00:09.000Z');
    const first = queuedBy(runId, '2026-11-09T05:00:09.000Z');
    const rejected = queuedBy(runId, '2026-11-09T06:00:09.000Z');
    const ofAnotherPeriod = queuedBy(
      '00000000-0000-4000-8000-0000000000e1',
      '2026-11-02T05:00:09.000Z',
    );
    const ofARunWithoutEnd = queuedBy(
      '00000000-0000-4000-8000-0000000000e2',
      '2026-11-11T05:00:09.000Z',
    );
    const found = findRoutineWrites({
      folder: folderOf({
        [nameOf('2026-11-09', 1)]: [
          second,
          first,
          rejected,
          ofAnotherPeriod,
          ofARunWithoutEnd,
          runEnd(),
          // The last end counts, should a run have two.
          runEnd({ ts: '2026-11-09T04:00:00.000Z', period: '2026-W45' }),
          runEnd({ runId: otherRun, ts: '2026-11-10T05:00:10.000Z' }),
          runEnd({
            runId: '00000000-0000-4000-8000-0000000000e1',
            period: '2026-W45',
          }),
          // An end without a period, as for a run that failed early.
          runEnd({
            runId: '00000000-0000-4000-8000-0000000000e3',
            period: undefined,
            runResult: 'failed',
            outcome: 'error',
            errorCode: 'internal',
          }),
          decision(idIn(rejected), {
            decision: 'rejected',
            writeState: undefined,
            confirmation: undefined,
          }),
        ],
      }),
      routineId,
      period,
    });
    expect(found.undecided).toEqual([idIn(first), idIn(second)]);
    expect(found.written).toEqual([]);
  });

  it('reads from the first day on, and counts what it could not read', () => {
    const opened: string[] = [];
    const found = findRoutineWrites({
      folder: folderOf(
        {
          [nameOf('2026-11-01', 1)]: [
            write({ ts: '2026-11-01T05:00:09.000Z' }),
          ],
          [nameOf('2026-11-08', 1)]: [
            write({ ts: '2026-11-07T23:59:59.000Z' }),
            '{"v":1~',
            'not json',
          ],
          [nameOf('2026-11-09', 1)]: 'unreadable',
          [nameOf('2026-11-09', 2)]: 'gone',
          [nameOf('2026-11-10', 1)]: 'moved',
          [nameOf('2026-11-11', 1)]: [write()],
        },
        opened,
      ),
      routineId,
      period,
      since: '2026-11-08',
    });
    expect(opened).toEqual([
      nameOf('2026-11-08', 1),
      nameOf('2026-11-09', 1),
      nameOf('2026-11-09', 2),
      nameOf('2026-11-10', 1),
    ]);
    expect(found).toMatchObject({
      files: 6,
      read: 1,
      unread: 1,
      moved: true,
      skipped: 2,
      written: [],
    });
  });

  it.each([
    { routineId: 'Weekly Report', period: '2026-W46' },
    { routineId: 'weekly-report', period: 'W46' },
    { routineId: 'weekly-report', period: '2026-W46', since: 'yesterday' },
  ])('refuses %j', (wrong) => {
    expect(() => findRoutineWrites({ folder: folderOf({}), ...wrong })).toThrow(
      TypeError,
    );
  });
});

describe('findRunOfWrite', () => {
  const ofRun = { kind: 'run', run: { runId, routineId: 'weekly-report' } };

  it('names the run of a write of a run, and proves none for a write of a client', () => {
    const own = write();
    const client = write({
      runId: undefined,
      routineId: undefined,
      actor: { kind: 'user', id: 'person-id-1' },
      mode: 'interactive',
      confirmation: 'elicitation',
    });
    const folder = folderOf({ [nameOf('2026-11-09', 1)]: [own, client] });
    const found = findRunOfWrite({ folder, eventId: idIn(own) });
    expect(found).toEqual(ofRun);
    expect(Object.isFrozen(found)).toBe(true);
    const none = findRunOfWrite({ folder, eventId: idIn(client) });
    expect(none).toEqual({ kind: 'none' });
    expect(Object.isFrozen(none)).toBe(true);
    // No line names the write, and every line was read: that proves no
    // run, as the line of a write of a run may be lost.
    expect(findRunOfWrite({ folder, eventId: idOf(999_997) })).toEqual({
      kind: 'unknown',
      reason: 'no_line',
    });
  });

  it('names the run whose line queued the entry an approval wrote, in any order of the files', () => {
    const queued = write({ writeState: 'queued', confirmation: undefined });
    const approved = decision(idIn(queued));
    const folder = folderOf({
      [nameOf('2026-11-09', 0)]: [approved],
      [nameOf('2026-11-09', 1)]: [queued],
    });
    expect(findRunOfWrite({ folder, eventId: idIn(approved) })).toEqual(ofRun);
  });

  it('proves none for an approval of an entry a client queued', () => {
    const queued = write({
      runId: undefined,
      routineId: undefined,
      actor: { kind: 'user', id: 'person-id-1' },
      mode: 'interactive',
      writeState: 'queued',
      confirmation: undefined,
    });
    const approved = decision(idIn(queued));
    const found = findRunOfWrite({
      folder: folderOf({ [nameOf('2026-11-09', 1)]: [queued, approved] }),
      eventId: idIn(approved),
    });
    expect(found).toEqual({ kind: 'none' });
  });

  it('cannot tell for an approval whose queueing line is not in the range', () => {
    const queued = write({
      ts: '2026-11-08T05:00:00.000Z',
      writeState: 'queued',
      confirmation: undefined,
    });
    const approved = decision(idIn(queued));
    const found = findRunOfWrite({
      folder: folderOf({
        [nameOf('2026-11-08', 1)]: [queued],
        [nameOf('2026-11-10', 1)]: [approved],
      }),
      eventId: idIn(approved),
      since: '2026-11-09',
    });
    expect(found).toEqual({ kind: 'unknown', reason: 'queued_missing' });
    expect(Object.isFrozen(found)).toBe(true);
  });

  it('names the run of an undo of a write of a run', () => {
    const undo = event({
      type: 'undo',
      tool: undefined,
      undoes: idOf(999_995),
      actor: { kind: 'operator', id: 'local-stdio' },
      mode: 'operator',
      writeState: 'verified',
      confirmation: 'operator',
    });
    expect(
      findRunOfWrite({
        folder: folderOf({ [nameOf('2026-11-09', 1)]: [undo] }),
        eventId: idIn(undo),
      }),
    ).toEqual(ofRun);
  });

  it('cannot tell when the line is not found while a line or a file could not be read, and finds it despite them', () => {
    const own = write();
    const damaged = write().replaceAll('"verified"', '"bogus"');
    for (const bad of ['not json', `${own.slice(0, 20)}~`, damaged]) {
      const folder = folderOf({ [nameOf('2026-11-09', 1)]: [bad, own] });
      expect(findRunOfWrite({ folder, eventId: idIn(own) })).toEqual(ofRun);
      expect(findRunOfWrite({ folder, eventId: idIn(damaged) })).toEqual({
        kind: 'unknown',
        reason: 'incomplete',
      });
    }
    for (const file of ['unreadable', 'moved'] as const) {
      expect(
        findRunOfWrite({
          folder: folderOf({
            [nameOf('2026-11-09', 1)]: file,
            [nameOf('2026-11-09', 2)]: [own],
          }),
          eventId: idOf(999_994),
        }),
      ).toEqual({ kind: 'unknown', reason: 'incomplete' });
    }
  });

  it('reads only the days from the first on, and a file gone meanwhile hides nothing', () => {
    const old = write({ ts: '2026-11-08T05:00:00.000Z' });
    const opened: string[] = [];
    const folder = folderOf(
      {
        [nameOf('2026-11-08', 1)]: [old],
        [nameOf('2026-11-09', 1)]: [old],
        [nameOf('2026-11-09', 2)]: 'gone',
        'audit-current.jsonl': [],
      },
      opened,
    );
    expect(
      findRunOfWrite({ folder, eventId: idIn(old), since: '2026-11-09' }),
    ).toEqual({ kind: 'unknown', reason: 'no_line' });
    expect(opened).toEqual([
      nameOf('2026-11-09', 1),
      nameOf('2026-11-09', 2),
      'audit-current.jsonl',
    ]);
  });

  it.each([
    { eventId: 'run-alpha' },
    { eventId: runId.toUpperCase() },
    { eventId: runId, since: '2026-13-01' },
  ])('refuses %j', (wrong) => {
    expect(() => findRunOfWrite({ folder: folderOf({}), ...wrong })).toThrow(
      TypeError,
    );
  });
});
