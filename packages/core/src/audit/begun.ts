/**
 * The lines `started` of writes for the readers of the audit (ADR 0029).
 * The core writes the line `started` of a write right before its one send,
 * under the event ID of the line that ends the call. A reader that counts
 * calls or writes counts the line that ends the call, and a line `started`
 * only when no line ends its event: then its process may have ended
 * between the send and the line of its end, and the write may have
 * changed ChurchTools.
 *
 * @packageDocumentation
 */
import type { WriteState } from '@ecclium/mcp-churchtools-plugin-api';

/** What {@link holdBegun} reads of a line. */
interface BegunLine {
  readonly eventId: string;
  readonly writeState?: WriteState | undefined;
}

/** A visitor of lines that holds back the lines `started`. */
export interface BegunFilter<T extends BegunLine> {
  /** Takes the next line. */
  readonly visit: (event: T) => void;
  /** Passes on the lines `started` that no line ended, once all are read. */
  readonly finish: () => void;
}

/**
 * Wraps a visitor of lines: every line goes on at once, except a line
 * `started`, which goes on at the end, and only when no line ended its
 * event, in either order of the files.
 *
 * @param visit - The visitor of the reader.
 * @returns The visitor to read with, and its end.
 * @example
 * ```ts
 * const begun = holdBegun(count);
 * folder.read(name, (line) => begun.visit(parsed(line)));
 * begun.finish();
 * ```
 */
export function holdBegun<T extends BegunLine>(
  visit: (event: T) => void,
): BegunFilter<T> {
  const begun = new Map<string, T>();
  const ended = new Set<string>();
  return Object.freeze({
    visit: (event: T): void => {
      if (event.writeState === 'started') {
        if (!ended.has(event.eventId)) begun.set(event.eventId, event);
        return;
      }
      if (event.writeState !== undefined) {
        ended.add(event.eventId);
        begun.delete(event.eventId);
      }
      visit(event);
    },
    finish: (): void => {
      for (const event of begun.values()) visit(event);
      begun.clear();
    },
  });
}
