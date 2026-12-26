# Betrieb über HTTP

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Diese Seite beschreibt, wie Sie Ecclium aus dem Quellcode als Server über HTTP starten und Claude Code mit einem Bearer-Token anbinden. Über HTTP läuft der Server als eigener, langlebiger Prozess, und Clients verbinden sich mit ihm über eine Adresse wie `http://127.0.0.1:8765/mcp`.

Ohne weitere Angaben liest der Server über HTTP nur. Wie er schreibt, steht unter «Schreiben über HTTP». Neben den Bearer-Tokens nimmt er im OAuth-Modus auch JWT eines Anmeldediensts an, den Sie betreiben (siehe «OAuth-Modus»). Das Image des Servers beschreibt [Container-Images](container.md). Eine Vorlage für Docker Compose mit einem Reverse-Proxy beschreibt [Self-Hosting mit Docker Compose](selfhost.md).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools.

Geprüft am 27.11.2026 unter macOS mit Claude Code 2.1.332 und einem Server auf `127.0.0.1` gegen eine Testinstanz mit synthetischen Daten: Claude Code verband sich mit dem Skript unter «Claude Code», rief `ct_whoami` und die Liste der Kategorien des Wikis auf, und das Audit nannte den Akteur des Tokens. Am 28.11.2026 hängte Claude Code über denselben Weg mit einem Token mit `write` einen Abschnitt an eine Seite an, nach einer Rückfrage, die das Audit mit dem Weg `elicitation` nennt.

## Voraussetzungen

- Ein gebauter Checkout wie unter «Bauen» in [Betrieb über stdio](stdio.md), mit dem absoluten Pfad von Node.js aus `mise which node`.
- Ein eigenes Dienstkonto in ChurchTools mit einer Token-Datei, wie unter «Token-Datei» in [Betrieb über stdio](stdio.md) und in [Dienstkonto in ChurchTools](dienstkonto.md). Über HTTP nimmt Ecclium das Token nur aus einer Datei, nie aus der Umgebung.
- Ein Zustandsordner Ihres Benutzers mit den Rechten 700, der zwischen zwei Starts erhalten bleibt. Darin liegen die Audit-Datei, die Zähler des Lesebudgets und der Tag der letzten Verwendung jedes Bearer-Tokens.

Auf dieser Seite steht `ecclium` für `/pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js`.

## Bearer-Tokens

Jeder Client meldet sich mit einem eigenen Bearer-Token an. Ein Token hat die Form `ecclium_mcp_` mit 49 Zeichen dahinter, gilt standardmässig 180 Tage und hat den Scope `read`. In der Datei aus `ECCLIUM_HTTP_TOKENS_FILE` steht je Token nur sein Name, sein SHA-256, seine Scopes und seine Tage, nie das Token selbst ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md)).

Ein neues Token geht allein auf stdout. Schreiben Sie es direkt in eine Datei, die nur Ihr Benutzer lesen kann, damit es weder im Terminal noch in der History der Shell steht:

```sh
export ECCLIUM_HTTP_TOKENS_FILE=/pfad/zur/http-tokens.yaml
(umask 077 && ecclium token create claude-code-buero > /pfad/zum/client-token)
```

Der Name ist neutral, nie der Name einer Person: Er steht im Audit als Akteur `bearer:claude-code-buero`. Die Klammern mit `umask 077` sorgen dafür, dass die Datei des Clients die Rechte 600 bekommt.

- `ecclium token list` zeigt Name, Scopes, die Tage jedes Tokens und mit `ECCLIUM_STATE_DIR` den Tag seiner letzten Verwendung, nie einen Hash.
- `ecclium token rotate <Name>` legt ein neues Token mit denselben Scopes an. Die bisherigen gelten noch höchstens sieben Tage, damit Sie den Client in Ruhe umstellen können.
- `ecclium token revoke <Name>` entfernt jedes Token dieses Namens. Der Server liest die Datei bei jeder Anfrage neu, ein Widerruf wirkt deshalb ab der nächsten Anfrage, ohne Neustart.

Ist die Datei im Betrieb ungültig oder nicht lesbar, etwa nach einer Änderung von Hand, endet jede Anmeldung mit einem Bearer-Token mit 401, bis sie wieder gilt; ein JWT im OAuth-Modus gilt weiter. So hebt eine beschädigte Datei nie einen Widerruf auf.

## Starten

```sh
export ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools
export ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei
export ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner
export ECCLIUM_HTTP_TOKENS_FILE=/pfad/zur/http-tokens.yaml
ecclium serve-http
```

Ohne weitere Angaben bindet der Server an `127.0.0.1` und den Port `8765` und nimmt in den Kopfzeilen `Host` und `Origin` nur die Namen von Loopback mit diesem Port an. Die übrigen Variablen, etwa `ECCLIUM_TOOLSETS` und `ECCLIUM_REDACTION`, gelten wie über stdio ([Konfiguration](../configuration.md)).

Ohne `ECCLIUM_HTTP_TOKENS_FILE` startet der Server nur im OAuth-Modus. Bevor der Server einen Port belegt, prüft er die Konfiguration, die Datei der Tokens, die Audit-Datei und den Ordner der Zähler. Jede dieser Prüfungen beendet den Start mit 78 und einem Satz auf Deutsch, der sagt, was fehlt. Ebenso endet der Start mit 78, wenn der Port belegt ist oder das System die Adresse nicht zulässt. Mit `ECCLIUM_EGRESS_PROXY` prüft er zuerst einen Tunnel zu ChurchTools und endet mit 69, wenn der Proxy keinen gibt. Hält die Datei kein Token, das heute gilt, startet der Server trotzdem und sagt, dass jede Anmeldung mit einem Bearer-Token mit 401 enden wird. Im OAuth-Modus liest er vor dem Port die Metadaten und die Schlüssel des Anmeldediensts (siehe «OAuth-Modus»).

Läuft der Server, schreibt er auf stderr, unter welcher Adresse er Anfragen annimmt, und mit einem Port für die Metriken, wo sie stehen. Danach folgen nur noch Zeilen des Logs und die Kopie des Audits, je eine Zeile JSON.

### Andere Adresse und Hosts

- `ECCLIUM_HTTP_PORT` wählt einen anderen Port von 1 bis 65'535.
- `ECCLIUM_HTTP_ADDRESS` nimmt eine ausgeschriebene IP-Adresse, etwa `0.0.0.0` in einem Container. Ausserhalb von Loopback braucht sie `ECCLIUM_ALLOWED_HOSTS`, sonst bricht der Start ab: Eine fremde Webseite könnte den Server sonst über DNS-Rebinding ansprechen.
- `ECCLIUM_ALLOWED_HOSTS` nennt die Hosts, unter denen Clients den Server erreichen, etwa `mcp.example.org` oder `mcp.example.org:8443`. Ein Eintrag ohne Port erlaubt nur den Namen ohne Port. Gesetzt gelten nur diese Einträge, auch die Namen von Loopback nur, wenn die Liste sie nennt.

Der Server selbst spricht kein TLS. Wer ihn über das lokale Netz oder das Internet erreichbar macht, setzt einen Reverse-Proxy mit TLS davor, im Bundle für das Self-Hosting Caddy ([Self-Hosting](selfhost.md#8-reverse-proxy-und-tls)). Ein eigener Reverse-Proxy muss leisten, was Caddy dort leistet:

- Er beendet TLS, und der Server selbst ist nur auf Loopback oder in einem internen Netz erreichbar, nie direkt von aussen.
- Er gibt nur `/mcp`, `/healthz` und im OAuth-Modus die beiden Pfade der Metadaten weiter. `/readyz` fragt ChurchTools und bleibt intern, ebenso der Port für `/metrics`.
- Er setzt `X-Forwarded-For` mit der Adresse der Verbindung und übernimmt keine Angabe des Clients, sonst wählt ein Client seine Adresse für das Rate-Limit selbst (siehe unten).
- Er gibt `Host` unverändert weiter; der Name steht in `ECCLIUM_ALLOWED_HOSTS`.
- Schreibt er ein Zugriffslog, nimmt es die Kopfzeile `Authorization` nicht auf, denn sie trägt das Token.

### Rate-Limit und Reverse-Proxy

Der Server begrenzt Anfragen in Fenstern von 60 Sekunden ([ADR 0073](../adr/0073-betrieb-ueber-http.md)):

- Je Token nimmt er höchstens `ECCLIUM_HTTP_REQUESTS_PER_MINUTE` Anfragen an, voreingestellt 120. Jede weitere erhält 429 mit `Retry-After`, der Zahl der Sekunden bis zum Ende des Fensters, bevor der Server ihren Körper liest.
- Je Adresse eines Clients beantwortet er höchstens `ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE` gescheiterte Anmeldungen mit 401, voreingestellt 10, danach mit 429. Ein gültiges Token geht auch von dieser Adresse durch: Der Server prüft das Token zuerst, so dass die Fehlversuche einer fremden Person niemanden aussperren, der dieselbe Adresse teilt.
- Als Fehlversuch zählt ein Token in falscher Form, mit falscher Prüfsumme, unbekannt, widerrufen, abgelaufen oder noch nicht gültig, im OAuth-Modus auch ein JWT, das eine Prüfung nicht besteht. Eine Anfrage ohne Token oder mit einem anderen Verfahren als `Bearer` zählt nicht, ebenso wenig ein JWT, dessen Signatur, Aussteller und Audience stimmen und das abgelaufen ist, weil ein Client es mit einer neuen Anmeldung ersetzt, und eine Abweisung, weil die gesetzte Datei der Tokens oder die Schlüssel des Anmeldediensts fehlen, nicht lesbar oder ungültig sind oder die Prüfung selbst scheiterte. Ohne `ECCLIUM_HTTP_TOKENS_FILE` zählt ein Token mit dem Präfix `ecclium_mcp_` als Fehlversuch.
- Eine IPv6-Adresse zählt mit ihrem ganzen `/64`, weil ein Rechner meist ein ganzes solches Netz hat. Kommen in einer Minute Fehlversuche von mehr als 10'000 Adressen, zählt jede weitere in einem gemeinsamen Zähler.

Kein Wert schaltet die Grenzen ab. Die Logzeilen `http_requests_limited` und `http_sign_ins_limited` stehen einmal je Token oder Adresse und Fenster, ohne Token und ohne Adresse ([Logzeilen](../log-events.md)). Ein Neustart setzt die Zähler zurück.

Auch das Log hat eine Grenze. Anfragen vor der Anmeldung, die nicht als Fehlversuch zählen, etwa ohne Token oder mit einem fremden `Host`, schreiben im ganzen Prozess höchstens 60 Zeilen je Minute, darüber einmal je Fenster `http_lines_limited`; die Antworten bleiben gleich, und `/metrics` zählt sie weiter. Begrenzen Sie trotzdem, was der Server auf stderr schreibt, etwa mit der Rotation des Log-Treibers von Docker (`max-size`, `max-file`), wie es das Bundle für das Self-Hosting tut. Ist die Platte des Zustandsordners voll, scheitert jede Zeile der Audit-Datei, und der Server weist Tools mit besonderen Personendaten und jedes Schreiben ab, bis wieder Platz ist.

Je Anfrage nimmt der Server genau eine JSON-RPC-Nachricht an. Eine Liste von Nachrichten erhält 400, wie die Spezifikation von MCP sie seit der Version 2025-06-18 nicht mehr kennt; so zählt das Rate-Limit jeden Aufruf eines Tools. Jede Antwort auf dem Pfad `/mcp` trägt `Cache-Control: no-store`.

Hinter einem Reverse-Proxy sieht der Server nur dessen Adresse. Nennen Sie den Proxy in `ECCLIUM_TRUSTED_PROXIES`, so eng wie möglich: seine Adresse oder das Netz, in dem nur er und der Server liegen, etwa `192.0.2.0/28`; das Netz eines Containers zeigt `docker network inspect`. Der Server nimmt Bereiche bis `10.0.0.0/8` und `fc00::/7` an, aber jeder Rechner in einem genannten Bereich kann seine Adresse für das Rate-Limit über `X-Forwarded-For` selbst wählen. Nur einer Verbindung von dort glaubt der Server die Kopfzeile `X-Forwarded-For`. Er liest sie von rechts, höchstens 20 Einträge, und es zählt die erste Adresse, die selbst kein vertrauter Proxy ist, oder die linke der gelesenen, wenn alle vertraut sind. Fehlt die Kopfzeile oder ist ein gelesener Eintrag keine blosse Adresse, etwa eine mit Port, zählt die Adresse der Verbindung. Ohne die Liste zählen die Fehlversuche aller Clients hinter dem Proxy zusammen, und ein Start ausserhalb von Loopback warnt deshalb. Läuft der Reverse-Proxy auf demselben Rechner und der Server auf Loopback, warnt der Start nicht; nennen Sie dann `127.0.0.1` und `::1`. `Forwarded` und `X-Real-IP` liest der Server nicht.

### OAuth-Modus

Im OAuth-Modus meldet sich ein Client mit einem JWT an, das Ihr Anmeldedienst ausgestellt hat, etwa Keycloak ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md)). Ihn schalten zwei Variablen zusammen ein: `ECCLIUM_OAUTH_ISSUER` mit dem Aussteller genau so, wie der Dienst ihn in seinen Metadaten unter `issuer` nennt, und `ECCLIUM_OAUTH_RESOURCE` mit der Adresse, die Sie im Connector des Clients eintragen, etwa `https://mcp.example.org/mcp`. Host und Port dieser Adresse müssen in `ECCLIUM_ALLOWED_HOSTS` stehen, ohne die Liste ist nur eine Adresse auf Loopback mit dem Port des Servers möglich. Algorithmen, Typ und Scopes stellen `ECCLIUM_OAUTH_ALGORITHMS`, `ECCLIUM_OAUTH_ALLOW_JWT_TYP`, `ECCLIUM_OAUTH_SCOPE_READ` und `ECCLIUM_OAUTH_SCOPE_WRITE` ein ([Konfiguration](../configuration.md)). Mit `ECCLIUM_HTTP_TOKENS_FILE` zusammen gelten beide Wege: Ein Token mit dem Präfix `ecclium_mcp_` prüft der Server gegen die Datei, jedes andere als JWT.

```sh
export ECCLIUM_OAUTH_ISSUER=https://login.example.org/realms/ecclium
export ECCLIUM_OAUTH_RESOURCE=https://mcp.example.org/mcp
export ECCLIUM_ALLOWED_HOSTS=mcp.example.org
```

Vor dem Port liest der Server die Metadaten des Anmeldediensts an den Orten, die die MCP-Spezifikation nennt, und danach die Schlüssel unter der Adresse aus `jwks_uri`, beide über den ausgehenden Weg und mit `ECCLIUM_EGRESS_PROXY` über den Proxy. Der Anmeldedienst und die Adresse seiner Schlüssel brauchen einen Namen mit Punkt, unter dem der Server sie erreicht, keine IP-Adresse und nicht `localhost`. Erreicht der Server den Dienst nicht, liefert kein Ort Metadaten oder gibt der Dienst die Schlüssel nicht heraus, endet der Start mit 69. Ist eine Antwort nicht lesbar, nennen die Metadaten einen anderen Aussteller oder keine Adresse der Schlüssel, die Ecclium annimmt, oder passt kein Schlüssel zu den eingestellten Algorithmen, endet er mit 78; ein innerer Fehler endet mit 70. Gelingt der Start, sagt er, wie viele Schlüssel der Server benutzen kann. Keycloak signiert voreingestellt mit `RS256`; setzen Sie dann `ECCLIUM_OAUTH_ALGORITHMS=RS256`, oder legen Sie im Realm einen Schlüssel für `ES256` an und stellen Sie `ES256` als voreingestellten Algorithmus des Realms ein. Ein Schlüssel allein genügt nicht: Keycloak signiert dann weiter mit `RS256`, und jedes JWT scheitert am Algorithmus.

Im Betrieb hält der Server die Schlüssel höchstens eine Stunde und holt sie dann neu. Nennt ein JWT einen Schlüssel, den er nicht kennt, holt er sie höchstens alle fünf Minuten neu, nach einem gescheiterten Abruf frühestens 30 Sekunden später. Scheitert ein Abruf, gelten die bisherigen Schlüssel bis zum Ende ihrer Stunde. Danach erhält jede Anfrage mit einem JWT, dessen Form, Algorithmus und Typ passen, 503 mit `Retry-After: 30`, bis ein Abruf wieder gelingt: Ein Client behält so seine Anmeldung und versucht es später, statt die Person zu einer neuen Anmeldung bei einem Dienst zu schicken, der vielleicht ebenfalls ausgefallen ist. Diese Antwort zählt nicht als Fehlversuch und schreibt keine Zeile ins Audit. Bearer-Tokens gelten weiter, und `/readyz` meldet weiter nur, ob ChurchTools antwortet. Jeden Abruf melden die Logzeilen `oauth_keys_fetched` und `oauth_keys_not_fetched` ([Logzeilen](../log-events.md)) und der Zähler `ecclium_http_oauth_key_fetches_total` unter `/metrics`.

Im OAuth-Modus antwortet der Server ohne Anmeldung unter `/.well-known/oauth-protected-resource/mcp` und `/.well-known/oauth-protected-resource` mit seinen Metadaten nach RFC 9728: der Adresse aus `ECCLIUM_OAUTH_RESOURCE`, dem Aussteller und den Scopes, den für das Schreiben nur, wenn der Server Schreib-Tools anbietet. Jede Antwort 401 verweist in `WWW-Authenticate` mit `resource_metadata` darauf und nennt in `scope` dieselben Scopes, für jeden Grund gleich, auch für ein Bearer-Token. Ein Aufruf eines Schreib-Tools mit einem JWT ohne den Scope für das Schreiben erhält 403 mit diesem Scope des Anmeldediensts, etwa `scope="ecclium:write"`, und demselben Verweis. So findet ein Client wie claude.ai den Anmeldedienst von selbst. Wie Sie Keycloak dafür einrichten und die Connectoren von claude.ai und ChatGPT anlegen, steht in [OAuth-Modus mit Keycloak](oauth.md), dort auch eine Tabelle der Gründe einer Abweisung für die Fehlersuche.

### Beenden

SIGTERM oder Ctrl+C schliessen den Server: Er nimmt keine neue Verbindung mehr an, laufende Anfragen enden noch, höchstens zehn Sekunden lang. Ein Schreibvorgang, der schon gesendet wird, läuft auch nach dem Ende seiner Verbindung zu Ende, damit er nachgelesen wird und seine Zeile die Audit-Datei erreicht. Darauf wartet der Server bis eine Sekunde vor der Frist von 15 Sekunden, dann schliesst er die Audit-Datei mit dem Anker ihrer Kette. Der Befehl endet mit 143 nach SIGTERM und 130 nach SIGINT. Ein zweites Signal beendet ihn sofort. SIGHUP behandelt der Server nicht selbst, so dass ein Start mit `nohup` das Schliessen des Terminals übersteht.

## Claude Code

Claude Code liest den Kopf `Authorization` am besten aus einem kleinen Skript, damit das Token nicht im Klartext in der Konfiguration von Claude Code steht. Legen Sie das Skript mit den Rechten 700 an:

```sh
(umask 077 && cat > /pfad/zu/ecclium-header.sh <<'SKRIPT'
#!/bin/sh
printf '{"Authorization":"Bearer %s"}\n' "$(cat /pfad/zum/client-token)"
SKRIPT
)
chmod 700 /pfad/zu/ecclium-header.sh
```

Tragen Sie dann den Server für Ihren Benutzer ein:

```sh
claude mcp add-json --scope user ecclium-http '{"type":"http","url":"http://127.0.0.1:8765/mcp","headersHelper":"/pfad/zu/ecclium-header.sh"}'
```

Claude Code führt das Skript bei jeder Verbindung aus und setzt den Kopf, den es ausgibt. In der Konfiguration stehen nur die Adresse und der Pfad des Skripts. Mit `claude mcp add --header` stünde das Token dagegen im Klartext in der Datei von Claude Code.

## Schreiben über HTTP

Im OAuth-Modus fragt ein Client nach einer Antwort 401 auch den Scope für das Schreiben an, sobald der Server Schreib-Tools anbietet. Hat ein Client im Anmeldedienst diesen Scope nicht, scheitert jede Anmeldung über ihn, auch eine, die nur lesen will; geben Sie deshalb jedem Client beide Scopes ([OAuth-Modus mit Keycloak](oauth.md), «Ein Client je Connector»).

Mit `ECCLIUM_READ_ONLY=false` bietet der Server die Schreib-Tools der Toolsets an, die `ECCLIUM_TOOLSETS` nennt, aber nur einem Token mit dem Scope `write`. Ein Token mit `read` sieht sie nicht, und ein Aufruf endet mit 403 und `insufficient_scope`. Ein Token mit `write` legen Sie mit `ecclium token create <Name> --write` an. Jeder Start warnt, dass Ecclium schreiben darf. Dazu braucht der Server dieselben Ordner und Dateien wie über stdio ([Betrieb über stdio](stdio.md), «Schreiben einschalten»):

- `ECCLIUM_KEYS_DIR`, einen eigenen Ordner für die Tagesschlüssel, ausserhalb des Zustandsordners und ausserhalb jeder Sicherung.
- `ECCLIUM_KILL_SWITCH_DIR`, den Ordner der Kill-Switches. Anders als über stdio gibt es über HTTP keine Voreinstellung: Ein Server über HTTP läuft meist in einem Container, und ein Ordner `stop` in dessen Volume verpasste die Schalter, die Sie auf dem Rechner anlegen. Eine leere Datei `writes-off` darin hält jedes Schreiben ohne Neustart an.
- Mit dem Toolset `wiki` dazu `ECCLIUM_MARKER_KEY_FILE` und in der Richtlinie `interactive.inquiriesTo`.

Bevor der Server einen Port belegt, legt er die Ordner für die Tagesschlüssel, die Snapshots und die Freigabe-Warteschlange an und prüft sie. Beim Start und an jedem neuen UTC-Tag vernichtet er Tagesschlüssel, Snapshots und Einträge der Warteschlange nach ihrer Frist, wie über stdio.

Wie ein Schreibvorgang bestätigt wird, legt `ECCLIUM_WRITE_CONFIRMATION` fest ([ADR 0029](../adr/0029-write-guard.md), [ADR 0073](../adr/0073-betrieb-ueber-http.md)). Über HTTP ist `elicitation-or-queue` voreingestellt:

- Ein Client, der Rückfragen kann und die Protokollversion 2026-07-28 spricht, etwa Claude Code, claude.ai oder ChatGPT ([Clients verbinden](clients.md)), zeigt vor jedem Schreibvorgang eine Rückfrage mit dem, was geschrieben würde. Erst ein «Ja» schreibt.
- Jeder andere Client, auch einer mit einer älteren Protokollversion, bekommt die Antwort, dass der Schreibvorgang in der Freigabe-Warteschlange wartet. Sie geben ihn in Ihrem Terminal mit `ecclium queue approve <Kennung> --confirm <Prüfwert>` frei, mit derselben Konfiguration wie der Server. `ecclium queue list` zeigt, was wartet, `ecclium queue show <Kennung>` den Unterschied und den Prüfwert. Läuft der Server unter einem eigenen Benutzer, dessen Ordner und Token der Client nicht lesen kann, kann auch ein Client mit Shell nicht selbst freigeben ([Sicherheit](../security.md#bestätigung-vor-dem-schreiben)).
- Das Bestätigen mit `ct_write_confirm` gibt es über HTTP nur, wenn Sie `ECCLIUM_WRITE_CONFIRMATION=echo-allowed` ausdrücklich setzen, und jeder Start warnt dann. Es beweist nicht, dass ein Mensch zugestimmt hat ([Sicherheit](../security.md#bestätigung-vor-dem-schreiben)).
- Eine Dauerfreigabe in der Richtlinie lässt eine genannte Identität auf ein Ziel ohne Bestätigung schreiben, bis zu ihrem letzten Tag ([Geplante Aufgabe in der Claude-App](geplante-aufgaben.md)). Für `oauth:` gilt sie auch im gewöhnlichen Gespräch dieser Person.

Den Schlüssel, der eine Rückfrage schützt, zieht der Server bei jedem Start neu und speichert ihn nirgends. Ein Neustart beendet deshalb jede offene Rückfrage, und der Client muss den Schreibvorgang neu anstossen. Ebenso gilt eine Rückfrage nur bei dem Prozess, der sie gestellt hat: Betreiben Sie je Installation genau einen Prozess des Servers. Ein Token hat höchstens 20 offene Rückfragen zugleich, der ganze Server höchstens 100; darüber lehnt der Server einen neuen Schreibvorgang ab, bis ältere Rückfragen nach zehn Minuten verfallen.

Ebenso warten in der Freigabe-Warteschlange höchstens 20 Einträge eines Tokens und höchstens 100 eines Mandanten. In die 100 zählen auch die Einträge der Routinen und eines Betriebs über stdio mit demselben Zustandsordner; jede Routine und jede Installation über stdio hat wie ein Token ihre eigenen 20. Darüber lehnt der Server einen neuen Schreibvorgang ab, bis Sie über ältere Einträge entscheiden oder diese nach 14 Tagen verfallen. Die Logzeile `write_queue_share_full` nennt den Anteil eines Tokens, `write_queue_full` die Grenze des Mandanten.

Die Grenzen der Richtlinie gelten je Akteur, also je Name eines Tokens: `maxPerDay` eines Eintrags im Abschnitt `interactive` und `readBudgetPerDay` zählen für jedes Token für sich, auch über eine Rotation hinweg, weil der Name bleibt ([Richtlinie](../policy.md)).

## Gesundheit, Bereitschaft und Metriken

Zwei Pfade antworten auf dem Port für MCP ohne Anmeldung, aber erst nach der Prüfung von `Host` und `Origin` ([ADR 0073](../adr/0073-betrieb-ueber-http.md)). Beide nehmen nur `GET` und `HEAD` an und antworten mit einem festen Wort, ohne Version, ohne Zeit und ohne Grund. Jede andere Methode auf diesen Pfaden endet mit 404.

- `/healthz` antwortet mit 200 und `ok`, solange der Prozess Anfragen annimmt. Er fragt nichts, auch ChurchTools nicht.
- `/readyz` antwortet mit 200 und `ready`, wenn ChurchTools für das Konto des Servers antwortet, sonst mit 503 und `not ready`. Der Server fragt dafür höchstens einmal je Minute `GET /api/whoami`, über dieselbe Drosselung wie jeder Aufruf eines Tools. Alle Anfragen dieser Minute erhalten dieselbe Antwort, auch eine 503. Antwortet ChurchTools nicht innerhalb von zehn Sekunden oder hat die Drosselung keinen Platz frei, gilt der Server als nicht bereit. Vor der ersten Anfrage an `/readyz` fragt der Server ChurchTools nichts.

Im Image fragt der Healthcheck von Docker `/healthz` mit `ecclium health http` ab, im selben Container und ohne Token ([Container-Images](container.md#healthcheck)).

Die Frage von `/readyz` schreibt keine Zeile ins Audit: Sie ist kein Aufruf eines Tools und gibt vom Konto nichts weiter ([Datenschutz](../privacy.md)). Ein Wechsel zwischen bereit und nicht bereit steht im Log als `http_ready` oder `http_not_ready`; den Grund nennen die Zeilen des Clients davor ([Logzeilen](../log-events.md)).

Geben Sie `/readyz` nicht nach aussen frei, weil jede Anfrage dort ChurchTools einmal je Minute fragen lässt. Das Bundle für das Self-Hosting gibt über Caddy nur den Pfad für MCP, `/healthz` und die Metadaten für OAuth frei, und die Metriken antworten dort nur im Netz des Servers ([Self-Hosting](selfhost.md#8-reverse-proxy-und-tls)).

### Metriken

`ECCLIUM_HTTP_METRICS_PORT` öffnet einen zweiten Port, der nur `/metrics` beantwortet, im Textformat von Prometheus und ohne Anmeldung. Ohne die Variable gibt es diesen Port nicht; gezählt wird trotzdem. Der Port muss ein anderer sein als der aus `ECCLIUM_HTTP_PORT`. Er bindet voreingestellt an `127.0.0.1`, eine andere Adresse setzt `ECCLIUM_HTTP_METRICS_ADDRESS`. Wie der Port für MCP nimmt er in `Host` nur die Namen von Loopback mit seinem Port an. Ausserhalb von Loopback braucht er `ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS` mit den Namen samt Port, unter denen Ihre Überwachung ihn erreicht, etwa dem Namen des Containers in einem Netz von Docker mit `:9464`, sonst startet der Server nicht. Ein Eintrag ohne Port passt nur auf eine Anfrage ohne Port. Eine Anfrage mit `Origin`, also aus einem Browser, erhält 403. Läuft Prometheus auf demselben Rechner, genügt:

```sh
export ECCLIUM_HTTP_METRICS_PORT=9464
```

```yaml
scrape_configs:
  - job_name: ecclium
    static_configs:
      - targets: ['127.0.0.1:9464']
```

Der Text nennt jeden Zähler mit jedem Wert seines Labels, auch mit 0, etwa so:

```text
ecclium_http_requests_total{status="200"} 42
ecclium_http_sign_ins_refused_total{reason="unknown"} 3
ecclium_http_rate_limited_total{limit="sign_ins"} 0
ecclium_http_auth_lines_total{outcome="recorded"} 3
ecclium_http_oauth_key_fetches_total{outcome="fetched"} 1
ecclium_http_tool_calls_total{result="ok"} 40
ecclium_http_audit_lines_lost_total 0
ecclium_http_ready 1
```

- `ecclium_http_requests_total`: Antworten auf dem Port für MCP je Status, `/healthz` und `/readyz` eingeschlossen. Ein Status ausserhalb der Liste zählt als `other`.
- `ecclium_http_sign_ins_refused_total`: abgewiesene Anmeldungen je Grund, auch die über der Grenze einer Adresse und die mit 503 beantworteten ohne Schlüssel des Anmeldediensts (`keys`).
- `ecclium_http_rate_limited_total`: Antworten 429 je Grenze, `requests` je Token und `sign_ins` je Adresse.
- `ecclium_http_auth_lines_total`: was aus der Zeile vom Typ `auth` eines Fehlversuchs wurde: `recorded` steht in der Audit-Datei, `failed` hat sie nicht angenommen, `limited` fiel über der Grenze von 60 je Minute weg.
- `ecclium_http_oauth_key_fetches_total`: Abrufe der Schlüssel des Anmeldediensts im OAuth-Modus je Ausgang, der erste beim Start eingeschlossen: `fetched` brachte einen Satz, den der Server benutzen kann, `failed` nicht. Ohne OAuth-Modus bleiben beide bei 0.
- `ecclium_http_tool_calls_total`: Aufrufe von Tools je Ergebnis, `ok`, `question` für einen Schreibvorgang, der auf eine Antwort wartet, sonst der Fehlercode.
- `ecclium_http_audit_lines_lost_total`: Zeilen des Audits, die nicht ganz in die Audit-Datei kamen, etwa bei voller Platte. Jeder Wert über 0 verlangt einen Blick auf den Zustandsordner; das Log nennt solche Zeilen höchstens einmal je Minute mit `audit_lines_lost`.
- `ecclium_http_ready`: 1, wenn ChurchTools bei der letzten Frage von `/readyz` antwortete, sonst 0. Solange niemand gefragt hat, fehlt der Wert; die Abfrage von `/metrics` fragt ChurchTools nie.

Alle Zähler beginnen beim Start bei 0 und nennen weder Tokens noch Adressen, Pfade oder Namen von Tools. Die Abfrage von `/metrics` zählt sich nicht selbst.

## Im Betrieb

- **Gleiche Rechte für alle Tokens:** Jedes Bearer-Token und jedes JWT arbeitet mit dem einen Dienstkonto in ChurchTools. Wer ein Token mit `read` hat, liest alles, was das Konto lesen darf, auch wenn die Person dahinter in ChurchTools selbst weniger sieht; mit `write` schreibt sie, was das Konto schreiben darf, nach der Rückfrage oder Freigabe. Halten Sie die Rechte des Kontos deshalb so eng wie möglich und geben Sie Tokens nur Personen, die alles sehen dürfen, was das Konto sieht ([Dienstkonto in ChurchTools](dienstkonto.md)).
- **Login-Token erneuern:** Der Server liest die Token-Datei des Dienstkontos nur beim Start. Legen Sie das neue Token in die Datei und starten Sie danach den Server neu, nicht nur den Client. Bis dahin arbeitet er mit dem alten Token, nach dem Erneuern in ChurchTools scheitert also jeder Aufruf, und `/readyz` antwortet mit 503.
- **Nach einem Vorfall mit einem Bearer-Token:** Widerrufen Sie es zuerst mit `ecclium token revoke <Name>`, das wirkt ab der nächsten Anfrage. Wissen Sie nicht, welches betroffen ist, widerrufen Sie alle und legen für jeden Client ein neues an. Im OAuth-Modus sperren Sie die Person oder ihre Sitzungen im Anmeldedienst; ein JWT, das er schon ausgestellt hat, gilt bis zu seinem `exp`. Sehen Sie danach die Audit-Datei durch.
- **Nach einem Vorfall mit dem Login-Token:** Ändern Sie zuerst das Passwort des Dienstkontos, erneuern Sie dann das Token wie unter [Nach einem Vorfall](dienstkonto.md#nach-einem-vorfall) und starten Sie danach den Server neu.
- **Sicherung:** Sichern Sie die Konfiguration, die Datei der Tokens und den Zustandsordner mit der Audit-Datei. Die Token-Datei des Dienstkontos sichern Sie getrennt wie andere Zugangsdaten. Im Bundle stehen die Volumes unter [Sichern](selfhost.md#sichern).
- **Aktualisierung:** Bauen Sie den neuen Stand, prüfen Sie mit `ecclium config check --http` und `ecclium doctor --http` und starten Sie den Server neu. Im Bundle gilt [Aktualisieren](selfhost.md#aktualisieren).

## Grenzen dieser Version

- Im OAuth-Modus sind claude.ai im Web und in der Mobile-App und ChatGPT im Web geprüft, am 07.12.2026 mit Keycloak 26.8.2 und, ohne die Mobile-App, am 23.12.2026 mit 26.8.4; ihre Versionen nennen beide Dienste nicht ([Clients verbinden](clients.md), [OAuth-Modus mit Keycloak](oauth.md)).
- Ein Mandant, `default`, wie über stdio.
- Last: Jeder Aufruf eines Tools mit besonderen Personendaten, etwa `ct_persons_get`, hält den Server einige Millisekunden an, weil er den Zähler des Lesebudgets sicher auf die Platte schreibt, bevor er ChurchTools fragt. 20 Tokens, die je so viel senden, wie das Rate-Limit voreingestellt erlaubt, trug der Server in einer Messung mit grosser Reserve; ohne Pause war er bei etwa 116 solchen Aufrufen je Sekunde unter macOS und etwa 240 unter Linux ausgelastet, was mit den Voreinstellungen mehr als 58 Tokens zugleich verlangt ([ADR 0073](../adr/0073-betrieb-ueber-http.md), «Messung unter Last»). Das Rate-Limit gilt je Token. Wer `ECCLIUM_HTTP_REQUESTS_PER_MINUTE` hebt oder viele Tokens zugleich arbeiten lässt, beobachtet `ecclium_http_tool_calls_total` unter `/metrics`.

## Tag der letzten Verwendung

Nach jeder gelungenen Anmeldung hält der Server den UTC-Tag fest, an dem das Token benutzt wurde, im Ordner `quota` des Zustandsordners in der Datei `default.last-use.json`, ohne Uhrzeit und ohne Adresse. `ecclium token list` zeigt ihn, damit vergessene Tokens auffallen. Beim Start und an jedem neuen UTC-Tag entfernt der Server Tage, die mehr als 365 Tage zurückliegen, und die Datei, wenn kein Tag übrig bleibt. Ein Tag bleibt so höchstens ein Jahr, auch wenn das Token nie wieder benutzt wird ([Datenschutz](../privacy.md)).

## Audit

Jeder Aufruf eines Tools steht wie über stdio zuerst in der Audit-Datei unter `ECCLIUM_STATE_DIR/audit` und danach als Kopie auf stderr, mit dem Akteur `bearer:<Name>` des Tokens oder `oauth:<Subjekt>` des JWT. Frist, Löschung, Kette und Anker gelten wie über stdio, ebenso `ecclium audit verify` und `ecclium audit show` (siehe «Audit-Datei» in [Betrieb über stdio](stdio.md)).

### Fehlversuche im Audit

Jede gescheiterte Anmeldung, die als Fehlversuch zählt (siehe «Rate-Limit und Reverse-Proxy»), steht als Zeile vom Typ `auth` in der Audit-Datei und als Kopie auf stderr ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md), [Audit-Ereignisse](../audit-events.md)):

- Die Zeile nennt den Grund in `authReason`: `form`, `checksum`, `unknown` (auch widerrufen), `expired` oder `not_yet_valid`, im OAuth-Modus auch `algorithm`, `type`, `key`, `signature`, `issuer`, `audience`, `subject` oder `scope`.
- Akteur ist `bearer:<Name>`, wenn der Server den Eintrag des Tokens fand und nur dessen Tage nicht gelten, also bei einem abgelaufenen oder noch nicht gültigen Token. Sonst ist der Akteur `unauthenticated`.
- Die Zeile nennt nie die Adresse des Clients und nie das Token oder einen Teil davon.
- Eine Anfrage ohne Token, eine mit einem anderen Verfahren als `Bearer`, ein JWT, dessen Signatur, Aussteller und Audience stimmen und das abgelaufen ist, und eine Abweisung, weil die gesetzte Datei der Tokens oder die Schlüssel des Anmeldediensts fehlen, nicht lesbar oder ungültig sind oder die Prüfung selbst scheiterte, ergeben keine Zeile. Sie stehen nur im Log als `http_auth_refused`, mit ihrem Grund.
- Ist eine Adresse über ihrer Grenze und erhält 429, schreibt der Server für sie keine Zeile mehr.
- Im ganzen Prozess schreibt der Server höchstens 60 dieser Zeilen je Minute. Darüber schreibt er keine weitere bis zum Ende des Fensters, das mit der ersten Zeile begann, und einmal je Fenster die Logzeile `audit_auth_lines_limited`. So lassen Fehlversuche von vielen Adressen das Audit nicht ohne Grenze wachsen; die übrigen Fehlversuche stehen dann nur im Log. Eine solche Zeile hat rund 370 Bytes: Unter dauernden Fehlversuchen wächst die Audit-Datei so um höchstens rund 32 MB je Tag, mit der voreingestellten Frist von 12 Monaten um höchstens rund 12 GB. Rechnen Sie das beim Platz für den Zustandsordner ein.

`ecclium audit show` zählt diese Zeilen je Tag in einer eigenen Zeile «Abgewiesene Anmeldungen über HTTP».
