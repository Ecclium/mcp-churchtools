/**
 * The texts of `ecclium queue` (ADR 0029, ADR 0031), for operators in
 * German: what waits in the queue of approvals, why, what an approval or a
 * rejection did, and what to do, each ending with its exit code after
 * sysexits. No text repeats the ID it was given, a
 * value of the configuration or a path; the IDs of the list are the ones
 * Ecclium drew. The summary and the diff of an entry are text of
 * ChurchTools and of the model, shown only made safe for the terminal
 * (`output/terminal.ts`).
 *
 * @packageDocumentation
 */
import type { ApproveReason, QueueReason } from '@ecclium/mcp-churchtools-core';

import type { RunPipelineCode } from '../compose/run-pipeline.js';
import type {
  ErrorCode,
  QueueDecisionKind,
} from '@ecclium/mcp-churchtools-plugin-api';

import { type ExitCode, exitCodes } from '../exit-codes.js';

/** A text and the exit code it ends the command with. */
export interface QueueEnding {
  readonly text: string;
  readonly code: ExitCode;
}

const ending = (text: string, code: ExitCode): QueueEnding =>
  Object.freeze({ text, code });

/** The problems that end `ecclium queue` before it reads the queue. */
export type QueueProblem =
  | 'id_invalid'
  | 'no_terminal'
  | 'confirm_missing'
  | 'confirm_invalid'
  | 'confirm_mismatch'
  | 'read_only'
  | 'state_dir_missing'
  | 'keys_dir_missing'
  | 'run_needs_runner'
  | 'entry_of_no_run';

/** One ending per problem. */
export const queueProblems: Readonly<Record<QueueProblem, QueueEnding>> =
  Object.freeze({
    id_invalid: ending(
      'Die Kennung ist keine Kennung eines Eintrags der Freigabe-Warteschlange, Ecclium nennt sie nicht. Nehmen Sie die ‹queueId› aus dem Ergebnis des Schreib-Tools oder die Kennung aus ‹ecclium queue list›, eine UUID in Kleinbuchstaben.',
      exitCodes.usage,
    ),
    no_terminal: ending(
      'Eine Freigabe geben Sie selbst, in einem Terminal. Die Eingabe dieses Aufrufs ist kein Terminal, etwa weil ein Skript oder ein KI-Assistent den Befehl aufruft. Ecclium hat nichts entschieden. Rufen Sie ‹ecclium queue approve› in Ihrem eigenen Terminal auf.',
      exitCodes.usage,
    ),
    confirm_missing: ending(
      'Eine Freigabe verlangt den Prüfwert des Eintrags. Lesen Sie den Eintrag mit ‹ecclium queue show <Kennung>› und rufen Sie dann ‹ecclium queue approve <Kennung> --confirm <Prüfwert>› auf.',
      exitCodes.usage,
    ),
    confirm_invalid: ending(
      'Der Prüfwert hat nicht die Form aus ‹ecclium queue show›: 16 Zeichen aus 0 bis 9 und a bis f.',
      exitCodes.usage,
    ),
    confirm_mismatch: ending(
      'Der Prüfwert passt nicht zu diesem Eintrag. Ecclium hat nichts geschrieben und nicht entschieden. Lesen Sie den Eintrag mit ‹ecclium queue show <Kennung>› und nehmen Sie den Prüfwert von dort.',
      exitCodes.dataError,
    ),
    read_only: ending(
      'Eine Freigabe schreibt, und ‹ECCLIUM_READ_ONLY› steht nicht auf ‹false›. Setzen Sie ‹ECCLIUM_READ_ONLY=false› für den Aufruf, wenn Sie freigeben wollen.',
      exitCodes.noPermission,
    ),
    state_dir_missing: ending(
      'Ohne ‹ECCLIUM_STATE_DIR› gibt es keine Freigabe-Warteschlange und keine Audit-Datei. Setzen Sie denselben Zustandsordner wie in der Konfiguration des KI-Assistenten.',
      exitCodes.invalidConfig,
    ),
    keys_dir_missing: ending(
      'Ohne ‹ECCLIUM_KEYS_DIR› lassen sich die Einträge der Freigabe-Warteschlange nicht öffnen. Setzen Sie denselben Schlüsselordner wie in der Konfiguration des KI-Assistenten.',
      exitCodes.invalidConfig,
    ),
    run_needs_runner: ending(
      'Der Eintrag stammt aus einem Lauf einer Routine. Ecclium gibt ihn nur mit der Konfiguration des Runners frei, mit dem Konto der Routine und nie mit dem Token des Servers. Rufen Sie den Befehl mit ‹--runner› und derselben Konfiguration auf wie den Runner, ohne das Token des Servers. Ansehen und abweisen lässt sich der Eintrag auch so.',
      exitCodes.usage,
    ),
    entry_of_no_run: ending(
      'Der Eintrag stammt aus keinem Lauf einer Routine. Mit ‹--runner› gibt Ecclium nur den Eintrag eines Laufs frei, mit dem Konto seiner Routine. Einen anderen Eintrag geben Sie ohne ‹--runner› mit der Konfiguration des Servers frei.',
      exitCodes.usage,
    ),
  });

/**
 * Why the account of a run is not there, in the words of the token file,
 * also for the undo of a write of a run.
 */
export const runAccountCauses: Readonly<Record<RunPipelineCode, string>> =
  Object.freeze({
    runner_tokens_dir_unset: '‹ECCLIUM_RUNNER_TOKENS_DIR› ist nicht gesetzt.',
    runner_tokens_dir_invalid:
      'Der Pfad in ‹ECCLIUM_RUNNER_TOKENS_DIR› ist kein absoluter Pfad in eindeutiger Form.',
    runner_tokens_dir_platform:
      'Den Ordner der Token kann Ecclium auf diesem System nicht sicher prüfen.',
    runner_tokens_dir_too_long:
      'Der Pfad in ‹ECCLIUM_RUNNER_TOKENS_DIR› ist zu lang.',
    runner_tokens_dir_missing:
      'Den Ordner in ‹ECCLIUM_RUNNER_TOKENS_DIR› gibt es nicht mehr.',
    runner_tokens_dir_symlink:
      'Der Ordner in ‹ECCLIUM_RUNNER_TOKENS_DIR› ist ein symbolischer Link.',
    runner_tokens_dir_not_directory:
      'Der Pfad in ‹ECCLIUM_RUNNER_TOKENS_DIR› zeigt nicht auf einen Ordner.',
    runner_tokens_dir_owner:
      'Der Ordner in ‹ECCLIUM_RUNNER_TOKENS_DIR› gehört einem anderen Benutzer.',
    runner_tokens_dir_mode:
      'Im Ordner in ‹ECCLIUM_RUNNER_TOKENS_DIR› darf auch die Gruppe oder ein anderer Benutzer schreiben.',
    runner_tokens_dir_unsafe:
      'Den Ordner in ‹ECCLIUM_RUNNER_TOKENS_DIR› kann Ecclium nicht sicher prüfen.',
    run_credential_mixed:
      'Die Einträge der Routine in der Richtlinie nennen zwei verschiedene Konten.',
    run_credential_missing:
      'Die Richtlinie nennt für die Routine keinen Eintrag und damit kein Konto mehr.',
    token_file_relative: 'Der Ordner der Token ist kein absoluter Pfad.',
    token_file_platform:
      'Die Token-Datei lässt sich auf diesem System nicht sicher lesen.',
    token_file_missing: 'Die Token-Datei des Kontos gibt es nicht.',
    token_file_symlink: 'Die Token-Datei des Kontos ist ein symbolischer Link.',
    token_file_unreadable: 'Die Token-Datei des Kontos lässt sich nicht lesen.',
    token_file_not_regular:
      'Die Token-Datei des Kontos ist keine gewöhnliche Datei.',
    token_file_owner:
      'Die Token-Datei des Kontos gehört einem anderen Benutzer.',
    token_file_mode:
      'Die Token-Datei des Kontos ist auch für die Gruppe oder für andere Benutzer zugänglich.',
    token_file_too_large: 'Die Token-Datei des Kontos ist zu gross.',
    token_file_empty: 'Die Token-Datei des Kontos ist leer.',
    token_file_bom:
      'Die Token-Datei des Kontos beginnt mit einer Markierung der Byte-Reihenfolge.',
    token_file_characters:
      'Die Token-Datei des Kontos enthält Zeichen, die in keinem Token stehen.',
    token_file_unsafe:
      'Die Token-Datei des Kontos lässt sich nicht sicher lesen.',
    token_invalid: 'Das Token in der Datei des Kontos hat keine gültige Form.',
  });

/**
 * The ending of an approval of an entry of a run whose account has no
 * token Ecclium accepts: it writes nothing, also not with the token of the
 * server (ADR 0033).
 *
 * @param code - Why the pipeline of the run was not built.
 * @returns The text and the exit code 78.
 * @example
 * ```ts
 * runAccountEnding('token_file_missing').code; // 78
 * ```
 */
export const runAccountEnding = (code: RunPipelineCode): QueueEnding =>
  ending(
    `Der Eintrag stammt aus einem Lauf einer Routine, und eine Freigabe schreibt ihn mit dem Konto, das die Richtlinie für die Routine nennt, wie der Lauf selbst. ${runAccountCauses[code]} Mit dem Token des Servers schreibt Ecclium den Abschnitt nicht. ${
      code === 'run_credential_missing' || code === 'run_credential_mixed'
        ? 'Nennen Sie für die Routine in der Richtlinie genau ein Konto und geben Sie dann frei, oder weisen Sie den Eintrag mit ‹ecclium queue reject --runner› ab.'
        : code.startsWith('runner_tokens_dir_')
          ? 'Richten Sie den Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR› so ein, wie der Runner ihn braucht: ein Ordner Ihres Benutzers, kein Link, ohne Schreibrecht für die Gruppe und andere, und geben Sie dann frei.'
          : 'Legen Sie die Token-Datei ‹ct_token_<Alias>› im Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR› so an, wie der Runner sie braucht, mit den Rechten 600, und geben Sie dann frei.'
    }`,
    exitCodes.invalidConfig,
  );

/** Why a write waits, in one sentence for the operator. */
export const reasonTexts: Readonly<Record<QueueReason, string>> = Object.freeze(
  {
    queue_only: 'Diese Art Schreibvorgang braucht immer Ihre Freigabe.',
    no_entry:
      'Die Richtlinie hat für dieses Tool und dieses Ziel keinen Eintrag.',
    entry_expired:
      'Der Eintrag der Routine in der Richtlinie ist abgelaufen. Verlängern Sie ‹until›, wenn die Routine weiter selbst schreiben soll.',
    name_changed:
      'Das Ziel in ChurchTools trägt nicht den Namen, den die Richtlinie erwartet.',
    limit_reached:
      'Die Obergrenze des Tages für dieses Tool und dieses Ziel war erreicht.',
    count_unavailable: 'Ecclium konnte den Zähler des Tages nicht lesen.',
    setting:
      '‹ECCLIUM_WRITE_CONFIRMATION› steht auf ‹queue›, jeder Schreibvorgang wartet auf Ihre Freigabe.',
    no_question:
      'Der Client kann nicht nachfragen, und das Echo bestätigt diesen Schreibvorgang nicht.',
    too_long: 'Der Unterschied ist für eine Rückfrage im Client zu lang.',
    marker_changed:
      'Auf der Seite steht ein Abschnitt mit derselben Kennzeichnung, den jemand geändert hat. Ob es eine Wiederholung ist, entscheiden Sie.',
    rights_drift:
      'Das Konto des Laufs hat Rechte, die keine seiner Routinen braucht. Prüfen Sie die Rechte des Kontos in ChurchTools, bevor Sie freigeben.',
    resource_auto_accept:
      'ChurchTools genehmigt Anfragen für diese Ressource selbst oder sagt nicht, dass es das nicht tut. Ein Lauf fragt sie darum nicht ohne Sie an. Mit Ihrer Freigabe kann die Buchung sofort gelten.',
  },
);

/** How a decision reads in a list. */
export const decisionWords: Readonly<Record<QueueDecisionKind, string>> =
  Object.freeze({ approved: 'freigegeben', rejected: 'abgewiesen' });

/** The heading of the list. */
export const listHeading = 'Freigabe-Warteschlange, Zeiten in UTC';

/** The line of a list without entries. */
export const listEmpty = 'Es wartet kein Eintrag auf Ihre Freigabe.';

/** The line after a list with entries that wait. */
export const listFooter =
  'Was ein Eintrag schreiben würde, zeigt ‹ecclium queue show <Kennung>› mit seinem Prüfwert. Freigeben lässt er sich mit ‹ecclium queue approve <Kennung> --confirm <Prüfwert>› in Ihrem Terminal, abweisen mit ‹ecclium queue reject <Kennung>›, einen Eintrag aus einem Lauf einer Routine jeweils mit ‹--runner›. Nach 14 Tagen verfällt jeder Eintrag.';

/** How an entry reads in a list whose decision was counted but not kept. */
export const usedWords =
  'schon entschieden, ohne Vermerk, lässt sich nicht mehr entscheiden';

/** The line before the diff of an entry. */
export const diffHeading =
  'Der Schreibvorgang würde so ändern, mit ‹-› für Zeilen davor und ‹+› für Zeilen danach, wie Ecclium das Ziel beim Einreihen las:';

/**
 * The lines after an entry that waits: its check value, and how to decide
 * it.
 *
 * @param fromRun - Whether a run of a routine queued the entry: it is then
 *   decided with `--runner` and the configuration of the runner.
 * @param check - The check value of the entry, 16 hex digits of the core.
 * @returns The lines, for stdout.
 * @example
 * ```ts
 * showFooterOf(true, '0123456789abcdef');
 * ```
 */
export const showFooterOf = (fromRun: boolean, check: string): string[] => [
  `Prüfwert: ${check}`,
  fromRun
    ? 'Der Eintrag stammt aus einem Lauf einer Routine. Freigeben lässt er sich mit ‹ecclium queue approve --runner <Kennung> --confirm <Prüfwert>› in Ihrem Terminal, abweisen mit ‹ecclium queue reject --runner <Kennung>›, jeweils mit der Konfiguration des Runners. Die Freigabe plant den Schreibvorgang auf dem Stand des Ziels von dann neu und schreibt sofort, mit dem Konto der Routine, aber nur, wenn die Zusammenfassung dann dieselbe ist.'
    : 'Freigeben lässt sich der Eintrag mit ‹ecclium queue approve <Kennung> --confirm <Prüfwert>› in Ihrem Terminal, abweisen mit ‹ecclium queue reject <Kennung>›. Die Freigabe plant den Schreibvorgang auf dem Stand des Ziels von dann neu und schreibt sofort, aber nur, wenn die Zusammenfassung dann dieselbe ist.',
];

/** The line before the summary of an entry as it reads now. */
export const summaryNowHeading =
  'Die Zusammenfassung lautet auf dem Stand von jetzt anders:';

/** The line when a text did not reach stdout whole. */
export const outputCutText =
  'Die Ausgabe liess sich nicht ganz auf stdout schreiben. Leiten Sie sie in eine Datei um, wenn Sie alles sehen wollen.';

/** The ending of a rejection that kept its decision. */
export const rejectedEnding = ending(
  'Der Eintrag ist abgewiesen und sein Inhalt vernichtet. Ecclium hat nichts in ChurchTools geschrieben.',
  exitCodes.ok,
);

/**
 * The ending of a rejection whose line did not reach the audit file: the
 * entry is gone, but the audit does not show the decision.
 */
export const rejectedUnrecorded = ending(
  'Der Eintrag ist abgewiesen und sein Inhalt vernichtet, aber die Zeile kam nicht in die Audit-Datei. Prüfen Sie die Audit-Datei mit ‹ecclium audit verify›.',
  exitCodes.ioError,
);

/**
 * The ending of a call about an entry whose decision was counted but not
 * kept, as after a stop between the two (ADR 0029).
 *
 * @param shown - Whether the command only shows the entry.
 * @returns The ending: 0 for `show`, 65 for a decision.
 * @example
 * ```ts
 * usedEnding(false).code; // 65
 * ```
 */
export function usedEnding(shown: boolean): QueueEnding {
  // A command that stopped between the count and the record wrote no line
  // into the audit, so the audit may not tell the outcome.
  const counted =
    'Über diesen Eintrag hat Ecclium schon einen Entscheid gezählt, aber keinen Vermerk festgehalten, etwa weil ein Befehl dazwischen endete. Entscheiden lässt er sich nicht mehr. Hat der Befehl seine Zeile noch geschrieben, zeigt ‹ecclium audit show› den Ausgang.';
  return shown
    ? ending(
        `${counted} Sein Inhalt lässt sich nicht mehr zeigen und verfällt mit dem Eintrag nach 14 Tagen.`,
        exitCodes.ok,
      )
    : ending(
        `${counted} Dieser Befehl hat nichts geändert.`,
        exitCodes.dataError,
      );
}

/** The line before the diff of an approval that wrote. */
export const approvedDiffHeading =
  'Ecclium hat so geschrieben, mit ‹-› für Zeilen davor und ‹+› für Zeilen danach:';

/** The line before the diff of an approval that may not have written. */
export const wouldWriteHeading =
  'Die Freigabe sollte so schreiben, mit ‹-› für Zeilen davor und ‹+› für Zeilen danach:';

/**
 * The lines after an approval that wrote.
 *
 * @param version - The version of the target after the write.
 * @param undoId - The ID to take the write back with, if it kept one.
 * @param runner - Whether the approval ran with the configuration of the
 *   runner: the undo of the write of a run then needs `--runner` as well.
 * @returns The lines, for stdout.
 * @example
 * ```ts
 * approvedLines(4, '11111111-2222-4333-8444-555555555555');
 * ```
 */
export function approvedLines(
  version: number,
  undoId?: string,
  runner = false,
): string[] {
  const lines = [
    `Der Eintrag ist freigegeben und sein Inhalt vernichtet. Das Ziel steht jetzt in Version ${String(version)}.`,
  ];
  lines.push(
    undoId === undefined
      ? 'Zurücknehmen lässt sich der Schreibvorgang nicht, weil ‹ECCLIUM_SNAPSHOTS› auf ‹off› steht.'
      : `Zurücknehmen lässt sich der Schreibvorgang mit ‹ecclium undo ${runner ? '--runner ' : ''}${undoId}›.`,
  );
  return lines;
}

/**
 * The ending of an approval that may have written while its line did not
 * reach the audit file.
 */
export const approvedUnrecorded = ending(
  'Die Zeile dieser Freigabe kam nicht in die Audit-Datei, obwohl Ecclium über den Eintrag entschieden und womöglich geschrieben hat. Prüfen Sie die Audit-Datei mit ‹ecclium audit verify› und das Ziel in ChurchTools.',
  exitCodes.ioError,
);

// A store of quotas that did not answer in time may still count the
// decision, so neither waiting nor used up can be said.
const countUnknownText =
  'Der Zähler der Entscheide hat nicht rechtzeitig geantwortet, darum hat Ecclium nicht entschieden und nichts geschrieben. Ob der Zähler den Entscheid trotzdem noch gezählt hat, ist unbekannt: Ob sich der Eintrag noch entscheiden lässt, zeigt ‹ecclium queue list›. Prüfen Sie den Ordner ‹quota› im Zustandsordner.';

// What an approval that did not write says of its entry: it still waits,
// or its approval is used up.
const waits = ' Der Eintrag wartet weiter auf Ihre Freigabe.';
const usedUp =
  ' Die Freigabe ist verbraucht, und der Eintrag lässt sich nicht noch einmal freigeben. Lassen Sie den Schreibvorgang bei Bedarf neu planen.';

// The sentences of an approval by the reason the core names, before what
// it says of the entry, with the code they end with.
const approveReasons: Readonly<
  Record<ApproveReason, { readonly text: string; readonly code: ExitCode }>
> = Object.freeze({
  blocked: {
    text: 'Ecclium schreibt nichts mehr, bis es neu startet, weil ein Schreibvorgang nicht in die Audit-Datei kam. Prüfen Sie die Audit-Datei mit ‹ecclium audit verify›.',
    code: exitCodes.noPermission,
  },
  readOnly: {
    text: 'Eine Freigabe schreibt, und ‹ECCLIUM_READ_ONLY› steht nicht auf ‹false›.',
    code: exitCodes.noPermission,
  },
  switchedOff: {
    text: 'Das Schreiben ist für diesen Mandanten mit einem Kill-Switch ausgeschaltet, Ecclium hat nichts geschrieben.',
    code: exitCodes.noPermission,
  },
  switchUnknown: {
    text: 'Ecclium kann nicht prüfen, ob das Schreiben ausgeschaltet ist, und schreibt darum nicht. Prüfen Sie den Ordner der Kill-Switches, ‹stop› im Zustandsordner oder den Ordner aus ‹ECCLIUM_KILL_SWITCH_DIR›.',
    code: exitCodes.noPermission,
  },
  notRun: {
    text: 'Diese Version von Ecclium führt diese Art Schreibvorgang nicht aus, Ecclium hat nichts geschrieben.',
    code: exitCodes.noPermission,
  },
  // A run writes only a section with a tool of the core; an approval
  // writes as the operator, so the reason only completes the table.
  notForRun: {
    text: 'Ein Lauf einer Routine schreibt nur einen Abschnitt einer Seite des Wikis, Ecclium hat nichts geschrieben.',
    code: exitCodes.noPermission,
  },
  intent: {
    text: 'Der Eintrag beschreibt keinen Schreibvorgang, den Ecclium ausführen kann, Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  blank: {
    text: 'Der Text des Eintrags besteht nur aus Leerzeichen, Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  title: {
    text: 'Der Titel des Eintrags passt nicht zu einer Seite des Wikis: 1 bis 255 Zeichen, ohne Steuerzeichen und ohne Leerzeichen am Anfang oder Ende. Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  rightsUnknown: {
    text: 'Ecclium kann die Rechte des Dienstkontos nicht lesen und schreibt darum nicht. Prüfen Sie das Dienstkonto in ChurchTools.',
    code: exitCodes.noPermission,
  },
  missingRight: {
    text: 'Das Dienstkonto darf Seiten in dieser Kategorie des Wikis nicht ändern, Ecclium hat nichts geschrieben. Die nötigen Rechte nennt die Anleitung zum Dienstkonto.',
    code: exitCodes.noPermission,
  },
  notMarkdown: {
    text: 'Die Seite ist keine Markdown-Seite. Ecclium ändert nur Markdown-Seiten und hat nichts geschrieben.',
    code: exitCodes.noPermission,
  },
  titleTaken: {
    text: 'In der Kategorie gibt es schon eine Seite mit diesem Titel, darum hat Ecclium nichts geschrieben. Weisen Sie den Eintrag ab und planen Sie die Seite mit einem anderen Titel.',
    code: exitCodes.dataError,
  },
  changedBefore: {
    text: 'Das Ziel hat sich seit dem Einreihen geändert, darum hat Ecclium nichts geschrieben.',
    code: exitCodes.dataError,
  },
  changedSincePlan: {
    text: 'Das Ziel hat sich während der Freigabe geändert, darum hat Ecclium nichts geschrieben.',
    code: exitCodes.dataError,
  },
  changedSinceQueued: {
    text: 'Das Ziel oder was die Zusammenfassung darüber sagt, hat sich seit dem Einreihen geändert, darum hat Ecclium nichts geschrieben und nicht entschieden. Freigeben lässt sich der Eintrag nicht mehr: Weisen Sie ihn mit ‹ecclium queue reject› ab, mit denselben Angaben wie eben, und lassen Sie den Schreibvorgang neu planen.',
    code: exitCodes.dataError,
  },
  clock: {
    text: 'Die Uhr dieses Rechners weicht mehr als fünf Minuten von der Zeit von ChurchTools ab, darum schreibt Ecclium nicht. Stellen Sie die Uhr des Rechners.',
    code: exitCodes.noPermission,
  },
  notSent: {
    text: 'Der Schreibvorgang hat ChurchTools nicht erreicht, nichts hat sich geändert.',
    code: exitCodes.unavailable,
  },
  unknown: {
    text: 'Ob der Schreibvorgang ChurchTools erreicht hat, ist unbekannt. Prüfen Sie das Ziel in ChurchTools.',
    code: exitCodes.unavailable,
  },
  notAsPlanned: {
    text: 'Der Schreibvorgang hat ChurchTools erreicht, aber das Ziel liest sich danach nicht wie geplant. Prüfen Sie das Ziel in ChurchTools.',
    code: exitCodes.unavailable,
  },
  notConfirmed: {
    text: 'Die Freigabe ist mit einem internen Fehler abgebrochen, Ecclium hat nichts geschrieben. Einzelheiten zeigt Ecclium nicht.',
    code: exitCodes.internal,
  },
  noSnapshot: {
    text: 'Ecclium konnte den Stand vor dem Schreibvorgang nicht festhalten und hat darum nichts geschrieben. Prüfen Sie den Ordner ‹snapshots› im Zustandsordner und den Schlüsselordner.',
    code: exitCodes.ioError,
  },
  // The marking of a new page or a section (ADR 0032).
  noMarking: {
    text: 'Ecclium kann nicht kennzeichnen, was es dem Wiki hinzufügt, und hat nichts geschrieben. Setzen Sie ‹ECCLIUM_MARKER_KEY_FILE› und in der Richtlinie ‹interactive.inquiriesTo›.',
    code: exitCodes.invalidConfig,
  },
  noDay: {
    text: 'Die Uhr dieses Rechners nennt keinen Tag für die Kennzeichnung, darum schreibt Ecclium nicht. Stellen Sie die Uhr des Rechners.',
    code: exitCodes.noPermission,
  },
  tooLong: {
    text: 'Mit der Zeile der Kennzeichnung wäre der Text der Seite länger, als ChurchTools annimmt. Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  pageOpen: {
    text: 'Die Seite endet in einem offenen Block, etwa einem Codeblock oder Kommentar, der den Abschnitt mit seiner Kennzeichnung aufnähme. Ecclium hat nichts geschrieben. Schliessen Sie den Block in ChurchTools.',
    code: exitCodes.dataError,
  },
  // The writes of appointments and bookings (ADR 0072).
  calendarRight: {
    text: 'Das Dienstkonto darf Termine in diesem Kalender nicht ändern, Ecclium hat nichts geschrieben. Die nötigen Rechte nennt die Anleitung zum Dienstkonto.',
    code: exitCodes.noPermission,
  },
  resourceRight: {
    text: 'Das Dienstkonto darf für diese Ressource keine Buchungen anfragen, Ecclium hat nichts geschrieben. Die nötigen Rechte nennt die Anleitung zum Dienstkonto.',
    code: exitCodes.noPermission,
  },
  datedFields: {
    text: 'Titel, Beschreibung oder Zeiten des Eintrags passen nicht zu einem Termin oder einer Buchung, Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  datedSpan: {
    text: 'Der Termin oder die Buchung des Eintrags dauert länger, als Ecclium schreibt. Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  appointmentChanged: {
    text: 'Der Termin hat sich seit dem Einreihen geändert, darum hat Ecclium nichts geschrieben.',
    code: exitCodes.dataError,
  },
  appointmentParts: {
    text: 'Der Termin hat Teile, die Ecclium nicht ändert, etwa eine Serie, eine Adresse oder ein verknüpftes Event. Ecclium hat nichts geschrieben. Ändern Sie den Termin in ChurchTools.',
    code: exitCodes.noPermission,
  },
  wholeDays: {
    text: 'Der Termin oder die Buchung dauert ganze Tage oder beginnt und endet um Mitternacht in ‹ECCLIUM_TIME_ZONE›, und solche schreibt Ecclium nicht. Ecclium hat nichts geschrieben.',
    code: exitCodes.noPermission,
  },
  notOwnTime: {
    text: 'Ecclium verschiebt nur Termine, die sein Dienstkonto angelegt hat, und hat nichts geschrieben. Verschieben Sie den Termin in ChurchTools.',
    code: exitCodes.noPermission,
  },
  dayListFull: {
    text: 'Der Kalender oder die Ressource hat an diesen Tagen zu viele Einträge, als dass Ecclium einen gleichen ausschliessen könnte. Ecclium hat nichts geschrieben. Legen Sie den Eintrag in ChurchTools an.',
    code: exitCodes.noPermission,
  },
  // Only an undo meets this sentence; the table names every sentence of
  // the write guard all the same.
  bookingGone: {
    text: 'Die Buchung lässt sich nicht lesen, und die Liste ihrer Tage nennt sie nicht mehr. Ecclium hat nichts geschrieben.',
    code: exitCodes.noInput,
  },
  auditNotReady: {
    text: 'Die Audit-Datei kann die Zeile der Freigabe nicht aufnehmen, darum schreibt Ecclium nicht. Prüfen Sie die Audit-Datei mit ‹ecclium audit verify›.',
    code: exitCodes.ioError,
  },
  content: {
    text: 'Die ContentPolicy weist einen Text des Eintrags jetzt ab, etwa weil sich die Kontakte in der Richtlinie geändert haben. Ecclium hat nichts geschrieben.',
    code: exitCodes.dataError,
  },
  countUnknown: {
    text: countUnknownText,
    code: exitCodes.internal,
  },
});

// Codes with which ChurchTools answers and refuses a write.
const refusals: readonly ErrorCode[] = Object.freeze([
  'auth',
  'permission',
  'not_found',
  'conflict',
  'validation',
]);

// The sentences of an approval by the code of the error alone.
const approveCodeTexts = (
  code: ErrorCode,
): { readonly text: string; readonly code: ExitCode } => {
  switch (code) {
    case 'auth':
      return {
        text: 'ChurchTools hat das Token des Dienstkontos abgewiesen, Ecclium hat nichts geschrieben. Erneuern Sie das Token, wie es die Anleitung zum Dienstkonto beschreibt.',
        code: exitCodes.noPermission,
      };
    // ChurchTools refused a write the rights seemed to allow, of any
    // target, a page as well as an appointment or a booking.
    case 'permission':
      return {
        text: 'ChurchTools lässt das Dienstkonto dieses Ziel nicht ändern, Ecclium hat nichts geschrieben. Die nötigen Rechte nennt die Anleitung zum Dienstkonto.',
        code: exitCodes.noPermission,
      };
    case 'not_found':
      return {
        text: 'Das Ziel gibt es in ChurchTools nicht mehr, oder das Dienstkonto sieht es nicht. Ecclium hat nichts geschrieben.',
        code: exitCodes.noInput,
      };
    case 'conflict':
      return approveReasons.changedSincePlan;
    case 'validation':
      return {
        text: 'ChurchTools hat den Text abgewiesen, Ecclium hat nichts geschrieben.',
        code: exitCodes.dataError,
      };
    case 'network':
    case 'upstream':
    case 'rate_limited':
      return {
        text: 'ChurchTools war nicht erreichbar oder hat nicht wie erwartet geantwortet, Ecclium hat nichts geschrieben.',
        code: exitCodes.unavailable,
      };
    case 'policy_denied':
      return {
        text: 'Ecclium hat die Freigabe abgewiesen und nichts geschrieben.',
        code: exitCodes.noPermission,
      };
    default:
      return approveReasons.notConfirmed;
  }
};

/**
 * The ending of an approval that was refused or failed: by the reason the
 * core names, otherwise by the stable code of the error and whether the
 * write may have reached ChurchTools, and then what that means for the
 * entry, which waits on unless the approval is used up.
 *
 * @param failure - Code, reason, whether the approval is used up and
 *   whether the write may have been sent.
 * @param failure.code - The stable code of the error, never its message.
 * @param failure.reason - The reason, where the core knows it.
 * @param failure.used - Whether the approval is used up.
 * @param failure.sent - Whether the write may have reached ChurchTools.
 * @returns The ending.
 * @example
 * ```ts
 * approveFailedEnding({ code: 'network', used: false, sent: false }).code; // 69
 * ```
 */
export function approveFailedEnding(failure: {
  readonly code: ErrorCode;
  readonly reason?: ApproveReason | undefined;
  readonly used: boolean;
  readonly sent: boolean;
}): QueueEnding {
  const { code, reason, used, sent } = failure;
  // A write ChurchTools answered and refused carries the sentence that it
  // did not reach the target, but its code says why.
  const found =
    reason !== undefined && !(reason === 'notSent' && refusals.includes(code))
      ? approveReasons[reason]
      : sent
        ? code === 'conflict'
          ? approveReasons.notAsPlanned
          : approveReasons.unknown
        : approveCodeTexts(code);
  // The sentence of a target that changed since the write was queued, and
  // that of a count that is unknown, say themselves what is left to do.
  const after =
    reason === 'changedSinceQueued' || reason === 'countUnknown'
      ? ''
      : used
        ? usedUp
        : waits;
  return ending(`${found.text}${after}`, found.code);
}

/** The endings of a call that found no entry. */
export const queueMissing = Object.freeze({
  missing: ending(
    'Unter dieser Kennung findet Ecclium keinen Eintrag: Er liegt mehr als 14 Tage zurück, die Kennung gehört zu keinem Eintrag dieses Mandanten, oder ‹ECCLIUM_STATE_DIR› ist ein anderer Ordner als beim Server. Prüfen Sie die Kennung mit ‹ecclium queue list›.',
    exitCodes.noInput,
  ),
  expired: ending(
    'Der Eintrag ist verfallen: Er liegt mehr als 14 Tage zurück, oder sein Tagesschlüssel fehlt, weil ‹ECCLIUM_KEYS_DIR› ein anderer Ordner als beim Server ist. Lassen Sie den Schreibvorgang bei Bedarf neu planen.',
    exitCodes.noInput,
  ),
  off: ending(
    'Dieser Server hält keine Freigabe-Warteschlange, weil ‹ECCLIUM_STATE_DIR› oder ‹ECCLIUM_KEYS_DIR› fehlt.',
    exitCodes.noInput,
  ),
});

/**
 * The ending of a call about an entry that was decided already.
 *
 * @param decision - What was decided.
 * @param decidedAt - When, in ISO 8601 in UTC.
 * @param shown - Whether the command only shows the entry.
 * @returns The ending: 0 for `show`, 65 for a second decision.
 * @example
 * ```ts
 * decidedEnding('rejected', '2026-11-03T18:00:00.000Z', false).code; // 65
 * ```
 */
export function decidedEnding(
  decision: QueueDecisionKind,
  decidedAt: string | undefined,
  shown: boolean,
): QueueEnding {
  const when = decidedAt === undefined ? '' : ` am ${timeOf(decidedAt)} UTC`;
  return shown
    ? ending(
        `Über diesen Eintrag ist schon entschieden: ${decisionWords[decision]}${when}. Sein Inhalt ist vernichtet.`,
        exitCodes.ok,
      )
    : ending(
        `Über diesen Eintrag ist schon entschieden: ${decisionWords[decision]}${when}. Ecclium hat nichts geändert.`,
        exitCodes.dataError,
      );
}

/**
 * The ending of a call that was refused or failed, by the stable code of
 * the error, the reason, and whether the decision was counted.
 *
 * @param failure - Code, reason and whether the decision was counted.
 * @param failure.code - The stable code of the error, never its message.
 * @param failure.reason - Why, where the core knows it.
 * @param failure.used - Whether the decision was counted but not kept.
 * @returns The ending.
 * @example
 * ```ts
 * failedEnding({ code: 'internal' }).code; // 70
 * ```
 */
export function failedEnding(failure: {
  readonly code: ErrorCode;
  readonly reason?: 'auditNotReady' | 'countUnknown' | undefined;
  readonly used?: true | undefined;
}): QueueEnding {
  if (failure.reason === 'countUnknown') {
    return ending(countUnknownText, exitCodes.internal);
  }
  // Counted but not kept: the entry can no longer be decided (ADR 0029).
  if (failure.used === true) {
    return ending(
      'Der Befehl ist mit einem internen Fehler abgebrochen, nachdem Ecclium den Entscheid gezählt hatte. Der Eintrag lässt sich darum nicht mehr entscheiden und verfällt nach 14 Tagen. Prüfen Sie den Ordner ‹queue› im Zustandsordner.',
      exitCodes.internal,
    );
  }
  if (failure.reason === 'auditNotReady') {
    return ending(
      'Die Audit-Datei kann die Zeile des Entscheids nicht aufnehmen, darum entscheidet Ecclium nicht. Prüfen Sie die Audit-Datei mit ‹ecclium audit verify›.',
      exitCodes.ioError,
    );
  }
  switch (failure.code) {
    case 'validation':
      return queueProblems.id_invalid;
    case 'policy_denied':
    case 'auth':
      return ending(
        'Ecclium hat den Aufruf abgewiesen und nichts geändert.',
        exitCodes.noPermission,
      );
    default:
      return ending(
        'Der Befehl ist mit einem internen Fehler abgebrochen, Ecclium hat nichts geändert. Einzelheiten zeigt Ecclium nicht. Melden Sie den Fehler, wenn er bleibt.',
        exitCodes.internal,
      );
  }
}

/**
 * A time of the audit as the operator reads it: day, month, year and the
 * time of the day.
 *
 * @param iso - A time in ISO 8601 in UTC, such as `2026-11-03T18:00:00.000Z`.
 * @returns The time, such as `03.11.2026 18:00:00`.
 * @example
 * ```ts
 * timeOf('2026-11-03T18:00:00.000Z'); // '03.11.2026 18:00:00'
 * ```
 */
export function timeOf(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)} ${iso.slice(11, 19)}`;
}
