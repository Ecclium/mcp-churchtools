/**
 * The names in the results of the list tools, as `ecclium policy init`
 * reads them (ADR 0024, ADR 0032), and the session in which it reads them:
 * its own audit file, whose anchor goes to the log when it closes.
 *
 * A name stands in the data envelope that the pipeline puts around every
 * text of the tenant. The command takes it out and notes whether the
 * redaction changed it, by removing hidden characters or, in the level
 * strict, by masking a part: such a name is not the one ChurchTools
 * compares, so a proposal never takes it as a match.
 *
 * @packageDocumentation
 */
import {
  type EccliumConfig,
  freeTextMarkers,
} from '@ecclium/mcp-churchtools-core';
import {
  anchorEventOf,
  type AuditFileWriter,
  createLogger,
  createStderrWriter,
  openAuditFile,
  prepareQuotaFolder,
  type StderrLineWriter,
  systemClock,
} from '@ecclium/mcp-churchtools-core/composition';
import type { Clock } from '@ecclium/mcp-churchtools-plugin-api';

import { type ExitCode, exitCodes } from '../exit-codes.js';
import {
  auditAnchorText,
  auditFileText,
  quotaFolderText,
} from '../messages/index.js';
import type { Output } from '../output/index.js';
import type { WriteSyncFn } from '../send.js';

// The data envelope around a name, and the note of the redaction after a
// text it removed hidden characters from.
const envelope = /^<<data-([0-9a-f]{16})>>([\s\S]*)<<\/data-\1>>$/;
const hiddenNote = / \[ecclium: \d+ hidden characters removed\]$/;
const maskMarkers: readonly string[] = Object.freeze(
  Object.values(freeTextMarkers),
);

/** A name as the command line takes it from a result. */
export interface Name {
  readonly text: string;
  /**
   * Whether the redaction changed it: hidden characters removed, or in
   * the level strict a part masked (ADR 0069).
   */
  readonly changed: boolean;
}

/**
 * Takes a name out of its data envelope.
 *
 * @param value - A value of a result.
 * @returns The name, or undefined for a value that is no name in an
 *   envelope.
 * @example
 * ```ts
 * nameOf(entry['name'])?.text;
 * ```
 */
export const nameOf = (value: unknown): Name | undefined => {
  if (typeof value !== 'string') return undefined;
  const match = envelope.exec(value);
  const text = match?.[2];
  if (text === undefined) return undefined;
  return {
    text,
    changed:
      hiddenNote.test(text) ||
      maskMarkers.some((marker) => text.includes(marker)),
  };
};

/**
 * Whether a value is a plain object, read field by field afterwards.
 *
 * @param value - Any value.
 * @returns Whether it is an object that is no array.
 * @example
 * ```ts
 * if (isRecord(data)) read(data['more']);
 * ```
 */
export const isRecord = (
  value: unknown,
): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One page of a list, as a tool gives it. */
export interface ListPage<T> {
  readonly entries: readonly T[];
  readonly more: boolean;
}

/**
 * Reads one page of the result of a list tool, field by field, with the
 * list under its name; a result of another form gives undefined, and the
 * command writes no proposal then.
 *
 * @param data - The data of the result.
 * @param field - The name of the list, such as `categories`.
 * @param entryOf - Reads one entry, or gives undefined for one of another
 *   form.
 * @returns The page, or undefined.
 * @example
 * ```ts
 * const page = listPageOf(outcome.data, 'categories', categoryOf);
 * ```
 */
export const listPageOf = <T>(
  data: unknown,
  field: string,
  entryOf: (entry: Readonly<Record<string, unknown>>) => T | undefined,
): ListPage<T> | undefined => {
  if (!isRecord(data) || typeof data['more'] !== 'boolean') return undefined;
  const list = data[field];
  if (!Array.isArray(list)) return undefined;
  const entries: T[] = [];
  for (const entry of list as readonly unknown[]) {
    const read = isRecord(entry) ? entryOf(entry) : undefined;
    if (read === undefined) return undefined;
    entries.push(read);
  }
  return { entries, more: data['more'] };
};

/** A category, a calendar or a resource of a list, with its ID. */
export interface NamedEntry {
  readonly id: number;
  readonly name: Name;
}

/**
 * Reads an entry with an ID and a name, as the lists of categories,
 * calendars and resources give it.
 *
 * @param entry - The entry of the list.
 * @returns The ID with the name, or undefined for an entry of another
 *   form.
 * @example
 * ```ts
 * listPageOf(outcome.data, 'categories', namedEntryOf);
 * ```
 */
export const namedEntryOf = (
  entry: Readonly<Record<string, unknown>>,
): NamedEntry | undefined => {
  const id = entry['id'];
  const name = nameOf(entry['name']);
  return typeof id === 'number' && Number.isSafeInteger(id) && name
    ? { id, name }
    : undefined;
};

/** What a reading of the command has open while it asks ChurchTools. */
export interface Reading {
  readonly auditFile: AuditFileWriter;
  readonly writer: StderrLineWriter;
  readonly clock: Clock;
}

/** The result of a reading, or the exit code after a text on stderr. */
export type ReadingResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ExitCode };

// The highest count a log line takes.
const maxCount = 1_000_000;

// Whether a log line is a warning or an error, which a person reading the
// command needs at once.
const isUrgent = (line: string): boolean => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return false;
  }
  if (!isRecord(parsed)) return false;
  const level = parsed['level'];
  return level === 'warn' || level === 'error';
};

/**
 * Runs a reading with an audit file of its own, as the server would: the
 * folder of the counters prepared, the anchor of the chain on the log when
 * the file closes, and before it the count of lines the file lost
 * (ADR 0028).
 *
 * @param config - The checked configuration.
 * @param stateDir - The folder of state.
 * @param options - The output and the replacement of `writeSync`.
 * @param options.output - Where the texts of a problem go.
 * @param options.writeSync - Replaces `writeSync` of the stderr writer,
 *   for tests.
 * @param options.holdClosing - Takes what shows the closing lines of the
 *   audit file, for a command that asks more after the reading and shows
 *   them at its end; without it they come when the reading ends.
 * @param read - What the reading does with the file and the writer.
 * @returns What it gave, or 78 after a text on stderr when the audit file
 *   or the folder of the counters cannot be used.
 * @example
 * ```ts
 * const read = await withReading(config, stateDir, options, (reading) => ask(reading));
 * ```
 */
export const withReading = async <T>(
  config: EccliumConfig,
  stateDir: string,
  options: {
    readonly output: Output;
    readonly writeSync?: WriteSyncFn | undefined;
    readonly holdClosing?: ((show: () => void) => void) | undefined;
  },
  read: (reading: Reading) => Promise<ReadingResult<T>>,
): Promise<ReadingResult<T>> => {
  const { output } = options;
  const clock = systemClock;
  const opened = openAuditFile({
    stateDir,
    clock,
    pid: process.pid,
    retentionMonths: config.auditRetentionMonths,
  });
  if (!opened.ok) {
    output.stderr(auditFileText(opened.code));
    return { ok: false, code: exitCodes.invalidConfig };
  }
  const auditFile = opened.writer;
  let closing = (): void => undefined;
  let showClosing = (): void => undefined;
  let lost = 0;
  try {
    const prepared = prepareQuotaFolder(stateDir);
    if (!prepared.ok) {
      output.stderr(quotaFolderText(prepared.code));
      return { ok: false, code: exitCodes.invalidConfig };
    }
    const stderr = createStderrWriter(
      options.writeSync === undefined ? {} : { writeSync: options.writeSync },
    );
    // A person reads the command in a terminal, and JSON between its texts
    // only gets in the way (ADR 0080). The copies of the audit lines stand
    // whole in the audit file, so of the lines of the reading only
    // warnings and errors come at once. The closing lines of the file, the
    // anchor that `audit verify` takes from a log (ADR 0028), come at the
    // end, behind a line that says what they are.
    const writer: StderrLineWriter = {
      write: (line) => (isUrgent(line) ? stderr.write(line) : true),
      stats: () => stderr.stats(),
    };
    const closingLines: string[] = [];
    const held = {
      write: (line: string): boolean => {
        closingLines.push(line);
        return true;
      },
    };
    const processLogger = createLogger({
      writer: held,
      clock,
      minLevel: 'info',
    });
    closing = () => {
      lost = Math.min(auditFile.counts().failed, maxCount);
      processLogger.info('audit_file_closed', { count: lost });
    };
    const anchorLogger = createLogger({
      writer: held,
      clock,
      minLevel: 'info',
      anchors: true,
    });
    showClosing = () => {
      const anchored = closingLines.some((line) =>
        line.includes('"event":"audit_chain_'),
      );
      // A file without a line has no anchor; it counts only when lines
      // were lost.
      if (!anchored && lost === 0) return;
      output.stderr(auditAnchorText);
      for (const line of closingLines) stderr.write(line);
    };
    auditFile.attach({
      anchor: (anchor) => {
        const { file, seq, hash } = anchor;
        anchorLogger.info(anchorEventOf(anchor), { file, seq, hash });
      },
      swept: () => undefined,
    });
    return await read({ auditFile, writer, clock });
  } finally {
    closing();
    auditFile.close();
    if (options.holdClosing === undefined) showClosing();
    else options.holdClosing(showClosing);
  }
};
