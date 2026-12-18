/**
 * The line of `ecclium serve-http` about lines the audit file lost (ADR
 * 0028, ADR 0073). The writer counts them; a look each minute writes one
 * warning with the number since the last one, so that an operator sees a
 * full disk before the end of the process, and the log itself writes at
 * most one such line a minute.
 *
 * @packageDocumentation
 */

/**
 * Builds the look of one minute.
 *
 * @param read - The lines the writer lost since the start.
 * @param warn - Writes the line with the number since the last line.
 * @returns The look, which writes nothing while no new line was lost.
 * @example
 * ```ts
 * const look = lostLinesLook(() => auditFile.counts().failed, (count) =>
 *   logger.warn('audit_lines_lost', { count }),
 * );
 * setInterval(look, 60_000).unref();
 * ```
 */
export function lostLinesLook(
  read: () => number,
  warn: (count: number) => void,
): () => void {
  let reported = 0;
  return () => {
    const lost = read();
    if (lost <= reported) return;
    warn(lost - reported);
    reported = lost;
  };
}
