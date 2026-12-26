/**
 * The German texts of `ecclium serve-http` (ADR 0073, ADR 0074). No text
 * names a token, a path or a message of the system: the path of a file
 * can hold the name of a user, and a message of the system names the
 * path.
 *
 * @packageDocumentation
 */
import type {
  EccliumConfig,
  OAuthKeysProblem,
  OAuthMetadataProblem,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpBindReason,
  HttpBindTarget,
} from '@ecclium/mcp-churchtools-server/http';

import { formatNumber } from '../messages/index.js';

const address = '‹ECCLIUM_HTTP_ADDRESS›';
const port = '‹ECCLIUM_HTTP_PORT›';
const hosts = '‹ECCLIUM_ALLOWED_HOSTS›';
const file = '‹ECCLIUM_HTTP_TOKENS_FILE›';
const readOnly = '‹ECCLIUM_READ_ONLY›';
const issuer = '‹ECCLIUM_OAUTH_ISSUER›';
const algorithms = '‹ECCLIUM_OAUTH_ALGORITHMS›';
const proxy = '‹ECCLIUM_EGRESS_PROXY›';
const keysOrigin = '‹ECCLIUM_OAUTH_KEYS_ORIGIN›';

/** Fixed texts of the start and the end. */
export const serveHttpTexts = Object.freeze({
  readOnly: `Der Server über HTTP liest nur. Schreib-Tools bietet er erst mit ${readOnly} auf ‹false› an.`,
  noToken: `Die Datei aus ${file} hält kein Token, das heute gilt. Jede Anmeldung mit einem Bearer-Token endet deshalb mit 401. Legen Sie mit ‹ecclium token create› ein Token an. Der Server liest die Datei bei jeder Anfrage neu, ein Neustart ist nicht nötig.`,
  signal:
    'Der Server über HTTP schliesst nach einem Signal. Laufende Anfragen enden noch, höchstens zehn Sekunden lang. Ein zweites Signal beendet ihn sofort.',
});

/**
 * How many tokens the file holds that hold today.
 *
 * @param valid - The tokens that hold today.
 * @param writing - How many of them have the scope `write`.
 * @param reads - Whether the server only reads, so that the scope `write`
 *   opens nothing.
 * @returns One line for stderr.
 * @example
 * ```ts
 * tokensText(2, 1, true);
 * ```
 */
export function tokensText(
  valid: number,
  writing: number,
  reads: boolean,
): string {
  const holds =
    valid === 1
      ? 'ein Token, das heute gilt'
      : `${formatNumber(valid)} Tokens, die heute gelten`;
  const which = writing === 1 ? 'hat eines' : `haben ${formatNumber(writing)}`;
  const scope =
    writing === 0
      ? reads
        ? ''
        : ' Keines hat den Scope ‹write›, deshalb sieht keines ein Schreib-Tool.'
      : reads
        ? ` Davon ${which} den Scope ‹write›, der nichts freischaltet, solange der Server nur liest.`
        : ` Davon ${which} den Scope ‹write› und ${writing === 1 ? 'darf' : 'dürfen'} schreiben.`;
  return `Die Datei aus ${file} hält ${holds}.${scope}`;
}

/**
 * How a server over HTTP that writes confirms each write (ADR 0029,
 * ADR 0073). Only a token with the scope `write` sees a write tool.
 *
 * @param confirmation - The way of confirmation of the configuration.
 * @returns One line for stderr.
 * @example
 * ```ts
 * writingText('elicitation-or-queue');
 * ```
 */
export function writingText(
  confirmation: EccliumConfig['writeConfirmation'],
): string {
  const start =
    'Der Server über HTTP schreibt, nur mit einem Token mit dem Scope ‹write›.';
  switch (confirmation) {
    case 'elicitation-or-queue':
      return `${start} Jeden Schreibvorgang ohne Dauerfreigabe bestätigt eine Person im Client mit einer Rückfrage, wenn der Client sie kann, sonst wartet er in der Freigabe-Warteschlange auf ‹ecclium queue approve›.`;
    case 'queue':
      return `${start} Jeder Schreibvorgang wartet in der Freigabe-Warteschlange auf ‹ecclium queue approve›.`;
    case 'echo-allowed':
      return `${start} Jeden Schreibvorgang ohne Dauerfreigabe bestätigt eine Person im Client mit einer Rückfrage, wenn der Client sie kann, sonst mit ‹ct_write_confirm›, wo das gilt, sonst wartet er in der Freigabe-Warteschlange auf ‹ecclium queue approve›.`;
  }
}

/** The ways a client signs in at the server over HTTP (ADR 0074). */
export interface SignInWays {
  /** Whether the file of the bearer tokens is set. */
  readonly bearer: boolean;
  /** Whether the OAuth mode is on. */
  readonly oauth: boolean;
}

/**
 * Where the server takes requests, once it listens, and with which sign-in.
 * The address stands here in clear, unlike in `ecclium config check`,
 * whose output may go into a public issue: the operator needs it to set up
 * a client, and the line goes only to the log of the operator.
 *
 * @param bound - The address it listens on, an IP address written out.
 * @param bound.address - The address.
 * @param bound.port - The port.
 * @param ways - The ways of the sign-in, the bearer tokens alone if left
 *   out.
 * @returns One line for stderr with the address of MCP.
 * @example
 * ```ts
 * listeningText({ address: '127.0.0.1', port: 8765 });
 * listeningText({ address: '127.0.0.1', port: 8765 }, { bearer: false, oauth: true });
 * ```
 */
export function listeningText(
  bound: {
    readonly address: string;
    readonly port: number;
  },
  ways: SignInWays = { bearer: true, oauth: false },
): string {
  const host = bound.address.includes(':')
    ? `[${bound.address}]`
    : bound.address;
  const signIn = !ways.oauth
    ? 'nur mit einem Bearer-Token'
    : ways.bearer
      ? 'nur mit einem Bearer-Token oder einem JWT des Anmeldediensts'
      : 'nur mit einem JWT des Anmeldediensts';
  return `Der Server über HTTP nimmt Anfragen an ‹http://${host}:${String(bound.port)}/mcp› an, ${signIn}. Beenden Sie ihn mit Ctrl+C oder SIGTERM.`;
}

/**
 * The start of the OAuth mode, with numbers only: how many keys of the
 * sign-in service the server may use, and whether bearer tokens hold
 * beside it (ADR 0074). No text names the issuer or the address of the
 * keys, which can name the parish.
 *
 * @param keys - How many keys the first fetch brought that the server may
 *   use.
 * @param bearer - Whether the file of the bearer tokens is set.
 * @returns One line for stderr.
 * @example
 * ```ts
 * oauthText(2, false);
 * ```
 */
export function oauthText(keys: number, bearer: boolean): string {
  const held =
    keys === 1
      ? 'einen Schlüssel, mit dem der Server ein JWT prüfen kann'
      : `${formatNumber(keys)} Schlüssel, mit denen der Server ein JWT prüfen kann`;
  const tokens = bearer
    ? ' Bearer-Tokens aus der Datei gelten daneben.'
    : ` Bearer-Tokens gelten nicht, weil ${file} nicht gesetzt ist.`;
  return `Der OAuth-Modus gilt. Der Anmeldedienst aus ${issuer} nennt ${held}.${tokens}`;
}

/**
 * Why the metadata of the sign-in service cannot be used, with what to do
 * (ADR 0074). The start ends with 69 for `unreachable` and `missing`, with
 * 70 for `internal`, else with 78.
 *
 * @param problem - Why the metadata cannot be used.
 * @returns One line for stderr.
 * @example
 * ```ts
 * oauthMetadataText('issuer');
 * ```
 */
export function oauthMetadataText(problem: OAuthMetadataProblem): string {
  switch (problem) {
    case 'unreachable':
      return `Der Server erreicht den Anmeldedienst aus ${issuer} nicht. Prüfen Sie, ob der Dienst läuft und dieser Rechner ihn unter seinem Namen erreicht, mit ${proxy} auch über den Proxy.`;
    case 'missing':
      return `Der Anmeldedienst aus ${issuer} nennt seine Metadaten an keinem der Orte, an denen die MCP-Spezifikation sie sucht. Prüfen Sie den Aussteller: Er ist genau der Wert ‹issuer› aus den Metadaten des Dienstes, bei Keycloak etwa ‹https://login.example.org/realms/ecclium›.`;
    case 'form':
      return 'Die Metadaten des Anmeldediensts sind kein JSON-Objekt, das Ecclium lesen kann, oder grösser als 256 KiB. Prüfen Sie, ob unter dem Aussteller wirklich der Anmeldedienst antwortet.';
    case 'issuer':
      return `Die Metadaten des Anmeldediensts nennen einen anderen Aussteller als ${issuer}. Setzen Sie die Variable genau auf den Wert ‹issuer› aus den Metadaten, Zeichen für Zeichen, auch mit oder ohne ‹/› am Ende.`;
    case 'keys_address':
      return 'Die Metadaten des Anmeldediensts nennen in ‹jwks_uri› keine Adresse mit ‹https›, die Ecclium annimmt: einen Namen mit Punkt, keine IP-Adresse und nicht ‹localhost›, einen Pfad ohne Query. Der Server muss den Dienst unter seinem Namen erreichen, wie ein Client. Stellen Sie im Anmeldedienst die Adresse ein, unter der er öffentlich erreichbar ist, bei Keycloak etwa mit der Option ‹hostname›.';
    case 'keys_origin':
      return `Die Metadaten des Anmeldediensts nennen in ‹jwks_uri› Schlüssel auf einem anderen Origin als dem des Ausstellers aus ${issuer}. Ecclium liest Schlüssel nur dort, damit geänderte Metadaten den Server nicht zu Schlüsseln auf einem fremden Server schicken. Liegen die Schlüssel Ihres Dienstes bewusst auf einem anderen Origin, nennen Sie genau diesen in ${keysOrigin}, etwa ‹https://keys.example.org›.`;
    case 'internal':
      return 'Der Start im OAuth-Modus scheiterte an einem inneren Fehler. Das Log nennt die Zeilen des ausgehenden Wegs.';
  }
}

/**
 * Why the keys of the sign-in service cannot be used at the start, with
 * what to do (ADR 0074). The start ends with 69 for `unreachable`, with 70
 * for `internal`, else with 78.
 *
 * @param problem - Why the fetch failed.
 * @returns One line for stderr.
 * @example
 * ```ts
 * oauthKeysText('none');
 * ```
 */
export function oauthKeysText(problem: OAuthKeysProblem): string {
  switch (problem) {
    case 'unreachable':
      return 'Der Server konnte die Schlüssel des Anmeldediensts nicht holen. Prüfen Sie, ob der Dienst läuft und dieser Rechner die Adresse aus ‹jwks_uri› seiner Metadaten erreicht.';
    case 'form':
      return 'Die Schlüssel des Anmeldediensts sind kein JSON Web Key Set, das Ecclium lesen kann, oder mehr als 32 Schlüssel. Prüfen Sie, ob unter der Adresse aus ‹jwks_uri› der Anmeldedienst antwortet, und entfernen Sie dort Schlüssel, die er nicht mehr braucht.';
    case 'none':
      return `Unter den Schlüsseln des Anmeldediensts ist keiner, mit dem der Server ein JWT mit den Algorithmen aus ${algorithms} prüfen kann. Keycloak signiert voreingestellt mit ‹RS256›: Setzen Sie dann ${algorithms} auf ‹RS256›, oder legen Sie im Realm einen Schlüssel für ‹ES256› an und stellen Sie ‹ES256› als voreingestellten Algorithmus des Realms ein.`;
    case 'internal':
      return 'Der Start im OAuth-Modus scheiterte an einem inneren Fehler. Das Log nennt die Zeilen des ausgehenden Wegs.';
  }
}

/**
 * Where the server offers its metrics, when the operator set a port for
 * them (ADR 0073).
 *
 * @param bound - The address and port of the metrics.
 * @param bound.address - The address.
 * @param bound.port - The port.
 * @returns One line for stderr with the address of the metrics.
 * @example
 * ```ts
 * metricsListeningText({ address: '127.0.0.1', port: 9464 });
 * ```
 */
export function metricsListeningText(bound: {
  readonly address: string;
  readonly port: number;
}): string {
  const host = bound.address.includes(':')
    ? `[${bound.address}]`
    : bound.address;
  return `Die Metriken stehen unter ‹http://${host}:${String(bound.port)}/metrics›, ohne Anmeldung und nur mit Zahlen.`;
}

// The names of the variables of a port in a text: the port for MCP or the
// port for the metrics.
const variablesOf = (
  target: HttpBindTarget,
): {
  readonly address: string;
  readonly port: string;
  readonly hosts: string;
  readonly reach: string;
} =>
  target === 'metrics'
    ? {
        address: '‹ECCLIUM_HTTP_METRICS_ADDRESS›',
        port: '‹ECCLIUM_HTTP_METRICS_PORT›',
        hosts: '‹ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS›',
        reach: 'die Überwachung die Metriken erreicht, mit dem Port',
      }
    : { address, port, hosts, reach: 'Clients den Server erreichen' };

/**
 * Why the server could not bind, with what to do.
 *
 * @param reason - The reason of the error of the binding.
 * @param code - The code of the system for `listen`, such as `EADDRINUSE`.
 * @param target - Which port, the one for MCP if left out.
 * @returns One line for stderr.
 * @example
 * ```ts
 * bindText('listen', 'EADDRINUSE', 'metrics');
 * ```
 */
export function bindText(
  reason: HttpBindReason,
  code: string | undefined,
  target: HttpBindTarget = 'mcp',
): string {
  const named = variablesOf(target);
  switch (reason) {
    case 'address':
      return `Die Adresse aus ${named.address} ist keine ausgeschriebene IP-Adresse. Geben Sie etwa ‹127.0.0.1› oder ‹::1› an.`;
    case 'allowed-hosts':
      return `Die Adresse aus ${named.address} liegt ausserhalb von Loopback, aber ${named.hosts} ist nicht gesetzt. Setzen Sie die Namen, unter denen ${named.reach}.`;
    case 'port':
      return `Der Port aus ${named.port} liegt ausserhalb von 1 bis 65'535.`;
    case 'listen':
      switch (code) {
        case 'EADDRINUSE':
          return `Der Port aus ${named.port} ist an dieser Adresse schon belegt, etwa durch einen zweiten Server. Beenden Sie den anderen Dienst oder wählen Sie einen anderen Port.`;
        case 'EACCES':
          return `Das System erlaubt diesem Benutzer den Port aus ${named.port} nicht, etwa einen Port unter 1'024. Wählen Sie einen höheren Port.`;
        case 'EADDRNOTAVAIL':
          return `Die Adresse aus ${named.address} gehört zu keiner Schnittstelle dieses Rechners. Prüfen Sie die Adresse.`;
        default:
          return `Der Server über HTTP konnte nicht an Adresse und Port binden. Ecclium zeigt keine Meldung des Systems, weil sie Pfade oder Namen nennen kann. Prüfen Sie ${named.address} und ${named.port}.`;
      }
  }
}
