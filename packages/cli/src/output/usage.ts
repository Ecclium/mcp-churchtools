/**
 * The fixed texts of the command line about its own use (ADR 0055). No
 * text repeats an argument: an option or a word on the command line can
 * hold a token.
 *
 * @packageDocumentation
 */

/** The short form of the call. */
export const usageLine =
  'Aufruf: ecclium stdio | ecclium serve-http | ecclium config check [Optionen] | ecclium audit verify [Optionen] | ecclium audit show [Optionen] | ecclium policy init --interactive | ecclium policy init --routine <Routine> --credential <Alias> | ecclium init --public-name <Name> [--http-port <Port>] | ecclium init egress | ecclium doctor [--http | --runner] [--show-values] | ecclium undo <Kennung> [--overwrite] [--runner | --server] | ecclium undo --run <Lauf> [--overwrite] | ecclium marker adopt --run <Lauf> [--confirm <Prüfwert>] | ecclium queue list [--runner] | ecclium queue show <Kennung> [--runner] | ecclium queue approve <Kennung> --confirm <Prüfwert> [--runner] | ecclium queue reject <Kennung> [--runner] | ecclium run-once --due | ecclium run-once <Routine> [--preview] | ecclium runner | ecclium token create <Name> [--write] [--days <Tage>] | ecclium token rotate <Name> [--days <Tage>] | ecclium token revoke <Name> | ecclium token list | ecclium health http | ecclium health runner | ecclium --version';

/** The help, for `--help` and `-h`. */
export const helpLines: readonly string[] = Object.freeze([
  usageLine,
  '  stdio                 startet den Server für einen KI-Assistenten über stdio',
  '  serve-http            startet den Server über HTTP mit Bearer-Tokens, nur lesend, bis ein Signal ihn anhält',
  '  config check          prüft die Konfiguration aus der Umgebung, ohne ChurchTools anzufragen',
  '    --show-values       zeigt bei der Prüfung auch den Host, ein abweichendes Subjekt, den Zustands- und den Schlüsselordner',
  '    --runner            prüft die Konfiguration des Runners und seine Routinen, ohne ChurchTools und die Modelle anzufragen',
  '    --http              prüft die Konfiguration des Servers über HTTP, ohne ChurchTools anzufragen',
  '  audit verify          prüft die Audit-Dateien gegen ihre Ketten, braucht nur ‹ECCLIUM_STATE_DIR›',
  '    --log <Datei>       prüft auch gegen die Anker aus diesem Log, ‹-› liest stdin, mehrmals möglich',
  '    --allow-unchained   lässt Dateien ohne Kette aus einer Version vor der Kette zu, statt sie als Befund zu nennen',
  '  audit show            zählt die Aufrufe in den Audit-Dateien je Tag und Tool',
  '    --object <Kennung>  zeigt stattdessen die Aufrufe, die eine Kennung wie ‹person:42› nennen',
  '    --run <Lauf>        zeigt stattdessen einen Lauf einer Routine: Ausgang, Lesungen und Schreibvorgänge',
  '    --since <Tag>       ab diesem Tag in UTC, in der Form JJJJ-MM-TT',
  '    --until <Tag>       bis und mit diesem Tag in UTC',
  '  policy init           schlägt einen Teil der Richtlinie als YAML auf stdout vor und fragt ChurchTools nach den Namen',
  '    --interactive       den interaktiven Teil aus den Audit-Dateien',
  '    --routine <Routine> den Eintrag einer Routine für ihre Seite im Wiki, zum Einfügen unter ‹unattended›',
  '    --credential <Alias> mit ‹--routine›: das Konto, das später schreibt und jetzt die Namen liest, mit der Konfiguration des Runners',
  '  init                  richtet das Bundle für das Self-Hosting in diesem Ordner ein: fragt nach ChurchTools, den Tokens und dem Modell, prüft die Antworten und schreibt die Dateien, ohne eine zu überschreiben',
  '    --public-name <Name> der Name des Servers aus ‹MCP_HOST›, den der Dienst ‹init› selbst setzt',
  '    --http-port <Port>  der Port am Rechner aus ‹HTTP_PORT› in .env',
  '  init egress           schreibt die Liste der Ziele für die Vorlage für Squid auf stdout, aus der Konfiguration des Runners',
  '  doctor                prüft den Server über stdio: die Konfiguration, die Richtlinie, die Rechte seines Kontos, die Uhr und das Alter des Images',
  '    --http              prüft den Server über HTTP, dazu seine Bearer-Tokens und den Anmeldedienst',
  '    --runner            prüft den Runner: den Weg nach aussen über den Proxy, die Anbieter, die Richtlinie, die Routinen und die Rechte seiner Konten',
  '    --show-values       nennt bei ‹doctor› auch Hosts, Ports, die Namen der Tokens und genaue Abweichungen und Tage',
  '  undo <Kennung>        nimmt einen Schreibvorgang aus seinem Snapshot zurück, die Kennung steht im Audit',
  '    --overwrite         schreibt auch, wenn jemand die Seite seither geändert hat',
  '    --runner            nimmt den Schreibvorgang eines Laufs zurück, mit der Konfiguration des Runners',
  '    --server            nimmt einen Schreibvorgang des Servers zurück, den keine Zeile im Audit nennt',
  '  undo --run <Lauf>     nimmt jeden Schreibvorgang eines Laufs zurück, auch aus Freigaben, den neuesten zuerst, mit der Konfiguration des Runners',
  '  marker adopt --run <Lauf> zeigt den Abschnitt der Periode eines Laufs, den ein Snapshot belegt, zum neuen Signieren nach einem verlorenen Schlüssel, mit der Konfiguration des Runners',
  '    --confirm <Prüfwert> signiert ihn mit dem Prüfwert der Vorschau neu, wenn die Seite noch so steht',
  '  queue list            zeigt, was in der Freigabe-Warteschlange auf Ihre Freigabe wartet',
  '  queue show <Kennung>  zeigt den ganzen Unterschied eines Eintrags und seinen Prüfwert',
  '  queue approve <Kennung> gibt einen Eintrag frei und schreibt ihn sofort, auf dem Stand des Ziels von jetzt, nur in einem Terminal',
  '    --confirm <Prüfwert> mit ‹queue approve›: der Prüfwert aus ‹queue show›',
  '  queue reject <Kennung> weist einen Eintrag ab und vernichtet seinen Inhalt',
  '    --runner            mit ‹queue›: die Warteschlange des Runners, mit seiner Konfiguration; ‹approve› dann nur für einen Eintrag aus einem Lauf',
  '  run-once --due        führt jede Routine aus, die fällig ist, eine nach der anderen, und endet dann',
  '  run-once <Routine>    führt eine Routine von Hand aus, mit der Periode ihrer letzten Auslösung',
  '    --preview           zeigt den Abschnitt nur auf stdout und schreibt nichts, auch ohne Eintrag in der Richtlinie',
  '  runner                führt als Daemon jede Routine zu ihrer Zeit aus, bis ein Signal ihn anhält',
  '  token create <Name>   legt ein Bearer-Token für den Server über HTTP an, schreibt nur seinen Hash in die Datei aus ‹ECCLIUM_HTTP_TOKENS_FILE› und das Token allein auf stdout',
  '    --write             mit dem Scope ‹write› für Schreib-Tools, sonst nur ‹read›',
  '    --days <Tage>       mit ‹create› und ‹rotate›: so viele Tage gilt das neue Token, 1 bis 365, sonst 180',
  '  token rotate <Name>   legt ein neues Token mit denselben Scopes an, die bisherigen gelten noch höchstens 7 Tage',
  '  token revoke <Name>   entfernt jedes Token mit diesem Namen, der Server nimmt es ab der nächsten Anfrage nicht mehr an',
  '  token list            zeigt Name, Scopes und Tage jedes Tokens, nie einen Hash',
  '  health http           prüft für den Healthcheck des Containers, ob der Server über HTTP auf ‹/healthz› mit 200 antwortet',
  '  health runner         prüft für den Healthcheck des Containers, ob der Runner seine Metrikdatei in der Frist neu geschrieben hat',
  '  --version             zeigt die Version von Ecclium, allein im Aufruf',
  '  -h, --help            zeigt diese Hilfe',
]);

/** What is wrong with a call. */
export type UsageProblem = 'command' | 'option' | 'repeated' | 'value';

/** One text per kind of wrong call: what, why and what to do. */
export const usageProblemTexts: Readonly<Record<UsageProblem, string>> =
  Object.freeze({
    command:
      'Der Befehl ist unvollständig oder unbekannt. Diese Version von Ecclium kennt nur ‹ecclium stdio›, ‹ecclium serve-http›, ‹ecclium config check›, ‹ecclium audit verify›, ‹ecclium audit show›, ‹ecclium policy init›, ‹ecclium init›, ‹ecclium init egress›, ‹ecclium doctor›, ‹ecclium undo›, ‹ecclium marker adopt› mit ‹--run›, ‹ecclium queue›, ‹ecclium run-once›, diesen mit ‹--due› oder einer Routine, ‹ecclium runner›, ‹ecclium token› und ‹ecclium health› mit ‹http› oder ‹runner›. Prüfen Sie den Aufruf mit ‹ecclium --help›.',
    option:
      'Eine Option ist unbekannt oder gehört zu einem anderen Befehl. Ecclium nennt sie nicht, weil darin ein Token stehen könnte. Prüfen Sie den Aufruf mit ‹ecclium --help›.',
    repeated:
      'Eine Option steht mehr als einmal im Aufruf. Ausser ‹--log› gilt jede Option nur einmal, damit kein Aufruf zweideutig ist. Nennen Sie jede andere Option höchstens einmal.',
    value:
      'Eine Option hat einen Wert, den sie nicht annimmt, oder ihr fehlt einer. ‹--show-values›, ‹--runner›, ‹--http›, ‹--interactive›, ‹--overwrite›, ‹--due›, ‹--preview›, ‹--write›, ‹--version› und ‹--help› nehmen keinen Wert an, ‹--log›, ‹--object›, ‹--run›, ‹--since›, ‹--until›, ‹--routine›, ‹--credential›, ‹--confirm›, ‹--days›, ‹--public-name› und ‹--http-port› brauchen einen. Prüfen Sie den Aufruf mit ‹ecclium --help›.',
  });

/** The one text for an internal error. */
export const internalErrorText =
  'Der Befehl ist mit einem internen Fehler abgebrochen. Einzelheiten zeigt Ecclium nicht, weil sie Werte der Konfiguration enthalten könnten. Versuchen Sie es erneut und melden Sie den Fehler, wenn er bleibt.';
