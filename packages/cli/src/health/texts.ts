/**
 * The texts of `ecclium health` (ADR 0038), in German, each with what
 * happened, why and what to do. Docker keeps the output of the last
 * checks, and `docker inspect` shows it, so a text names neither a host
 * nor a path of the configuration, only variables and minutes.
 *
 * @packageDocumentation
 */

// Minutes as a person says them: under one minute, one minute or more.
const minutesAgo = (minutes: number): string =>
  minutes < 1
    ? 'vor weniger als einer Minute'
    : minutes === 1
      ? 'vor 1 Minute'
      : `vor ${String(minutes)} Minuten`;

/** The fixed texts of the command, by case. */
export const healthTexts = Object.freeze({
  config_invalid:
    'Die Konfiguration ist ungültig, deshalb hat ‹ecclium health› nichts geprüft. Mit ihr startet auch der Server oder der Runner nicht. Beheben Sie die Probleme oben und prüfen Sie mit ‹ecclium config check›.',
  http_healthy: 'Der Server über HTTP antwortet auf ‹/healthz› mit 200.',
  http_no_connection:
    'Der Server über HTTP nimmt keine Verbindung an. Er läuft nicht, startet noch oder hört auf einer anderen Adresse oder einem anderen Port als in ‹ECCLIUM_HTTP_ADDRESS› und ‹ECCLIUM_HTTP_PORT›. Prüfen Sie das Log des Containers.',
  http_no_answer:
    'Der Server über HTTP nahm die Verbindung an, gab auf ‹/healthz› aber keine ganze Antwort in der Frist. Er ist überlastet oder hängt. Prüfen Sie das Log des Containers und starten Sie ihn neu, wenn der Zustand anhält.',
  runner_unset:
    'Für die Prüfung des Runners fehlt ‹ECCLIUM_RUNNER_METRICS_FILE›. Nur das Alter der Metrikdatei zeigt, dass der Runner noch arbeitet. Setzen Sie die Variable für den Runner; das Image des Runners setzt sie von sich aus.',
  runner_missing:
    'Die Metrikdatei des Runners fehlt. Der Runner schreibt sie bei seinem Start und nach jedem Durchgang, er läuft also nicht oder schreibt an einen anderen Ort. Prüfen Sie das Log des Containers und ‹ECCLIUM_RUNNER_METRICS_FILE›.',
  runner_unreadable:
    'Die Metrikdatei des Runners liess sich nicht lesen: Sie oder ihr Ordner ist nicht privat, gehört einem anderen Benutzer, ist zu gross oder keine Datei, die der Runner geschrieben hat. Prüfen Sie Ordner und Datei; der Runner ersetzt die Datei beim nächsten Durchgang.',
});

/**
 * The text for an answer of the server with another status than 200.
 *
 * @param status - The status of the answer, 100 to 599.
 * @returns The text.
 * @example
 * ```ts
 * httpStatusText(503);
 * ```
 */
export const httpStatusText = (status: number): string =>
  `Der Server über HTTP antwortete auf ‹/healthz› mit ${String(status)} statt 200. Ein Proxy vor ihm oder ein anderer Dienst auf dem Port könnte antworten. Prüfen Sie das Log des Containers und ‹ECCLIUM_HTTP_PORT›.`;

/**
 * The text for a metrics file the runner wrote within the limit.
 *
 * @param minutes - How long ago, in whole minutes.
 * @param limit - The limit, in whole minutes.
 * @returns The text.
 * @example
 * ```ts
 * runnerHealthyText(3, 50);
 * ```
 */
export const runnerHealthyText = (minutes: number, limit: number): string =>
  `Der Runner hat seine Metrikdatei ${minutesAgo(minutes)} geschrieben, erlaubt sind ${String(limit)} Minuten.`;

/**
 * The text for a metrics file older than the limit.
 *
 * @param minutes - How long ago, in whole minutes.
 * @param limit - The limit, in whole minutes.
 * @returns The text.
 * @example
 * ```ts
 * runnerStaleText(72, 50);
 * ```
 */
export const runnerStaleText = (minutes: number, limit: number): string =>
  `Der Runner hat seine Metrikdatei zuletzt ${minutesAgo(minutes)} geschrieben, erlaubt sind ${String(limit)} Minuten. Er schaut mindestens alle 15 Minuten nach seinen Routinen und schreibt die Datei danach neu, er hängt also oder arbeitet nicht mehr. Prüfen Sie das Log des Containers und starten Sie ihn neu.`;
