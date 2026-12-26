/**
 * The German texts of `ecclium audit verify` and `ecclium audit show`
 * (ADR 0028). They name files by their name, never by a path, and IDs of
 * objects only when the operator asks for one with `--object`. Every line
 * passes the rule of the output for a terminal.
 *
 * @packageDocumentation
 */
import {
  type ConfigProblem,
  objectDomains,
} from '@ecclium/mcp-churchtools-core';
import {
  type AuditAnchorSet,
  type AuditDayToolCounts,
  type AuditFindingKind,
  type AuditFolderCode,
  type AuditObjectHit,
  type AuditRunSummary,
  type AuditSummary,
  type AuditVerifyReport,
  maxAnchorEntries,
  maxAnchors,
  maxShownHits,
} from '@ecclium/mcp-churchtools-core/audit';

import { formatNumber, problemText } from '../messages/index.js';

/** What can be wrong with the values of `ecclium audit show`. */
export type AuditShowProblem = 'object' | 'day' | 'range' | 'run' | 'both';

/** One text per kind of wrong value: what, why and what to do. */
export const auditShowProblemTexts: Readonly<Record<AuditShowProblem, string>> =
  Object.freeze({
    object: `Die Kennung nach ‹--object› hat nicht die Form ‹Bereich:Kennung›, etwa ‹person:42›. Ecclium nennt sie nicht und kennt nur die Bereiche ${objectDomains.join(', ')}. Geben Sie den Bereich klein und die Kennung als Ziffern oder als GUID an.`,
    day: 'Ein Tag nach ‹--since› oder ‹--until› ist kein Tag, den es gibt. Ecclium nennt ihn nicht und nimmt nur die Form JJJJ-MM-TT in UTC. Geben Sie den Tag etwa als ‹2026-10-31› an.',
    range:
      'Der Tag nach ‹--since› liegt nach dem Tag nach ‹--until›. Dazwischen gibt es keinen Tag, der sich zusammenfassen liesse. Nennen Sie nach ‹--since› den früheren Tag.',
    run: 'Die Kennung nach ‹--run› ist keine Kennung eines Laufs. Ecclium nennt sie nicht. Eine Kennung eines Laufs hat 36 Zeichen wie ‹3f2b9c1e-0d4a-4c8e-9b7a-1e2d3c4b5a69› und steht in der Meldung des Laufs, in seinen Zeilen auf stderr und im Audit.',
    both: '‹--run› und ‹--object› gehen nicht zusammen. Der eine zeigt einen Lauf, der andere die Aufrufe zu einer Kennung. Nennen Sie nur eine der beiden Optionen.',
  });

/** One text per reason the folder `audit` cannot be read. */
export const auditFolderTexts: Readonly<Record<AuditFolderCode, string>> =
  Object.freeze({
    audit_read_platform:
      'Auf diesem System lassen sich die Audit-Dateien nicht sicher lesen. Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows, wo es über stdio auch keine Audit-Datei gibt. Lesen Sie die Dateien auf dem System, auf dem der Server läuft.',
    audit_folder_missing:
      'Im Zustandsordner gibt es keinen Ordner ‹audit›. Ecclium legt ihn beim ersten Start mit dem Zustandsordner an, vorher gibt es keine Audit-Dateien. Prüfen Sie, ob ‹ECCLIUM_STATE_DIR› derselbe Ordner ist wie in der Konfiguration des KI-Assistenten.',
    audit_folder_unsafe:
      'Der Ordner ‹audit› im Zustandsordner ist kein privater Ordner Ihres Benutzers, etwa ein Link oder ein Ordner mit Rechten für andere, oder er hat sich beim Lesen geändert. Ecclium liest ihn nicht, weil die Dateien darin dann nicht von Ecclium stammen müssen. Prüfen Sie Eigentümer und Rechte, der Ordner braucht die Rechte 700.',
    audit_folder_unavailable:
      'Der Ordner ‹audit› im Zustandsordner liess sich nicht lesen. Die Meldung des Dateisystems zeigt Ecclium nicht, weil sie den Pfad enthält. Prüfen Sie die Rechte des Ordners und versuchen Sie es erneut.',
  });

/** The text when a log of `--log` cannot be read. */
export const logUnreadableText =
  'Eine Datei aus ‹--log› liess sich nicht lesen oder ist ein Ordner. Ecclium nennt den Pfad nicht. Prüfen Sie die Angabe nach ‹--log›, ‹-› liest stdin.';

const findingTexts: Readonly<Record<AuditFindingKind, string>> = Object.freeze({
  line_form: 'Die Zeile hat nicht die Form, in der Ecclium Zeilen schreibt.',
  line_too_long: 'Die Zeile ist länger, als Ecclium eine Zeile schreibt.',
  chain_mixed: 'Nur ein Teil der Zeilen dieser Datei trägt eine Kette.',
  chain_missing:
    'Keine Zeile dieser Datei trägt eine Kette. Stammt die Datei aus einer Version von Ecclium vor der Kette, lassen Sie sie mit ‹--allow-unchained› zu. Sonst hat jemand die Felder der Kette entfernt.',
  chain_name:
    'Die erste Zeile passt nicht zum Namen der Datei. Die Datei wurde umbenannt oder vertauscht, oder ihre ersten Zeilen fehlen.',
  chain_link:
    'Die Kette bricht vor dieser Zeile. Davor wurde eine Zeile geändert, entfernt, eingefügt oder verschoben.',
  chain_seq: 'Die Folgenummer passt nicht zur Zeile davor.',
  anchor_mismatch:
    'Die Zeile, die der Anker im Log nennt, ist nicht mehr dieselbe.',
  anchor_truncated:
    'Die Datei endet vor der Zeile, die der Anker im Log nennt. Sie wurde gekürzt.',
  anchor_extended:
    'Nach der Zeile, die der Anker beim Schliessen im Log nennt, stehen weitere Zeilen.',
  anchor_conflict:
    'Das Log nennt zwei verschiedene Anker für dieselbe Zeile dieser Datei, zwei verschiedene Anker beim Schliessen oder einen Anker nach dem beim Schliessen.',
  file_missing:
    'Ein Anker im Log nennt diese Datei, sie fehlt aber im Ordner, und ihre Frist nach ‹ECCLIUM_AUDIT_RETENTION_MONTHS› ist nicht abgelaufen. Prüfen Sie, ob diese Frist die des Servers ist und das Log zu diesem Zustandsordner gehört.',
  file_unsafe:
    'Der Eintrag ist keine private Datei mit einem einzigen Link, etwa ein Link, ein Ordner oder eine Datei mit Rechten für andere. Ecclium hat ihn nicht gelesen.',
  file_unreadable: 'Die Datei liess sich nicht ganz lesen.',
  folder_moved:
    'Der Ordner ‹audit› hat sich während der Prüfung geändert. Die Prüfung endet hier.',
});

/**
 * The lines for problems of the configuration, as `ecclium config check`
 * writes them.
 *
 * @param problems - The problems the loader reported.
 * @param omitted - The problems beyond them.
 * @returns The lines, frozen.
 * @example
 * ```ts
 * for (const line of problemLines(loaded.problems, loaded.omittedProblems)) output.stderr(line);
 * ```
 */
export function problemLines(
  problems: readonly ConfigProblem[],
  omitted: number,
): readonly string[] {
  const total = problems.length + omitted;
  const lines = [
    total === 1
      ? 'Die Konfiguration hat 1 Problem:'
      : `Die Konfiguration hat ${formatNumber(total)} Probleme:`,
    ...problems.map((problem) => `  - ${problemText(problem)}`),
  ];
  if (omitted > 0) {
    lines.push(
      `  und ${formatNumber(omitted)} ${omitted === 1 ? 'weiteres' : 'weitere'}`,
    );
  }
  return Object.freeze(lines);
}

const count = (value: number, one: string, many: string): string =>
  `${formatNumber(value)} ${value === 1 ? one : many}`;

/**
 * Whether `ecclium audit verify` must fail on the data: a finding other
 * than a file that could not be read, listed or not, or anchors the check
 * left out. Left-out anchors count, because lines put into a log before
 * the real anchors would otherwise push them out unseen.
 *
 * @param report - The report.
 * @param anchors - The anchors from the logs, if any were given.
 * @returns Whether the data did not pass.
 */
export const hasDataFinding = (
  report: AuditVerifyReport,
  anchors: AuditAnchorSet | undefined,
): boolean =>
  report.findings.length + report.findingsOmitted > report.unreadable ||
  (anchors?.dropped ?? 0) > 0;

/**
 * The lines of `ecclium audit verify`: the counts, the findings and the
 * result.
 *
 * @param report - What the check found.
 * @param anchors - The anchors from the logs, if any were given.
 * @param allowUnchained - Whether files without a chain were let through.
 * @returns The lines, frozen.
 * @example
 * ```ts
 * for (const line of renderVerifyReport(report, anchors)) output.stdout(line);
 * ```
 */
export function renderVerifyReport(
  report: AuditVerifyReport,
  anchors: AuditAnchorSet | undefined,
  allowUnchained = false,
): readonly string[] {
  const lines = [
    'Prüfung der Audit-Dateien',
    `  Dateien im Ordner ‹audit›: ${formatNumber(report.files)}, davon ganz geprüft ${formatNumber(report.checked)}`,
    `  Ganze Zeilen geprüft: ${formatNumber(report.lines)}`,
  ];
  if (report.pieces > 0) {
    lines.push(
      `  Reste von Zeilen mit ‹~› am Ende, nicht in der Kette: ${formatNumber(report.pieces)}`,
    );
  }
  if (report.unchained > 0) {
    lines.push(
      allowUnchained
        ? `  Dateien ohne Kette, zugelassen mit ‹--allow-unchained›: ${formatNumber(report.unchained)}`
        : `  Dateien ohne Kette: ${formatNumber(report.unchained)}`,
    );
  }
  if (report.others > 0) {
    lines.push(
      `  Andere Einträge im Ordner, nicht geprüft: ${formatNumber(report.others)}`,
    );
  }
  if (report.vanished > 0) {
    lines.push(
      `  Dateien, die während der Prüfung verschwanden: ${formatNumber(report.vanished)}`,
    );
  }
  if (anchors === undefined) {
    lines.push(
      'Ohne ‹--log› prüft Ecclium nur die Ketten. Eine gekürzte Datei oder eine geänderte letzte Zeile zeigt erst ein Anker aus dem Log.',
    );
  } else {
    lines.push(
      `  Dateien mit einem Anker aus dem Log: ${formatNumber(report.anchors)}, davon passend ${formatNumber(report.anchorsMatched)}, nach Ablauf der Frist gelöscht ${formatNumber(report.anchorsExpired)}`,
    );
    if (report.anchorsOpen > 0) {
      lines.push(
        `  Davon ohne Anker beim Schliessen: ${formatNumber(report.anchorsOpen)}. Ihr Server läuft noch oder endete, ohne die Datei zu schliessen. Zeilen nach ihrem letzten Anker prüft nur die Kette.`,
      );
    }
    if (anchors.dropped > 0) {
      lines.push(
        `  Anker übergangen, weil das Log mehr als ${formatNumber(maxAnchors)} Dateien oder ${formatNumber(maxAnchorEntries)} Anker nennt: ${formatNumber(anchors.dropped)}`,
      );
    }
  }
  const total = report.findings.length + report.findingsOmitted;
  if (total > 0) {
    lines.push(`Befunde: ${formatNumber(total)}`);
    for (const finding of report.findings) {
      const where =
        finding.line === undefined
          ? finding.file
          : `${finding.file}, Zeile ${formatNumber(finding.line)}`;
      lines.push(`  - ${where}: ${findingTexts[finding.kind]}`);
    }
    if (report.findingsOmitted > 0) {
      lines.push(
        `  und ${count(report.findingsOmitted, 'weiterer', 'weitere')}`,
      );
    }
  }
  if (total > report.unreadable) {
    lines.push(
      'Ergebnis: Die Audit-Dateien stimmen nicht mit ihren Ketten oder Ankern überein. Bewahren Sie die Dateien und das Log unverändert auf und klären Sie, wer Zugriff auf den Zustandsordner hatte.',
    );
  } else if ((anchors?.dropped ?? 0) > 0) {
    lines.push(
      `Ergebnis: Das Log nennt Anker zu mehr als ${formatNumber(maxAnchors)} Dateien oder mehr als ${formatNumber(maxAnchorEntries)} Anker, Ecclium hat die übrigen nicht geprüft und kann nicht sagen, ob jede Datei zu ihrem Anker passt. Prüfen Sie mit einem Log über einen kürzeren Zeitraum.`,
    );
  } else if (total > 0) {
    lines.push(
      'Ergebnis: Nicht jede Datei liess sich lesen, sonst gibt es keinen Befund. Prüfen Sie die Rechte der Dateien und versuchen Sie es erneut.',
    );
  } else {
    // A log without an anchor for any file, such as the log of another
    // folder of state, checks nothing against anchors, which the result
    // must not hide.
    lines.push(
      report.files === 0
        ? 'Ergebnis: Im Ordner ‹audit› liegt keine Audit-Datei, es gibt nichts zu prüfen.'
        : anchors === undefined
          ? 'Ergebnis: Die Ketten der Audit-Dateien sind ganz.'
          : report.anchorsMatched === 0
            ? 'Ergebnis: Die Ketten der Audit-Dateien sind ganz. Das Log enthält aber keinen Anker zu einer dieser Dateien, gegen Anker ist nichts geprüft.'
            : 'Ergebnis: Die Ketten der Audit-Dateien sind ganz und passen zu den Ankern aus dem Log.',
    );
  }
  return Object.freeze(lines);
}

// 2026-10-31 as 31.10.2026.
const dateOf = (day: string): string =>
  `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

/** The range of days of `ecclium audit show`. */
export interface ShowRange {
  readonly since?: string | undefined;
  readonly until?: string | undefined;
}

const rangeLine = (range: ShowRange): string | undefined => {
  if (range.since !== undefined && range.until !== undefined) {
    return `Zeitraum: vom ${dateOf(range.since)} bis und mit ${dateOf(range.until)}`;
  }
  if (range.since !== undefined) {
    return `Zeitraum: ab ${dateOf(range.since)}`;
  }
  if (range.until !== undefined) {
    return `Zeitraum: bis und mit ${dateOf(range.until)}`;
  }
  return undefined;
};

const outcomeWords = Object.freeze({
  ok: 'ausgeführt',
  error: 'mit Fehler',
  denied: 'abgelehnt',
});

const toolName = (tool: string | undefined): string => tool ?? 'ohne Tool';

// An undo of `ecclium undo`, a decision about the queue, the end of a run
// of a routine, an adoption of `ecclium marker adopt` and a failed sign-in
// over HTTP call no tool and are named as what they are, in rows of their
// own (ADR 0031, ADR 0032, ADR 0033, ADR 0074).
const rowName = (row: AuditDayToolCounts): string => {
  switch (row.type) {
    case 'auth':
      return 'Abgewiesene Anmeldungen über HTTP';
    case 'run':
      return 'Läufe von Routinen';
    case 'undo':
      return 'Rücknahmen mit ‹ecclium undo›';
    case 'adoption':
      return 'Übernahmen mit ‹ecclium marker adopt›';
    case 'approval':
      return row.decision === 'approved'
        ? 'Freigaben mit ‹ecclium queue approve›'
        : 'Abweisungen mit ‹ecclium queue reject›';
    case 'tool_call':
      return toolName(row.tool);
  }
};
const hitName = (hit: AuditObjectHit): string => {
  switch (hit.type) {
    // A failed sign-in names no object, so no ID finds it; the case keeps
    // the names complete.
    case 'auth':
      return 'Abgewiesene Anmeldung';
    case 'run':
      return 'Lauf';
    case 'undo':
      return 'Rücknahme';
    case 'adoption':
      return 'Übernahme';
    case 'approval':
      return hit.decision === 'approved' ? 'Freigabe' : 'Abweisung';
    case 'tool_call':
      return toolName(hit.tool);
  }
};

const footer = (summary: AuditSummary): string[] => {
  const lines = [
    `Gelesen: ${formatNumber(summary.read)} von ${count(summary.files, 'Datei', 'Dateien')}, ${count(summary.lines, 'Zeile', 'Zeilen')} im Zeitraum.`,
  ];
  // The echo is the weakest way of confirmation, so its writes get a line
  // of their own whenever there are any (ADR 0029).
  if (summary.echoConfirmed > 0) {
    lines.push(
      `Per Echo bestätigt: ${count(summary.echoConfirmed, 'Schreibvorgang', 'Schreibvorgänge')}.`,
    );
  }
  // No person saw these writes before (ADR 0085).
  if (summary.standingConfirmed > 0) {
    lines.push(
      `Per Dauerfreigabe bestätigt: ${count(summary.standingConfirmed, 'Schreibvorgang', 'Schreibvorgänge')}.`,
    );
  }
  // What waits for the operator is named, so that nobody overlooks it
  // (ADR 0031).
  if (summary.queued > 0) {
    lines.push(
      `In die Freigabe-Warteschlange gestellt: ${count(summary.queued, 'Schreibvorgang', 'Schreibvorgänge')}. Was noch wartet, zeigt ‹ecclium queue list›.`,
    );
  }
  // A write begun whose end the audit does not show may have changed
  // ChurchTools, so it is named whenever there is one (ADR 0029).
  if (summary.unended > 0) {
    lines.push(
      `Begonnen, ohne Ende im Audit: ${count(summary.unended, 'Schreibvorgang', 'Schreibvorgänge')}. Ecclium endete womöglich nach dem Senden. Prüfen Sie die Ziele in ChurchTools.`,
    );
  }
  if (summary.skipped > 0) {
    lines.push(
      `${count(summary.skipped, 'Zeile passt', 'Zeilen passen')} nicht zum Schema der Ereignisse und ${summary.skipped === 1 ? 'fehlt' : 'fehlen'} in der Auswertung.`,
    );
  }
  if (summary.unread > 0) {
    lines.push(
      `${count(summary.unread, 'Datei liess', 'Dateien liessen')} sich nicht lesen und ${summary.unread === 1 ? 'fehlt' : 'fehlen'} in der Auswertung.`,
    );
  }
  if (summary.moved) {
    lines.push(
      'Der Ordner ‹audit› hat sich während des Lesens geändert. Die Auswertung ist unvollständig.',
    );
  }
  lines.push(
    'Die Auswertung prüft die Ketten nicht. Das tut ‹ecclium audit verify›.',
  );
  return lines;
};

/**
 * The lines of `ecclium audit show` without `--object`: per UTC day and
 * tool the calls by outcome, and the undos, the decisions about the queue,
 * the ends of runs, the adoptions and the failed sign-ins over HTTP of the
 * day in rows of their own after them.
 *
 * @param summary - The summary of the audit files.
 * @param range - The range of days asked for.
 * @returns The lines, frozen.
 * @example
 * ```ts
 * for (const line of renderSummary(summary, {})) output.stdout(line);
 * ```
 */
export function renderSummary(
  summary: AuditSummary,
  range: ShowRange,
): readonly string[] {
  const lines = ['Aufrufe je Tag und Tool, Tage in UTC'];
  const period = rangeLine(range);
  if (period !== undefined) lines.push(period);
  let day: string | undefined;
  for (const row of summary.rows) {
    if (row.day !== day) {
      day = row.day;
      lines.push(dateOf(row.day));
    }
    const parts = (['ok', 'error', 'denied'] as const)
      .filter((outcome) => row[outcome] > 0)
      .map(
        (outcome) => `${formatNumber(row[outcome])} ${outcomeWords[outcome]}`,
      );
    const withheld =
      row.withheld > 0
        ? `, davon ${formatNumber(row.withheld)} nach dem Lesen zurückgehalten`
        : '';
    // A failed sign-in is no call and is always refused: its row gives
    // only the count (ADR 0074).
    lines.push(
      row.type === 'auth'
        ? `  ${rowName(row)}: ${formatNumber(row.calls)}`
        : `  ${rowName(row)}: ${count(row.calls, 'Aufruf', 'Aufrufe')}, ${parts.join(', ')}${withheld}`,
    );
  }
  if (summary.rows.length === 0) {
    lines.push(
      period === undefined
        ? 'Die Audit-Dateien nennen keinen Aufruf.'
        : 'Die Audit-Dateien nennen keinen Aufruf in diesem Zeitraum.',
    );
  }
  lines.push(...footer(summary));
  return Object.freeze(lines);
}

/**
 * The lines of `ecclium audit show --object`: each call that names the ID,
 * with time, tool, subject and outcome, and each undo that names it.
 *
 * @param summary - The summary of the audit files with the hits.
 * @param object - The ID asked for, in the form of the audit.
 * @param range - The range of days asked for.
 * @returns The lines, frozen.
 * @example
 * ```ts
 * for (const line of renderObjectHits(summary, 'person:42', {})) output.stdout(line);
 * ```
 */
export function renderObjectHits(
  summary: AuditSummary,
  object: string,
  range: ShowRange,
): readonly string[] {
  const lines = [`Aufrufe, die ‹${object}› nennen, Zeiten in UTC`];
  const period = rangeLine(range);
  if (period !== undefined) lines.push(period);
  for (const hit of summary.hits) {
    const withheld = hit.withheld ? ', nach dem Lesen zurückgehalten' : '';
    lines.push(
      `  ${dateOf(hit.ts.slice(0, 10))} ${hit.ts.slice(11, 19)}  ${hitName(hit)}  Subjekt ${hit.actorId}  ${outcomeWords[hit.outcome]}${withheld}`,
    );
  }
  const total = summary.hits.length + summary.hitsOmitted;
  if (total === 0) {
    lines.push(`Keine Zeile nennt ‹${object}›.`);
  } else {
    lines.push(
      `${count(total, 'Zeile nennt', 'Zeilen nennen')} ‹${object}›.${summary.hitsOmitted > 0 ? ` Gezeigt sind die ersten ${formatNumber(maxShownHits)}.` : ''}`,
    );
  }
  if (summary.partial > 0) {
    lines.push(
      `In ${count(summary.partial, 'weiteren Zeile', 'weiteren Zeilen')} fehlen Kennungen über die ersten 100 hinaus. Die gesuchte kann darunter sein.`,
    );
  }
  lines.push(...footer(summary));
  return Object.freeze(lines);
}

const pathWords = Object.freeze({
  elicitation: 'Rückfrage',
  echo: 'Echo',
  policy: 'Richtlinie',
  standing: 'Dauerfreigabe',
  operator: 'Betreiber',
});

const stateWords = Object.freeze({
  started: 'begonnen, ohne Ende im Audit',
  planned: 'geplant, wartet auf Bestätigung',
  queued: 'in die Freigabe-Warteschlange gestellt',
  verified: 'geschrieben und zurückgelesen',
  skipped: 'nicht nötig, stand schon so da',
  denied: 'abgewiesen, nichts gesendet',
  conflict: 'gesendet, liest sich nicht wie geplant zurück',
  failed: 'gescheitert',
  rolledBack: 'nach einem Fehler zurückgenommen',
});

const decisionWords = Object.freeze({
  approved: 'freigegeben',
  rejected: 'abgewiesen',
});

const runResultWords = Object.freeze({
  written: 'geschrieben',
  unchanged: 'unverändert, der Abschnitt stand schon so da',
  queued: 'in der Freigabe-Warteschlange',
  drafted: 'Entwurf geschrieben',
  preview: 'Vorschau, nichts geschrieben',
  failed: 'gescheitert',
});

const stepWords = Object.freeze({
  input: 'beim Lesen der Eingaben',
  model: 'beim Modell',
  answer: 'bei der Prüfung der Antwort',
  content: 'bei der ContentPolicy',
  write: 'beim Schreiben',
});

const timeOf = (ts: string): string =>
  `${dateOf(ts.slice(0, 10))} ${ts.slice(11, 19)}`;

/**
 * The lines of `ecclium audit show --run`: routine, period and try, begin
 * and end, how the run ended, its reads per tool and its writes per way of
 * confirmation and state (ADR 0033).
 *
 * @param summary - The summary of the run.
 * @param runId - The ID of the run, as checked.
 * @param range - The range of days asked for.
 * @returns The lines, frozen.
 * @example
 * ```ts
 * for (const line of renderRun(summary, runId, {})) output.stdout(line);
 * ```
 */
export function renderRun(
  summary: AuditRunSummary,
  runId: string,
  range: ShowRange,
): readonly string[] {
  const lines = [`Lauf ‹${runId}›, Zeiten in UTC`];
  const period = rangeLine(range);
  if (period !== undefined) lines.push(period);
  if (summary.lines === 0) {
    lines.push('Keine Zeile nennt diesen Lauf.');
  } else {
    const { end } = summary;
    if (summary.routineId !== undefined) {
      lines.push(`  Routine   ‹${summary.routineId}›`);
    }
    if (end?.period !== undefined) {
      lines.push(
        `  Periode   ‹${end.period}›${end.attempt === undefined ? ', von Hand oder als Vorschau' : `, Versuch ${String(end.attempt)}`}`,
      );
    }
    if (summary.begin !== undefined) {
      // With a range, the first line of the run in the range.
      lines.push(
        `  Beginn    ${timeOf(summary.begin)}${period === undefined ? '' : ', erste Zeile im Zeitraum'}`,
      );
    }
    if (end === undefined) {
      lines.push(
        period === undefined
          ? '  Ende      fehlt: Der Lauf läuft noch, oder sein Prozess endete, bevor er das Ende festhielt.'
          : '  Ende      fehlt im Zeitraum: Es liegt danach, der Lauf läuft noch, oder sein Prozess endete, bevor er das Ende festhielt.',
      );
    } else {
      lines.push(
        `  Ende      ${timeOf(end.ts)}, nach ${formatNumber(Math.round(end.durationMs / 1000))} Sekunden`,
      );
      const failure =
        end.result === 'failed'
          ? [
              end.step === undefined ? '' : ` ${stepWords[end.step]}`,
              end.errorCode === undefined ? '' : `, Code ‹${end.errorCode}›`,
              end.contentViolations === undefined
                ? ''
                : `, Gründe ${end.contentViolations.map((kind) => `‹${kind}›`).join(', ')}`,
            ].join('')
          : '';
      lines.push(`  Ausgang   ${runResultWords[end.result]}${failure}`);
      // A run without the boundary in the network says so (ADR 0035).
      if (end.egressOff === true) {
        lines.push('  Proxy     keiner, weil ‹ECCLIUM_EGRESS› auf ‹off› stand');
      }
    }
    lines.push('Lesungen je Tool');
    if (summary.reads.length === 0) lines.push('  keine');
    for (const row of summary.reads) {
      const withheld =
        row.withheld > 0
          ? `, davon ${formatNumber(row.withheld)} nach dem Lesen zurückgehalten`
          : '';
      lines.push(
        `  ${row.tool}  ${count(row.calls, 'Aufruf', 'Aufrufe')}: ${formatNumber(row.ok)} ausgeführt, ${formatNumber(row.error)} mit Fehler, ${formatNumber(row.denied)} abgelehnt${withheld}`,
      );
    }
    lines.push('Schreibvorgänge je Bestätigungsweg');
    if (summary.writeRows.length === 0) lines.push('  keine');
    for (const row of summary.writeRows) {
      const way =
        row.confirmation === undefined
          ? 'ohne Bestätigung'
          : pathWords[row.confirmation];
      lines.push(
        `  ${row.tool}  ${way}, ${stateWords[row.writeState]}: ${formatNumber(row.count)}`,
      );
    }
    // A decision of the operator is a line of its own, joined with the run
    // through the entry it queued (ADR 0031).
    if (summary.writeRows.some((row) => row.writeState === 'queued')) {
      lines.push('Entscheide über eingereihte Schreibvorgänge');
      if (summary.decisions.length === 0) lines.push('  keine');
      for (const row of summary.decisions) {
        const state =
          row.writeState === undefined
            ? ', ohne Schreibvorgang'
            : `, ${stateWords[row.writeState]}`;
        lines.push(
          `  ${decisionWords[row.decision]}${state}: ${formatNumber(row.count)}`,
        );
      }
      lines.push('Was noch wartet, zeigt ‹ecclium queue list›.');
    }
    // An undo names the run of the write it takes back (ADR 0028), an
    // adoption the run whose section it signs anew (ADR 0032).
    for (const [heading, rows] of [
      ['Rücknahmen mit ‹ecclium undo›', summary.undos],
      ['Übernahmen mit ‹ecclium marker adopt›', summary.adoptions],
    ] as const) {
      if (rows.length === 0) continue;
      lines.push(heading);
      for (const row of rows) {
        lines.push(
          `  ${stateWords[row.writeState]}: ${formatNumber(row.count)}`,
        );
      }
    }
  }
  lines.push(
    `Gelesen: ${formatNumber(summary.read)} von ${count(summary.files, 'Datei', 'Dateien')}, ${count(summary.lines, 'Zeile', 'Zeilen')} des Laufs.`,
  );
  if (summary.skipped > 0) {
    lines.push(
      `${count(summary.skipped, 'Zeile passt', 'Zeilen passen')} nicht zum Schema der Ereignisse und ${summary.skipped === 1 ? 'fehlt' : 'fehlen'} in der Auswertung.`,
    );
  }
  if (summary.unread > 0) {
    lines.push(
      `${count(summary.unread, 'Datei liess', 'Dateien liessen')} sich nicht lesen und ${summary.unread === 1 ? 'fehlt' : 'fehlen'} in der Auswertung.`,
    );
  }
  if (summary.moved) {
    lines.push(
      'Der Ordner ‹audit› hat sich während des Lesens geändert. Die Auswertung ist unvollständig.',
    );
  }
  lines.push(
    'Die Auswertung prüft die Ketten nicht. Das tut ‹ecclium audit verify›.',
  );
  return Object.freeze(lines);
}
