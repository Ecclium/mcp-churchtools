/**
 * Renders `schemas/audit-event.v1.json`, the JSON Schema of a line of the
 * audit file, and `docs/audit-events.md`, the catalog of the audit events,
 * from the schema in the core (ADR 0028). The schema comes from
 * `z.toJSONSchema` in the core, without a dependency of its own; the page is German
 * for operators and takes the meaning of each field from the table below.
 * Tests compare both with their files and fail for a field without a
 * meaning, so a changed event without new files turns CI red.
 *
 * @packageDocumentation
 */
import {
  auditEventJsonSchema,
  fileOnlyFields,
  objectDomains,
} from '@ecclium/mcp-churchtools-core';

/** The meaning of each type of event, for operators. */
export const auditTypeMeanings: Readonly<Record<string, string>> =
  Object.freeze({
    tool_call:
      'Ein Aufruf eines Tools, auch eines unbekannten, eines abgelehnten und eines gescheiterten. Jeder Aufruf ergibt genau eine Zeile, geschrieben auch dann, wenn eine Stufe der Pipeline scheitert.',
    undo: 'Ein Lauf von `ecclium undo`, der einen Schreibvorgang von Ecclium aus seinem verschlüsselten Snapshot zurücknimmt ([ADR 0031](adr/0031-persistenz-und-tagesschluessel.md)). Jeder Lauf, der den Snapshot sucht, ergibt genau eine Zeile, mit `undoes` und ohne `tool`. Ein Lauf, der vorher am Aufruf oder an der Konfiguration scheitert, ergibt keine. Gehört der Schreibvorgang zu einem Lauf einer Routine, auch über die Freigabe eines Eintrags, den der Lauf einreihte, nennt die Zeile dessen `runId` und `routineId`, und `ecclium audit show --run` zeigt sie beim Lauf. `ecclium audit show` zählt diese Zeilen als Rücknahmen in einer eigenen Zeile, `ecclium policy init` leitet aus ihnen weder Ziele noch Grenzen ab.',
    approval:
      'Ein Entscheid des Betreibers über einen Eintrag der Freigabe-Warteschlange mit `ecclium queue` ([ADR 0031](adr/0031-persistenz-und-tagesschluessel.md)). Jeder Lauf, der einen Eintrag sucht, ergibt genau eine Zeile, mit `queueId` und `decision` und ohne `tool`. Eine Abweisung schreibt nichts in ChurchTools und hat weder `writeState` noch `confirmation`. Eine Freigabe schreibt sofort ([ADR 0029](adr/0029-write-guard.md)): Ist sie entschieden, nennt ihre Zeile den Zustand des Schreibvorgangs in `writeState`, `confirmation: operator`, sobald der Nachweis verbraucht ist, `policyHash` und das Ziel. Ihre `eventId` ist die Kennung, mit der `ecclium undo` den Schreibvorgang zurücknimmt. Den Wunsch selbst hält die Zeile des Aufrufs vom Typ `tool_call` mit `writeState: queued` fest, deren `eventId` die `queueId` ist. `ecclium audit show` zählt Freigaben und Abweisungen je in einer eigenen Zeile, `ecclium policy init` leitet aus ihnen weder Ziele noch Grenzen ab.',
    run: 'Das Ende eines Laufs einer Routine ([ADR 0033](adr/0033-runner-modell-ohne-werkzeuge.md)), nach seinen Lesungen und seinem Schreibvorgang, die je eine eigene Zeile vom Typ `tool_call` mit derselben `runId` haben. Sobald der Runner Läufe ausführt, ergibt jeder Lauf am Ende genau eine Zeile, mit `runResult` und ohne `tool`, `writeState` und `confirmation`. `runResult` sagt, wie der Lauf endete, `failed` genau dann, wenn die Zeile nicht `ok` sagt. Eine Ablehnung durch Richtlinie, Kill-Switch oder ContentPolicy sagt `denied`, mit den Gründen der ContentPolicy in `contentViolations`, jeder andere Fehler `error`. Akteur ist `runner:` mit der Kennung der Routine, der Modus `unattended`; ist die Kennung der Routine ungültig, tragen Mandant und Akteur ihre Platzhalter, `routineId` fehlt, und die Zeile sagt `failed` mit `error`. `ecclium audit show` zählt diese Zeilen je Tag in einer eigenen Zeile «Läufe von Routinen».',
    adoption:
      'Ein Lauf von `ecclium marker adopt`, der den Abschnitt eines Laufs einer Routine neu signiert, nachdem der Schlüssel der Prüfcodes verloren ging ([ADR 0032](adr/0032-richtlinie-und-pruefcode.md)). Jeder Lauf, der die Seite liest, ergibt genau eine Zeile, mit `runId` des Laufs, den der Betreiber nannte, mit `routineId` und ohne `tool`; die Seite steht in `objectRefs`. Ein Lauf, der vorher am Aufruf, an der Konfiguration oder am Audit scheitert, ergibt keine. Eine Vorschau ohne `--confirm` schreibt nichts und hat `writeState: planned`, eine Übernahme `writeState: verified` und `confirmation: operator`, und ihre `eventId` ist die Kennung, mit der `ecclium undo` sie zurücknimmt. `ecclium audit show` zählt diese Zeilen als Übernahmen in einer eigenen Zeile, `ecclium audit show --run` zeigt sie beim Lauf, und `ecclium policy init` leitet aus ihnen weder Ziele noch Grenzen ab.',
    auth: 'Eine abgewiesene Anmeldung am Server über HTTP mit einem Token, das nicht gilt ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md)): falsche Form, falsche Prüfsumme, unbekannt oder widerrufen, abgelaufen oder noch nicht gültig, mit dem Grund in `authReason`, `outcome: denied`, `errorCode: auth`, Modus `interactive`, Art `user`, leerem `objectRefs`, `durationMs: 0` und ohne `tool`. Akteur ist `bearer:` mit dem Namen des Tokens, wenn der Server seinen Eintrag fand und nur dessen Tage nicht gelten, sonst `unauthenticated`. Eine Anfrage ohne Token, eine mit einem anderen Verfahren als `Bearer`, eine fehlende, nicht lesbare oder ungültige Datei der Tokens und ein Fehler bei der Prüfung ergeben keine Zeile; sie stehen nur im Log als `http_auth_refused`. Auch ein Fehlversuch über der Grenze je Adresse, den der Server mit 429 beantwortet, ergibt keine Zeile, und im ganzen Prozess schreibt der Server höchstens 60 dieser Zeilen je Minute ([ADR 0073](adr/0073-betrieb-ueber-http.md)). Die Zeile nennt nie eine Adresse und nie ein Token. `ecclium audit show` zählt diese Zeilen je Tag in einer eigenen Zeile «Abgewiesene Anmeldungen über HTTP».',
  });

/**
 * The meaning of each field, by its path in the line, for operators. A
 * test fails while a field of the schema has no meaning here, or a meaning
 * names no field.
 */
export const auditFieldMeanings: Readonly<Record<string, string>> =
  Object.freeze({
    v: 'Version des Formats, immer 1.',
    eventId:
      'Kennung des Ereignisses, gleich der `eventId` in den Logzeilen desselben Aufrufs.',
    ts: 'Zeit des Ereignisses in UTC, auf die Millisekunde.',
    type: 'Art des Ereignisses, siehe «Typen».',
    undoes:
      'Kennung (`eventId`) der Zeile des Schreibvorgangs, den ein Lauf von `ecclium undo` zurücknimmt ([ADR 0031](adr/0031-persistenz-und-tagesschluessel.md)). In jeder Zeile vom Typ `undo` und in keiner anderen. Die Null-UUID steht für eine Kennung, die fehlte oder nicht passte, und nennt keinen Schreibvorgang.',
    queueId:
      'Kennung des Eintrags der Freigabe-Warteschlange, über den der Betreiber entschieden hat, gleich der `eventId` der Zeile des Aufrufs, der den Schreibvorgang eingereiht hat ([ADR 0031](adr/0031-persistenz-und-tagesschluessel.md)). In jeder Zeile vom Typ `approval` und in keiner anderen. Die Null-UUID steht für eine Kennung, die fehlte oder nicht passte, und nennt keinen Eintrag.',
    decision:
      'Was der Betreiber über den Eintrag entschieden hat: `approved` für eine Freigabe, `rejected` für eine Abweisung. In jeder Zeile vom Typ `approval` und in keiner anderen.',
    tenantId: 'Kennung des Mandanten.',
    actor: 'Wer gehandelt hat.',
    'actor.kind': 'Art des Akteurs: Dienst, Benutzer, Runner oder Betreiber.',
    'actor.id':
      'Neutrale Bezeichnung des Akteurs, über stdio `stdio:` mit dem Subjekt aus `ECCLIUM_STDIO_SUBJECT`, über HTTP `bearer:` mit dem Namen des Tokens, nie der Name einer Person. `unauthenticated` steht nur in einer Zeile vom Typ `auth`, für ein Token, dessen Eintrag der Server nicht fand.',
    mode: 'Wie der Aufruf lief: interaktiv, unbeaufsichtigt oder durch den Betreiber.',
    runId:
      'Kennung des Laufs einer Routine. In jeder Zeile vom Typ `run`; die Null-UUID steht dort für eine Kennung, die fehlte oder nicht passte, und nennt keinen Lauf. In jeder Zeile vom Typ `adoption` ebenso, für den Lauf, den der Betreiber nannte. Auch in den Zeilen der Lesungen und Schreibvorgänge eines Laufs und in einer Zeile vom Typ `undo`, die einen Schreibvorgang eines Laufs zurücknimmt.',
    routineId: 'Kennung der Routine eines Laufs.',
    tool: 'Name des Tools, `ct_unknown` für ein Tool, das es nicht gibt. Nie in einer Zeile vom Typ `undo`, `approval`, `run`, `adoption` oder `auth`, denn eine Rücknahme, ein Entscheid über die Freigabe-Warteschlange, das Ende eines Laufs, eine Übernahme und eine abgewiesene Anmeldung rufen kein Tool auf.',
    outcome:
      'Ausgang des Aufrufs: `ok`, `error` bei einem Fehler oder `denied` bei einer Ablehnung.',
    confirmation: 'Wie ein Schreibvorgang bestätigt wurde.',
    contentViolations:
      'Warum die ContentPolicy den Text eines Schreibvorgangs abgelehnt hat, als feste Namen wie `webAddress` oder `contact`, nie mit dem Text ([ADR 0030](adr/0030-contentpolicy.md)). Nur in einer Zeile mit `denied`.',
    writeState:
      'Der Zustand eines Schreibvorgangs am Ende des Aufrufs: `planned`, `queued`, `verified` oder `skipped` bei `ok`, `denied` bei `denied`, `conflict`, `failed` oder `rolledBack` bei `error`. `denied` heisst, dass Ecclium nichts gesendet hat, auch bei einem Konflikt vor dem Schreiben, dann mit dem Fehlercode `conflict`. `conflict` heisst, dass Ecclium geschrieben hat und das Ziel danach nicht wie geplant liest. `started` steht in einer eigenen Zeile mit `ok`, die Ecclium unmittelbar vor dem einen Senden eines Schreibvorgangs schreibt und auf die Platte bringt, unter der Kennung der Zeile, die den Aufruf beendet. Ohne diese Zeile sendet Ecclium nichts. Fehlt die Zeile des Endes, kann der Schreibvorgang ChurchTools erreicht haben. Wer Schreibvorgänge zählt, liest dieses Feld und zählt `started` nur, wenn keine Zeile das Ereignis beendet. Bei `failed` sagt `sent`, ob der Schreibvorgang ChurchTools erreicht haben kann.',
    sent: 'Nur bei `writeState: failed`: `true`, wenn ChurchTools den Schreibvorgang erhalten haben kann, so dass das Ziel zu prüfen ist, `false`, wenn Ecclium sicher nichts geändert hat, etwa weil der Fehler vor dem Senden lag oder ChurchTools ablehnte. Zeilen vor dem 17.12.2026 haben das Feld nicht.',
    policyHash:
      'SHA-256 der Richtlinie, die einen Aufruf eines schreibenden Tools beurteilt hat, wie `ecclium config check` ihn zeigt. Jede Zeile eines schreibenden Tools nennt ihn, auch eine abgelehnte, ebenso jede Zeile einer entschiedenen Freigabe. Später nennt ihn auch jede Zeile eines Laufs des Runners.',
    provider: 'Das Sprachmodell eines Laufs, wie die Konfiguration es nennt.',
    'provider.vendor': 'Anbieter des Modells.',
    'provider.model': 'Name des Modells beim Anbieter.',
    'provider.hostingCountry':
      'Land, in dem das Modell betrieben wird, mit zwei Buchstaben.',
    'provider.endpointHost':
      'Hostname des Endpunkts, nie eine Adresse mit Pfad oder Schlüssel.',
    'provider.transferBasis':
      'Rechtsgrundlage einer Übermittlung ausserhalb der Schweiz und des EWR.',
    pluginHashes: 'SHA-256 der geladenen Plugins.',
    dataProtectionRegime:
      'Datenschutzrecht des Mandanten, nur im gehosteten Betrieb.',
    objectRefs:
      'Kennungen der Objekte, nach denen der Aufruf fragt, und der Personen und Gruppen, die sein Ergebnis nennt, als `<Bereich>:<Kennung>`, jede einmal, zuerst die aus der Anfrage, höchstens 100. Nur die Audit-Datei nennt sie.',
    objectRefsOmitted:
      'Zahl der weiteren Kennungen, die der Aufruf über die 100 in `objectRefs` hinaus nannte.',
    errorCode: 'Fehlercode bei `error` und `denied`.',
    authReason:
      'Warum der Server eine Anmeldung über HTTP abgewiesen hat ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md)): `form`, wenn nach `Bearer` kein Token der richtigen Form stand, `checksum` bei falscher Prüfsumme, `unknown`, wenn kein Eintrag den Hash des Tokens hat, auch nach einem Widerruf, `expired` nach dem letzten Tag des Tokens und `not_yet_valid` vor seinem ersten Tag. Im OAuth-Modus dazu `algorithm` für einen Algorithmus, der nicht eingestellt ist, `type` für einen falschen Typ, `key`, wenn kein Schlüssel des Anmeldediensts passt, `signature` für eine Signatur, die nicht stimmt, `issuer` für einen fremden Aussteller, `audience`, wenn das Token nicht für diesen Server ausgestellt ist, `subject` für ein Subjekt, das nicht neutral ist, und `scope`, wenn das Token keinen bekannten Scope trägt; `form` und `not_yet_valid` gelten dort ebenso. In jeder Zeile vom Typ `auth` und in keiner anderen. Fehlt der Grund oder passt er nicht, steht `unknown`, und eine Logzeile meldet den Fehler.',
    withheldAfterRead:
      'Der Server hat das Ergebnis gelesen, aber zurückgehalten, weil seine Zeile nicht so in die Datei kam, wie sie war. Die Zeile sagt dann `denied` mit `policy_denied`.',
    rightsDriftAccepted:
      'Ein Schreibvorgang eines Laufs, dessen Konto Rechte hat, die keine seiner Routinen braucht, und den die befristete Ausnahme `acceptRightsDrift` der Richtlinie an der Prüfung der Rechte vorbeiliess. Ob er schrieb, sagt `writeState`.',
    runResult:
      'Wie ein Lauf einer Routine endete: `written` mit seinem Abschnitt geschrieben, `unchanged`, wenn die Seite den Abschnitt seiner Periode schon so trug, `queued` mit seinem Schreibvorgang in der Freigabe-Warteschlange, `drafted` mit einem Entwurf als Datei, `preview` für eine Vorschau, die nichts schrieb, und `failed`. In jeder Zeile vom Typ `run` und in keiner anderen. Eine Zeile ohne gültigen Ausgang trägt `failed` als Platzhalter, der keinen Schreibvorgang behauptet, und eine solche Zeile, die `ok` sagte, dann `error`.',
    runStep:
      'Der Schritt, in dem ein gescheiterter Lauf endete: `input` beim Lesen, `model` beim Modell, `answer` bei der Prüfung der Antwort, `content` bei der ContentPolicy, `write` beim Schreiben. Nur in einer Zeile vom Typ `run` mit `failed`.',
    attempt:
      'Der wievielte Versuch einer Auslösung des Zeitplans der Lauf war, von 1 bis 3 ([ADR 0034](adr/0034-zeitplan-semantik.md)). Nur in einer Zeile vom Typ `run`, nicht bei einem Lauf von Hand.',
    period:
      'Die Periode des Laufs, die Woche wie `2026-W46`, der Tag wie `2026-11-10` oder der Monat wie `2026-11`, aus der Auslösung und nie aus der Zeit des Laufs ([ADR 0034](adr/0034-zeitplan-semantik.md)). Nur in einer Zeile vom Typ `run`.',
    egressOff:
      'Der Runner lief ohne seinen Proxy, weil `ECCLIUM_EGRESS` auf `off` steht ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md)). Nur in einer Zeile vom Typ `run`.',
    durationMs: 'Dauer des Aufrufs in Millisekunden.',
    seq: 'Stelle der Zeile in der Hash-Kette ihrer Datei, ab 1 für die erste ganze Zeile. Nur der Schreiber der Datei setzt sie. Ein Stück einer Zeile zählt nicht, die nächste ganze Zeile trägt dann dieselbe Stelle.',
    prevHash:
      'SHA-256 der vorigen ganzen Zeile der Datei, so wie sie dort steht, ohne ihren Zeilenumbruch, hexadezimal. Bei der ersten Zeile ist es der SHA-256 des Namens der Datei, damit sich Dateien nicht vertauschen oder umbenennen lassen. Nur der Schreiber der Datei setzt ihn.',
  });

/** What each kind of object of `objectRefs` names, for operators. */
export const objectDomainLabels: Readonly<Record<string, string>> =
  Object.freeze({
    person: 'Person',
    group: 'Gruppe',
    event: 'Event',
    appointment: 'Termin',
    calendar: 'Kalender',
    resource: 'Ressource',
    booking: 'Buchung',
    service: 'Dienst',
    song: 'Song',
    wiki_category: 'Kategorie des Wikis',
    wiki_page: 'Seite des Wikis',
  });

/** A schema of JSON Schema as `z.toJSONSchema` writes it. */
interface JsonSchemaNode {
  readonly type?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly maxLength?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly items?: JsonSchemaNode;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly required?: readonly string[];
  readonly [keyword: string]: unknown;
}

const jsonSchema = (): JsonSchemaNode => auditEventJsonSchema();

/**
 * Renders the JSON Schema of a line of the audit file.
 *
 * @returns The schema as JSON with two spaces and a line break at the end.
 * @example
 * ```ts
 * JSON.parse(renderAuditEventSchema()).title; // 'AuditEventV1'
 * ```
 */
export function renderAuditEventSchema(): string {
  const { $schema, ...rest } = jsonSchema();
  return `${JSON.stringify(
    {
      $schema,
      title: 'AuditEventV1',
      description: `One line of the audit file of Ecclium, version 1. The copy on stderr is the same line with an empty objectRefs and without ${fileOnlyFields.join(', ')}. Not expressed here: an outcome of ok has no errorCode and error and denied have one, undoes comes with the type undo and only with it, queueId and decision come with the type approval and only with it, a line of the type undo, approval, run or adoption has no tool, a line of the type adoption always has a runId, a line with the decision rejected has no writeState and no confirmation, objectRefsOmitted comes only with 100 objectRefs, sent only with the writeState failed, and withheldAfterRead only with denied and policy_denied.`,
      ...rest,
    },
    null,
    2,
  )}\n`;
}

const code = (text: string): string => `\`${text}\``;

// A number as the pages of Ecclium write it, with ' between thousands.
const swiss = (value: number | undefined): string =>
  String(value).replaceAll(/\B(?=(?:\d{3})+$)/gu, "'");

// The form of a value, from its schema.
const formOf = (node: JsonSchemaNode): string => {
  if (node.const !== undefined) {
    return code(
      typeof node.const === 'string' ? node.const : JSON.stringify(node.const),
    );
  }
  if (node.enum !== undefined) {
    return node.enum.map((value) => code(String(value))).join(', ');
  }
  switch (node.type) {
    case 'integer':
      return `ganze Zahl von ${swiss(node.minimum)} bis ${swiss(node.maximum)}`;
    case 'array':
      return `Liste mit höchstens ${swiss(node.maxItems)} Einträgen, je ${formOf(node.items ?? {})}`;
    case 'object':
      return 'Objekt';
    default:
      return node['pattern'] === undefined
        ? `Text, höchstens ${swiss(node.maxLength)} Zeichen`
        : `Text nach festem Muster, höchstens ${swiss(node.maxLength)} Zeichen`;
  }
};

/** One field of the line, with its path. */
interface FieldRow {
  readonly path: string;
  readonly node: JsonSchemaNode;
  readonly required: boolean;
}

// Every field of the line, the fields of an object after it.
const fieldRows = (
  node: JsonSchemaNode,
  prefix = '',
  required = true,
): FieldRow[] => {
  const rows: FieldRow[] = [];
  for (const [name, field] of Object.entries(node.properties ?? {})) {
    const path = `${prefix}${name}`;
    const fieldRequired = required && (node.required ?? []).includes(name);
    rows.push({ path, node: field, required: fieldRequired });
    if (field.type === 'object') {
      rows.push(...fieldRows(field, `${path}.`, fieldRequired));
    }
  }
  return rows;
};

/**
 * The paths of every field of a line, in the order of the schema.
 *
 * @returns The paths, such as `actor.kind`.
 * @example
 * ```ts
 * auditFieldPaths().includes('objectRefs'); // true
 * ```
 */
export function auditFieldPaths(): readonly string[] {
  return fieldRows(jsonSchema()).map((row) => row.path);
}

// What the copy on stderr holds of a field.
const onStderr = (path: string): string => {
  if (path === 'objectRefs') return 'leer';
  return fileOnlyFields.includes(path) ? 'nein' : 'ja';
};

const meaningOf = (table: Readonly<Record<string, string>>, key: string) => {
  const meaning = Object.hasOwn(table, key) ? table[key] : undefined;
  if (meaning === undefined) {
    throw new Error(`The catalog has no meaning for ${key}.`);
  }
  return meaning;
};

/**
 * Renders the catalog of the audit events.
 *
 * @returns The page in Markdown.
 * @throws {Error} When a type, a field or a kind of object has no meaning.
 * @example
 * ```ts
 * renderAuditEventsReference().startsWith('# Audit-Ereignisse'); // true
 * ```
 */
export function renderAuditEventsReference(): string {
  const schema = jsonSchema();
  const types = schema.properties?.['type'];
  const typeNames = (types?.enum ?? [types?.const]).filter(
    (value): value is string => typeof value === 'string',
  );
  const lines = [
    '# Audit-Ereignisse',
    '',
    '<!-- Erzeugt mit `pnpm docs:generate` aus dem Schema der Ereignisse. Nicht von Hand ändern. -->',
    '',
    'Diese Seite entsteht mit `pnpm docs:generate` aus dem Schema der Audit-Ereignisse im Kern ([ADR 0028](adr/0028-audit-ereignis-und-datei-sink.md)), ebenso das JSON Schema einer Zeile in [`schemas/audit-event.v1.json`](../schemas/audit-event.v1.json). Ein Test vergleicht beide mit dem Code. Ändern Sie sie deshalb nicht von Hand.',
    '',
    'Jede Zeile ist ein JSON-Objekt auf einer Zeile. Mit `ECCLIUM_STATE_DIR` geht sie zuerst in die Audit-Datei und danach als Kopie nach stderr, ohne den Ordner nur nach stderr. Massgeblich ist die Zeile in der Datei. Die Kopie hat ein leeres `objectRefs` und keines der Felder, die nur in die Datei gehören, denn viele Clients schreiben stderr in eine Logdatei, die Ecclium weder schützt noch löscht. Wie lange die Dateien bleiben und wer sie lesen kann, steht in [Datenschutz](privacy.md).',
    '',
    '## Typen',
    '',
    '| Typ | Bedeutung |',
    '| --- | --- |',
    ...typeNames.map(
      (name) => `| ${code(name)} | ${meaningOf(auditTypeMeanings, name)} |`,
    ),
    '',
    '## Felder',
    '',
    '| Feld | Form | Pflicht | Auf stderr | Bedeutung |',
    '| --- | --- | --- | --- | --- |',
    ...fieldRows(schema).map(
      (row) =>
        `| ${code(row.path)} | ${formOf(row.node)} | ${row.required ? 'ja' : 'nein'} | ${onStderr(row.path)} | ${meaningOf(auditFieldMeanings, row.path)} |`,
    ),
    '',
    '## Bereiche der Kennungen',
    '',
    'Ein Eintrag von `objectRefs` hat die Form `<Bereich>:<Kennung>`, die Kennung aus höchstens 16 Ziffern oder eine GUID in Kleinbuchstaben, nie ein Name. Die Liste der Bereiche ist geschlossen, damit der Teil vor dem Doppelpunkt keinen Namen tragen kann. Die Kennungen leitet der Kern aus den Schemas der Tools ab, bei `ct_api_execute_read` aus den geprüften Werten in Pfad und Query, nie aus dem Code eines Tools.',
    '',
    '| Bereich | Objekt |',
    '| --- | --- |',
    ...objectDomains.map(
      (domain) =>
        `| ${code(domain)} | ${meaningOf(objectDomainLabels, domain)} |`,
    ),
    '',
  ];
  return lines.join('\n');
}
