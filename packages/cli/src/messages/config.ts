/**
 * The German texts for problems and warnings of the configuration
 * (ADR 0055). The core reports only codes and names of variables; the
 * command line turns them into messages here. Every message says what
 * happens, why, and what the operator can do now. A message names
 * variables only by their names and never a value the operator entered: a
 * token can stand in the wrong variable. It may name values of the table.
 *
 * @packageDocumentation
 */
import { isProxy } from 'node:util/types';

import {
  type ConfigProblem,
  type ConfigProblemCode,
  type ConfigWarningCode,
  toolsetNames,
  variables,
} from '@ecclium/mcp-churchtools-core';

/**
 * A text from this catalog. Only the catalog makes one, through
 * {@link problemText}, {@link warningText} and the texts of the start over
 * stdio in `start.ts`, so the start notices refuse a plain string at the
 * type level. A cast or a type predicate still gets around that, which a
 * review has to catch.
 */
export type MessageText = string & { readonly __ecclium: 'MessageText' };

/** One message in its three parts, each one or more whole sentences. */
export interface Message {
  /** What happens or happened. */
  readonly what: string;
  /** Why. */
  readonly why: string;
  /** What the operator can do now. */
  readonly action: string;
}

// A name the loader may report: the prefix and capitals, digits and
// underscores, or one of the variables of Node.js it reports by name.
// Anything else is never put into a text.
const namePattern =
  /^ECCLIUM_[A-Z0-9_]{1,64}$|^NODE_TLS_REJECT_UNAUTHORIZED$|^NODE_DEBUG$|^NODE_OPTIONS$|^LOG_TOKENS$|^LOG_STREAM$/;

// The path of a field of the policy as the loader builds it, from names of
// letters and positions in lists, and a line of its YAML. Anything else is
// never put into a text.
const fieldPattern = /^[A-Za-z]{1,32}(?:\.[A-Za-z]{1,32}|\[\d{1,6}\])*$/;
const maxFieldLength = 200;
const maxLine = 1_000_000;

const quote = (name: string): string => `‹${name}›`;

/**
 * Writes a whole number as the texts of the command line show it, with an
 * apostrophe between groups of three digits from 1000 up: 4'096.
 *
 * @param value - A whole number, 0 or more.
 * @returns The digits with their separators.
 * @throws {TypeError} When the value is no safe whole number of 0 or more.
 * @example
 * ```ts
 * formatNumber(4096); // "4'096"
 * ```
 */
export function formatNumber(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('The number cannot be formatted.');
  }
  const digits = String(value);
  let text = '';
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) text += "'";
    text += digits.charAt(index);
  }
  return text;
}

// A field of a problem, read once and only as an own data property: a
// getter could give a checked name on one read and free text on the next.
const field = (record: object, key: string): unknown => {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && 'value' in descriptor
    ? (descriptor.value as unknown)
    : undefined;
};

const message = (what: string, why: string, action: string): Message =>
  Object.freeze({ what, why, action });

// The allowed values of a variable as German prose: ‹a› oder ‹b›.
const choiceList = (name: string | undefined): string => {
  const quoted = (
    variables.find((variable) => variable.name === name)?.choices ?? []
  ).map(quote);
  const last = quoted.pop();
  if (last === undefined) return '';
  return quoted.length === 0 ? last : `${quoted.join(', ')} oder ${last}`;
};

const url = quote('ECCLIUM_CHURCHTOOLS_URL');
// The address passes only as a canonical origin, which is far shorter than
// the bound of the table.
const urlLength =
  'Eine Adresse hat mit https, Host und Port höchstens 268 Zeichen.';
const tokenFile = quote('ECCLIUM_CHURCHTOOLS_TOKEN_FILE');
const tokenVariable = quote('ECCLIUM_CHURCHTOOLS_TOKEN');
const stateDir = quote('ECCLIUM_STATE_DIR');
const keysDir = quote('ECCLIUM_KEYS_DIR');
const killSwitchDir = quote('ECCLIUM_KILL_SWITCH_DIR');
const readOnly = quote('ECCLIUM_READ_ONLY');
// How writing stops without a restart, for server and runner alike
// (ADR 0029).
const writesOff = `Eine leere Datei ‹writes-off› im Ordner der Kill-Switches, ‹stop› im Zustandsordner oder dem Ordner aus ${killSwitchDir}, hält jedes Schreiben ohne Neustart an.`;
const snapshotsVariable = quote('ECCLIUM_SNAPSHOTS');
const confirmationVariable = quote('ECCLIUM_WRITE_CONFIRMATION');
const keyFile = quote('ECCLIUM_PSEUDONYM_KEY_FILE');
const previousKeyFile = quote('ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE');
const markerKeyVariable = quote('ECCLIUM_MARKER_KEY_FILE');
const markerKeyContent =
  'Hat Ecclium mit dem Schlüssel schon Seiten oder Abschnitte gekennzeichnet, stellen Sie die Datei aus der Sicherung wieder her, denn ein neuer Schlüssel macht jeden bisherigen Prüfcode ungültig. Sonst erzeugen Sie einen Schlüssel mit ‹openssl rand -hex 32› und schreiben ihn in die Datei.';
const keyCommand = '‹openssl rand -hex 32›';
// What belongs into a key file: a new key, or in the file of the previous
// key the one that was in use so far.
const keyContent = (raw: string | undefined): string =>
  raw === 'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE'
    ? 'Schreiben Sie den bisherigen Schlüssel unverändert hinein.'
    : `Erzeugen Sie einen Schlüssel mit ${keyCommand} und schreiben Sie ihn in die Datei.`;
const retention = quote('ECCLIUM_AUDIT_RETENTION_MONTHS');
const timeZoneVariable = quote('ECCLIUM_TIME_ZONE');
const toolsets = quote('ECCLIUM_TOOLSETS');
const personsToolset = quote('persons');
const eventsToolset = quote('events');
const apiToolset = quote('api');
// With all, there is no name to remove.
const insteadOfAll = `Steht dort ${quote('all')}, nennen Sie stattdessen die übrigen Toolsets einzeln.`;
// The names of the toolsets as German prose: ‹a›, ‹b› und ‹c›.
const toolsetList = `${toolsetNames.slice(0, -1).map(quote).join(', ')} und ${quote(toolsetNames.at(-1) ?? '')}`;
const auditDir = quote('audit');
const quotaDir = quote('quota');
const noPath =
  'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.';

// The texts for a folder of a purpose in the folder of keys (ADR 0031):
// the day keys of the snapshots or of the queue, which a reader could use
// to open what they encrypted.
const dayKeyFolder = (folder: string, holds: string) =>
  Object.freeze({
    symlink: (name = keysDir) =>
      message(
        `Der Ordner ${folder} im Ordner aus ${name} ist ein symbolischer Link.`,
        'Ein Link könnte auf einen fremden Ordner zeigen, deshalb folgt Ecclium ihm nicht.',
        `Entfernen Sie den Link. Ecclium legt den Ordner ${folder} selbst an.`,
      ),
    notDirectory: (name = keysDir) =>
      message(
        `Im Ordner aus ${name} ist ${folder} kein Ordner.`,
        `Ecclium legt im Ordner ${folder} die Tagesschlüssel ${holds} ab.`,
        `Verschieben Sie, was unter dem Namen ${folder} steht. Ecclium legt den Ordner selbst an.`,
      ),
    // A key another user could have read or placed is no key to trust, so
    // the folder goes, with what its keys encrypted.
    owner: (name = keysDir) =>
      message(
        `Der Ordner ${folder} im Ordner aus ${name} gehört einem anderen Benutzer.`,
        'Wem der Ordner gehört, der kann die Tagesschlüssel darin lesen, austauschen oder löschen.',
        `Entfernen Sie den Ordner ${folder}. Was seine Schlüssel verschlüsselten, lässt sich dann nicht mehr öffnen. Ecclium legt ihn als der Benutzer an, unter dem es läuft.`,
      ),
    mode: (name = keysDir) =>
      message(
        `Der Ordner ${folder} im Ordner aus ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
        'Dann könnten andere Benutzer die Tagesschlüssel lesen.',
        `Setzen Sie die Rechte von ${folder} mit «chmod 700» auf 700.`,
      ),
    unsafe: (name = keysDir) =>
      message(
        `Der Ordner ${folder} im Ordner aus ${name} liess sich nicht sicher prüfen.`,
        noPath,
        `Prüfen Sie Eigentümer und Rechte des Ordners aus ${name}.`,
      ),
  });
const snapshotKeys = dayKeyFolder(quote('snapshot'), 'der Snapshots');
const queueKeys = dayKeyFolder(quote('queue'), 'der Freigabe-Warteschlange');
const example = 'https://example.church.tools';
const policyFile = quote('ECCLIUM_POLICY_FILE');
const routinesDir = quote('ECCLIUM_ROUTINES_DIR');
const runnerTokensDir = quote('ECCLIUM_RUNNER_TOKENS_DIR');
const draftsDir = quote('ECCLIUM_DRAFTS_DIR');
const notifyFile = quote('ECCLIUM_NOTIFY_FILE');
const metricsFile = quote('ECCLIUM_RUNNER_METRICS_FILE');
const pingUrlFile = quote('ECCLIUM_RUNNER_PING_URL_FILE');
const httpTokensFile = quote('ECCLIUM_HTTP_TOKENS_FILE');
const httpAddress = quote('ECCLIUM_HTTP_ADDRESS');
const httpPort = quote('ECCLIUM_HTTP_PORT');
const allowedHosts = quote('ECCLIUM_ALLOWED_HOSTS');
const trustedProxies = quote('ECCLIUM_TRUSTED_PROXIES');
const metricsPort = quote('ECCLIUM_HTTP_METRICS_PORT');
const metricsAddress = quote('ECCLIUM_HTTP_METRICS_ADDRESS');
const metricsAllowedHosts = quote('ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS');
// Without a port of the metrics the server offers none (ADR 0073).
const noMetrics =
  'oder entfernen Sie die Variable, dann bietet der Server keine Metriken an.';
// The OAuth mode of the server over HTTP (ADR 0074).
const oauthIssuer = quote('ECCLIUM_OAUTH_ISSUER');
const oauthResource = quote('ECCLIUM_OAUTH_RESOURCE');
const oauthAlgorithms = quote('ECCLIUM_OAUTH_ALGORITHMS');
const oauthScopeRead = quote('ECCLIUM_OAUTH_SCOPE_READ');
const oauthScopeWrite = quote('ECCLIUM_OAUTH_SCOPE_WRITE');
const oauthKeysOrigin = quote('ECCLIUM_OAUTH_KEYS_ORIGIN');
const exampleIssuer = '‹https://login.example.org/realms/ecclium›';
const exampleResource = '‹https://mcp.example.org/mcp›';
const egressProxy = quote('ECCLIUM_EGRESS_PROXY');
const egress = quote('ECCLIUM_EGRESS');
const allowLan = quote('ECCLIUM_EGRESS_ALLOW_LAN');
const secretFileCheck = quote('ECCLIUM_SECRET_FILE_CHECK');
// The files whose owner and rights the switch leaves unchecked, in the
// words of the problem and the warning (ADR 0038).
const relaxedFiles =
  'Beim Token von ChurchTools, den Tokens des Runners und ihrem Ordner, der Datei der Tokens für HTTP, den Schlüsseln für Pseudonyme, die Kennzeichnung und die Modelle und der Adresse des Pings';
const providersFile = quote('ECCLIUM_PROVIDERS_FILE');
// Why the file of the providers matters (ADR 0033).
const providersReason =
  'Die Datei der Anbieter legt fest, an welches Sprachmodell in welchem Land der Runner Daten der Gemeinde schickt.';
const providersUnset =
  'Ohne die Variable startet keine Routine, die ein Modell braucht. Der Server über stdio braucht sie nicht.';
// What applies without a file of the policy (ADR 0032).
const policyDefault =
  'Dann gilt die Voreinstellung: Erlaubt ist, was das Dienstkonto darf, ausser bei Gruppen und Diensten, und das Lesebudget ist 200 Aufrufe je Tag.';
const policyReason =
  'Die Richtlinie legt fest, wohin Ecclium schreiben darf und wie viel es je Tag lesen darf.';

// The token file of an account of the runner (ADR 0033): the file of the
// account of the runner itself, or of an account the policy names in the
// field of the problem. The checks are those of the token file.
const runnerTokenFile =
  (cause: string, why: string, action: string) =>
  (name = runnerTokensDir, _raw?: string, at = ''): Message =>
    message(
      at === ''
        ? `Die Token-Datei ‹ct_token_runner› des Kontos des Runners im Ordner aus ${name} ${cause}`
        : `Die Token-Datei des Kontos, das die Richtlinie${at} nennt, im Ordner aus ${name} ${cause}`,
      why,
      action,
    );
const runnerTokenFileMissing =
  'Legen Sie im Ordner eine Datei an, deren Name aus ‹ct_token_› und dem Alias des Kontos besteht, etwa ‹ct_token_dienstplan›, für den Runner selbst ‹ct_token_runner›, mit dem Login-Token des Kontos und den Rechten 600.';
// A server writes to the wiki only with the toolset wiki, the runner
// whatever its toolsets (ADR 0033).
const wikiOfServer = `Beim Server genügt es auch, ‹wiki› aus ${quote('ECCLIUM_TOOLSETS')} zu nehmen; steht dort ‹all›, nennen Sie stattdessen die übrigen Toolsets einzeln. Der Runner schreibt seine Abschnitte immer ins Wiki.`;
// What the runner needs, which a server does not (ADR 0033, ADR 0034).
const runnerReason =
  'Der Runner führt Routinen ohne Aufsicht aus, deshalb startet er ohne diese Angabe nicht, statt mit einer Voreinstellung zu rechnen.';

// Where an option of TLS was found: in NODE_OPTIONS, which the loader then
// names, or else among the options Node.js was started with.
const optionFound = (
  option: string,
  raw: string | undefined,
  why: string,
): Message =>
  raw === 'NODE_OPTIONS'
    ? message(
        `Die Option ${quote(option)} steht in ${quote(raw)}.`,
        why,
        `Entfernen Sie die Option aus ${quote(raw)} in der Konfiguration des KI-Assistenten.`,
      )
    : message(
        `Node.js läuft mit der Option ${quote(option)}.`,
        why,
        'Entfernen Sie die Option aus dem Befehl, mit dem der KI-Assistent Ecclium startet.',
      );

// The texts for a file with a key: of the pseudonyms (ADR 0069) or of the
// check codes of the marking (ADR 0032). Both go through the reader of the
// token file, so they share every reason; what the key is for changes three
// sentences.
const keyFileTexts = (
  fallback: string,
  purpose: {
    /** What is missing without the file. */
    readonly missing: string;
    /** What is gone on a system that cannot read the file safely. */
    readonly platform: string;
    /** What a reader of the key could do. */
    readonly mode: string;
    /**
     * What belongs into a file that is empty or holds no key, after the
     * name of the variable as the loader reported it.
     */
    readonly content: (raw: string | undefined) => string;
  },
) =>
  Object.freeze({
    relative: (name = fallback) =>
      message(
        `Der Pfad zur Schlüsseldatei in ${name} ist nicht absolut.`,
        'Der KI-Assistent startet Ecclium aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
        'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
      ),
    platform: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} lässt sich auf diesem System nicht sicher lesen.`,
        'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows. Einen anderen Weg für den Schlüssel gibt es nicht.',
        `Entfernen Sie ${name}. ${purpose.platform}`,
      ),
    missing: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} gibt es nicht.`,
        purpose.missing,
        `Prüfen Sie den Pfad in ${name}.`,
      ),
    symlink: (name = fallback) =>
      message(
        `Der Pfad zur Schlüsseldatei in ${name} endet in einem symbolischen Link.`,
        'Ein Link könnte auf eine fremde Datei zeigen, deshalb folgt Ecclium ihm nicht.',
        'Geben Sie den Pfad der Datei selbst an.',
      ),
    unreadable: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} lässt sich nicht lesen.`,
        'Dem Benutzer, unter dem Ecclium läuft, fehlt das Recht dazu.',
        'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 600.',
      ),
    notRegular: (name = fallback) =>
      message(
        `Der Pfad in ${name} zeigt nicht auf eine gewöhnliche Datei.`,
        'Ein Ordner, ein Gerät oder eine Pipe enthält keinen Schlüssel, und aus einer Pipe zu lesen könnte den Start aufhalten.',
        'Geben Sie den Pfad einer gewöhnlichen Datei an.',
      ),
    owner: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} gehört einem anderen Benutzer.`,
        'Wem eine Datei gehört, der kann den Schlüssel darin austauschen.',
        'Legen Sie die Datei als der Benutzer an, unter dem Ecclium läuft.',
      ),
    mode: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
        purpose.mode,
        'Setzen Sie die Rechte der Datei mit «chmod 600» auf 600.',
      ),
    tooLarge: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} ist zu gross.`,
        `Sie hat mehr als ${formatNumber(4098)} Bytes, ein Schlüssel hat aber nur 64 Zeichen.`,
        'Prüfen Sie, ob die Datei nur den Schlüssel enthält.',
      ),
    empty: (name = fallback, raw?: string) =>
      message(
        `Die Schlüsseldatei in ${name} ist leer.`,
        'Sie enthält keinen Schlüssel, höchstens einen Zeilenumbruch.',
        purpose.content(raw),
      ),
    bom: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} beginnt mit einer Byte-Order-Markierung.`,
        'Manche Editoren setzen sie beim Speichern. Sie gehört nicht zum Schlüssel, und Ecclium entfernt sie nicht von sich aus.',
        'Speichern Sie die Datei als UTF-8 ohne BOM oder als reinen Text.',
      ),
    characters: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} enthält Zeichen, die in einem Schlüssel nicht vorkommen.`,
        'Erlaubt sind 64 Zeichen aus 0 bis 9 und a bis f und ein einziger Zeilenumbruch am Ende. Leerzeichen, Tabulatoren und weitere Zeilen gehören nicht dazu.',
        'Prüfen Sie die Datei, vielleicht steht dort mehr als der Schlüssel.',
      ),
    unsafe: (name = fallback) =>
      message(
        `Die Schlüsseldatei in ${name} liess sich nicht sicher öffnen.`,
        'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
        'Prüfen Sie den Pfad und die Ordner darüber.',
      ),
    invalid: (name = fallback, raw?: string) =>
      message(
        `Die Schlüsseldatei in ${name} enthält keinen gültigen Schlüssel.`,
        'Ein Schlüssel hat genau 64 Zeichen aus 0 bis 9 und a bis f in Kleinbuchstaben, und nicht alle seine Bytes sind gleich.',
        purpose.content(raw),
      ),
  });
// The texts for the file with the ping URL of the runner (ADR 0009). It
// goes through the reader of the token file as well, but holds an address
// whose path works like a secret, not a key.
const pingUrlFileSubject = (name: string): string =>
  `Die Datei mit der Ping-URL in ${name}`;
const pingUrlContent =
  'Schreiben Sie die Ping-URL Ihrer Prüfung bei Healthchecks in die Datei, etwa ‹https://hc-ping.com/<uuid>›, und sonst nichts.';
const pingUrlFileTexts = Object.freeze({
  relative: (name = pingUrlFile) =>
    message(
      `Der Pfad zur Datei mit der Ping-URL in ${name} ist nicht absolut.`,
      'Ecclium weiss nicht, aus welchem Ordner es aufgerufen wird, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  platform: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} lässt sich auf diesem System nicht sicher lesen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows. Einen anderen Weg für die Ping-URL gibt es nicht.',
      `Entfernen Sie ${name}. Der Runner sendet dann keinen Ping.`,
    ),
  missing: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} gibt es nicht.`,
      'Ohne sie startet der Runner nicht, statt still ohne Meldung an Ihre Überwachung zu laufen.',
      `Prüfen Sie den Pfad in ${name} oder entfernen Sie die Variable.`,
    ),
  symlink: (name = pingUrlFile) =>
    message(
      `Der Pfad zur Datei mit der Ping-URL in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf eine fremde Datei zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad der Datei selbst an.',
    ),
  unreadable: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} lässt sich nicht lesen.`,
      'Dem Benutzer, unter dem der Runner läuft, fehlt das Recht dazu.',
      'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 600.',
    ),
  notRegular: (name = pingUrlFile) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf eine gewöhnliche Datei.`,
      'Ein Ordner, ein Gerät oder eine Pipe enthält keine Ping-URL, und aus einer Pipe zu lesen könnte den Start aufhalten.',
      'Geben Sie den Pfad einer gewöhnlichen Datei an.',
    ),
  owner: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} gehört einem anderen Benutzer.`,
      'Wem die Datei gehört, der kann die Adresse darin austauschen und die Meldungen des Runners an ein anderes Ziel lenken.',
      'Legen Sie die Datei als der Benutzer an, unter dem der Runner läuft.',
    ),
  mode: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
      'Wer die Ping-URL kennt, kann Ihrer Überwachung einen Erfolg oder einen Fehler melden.',
      'Setzen Sie die Rechte der Datei mit «chmod 600» auf 600.',
    ),
  tooLarge: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} ist zu gross.`,
      `Sie hat mehr als ${formatNumber(4098)} Bytes, eine Ping-URL aber nur einige hundert Zeichen.`,
      'Prüfen Sie, ob die Datei nur die Ping-URL enthält.',
    ),
  empty: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} ist leer.`,
      'Sie enthält keine Adresse, höchstens einen Zeilenumbruch.',
      pingUrlContent,
    ),
  bom: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} beginnt mit einer Byte-Order-Markierung.`,
      'Manche Editoren setzen sie beim Speichern. Sie gehört nicht zur Adresse, und Ecclium entfernt sie nicht von sich aus.',
      'Speichern Sie die Datei als UTF-8 ohne BOM oder als reinen Text.',
    ),
  characters: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} enthält Zeichen, die in einer Ping-URL nicht vorkommen.`,
      'Erlaubt sind sichtbare ASCII-Zeichen und ein einziger Zeilenumbruch am Ende. Leerzeichen, Tabulatoren und weitere Zeilen gehören nicht dazu.',
      'Prüfen Sie die Datei, vielleicht steht dort mehr als die Adresse.',
    ),
  unsafe: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} liess sich nicht sicher öffnen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      'Prüfen Sie den Pfad und die Ordner darüber.',
    ),
  invalid: (name = pingUrlFile) =>
    message(
      `${pingUrlFileSubject(name)} enthält keine Adresse, die Ecclium annimmt.`,
      'Ecclium nimmt nur ‹https› mit einem Namen, der einen Punkt hat. Die Adresse hat keine IP-Adresse, keinen Benutzer, keine Query und kein Fragment, und ihr Pfad hat höchstens 251 Zeichen und endet nicht mit ‹/›. Ecclium ändert die Adresse nicht: Der Host steht in kleinen Buchstaben, und der Port 443 fehlt.',
      pingUrlContent,
    ),
});

const pseudonymKeyFile = keyFileTexts(keyFile, {
  missing: 'Ohne die Datei hat Ecclium keinen Schlüssel für Pseudonyme.',
  platform: 'Pseudonyme gibt es auf diesem System nicht.',
  mode: 'Wer den Schlüssel liest, kann jedes Pseudonym in die Kennung einer Person zurückübersetzen.',
  content: keyContent,
});
const markerKeyFile = keyFileTexts(markerKeyVariable, {
  missing:
    'Ohne die Datei hat Ecclium keinen Schlüssel für den Prüfcode der Kennzeichnung.',
  platform:
    'Neue Seiten und Abschnitte im Wiki legt Ecclium auf diesem System nicht an.',
  mode: 'Wer den Schlüssel liest, kann Abschnitte im Wiki als eigene von Ecclium ausgeben.',
  // A new key makes every check code written so far invalid, so the one
  // in use comes back from its backup (ADR 0032).
  content: () => markerKeyContent,
});

// One function per code. It gets the quoted name of the variable and the
// name itself, or undefined for both when the problem names none or a name
// that breaks the pattern, and for a problem of the file of the policy
// where it lies, such as « im Feld ‹interactive.readBudgetPerDay›» or
// « in Zeile 3», else an empty text.
const problems: Readonly<
  Record<
    ConfigProblemCode,
    (name: string | undefined, raw: string | undefined, at: string) => Message
  >
> = Object.freeze({
  unknown_variable: (name) =>
    name === undefined
      ? message(
          'Eine Variable mit dem Präfix ECCLIUM_ ist unbekannt. Ihr Name wird nicht gezeigt.',
          'Er enthält andere Zeichen als Grossbuchstaben, Ziffern und Unterstriche oder ist zu lang. Jede Variable mit diesem Präfix muss Ecclium bekannt sein, damit kein Tippfehler unbemerkt bleibt.',
          'Prüfen Sie die Namen in der Umgebung, die mit ECCLIUM_ beginnen.',
        )
      : message(
          `Die Variable ${name} ist unbekannt.`,
          'Jede Variable mit dem Präfix ECCLIUM_ muss Ecclium bekannt sein, damit kein Tippfehler unbemerkt bleibt.',
          'Prüfen Sie die Schreibweise oder entfernen Sie die Variable.',
        ),
  miscased_variable: (name) =>
    message(
      `${name ?? 'Eine Variable'} ist in einer anderen Schreibweise gesetzt.`,
      'Ecclium liest nur die genaue Schreibweise in Grossbuchstaben und übernimmt den Wert deshalb nicht.',
      name === undefined
        ? 'Schreiben Sie den Namen in Grossbuchstaben.'
        : `Schreiben Sie den Namen genau als ${name}.`,
    ),
  // A variable under its former name and its current one: neither value
  // wins silently (ADR 0055).
  renamed_variable_conflict: (name) =>
    message(
      `${name ?? 'Eine Variable'} ist unter dem neuen und unter dem alten Namen gesetzt.`,
      'Der alte Name gilt nur noch eine Minor-Version lang. Ecclium weiss nicht, welcher der beiden Werte gemeint ist.',
      'Entfernen Sie die Variable mit dem alten Namen. Welcher es ist, steht im Abschnitt «Umbenannte Variablen» von ‹docs/configuration.md›.',
    ),
  // Refused whatever its value, so that no configuration loses its search
  // tools without a word (ADR 0062).
  search_tools_replaced: (name = quote('ECCLIUM_SEARCH_TOOLS')) =>
    message(
      `Die Variable ${name} gibt es nicht mehr.`,
      `An ihre Stelle tritt ${toolsets}. Ecclium übergeht sie nicht still, damit die Suchtools nicht unbemerkt wegfallen.`,
      `Ersetzen Sie ${quote('ECCLIUM_SEARCH_TOOLS=true')} durch ${quote('ECCLIUM_TOOLSETS=persons')} oder entfernen Sie die Variable.`,
    ),
  tls_check_disabled: (name = quote('NODE_TLS_REJECT_UNAUTHORIZED')) =>
    message(
      `Die Variable ${name} hat den Wert 0.`,
      'Damit prüfte Node.js die Zertifikate von ChurchTools nicht mehr, und das Token könnte an einen fremden Server gehen.',
      'Entfernen Sie die Variable aus der Konfiguration des KI-Assistenten.',
    ),
  debug_output_enabled: (name = quote('NODE_DEBUG')) =>
    message(
      `Die Variable ${name} schaltet die Diagnose von Node.js ein.`,
      'Damit schriebe Node.js am Protokoll vorbei nach stderr, je nach Sektion Adresse, Pfad und Suchbegriffe jeder Anfrage an ChurchTools oder Teile der Antworten.',
      'Entfernen Sie die Variable aus der Konfiguration des KI-Assistenten.',
    ),
  // The library for YAML reads both as true for any value but an empty one
  // (ADR 0032, ADR 0033).
  yaml_debug_output_enabled: (name = quote('LOG_TOKENS')) =>
    message(
      `Die Variable ${name} ist gesetzt, und ${policyFile} oder ${routinesDir} nennt Dateien in YAML.`,
      'Damit schriebe die Bibliothek für YAML jeden Teil dieser Dateien nach stdout, über stdio am Protokoll vorbei, so dass der KI-Assistent die Verbindung zu Ecclium verlöre.',
      'Entfernen Sie die Variable aus der Konfiguration von Ecclium.',
    ),
  tls_keylog_enabled: (_name, raw) =>
    optionFound(
      '--tls-keylog',
      raw,
      'Damit schriebe Node.js die Schlüssel jeder TLS-Verbindung in eine Datei, und wer zusätzlich den Verkehr mitschneidet, könnte das Token lesen.',
    ),
  tls_trace_enabled: (_name, raw) =>
    optionFound(
      '--trace-tls',
      raw,
      'Damit schriebe Node.js den Ablauf jeder TLS-Verbindung zu ChurchTools am Protokoll vorbei nach stderr.',
    ),
  debugger_enabled: (_name, raw) =>
    optionFound(
      '--inspect',
      raw,
      'Diese Option oder eine verwandte wie ‹--inspect-brk›, ‹--inspect-wait› oder ‹--inspect-port› öffnet den Debugger von Node.js. Wer seinen Port erreicht, führt Code in Ecclium aus und liest die Tokens aus dem Speicher.',
    ),
  empty_value: (name) =>
    message(
      `${name ?? 'Eine Variable'} ist leer.`,
      'Ein leerer Wert gilt nicht als «nicht gesetzt», weil er meist aus einem Fehler in der Konfiguration stammt.',
      'Geben Sie einen Wert an oder entfernen Sie die Variable.',
    ),
  value_too_long: (name, raw) => {
    const variable = variables.find((entry) => entry.name === raw);
    return message(
      `Der Wert von ${name ?? 'einer Variable'} ist zu lang.`,
      variable === undefined
        ? 'Jede Variable hat eine Höchstlänge, und kein Wert wird gekürzt.'
        : raw === 'ECCLIUM_CHURCHTOOLS_URL'
          ? urlLength
          : `Erlaubt sind höchstens ${formatNumber(variable.maxLength)} Zeichen, und kein Wert wird gekürzt.`,
      'Prüfen Sie den Wert, vielleicht steht dort etwas anderes als gedacht.',
    );
  },
  invalid_choice: (name, raw) => {
    const choices = choiceList(raw);
    return message(
      `Der Wert von ${name ?? 'einer Variable'} ist nicht erlaubt.`,
      choices === ''
        ? 'Erlaubt sind nur die Werte aus der Dokumentation, in genau dieser Schreibweise.'
        : `Erlaubt sind genau ${choices}${
            // off is refused over HTTP (ADR 0055).
            raw === 'ECCLIUM_REDACTION'
              ? ', ‹off› nur im Betrieb über stdio,'
              : ','
          } in dieser Schreibweise.`,
      'Setzen Sie einen der erlaubten Werte.',
    );
  },
  // The switch is a feature of the official image, never of a host where
  // other users may read or replace the files (ADR 0038).
  secret_file_check_outside_image: (name = secretFileCheck) =>
    message(
      `${name} steht auf ‹relaxed›, aber Ecclium läuft nicht im offiziellen Image.`,
      `Die Lockerung gilt nur im offiziellen Image, in dem kein anderer Benutzer läuft. ${relaxedFiles} liesse sie Eigentümer und Rechte ungeprüft. Auf einem anderen System könnten andere Benutzer die Dateien lesen oder ersetzen.`,
      `Entfernen Sie ${name} und legen Sie die Dateien Ihrem Benutzer mit den Rechten 600 ab.`,
    ),
  invalid_toolsets: (name = toolsets) =>
    message(
      `Der Wert von ${name} ist nicht erlaubt.`,
      `Erlaubt ist eine mit Komma getrennte Liste aus ${toolsetList}, jeder Name höchstens einmal und ohne Leerzeichen, oder ‹all› allein für alle ausser ${apiToolset}, oder ‹all,api› für alle. Ein leerer Wert schaltet kein Toolset ein.`,
      'Setzen Sie eine solche Liste, etwa ‹persons,wiki›, oder entfernen Sie die Variable.',
    ),
  time_zone_invalid: (name = timeZoneVariable) =>
    message(
      `Der Wert von ${name} ist keine Zeitzone, die Ecclium kennt.`,
      'Erlaubt ist ‹UTC› oder der Name einer Zeitzone aus Gebiet und Ort, in dieser Schreibweise, etwa ‹Europe/Zurich› oder ‹Europe/Berlin›. Eine Angabe wie ‹+01:00› oder eine Zone mit festem Abstand wie ‹Etc/GMT+1› kennt keine Sommerzeit, und eine Abkürzung wie ‹CET› nennt keinen Ort. Beides nimmt Ecclium nicht an.',
      'Setzen Sie die Zeitzone der ChurchTools-Installation oder entfernen Sie die Variable, dann zeigt Ecclium die Zeiten in UTC.',
    ),
  routines_dir_invalid: (name = routinesDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut oder nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit der Runner genau den Ordner liest, den Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  runner_tokens_dir_invalid: (name = runnerTokensDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut oder nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit der Runner die Token genau aus dem Ordner liest, den Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  // The runner writes drafts with personal data there (ADR 0033), so the
  // path must name exactly one folder.
  drafts_dir_invalid: (name = draftsDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut oder nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit der Runner die Entwürfe mit Personendaten genau in den Ordner schreibt, den Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  // A draft or a notice must not spoil a file of Ecclium or sit beside a
  // secret (ADR 0033).
  drafts_dir_overlap: (name = draftsDir) =>
    message(
      `Der Ordner in ${name} ist der Zustandsordner, enthält ihn, oder er liegt in einem Ordner, den Ecclium selbst füllt: im Ordner der Schlüssel, im Ordner der Token-Dateien oder in einem der Ordner ‹audit›, ‹quota›, ‹snapshots›, ‹queue›, ‹runner› oder ‹stop› des Zustandsordners. Oder er liegt im Ordner der Kill-Switches aus ${killSwitchDir}.`,
      'Ein Entwurf darf keine Datei von Ecclium verderben und nicht neben Schlüsseln und Login-Token liegen.',
      'Wählen Sie einen eigenen Ordner, etwa ‹output› im Zustandsordner oder einen Ordner daneben.',
    ),
  notify_file_overlap: (name = notifyFile) =>
    message(
      `Die Datei in ${name} liegt in einem Ordner, den Ecclium selbst füllt: im Ordner der Schlüssel, im Ordner der Token-Dateien oder in einem der Ordner ‹audit›, ‹quota›, ‹snapshots›, ‹queue›, ‹runner› oder ‹stop› des Zustandsordners. Oder sie liegt im Ordner der Kill-Switches aus ${killSwitchDir} oder ist die Datei mit der Ping-URL.`,
      'Eine Zeile, die der Runner an eine Audit-Datei, eine Token-Datei oder die Datei mit der Ping-URL anhängte, verdürbe deren Kette, das Konto oder die Adresse.',
      'Wählen Sie eine Datei ausserhalb dieser Ordner, etwa im Zustandsordner selbst oder in einem Ordner für Logs.',
    ),
  notify_file_invalid: (name = notifyFile) =>
    message(
      `Der Pfad in ${name} ist nicht absolut oder nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit der Runner die Meldungen genau an die Datei anhängt, die Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  metrics_file_overlap: (name = metricsFile) =>
    message(
      `Die Datei in ${name} liegt in einem Ordner, den Ecclium selbst füllt, oder im Ordner der Routinen, oder sie ist eine andere Datei der Konfiguration, etwa die Datei der Meldungen, die Richtlinie oder eine Schlüsseldatei.`,
      'Der Runner ersetzt die Metrikdatei nach jedem Durchgang ganz. An einem dieser Orte löschte er eine Datei von Ecclium, die Meldungen oder einen Schlüssel.',
      'Wählen Sie eine eigene Datei ausserhalb der Ordner der Schlüssel und der Token-Dateien und der Ordner ‹audit›, ‹quota›, ‹snapshots›, ‹queue›, ‹runner› und ‹stop› des Zustandsordners und ausserhalb des Ordners aus ‹ECCLIUM_KILL_SWITCH_DIR›, etwa ‹runner.prom› im Zustandsordner selbst oder in einem eigenen Ordner.',
    ),
  metrics_file_invalid: (name = metricsFile) =>
    message(
      `Der Pfad in ${name} ist nicht absolut, nicht in seiner eindeutigen Form geschrieben, oder der Name der Datei hat andere Zeichen als die einer privaten Datei von Ecclium.`,
      'Ecclium normalisiert nichts, damit der Runner genau die Datei ersetzt, die Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›. Der Name der Datei beginnt mit einem Buchstaben oder einer Ziffer und hat höchstens 128 Zeichen aus Buchstaben ohne Umlaute, Ziffern, Punkt, Bindestrich und Unterstrich, etwa ‹runner.prom›.',
    ),
  // The file of the bearer tokens of the server over HTTP (ADR 0074).
  http_tokens_file_invalid: (name = httpTokensFile) =>
    message(
      `Der Pfad in ${name} ist nicht absolut oder nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit Server und ‹ecclium token› genau die Datei lesen, die Sie angeben, und der Start weiss nicht, aus welchem Ordner er aufgerufen wird.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›, etwa ‹/config/http-tokens.yaml›.',
    ),
  http_tokens_file_required: (name = httpTokensFile) =>
    message(
      `${name} ist nicht gesetzt.`,
      '‹ecclium token› legt die Bearer-Tokens in dieser Datei ab, und nur dort sucht der Server über HTTP nach ihnen. Ohne Anmeldung gibt es keinen Server über HTTP.',
      'Setzen Sie die Variable auf den absoluten Pfad der Datei, etwa ‹/config/http-tokens.yaml›. Fehlt die Datei, legt ‹ecclium token create› sie an.',
    ),
  // The server over HTTP (ADR 0073, ADR 0074).
  http_address_invalid: (name = httpAddress) =>
    message(
      `Der Wert in ${name} ist keine ausgeschriebene IP-Adresse.`,
      'Der Server über HTTP bindet nur an eine IP-Adresse, nie an einen Namen wie ‹localhost›, damit die Adresse nicht von einer Auflösung abhängt.',
      'Geben Sie eine IPv4-Adresse wie ‹127.0.0.1› oder ‹0.0.0.0› an, oder eine IPv6-Adresse ohne Klammern wie ‹::1›, oder entfernen Sie die Variable für ‹127.0.0.1›.',
    ),
  http_port_invalid: (name = httpPort) =>
    message(
      `Der Wert in ${name} ist kein Port von 1 bis 65'535.`,
      'Ecclium liest den Port Zeichen für Zeichen. Port 0 lässt das System einen Port wählen, und ein Client wüsste dann nicht, wohin er sich verbinden soll.',
      "Geben Sie eine ganze Zahl von 1 bis 65'535 ohne führende Null an, oder entfernen Sie die Variable, dann gilt der voreingestellte Port, etwa in ‹127.0.0.1:8765›.",
    ),
  allowed_hosts_invalid: (name = allowedHosts) =>
    message(
      `Die Liste in ${name} ist keine gültige Liste von Hosts.`,
      'Jeder Eintrag ist ein Name oder eine IP-Adresse in eindeutiger Schreibweise, mit oder ohne Port, ohne Schema und ohne Pfad. Der Server vergleicht ‹Host› und ‹Origin› jeder Anfrage genau mit diesen Einträgen.',
      'Trennen Sie die Einträge mit Kommas, etwa ‹mcp.example.org› oder ‹mcp.example.org:8443, 127.0.0.1:8765›, ohne leeren Eintrag und ohne ‹https://›.',
    ),
  // The ranges of the trusted proxies of the rate limit (ADR 0073). The
  // report names neither the entry nor its place.
  trusted_proxies_invalid: (name = trustedProxies) =>
    message(
      `Die Liste in ${name} ist keine gültige Liste von Adressen und Bereichen.`,
      'Jeder Eintrag ist eine IP-Adresse oder ein Bereich in eindeutiger Schreibweise, etwa ‹10.0.0.0/8› oder ‹fd00::/8›, ohne Klammern und ohne Port, und nach der Länge des Bereichs ist kein Bit gesetzt. Ein Bereich ist höchstens so weit wie ‹10.0.0.0/8› bei IPv4 und ‹fc00::/7› bei IPv6, sonst könnte jeder Client darin seine Adresse selbst wählen. Höchstens 32 Einträge.',
      'Nennen Sie die Adresse Ihres Reverse-Proxys oder das Netz, aus dem er verbindet, mit Kommas getrennt, etwa ‹10.0.0.0/8›.',
    ),
  http_address_needs_allowed_hosts: (name = httpAddress) =>
    message(
      `${name} nennt eine Adresse ausserhalb von Loopback, aber ${allowedHosts} ist nicht gesetzt.`,
      'Ohne Liste nimmt der Server nur die Namen von Loopback an. An einer Adresse, die andere erreichen, könnte eine fremde Webseite ihn sonst über DNS-Rebinding ansprechen.',
      `Setzen Sie ${allowedHosts} auf die Namen, unter denen Clients den Server erreichen, oder binden Sie mit ‹127.0.0.1› nur an Loopback.`,
    ),
  http_state_dir_required: (name = stateDir) =>
    message(
      `${name} ist für den Server über HTTP nicht gesetzt.`,
      'Im Zustandsordner liegen die Audit-Datei, die Zähler des Lesebudgets und der Tag der letzten Verwendung jedes Tokens. Über HTTP nutzen mehrere Clients denselben Server, und jeder Aufruf gehört ins Protokoll.',
      `Setzen Sie ${name} auf einen Ordner Ihres Benutzers mit den Rechten 700, der zwischen zwei Starts erhalten bleibt.`,
    ),
  // A server over HTTP that writes looks for its kill switches only in a
  // folder the operator names, like the runner (ADR 0036, ADR 0073).
  http_kill_switch_dir_required: (name = killSwitchDir) =>
    message(
      `${readOnly} ist ‹false›, aber ${name} ist für den Server über HTTP nicht gesetzt.`,
      'In diesem Ordner liegen die Kill-Switches, mit denen Sie das Schreiben ohne Neustart anhalten. Der Server über HTTP läuft meist in einem Container und sucht sie deshalb nur in einem Ordner, den Sie ausdrücklich nennen, damit er nie einen anderen Ordner liest als den, in dem Sie sie anlegen.',
      `Legen Sie einen Ordner an, in dem nur sein Besitzer schreiben darf, und nennen Sie ihn in ${name}, im Container ‹/config/stop›. Oder setzen Sie ${readOnly} auf ‹true›.`,
    ),
  // The second port of the server over HTTP, for /metrics without a
  // sign-in (ADR 0073). The report names neither a value nor an entry.
  http_metrics_port_invalid: (name = metricsPort) =>
    message(
      `Der Wert in ${name} ist kein Port von 1 bis 65'535.`,
      'Ecclium liest den Port Zeichen für Zeichen. Port 0 lässt das System einen Port wählen, und Ihre Überwachung wüsste dann nicht, wo sie die Metriken abfragen soll.',
      `Geben Sie eine ganze Zahl von 1 bis 65'535 ohne führende Null an, die nicht der Port aus ${httpPort} ist, ${noMetrics}`,
    ),
  http_metrics_address_invalid: (name = metricsAddress) =>
    message(
      `Der Wert in ${name} ist keine ausgeschriebene IP-Adresse.`,
      'Der Port der Metriken bindet nur an eine IP-Adresse, nie an einen Namen wie ‹localhost›, damit die Adresse nicht von einer Auflösung abhängt.',
      'Geben Sie eine IPv4-Adresse wie ‹127.0.0.1› oder ‹0.0.0.0› an, oder eine IPv6-Adresse ohne Klammern wie ‹::1›, oder entfernen Sie die Variable für ‹127.0.0.1›.',
    ),
  metrics_allowed_hosts_invalid: (name = metricsAllowedHosts) =>
    message(
      `Die Liste in ${name} ist keine gültige Liste von Hosts.`,
      `Jeder Eintrag ist ein Name oder eine IP-Adresse in eindeutiger Schreibweise, mit oder ohne Port, ohne Schema und ohne Pfad, wie in ${allowedHosts}. Der Port der Metriken vergleicht ‹Host› jeder Anfrage genau mit diesen Einträgen.`,
      'Trennen Sie die Einträge mit Kommas, etwa ‹metrics.example.org:9464› oder ‹metrics.example.org:9464, 127.0.0.1:9464›, ohne leeren Eintrag und ohne ‹http://›.',
    ),
  http_metrics_address_needs_allowed_hosts: (name = metricsAddress) =>
    message(
      `${name} nennt eine Adresse ausserhalb von Loopback, aber ${metricsAllowedHosts} ist nicht gesetzt.`,
      'Ohne Liste nimmt der Port der Metriken nur die Namen von Loopback an. An einer Adresse, die andere erreichen, könnte eine fremde Webseite ihn sonst über DNS-Rebinding ansprechen.',
      `Setzen Sie ${metricsAllowedHosts} auf die Namen mit dem Port, unter denen Ihre Überwachung den Port der Metriken erreicht, etwa ‹metrics.example.org:9464›, oder binden Sie mit ‹127.0.0.1› nur an Loopback.`,
    ),
  http_metrics_port_taken: (name = metricsPort) =>
    message(
      `${name} nennt denselben Port, an dem der Server über HTTP MCP anbietet.`,
      'MCP und Metriken brauchen je einen eigenen Port: MCP antwortet nur nach einer Anmeldung, die Metriken antworten ohne Anmeldung, und ein Port lässt sich nur einmal belegen.',
      `Wählen Sie für ${name} einen anderen Port als den des Servers aus ${httpPort}, ${noMetrics}`,
    ),
  // The OAuth mode of the server over HTTP (ADR 0074). The report names
  // the variable, never its value.
  oauth_issuer_invalid: (name = oauthIssuer) =>
    message(
      `Der Wert in ${name} ist kein Aussteller, den Ecclium annimmt.`,
      'Der Aussteller beginnt mit ‹https://› und nennt einen Namen mit Punkt, keine IP-Adresse und nicht ‹localhost›, allenfalls einen Port und einen Pfad ohne Query, Fragment und kodierte Zeichen, alles in seiner eindeutigen Form. Der Server vergleicht ihn Zeichen für Zeichen mit dem Aussteller jedes Tokens.',
      `Setzen Sie ${name} genau auf den Wert ‹issuer› aus den Metadaten Ihres Anmeldediensts, bei Keycloak etwa ${exampleIssuer}.`,
    ),
  oauth_resource_invalid: (name = oauthResource) =>
    message(
      `Der Wert in ${name} ist keine Adresse des Servers, die Ecclium annimmt.`,
      'Die Adresse besteht genau aus ‹https://›, dem Host mit oder ohne Port und ‹/mcp›, in Kleinbuchstaben, ohne den Port 443 und ohne Schrägstrich am Ende. Mit ‹http://› gilt sie nur für ‹localhost›, ‹127.0.0.1› und ‹[::1]›. Jedes Token muss genau diese Adresse als Audience nennen.',
      `Setzen Sie ${name} auf die Adresse, die Sie im Connector des Clients eintragen, etwa ${exampleResource}.`,
    ),
  oauth_algorithms_invalid: (name = oauthAlgorithms) =>
    message(
      `Die Liste in ${name} ist keine gültige Liste von Algorithmen.`,
      'Erlaubt sind nur die Algorithmen mit öffentlichem Schlüssel, die ‹docs/configuration.md› nennt, etwa ‹ES256›, ‹EdDSA› und ‹RS256›, jeder höchstens einmal und mit Komma ohne Leerzeichen getrennt. Einen Algorithmus mit gemeinsamem Geheimnis wie ‹HS256› und ‹none› nimmt der Server nie an.',
      'Nennen Sie die Algorithmen, mit denen Ihr Anmeldedienst signiert, etwa ‹ES256› oder ‹RS256›, oder entfernen Sie die Variable, dann gilt ‹ES256,EdDSA›.',
    ),
  oauth_scope_invalid: (name = oauthScopeRead) =>
    message(
      `Der Wert in ${name} ist kein Name eines Scopes.`,
      'Ein Scope hat 1 bis 128 Zeichen, nach OAuth 2.0 nur sichtbare Zeichen aus ASCII ohne Leerzeichen, Anführungszeichen und Backslash. Der Server sucht ihn im Claim ‹scope› jedes Tokens.',
      `Setzen Sie den Namen, den Ihr Anmeldedienst vergibt, etwa ‹ecclium:read› für ${oauthScopeRead} und ‹ecclium:write› für ${oauthScopeWrite}, oder entfernen Sie die Variable für diese Voreinstellung.`,
    ),
  oauth_scopes_same: (name = oauthScopeWrite) =>
    message(
      `${oauthScopeRead} und ${name} nennen denselben Scope.`,
      'Der Scope zum Schreiben schaltet die Schreib-Tools frei. Mit demselben Namen dürfte jedes Token schreiben, das nur lesen soll.',
      'Geben Sie den beiden Variablen verschiedene Namen, etwa ‹ecclium:read› und ‹ecclium:write›.',
    ),
  oauth_issuer_required: (name = oauthResource) =>
    message(
      `${name} ist gesetzt, aber ${oauthIssuer} nicht.`,
      'Erst der Aussteller schaltet den OAuth-Modus ein. Ohne ihn bliebe diese Einstellung ohne Wirkung, und Ecclium lässt keine Einstellung unbemerkt wirkungslos.',
      `Setzen Sie ${oauthIssuer} und ${oauthResource}, wenn sich Clients über einen Anmeldedienst anmelden sollen, sonst entfernen Sie ${name}.`,
    ),
  oauth_resource_required: (name = oauthResource) =>
    message(
      `${oauthIssuer} ist gesetzt, aber ${name} nicht.`,
      'Der Server nimmt nur Tokens an, deren Audience genau seine Adresse nennt, damit ein Token für einen anderen Dienst bei ihm nichts öffnet.',
      `Setzen Sie ${name} auf die Adresse, die Sie im Connector des Clients eintragen, etwa ${exampleResource}.`,
    ),
  oauth_resource_host_not_allowed: (name = oauthResource) =>
    message(
      `Host und Port der Adresse in ${name} nimmt der Server über HTTP nicht an.`,
      `Der Server antwortet nur auf Anfragen, deren Kopfzeile ‹Host› genau einem Eintrag in ${allowedHosts} gleicht, ohne die Liste nur ‹localhost›, ‹127.0.0.1› und ‹[::1]› mit dem Port aus ${httpPort}. Ein Client, der sich unter dieser Adresse verbindet, erhielte 403.`,
      `Nehmen Sie den Host der Adresse genau so in ${allowedHosts} auf, mit dem Port, wenn die Adresse einen nennt, oder korrigieren Sie die Adresse.`,
    ),
  oauth_keys_origin_invalid: (name = oauthKeysOrigin) =>
    message(
      `Der Wert in ${name} ist kein Origin, den Ecclium annimmt.`,
      'Der Origin besteht genau aus ‹https://› und einem Namen mit Punkt, allenfalls mit Port, ohne Pfad, Query und Fragment, in seiner eindeutigen Form, wie die Adresse einer ChurchTools-Instanz. Nur auf diesem Origin liest der Server dann die Schlüssel des Anmeldediensts.',
      `Setzen Sie ${name} auf den Origin aus ‹jwks_uri› der Metadaten Ihres Anmeldediensts, etwa ‹https://keys.example.org›, oder entfernen Sie die Variable, dann gilt der Origin des Ausstellers.`,
    ),
  http_sign_in_required: (name = httpTokensFile) =>
    message(
      `Weder ${name} noch ${oauthIssuer} ist gesetzt.`,
      'Ohne Anmeldung gibt es keinen Server über HTTP. Clients melden sich mit einem Bearer-Token aus dieser Datei an, im OAuth-Modus mit einem JWT eines Anmeldediensts, oder auf beide Arten.',
      `Setzen Sie ${name} auf den absoluten Pfad der Datei der Tokens, etwa ‹/config/http-tokens.yaml›, die ‹ecclium token create› anlegt, oder ${oauthIssuer} und ${oauthResource} für den OAuth-Modus.`,
    ),
  // The proxy of outbound connections and the switch for a runner without
  // one (ADR 0035).
  egress_proxy_invalid: (name = egressProxy) =>
    message(
      `Die Adresse in ${name} hat nicht die Form ‹http://host:port›.`,
      'Ecclium nimmt nur diese Form an, mit ausgeschriebenem Port und ohne Benutzer, Passwort, Pfad oder Query, damit die Anfragen genau über den Proxy gehen, den Sie angeben. Die Daten zu ChurchTools und zum Modell laufen ohnehin in TLS durch ihn hindurch.',
      'Geben Sie den Proxy als ‹http://host:port› in kleinen Buchstaben an, etwa ‹http://egress:3128›.',
    ),
  egress_off_with_proxy: (name = egress) =>
    message(
      `${name} steht auf ‹off›, und ${egressProxy} nennt trotzdem einen Proxy.`,
      'Ecclium weiss dann nicht, ob die Grenze im Netz gelten soll.',
      `Entfernen Sie ${name}, wenn der Proxy gelten soll, sonst ${egressProxy}.`,
    ),
  // The targets in the local network (ADR 0035).
  egress_allow_lan_invalid: (name = allowLan) =>
    message(
      `${name} hat nicht die Form einer Liste aus ‹Name:Port›, nennt mehr als 16 Ziele, oder ein Ziel steht zweimal darin.`,
      'Jedes Ziel ist genau ein Name mit Punkt in kleinen Buchstaben und ein ausgeschriebener Port, damit der Proxy genau dieses Paar durchlässt. Eine IP-Adresse oder ‹localhost› nimmt Ecclium nicht an, wie für jede Adresse der Konfiguration.',
      'Geben Sie die Ziele mit Komma getrennt an, etwa ‹modell.example.org:8443›, auch mit Port 443 ausgeschrieben.',
    ),
  egress_allow_lan_unknown: (name = allowLan) =>
    message(
      `${name} nennt ein Ziel, das weder die Adresse von ChurchTools noch der Endpunkt eines Anbieters ist.`,
      'Im lokalen Netz lässt der Proxy ein Ziel auf seinem eigenen Port und an einer privaten Adresse zu. Das gilt nur für Adressen, die auch der Server beim Start prüfen kann.',
      `Nennen Sie nur Name und Port aus ‹ECCLIUM_CHURCHTOOLS_URL› oder aus einem Endpunkt in ${providersFile}, mit Port 443, wenn die Adresse keinen nennt.`,
    ),
  invalid_integer: (name = quote('ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE')) =>
    message(
      `Der Wert von ${name} ist keine erlaubte Zahl.`,
      'Erlaubt ist eine ganze Zahl von 1 bis 500, nur mit Ziffern und ohne Null am Anfang.',
      'Setzen Sie eine Zahl in diesem Bereich oder entfernen Sie die Variable, dann gilt die Voreinstellung 300.',
    ),
  invalid_retention: (name = retention) =>
    message(
      `Der Wert von ${name} ist keine erlaubte Zahl von Monaten.`,
      'Erlaubt ist eine ganze Zahl von 1 bis 120, nur mit Ziffern und ohne Null am Anfang.',
      'Setzen Sie eine Zahl in diesem Bereich oder entfernen Sie die Variable, dann bleiben die Audit-Dateien zwölf Monate.',
    ),
  url_missing: (name = url) =>
    message(
      'Die Adresse der ChurchTools-Instanz fehlt.',
      'Ohne Adresse weiss Ecclium nicht, mit welcher Instanz es sich verbinden soll.',
      `Setzen Sie ${name} auf die Adresse Ihrer Instanz, etwa ${example}.`,
    ),
  url_too_long: () =>
    message(
      'Die Adresse der ChurchTools-Instanz ist zu lang.',
      'Mit https, Host und Port hat sie höchstens 268 Zeichen.',
      'Geben Sie nur «https://» und den Host an, ohne Pfad.',
    ),
  url_invalid: () =>
    message(
      'Die Adresse der ChurchTools-Instanz ist keine gültige URL.',
      'Ecclium braucht eine vollständige Adresse mit https und Host.',
      `Geben Sie die Adresse so an, wie der Browser sie zeigt, etwa ${example}.`,
    ),
  url_not_https: () =>
    message(
      'Die Adresse der ChurchTools-Instanz verwendet nicht https.',
      'Ohne https ginge das Token unverschlüsselt über das Netz.',
      'Verwenden Sie die Adresse mit https.',
    ),
  url_credentials: () =>
    message(
      'Die Adresse der ChurchTools-Instanz enthält einen Benutzer oder ein Passwort.',
      'Zugangsdaten gehören nicht in eine Adresse, sie landen sonst in Protokollen und Konfigurationen.',
      `Entfernen Sie den Teil vor dem Zeichen @. Das Token gehört in die Datei, die ${tokenFile} nennt.`,
    ),
  url_path: () =>
    message(
      'Die Adresse der ChurchTools-Instanz enthält einen Pfad, eine Query oder ein Fragment.',
      'Ecclium braucht nur https, den Host und allenfalls den Port. Eine aus dem Browser kopierte Adresse kann ein Login-Token in der Query tragen.',
      `Geben Sie nur «https://» und den Host an, etwa ${example}.`,
    ),
  url_ip_address: () =>
    message(
      'Die Adresse der ChurchTools-Instanz ist eine IP-Adresse.',
      'Ecclium verlangt einen Hostnamen, damit das Zertifikat den Server bestätigen kann.',
      'Verwenden Sie den Hostnamen Ihrer Instanz.',
    ),
  url_trailing_dot: () =>
    message(
      'Der Host der ChurchTools-Instanz endet mit einem Punkt.',
      'Mit dem Punkt am Ende ergibt derselbe Name eine andere Origin.',
      'Entfernen Sie den Punkt am Ende.',
    ),
  url_localhost: () =>
    message(
      'Die Adresse der ChurchTools-Instanz zeigt auf localhost.',
      'Ecclium verbindet sich nur mit einer Instanz im Netz, nie mit einem Dienst auf diesem Rechner.',
      'Verwenden Sie die Adresse Ihrer ChurchTools-Instanz.',
    ),
  url_single_label: () =>
    message(
      'Der Host der ChurchTools-Instanz hat keinen Punkt.',
      'Ein Name aus einem einzigen Teil gilt nur in einem lokalen Netz und lässt sich nicht eindeutig auflösen.',
      'Geben Sie den vollständigen Hostnamen an, etwa example.church.tools.',
    ),
  url_host: () =>
    message(
      'Der Host der ChurchTools-Instanz ist kein gültiger Hostname.',
      'Erlaubt sind Buchstaben, Ziffern und Bindestriche, getrennt durch Punkte. Ein internationaler Name gilt nur als Punycode.',
      'Prüfen Sie den Host auf Tippfehler.',
    ),
  url_port: () =>
    message(
      'Die Adresse der ChurchTools-Instanz nennt den Port 0.',
      'An Port 0 ist kein Server erreichbar.',
      'Entfernen Sie den Port oder geben Sie den richtigen an.',
    ),
  url_not_canonical: () =>
    message(
      'Die Adresse der ChurchTools-Instanz ist nicht in ihrer eindeutigen Form geschrieben.',
      'Ecclium normalisiert nichts, damit die erlaubten Hosts genau der Konfiguration entsprechen. Grossbuchstaben, der Port 443, Leerzeichen, kodierte Zeichen oder Buchstaben ausserhalb von ASCII wie Umlaute und Akzente verändern die Form.',
      `Schreiben Sie die Adresse in Kleinbuchstaben, ohne Port 443 und ohne Leerzeichen und einen internationalen Namen als Punycode, etwa ${example}.`,
    ),
  token_missing: (name = tokenFile) =>
    message(
      'Das Token für ChurchTools fehlt.',
      'Ohne Token kann sich Ecclium nicht bei ChurchTools anmelden.',
      `Setzen Sie ${name} auf den absoluten Pfad einer Datei mit dem Login-Token des Dienstkontos.`,
    ),
  token_conflict: () =>
    message(
      'Das Token ist zweimal angegeben, als Datei und als Variable.',
      'Ecclium wählt nicht still eine der beiden Quellen.',
      `Behalten Sie nur ${tokenFile} und entfernen Sie ${tokenVariable}.`,
    ),
  token_file_relative: () =>
    message(
      'Der Pfad zur Token-Datei ist nicht absolut.',
      'Der KI-Assistent startet Ecclium aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  token_file_platform: () =>
    message(
      'Die Token-Datei lässt sich auf diesem System nicht sicher lesen.',
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows.',
      `Verwenden Sie dort im Betrieb über stdio die Variable ${tokenVariable}.`,
    ),
  token_file_missing: () =>
    message(
      'Die Token-Datei gibt es nicht.',
      'Ohne die Datei hat Ecclium kein Token.',
      `Prüfen Sie den Pfad in ${tokenFile}.`,
    ),
  token_file_symlink: () =>
    message(
      'Der Pfad zur Token-Datei endet in einem symbolischen Link.',
      'Ein Link könnte auf eine fremde Datei zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad der Datei selbst an.',
    ),
  token_file_unreadable: () =>
    message(
      'Die Token-Datei lässt sich nicht lesen.',
      'Dem Benutzer, unter dem Ecclium läuft, fehlt das Recht dazu.',
      'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 600.',
    ),
  token_file_not_regular: () =>
    message(
      'Der Pfad zur Token-Datei zeigt nicht auf eine gewöhnliche Datei.',
      'Ein Ordner, ein Gerät oder eine Pipe enthält kein Token, und aus einer Pipe zu lesen könnte den Start aufhalten.',
      'Geben Sie den Pfad einer gewöhnlichen Datei an.',
    ),
  token_file_owner: () =>
    message(
      'Die Token-Datei gehört einem anderen Benutzer.',
      'Wem eine Datei gehört, der kann das Token darin austauschen.',
      'Legen Sie die Datei als der Benutzer an, unter dem Ecclium läuft.',
    ),
  token_file_mode: () =>
    message(
      'Die Token-Datei ist auch für die Gruppe oder für andere Benutzer zugänglich.',
      'Dann könnten andere Benutzer das Token lesen oder austauschen.',
      'Setzen Sie die Rechte der Datei mit «chmod 600» auf 600.',
    ),
  token_file_too_large: () =>
    message(
      'Die Token-Datei ist zu gross.',
      `Ein Token hat höchstens ${formatNumber(4096)} Zeichen, mit dem Zeilenumbruch hat die Datei also höchstens ${formatNumber(4098)} Bytes.`,
      'Prüfen Sie, ob die Datei nur das Token enthält.',
    ),
  token_file_empty: () =>
    message(
      'Die Token-Datei ist leer.',
      'Sie enthält kein Token, höchstens einen Zeilenumbruch.',
      'Schreiben Sie das Login-Token des Dienstkontos in die Datei.',
    ),
  token_file_bom: () =>
    message(
      'Die Token-Datei beginnt mit einer Byte-Order-Markierung.',
      'Manche Editoren setzen sie beim Speichern. Sie gehört nicht zum Token, und Ecclium entfernt sie nicht von sich aus.',
      'Speichern Sie die Datei als UTF-8 ohne BOM oder als reinen Text.',
    ),
  token_file_characters: () =>
    message(
      'Die Token-Datei enthält Zeichen, die in einem Token nicht vorkommen.',
      'Erlaubt sind sichtbare ASCII-Zeichen und ein einziger Zeilenumbruch am Ende. Leerzeichen, Tabulatoren und weitere Zeilen gehören nicht dazu.',
      'Prüfen Sie die Datei, vielleicht steht dort mehr als das Token.',
    ),
  token_file_unsafe: () =>
    message(
      'Die Token-Datei liess sich nicht sicher öffnen.',
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      'Prüfen Sie den Pfad und die Ordner darüber.',
    ),
  token_invalid: (name, raw) =>
    message(
      raw === 'ECCLIUM_CHURCHTOOLS_TOKEN'
        ? `Das Token in ${name ?? tokenVariable} ist ungültig.`
        : 'Das Token in der Token-Datei ist ungültig.',
      `Ein Token hat 1 bis ${formatNumber(4096)} sichtbare ASCII-Zeichen und ist kein Platzhalter.`,
      'Kopieren Sie das Login-Token des Dienstkontos erneut aus ChurchTools.',
    ),
  pseudonym_key_file_relative: pseudonymKeyFile.relative,
  pseudonym_key_file_platform: pseudonymKeyFile.platform,
  pseudonym_key_file_missing: pseudonymKeyFile.missing,
  pseudonym_key_file_symlink: pseudonymKeyFile.symlink,
  pseudonym_key_file_unreadable: pseudonymKeyFile.unreadable,
  pseudonym_key_file_not_regular: pseudonymKeyFile.notRegular,
  pseudonym_key_file_owner: pseudonymKeyFile.owner,
  pseudonym_key_file_mode: pseudonymKeyFile.mode,
  pseudonym_key_file_too_large: pseudonymKeyFile.tooLarge,
  pseudonym_key_file_empty: pseudonymKeyFile.empty,
  pseudonym_key_file_bom: pseudonymKeyFile.bom,
  pseudonym_key_file_characters: pseudonymKeyFile.characters,
  pseudonym_key_file_unsafe: pseudonymKeyFile.unsafe,
  pseudonym_key_invalid: pseudonymKeyFile.invalid,
  // strict puts pseudonyms in place of the IDs of persons, made with this
  // key (ADR 0069).
  pseudonym_key_missing: (name = keyFile) =>
    message(
      `Die Maskierung ‹strict› ist gewählt, aber ${name} ist nicht gesetzt.`,
      'In ‹strict› ersetzt Ecclium die Kennungen von Personen durch Pseudonyme, und die entstehen mit einem Schlüssel aus dieser Datei.',
      `Legen Sie eine Datei mit einem Schlüssel an, etwa mit ${keyCommand}, geben Sie ihr die Rechte 600 und nennen Sie sie in ${name}. Sichern Sie die Datei. Oder wählen Sie ‹standard›.`,
    ),
  pseudonym_key_previous_without_current: () =>
    message(
      `${previousKeyFile} ist gesetzt, ${keyFile} aber nicht.`,
      'Der frühere Schlüssel gilt nur während eines Wechsels, neben dem neuen.',
      `Setzen Sie ${keyFile} auf die Datei mit dem neuen Schlüssel oder entfernen Sie ${previousKeyFile}.`,
    ),
  pseudonym_key_same: () =>
    message(
      `In ${keyFile} und ${previousKeyFile} steht derselbe Schlüssel.`,
      'Ein Wechsel braucht einen neuen Schlüssel, sonst ändert sich nichts.',
      `Schreiben Sie in die Datei aus ${keyFile} einen neuen Schlüssel, etwa mit ${keyCommand}, oder entfernen Sie ${previousKeyFile}.`,
    ),
  stdio_only: (name, raw) => {
    switch (raw) {
      case 'ECCLIUM_REDACTION':
        return message(
          `${quote(raw)} ist mit diesem Wert nur im Betrieb über stdio erlaubt.`,
          'Über HTTP nutzen mehrere Personen denselben Server, und die Einstellung gälte dann für alle.',
          'Setzen Sie die Variable für den Betrieb über HTTP auf ihre Voreinstellung oder entfernen Sie sie.',
        );
      case 'ECCLIUM_CHURCHTOOLS_TOKEN':
        return message(
          `${quote(raw)} ist nur im Betrieb über stdio erlaubt.`,
          'Ausserhalb des Betriebs über stdio kommt das Token nur aus einer Datei.',
          `Entfernen Sie ${quote(raw)} und nennen Sie in ${tokenFile} eine Datei mit dem Token und den Rechten 600.`,
        );
      case 'ECCLIUM_STDIO_SUBJECT':
        return message(
          `${quote(raw)} gilt nur im Betrieb über stdio.`,
          'Über HTTP kommt das Subjekt aus der Anmeldung jeder Anfrage.',
          'Entfernen Sie die Variable für den Betrieb über HTTP.',
        );
      default:
        return message(
          `${name ?? 'Diese Einstellung'} ist nur im Betrieb über stdio erlaubt.`,
          'Über HTTP nutzen mehrere Personen denselben Server, und die Einstellung gälte dann für alle.',
          'Entfernen Sie die Variable für den Betrieb über HTTP.',
        );
    }
  },
  subject_invalid: (name = quote('ECCLIUM_STDIO_SUBJECT')) =>
    message(
      `Das Subjekt in ${name} hat keine gültige Form.`,
      'Erlaubt sind Kleinbuchstaben, Ziffern und Bindestriche, mit einem Buchstaben am Anfang und höchstens 32 Zeichen. So ist es nie eine E-Mail-Adresse.',
      'Wählen Sie eine neutrale Bezeichnung wie ‹local-stdio›, nie den Namen einer Person.',
    ),
  subject_reserved: (name = quote('ECCLIUM_STDIO_SUBJECT')) =>
    message(
      `Das Subjekt ‹invalid› in ${name} ist reserviert.`,
      'Das Audit verwendet es als Platzhalter für einen fehlenden Akteur.',
      'Wählen Sie eine andere neutrale Bezeichnung, etwa ‹local-stdio›.',
    ),
  state_dir_relative: (name = stateDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut.`,
      'Der KI-Assistent startet Ecclium aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  state_dir_not_normalized: (name = stateDir) =>
    message(
      `Der Pfad in ${name} ist nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit es genau den Ordner prüft, den Sie angeben. Mit einem Schrägstrich am Ende folgte die Prüfung sogar einem Link.',
      'Schreiben Sie den Pfad ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  state_dir_too_long: (name = stateDir) =>
    message(
      `Der Pfad in ${name} ist zu lang.`,
      `In UTF-8 hat er mehr als 960 Bytes, und der Pfad einer Audit-Datei darin überschritte die Grenze von 1'024 Bytes für Pfade unter macOS. Zeichen ausserhalb von ASCII wie Umlaute zählen mehrfach.`,
      'Wählen Sie einen kürzeren Pfad.',
    ),
  state_dir_platform: (name = stateDir) =>
    message(
      `Der Ordner in ${name} lässt sich auf diesem System nicht sicher prüfen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows. Dort gibt es im Betrieb über stdio keine Audit-Datei und keine Suchtools.',
      'Entfernen Sie die Variable auf diesem System.',
    ),
  state_dir_missing: (name = stateDir) =>
    message(
      `Den Ordner in ${name} gibt es nicht.`,
      'Ecclium legt ihn nicht selbst an, damit er nur mit den Rechten entsteht, die Sie wählen.',
      'Legen Sie den Ordner mit den Rechten 700 an, etwa mit «mkdir -m 700» und dem Pfad, oder prüfen Sie den Pfad.',
    ),
  state_dir_symlink: (name = stateDir) =>
    message(
      `Der Pfad in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf einen fremden Ordner zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad des Ordners selbst an.',
    ),
  state_dir_not_directory: (name = stateDir) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf einen Ordner.`,
      `Ecclium legt darin den Ordner ${auditDir} mit der Audit-Datei an.`,
      'Geben Sie den Pfad eines Ordners an.',
    ),
  state_dir_owner: (name = stateDir) =>
    message(
      `Der Ordner in ${name} gehört einem anderen Benutzer.`,
      'Wem der Ordner gehört, der kann die Audit-Datei darin lesen, austauschen oder löschen.',
      'Legen Sie den Ordner als der Benutzer an, unter dem Ecclium läuft.',
    ),
  state_dir_mode: (name = stateDir) =>
    message(
      `Der Ordner in ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
      'Dann könnten andere Benutzer die Audit-Datei lesen oder Dateien darin anlegen.',
      'Setzen Sie die Rechte des Ordners mit «chmod 700» auf 700.',
    ),
  state_dir_unsafe: (name = stateDir) =>
    message(
      `Der Ordner in ${name} liess sich nicht sicher prüfen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      'Prüfen Sie den Pfad und die Rechte der Ordner darüber.',
    ),
  audit_dir_symlink: (name = stateDir) =>
    message(
      `Der Ordner ${auditDir} im Ordner aus ${name} ist ein symbolischer Link.`,
      'Ein Link könnte auf einen fremden Ordner zeigen, deshalb folgt Ecclium ihm nicht.',
      `Entfernen Sie den Link. Ecclium legt den Ordner ${auditDir} beim Start selbst an.`,
    ),
  audit_dir_not_directory: (name = stateDir) =>
    message(
      `Im Ordner aus ${name} ist ${auditDir} kein Ordner.`,
      `Ecclium schreibt die Audit-Datei in den Ordner ${auditDir}.`,
      `Verschieben Sie, was unter dem Namen ${auditDir} steht. Ecclium legt den Ordner beim Start selbst an.`,
    ),
  audit_dir_owner: (name = stateDir) =>
    message(
      `Der Ordner ${auditDir} im Ordner aus ${name} gehört einem anderen Benutzer.`,
      'Wem der Ordner gehört, der kann die Audit-Datei darin lesen, austauschen oder löschen.',
      `Verschieben Sie den Ordner ${auditDir}, damit frühere Audit-Dateien erhalten bleiben. Ecclium legt ihn beim Start als der Benutzer an, unter dem es läuft.`,
    ),
  audit_dir_mode: (name = stateDir) =>
    message(
      `Der Ordner ${auditDir} im Ordner aus ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
      'Dann könnten andere Benutzer die Audit-Datei lesen.',
      `Setzen Sie die Rechte von ${auditDir} mit «chmod 700» auf 700.`,
    ),
  audit_dir_unsafe: (name = stateDir) =>
    message(
      `Der Ordner ${auditDir} im Ordner aus ${name} liess sich nicht sicher prüfen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      `Prüfen Sie Eigentümer und Rechte des Ordners aus ${name}.`,
    ),
  quota_dir_symlink: (name = stateDir) =>
    message(
      `Der Ordner ${quotaDir} im Ordner aus ${name} ist ein symbolischer Link.`,
      'Ein Link könnte auf einen fremden Ordner zeigen, deshalb folgt Ecclium ihm nicht.',
      `Entfernen Sie den Link. Ecclium legt den Ordner ${quotaDir} beim Start selbst an.`,
    ),
  quota_dir_not_directory: (name = stateDir) =>
    message(
      `Im Ordner aus ${name} ist ${quotaDir} kein Ordner.`,
      `Ecclium zählt im Ordner ${quotaDir} die Aufrufe für das Lesebudget.`,
      `Verschieben Sie, was unter dem Namen ${quotaDir} steht. Ecclium legt den Ordner beim Start selbst an.`,
    ),
  quota_dir_owner: (name = stateDir) =>
    message(
      `Der Ordner ${quotaDir} im Ordner aus ${name} gehört einem anderen Benutzer.`,
      'Wem der Ordner gehört, der kann die Zähler des Lesebudgets darin ändern oder löschen.',
      `Entfernen Sie den Ordner ${quotaDir}. Ecclium legt ihn beim Start als der Benutzer an, unter dem es läuft.`,
    ),
  quota_dir_mode: (name = stateDir) =>
    message(
      `Der Ordner ${quotaDir} im Ordner aus ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
      'Dann könnten andere Benutzer die Zähler des Lesebudgets ändern.',
      `Setzen Sie die Rechte von ${quotaDir} mit «chmod 700» auf 700.`,
    ),
  quota_dir_unsafe: (name = stateDir) =>
    message(
      `Der Ordner ${quotaDir} im Ordner aus ${name} liess sich nicht sicher prüfen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      `Prüfen Sie Eigentümer und Rechte des Ordners aus ${name}.`,
    ),
  // The folder of the day keys (ADR 0031). Its checks follow those of the
  // folder of state, but what lies in it opens the snapshots of writes.
  keys_dir_relative: (name = keysDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut.`,
      'Der KI-Assistent startet Ecclium aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  keys_dir_not_normalized: (name = keysDir) =>
    message(
      `Der Pfad in ${name} ist nicht in seiner eindeutigen Form geschrieben.`,
      'Ecclium normalisiert nichts, damit es genau den Ordner prüft, den Sie angeben. Mit einem Schrägstrich am Ende folgte die Prüfung sogar einem Link.',
      'Schreiben Sie den Pfad ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  keys_dir_too_long: (name = keysDir) =>
    message(
      `Der Pfad in ${name} ist zu lang.`,
      `In UTF-8 hat er mehr als 896 Bytes, und der Pfad eines Tagesschlüssels darin überschritte die Grenze von 1'024 Bytes für Pfade unter macOS. Zeichen ausserhalb von ASCII wie Umlaute zählen mehrfach.`,
      'Wählen Sie einen kürzeren Pfad.',
    ),
  keys_dir_platform: (name = keysDir) =>
    message(
      `Der Ordner in ${name} lässt sich auf diesem System nicht sicher prüfen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows. Dort schreibt Ecclium im Betrieb über stdio nicht.',
      `Entfernen Sie die Variable auf diesem System und lassen Sie ${readOnly} auf ‹true›.`,
    ),
  keys_dir_missing: (name = keysDir) =>
    message(
      `Den Ordner in ${name} gibt es nicht.`,
      'Ecclium legt ihn nicht selbst an, damit er nur mit den Rechten entsteht, die Sie wählen.',
      'Legen Sie den Ordner mit den Rechten 700 an, etwa mit «mkdir -m 700» und dem Pfad, ausserhalb des Zustandsordners und ausserhalb jeder Sicherung, oder prüfen Sie den Pfad.',
    ),
  keys_dir_symlink: (name = keysDir) =>
    message(
      `Der Pfad in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf einen fremden Ordner zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad des Ordners selbst an.',
    ),
  keys_dir_not_directory: (name = keysDir) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf einen Ordner.`,
      'Ecclium legt darin die Ordner ‹snapshot› und ‹queue› mit den Tagesschlüsseln an.',
      'Geben Sie den Pfad eines Ordners an.',
    ),
  keys_dir_owner: (name = keysDir) =>
    message(
      `Der Ordner in ${name} gehört einem anderen Benutzer.`,
      'Wem der Ordner gehört, der kann die Tagesschlüssel darin lesen und damit die Snapshots früherer Schreibvorgänge öffnen.',
      'Legen Sie den Ordner als der Benutzer an, unter dem Ecclium läuft.',
    ),
  keys_dir_mode: (name = keysDir) =>
    message(
      `Der Ordner in ${name} ist auch für die Gruppe oder für andere Benutzer zugänglich.`,
      'Dann könnten andere Benutzer die Tagesschlüssel lesen oder Dateien darin anlegen.',
      'Setzen Sie die Rechte des Ordners mit «chmod 700» auf 700.',
    ),
  keys_dir_unsafe: (name = keysDir) =>
    message(
      `Der Ordner in ${name} liess sich nicht sicher prüfen.`,
      noPath,
      'Prüfen Sie den Pfad und die Rechte der Ordner darüber.',
    ),
  snapshot_keys_dir_symlink: snapshotKeys.symlink,
  snapshot_keys_dir_not_directory: snapshotKeys.notDirectory,
  snapshot_keys_dir_owner: snapshotKeys.owner,
  snapshot_keys_dir_mode: snapshotKeys.mode,
  snapshot_keys_dir_unsafe: snapshotKeys.unsafe,
  queue_keys_dir_symlink: queueKeys.symlink,
  queue_keys_dir_not_directory: queueKeys.notDirectory,
  queue_keys_dir_owner: queueKeys.owner,
  queue_keys_dir_mode: queueKeys.mode,
  queue_keys_dir_unsafe: queueKeys.unsafe,
  // Every write keeps a snapshot of what it changes, encrypted with a day
  // key from the folder, so nothing writes without it (ADR 0031).
  keys_dir_required: (name = keysDir) =>
    message(
      `${readOnly} ist ‹false›, aber ${name} ist nicht gesetzt.`,
      'Vor jedem Schreiben in ChurchTools wird Ecclium den bisherigen Stand in einem Snapshot festhalten, verschlüsselt mit einem Tagesschlüssel aus diesem Ordner, und den Schlüssel nach 30 Tagen vernichten. Deshalb verlangt Schreiben den Ordner schon jetzt.',
      `Legen Sie einen eigenen Ordner Ihres Benutzers mit den Rechten 700 an, ausserhalb des Zustandsordners und ausserhalb jeder Sicherung, und nennen Sie ihn in ${name}. Oder setzen Sie ${readOnly} auf ‹true›.`,
    ),
  // A backup of the folder of state would hold the keys that open its
  // snapshots, also those that were destroyed (ADR 0031).
  keys_dir_in_state_dir: (name = keysDir) =>
    message(
      `Der Ordner in ${name} ist der Zustandsordner aus ${stateDir} oder liegt darin.`,
      'Eine Sicherung des Zustandsordners enthielte dann mit den Snapshots auch die Tagesschlüssel, die sie öffnen, und vernichtete Schlüssel blieben darin erhalten.',
      `Legen Sie den Ordner ausserhalb des Zustandsordners an, etwa daneben, nennen Sie ihn in ${name} und nehmen Sie ihn aus jeder Sicherung aus.`,
    ),
  // The folder of a purpose could then be the folder of state itself, and
  // keeping the folder of keys out of a backup would keep the audit out as
  // well (ADR 0031).
  state_dir_in_keys_dir: (name = keysDir) =>
    message(
      `Der Zustandsordner aus ${stateDir} liegt im Ordner aus ${name}.`,
      'Die Tagesschlüssel landeten dann womöglich im Zustandsordner und mit ihm in einer Sicherung, und wer den Ordner der Schlüssel aus der Sicherung nimmt, nähme die Audit-Dateien mit heraus.',
      `Legen Sie die beiden Ordner nebeneinander an, keinen im anderen, und nennen Sie sie in ${stateDir} und ${name}.`,
    ),
  // Reported for the folder, which is what is missing; the toolsets
  // themselves are valid. persons and events need the folder, because
  // their tools name persons, and api, because the escape hatch passes on
  // whole answers (ADR 0028, ADR 0064, ADR 0067).
  toolsets_without_state_dir: (name = stateDir) =>
    message(
      `In ${toolsets} ist ${personsToolset}, ${eventsToolset} oder ${apiToolset} eingeschaltet, aber ${name} ist nicht gesetzt.`,
      `Tools dieser Toolsets nennen Personen oder geben ganze Antworten von ChurchTools weiter. Ein Ergebnis solcher Tools gibt Ecclium nur heraus, wenn seine Zeile in der Audit-Datei steht, und die Audit-Datei liegt im Ordner aus ${name}. Unter Windows gibt es sie im Betrieb über stdio nicht, und damit auch diese Toolsets nicht.`,
      `Setzen Sie ${name} auf einen lokalen Ordner Ihres Benutzers mit den Rechten 700 oder entfernen Sie ${personsToolset}, ${eventsToolset} und ${apiToolset} aus ${toolsets}, soweit sie dort stehen. ${insteadOfAll}`,
    ),
  // Writing over stdio keeps the audit, the snapshots, the queue, the
  // counters of the policy and the kill switches in the folder of state;
  // without it no write could pass (ADR 0029).
  writes_without_state_dir: (name = stateDir) =>
    message(
      `${readOnly} ist ‹false›, aber ${name} ist nicht gesetzt.`,
      'Jeder Schreibvorgang steht in der Audit-Datei, und Snapshots, Freigabe-Warteschlange, die Zähler der Richtlinie und, wenn ‹ECCLIUM_KILL_SWITCH_DIR› keinen anderen Ordner nennt, die Kill-Switches liegen ebenfalls im Zustandsordner. Ohne ihn würde Ecclium jeden Schreibversuch ablehnen.',
      `Setzen Sie ${name} auf einen lokalen Ordner Ihres Benutzers mit den Rechten 700 und legen Sie darin den Ordner ‹stop› an, wenn ${killSwitchDir} keinen anderen Ordner nennt. Oder setzen Sie ${readOnly} auf ‹true›.`,
    ),
  // The kill switches live in the folder stop of the folder of state or in
  // the folder of ECCLIUM_KILL_SWITCH_DIR; a folder the core cannot check
  // stops writing, so a start without it could never write (ADR 0029).
  writes_without_stop_dir: (name = stateDir) =>
    name === killSwitchDir
      ? message(
          `${readOnly} ist ‹false›, aber den Ordner aus ${name} gibt es nicht, er ist ein Link oder kein Ordner, oder Ecclium kann ihn nicht durchsuchen.`,
          'In diesem Ordner liegen die Kill-Switches, mit denen Sie das Schreiben ohne Neustart anhalten. Ecclium legt ihn nicht selbst an, und einen Ordner, den es nicht prüfen kann, liest es als angehalten. Ohne ihn würde Ecclium jeden Schreibversuch ablehnen.',
          `Legen Sie den Ordner an, mit Rechten, mit denen nur sein Besitzer darin schreiben darf: 700 für einen Ordner des Benutzers, unter dem Ecclium läuft, sonst 755, für den Container auf Ihrem Rechner unter ‹config/stop›. Oder setzen Sie ${readOnly} auf ‹true›.`,
        )
      : message(
          `${readOnly} ist ‹false›, aber im Ordner aus ${name} fehlt der Ordner ‹stop›, er ist ein Link oder kein Ordner, oder Ecclium kann ihn nicht durchsuchen.`,
          `Im Ordner ‹stop› liegen die Kill-Switches, solange ${killSwitchDir} keinen anderen Ordner nennt. Mit ihnen halten Sie das Schreiben ohne Neustart an. Ecclium legt ihn nicht selbst an, und einen Ordner, den es nicht prüfen kann, liest es als angehalten. Ohne ihn würde Ecclium jeden Schreibversuch ablehnen.`,
          `Legen Sie im Ordner aus ${name} einen Ordner ‹stop› Ihres Benutzers mit den Rechten 700 an. Oder setzen Sie ${readOnly} auf ‹true›.`,
        ),
  // A path not in its one form would make the core look into another
  // folder than the one given.
  kill_switch_dir_invalid: (name = killSwitchDir) =>
    message(
      `Der Pfad in ${name} ist nicht absolut, nicht in seiner eindeutigen Form geschrieben oder länger als 896 Bytes.`,
      'Ecclium normalisiert nichts, damit es die Kill-Switches genau in dem Ordner sucht, den Sie angeben.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt, ohne Schrägstrich am Ende, ohne doppelte Schrägstriche und ohne ‹.› oder ‹..›.',
    ),
  // Ecclium writes in these folders itself, and a switch must be one the
  // operator made (ADR 0029, ADR 0036).
  kill_switch_dir_overlap: (name = killSwitchDir) =>
    message(
      `Der Ordner in ${name} ist der Zustandsordner, enthält ihn oder liegt in einem Ordner, den Ecclium selbst füllt: in einem der Ordner ‹audit›, ‹quota›, ‹snapshots›, ‹queue› oder ‹runner› des Zustandsordners, im Ordner der Schlüssel oder im Ordner der Token-Dateien. Oder er enthält einen dieser beiden.`,
      'Einen Kill-Switch legen nur Sie an. In einem Ordner, in dem Ecclium selbst Dateien anlegt, wäre nicht klar, wer das Schreiben angehalten hat, und ein Ordner mit Schlüsseln oder Login-Token gehört nicht dazu.',
      'Wählen Sie einen eigenen Ordner, etwa ‹stop› im Zustandsordner oder im Container ‹/config/stop›.',
    ),
  // Whoever may write in the folder could take a switch away again
  // (ADR 0029).
  kill_switch_dir_writable: (name = killSwitchDir) =>
    message(
      name === killSwitchDir
        ? `Im Ordner aus ${name} darf auch die Gruppe oder ein anderer Benutzer schreiben.`
        : `Im Ordner ‹stop› des Ordners aus ${name} darf auch die Gruppe oder ein anderer Benutzer schreiben.`,
      'Wer im Ordner der Kill-Switches schreiben darf, kann einen Kill-Switch auch wieder entfernen und das Schreiben fortsetzen, das Sie angehalten haben. Wem der Ordner gehört, prüft Ecclium nicht.',
      'Nehmen Sie der Gruppe und anderen das Schreibrecht, etwa mit «chmod 755», oder mit «chmod 700», wenn der Ordner dem Benutzer gehört, unter dem Ecclium läuft.',
    ),
  // The runner has no folder of its own by default, so that a container
  // never looks into a folder stop that someone made in its volume
  // (ADR 0036).
  kill_switch_dir_required: (name = killSwitchDir) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      'In diesem Ordner liegen die Kill-Switches, mit denen Sie die Läufe ohne Neustart anhalten. Der Runner sucht sie nur in einem Ordner, den Sie ausdrücklich nennen, damit er nie einen anderen Ordner liest als den, in dem Sie sie anlegen.',
      `Legen Sie einen Ordner an, in dem nur sein Besitzer schreiben darf, und nennen Sie ihn in ${name}, im Container ‹/config/stop›.`,
    ),
  // The answers of the escape hatch have no known schema, so strict could
  // not keep its promise for them (ADR 0069).
  redaction_strict_with_api: (name = toolsets) =>
    message(
      `Die Maskierung ‹strict› ist gewählt, und in ${name} ist ${apiToolset} eingeschaltet.`,
      `${apiToolset} gibt ganze Antworten von ChurchTools weiter, deren Felder Ecclium nicht kennt. Darin kann ‹strict› weder Nachnamen kürzen noch Kennungen durch Pseudonyme ersetzen.`,
      `Entfernen Sie ${apiToolset} aus ${name} oder wählen Sie ‹standard›.`,
    ),
  // Only the commands that read the audit files report it (ADR 0028).
  state_dir_required: (name = stateDir) =>
    message(
      `${name} ist nicht gesetzt.`,
      `Die Befehle ‹ecclium audit verify› und ‹ecclium audit show› lesen die Audit-Dateien im Ordner aus ${name}, ohne ihn gibt es keine.`,
      `Setzen Sie ${name} in der Shell auf denselben Ordner wie in der Konfiguration des KI-Assistenten. Adresse und Token braucht es dafür nicht.`,
    ),
  // The rules of the runner (ADR 0023, ADR 0033, ADR 0034).
  runner_server_token: (name = tokenFile) =>
    message(
      `Für den Runner ist ${name} gesetzt.`,
      'Der Runner liest nie mit dem Token des Servers. Routinen ohne Eintrag in der Richtlinie lesen mit dem eigenen Konto des Runners, jede andere mit dem Konto, das die Richtlinie nennt. So hält der Container des Runners das Token des Servers nicht.',
      `Entfernen Sie ${name} aus der Umgebung des Runners und legen Sie das Token seines eigenen Kontos als ‹ct_token_runner› in den Ordner aus ${runnerTokensDir}.`,
    ),
  // What belongs to the local start over stdio only, set for the runner.
  runner_stdio_only: (name, raw) => {
    switch (raw) {
      case 'ECCLIUM_REDACTION':
        return message(
          `${quote(raw)} mit dem Wert ‹off› gilt nur für den Start über stdio, nicht für den Runner.`,
          'Der Runner liest ohne Aufsicht und gibt Daten an ein Sprachmodell, deshalb maskiert er immer.',
          'Setzen Sie die Variable für den Runner auf ‹standard› oder ‹strict› oder entfernen Sie sie.',
        );
      case 'ECCLIUM_CHURCHTOOLS_TOKEN':
        return message(
          `${quote(raw)} gilt nur für den Start über stdio, nicht für den Runner.`,
          'Der Runner liest nie mit dem Token des Servers, sondern mit seinem eigenen Konto und den Konten, die die Richtlinie nennt.',
          `Entfernen Sie ${quote(raw)} aus der Umgebung des Runners und legen Sie das Token seines eigenen Kontos als ‹ct_token_runner› in den Ordner aus ${runnerTokensDir}.`,
        );
      case 'ECCLIUM_STDIO_SUBJECT':
        return message(
          `${quote(raw)} gilt nur für den Start über stdio, nicht für den Runner.`,
          'Der Akteur eines Laufs ist die Routine selbst, ‹runner:› mit ihrer Kennung.',
          'Entfernen Sie die Variable aus der Umgebung des Runners.',
        );
      case 'ECCLIUM_TOOLSETS':
        return message(
          `${quote(raw)} gilt für den Server, nicht für den Runner.`,
          'Eine Routine liest nur mit den Lese-Tools, die für Routinen zugelassen sind, begrenzt durch die Rechte ihres Kontos. Die Toolsets des Servers wären beim Runner keine Grenze.',
          'Entfernen Sie die Variable aus der Umgebung des Runners und geben Sie jedem Konto des Runners nur die Rechte seiner Routinen.',
        );
      case 'ECCLIUM_HTTP_TOKENS_FILE':
        return message(
          `${quote(raw)} gilt für den Server über HTTP und für ‹ecclium token›, nicht für den Runner.`,
          'Der Runner nimmt keine Anfragen von Clients an und braucht deshalb keine Bearer-Tokens.',
          'Entfernen Sie die Variable aus der Umgebung des Runners.',
        );
      default:
        return message(
          `${name ?? 'Eine Variable'} gilt nur für den Start über stdio, nicht für den Runner.`,
          'Sie gehört zum lokalen Start über stdio.',
          'Entfernen Sie die Variable aus der Umgebung des Runners.',
        );
    }
  },
  runner_time_zone_required: (name = timeZoneVariable) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      `Die Zeitpläne der Routinen und die Perioden ihrer Berichte rechnen in dieser Zone. ${runnerReason}`,
      'Setzen Sie die Zeitzone der ChurchTools-Installation, etwa ‹Europe/Zurich›.',
    ),
  runner_policy_required: (name = policyFile) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      `Die Richtlinie legt fest, wohin ein Lauf schreiben darf und mit welchem Konto. Ohne Datei gälte die Voreinstellung, die für den Betrieb ohne Aufsicht nichts erlaubt. ${runnerReason}`,
      `Legen Sie eine Datei der Richtlinie an und nennen Sie sie in ${name}.`,
    ),
  runner_routines_dir_required: (name = routinesDir) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      'In diesem Ordner liegen die Routinen, die der Runner ausführt.',
      `Nennen Sie in ${name} den Ordner mit den Routinen.`,
    ),
  runner_state_dir_required: (name = stateDir) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      'Im Zustandsordner liegen die Audit-Datei, die Zähler der Richtlinie, das Gedächtnis der Läufe und die Sperrdateien der Routinen. Ohne ihn wüsste der Runner nicht, welche Auslösung schon lief, und keine Obergrenze je Tag gälte.',
      `Setzen Sie ${name} auf einen Ordner Ihres Benutzers mit den Rechten 700, der zwischen zwei Läufen erhalten bleibt.`,
    ),
  runner_tokens_dir_required: (name = runnerTokensDir) =>
    message(
      `${name} ist für den Runner nicht gesetzt.`,
      'In diesem Ordner liegt das Token des eigenen Kontos des Runners, ‹ct_token_runner›, und für jedes Konto, das die Richtlinie nennt, eine Datei, deren Name aus ‹ct_token_› und seinem Alias besteht.',
      `Legen Sie einen Ordner an, in dem nur Ihr Benutzer schreiben darf, legen Sie die Token-Dateien mit den Rechten 600 hinein und nennen Sie ihn in ${name}.`,
    ),
  runner_tokens_dir_platform: (name = runnerTokensDir) =>
    message(
      `Der Ordner in ${name} lässt sich auf diesem System nicht sicher prüfen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows.',
      'Entfernen Sie die Variable auf diesem System, wenn hier nur der Server läuft. Betreiben Sie den Runner auf einem System mit diesen Prüfungen, etwa im Container.',
    ),
  // A backup of the folder of state would hold the login tokens (ADR 0031).
  runner_tokens_dir_in_state_dir: (name = runnerTokensDir) =>
    message(
      `Der Ordner in ${name} ist der Zustandsordner aus ${stateDir} oder liegt darin.`,
      'Eine Sicherung des Zustandsordners enthielte dann die Login-Token der Konten des Runners.',
      `Legen Sie den Ordner ausserhalb des Zustandsordners an, etwa neben ihm, und nennen Sie ihn in ${name}.`,
    ),
  // A runner without a boundary in the network only on purpose (ADR 0035).
  runner_egress_required: (name = egressProxy) =>
    message(
      `Für den Runner ist weder ${name} noch ${egress} gesetzt.`,
      'Der Runner liest fremde Texte und schreibt danach. Er soll nur über einen Proxy nach aussen gehen, der nur die Ziele der Konfiguration durchlässt. Ohne Proxy läuft er nur, wenn Sie es ausdrücklich so einstellen.',
      `Setzen Sie ${name} auf den Proxy, etwa ‹http://egress:3128›, oder ${egress} auf ‹off›, wenn der Runner ohne Grenze im Netz laufen soll.`,
    ),
  runner_tokens_dir_too_long: (name = runnerTokensDir) =>
    message(
      `Der Pfad in ${name} ist zu lang.`,
      `In UTF-8 hat er mehr als 896 Bytes, und der Pfad einer Token-Datei darin überschritte die Grenze von 1'024 Bytes für Pfade unter macOS. Zeichen ausserhalb von ASCII wie Umlaute zählen mehrfach.`,
      'Wählen Sie einen kürzeren Pfad.',
    ),
  runner_tokens_dir_missing: (name = runnerTokensDir) =>
    message(
      `Den Ordner in ${name} gibt es nicht.`,
      'Darin liegen die Token-Dateien der Konten des Runners.',
      'Legen Sie den Ordner an oder prüfen Sie den Pfad.',
    ),
  runner_tokens_dir_symlink: (name = runnerTokensDir) =>
    message(
      `Der Pfad in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf einen fremden Ordner mit den Token-Dateien anderer Konten zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad des Ordners selbst an.',
    ),
  runner_tokens_dir_not_directory: (name = runnerTokensDir) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf einen Ordner.`,
      'Der Runner liest darin je Konto eine Token-Datei.',
      'Geben Sie den Pfad eines Ordners an.',
    ),
  runner_tokens_dir_owner: (name = runnerTokensDir) =>
    message(
      `Der Ordner in ${name} gehört einem anderen Benutzer.`,
      'Wem der Ordner gehört, der kann die Token-Datei eines engen Kontos durch die eines weiteren ersetzen.',
      'Legen Sie den Ordner als der Benutzer an, unter dem der Runner läuft.',
    ),
  runner_tokens_dir_mode: (name = runnerTokensDir) =>
    message(
      `Im Ordner in ${name} darf auch die Gruppe oder ein anderer Benutzer schreiben.`,
      'Wer darin schreiben darf, kann die Token-Datei eines engen Kontos durch die eines weiteren ersetzen. Lesen und durchsuchen dürfen andere den Ordner, die Dateien darin prüft Ecclium einzeln.',
      'Nehmen Sie der Gruppe und anderen das Schreibrecht, etwa mit «chmod 700» oder «chmod 755».',
    ),
  runner_tokens_dir_unsafe: (name = runnerTokensDir) =>
    message(
      `Der Ordner in ${name} liess sich nicht sicher prüfen.`,
      noPath,
      'Prüfen Sie den Pfad und die Rechte der Ordner darüber.',
    ),
  runner_token_file_missing: runnerTokenFile(
    'gibt es nicht.',
    'Ohne sie liest und schreibt der Runner mit diesem Konto nicht, und auf ein anderes Konto weicht er nicht aus.',
    runnerTokenFileMissing,
  ),
  runner_token_file_symlink: runnerTokenFile(
    'ist ein symbolischer Link.',
    'Ein Link könnte auf die Token-Datei eines anderen Kontos zeigen, deshalb folgt Ecclium ihm nicht.',
    'Legen Sie die Datei selbst in den Ordner.',
  ),
  runner_token_file_unreadable: runnerTokenFile(
    'lässt sich nicht lesen.',
    'Dem Benutzer, unter dem der Runner läuft, fehlt das Recht dazu.',
    'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 600.',
  ),
  runner_token_file_not_regular: runnerTokenFile(
    'ist keine gewöhnliche Datei.',
    'Ein Ordner, ein Gerät oder eine Pipe enthält kein Token, und aus einer Pipe zu lesen könnte den Start aufhalten.',
    'Legen Sie an ihrer Stelle eine gewöhnliche Datei an.',
  ),
  runner_token_file_owner: runnerTokenFile(
    'gehört einem anderen Benutzer.',
    'Wem eine Datei gehört, der kann das Token darin austauschen.',
    'Legen Sie die Datei als der Benutzer an, unter dem der Runner läuft.',
  ),
  runner_token_file_mode: runnerTokenFile(
    'ist auch für die Gruppe oder für andere Benutzer zugänglich.',
    'Dann könnten andere Benutzer das Token lesen oder austauschen.',
    'Setzen Sie die Rechte der Datei mit «chmod 600» auf 600.',
  ),
  runner_token_file_too_large: runnerTokenFile(
    'ist zu gross.',
    `Ein Token hat höchstens ${formatNumber(4096)} Zeichen, mit dem Zeilenumbruch hat die Datei also höchstens ${formatNumber(4098)} Bytes.`,
    'Prüfen Sie, ob die Datei nur das Token enthält.',
  ),
  runner_token_file_empty: runnerTokenFile(
    'ist leer.',
    'Sie enthält kein Token, höchstens einen Zeilenumbruch.',
    'Schreiben Sie das Login-Token des Kontos in die Datei.',
  ),
  runner_token_file_bom: runnerTokenFile(
    'beginnt mit einer Byte-Order-Markierung.',
    'Manche Editoren setzen sie beim Speichern. Sie gehört nicht zum Token, und Ecclium entfernt sie nicht von sich aus.',
    'Speichern Sie die Datei als UTF-8 ohne BOM oder als reinen Text.',
  ),
  runner_token_file_characters: runnerTokenFile(
    'enthält Zeichen, die in einem Token nicht vorkommen.',
    'Erlaubt sind sichtbare ASCII-Zeichen und ein einziger Zeilenumbruch am Ende. Leerzeichen, Tabulatoren und weitere Zeilen gehören nicht dazu.',
    'Prüfen Sie die Datei, vielleicht steht dort mehr als das Token.',
  ),
  runner_token_file_unsafe: runnerTokenFile(
    'liess sich nicht sicher öffnen.',
    noPath,
    'Prüfen Sie die Datei und den Ordner.',
  ),
  runner_token_invalid: runnerTokenFile(
    'enthält kein gültiges Token.',
    `Ein Token hat 1 bis ${formatNumber(4096)} sichtbare ASCII-Zeichen und ist kein Platzhalter.`,
    'Kopieren Sie das Login-Token des Kontos erneut aus ChurchTools.',
  ),
  // The file of the policy (ADR 0032). Its checks follow those of the token
  // file, but others may read it: it is no secret.
  policy_file_relative: (name = policyFile) =>
    message(
      `Der Pfad zur Datei der Richtlinie in ${name} ist nicht absolut.`,
      'Der KI-Assistent startet Ecclium aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  policy_file_platform: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} lässt sich auf diesem System nicht sicher lesen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows.',
      `Entfernen Sie ${name}. ${policyDefault}`,
    ),
  policy_file_missing: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} gibt es nicht.`,
      `${policyReason} Ohne die Datei, die Sie nennen, startet Ecclium nicht, statt still ohne Ihre Grenzen zu laufen.`,
      `Prüfen Sie den Pfad in ${name} oder entfernen Sie die Variable. ${policyDefault}`,
    ),
  policy_file_symlink: (name = policyFile) =>
    message(
      `Der Pfad zur Datei der Richtlinie in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf eine fremde Datei zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad der Datei selbst an.',
    ),
  policy_file_unreadable: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} lässt sich nicht lesen.`,
      'Dem Benutzer, unter dem Ecclium läuft, fehlt das Recht dazu.',
      'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 644 oder 600.',
    ),
  policy_file_not_regular: (name = policyFile) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf eine gewöhnliche Datei.`,
      'Ein Ordner, ein Gerät oder eine Pipe enthält keine Richtlinie, und aus einer Pipe zu lesen könnte den Start aufhalten.',
      'Geben Sie den Pfad einer gewöhnlichen Datei an.',
    ),
  policy_file_owner: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} gehört einem anderen Benutzer.`,
      `${policyReason} Wem die Datei gehört, der kann diese Grenzen ändern.`,
      'Legen Sie die Datei als der Benutzer an, unter dem Ecclium läuft.',
    ),
  policy_file_mode: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} dürfen auch die Gruppe oder andere Benutzer ändern.`,
      `${policyReason} Lesen dürfen andere Benutzer sie, ändern nicht.`,
      'Setzen Sie die Rechte der Datei mit «chmod 644» auf 644 oder mit «chmod 600» auf 600.',
    ),
  policy_file_too_large: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} ist zu gross.`,
      `Sie hat mehr als ${formatNumber(262_144)} Bytes, also mehr als 256 KiB.`,
      'Prüfen Sie, ob der Pfad auf die richtige Datei zeigt.',
    ),
  policy_file_bom: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} beginnt mit einer Byte-Order-Markierung.`,
      'Manche Editoren setzen sie beim Speichern. Ecclium entfernt sie nicht von sich aus.',
      'Speichern Sie die Datei als UTF-8 ohne BOM.',
    ),
  policy_file_encoding: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} ist nicht in UTF-8 geschrieben.`,
      'Ecclium liest die Richtlinie nur als UTF-8, damit jeder Name genau so ankommt, wie er in ChurchTools steht.',
      'Speichern Sie die Datei als UTF-8 ohne BOM.',
    ),
  policy_file_unsafe: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} liess sich nicht sicher öffnen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      'Prüfen Sie den Pfad und die Ordner darüber.',
    ),
  policy_yaml_syntax: (name = policyFile, _raw, at) =>
    message(
      `Die Datei der Richtlinie in ${name} ist kein gültiges YAML${at}.`,
      'Ecclium liest genau ein Dokument in YAML 1.2. Jeder Schlüssel darf in einer Zuordnung nur einmal stehen, und jede Warnung des Lesers gilt als Fehler.',
      'Prüfen Sie die Datei an dieser Stelle, etwa auf Einrückung, Klammern, doppelte Schlüssel und ein zweites ‹---›.',
    ),
  policy_yaml_unsupported: (name = policyFile, _raw, at) =>
    message(
      `Die Datei der Richtlinie in ${name} verwendet etwas aus YAML, das Ecclium nicht annimmt${at}.`,
      'Anker und Verweise, Tags, Direktiven wie ‹%YAML› und Schlüssel, die kein Text sind, könnten einen Eintrag anders aussehen lassen, als er gilt.',
      'Schreiben Sie jeden Wert aus. Beginnt ein Text mit einem Und-Zeichen, einem Stern, einem Ausrufezeichen oder einem Prozentzeichen, setzen Sie ihn in Anführungszeichen.',
    ),
  policy_version_unknown: (name = policyFile) =>
    message(
      `Die Datei der Richtlinie in ${name} nennt kein Format, das diese Version kennt.`,
      'Die Datei muss ‹schema: policy.v1› enthalten. Ohne diese Angabe bedeuten die übrigen Felder womöglich etwas anderes.',
      'Setzen Sie die Zeile ‹schema: policy.v1› an den Anfang der Datei.',
    ),
  policy_invalid: (name = policyFile, _raw, at) =>
    message(
      `Ein Feld der Richtlinie in ${name} ist nicht gültig${at}.`,
      'Ecclium prüft die Richtlinie streng: Ein unbekanntes Feld, ein falscher Typ oder ein Wert ausserhalb seines Bereichs verhindert den Start. Den Wert selbst zeigt Ecclium nicht.',
      'Prüfen Sie das Feld anhand der Beschreibung der Richtlinie in der Dokumentation.',
    ),
  policy_contradiction: (name = policyFile, _raw, at) =>
    message(
      `Die Richtlinie in ${name} widerspricht sich${at}.`,
      'Dort steht ein Ziel mit einem zweiten Namen, ein Tool zum zweiten Mal für dasselbe Ziel, eine Obergrenze je Lauf über der je Tag oder eine zweite Stufe der Maskierung für dieselbe Routine. Dann bliebe offen, welcher Eintrag gilt.',
      'Fassen Sie die beiden Einträge zusammen oder korrigieren Sie das Feld.',
    ),
  policy_credential_runner: (name = policyFile, _raw, at) =>
    message(
      `Ein Eintrag der Richtlinie in ${name} nennt das eigene Konto des Runners als Konto einer Routine${at}.`,
      'Mit dem Konto ‹runner› liest jede Routine, die keinen Eintrag in der Richtlinie hat. Schriebe eine Routine damit, bekämen alle diese Routinen ihre Rechte zum Schreiben.',
      'Nennen Sie im Feld ‹credential› ein eigenes Konto, etwa ‹berichte›, und legen Sie sein Token als Datei ‹ct_token_berichte› in den Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR›.',
    ),
  policy_standing_scope: (name = policyFile, _raw, at) =>
    message(
      `Ein Eintrag der Richtlinie in ${name} gibt eine Dauerfreigabe für ein Ziel oder ein Tool, für das es keine gibt${at}.`,
      'Ohne Rückfrage schreibt Ecclium nur auf eine einzelne Seite im Wiki mit ‹ct_wiki_page_update› und ‹ct_wiki_page_append_section› und in einen Kalender mit ‹ct_appointments_create›. ‹standing› gilt für alle Tools des Eintrags.',
      'Nehmen Sie ‹standing› aus diesem Eintrag oder führen Sie die übrigen Tools für dasselbe Ziel in einem eigenen Eintrag ohne ‹standing› auf.',
    ),
  // The file of the providers of language models (ADR 0033). Its checks
  // follow those of the file of the policy; it holds no secret.
  providers_file_relative: (name = providersFile) =>
    message(
      `Der Pfad zur Datei der Anbieter in ${name} ist nicht absolut.`,
      'Der Runner startet aus einem unbekannten Ordner, und eine Tilde wird nicht ersetzt.',
      'Geben Sie den vollständigen Pfad an, der mit / beginnt.',
    ),
  providers_file_platform: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} lässt sich auf diesem System nicht sicher lesen.`,
      'Es fehlt die Prüfung des Eigentümers oder das Öffnen ohne Links, etwa unter Windows.',
      `Entfernen Sie ${name}. ${providersUnset}`,
    ),
  providers_file_missing: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} gibt es nicht.`,
      `${providersReason} Ohne die Datei, die Sie nennen, startet Ecclium nicht.`,
      `Prüfen Sie den Pfad in ${name} oder entfernen Sie die Variable. ${providersUnset}`,
    ),
  providers_file_symlink: (name = providersFile) =>
    message(
      `Der Pfad zur Datei der Anbieter in ${name} endet in einem symbolischen Link.`,
      'Ein Link könnte auf eine fremde Datei zeigen, deshalb folgt Ecclium ihm nicht.',
      'Geben Sie den Pfad der Datei selbst an.',
    ),
  providers_file_unreadable: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} lässt sich nicht lesen.`,
      'Dem Benutzer, unter dem Ecclium läuft, fehlt das Recht dazu.',
      'Prüfen Sie Eigentümer und Rechte der Datei. Empfohlen sind die Rechte 644 oder 600.',
    ),
  providers_file_not_regular: (name = providersFile) =>
    message(
      `Der Pfad in ${name} zeigt nicht auf eine gewöhnliche Datei.`,
      'Ein Ordner, ein Gerät oder eine Pipe enthält keine Anbieter, und aus einer Pipe zu lesen könnte den Start aufhalten.',
      'Geben Sie den Pfad einer gewöhnlichen Datei an.',
    ),
  providers_file_owner: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} gehört einem anderen Benutzer.`,
      `${providersReason} Wem die Datei gehört, der kann die Daten an ein anderes Modell lenken.`,
      'Legen Sie die Datei als der Benutzer an, unter dem Ecclium läuft.',
    ),
  providers_file_mode: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} dürfen auch die Gruppe oder andere Benutzer ändern.`,
      `${providersReason} Lesen dürfen andere Benutzer sie, ändern nicht.`,
      'Setzen Sie die Rechte der Datei mit «chmod 644» auf 644 oder mit «chmod 600» auf 600.',
    ),
  providers_file_too_large: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} ist zu gross.`,
      `Sie hat mehr als ${formatNumber(65_536)} Bytes, also mehr als 64 KiB.`,
      'Prüfen Sie, ob der Pfad auf die richtige Datei zeigt.',
    ),
  providers_file_bom: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} beginnt mit einer Byte-Order-Markierung.`,
      'Manche Editoren setzen sie beim Speichern. Ecclium entfernt sie nicht von sich aus.',
      'Speichern Sie die Datei als UTF-8 ohne BOM.',
    ),
  providers_file_encoding: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} ist nicht in UTF-8 geschrieben.`,
      'Ecclium liest die Datei nur als UTF-8, damit jeder Wert genau so ankommt, wie er dort steht.',
      'Speichern Sie die Datei als UTF-8 ohne BOM.',
    ),
  providers_file_unsafe: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} liess sich nicht sicher öffnen.`,
      'Das Dateisystem meldete einen Fehler. Seine Meldung zeigt Ecclium nicht, weil sie den Pfad enthält.',
      'Prüfen Sie den Pfad und die Ordner darüber.',
    ),
  providers_yaml_syntax: (name = providersFile, _raw, at) =>
    message(
      `Die Datei der Anbieter in ${name} ist kein gültiges YAML${at}.`,
      'Ecclium liest genau ein Dokument in YAML 1.2. Jeder Schlüssel darf in einer Zuordnung nur einmal stehen, und jede Warnung des Lesers gilt als Fehler.',
      'Prüfen Sie die Datei an dieser Stelle, etwa auf Einrückung, Klammern, doppelte Schlüssel und ein zweites ‹---›.',
    ),
  providers_yaml_unsupported: (name = providersFile, _raw, at) =>
    message(
      `Die Datei der Anbieter in ${name} verwendet etwas aus YAML, das Ecclium nicht annimmt${at}.`,
      'Anker und Verweise, Tags, Direktiven wie ‹%YAML› und Schlüssel, die kein Text sind, könnten einen Eintrag anders aussehen lassen, als er gilt.',
      'Schreiben Sie jeden Wert aus. Beginnt ein Text mit einem Und-Zeichen, einem Stern, einem Ausrufezeichen oder einem Prozentzeichen, setzen Sie ihn in Anführungszeichen.',
    ),
  providers_version_unknown: (name = providersFile) =>
    message(
      `Die Datei der Anbieter in ${name} nennt kein Format, das diese Version kennt.`,
      'Die Datei muss ‹schema: providers.v1› enthalten. Ohne diese Angabe bedeuten die übrigen Felder womöglich etwas anderes.',
      'Setzen Sie die Zeile ‹schema: providers.v1› an den Anfang der Datei.',
    ),
  providers_invalid: (name = providersFile, _raw, at) =>
    message(
      `Ein Feld der Anbieter in ${name} ist nicht gültig${at}.`,
      'Ecclium prüft die Datei streng: Ein unbekanntes Feld, ein falscher Typ, ein Endpunkt ohne ‹https› und Pfad oder ein Land, das kein Code aus zwei Grossbuchstaben ist, verhindert den Start. Den Wert selbst zeigt Ecclium nicht.',
      'Prüfen Sie das Feld anhand der Beschreibung der Datei der Anbieter in der Dokumentation.',
    ),
  providers_key_inline: (name = providersFile, _raw, at) =>
    message(
      `Ein Eintrag der Anbieter in ${name} enthält offenbar einen Schlüssel${at}.`,
      'Der Schlüssel eines Anbieters gehört in eine eigene Datei, die nur Ihr Benutzer lesen darf. Die Datei der Anbieter dürfen andere lesen, und ‹ecclium config check› zeigt mit ‹--show-values› den Pfad dieser Datei.',
      'Legen Sie den Schlüssel in eine eigene Datei mit den Rechten 600, nennen Sie ihren Pfad in ‹apiKeyFile› und entfernen Sie das Feld. War die Datei schon geteilt, erneuern Sie den Schlüssel beim Anbieter.',
    ),
  providers_contradiction: (name = providersFile, _raw, at) =>
    message(
      `Die Datei der Anbieter in ${name} nennt einen Alias zum zweiten Mal${at}.`,
      'Eine Routine wählt ihr Modell über den Alias. Stünde er zweimal da, bliebe offen, welcher Anbieter gilt.',
      'Geben Sie jedem Anbieter einen eigenen Alias.',
    ),
  providers_transfer_basis_missing: (name = providersFile, _raw, at) =>
    message(
      `Ein Anbieter in ${name} liegt ausserhalb der Schweiz und des EWR und nennt keine Grundlage für die Übermittlung${at}.`,
      'Ohne eine Grundlage, die Sie nennen, schickt Ecclium keine Daten der Gemeinde dorthin, damit keine Übermittlung in ein Drittland unbemerkt geschieht. Ob die Grundlage nach DSG oder DSGVO trägt, prüft Ecclium nicht, das verantworten Sie.',
      'Tragen Sie in ‹transferBasis› ‹adequacy_decision›, ‹standard_contractual_clauses› oder ‹binding_corporate_rules› ein, oder wählen Sie einen Anbieter mit Rechenzentrum in der Schweiz oder im EWR.',
    ),
  providers_transfer_basis_needless: (name = providersFile, _raw, at) =>
    message(
      `Ein Anbieter in ${name} liegt in der Schweiz oder im EWR und nennt trotzdem eine Grundlage für die Übermittlung${at}.`,
      'Dort braucht es keine. Stünde sie da, sagten Land und Grundlage Verschiedenes, und das Audit nennte eine Übermittlung, die es nicht gibt.',
      'Entfernen Sie ‹transferBasis› oder prüfen Sie das Land in ‹hostingCountry›.',
    ),
  ping_url_file_relative: pingUrlFileTexts.relative,
  ping_url_file_platform: pingUrlFileTexts.platform,
  ping_url_file_missing: pingUrlFileTexts.missing,
  ping_url_file_symlink: pingUrlFileTexts.symlink,
  ping_url_file_unreadable: pingUrlFileTexts.unreadable,
  ping_url_file_not_regular: pingUrlFileTexts.notRegular,
  ping_url_file_owner: pingUrlFileTexts.owner,
  ping_url_file_mode: pingUrlFileTexts.mode,
  ping_url_file_too_large: pingUrlFileTexts.tooLarge,
  ping_url_file_empty: pingUrlFileTexts.empty,
  ping_url_file_bom: pingUrlFileTexts.bom,
  ping_url_file_characters: pingUrlFileTexts.characters,
  ping_url_file_unsafe: pingUrlFileTexts.unsafe,
  ping_url_invalid: pingUrlFileTexts.invalid,
  marker_key_file_relative: markerKeyFile.relative,
  marker_key_file_platform: markerKeyFile.platform,
  marker_key_file_missing: markerKeyFile.missing,
  marker_key_file_symlink: markerKeyFile.symlink,
  marker_key_file_unreadable: markerKeyFile.unreadable,
  marker_key_file_not_regular: markerKeyFile.notRegular,
  marker_key_file_owner: markerKeyFile.owner,
  marker_key_file_mode: markerKeyFile.mode,
  marker_key_file_too_large: markerKeyFile.tooLarge,
  marker_key_file_empty: markerKeyFile.empty,
  marker_key_file_bom: markerKeyFile.bom,
  marker_key_file_characters: markerKeyFile.characters,
  marker_key_file_unsafe: markerKeyFile.unsafe,
  marker_key_invalid: markerKeyFile.invalid,
  // The two keys live apart: the one of the pseudonyms changes now and
  // then, the one of the check codes stays, or every marking written so
  // far turns invalid (ADR 0032).
  marker_key_same: (name = markerKeyVariable) =>
    message(
      `In ${name} steht derselbe Schlüssel wie für die Pseudonyme.`,
      'Den Schlüssel der Pseudonyme wechseln Sie von Zeit zu Zeit, den des Prüfcodes nie, sonst gilt keine Kennzeichnung im Wiki mehr als eigene.',
      `Hat Ecclium mit dem Schlüssel in ${name} schon Abschnitte gekennzeichnet, behalten Sie ihn und wechseln Sie den Schlüssel der Pseudonyme. Sonst erzeugen Sie für ${name} einen eigenen Schlüssel, etwa mit ${keyCommand}, und sichern Sie die Datei.`,
    ),
  // What a server that writes adds to the wiki carries a line with a check
  // code and whom to ask (ADR 0032).
  marker_key_missing: (name = markerKeyVariable) =>
    message(
      `Ecclium soll im Wiki schreiben, aber ${name} ist nicht gesetzt.`,
      'Jede Seite und jeder Abschnitt, die Ecclium hinzufügt, endet mit einer Kennzeichnung, deren Prüfcode aus diesem Schlüssel entsteht.',
      `Legen Sie eine Datei mit einem Schlüssel an, etwa mit ${keyCommand}, geben Sie ihr die Rechte 600, nennen Sie sie in ${name} und sichern Sie sie. Oder setzen Sie ${readOnly} auf ‹true›. ${wikiOfServer}`,
    ),
  inquiries_missing: (name = policyFile) =>
    message(
      `Ecclium soll im Wiki schreiben, aber die Richtlinie aus ${name} nennt nicht, wen man bei Fragen erreicht.`,
      'Die Kennzeichnung jeder Seite und jedes Abschnitts, die Ecclium hinzufügt, endet mit «Rückfragen an» und diesem Text.',
      `Tragen Sie in der Richtlinie unter ‹interactive.inquiriesTo› eine Stelle ein, etwa ‹Sekretariat›, und nennen Sie die Datei in ${name}. Oder setzen Sie ${readOnly} auf ‹true›. ${wikiOfServer}`,
    ),
});

const warnings: Readonly<Record<ConfigWarningCode, Message>> = Object.freeze({
  token_from_environment: message(
    `Das Token steht in der Variable ${tokenVariable}.`,
    'Damit steht es im Klartext in der Konfiguration des KI-Assistenten, und andere Programme Ihres Benutzers können es lesen, solange Ecclium läuft.',
    `Legen Sie das Token in eine Datei mit den Rechten 600 und nennen Sie sie in ${tokenFile}.`,
  ),
  redaction_off: message(
    'Die Maskierung ist ausgeschaltet.',
    'Personendaten erreichen den KI-Assistenten unmaskiert.',
    `Setzen Sie ${quote('ECCLIUM_REDACTION')} auf ‹standard›, wenn das nicht gewollt ist.`,
  ),
  // On every start, because the assignments then name persons the service
  // account may not see (ADR 0083).
  assignment_names_all: message(
    `${quote('ECCLIUM_ASSIGNMENT_NAMES')} steht auf ‹all›.`,
    'Die Einteilungen in die Dienste nennen damit auch Personen aus Bereichen, die das Dienstkonto in ChurchTools nicht sehen darf. Dienste, die in ChurchTools die Namen verbergen, bleiben ohne Namen.',
    `Setzen Sie ${quote('ECCLIUM_ASSIGNMENT_NAMES')} auf ‹visible-persons› oder entfernen Sie die Variable, wenn das nicht gewollt ist.`,
  ),
  // On every start, because absences can say that somebody is ill (ADR
  // 0067).
  absence_details_shown: message(
    `${quote('ECCLIUM_ABSENCE_DETAILS')} steht auf ‹shown›.`,
    'Mit dem Toolset api erreichen Abwesenheiten von Personen den KI-Assistenten, mit Grund, etwa Krankheit, und Kommentar.',
    `Setzen Sie ${quote('ECCLIUM_ABSENCE_DETAILS')} auf ‹hidden› oder entfernen Sie die Variable, wenn das nicht gewollt ist.`,
  ),
  // On every start, because the previous key is a second secret on the
  // disk that serves only for a day (ADR 0069). A pseudonym holds for the
  // day it is made and the next, so from the second day after the change
  // no pseudonym of the previous key is valid any more.
  pseudonym_key_change: message(
    `Ein früherer Schlüssel für Pseudonyme ist in ${previousKeyFile} gesetzt.`,
    'Während eines Wechsels übersetzt Ecclium auch Pseudonyme aus dem früheren Schlüssel zurück, neue entstehen nur mit dem Schlüssel aus ' +
      `${keyFile}. Gültig ist ein Pseudonym am Tag, an dem es entstand, und am folgenden UTC-Tag.`,
    `Entfernen Sie ${previousKeyFile} und löschen Sie die Datei, sobald der UTC-Tag nach dem Wechsel vorbei ist.`,
  ),
  // On every start, because the tools of persons let the AI assistant see
  // names of persons and groups and their memberships (ADR 0060,
  // ADR 0064).
  persons_toolset_enabled: message(
    `Das Toolset ${personsToolset} ist eingeschaltet.`,
    'Der KI-Assistent kann damit Personen und Gruppen der Instanz nach Namen suchen und sieht Kennung und Name jedes Treffers. Er liest auch die Gruppen einer Person, die Angaben einer Gruppe mit ihrer Notiz und die Namen ihrer Mitglieder mit Rolle und Stand der Mitgliedschaft. Kontaktdaten liest er nicht. Jeder Aufruf steht in der Audit-Datei.',
    `Entfernen Sie ${personsToolset} aus ${toolsets}, wenn er diese Daten nicht sehen soll. ${insteadOfAll}`,
  ),
  // On every start, because the assignments to services let the AI
  // assistant see the names of the persons who serve (ADR 0064).
  events_toolset_enabled: message(
    `Das Toolset ${eventsToolset} ist eingeschaltet.`,
    'Der KI-Assistent kann damit Events, ihre Abläufe und die Dienste der Instanz lesen und sieht, wer in die Dienste eines Events eingeteilt ist, mit Kennung und Name, ausser bei Diensten, die die Namen verbergen, und in der Voreinstellung bei Personen, die das Dienstkonto nicht sehen darf. Kontaktdaten liest er nicht. Jeder Aufruf der Einteilungen steht in der Audit-Datei.',
    `Entfernen Sie ${eventsToolset} aus ${toolsets}, wenn er diese Daten nicht sehen soll. ${insteadOfAll}`,
  ),
  // On every start, because the escape hatch passes on whole answers of
  // ChurchTools, not fixed fields (ADR 0067). all never turns it on.
  api_toolset_enabled: message(
    `Das Toolset ${apiToolset} ist eingeschaltet.`,
    'Der KI-Assistent kann damit jede lesende Operation der API aufrufen, die Ecclium freigibt, und sieht die ganze Antwort, soweit das Dienstkonto sie sehen darf. E-Mail-Adressen, Telefonnummern und Geburtsdaten sind maskiert, Adressen, Notizen und andere Angaben nicht. Jeder Aufruf steht in der Audit-Datei und zählt gegen das Lesebudget.',
    `Entfernen Sie ${apiToolset} aus ${toolsets}, wenn er das nicht soll.`,
  ),
  // On every start that may write, because the switch lets the tools of
  // two toolsets and two commands write in ChurchTools (ADR 0029). The
  // action names the kill switch, which stops writing without a restart.
  writes_enabled: message(
    `${readOnly} steht auf ‹false›, Ecclium darf in ChurchTools schreiben.`,
    `Ist das Toolset ${quote('wiki')} eingeschaltet, bietet der Server Tools an, die Seiten im Wiki anlegen und ändern, mit ${quote('calendars')} Tools, die Termine anlegen und ändern und Buchungen anfragen. ‹ecclium undo› und ‹ecclium queue approve› schreiben in jedem Fall. Ein Tool schreibt erst nach einer Bestätigung oder mit einer Dauerfreigabe der Richtlinie, und jeder Schreibvorgang steht in der Audit-Datei.`,
    `${writesOff} Soll Ecclium nur lesen, setzen Sie ${readOnly} auf ‹true› oder entfernen Sie die Variable.`,
  ),
  // The same switch on the runner: it has no tools, its routines write
  // without a question to a person, within their entries of the policy
  // (ADR 0029, ADR 0033).
  runner_writes_enabled: message(
    `${readOnly} steht auf ‹false›, der Runner darf in ChurchTools schreiben.`,
    'Eine Routine, die ins Wiki schreibt, schreibt ohne Rückfrage an einen Menschen, soweit ihr Eintrag in der Richtlinie es erlaubt. Jeder Schreibvorgang steht in der Audit-Datei.',
    `${writesOff} Soll der Runner nicht ins Wiki schreiben, setzen Sie ${readOnly} auf ‹true› oder entfernen Sie die Variable. Liegt dann eine Routine, die ins Wiki schreibt, im Ordner der Routinen, startet der Runner nicht.`,
  ),
  // On every start that writes, because without snapshots no write can be
  // taken back and the echo confirms none (ADR 0029, ADR 0031).
  snapshots_off: message(
    `Die Snapshots der Schreibvorgänge sind mit ${snapshotsVariable} ausgeschaltet.`,
    'Ecclium hält vor einem Schreibvorgang den bisherigen Stand nicht fest, und kein Schreibvorgang lässt sich zurücknehmen. Auch das Echo, die Bestätigung im Freigabedialog des KI-Assistenten, gilt dann für keinen Schreibvorgang.',
    `Setzen Sie ${snapshotsVariable} auf ‹on› oder entfernen Sie die Variable, wenn das nicht gewollt ist.`,
  ),
  // On every start over HTTP with the echo set on purpose: there it holds
  // only then, and it shows the will of a person without proving it
  // (ADR 0029).
  echo_over_http: message(
    `${confirmationVariable} steht über HTTP auf ‹echo-allowed›.`,
    'Über HTTP bestätigt das Echo, die Bestätigung mit ‹ct_write_confirm› im Freigabedialog des KI-Assistenten, einen Schreibvorgang nur, weil Sie es so eingestellt haben. Das Echo macht den Willen eines Menschen sichtbar, beweist ihn aber nicht.',
    `Setzen Sie ${confirmationVariable} auf ‹elicitation-or-queue›, die Voreinstellung über HTTP, oder entfernen Sie die Variable.`,
  ),
  // On every start while an approval runs: no person sees these writes
  // before (ADR 0085). The report of `config check` and doctor names each.
  standing_approval: message(
    `Die Richtlinie in ${policyFile} enthält mindestens eine Dauerfreigabe.`,
    'Eine Identität schreibt damit auf ein Ziel, ohne dass jemand den Schreibvorgang vorher sieht. Liest der KI-Assistent einen Text mit versteckten Anweisungen, kann er auf dieses Ziel schreiben, was dort steht. Im Audit haben diese Schreibvorgänge den Weg ‹standing›.',
    '‹ecclium config check› nennt jede Dauerfreigabe mit ihrem letzten Tag. Eine leere Datei ‹writes-off-standing› im Ordner der Kill-Switches hält alle ohne Neustart an, und Ecclium fragt wieder. Um eine zu beenden, entfernen Sie ‹standing› aus dem Eintrag und starten Sie Ecclium neu.',
  ),
  standing_approval_oauth: message(
    'Eine Dauerfreigabe gilt für eine Person aus dem Anmeldedienst.',
    'Sie gilt für jeden Aufruf mit dieser Anmeldung, also auch im gewöhnlichen Gespräch und nicht nur in einer geplanten Aufgabe.',
    'Soll sie nur für die Aufgabe gelten, betreiben Sie für die Aufgabe einen zweiten Server mit eigener Adresse und eigenem Dienstkonto.',
  ),
  standing_approval_resting: message(
    'Die Dauerfreigaben der Richtlinie wirken nicht.',
    `Mit ${confirmationVariable} auf ‹queue› geht jeder Schreibvorgang in die Freigabe-Warteschlange. Mit ${snapshotsVariable} auf ‹off› lässt sich keiner zurücknehmen, und Ecclium schreibt nichts ohne Bestätigung.`,
    `Ändern Sie die Einstellung, wenn die Dauerfreigaben wirken sollen, oder entfernen Sie ‹standing› aus der Richtlinie.`,
  ),
  // One text for every setting: the report of the loader names none of
  // them, and never the path of a certificate. It names the provider of the
  // model as well, as the runner shows it too and sends its key there
  // (ADR 0056).
  trust_store_extended: message(
    'Node.js vertraut nicht nur den mitgelieferten Zertifizierungsstellen.',
    'Mindestens eine der Einstellungen ‹NODE_EXTRA_CA_CERTS›, ‹NODE_USE_SYSTEM_CA›, ‹SSL_CERT_FILE›, ‹SSL_CERT_DIR›, ‹--use-system-ca› und ‹--use-openssl-ca› ist gesetzt. Wer eine der zusätzlichen Zertifizierungsstellen kontrolliert, kann sich als Ihre ChurchTools-Instanz ausgeben, beim Runner auch als Anbieter eines Modells, und das Token oder den Schlüssel mitlesen.',
    'Behalten Sie die Einstellung nur, wenn das Zertifikat Ihrer Instanz oder Ihres Anbieters von einer eigenen Zertifizierungsstelle stammt. Sonst entfernen Sie sie aus der Konfiguration des KI-Assistenten oder des Runners.',
  ),
  // On every start, because a retention below a year is shorter than what
  // Art. 4 DSV asks of a log (ADR 0028). It is allowed all the same.
  audit_retention_short: message(
    `Die Audit-Dateien bleiben nach ${retention} weniger als zwölf Monate.`,
    'Nach Ablauf der Frist löscht Ecclium sie, auch ältere Dateien, die schon im Ordner liegen, und auch die anderer Einträge mit demselben Zustandsordner. Verlangt Ihr Recht ein Protokoll der Zugriffe, ist das oft kürzer als gefordert, die Datenschutzverordnung der Schweiz etwa verlangt mindestens ein Jahr.',
    `Prüfen Sie, wie lange Ihr Recht das Protokoll verlangt, und setzen Sie ${retention} danach oder entfernen Sie die Variable für zwölf Monate.`,
  ),
  audit_retention_without_state_dir: message(
    `${retention} ist gesetzt, ${stateDir} aber nicht.`,
    'Ohne den Zustandsordner schreibt Ecclium keine Audit-Datei, und die Frist bewirkt nichts.',
    `Setzen Sie ${stateDir} auf einen lokalen Ordner Ihres Benutzers mit den Rechten 700 oder entfernen Sie ${retention}.`,
  ),
  // On every start of the runner without its proxy, which every run also
  // notes in the audit (ADR 0035).
  egress_off: message(
    `Der Runner läuft ohne Proxy, weil ${egress} auf ‹off› steht.`,
    'Ohne Proxy begrenzt nur die Positivliste im Code die Ziele. Code, der am Kern vorbei eine Verbindung öffnet, erreicht dann jede Adresse. Jeder Lauf trägt den Vermerk im Audit.',
    `Setzen Sie ${egressProxy} auf einen Proxy, der nur die Ziele der Konfiguration durchlässt, und entfernen Sie ${egress}.`,
  ),
  // Only the list of the proxy uses the targets in the local network, and
  // the runner with `off` has no proxy (ADR 0035).
  egress_allow_lan_unused: message(
    `${allowLan} ist gesetzt, aber der Runner läuft ohne Proxy, weil ${egress} auf ‹off› steht.`,
    `Die Ziele im lokalen Netz wirken nur über die Liste, die ‹ecclium init egress› für den Proxy erzeugt. Ohne Proxy bewirken sie nichts.`,
    `Setzen Sie ${egressProxy} und entfernen Sie ${egress}, oder entfernen Sie ${allowLan}.`,
  ),
  // On every start with the switch in the official image, which doctor
  // also counts as a finding (ADR 0038).
  // On every start of the runner, because two aliases with one token are
  // one account with the rights of both (ADR 0033).
  runner_tokens_same: message(
    'Zwei Konten des Runners haben dasselbe Token.',
    `Zwei Dateien ‹ct_token_<Alias>› im Ordner aus ${runnerTokensDir} enthalten dasselbe Token. Die Routinen beider Konten lesen und schreiben dann mit denselben Rechten, und die Trennung der Konten in der Richtlinie gilt nicht.`,
    'Geben Sie jedem Konto ein eigenes Token eines eigenen Dienstkontos in ChurchTools. ‹ecclium doctor --runner› nennt die Konten derselben Person.',
  ),
  secret_file_check_relaxed: message(
    `Die Prüfung der Dateien mit Geheimnissen ist gelockert, weil ${secretFileCheck} auf ‹relaxed› steht.`,
    `${relaxedFiles} prüft Ecclium weder Eigentümer noch Rechte. Wer im Container oder auf dem Host eine dieser Dateien lesen oder ersetzen kann, liest das Geheimnis mit oder schiebt ein eigenes unter. Link, gewöhnliche Datei, Grösse und Zeichen prüft Ecclium weiter.`,
    `Geben Sie die Dateien nur als Secret Ihrer Plattform und nur lesbar in den Container. Erlaubt es die Plattform, legen Sie sie dem Benutzer des Images mit den Rechten 400 oder 600 ab und entfernen Sie ${secretFileCheck}.`,
  ),
  // The report of `ecclium config check` names each variable with its
  // former name (ADR 0055).
  variable_renamed: message(
    'Mindestens eine Variable ist noch unter ihrem alten Namen gesetzt.',
    'Ecclium übernimmt den Wert für den neuen Namen. Der alte Name gilt nur noch bis zur nächsten Minor-Version.',
    'Prüfen Sie mit ‹ecclium config check›, welche Variable es ist, und setzen Sie sie unter ihrem neuen Namen.',
  ),
  // Behind a reverse proxy without the list, every client counts as the
  // address of the proxy for the rate limit (ADR 0073).
  http_no_trusted_proxies: message(
    `Der Server über HTTP bindet ausserhalb von Loopback, aber ${trustedProxies} ist nicht gesetzt.`,
    'Das Rate-Limit zählt Fehlversuche je Adresse eines Clients. Läuft der Server hinter einem Reverse-Proxy, sieht er nur dessen Adresse, und die Fehlversuche aller Clients zählen zusammen. Ein gültiges Token geht trotzdem durch.',
    `Setzen Sie ${trustedProxies} auf die Adresse Ihres Reverse-Proxys, etwa ‹10.0.0.0/8› für das Netz, aus dem er verbindet. Erreichen Clients den Server direkt, können Sie die Meldung übergehen.`,
  ),
  // One text for every setting, which the report of the loader does not
  // name: a value of such a variable can hold a user and a password.
  preload_option_set: message(
    'Node.js lädt vor Ecclium weiteren Code.',
    'Mindestens eine der Optionen ‹--require›, ‹-r›, ‹--import›, ‹--loader› und ‹--experimental-loader› ist gesetzt, in ‹NODE_OPTIONS› oder im Befehl. Dieser Code läuft mit allen Rechten von Ecclium und sieht die Tokens.',
    'Behalten Sie die Option nur für Code, dem Sie wie Ecclium selbst vertrauen, etwa ein Werkzeug zur Überwachung. Sonst entfernen Sie sie.',
  ),
  environment_proxy_ignored: message(
    'Eine Einstellung für einen Proxy der Shell ist gesetzt, die Ecclium nicht nutzt.',
    `Mindestens eine der Einstellungen ‹HTTP_PROXY›, ‹HTTPS_PROXY›, ‹ALL_PROXY›, ‹NODE_USE_ENV_PROXY› und ‹--use-env-proxy› ist gesetzt. Ecclium nutzt nur den Proxy aus ${egressProxy}. Ist diese Variable nicht gesetzt, verbindet es direkt.`,
    `Soll Ecclium über einen Proxy gehen, setzen Sie ${egressProxy}. Sonst können Sie die Meldung übergehen.`,
  ),
});

/**
 * The message for a problem of the configuration. Code and variable are
 * read once, as own data properties; a getter is never run. The name of
 * the variable appears only when it fits the pattern of names the loader
 * reports; a value never does.
 *
 * @param problem - A problem from the report of the loader.
 * @returns The message in its three parts, frozen.
 * @throws {TypeError} When the problem is no plain record or its code is
 *   none of the catalog.
 * @example
 * ```ts
 * problemMessage({ code: 'url_missing', variable: 'ECCLIUM_CHURCHTOOLS_URL' }).action;
 * ```
 */
export function problemMessage(problem: ConfigProblem): Message {
  const given: unknown = problem;
  if (typeof given !== 'object' || given === null || isProxy(given)) {
    throw new TypeError('The problem code is unknown.');
  }
  // Own keys only: a code such as toString must not reach a method of
  // Object.prototype.
  const code = field(given, 'code');
  if (typeof code !== 'string' || !Object.hasOwn(problems, code)) {
    throw new TypeError('The problem code is unknown.');
  }
  const variable = field(given, 'variable');
  const raw =
    typeof variable === 'string' && namePattern.test(variable)
      ? variable
      : undefined;
  // Where in the file of the policy: the field, else the line, each only
  // in the form the loader builds.
  const path = field(given, 'field');
  const line = field(given, 'line');
  const at =
    typeof path === 'string' &&
    path.length <= maxFieldLength &&
    fieldPattern.test(path)
      ? ` im Feld ${quote(path)}`
      : Number.isSafeInteger(line) &&
          (line as number) >= 1 &&
          (line as number) <= maxLine
        ? ` in Zeile ${formatNumber(line as number)}`
        : '';
  return problems[code as ConfigProblemCode](
    raw === undefined ? undefined : quote(raw),
    raw,
    at,
  );
}

/**
 * The message for a warning of the configuration.
 *
 * @param code - A warning from the report of the loader.
 * @returns The message in its three parts, frozen.
 * @throws {TypeError} When the code is none of the catalog.
 * @example
 * ```ts
 * warningMessage('redaction_off').why;
 * ```
 */
export function warningMessage(code: ConfigWarningCode): Message {
  const given: unknown = code;
  if (typeof given !== 'string' || !Object.hasOwn(warnings, given)) {
    throw new TypeError('The warning code is unknown.');
  }
  return warnings[code];
}

// The three parts as one text. Not exported: a caller could otherwise
// turn any object with three strings into a text of the catalog.
const joined = (parts: Message): MessageText =>
  `${parts.what} ${parts.why} ${parts.action}` as MessageText;

/**
 * The text for a problem of the configuration: its message in one line,
 * what happens first.
 *
 * @param problem - A problem from the report of the loader.
 * @returns The text of the catalog.
 * @throws {TypeError} When the problem is no plain record or its code is
 *   none of the catalog.
 * @example
 * ```ts
 * problemText({ code: 'url_missing', variable: 'ECCLIUM_CHURCHTOOLS_URL' });
 * ```
 */
export function problemText(problem: ConfigProblem): MessageText {
  return joined(problemMessage(problem));
}

/**
 * The text for a warning of the configuration, in one line.
 *
 * @param code - A warning from the report of the loader.
 * @returns The text of the catalog.
 * @throws {TypeError} When the code is none of the catalog.
 * @example
 * ```ts
 * warningText('redaction_off');
 * ```
 */
export function warningText(code: ConfigWarningCode): MessageText {
  return joined(warningMessage(code));
}
