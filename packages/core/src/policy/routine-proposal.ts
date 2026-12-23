/**
 * A proposal for the entry of a routine in the unattended part of the
 * policy (ADR 0032), as `ecclium policy init --routine` writes it to
 * stdout for the operator to check: the page of the output of the routine
 * as a target `wiki_page` with its category, its GUID and its name, or its
 * calendar or resource as a target `calendar` or `resource` with ID and name
 * (ADR 0084), the alias of the account, the tool of the output and the
 * limits of a run and
 * a day.
 *
 * Why only the entry: the text is one item of the list `unattended`,
 * which the operator adds to the file of the policy. On its own it is no
 * policy the loader takes, so it never takes the place of the file in
 * force unnoticed. That would drop the part `interactive`, and without
 * its targets the server would allow every confirmed write its account
 * may.
 *
 * The limits are as narrow as the routine allows: a run writes once, so
 * `maxPerRun` is 1, and `maxPerDay` is the most triggers of the schedule
 * on one UTC day, the day the counters of the policy count by, and one
 * more for a run by hand. The proposal never lowers the level of the call
 * of the model and never holds an exception for the rights of the
 * account; what the operator decides stands as a comment. So does every
 * reason why there is no entry, such as a page that is missing.
 *
 * @packageDocumentation
 */
import { wikiPageGuidPattern } from '@ecclium/mcp-churchtools-plugin-api';

import { tenantIdPattern, toolNamePattern } from '../logger/index.js';
import { policyNameFits, yamlQuoted } from './proposal.js';
import { policyLimits } from './schema.js';

/**
 * What the operator should know about the proposal for a routine, each as
 * a comment: why there is no entry, or what is theirs to decide.
 */
export type RoutineProposalNote =
  /** No category with the name of the routine reached the account. */
  | { readonly kind: 'category_missing' }
  /** The category has no page with the name of the routine. */
  | { readonly kind: 'page_missing' }
  /** More than one page carries the name of the routine. */
  | { readonly kind: 'page_ambiguous' }
  /** No calendar with the name of the routine reached the account. */
  | { readonly kind: 'calendar_missing' }
  /** More than one calendar carries the name of the routine. */
  | { readonly kind: 'calendar_ambiguous' }
  /** No resource with the name of the routine reached the account. */
  | { readonly kind: 'resource_missing' }
  /** More than one resource carries the name of the routine. */
  | { readonly kind: 'resource_ambiguous' }
  /** ChurchTools shows the calendar without a sign-in (ADR 0084). */
  | { readonly kind: 'calendar_public' }
  /**
   * A list was longer than the command reads, so the page may be in the
   * rest or have a twin there.
   */
  | { readonly kind: 'list_too_long'; readonly entries: number }
  /**
   * A name arrived changed by the redaction and counted as no match;
   * with a missing category, page, calendar or resource only.
   */
  | { readonly kind: 'names_changed' }
  /** The routine wishes the level standard for its call of the model. */
  | { readonly kind: 'redaction_standard' }
  /** The routine chooses checks of the core instead of a model. */
  | { readonly kind: 'checks' }
  /** The policy in force has entries of the routine already. */
  | {
      readonly kind: 'existing';
      readonly count: number;
      /** Whether one of them names another alias than the proposal. */
      readonly otherCredential: boolean;
    };

/** The page of the output of a routine, as ChurchTools named it. */
export interface RoutineProposalPage {
  readonly categoryId: number;
  readonly guid: string;
  /** The name the entry expects, as the routine names the page. */
  readonly name: string;
}

/** The calendar of the output of a routine, as ChurchTools named it. */
export interface RoutineProposalCalendar {
  readonly calendarId: number;
  /** The name the entry expects, as the routine names the calendar. */
  readonly name: string;
}

/** The resource of the output of a routine, as ChurchTools named it. */
export interface RoutineProposalResource {
  readonly resourceId: number;
  /** The name the entry expects, as the routine names the resource. */
  readonly name: string;
}

type RoutineProposalTarget =
  RoutineProposalPage | RoutineProposalCalendar | RoutineProposalResource;

/** What a proposal for a routine is made of. */
export interface RoutineProposalInput {
  /** The ID of the routine. */
  readonly routine: string;
  /** The alias of the account the routine reads and writes with. */
  readonly credential: string;
  /** The write tool of the output of the routine. */
  readonly tool: string;
  /** The target, or undefined when the notes say why there is none. */
  readonly target?: RoutineProposalTarget;
  /** The most triggers of the schedule on one UTC day. */
  readonly triggersPerDay: number;
  /** The notes, in any order; each kind stands once, in a fixed order. */
  readonly notes: readonly RoutineProposalNote[];
}

/**
 * The daily limit a proposal for a routine gives: one more than the most
 * triggers on one UTC day, for a run by hand, and at most the limit of the
 * policy.
 *
 * @param triggersPerDay - The most triggers of the schedule on one UTC
 *   day; anything but a whole number from 1 counts as none.
 * @returns The limit for `maxPerDay`.
 * @example
 * ```ts
 * routineMaxPerDay(1); // 2
 * ```
 */
export function routineMaxPerDay(triggersPerDay: number): number {
  const triggers =
    Number.isSafeInteger(triggersPerDay) && triggersPerDay > 0
      ? triggersPerDay
      : 0;
  return Math.min(policyLimits.maxPerDay, triggers + 1);
}

// The kinds of the notes in the order of the comments: first why there is
// no entry, then what the operator decides.
const noteOrder: readonly RoutineProposalNote['kind'][] = Object.freeze([
  'category_missing',
  'page_missing',
  'page_ambiguous',
  'calendar_missing',
  'calendar_ambiguous',
  'resource_missing',
  'resource_ambiguous',
  'list_too_long',
  'names_changed',
  'calendar_public',
  'existing',
  'redaction_standard',
  'checks',
]);

// A whole number with an apostrophe between groups of three digits, as
// the texts of Ecclium write numbers, such as 1'000.
const grouped = (value: number): string =>
  String(value).replaceAll(/\B(?=(?:\d{3})+$)/gu, "'");

// One note as a comment, in the words of the operator; what it says about
// entries of the policy in force depends on whether the proposal has one.
const noteText = (note: RoutineProposalNote, withEntry: boolean): string => {
  switch (note.kind) {
    case 'category_missing':
      return '# Eine Kategorie mit dem Namen aus output.scope.category nennt ChurchTools dem Konto nicht: Es gibt sie nicht, oder das Konto darf sie nicht sehen. Darum kein Eintrag. Prüfen Sie den Namen in der Routine und die Rechte des Kontos in ChurchTools und rufen Sie den Befehl erneut auf.';
    case 'page_missing':
      return '# In der Kategorie steht keine Seite mit dem Namen aus output.scope.page, oder das Konto darf die Seiten der Kategorie nicht sehen. Ein Lauf legt keine Seite an: Legen Sie die Seite von Hand an und rufen Sie den Befehl erneut auf. Darum kein Eintrag.';
    case 'page_ambiguous':
      return '# Mehr als eine Seite trägt den Namen aus output.scope.page. Darum kein Eintrag. Tragen Sie die richtige Seite mit ihrer GUID von Hand ein, ct_wiki_pages_list zeigt sie.';
    case 'calendar_missing':
      return '# Einen Kalender mit dem Namen aus output.scope.calendar nennt ChurchTools dem Konto nicht: Es gibt ihn nicht, oder das Konto darf ihn nicht sehen. Darum kein Eintrag. Prüfen Sie den Namen in der Routine und die Rechte des Kontos in ChurchTools und rufen Sie den Befehl erneut auf.';
    case 'calendar_ambiguous':
      return '# Mehr als ein Kalender trägt den Namen aus output.scope.calendar. Darum kein Eintrag. Tragen Sie den richtigen Kalender mit seiner Kennung von Hand ein, ct_calendars_list zeigt sie.';
    case 'resource_missing':
      return '# Eine Ressource mit dem Namen aus output.scope.resource nennt ChurchTools dem Konto nicht: Es gibt sie nicht, oder das Konto darf sie nicht sehen. Darum kein Eintrag. Prüfen Sie den Namen in der Routine und die Rechte des Kontos in ChurchTools und rufen Sie den Befehl erneut auf.';
    case 'resource_ambiguous':
      return '# Mehr als eine Ressource trägt den Namen aus output.scope.resource. Darum kein Eintrag. Tragen Sie die richtige Ressource mit ihrer Kennung von Hand ein, ct_resources_list zeigt sie.';
    case 'calendar_public':
      return '# Der Kalender ist öffentlich: Einen Termin der Routine sehen sofort auch Menschen ohne Anmeldung.';
    case 'list_too_long':
      return `# Die Liste der Seiten der Kategorie ist länger als die ${grouped(note.entries)} Einträge, die Ecclium liest. Darum kein Eintrag. Tragen Sie die Seite von Hand ein.`;
    case 'names_changed':
      return '# Mindestens ein Name kam verändert an, weil Ecclium unsichtbare Zeichen entfernt oder einen Teil maskiert hat, und zählt darum nicht als Treffer. Ist das Ziel darunter, tragen Sie es von Hand ein.';
    case 'existing': {
      const which =
        note.count === 1 ? 'einen Eintrag' : `${String(note.count)} Einträge`;
      const them = note.count === 1 ? 'ihn' : 'sie';
      const has = `# Die geltende Richtlinie hat schon ${which} für diese Routine${note.otherCredential ? ', mit einem anderen Konto' : ''}.`;
      return withEntry
        ? `${has} Ersetzen Sie ${them} durch diesen Vorschlag, statt den Vorschlag dazuzufügen: Alle Einträge einer Routine nennen dasselbe Konto und dieselbe Stufe für das Modell. Mit zwei Stufen nimmt Ecclium die Richtlinie nicht an, mit zwei Konten startet der Runner nicht.`
        : `${has} Dieser Vorschlag enthält keinen Eintrag: Lassen Sie ${them} stehen, bis ein Vorschlag mit Eintrag ${them} ersetzt.`;
    }
    case 'redaction_standard':
      return '# Die Routine wünscht für das Modell die Stufe standard. Ecclium schlägt sie nie vor, ohne modelRedaction gilt strict. Ob die Richtlinie standard erlaubt, entscheiden Sie: Setzen Sie dann modelRedaction: standard in jeden Eintrag der Routine.';
    case 'checks':
      return '# Die Routine wählt feste Prüfungen des Kerns statt eines Modells. Sie braucht kein modelRedaction, weil ihre Prüfungen in der Stufe standard lesen, und ihre Lese-Tools gehören nicht in tools: Der Eintrag erlaubt nur das Schreiben.';
  }
};

const idFits = (id: number): boolean =>
  Number.isSafeInteger(id) && id >= 1 && id <= policyLimits.id;

// The target as the policy writes it, or undefined for one it would not
// take.
const targetText = (target: RoutineProposalTarget): string | undefined => {
  if (!policyNameFits(target.name)) return undefined;
  const name = yamlQuoted(target.name);
  if ('calendarId' in target) {
    return idFits(target.calendarId)
      ? `{ kind: calendar, id: ${String(target.calendarId)}, name: ${name} }`
      : undefined;
  }
  if ('resourceId' in target) {
    return idFits(target.resourceId)
      ? `{ kind: resource, id: ${String(target.resourceId)}, name: ${name} }`
      : undefined;
  }
  return idFits(target.categoryId) && wikiPageGuidPattern().test(target.guid)
    ? `{ kind: wiki_page, categoryId: ${String(target.categoryId)}, guid: ${yamlQuoted(target.guid.toLowerCase())}, name: ${name} }`
    : undefined;
};

/**
 * Writes the proposal for a routine: a header, the notes as comments and,
 * with a target that fits, the one entry. Lines end in a line break.
 *
 * @param input - The routine, the alias, the tool, the target, the most
 *   triggers on one UTC day and the notes.
 * @returns The text.
 * @throws {TypeError} When the routine, the alias or the tool has another
 *   form than the policy takes, so that no value can break the YAML.
 * @example
 * ```ts
 * renderRoutineProposal({
 *   routine: 'dienstplan-report',
 *   credential: 'berichte',
 *   tool: 'ct_wiki_page_append_section',
 *   target: { categoryId: 7, guid: '00000000-0000-4000-8000-000000000001', name: 'Dienstplan' },
 *   triggersPerDay: 1,
 *   notes: [],
 * });
 * ```
 */
export function renderRoutineProposal(input: RoutineProposalInput): string {
  const { routine, credential, tool } = input;
  if (
    !tenantIdPattern.test(routine) ||
    !tenantIdPattern.test(credential) ||
    !toolNamePattern.test(tool)
  ) {
    throw new TypeError('The routine, the alias or the tool has another form.');
  }
  const { target } = input;
  const written = target === undefined ? undefined : targetText(target);
  const fits = written !== undefined;
  const calendar = target !== undefined && 'calendarId' in target;
  const resource = target !== undefined && 'resourceId' in target;
  const lines = [
    '# Vorschlag von «ecclium policy init --routine» für einen Eintrag im Teil unattended der Richtlinie.',
    '# Grundlage: die Routine aus ECCLIUM_ROUTINES_DIR und die Namen, die ChurchTools dem Konto aus --credential nennt.',
  ];
  if (fits) {
    lines.push(
      '# Fügen Sie den Eintrag in die Liste unattended der Datei aus ECCLIUM_POLICY_FILE ein, statt die Datei zu ersetzen, und rücken Sie ihn so weit ein wie die anderen Punkte der Liste. Fehlt die Liste, beginnen Sie sie mit der Zeile unattended:. Allein ist der Eintrag keine Richtlinie: Ohne den Teil interactive erlaubte der Server jeden bestätigten Schreibvorgang, den sein Konto darf, und ohne interactive.inquiriesTo hängt ein Lauf keinen Abschnitt an.',
      '# maxPerRun ist 1, weil ein Lauf höchstens einmal schreibt. maxPerDay ist die höchste Zahl der Auslösungen des Zeitplans an einem UTC-Tag, gerechnet in der Zone aus ECCLIUM_TIME_ZONE, und eins mehr für einen Lauf von Hand.',
      ...(calendar || resource
        ? [
            `# Soll die Freigabe enden, ergänzen Sie im Eintrag until: 'JJJJ-MM-TT' mit dem letzten Tag, höchstens 366 Tage voraus. Danach legt die Routine ihre ${calendar ? 'Termine' : 'Anfragen'} in die Freigabe-Warteschlange.`,
          ]
        : []),
      ...(resource
        ? [
            '# Jede Anfrage schickt den Verwaltern der Ressource sofort eine Mail, die sich nicht zurücknehmen lässt. Genehmigt ChurchTools Anfragen für die Ressource selbst, geht jede Anfrage der Routine in die Freigabe-Warteschlange.',
          ]
        : []),
    );
  } else {
    lines.push(
      '# Dieser Vorschlag enthält keinen Eintrag. Die Kommentare darunter sagen, warum.',
    );
  }
  for (const kind of noteOrder) {
    const note = input.notes.find((candidate) => candidate.kind === kind);
    if (note !== undefined) lines.push(noteText(note, fits));
  }
  if (target !== undefined && !fits) {
    lines.push(
      calendar
        ? '# Die Kennung oder der Name des Kalenders hat eine Form, die die Richtlinie nicht annimmt. Darum kein Eintrag. Prüfen Sie den Kalender mit ct_calendars_list und den Namen aus output.scope.calendar.'
        : resource
          ? '# Die Kennung oder der Name der Ressource hat eine Form, die die Richtlinie nicht annimmt. Darum kein Eintrag. Prüfen Sie die Ressource mit ct_resources_list und den Namen aus output.scope.resource.'
          : '# Die Kennung der Kategorie, die GUID oder der Name der Seite hat eine Form, die die Richtlinie nicht annimmt. Darum kein Eintrag. Prüfen Sie die Seite mit ct_wiki_pages_list und den Namen aus output.scope.page.',
    );
  }
  if (fits) {
    lines.push(
      // Quoted as well: an ID such as 2026 or true would read as a number
      // or a switch, and the policy takes only a text.
      `- routine: ${yamlQuoted(routine)}`,
      `  credential: ${yamlQuoted(credential)}`,
      `  target: ${written}`,
      `  tools: [${tool}]`,
      '  maxPerRun: 1',
      `  maxPerDay: ${String(routineMaxPerDay(input.triggersPerDay))}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
