import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { createLogger, maxLineLength } from '../logger/index.js';
import {
  type AuditFileSystem,
  anchorEventOf,
  openAuditFile,
} from './file-writer.js';
import { type AuditFolder, type AuditLine, openAuditFolder } from './reader.js';
import { createAuditSink } from './sink.js';
import { summarizeAuditFiles } from './summary.js';
import {
  type AuditAnchor,
  type AuditAnchorSet,
  anchorOfLogLine,
  auditFindingKinds,
  createAnchorCollector,
  maxAnchors,
  maxFindings,
  maxLogLineLength,
  verifyAuditFiles,
} from './verify.js';

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const nameOf = (number: number, day = '2026-10-31'): string =>
  `audit-${day}-120000-4242-${String(number)}.jsonl`;

const clock = { now: () => Date.UTC(2026, 9, 31, 15, 0, 0) };

/**
 * The whole lines of a file as the writer chains them: the line it gets,
 * with seq and prevHash before the last brace.
 */
const chain = (name: string, count: number, first = 1): string[] => {
  const lines: string[] = [];
  let previous = sha256(name);
  for (let seq = first; seq < first + count; seq += 1) {
    const line = `{"v":1,"n":${String(seq)},"seq":${String(seq)},"prevHash":"${previous}"}`;
    lines.push(line);
    previous = sha256(line);
  }
  return lines;
};

const anchorOf = (
  name: string,
  lines: readonly string[],
  final = true,
): AuditAnchor => {
  const last = lines.at(-1) ?? '';
  return {
    file: name,
    seq: (JSON.parse(last) as { seq: number }).seq,
    hash: sha256(last),
    final,
  };
};

const isShown = (text: string): boolean => /^[ -~]*$/.test(text);

/** The lines of a text as the reader gives them. */
const linesOf = (text: string): AuditLine[] =>
  text
    .split('\n')
    .slice(0, -1)
    .map((line, index) => ({
      number: index + 1,
      hash: sha256(line),
      text: isShown(line) && line.length <= maxLineLength ? line : undefined,
      tooLong: line.length > maxLineLength,
      piece: line.endsWith('~'),
    }));

/**
 * A folder with files of text, and files whose value is the outcome of
 * reading them: gone, unsafe, unreadable, moved or read without lines.
 */
const folderOf = (
  files: Readonly<Record<string, string>>,
  others = 0,
): AuditFolder => ({
  names: Object.keys(files).sort(),
  others,
  read: (name, onLine) => {
    const file = files[name];
    if (file === undefined) return 'gone';
    if (
      file === 'gone' ||
      file === 'unsafe' ||
      file === 'unreadable' ||
      file === 'moved'
    ) {
      return file;
    }
    if (file === 'read') return 'read';
    for (const line of linesOf(file)) onLine(line);
    return 'read';
  },
});

const textOf = (lines: readonly string[]): string =>
  lines.map((line) => `${line}\n`).join('');

const anchorSet = (
  anchors: readonly AuditAnchor[],
  conflicts: readonly string[] = [],
): AuditAnchorSet => ({
  anchors: new Map(anchors.map((anchor) => [anchor.file, anchor])),
  conflicts,
  dropped: 0,
});

const verify = (
  folder: AuditFolder,
  anchors?: AuditAnchorSet,
  retentionMonths = 12,
) => verifyAuditFiles({ folder, anchors, retentionMonths, clock });

describe('verifyAuditFiles and the chain', () => {
  const name = nameOf(1);
  const lines = chain(name, 5);

  it('finds nothing in a whole chain and counts files and lines', () => {
    const report = verify(folderOf({ [name]: textOf(lines) }, 2));

    expect(report).toEqual({
      files: 1,
      checked: 1,
      unchained: 0,
      lines: 5,
      pieces: 0,
      others: 2,
      vanished: 0,
      anchors: 0,
      anchorsMatched: 0,
      anchorsOpen: 0,
      anchorsExpired: 0,
      findings: [],
      findingsOmitted: 0,
      unreadable: 0,
    });
    expect(Object.isFrozen(report)).toBe(true);
  });

  it('finds a changed line at the link to the next line', () => {
    const changed = [...lines];
    changed[1] = (changed[1] ?? '').replace('"n":2', '"n":9');

    expect(verify(folderOf({ [name]: textOf(changed) })).findings).toEqual([
      { kind: 'chain_link', file: name, line: 3 },
    ]);
  });

  it('finds a removed, an added and a swapped line', () => {
    const removed = lines.filter((_, index) => index !== 2);
    const added = [...lines.slice(0, 2), lines[1] ?? '', ...lines.slice(2)];
    const swapped = [lines[0], lines[2], lines[1], lines[3], lines[4]].map(
      (line) => line ?? '',
    );

    expect(verify(folderOf({ [name]: textOf(removed) })).findings).toEqual([
      { kind: 'chain_link', file: name, line: 3 },
    ]);
    // The added copy of line 2 breaks the link; line 4 links to it again.
    expect(verify(folderOf({ [name]: textOf(added) })).findings).toEqual([
      { kind: 'chain_link', file: name, line: 3 },
    ]);
    expect(verify(folderOf({ [name]: textOf(swapped) })).findings).toEqual([
      { kind: 'chain_link', file: name, line: 2 },
      { kind: 'chain_link', file: name, line: 3 },
      { kind: 'chain_link', file: name, line: 4 },
    ]);
  });

  it('finds a renamed or swapped file at its first line', () => {
    const other = nameOf(2);

    expect(verify(folderOf({ [other]: textOf(lines) })).findings).toEqual([
      { kind: 'chain_name', file: other, line: 1 },
    ]);
  });

  it('finds a seq that does not follow on a whole link', () => {
    const jumped = chain(name, 2);
    const third = `{"v":1,"n":3,"seq":4,"prevHash":"${sha256(jumped[1] ?? '')}"}`;
    const fourth = `{"v":1,"n":4,"seq":5,"prevHash":"${sha256(third)}"}`;

    expect(
      verify(folderOf({ [name]: textOf([...jumped, third, fourth]) })).findings,
    ).toEqual([{ kind: 'chain_seq', file: name, line: 3 }]);
  });

  it('leaves pieces out of the chain', () => {
    const withPieces = [
      'x~',
      lines[0] ?? '',
      '{"v":1,"half~',
      ...lines.slice(1),
    ];

    const report = verify(folderOf({ [name]: textOf(withPieces) }));

    expect(report.findings).toEqual([]);
    expect(report.lines).toBe(5);
    expect(report.pieces).toBe(2);
  });

  it('finds lines of another form and goes on from them', () => {
    const forms = [
      'not json',
      '[1,2]',
      'null',
      '{"v":1,"seq":0,"prevHash":"x"}',
    ];
    for (const form of forms) {
      const first = lines[0] ?? '';
      const second = `{"v":1,"n":2,"seq":3,"prevHash":"${sha256(form)}"}`;
      expect(
        verify(folderOf({ [name]: textOf([first, form, second]) })).findings,
      ).toEqual([{ kind: 'line_form', file: name, line: 2 }]);
    }
  });

  it('finds a chain field of another form in a chained file', () => {
    const first = lines[0] ?? '';
    for (const link of [
      `"seq":0,"prevHash":"${sha256(first)}"`,
      `"seq":"2","prevHash":"${sha256(first)}"`,
      `"seq":1.5,"prevHash":"${sha256(first)}"`,
      `"seq":2,"prevHash":"${sha256(first).toUpperCase()}"`,
      `"seq":2`,
      `"prevHash":"${sha256(first)}"`,
    ]) {
      const second = `{"v":1,${link}}`;
      expect(
        verify(folderOf({ [name]: textOf([first, second]) })).findings,
      ).toEqual([{ kind: 'line_form', file: name, line: 2 }]);
    }
  });

  it('finds bytes outside printable ASCII and a line that is too long', () => {
    const first = lines[0] ?? '';
    const strange = `${first.slice(0, -1)},"x":"ä"}`;
    const long = `{"x":"${'a'.repeat(maxLineLength)}"}`;

    expect(
      verify(folderOf({ [name]: textOf([strange, long]) })).findings,
    ).toEqual([
      { kind: 'line_form', file: name, line: 1 },
      { kind: 'line_too_long', file: name, line: 2 },
    ]);
  });

  // A file of a version before the chain looks the same as a file whose
  // chain fields someone stripped, so only the operator can let it pass.
  it('finds a file without a chain unless it is let through', () => {
    const plain = textOf(['{"v":1,"n":1}', '{"v":1,"n":2}']);
    const folder = folderOf({ [name]: plain });

    const report = verify(folder);
    const allowed = verifyAuditFiles({
      folder,
      retentionMonths: 12,
      clock,
      allowUnchained: true,
    });

    expect(report.unchained).toBe(1);
    expect(report.findings).toEqual([{ kind: 'chain_missing', file: name }]);
    expect(allowed.unchained).toBe(1);
    expect(allowed.findings).toEqual([]);
  });

  it('finds nothing in a file without a whole line', () => {
    expect(verify(folderOf({ [name]: '' })).findings).toEqual([]);
  });

  it('finds a chain in only a part of the lines', () => {
    const first = lines[0] ?? '';
    const mixedAfter = textOf([first, '{"v":1,"n":2}']);
    const mixedBefore = textOf([
      '{"v":1,"n":1}',
      `{"v":1,"seq":2,"prevHash":"${sha256('{"v":1,"n":1}')}"}`,
    ]);

    expect(verify(folderOf({ [name]: mixedAfter })).findings).toEqual([
      { kind: 'chain_mixed', file: name, line: 2 },
    ]);
    expect(verify(folderOf({ [name]: mixedBefore })).findings).toEqual([
      { kind: 'chain_mixed', file: name, line: 2 },
    ]);
  });

  it('decides on the chain at the first line that is an object', () => {
    const first = 'not json';
    const second = `{"v":1,"seq":2,"prevHash":"${sha256(first)}"}`;

    const report = verify(folderOf({ [name]: textOf([first, second]) }));

    expect(report.findings).toEqual([
      { kind: 'line_form', file: name, line: 1 },
    ]);
    expect(report.unchained).toBe(0);
  });

  it('throws without a retention or a clock', () => {
    const folder = folderOf({});
    for (const retentionMonths of [0, 121, 1.5, Number.NaN]) {
      expect(() =>
        verifyAuditFiles({ folder, retentionMonths, clock }),
      ).toThrow(TypeError);
    }
    expect(() =>
      verifyAuditFiles({
        folder,
        retentionMonths: 12,
        clock: {} as typeof clock,
      }),
    ).toThrow(TypeError);
  });
});

describe('verifyAuditFiles and the anchors', () => {
  const name = nameOf(1);
  const lines = chain(name, 4);
  const anchor = anchorOf(name, lines);

  it('matches a file that ends with the line of its anchor', () => {
    const report = verify(
      folderOf({ [name]: textOf(lines) }),
      anchorSet([anchor]),
    );

    expect(report.anchors).toBe(1);
    expect(report.anchorsMatched).toBe(1);
    expect(report.findings).toEqual([]);
  });

  // The anchors a server logs after each write: one for each of the first
  // lines, the anchor of the last line apart (ADR 0028).
  const withEarlier = (count: number): AuditAnchorSet => ({
    ...anchorSet([anchor]),
    earlier: new Map([
      [
        name,
        lines
          .slice(0, count)
          .map((_, index) => anchorOf(name, lines.slice(0, index + 1), false)),
      ],
    ]),
  });

  it('matches a file whose lines fit every anchor after a write', () => {
    const report = verify(folderOf({ [name]: textOf(lines) }), withEarlier(3));

    expect(report).toMatchObject({
      anchors: 1,
      anchorsMatched: 1,
      findings: [],
    });
  });

  it('finds a changed line that an earlier anchor names', () => {
    const changed = [...lines];
    changed[1] = (changed[1] ?? '').replace('"n":2', '"n":9');

    const report = verify(
      folderOf({ [name]: textOf(changed) }),
      withEarlier(3),
    );

    expect(report.findings).toContainEqual({
      kind: 'anchor_mismatch',
      file: name,
    });
    expect(report.anchorsMatched).toBe(0);
  });

  it('finds a file cut before the line of an earlier anchor', () => {
    const report = verify(
      folderOf({ [name]: textOf(lines.slice(0, 2)) }),
      withEarlier(3),
    );

    expect(report.findings).toEqual([{ kind: 'anchor_truncated', file: name }]);
  });

  it('finds a changed last line only with its anchor', () => {
    const changed = [...lines];
    changed[3] = (changed[3] ?? '').replace('"n":4', '"n":7');

    expect(verify(folderOf({ [name]: textOf(changed) })).findings).toEqual([]);
    expect(
      verify(folderOf({ [name]: textOf(changed) }), anchorSet([anchor]))
        .findings,
    ).toEqual([{ kind: 'anchor_mismatch', file: name }]);
  });

  it('finds a file cut before the line of its anchor', () => {
    const cut = `${textOf(lines.slice(0, 3))}${(lines[3] ?? '').slice(0, 20)}`;

    for (const text of [textOf(lines.slice(0, 3)), cut, '']) {
      expect(
        verify(folderOf({ [name]: text }), anchorSet([anchor])).findings,
      ).toEqual([{ kind: 'anchor_truncated', file: name }]);
    }
  });

  it('finds whole lines after the line of its anchor', () => {
    const longer = chain(name, 5);

    expect(
      verify(folderOf({ [name]: textOf(longer) }), anchorSet([anchor]))
        .findings,
    ).toEqual([{ kind: 'anchor_extended', file: name }]);
  });

  it('lets a file go on after its last anchor only when no closing anchor ends it (ADR 0028)', () => {
    // The server still runs or ended without closing the file: the anchor
    // after its last write is the last one, and lines may follow.
    const longer = chain(name, 6);
    const open = anchorOf(name, lines, false);

    const report = verify(
      folderOf({ [name]: textOf(longer) }),
      anchorSet([open]),
    );

    expect(report).toMatchObject({
      anchors: 1,
      anchorsMatched: 1,
      anchorsOpen: 1,
      findings: [],
    });
    // The counter-check: the same file against a closing anchor.
    expect(
      verify(folderOf({ [name]: textOf(longer) }), anchorSet([anchor])),
    ).toMatchObject({
      anchorsMatched: 0,
      anchorsOpen: 0,
      findings: [{ kind: 'anchor_extended', file: name }],
    });
  });

  it('finds a changed or missing line of an anchor after a write also in an open file', () => {
    const open = anchorOf(name, lines, false);
    const changed = [...lines];
    changed[3] = (changed[3] ?? '').replace('"n":4', '"n":7');

    expect(
      verify(folderOf({ [name]: textOf(changed) }), anchorSet([open])).findings,
    ).toEqual([{ kind: 'anchor_mismatch', file: name }]);
    expect(
      verify(
        folderOf({ [name]: textOf(lines.slice(0, 3)) }),
        anchorSet([open]),
      ),
    ).toMatchObject({
      anchorsOpen: 0,
      findings: [{ kind: 'anchor_truncated', file: name }],
    });
  });

  it('finds a file whose lines carry other numbers or no chain', () => {
    const renumbered = chain(name, 5, 2).slice(0, 4);
    const plain = textOf(['{"v":1,"n":1}', '{"v":1,"n":2}']);
    const broken = textOf(['not json']);

    for (const text of [textOf(renumbered), plain, broken]) {
      const report = verify(folderOf({ [name]: text }), anchorSet([anchor]));
      expect(report.findings).toContainEqual({
        kind: 'anchor_mismatch',
        file: name,
      });
    }
  });

  it('finds the anchor of a missing file within its retention', () => {
    const recent = nameOf(1, '2026-10-01');
    const old = nameOf(1, '2025-10-30');
    const impossible = 'audit-2026-02-30-120000-4242-1.jsonl';
    const report = verify(
      folderOf({}),
      anchorSet([
        { ...anchor, file: recent },
        { ...anchor, file: old },
        { ...anchor, file: impossible },
      ]),
    );

    expect(report.anchorsExpired).toBe(1);
    expect(report.findings).toEqual([
      { kind: 'file_missing', file: impossible },
      { kind: 'file_missing', file: recent },
    ]);
  });

  it('counts the anchor of a file past a short retention as expired', () => {
    const lastMonth = nameOf(1, '2026-09-30');

    expect(
      verify(folderOf({}), anchorSet([{ ...anchor, file: lastMonth }]), 1)
        .anchorsExpired,
    ).toBe(1);
  });

  it('finds every missing file when the clock fails', () => {
    const old = nameOf(1, '2020-01-01');
    const report = verifyAuditFiles({
      folder: folderOf({}),
      anchors: anchorSet([{ ...anchor, file: old }]),
      retentionMonths: 12,
      clock: {
        now: () => {
          throw new Error('clock');
        },
      },
    });

    expect(report.findings).toEqual([{ kind: 'file_missing', file: old }]);
  });

  it('reports a conflict of anchors and compares no anchor for it', () => {
    const report = verify(
      folderOf({ [name]: textOf(lines) }),
      anchorSet([], [name]),
    );

    expect(report.findings).toEqual([{ kind: 'anchor_conflict', file: name }]);
    expect(report.anchorsMatched).toBe(0);
  });
});

describe('verifyAuditFiles and files it cannot read', () => {
  const lines = chain(nameOf(1), 2);

  it('tells each outcome apart', () => {
    const report = verify(
      folderOf({
        [nameOf(1)]: textOf(lines),
        [nameOf(2)]: 'gone',
        [nameOf(3)]: 'unsafe',
        [nameOf(4)]: 'unreadable',
        [nameOf(5)]: 'gone',
      }),
      anchorSet([
        { file: nameOf(2), seq: 1, hash: sha256('x'), final: true },
        { file: nameOf(3), seq: 1, hash: sha256('x'), final: true },
        { file: nameOf(4), seq: 1, hash: sha256('x'), final: true },
        {
          file: nameOf(1, '2020-01-01'),
          seq: 1,
          hash: sha256('x'),
          final: true,
        },
      ]),
    );

    expect(report.checked).toBe(1);
    expect(report.vanished).toBe(2);
    expect(report.unreadable).toBe(1);
    expect(report.anchorsExpired).toBe(1);
    expect(report.findings).toEqual([
      { kind: 'file_missing', file: nameOf(2) },
      { kind: 'file_unsafe', file: nameOf(3) },
      { kind: 'file_unreadable', file: nameOf(4) },
    ]);
  });

  it('counts an expired file that went during the check', () => {
    const old = nameOf(1, '2020-01-01');

    const report = verify(
      folderOf({ [old]: 'gone' }),
      anchorSet([{ file: old, seq: 1, hash: sha256('x'), final: true }]),
    );

    expect(report.anchorsExpired).toBe(1);
    expect(report.findings).toEqual([]);
  });

  it('stops when the folder moves and judges no missing file then', () => {
    const report = verify(
      folderOf({ [nameOf(1)]: 'moved', [nameOf(2)]: textOf(lines) }),
      anchorSet([{ file: nameOf(3), seq: 1, hash: sha256('x'), final: true }]),
    );

    expect(report.checked).toBe(0);
    expect(report.findings).toEqual([
      { kind: 'folder_moved', file: nameOf(1) },
    ]);
  });

  it('lists the first findings and counts the others', () => {
    const name = nameOf(1);
    const broken = Array.from({ length: maxFindings + 50 }, () => 'x');

    const report = verify(
      folderOf({ [name]: textOf(broken), [nameOf(2)]: 'unreadable' }),
    );

    expect(report.findings).toHaveLength(maxFindings);
    expect(report.findingsOmitted).toBe(51);
    // An unreadable file beyond the list still counts as one.
    expect(report.unreadable).toBe(1);
    expect(Object.isFrozen(report.findings[0])).toBe(true);
  });

  it('checks an empty file and a file read without lines', () => {
    const report = verify(folderOf({ [nameOf(1)]: '', [nameOf(2)]: 'read' }));

    expect(report.checked).toBe(2);
    expect(report.unchained).toBe(0);
    expect(report.findings).toEqual([]);
  });

  it('knows its kinds of finding', () => {
    expect(auditFindingKinds).toHaveLength(15);
    expect(Object.isFrozen(auditFindingKinds)).toBe(true);
  });
});

describe('anchorOfLogLine', () => {
  const file = nameOf(1);
  const hash = sha256('x');
  const line = `{"ts":"2026-10-31T12:00:00.000Z","level":"info","event":"audit_chain_anchor","file":"${file}","seq":3,"hash":"${hash}"}`;

  it('reads an anchor, also after a prefix and before trailing text', () => {
    for (const text of [
      line,
      `2026-10-31T12:00:00.000Z [ecclium] [error] ${line}`,
      `${line}\r`,
      `prefix ${line} suffix`,
    ]) {
      expect(anchorOfLogLine(text)).toEqual({
        file,
        seq: 3,
        hash,
        final: true,
      });
    }
    expect(Object.isFrozen(anchorOfLogLine(line))).toBe(true);
  });

  it('reads the anchor after a write as one that is not final', () => {
    expect(
      anchorOfLogLine(
        line.replace('audit_chain_anchor', 'audit_chain_write_anchor'),
      ),
    ).toEqual({ file, seq: 3, hash, final: false });
    expect(anchorEventOf({ final: true })).toBe('audit_chain_anchor');
    expect(anchorEventOf({ final: false })).toBe('audit_chain_write_anchor');
  });

  it('skips every other line', () => {
    for (const text of [
      '',
      'no json',
      '{"ts":"2026-10-31T12:00:00.000Z"',
      line.replace('audit_chain_anchor', 'audit_file_closed'),
      line.replace('audit_chain_anchor', 'audit_chain_anchors'),
      line.replace(file, 'audit-2026-10-31.jsonl'),
      line.replace('"seq":3', '"seq":0'),
      line.replace('"seq":3', '"seq":"3"'),
      line.replace(hash, hash.toUpperCase()),
      line.replace('"ts":', '"tz":'),
      JSON.stringify({ message: line }),
      line.slice(0, -1),
      `{"ts":"x"} ${'x'.repeat(maxLogLineLength)}`,
      42 as unknown as string,
    ]) {
      expect(anchorOfLogLine(text)).toBeUndefined();
    }
  });
});

describe('createAnchorCollector', () => {
  // An anchor after a write, or with `closing` the closing anchor.
  const lineOf = (
    file: string,
    seq: number,
    hash: string,
    closing = false,
  ): string =>
    `{"ts":"2026-10-31T12:00:00.000Z","level":"info","event":"${closing ? 'audit_chain_anchor' : 'audit_chain_write_anchor'}","file":"${file}","seq":${String(seq)},"hash":"${hash}"}`;

  it('takes each anchor once and sets aside files with two for one seq', () => {
    const collector = createAnchorCollector();

    expect(collector.add(lineOf(nameOf(1), 2, sha256('a')))).toBe(true);
    expect(collector.add(lineOf(nameOf(1), 2, sha256('a')))).toBe(true);
    expect(collector.add('{"ts":"x","event":"other"}')).toBe(false);
    collector.add(lineOf(nameOf(3), 1, sha256('a')));
    collector.add(lineOf(nameOf(3), 1, sha256('b')));
    collector.add(lineOf(nameOf(3), 1, sha256('c')));
    collector.add(lineOf(nameOf(3), 2, sha256('d')));

    const result = collector.result();
    expect([...result.anchors.keys()]).toEqual([nameOf(1)]);
    expect(result.earlier?.size).toBe(0);
    expect(result.conflicts).toEqual([nameOf(3)]);
    expect(result.dropped).toBe(0);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('keeps every anchor of a file, one after each write, the last apart (ADR 0028)', () => {
    const collector = createAnchorCollector();
    // Out of order, as two logs given one after the other may hold them.
    collector.add(lineOf(nameOf(2), 5, sha256('e'), true));
    collector.add(lineOf(nameOf(2), 2, sha256('b')));
    collector.add(lineOf(nameOf(2), 3, sha256('c')));
    collector.add(lineOf(nameOf(2), 3, sha256('c')));

    const result = collector.result();
    expect(result.anchors.get(nameOf(2))).toEqual({
      file: nameOf(2),
      seq: 5,
      hash: sha256('e'),
      final: true,
    });
    expect(result.earlier?.get(nameOf(2))).toEqual([
      { file: nameOf(2), seq: 2, hash: sha256('b'), final: false },
      { file: nameOf(2), seq: 3, hash: sha256('c'), final: false },
    ]);
    expect(result.conflicts).toEqual([]);
  });

  it('takes the anchor after a write and the closing anchor of one line as one closing anchor', () => {
    const collector = createAnchorCollector();
    collector.add(lineOf(nameOf(1), 4, sha256('d')));
    collector.add(lineOf(nameOf(1), 4, sha256('d'), true));
    collector.add(lineOf(nameOf(2), 4, sha256('d'), true));
    collector.add(lineOf(nameOf(2), 4, sha256('d')));

    const result = collector.result();
    for (const file of [nameOf(1), nameOf(2)]) {
      expect(result.anchors.get(file)).toEqual({
        file,
        seq: 4,
        hash: sha256('d'),
        final: true,
      });
    }
    expect(result.conflicts).toEqual([]);
  });

  it('sets aside a file with two closing anchors or with an anchor after the closing one (ADR 0028)', () => {
    const collector = createAnchorCollector();
    // Lines added to a closed file and an anchor for them added to a copy
    // of the log: each way it was closed, the later anchor conflicts.
    collector.add(lineOf(nameOf(1), 3, sha256('c'), true));
    collector.add(lineOf(nameOf(1), 5, sha256('e'), true));
    collector.add(lineOf(nameOf(2), 3, sha256('c'), true));
    collector.add(lineOf(nameOf(2), 4, sha256('d')));
    // The same in the other order, as another copy of the log may give it.
    collector.add(lineOf(nameOf(4), 4, sha256('d')));
    collector.add(lineOf(nameOf(4), 3, sha256('c'), true));
    // The counter-check: anchors after writes before the closing one.
    collector.add(lineOf(nameOf(3), 3, sha256('c')));
    collector.add(lineOf(nameOf(3), 4, sha256('d'), true));

    const result = collector.result();
    expect(result.conflicts).toEqual([nameOf(1), nameOf(2), nameOf(4)]);
    expect([...result.anchors.keys()]).toEqual([nameOf(3)]);
    expect(result.anchors.get(nameOf(3))?.final).toBe(true);
  });

  it('counts the anchors beyond the most it keeps in all', () => {
    const collector = createAnchorCollector({ files: 10, entries: 3 });
    for (let seq = 1; seq <= 5; seq += 1) {
      collector.add(lineOf(nameOf(1), seq, sha256(String(seq))));
    }
    // A known anchor again is no new one and drops nothing.
    collector.add(lineOf(nameOf(1), 1, sha256('1')));

    collector.add(lineOf(nameOf(2), 1, sha256('1')));

    const result = collector.result();
    // The first file lost its later anchors, so none of its anchors count:
    // the third would pass for its last and report its later lines.
    expect(result.anchors.has(nameOf(1))).toBe(false);
    expect(result.earlier?.has(nameOf(1))).toBe(false);
    expect(result.anchors.has(nameOf(2))).toBe(false);
    expect(result.dropped).toBe(3);
  });

  it('keeps the anchors of a file that lost none to the limits', () => {
    const collector = createAnchorCollector({ files: 1, entries: 10 });
    collector.add(lineOf(nameOf(1), 1, sha256('1')));
    collector.add(lineOf(nameOf(1), 2, sha256('2')));
    collector.add(lineOf(nameOf(2), 1, sha256('1')));

    const result = collector.result();
    expect(result.anchors.get(nameOf(1))?.seq).toBe(2);
    expect(result.anchors.has(nameOf(2))).toBe(false);
    expect(result.dropped).toBe(1);
  });

  it('counts the anchors beyond the most files it keeps', () => {
    const collector = createAnchorCollector();
    const hash = sha256('a');
    for (let number = 1; number <= maxAnchors + 2; number += 1) {
      collector.add(lineOf(nameOf(number), 1, hash));
    }

    const result = collector.result();
    expect(result.anchors.size).toBe(maxAnchors);
    expect(result.dropped).toBe(2);
  }, 120_000);
});

describe('verifyAuditFiles with the writer and the reader', () => {
  const base = mkdtempSync(join(tmpdir(), 'ecclium-audit-verify-'));
  const stateDir = join(base, 'state');
  mkdirSync(stateDir, { mode: 0o700 });
  chmodSync(stateDir, 0o700);

  afterAll(() => {
    rmSync(base, { recursive: true, force: true });
  });

  // The files and the anchor as the server writes them: the writer of the
  // audit file and the logger with anchors.
  const write = (
    pid: number,
    folder = stateDir,
    fs?: AuditFileSystem,
  ): string[] => {
    const log: string[] = [];
    const logger = createLogger({
      writer: { write: (line) => log.push(line) > 0 },
      clock,
      minLevel: 'info',
      anchors: true,
    });
    const opened = openAuditFile({
      stateDir: folder,
      clock,
      pid,
      retentionMonths: 12,
      ...(fs === undefined ? {} : { fs }),
    });
    if (!opened.ok) throw new Error(opened.code);
    opened.writer.attach({
      anchor: (anchor) => {
        const { file, seq, hash } = anchor;
        logger.info(anchorEventOf(anchor), { file, seq, hash });
      },
      swept: () => undefined,
    });
    for (let index = 1; index <= 3; index += 1) {
      opened.writer.write(`{"v":1,"pid":${String(pid)},"n":${String(index)}}`);
    }
    opened.writer.close();
    return log;
  };

  it('finds nothing in the files of two processes with their anchors', () => {
    const log = [...write(101), ...write(102)];
    const collector = createAnchorCollector();
    for (const line of log) collector.add(line);
    const opened = openAuditFolder({ stateDir });
    if (!opened.ok) throw new Error(opened.code);

    const report = verifyAuditFiles({
      folder: opened.folder,
      anchors: collector.result(),
      retentionMonths: 12,
      clock,
    });

    expect(report).toMatchObject({
      files: 2,
      checked: 2,
      lines: 6,
      anchors: 2,
      anchorsMatched: 2,
      findings: [],
    });
  });

  it('finds a changed byte and a forged anchor in these files', () => {
    const opened = openAuditFolder({ stateDir });
    if (!opened.ok) throw new Error(opened.code);
    const [first = '', second = ''] = opened.folder.names;
    const path = join(stateDir, 'audit', first);
    const text = readFileSync(path, 'latin1');
    writeFileSync(path, text.replace('"n":2', '"n":5'), 'latin1');
    const collector = createAnchorCollector();
    collector.add(
      `{"ts":"2026-10-31T15:00:00.000Z","level":"info","event":"audit_chain_anchor","file":"${second}","seq":3,"hash":"${sha256('forged')}"}`,
    );

    const report = verifyAuditFiles({
      folder: opened.folder,
      anchors: collector.result(),
      retentionMonths: 12,
      clock,
    });

    expect(report.findings).toEqual([
      { kind: 'chain_link', file: first, line: 3 },
      { kind: 'anchor_mismatch', file: second },
    ]);
  });

  it('finds nothing in a file with a write and its undo, as the sink records them (ADR 0031)', () => {
    const folder = join(base, 'undo');
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    const log: string[] = [];
    const logger = createLogger({
      writer: { write: (line) => log.push(line) > 0 },
      clock,
      minLevel: 'info',
      anchors: true,
    });
    const opened = openAuditFile({
      stateDir: folder,
      clock,
      pid: 401,
      retentionMonths: 12,
    });
    if (!opened.ok) throw new Error(opened.code);
    opened.writer.attach({
      anchor: (anchor) => {
        const { file, seq, hash } = anchor;
        logger.info(anchorEventOf(anchor), { file, seq, hash });
      },
      swept: () => undefined,
    });
    const writeId = 'a1b2c3d4-0000-4000-8000-000000000001';
    const sink = createAuditSink({
      writer: { write: () => true },
      file: opened.writer,
      clock,
      isKnownTool: (name) => name === 'ct_wiki_page_update',
    });
    const shared = {
      tenantId: 'demo-tenant',
      outcome: 'ok',
      writeState: 'verified',
      objectRefs: ['wiki_category:12', 'wiki_page:34'],
      durationMs: 30,
    } as const;
    expect(
      sink.record(
        {
          ...shared,
          type: 'tool_call',
          actor: { kind: 'user', id: 'stdio:local-stdio' },
          mode: 'interactive',
          tool: 'ct_wiki_page_update',
          confirmation: 'elicitation',
        },
        writeId,
      ),
    ).toBe(true);
    expect(
      sink.record(
        {
          ...shared,
          type: 'undo',
          undoes: writeId,
          actor: { kind: 'operator', id: 'stdio:local-stdio' },
          mode: 'operator',
          confirmation: 'operator',
        },
        'a1b2c3d4-0000-4000-8000-000000000002',
      ),
    ).toBe(true);
    sink.anchor?.();
    opened.writer.close();
    const collector = createAnchorCollector();
    for (const line of log) collector.add(line);
    const folderRead = openAuditFolder({ stateDir: folder });
    if (!folderRead.ok) throw new Error(folderRead.code);

    const report = verifyAuditFiles({
      folder: folderRead.folder,
      anchors: collector.result(),
      retentionMonths: 12,
      clock,
    });

    expect(report).toMatchObject({
      checked: 1,
      lines: 2,
      anchorsMatched: 1,
      findings: [],
    });
    const summary = summarizeAuditFiles({ folder: folderRead.folder });
    expect(summary.skipped).toBe(0);
    expect(summary.rows.map((row) => [row.type, row.tool, row.ok])).toEqual([
      ['tool_call', 'ct_wiki_page_update', 1],
      ['undo', undefined, 1],
    ]);
  });

  it('finds nothing in a file with an anchor after every write (ADR 0028)', () => {
    const folder = join(base, 'anchors');
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    const log: string[] = [];
    const logger = createLogger({
      writer: { write: (line) => log.push(line) > 0 },
      clock,
      minLevel: 'info',
      anchors: true,
    });
    const opened = openAuditFile({
      stateDir: folder,
      clock,
      pid: 501,
      retentionMonths: 12,
    });
    if (!opened.ok) throw new Error(opened.code);
    opened.writer.attach({
      anchor: (anchor) => {
        const { file, seq, hash } = anchor;
        logger.info(anchorEventOf(anchor), { file, seq, hash });
      },
      swept: () => undefined,
    });
    for (let index = 1; index <= 3; index += 1) {
      opened.writer.write(`{"v":1,"pid":501,"n":${String(index)}}`);
      opened.writer.anchor();
    }
    opened.writer.write('{"v":1,"pid":501,"n":4}');
    opened.writer.close();
    const collector = createAnchorCollector();
    for (const line of log) collector.add(line);
    const folderRead = openAuditFolder({ stateDir: folder });
    if (!folderRead.ok) throw new Error(folderRead.code);

    const report = verifyAuditFiles({
      folder: folderRead.folder,
      anchors: collector.result(),
      retentionMonths: 12,
      clock,
    });

    expect(
      collector.result().earlier?.get(folderRead.folder.names[0] ?? ''),
    ).toHaveLength(3);
    expect(report).toMatchObject({
      checked: 1,
      lines: 4,
      anchors: 1,
      anchorsMatched: 1,
      findings: [],
    });
  });

  it('counts a file left open after a write as open, and finds a line added after its closing anchor (ADR 0028)', () => {
    const folder = join(base, 'open');
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    const log: string[] = [];
    const logger = createLogger({
      writer: { write: (line) => log.push(line) > 0 },
      clock,
      minLevel: 'info',
      anchors: true,
    });
    const opened = openAuditFile({
      stateDir: folder,
      clock,
      pid: 601,
      retentionMonths: 12,
    });
    if (!opened.ok) throw new Error(opened.code);
    opened.writer.attach({
      anchor: (anchor) => {
        const { file, seq, hash } = anchor;
        logger.info(anchorEventOf(anchor), { file, seq, hash });
      },
      swept: () => undefined,
    });
    // A write with its anchor, then a read: the server still runs, or it
    // ended here without closing the file.
    opened.writer.write('{"v":1,"pid":601,"n":1}');
    opened.writer.anchor();
    opened.writer.write('{"v":1,"pid":601,"n":2}');
    const check = (lines: readonly string[]) => {
      const collector = createAnchorCollector();
      for (const line of lines) collector.add(line);
      const folderRead = openAuditFolder({ stateDir: folder });
      if (!folderRead.ok) throw new Error(folderRead.code);
      return verifyAuditFiles({
        folder: folderRead.folder,
        anchors: collector.result(),
        retentionMonths: 12,
        clock,
      });
    };

    expect(check(log)).toMatchObject({
      lines: 2,
      anchorsMatched: 1,
      anchorsOpen: 1,
      findings: [],
    });

    opened.writer.close();
    expect(check(log)).toMatchObject({
      anchorsMatched: 1,
      anchorsOpen: 0,
      findings: [],
    });
    // A line added after the closing anchor, and an anchor for it in a
    // copy of the log.
    const name = readdirSync(join(folder, 'audit'))[0] ?? '';
    const path = join(folder, 'audit', name);
    const text = readFileSync(path, 'latin1');
    const last = text.trimEnd().split('\n').at(-1) ?? '';
    const added = `{"v":1,"pid":601,"n":3,"seq":3,"prevHash":"${sha256(last)}"}`;
    writeFileSync(path, `${text}${added}\n`, 'latin1');
    const forged = `{"ts":"2026-10-31T15:00:00.000Z","level":"info","event":"audit_chain_write_anchor","file":"${name}","seq":3,"hash":"${sha256(added)}"}`;

    expect(check(log).findings).toEqual([
      { kind: 'anchor_extended', file: name },
    ]);
    expect(check([...log, forged]).findings).toEqual([
      { kind: 'anchor_conflict', file: name },
    ]);
  });

  it('finds nothing in a file with a piece and a repeated seq, as the writer leaves them', () => {
    // The second line reaches the disk only in half, then the disk fails:
    // the writer leaves the piece, closes it with ~ before the third line
    // and gives the third line the seq of the lost one (ADR 0028).
    const folder = join(base, 'pieces');
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    let failure: 'waiting' | 'half' | 'done' = 'waiting';
    const decoder = new TextDecoder();
    const fs: AuditFileSystem = {
      mkdirSync: (path, mode) => {
        mkdirSync(path, { mode });
      },
      openSync: (path, flags, mode) => openSync(path, flags, mode),
      fstatSync,
      lstatSync,
      writeSync: (fd, buffer, offset, length) => {
        const text = decoder.decode(buffer.subarray(offset, offset + length));
        if (failure === 'waiting' && text.includes('"n":2')) {
          failure = 'half';
          return writeSync(fd, buffer, offset, Math.floor(length / 2));
        }
        if (failure === 'half') {
          failure = 'done';
          throw Object.assign(new Error('EIO: write'), { code: 'EIO' });
        }
        return writeSync(fd, buffer, offset, length);
      },
      closeSync,
      fsyncSync,
      readdirSync: (path) => readdirSync(path),
      unlinkSync,
      getuid: () => process.getuid?.(),
      constants,
    };
    const collector = createAnchorCollector();
    for (const line of write(301, folder, fs)) collector.add(line);
    const opened = openAuditFolder({ stateDir: folder });
    if (!opened.ok) throw new Error(opened.code);

    const report = verifyAuditFiles({
      folder: opened.folder,
      anchors: collector.result(),
      retentionMonths: 12,
      clock,
    });

    expect(failure).toBe('done');
    expect(report).toMatchObject({
      checked: 1,
      lines: 2,
      pieces: 1,
      anchorsMatched: 1,
      findings: [],
    });
  });
});
