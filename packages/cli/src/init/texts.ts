/**
 * The German texts of `ecclium init` (ADR 0080): the questions, why an
 * answer does not fit, why it stops, and the summary at the end. Every
 * text goes to stderr; none repeats an answer, a token or a key.
 *
 * @packageDocumentation
 */
import { toolsetNames } from '@ecclium/mcp-churchtools-core';
import type { GrantedRights } from '@ecclium/mcp-churchtools-plugin-api';

const quote = (text: string): string => `‹${text}›`;

/** The lines before the first question. */
export const introLines: readonly string[] = Object.freeze([
  'ecclium init richtet das Bundle in diesem Ordner ein: server.env, runner.env, config/, egress/targets.conf und die Geheimnisse in secrets/.',
  'Es fragt nacheinander; eine leere Antwort nimmt den Wert in Klammern. Tokens und Schlüssel tippen Sie unsichtbar. Es schreibt erst, wenn alle Antworten passen, und bricht mit Ctrl-C ab, ohne eine Datei des Bundles zu schreiben.',
]);

/** The questions, in their order. */
export const questionTexts = Object.freeze({
  churchtoolsUrl:
    'Adresse Ihrer ChurchTools-Instanz, etwa https://example.church.tools:',
  timeZone: 'Zeitzone der Gemeinde [Europe/Zurich]:',
  toolsets: `Toolsets des Servers, mit Komma getrennt, zur Wahl ${toolsetNames.map(quote).join(', ')}. Leer lässt nur ${quote('ct_whoami')}:`,
  serverToken:
    'Token des Dienstkontos des Servers (unsichtbar, Ende mit Enter):',
  runnerToken:
    'Token des eigenen Dienstkontos des Runners (unsichtbar, Ende mit Enter):',
  inquiriesTo:
    'Wen fragt man zu Seiten, die Ecclium schreibt? Eine Stelle oder Rolle, etwa «Sekretariat der Gemeinde»:',
  endpoint:
    'Endpunkt des Sprachmodells für die Routinen, etwa https://api.example.org/v1/chat/completions:',
  model: 'Name des Modells, wie der Anbieter es nennt:',
  vendor: (fallback: string | undefined): string =>
    fallback === undefined
      ? 'Kurzname des Anbieters, Kleinbuchstaben, Ziffern und Bindestriche:'
      : `Kurzname des Anbieters [${fallback}]:`,
  hostingCountry:
    'Land des Rechenzentrums des Modells, als Code aus zwei Buchstaben, etwa CH:',
  transferBasis:
    'Das Rechenzentrum liegt ausserhalb der Schweiz und des EWR. Grundlage der Übermittlung: adequacy_decision, standard_contractual_clauses oder binding_corporate_rules:',
  structuredOutput:
    'Hält sich das Modell an ein JSON-Schema für die Antwort? [j/N]:',
  modelKey: 'Schlüssel des Anbieters (unsichtbar, Ende mit Enter):',
  oauthIssuer:
    'Adresse des Anmeldedienstes für den OAuth-Modus, leer für Bearer-Tokens allein:',
} as const);

/** Why an answer does not fit, for the questions without a text of the configuration. */
export const answerTexts = Object.freeze({
  empty: 'Diese Antwort braucht einen Wert.',
  port: 'Der Proxy des Runners lässt ausserhalb des lokalen Netzes nur Port 443 durch. Nennen Sie die Adresse ohne Port. Ein Ziel im lokalen Netz richten Sie nach ecclium init von Hand ein, wie docs/betrieb/egress.md beschreibt.',
  token:
    'Das Token hat nicht die Form, die ChurchTools ausgibt. Kopieren Sie es ohne Leerzeichen und Zeilenumbruch.',
  refused:
    'ChurchTools nimmt das Token nicht an. Prüfen Sie, ob es abgelaufen ist oder zu einem anderen Konto gehört.',
  inquiriesTo:
    'Diese Angabe steht in der Kennzeichnung jeder Seite. Nennen Sie eine Stelle oder Rolle als Text, ohne E-Mail-Adresse, Telefonnummer oder Zeichen, die als Markdown wirken. Kontaktdaten tragen Sie in config/policy.yaml unter interactive.contacts ein (docs/policy.md).',
  endpoint:
    'Der Endpunkt braucht https, einen Namen und einen Pfad, ohne Abfrage und ohne Zugangsdaten.',
  model:
    'Der Name des Modells hat höchstens 64 Zeichen: Buchstaben, Ziffern, Punkt, Doppelpunkt, Bindestrich und Unterstrich, mit höchstens einem Schrägstrich.',
  vendor:
    'Der Kurzname beginnt mit einem Kleinbuchstaben und hat höchstens 32 Kleinbuchstaben, Ziffern und Bindestriche.',
  hostingCountry:
    'Das Land braucht einen Code aus zwei Buchstaben, etwa CH, DE oder US.',
  transferBasis:
    'Die Grundlage ist eine von adequacy_decision, standard_contractual_clauses oder binding_corporate_rules. Ob sie nach DSG oder DSGVO trägt, prüft Ecclium nicht, das verantworten Sie.',
  yesNo: 'Antworten Sie mit j oder n.',
  modelKey: 'Der Schlüssel hat nur sichtbare ASCII-Zeichen, ohne Leerzeichen.',
} as const);

/** Why `ecclium init` stops. */
export const stopTexts = Object.freeze({
  publicName:
    'ecclium init braucht ‹--public-name› mit dem Namen des Servers aus MCP_HOST in .env, etwa mcp.example.org. Mit Docker Compose setzt der Dienst init ihn selbst.',
  httpPort: 'Der Wert von ‹--http-port› ist kein Port von 1 bis 65535.',
  exists: (paths: readonly string[]): string =>
    `ecclium init schreibt nur in einen Ordner ohne diese Dateien: ${paths.join(', ')}. Es überschreibt nichts. Ändern Sie eine bestehende Installation von Hand, wie docs/betrieb/selfhost.md beschreibt, oder beginnen Sie in einem neuen Ordner.`,
  stateFolder:
    'ecclium init kann den Ordner init-state für sein Audit nicht anlegen. Mit Docker Compose starten Sie es mit Ihrem Benutzer: docker compose --profile setup run --rm --user "$(id -u):$(id -g)" init',
  stateFolderFailed:
    'ecclium init kann den Ordner init-state für sein Audit nicht anlegen oder nicht verwenden.',
  noTerminal:
    'Ohne Terminal fragt ecclium init nicht ein zweites Mal. Es hat keine Datei des Bundles geschrieben.',
  ended:
    'Die Eingabe endete vor der letzten Frage. ecclium init hat keine Datei des Bundles geschrieben.',
  cancelled:
    'Abgebrochen. ecclium init hat keine Datei des Bundles geschrieben.',
  unreachable:
    'ecclium init erreicht ChurchTools nicht. Prüfen Sie die Adresse und das Netz des Rechners. Es hat keine Datei des Bundles geschrieben.',
  environment:
    'Die Umgebung von ecclium init selbst passt nicht, etwa eine Option von TLS in NODE_OPTIONS. Es hat keine Datei des Bundles geschrieben.',
  gate: 'Die Konfiguration aus diesen Antworten liesse Server oder Runner nicht starten. ecclium init hat keine Datei des Bundles geschrieben.',
  writeFailed:
    'ecclium init konnte die Dateien nicht schreiben und hat entfernt, was es schon geschrieben hatte.',
  writeLeft:
    'ecclium init konnte die Dateien nicht schreiben und auch nicht alle wieder entfernen. Prüfen Sie den Ordner, bevor Sie es erneut starten.',
} as const);

/** The warnings on the token of the runner. */
export const runnerTokenTexts = Object.freeze({
  sameToken:
    'Warnung: Der Runner nutzt dasselbe Token wie der Server. Ein eigenes Konto für den Runner hält seine Rechte und sein Audit getrennt (docs/betrieb/runner-einrichten.md).',
  samePerson:
    'Warnung: Beide Tokens gehören zum selben Konto in ChurchTools. Ein eigenes Konto für den Runner hält seine Rechte und sein Audit getrennt (docs/betrieb/runner-einrichten.md).',
} as const);

/**
 * The rights of the account of the runner, as `ct_whoami` gave them.
 *
 * @param granted - The rights, by module.
 * @returns The lines.
 * @example
 * ```ts
 * runnerRightsLines({ churchwiki: { view: true } });
 * ```
 */
export function runnerRightsLines(granted: GrantedRights): readonly string[] {
  const rights = Object.entries(granted).flatMap(([module, names]) =>
    Object.keys(names).map((right) => `${quote(module)} ${quote(right)}`),
  );
  return [
    'Konto des Runners, Rechte gelesen mit ‹ct_whoami› und vermerkt im Audit:',
    rights.length === 0
      ? '  Rechte: keine.'
      : `  Rechte: ${rights.join(', ')}. Welche davon seine Routinen brauchen, prüft ‹ecclium doctor --runner›.`,
  ];
}

/**
 * The text when the rights of the runner could not be read.
 *
 * @param code - The code of the error of `ct_whoami`.
 * @returns The text.
 * @example
 * ```ts
 * runnerRightsFailedText('upstream');
 * ```
 */
export const runnerRightsFailedText = (code: string): string =>
  `Konto des Runners: Die Rechte liessen sich nicht lesen, Fehler ${quote(code)}. ‹ecclium doctor --runner› prüft sie später.`;

/** The text when ChurchTools gave the rights in a form Ecclium does not know. */
export const runnerRightsUnknownText =
  'Konto des Runners: ChurchTools gab die Rechte in einer Form, die Ecclium nicht kennt.';

/**
 * The lines after writing.
 *
 * @param summary - The name and port of the server and whether it signs in with OAuth.
 * @param summary.publicName - The name of the server, from `--public-name`.
 * @param summary.httpPort - The port on this machine, from `--http-port`.
 * @param summary.oauth - Whether a sign-in service was given.
 * @returns The lines.
 * @example
 * ```ts
 * summaryLines({ publicName: 'mcp.example.org', httpPort: '8765', oauth: false });
 * ```
 */
export function summaryLines(summary: {
  readonly publicName: string;
  readonly httpPort: string;
  readonly oauth: boolean;
}): readonly string[] {
  return [
    'Fertig. ecclium init hat server.env, runner.env, config/policy.yaml, config/providers.yaml, egress/targets.conf und die Dateien in secrets/server/ und secrets/runner/ geschrieben. Die Lesevorgänge mit ‹ct_whoami› stehen im Audit unter init-state/.',
    'Der Server liest nur. Schreiben schalten Sie bewusst ein, mit Zielen in config/policy.yaml (docs/policy.md). Routinen legen Sie in config/routines/ ab (docs/betrieb/runner-einrichten.md).',
    `Clients erreichen den Server über Caddy unter https://${summary.publicName}/mcp, auf diesem Rechner unter http://127.0.0.1:${summary.httpPort}/mcp.`,
    summary.oauth
      ? 'Clients mit OAuth melden sich beim Anmeldedienst an. Ein Bearer-Token für einen Client ohne OAuth legen Sie nach fix-perms mit token create an.'
      : 'Die Datei der Bearer-Tokens ist leer. Das Token für den ersten Client legen Sie nach fix-perms an, in eine Datei, die nur Sie lesen:',
    ...(summary.oauth
      ? []
      : [
          '  (umask 077 && docker compose run --rm -T cli token create <Name> > /pfad/zum/client-token)',
        ]),
    'Die nächsten Schritte:',
    '  docker compose --profile setup run --rm fix-perms',
    '  docker compose --profile tls up --detach --force-recreate',
    '  docker compose run --rm -T cli doctor --http',
    '  docker compose run --rm -T runner-cli doctor --runner',
  ];
}
