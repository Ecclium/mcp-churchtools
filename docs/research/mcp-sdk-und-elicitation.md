# MCP-SDK und Elicitation: Befunde

Stand: 18.10.2026, Prüfung von `@modelcontextprotocol/server` 2.3.1

Dieses Dokument hält fest, was Ecclium über das MCP-SDK in Version 2 und über Rückfragen an Nutzerinnen und Nutzer (Elicitation) wissen muss, und worauf sich jede Aussage stützt. Der Entscheid, der darauf aufbaut, steht in [ADR 0053](../adr/0053-mcp-sdk-und-instanzmodell.md). Der erste Teil ist die Prüfung des SDK. Der zweite Teil beschreibt den Spike zu Elicitation mit echten Clients und wie seine Läufe ablaufen. Die Ergebnisse der Läufe stehen im Abschnitt «Ergebnisse».

## Methode

- Die Pakete kommen aus der npm-Registry. Ihre Prüfsummen sind gegen `dist.integrity` der Registry und gegen den Herkunftsnachweis verglichen.
- Gelesen sind die Typdefinitionen und der Code im Paket und der Quelltext des SDK, den das Paket in seinen Source Maps mitbringt, dazu Dokumentation und Tests im Repository des SDK beim Tag der geprüften Version.
- Aussagen zum Verhalten zur Laufzeit stammen aus dem Quelltext. Der Spike in `packages/testkit/src/mcp-spike/` prüft die wichtigsten davon in Tests ohne Netz.
- Fundstellen im Paket nennen die Datei unter `dist/`. Die Namen dieser Dateien tragen einen Hash des Builds und gelten nur für Version 2.3.1.

## Quellen

- npm-Registry, Metadaten und Herkunftsnachweise von `@modelcontextprotocol/server`, `@modelcontextprotocol/core`, `@modelcontextprotocol/client` und `zod`, abgerufen am 11.10.2026.
- Das Paket `@modelcontextprotocol/server` 2.3.1: `package.json`, `LICENSE`, `README.md` und `dist/`.
- Das Repository des TypeScript-SDK beim Tag v2.3.1, Commit `fcef852f6cdafea07f36cf6fae69b37c8adf85be`: `docs/serving/stdio.md`, `docs/serving/legacy-clients.md`, `docs/migration/support-2026-07-28.md`, `docs/testing.md`, `docs/servers/sampling.md` und `packages/server/test/server/serveStdio.test.ts`.
- Die MCP-Spezifikation 2026-07-28, Seiten `changelog`, `basic/index`, `basic/patterns/mrtr`, `basic/versioning`, `basic/transports/stdio`, `client/elicitation`, `client/sampling` und `deprecated`, dazu für ältere Clients `2025-11-25/client/elicitation`, abgerufen am 11.10.2026.
- Die Datenbank von OSV für bekannte Schwachstellen in npm-Paketen, abgerufen am 11.10.2026.

## Version und Herkunft

- **Version 2.3.1** ist am 11.10.2026 die neueste Version von `@modelcontextprotocol/server` und das einzige Dist-Tag (`latest`), erschienen am 05.10.2026 um 11:52 UTC. Sie erfüllt das Mindestalter von drei Tagen. Version 2.3.0 erschien am 02.10.2026.
- **Abhängigkeiten:** `@modelcontextprotocol/core` in genau 2.3.1, erschienen am 05.10.2026, und `zod` im Bereich `^4.2.0`. pnpm löst zod auf 4.6.5 vom 13.09.2026 auf. Keines der drei Pakete hat Peer-, optionale oder gebündelte Abhängigkeiten im Sinn von `bundleDependencies` und keines ein Install-Skript. Das Serverpaket verlangt Node.js ab Version 20.
- **Herkunft:** Alle drei Pakete sind mit einem Herkunftsnachweis nach SLSA v1 und über einen vertrauenswürdigen Herausgeber erschienen. Server und Kernpaket kommen aus dem Repository `modelcontextprotocol/typescript-sdk`, Workflow `.github/workflows/release.yml`, Commit `fcef852f`. Jede stabile Version des Servers von 2.0.0 bis 2.3.1 hat beide Nachweise, zod ab 4.4.0.
- **Prüfungen des Repositorys:** Mindestalter, Vertrauensrichtlinie von pnpm, transitive Abhängigkeiten nur aus der Registry, keine Install-Skripte und die Prüfung neuer Einträge im Lockfile auf Herkunft und Prüfsumme bestehen alle drei.
- **Lizenz:** Bis 2.2.0 stehen Server, Kernpaket und Client unter MIT, ab 2.3.0 unter Apache-2.0. `LICENSE` beginnt mit einer Erklärung zum laufenden Wechsel: Neue Beiträge stehen unter Apache-2.0, Dokumentation ausser der Spezifikation unter CC-BY-4.0, und Beiträge, deren Autorinnen und Autoren dem Wechsel noch nicht zugestimmt haben, bleiben unter MIT. Danach folgen der Text von Apache-2.0 und der von MIT. zod steht unter MIT.
- **Kein Client-Paket:** Das Serverpaket exportiert `InMemoryTransport` mit `createLinkedPair()`, und `serveStdio` nimmt einen eigenen Transport an. Tests können die Gegenseite also mit rohem JSON-RPC selbst spielen. `@modelcontextprotocol/client` 2.3.1 brächte `jose`, `cross-spawn`, `eventsource`, `pkce-challenge` und `eventsource-parser` mit. `eventsource` 3.0.7 und `pkce-challenge` 5.0.1 haben keinen vertrauenswürdigen Herausgeber, die Prüfung neuer Einträge im Lockfile würde sie melden.

## Gebündelter Code

Das Serverpaket bündelt Code anderer Pakete in seine eigenen Dateien. Das Werkzeug seines Builds markiert jeden solchen Abschnitt mit einem Kommentar `//#region` und dem Pfad, aus dem er stammt, etwa `node_modules/.pnpm/fast-uri@3.1.0/node_modules/fast-uri/…`. Dieselben Pfade stehen in den `sources` der Source Maps. Beide Quellen nennen dieselben acht Pakete:

| Paket                   | Version | Lizenz       | Fundstelle in `dist/`                                                                                |
| ----------------------- | ------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| `ajv`                   | 8.18.0  | MIT          | `ajvProvider-CEoC__sr.mjs`, `ajvProvider-ZaoO9afR.cjs` und die Typen `ajvProvider-*.d.mts`, `.d.cts` |
| `ajv-formats`           | 3.0.1   | MIT          | wie `ajv`                                                                                            |
| `fast-deep-equal`       | 3.1.3   | MIT          | `ajvProvider-CEoC__sr.mjs`, `ajvProvider-ZaoO9afR.cjs`                                               |
| `fast-uri`              | 3.1.0   | BSD-3-Clause | `ajvProvider-CEoC__sr.mjs`, `ajvProvider-ZaoO9afR.cjs`                                               |
| `json-schema-traverse`  | 1.0.0   | MIT          | `ajvProvider-CEoC__sr.mjs`, `ajvProvider-ZaoO9afR.cjs`                                               |
| `content-type`          | 1.0.5   | MIT          | `src-Cqbh3MYc.mjs`, `src-BhnGYybN.cjs`                                                               |
| `@cfworker/json-schema` | 4.1.1   | MIT          | `cfWorkerProvider-p3WaZPqB.mjs`, `cfWorkerProvider-BwbPzsdI.cjs`                                     |
| `json-schema-typed`     | 8.0.2   | BSD-2-Clause | nur die Typen `types-DUs7mGBv.d.mts`, `types-DsbMXNFL.d.cts`                                         |

- **Was davon läuft:** Unter Node.js lädt das SDK über seinen Unterpfad `./_shims` die Gruppe um ajv als Prüfer für JSON-Schemas. `content-type` liegt im Hauptteil. `@cfworker/json-schema` lädt nur der Unterpfad `./validators/cf-worker` oder `./_shims` unter den Bedingungen `workerd` und `browser`, etwa in Cloudflare Workers oder in einem Bundle für den Browser. `json-schema-typed` steht nur in den Typen.
- **Woher die Lizenzen stammen:** aus den Metadaten der Registry für die jeweilige Version. Nur `content-type` behält im gebündelten Code seinen Hinweis auf Urheber und Lizenz. `LICENSE` des Pakets nennt keine Hinweise Dritter.
- **Kernpaket:** `@modelcontextprotocol/core` 2.3.1 bündelt keinen fremden Code. Seine Source Maps nennen nur eigene Quellen, und es importiert zur Laufzeit nur `zod/v4`.
- **Was die Werkzeuge sehen:** Gebündelter Code steht nicht im Lockfile. `pnpm licenses list`, `deps-review` und Renovate sehen ihn nicht, und ein Override in pnpm kann ihn nicht ersetzen.

### Bekannte Schwachstellen

Laut OSV, abgerufen am 11.10.2026, haben `ajv` 8.18.0, `ajv-formats` 3.0.1, `fast-deep-equal` 3.1.3, `json-schema-traverse` 1.0.0, `content-type` 1.0.5, `@cfworker/json-schema` 4.1.1 und `json-schema-typed` 8.0.2 keine bekannten Schwachstellen, ebenso `@modelcontextprotocol/server` 2.3.1, `@modelcontextprotocol/core` 2.3.1 und `zod` 4.6.5. Für `fast-uri` 3.1.0 sind es neun:

| Kennung             | CVE            | Schwere | Behoben in 3.x | Veröffentlicht | Inhalt                                                      |
| ------------------- | -------------- | ------- | -------------- | -------------- | ----------------------------------------------------------- |
| GHSA-q3j6-qgpj-74h6 | CVE-2026-6321  | hoch    | 3.1.1          | 08.05.2026     | Pfad mit kodierten Punkten verlässt den Pfad                |
| GHSA-v39h-62p7-jpjc | CVE-2026-6322  | hoch    | 3.1.2          | 08.05.2026     | verwechselter Host über kodierte Trennzeichen               |
| GHSA-4c8g-83qw-93j6 | CVE-2026-13676 | hoch    | 3.1.3          | 21.07.2026     | verwechselter Host bei gescheiterter Umwandlung von IDN     |
| GHSA-v2hh-gcrm-f6hx | CVE-2026-16221 | hoch    | 3.1.4          | 21.07.2026     | verwechselter Host über einen Backslash als Trennzeichen    |
| GHSA-7p8r-x3mc-p8w7 | CVE-2026-18446 | hoch    | 3.1.5          | 03.08.2026     | verwechselter Host über einen Backslash am Anfang           |
| GHSA-f65p-4m7j-42xc | CVE-2026-75975 | hoch    | 3.1.6          | 02.09.2026     | Anfrage an fremde Ziele über fehlerhaft normalisiertes IPv6 |
| GHSA-jqff-g426-hqxp | CVE-2026-76172 | hoch    | 3.1.6          | 02.09.2026     | verwechselter Host über ein kodiertes Schema                |
| GHSA-qw65-cvwx-89v3 | CVE-2026-84292 | hoch    | 3.1.7          | 28.09.2026     | eingeschleuste Authority über einen ungeprüften Port        |
| GHSA-hrr3-gc8f-f4qj | CVE-2026-86472 | mittel  | 3.1.8          | 29.09.2026     | uneinheitliche Gross- und Kleinschreibung des Hosts         |

ajv benutzt `fast-uri`, um `$id` und `$ref` aufzulösen, wenn es ein JSON-Schema übersetzt. Das SDK übersetzt ein Schema mit ajv nur an zwei Stellen: in `fromJsonSchema()`, das ein JSON-Schema als Schema für ein Tool verpackt, und im veralteten `elicitInput` der Ära 2025, das angenommenen Inhalt gegen das `requestedSchema` prüft. Schemas aus zod prüft zod, und `inputRequired.elicit` übersetzt nichts und prüft keine Antwort. Auch der Shim prüft angenommenen Inhalt nicht (Quelltext `src/server/server.ts`, `src/fromJsonSchema.ts`). Ob ein Wert vom Client `fast-uri` über einen dieser beiden Wege erreicht, etwa über ein Format für URIs, war am 11.10.2026 nicht geprüft. Eine neuere Version des SDK, die eine behobene Version bündeln könnte, gibt es am 11.10.2026 nicht. Am 18.10.2026 ist es an den Dateien von 2.3.1 geprüft: Ein Wert eines Clients erreicht `fast-uri` nur, wenn Code `fromJsonSchema` oder `elicitInput` aufruft oder Ajv selbst benutzt. Vier Wachen sperren diese Wege, und ein Test zählt über ganze Sitzungen beider Ären mit feindlichen Eingaben keinen Aufruf von `fast-uri` ([ADR 0059](../adr/0059-gebuendelter-code-im-mcp-sdk.md)).

## Einstieg über stdio und Instanzen

- **`serveStdio`** aus `@modelcontextprotocol/server/stdio` ist der Einstieg über stdio (`dist/stdio.d.mts`). Es nimmt eine Funktion, die eine Instanz erzeugt, und Optionen: `legacy` (`'serve'` oder `'reject'`), `transport`, `onerror` und `maxSubscriptions`.
- **Zuordnung der Ära:** `serveStdio` ordnet die erste Nachricht einer Verbindung einmal zu. `initialize` ohne gültige Angabe der Version 2026 oder eine Nachricht ohne solche Angabe bedeutet die Ära 2025, eine Anfrage mit `io.modelcontextprotocol/protocolVersion` in `_meta` und einer unterstützten Version die Ära 2026. `server/discover` erzeugt eine Instanz zur Probe, ohne sie zu binden. Weicht der Client danach auf `initialize` aus, verwirft `serveStdio` sie und erzeugt eine neue (Quelltext `src/server/serveStdio.ts`, Kommentar am Anfang).
- **Eine Instanz pro Verbindung:** Die erste Nachricht bindet die Instanz an die Verbindung. Die Funktion, die sie erzeugt, läuft einmal pro Verbindung, bei einer Probe mit Rückfall zweimal, und soll laut SDK billig und ohne Nebenwirkung sein. Sie erhält `era` mit `'legacy'` oder `'modern'`.
- **Keine Instanz pro Anfrage über stdio:** `Server.connect` wirft bei einer verbundenen Instanz den Fehler `AlreadyConnected` mit dem Hinweis «Use a separate Server instance per connection» (Quelltext `src/server/server.ts`). Eine Instanz pro Anfrage gibt es nur über HTTP mit `createMcpHandler`, der seine Funktion «once per HTTP request» aufruft.
- **Ära 2026 nur über `serveStdio`:** Die Funktionen, die eine Instanz auf die Ära 2026 einstellen, sind nicht exportiert (`dist/index.d.mts`, Liste der Exporte). Ein von Hand verbundener `StdioServerTransport` spricht nur die Ära 2025 (`docs/migration/support-2026-07-28.md`).
- **Capabilities des Clients:** In der Ära 2026 trägt jede Anfrage sie in `_meta`, der Handler liest sie unter `ctx.mcpReq.envelope`. Der Typ dieses Felds ist im Paket als leeres Objekt deklariert, Lesen braucht eine Umwandlung des Typs. In der Ära 2025 kommen sie aus `initialize` und stehen über `getClientCapabilities()`, das als veraltet markiert ist. Über stdio in der Ära 2026 liefert diese Methode `undefined`.
- **Was eine Instanz hält:** die verhandelte Version, Capabilities, registrierte Tools, Prompts und Ressourcen, offene Anfragen in beide Richtungen und in der Ära 2025 die Capabilities und Angaben des Clients aus `initialize`.

## Ältere Clients

- **Voreinstellung:** `serveStdio` bedient Clients bis 2025-11-25 ohne weitere Einstellung (`legacy: 'serve'`). Mit `'reject'` antwortet es mit dem Fehler -32022 und nennt die unterstützten Versionen (`docs/serving/legacy-clients.md`).
- **Versionen:** Unterstützt sind in der Ära 2025 die Versionen 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05 und 2024-10-07, in der Ära 2026 nur 2026-07-28.
- **Laut Spezifikation** darf ein Server beide Ären bedienen. Ein älterer Client scheitert an einem Server, der nur die Ära 2026 spricht, weil er keinen Weg nach vorn kennt (`basic/versioning`, Abschnitt «Backward Compatibility with Initialization-Based Versions»).
- **Shim für `input_required`:** Gibt ein Handler in der Ära 2025 `input_required` zurück, schickt ein Shim des SDK für jede Rückfrage eine echte Anfrage `elicitation/create` an den Client und ruft den Handler mit den Antworten unter `inputResponses` erneut auf. Er ist voreingestellt, mit höchstens acht Runden und zehn Minuten pro Runde (`inputRequired` in den Optionen des Servers).
  - Hat der Client bei `initialize` keine Elicitation deklariert, ruft der Shim den Handler nicht erneut auf und liefert ein Ergebnis mit `isError`.
  - Angenommenen Inhalt prüft der Shim nicht gegen das Schema.
  - Ein Handler, der nach einer Ablehnung erneut fragt, fragt so lange, bis die Zahl der Runden erreicht ist.
- **Über HTTP** bedient `createMcpHandler` ältere Clients ohne Sitzung. Eine solche Instanz kennt die Capabilities des Clients nicht, und eine Rückfrage über Elicitation scheitert. Die Alternative ist `reject`.

## Rückfragen (`input_required`)

- **Spezifikation** (`basic/patterns/mrtr`): Ein Server antwortet auf `tools/call`, `prompts/get` oder `resources/read` mit `resultType: "input_required"`, mit Rückfragen unter `inputRequests` und einem undurchsichtigen `requestState`. Mindestens eines der beiden muss vorhanden sein. Der Client wiederholt die Anfrage mit einer neuen ID, mit den Antworten unter `inputResponses` und dem unveränderten `requestState`.
- **Anforderungen an den Server:** `requestState` ist vom Angreifer kontrolliert und muss geschützt werden, sobald er Logik beeinflusst, etwa mit HMAC (Anforderung 4). Er soll Prinzipal, eine kurze Frist und Methode mit einem Digest der Parameter enthalten. Der Server fragt nur nach Capabilities, die der Client deklariert hat (Anforderung 7), und verlässt sich nicht darauf, dass der Client antwortet oder wiederholt (Anforderung 8).
- **Antworten:** `accept`, `decline` und `cancel`, unverändert gegenüber 2025-11-25 (`client/elicitation`, Abschnitt «Response Actions»). Inhalt gibt es nur bei `accept` im Modus Formular. Ein leeres Objekt unter `elicitation` bedeutet Formular.
- **Im SDK:** Ein Tool gibt `CallToolResult` oder `InputRequiredResult` zurück. `inputRequired({ inputRequests, requestState })` und `inputRequired.elicit({ message, requestedSchema })` bauen die Antwort. Beim Wiedereinstieg stehen die Antworten unter `ctx.mcpReq.inputResponses` und der `requestState` über `ctx.mcpReq.requestState()`. `inputResponse()` liest eine Antwort als `accept`, `decline` oder `cancel` oder als `missing`, `acceptedContent()` den angenommenen Inhalt, mit einem Schema auch geprüft.
- **Prüfung der Capability in der Ära 2026:** Fehlt die nötige Capability in `_meta` der Anfrage, antwortet das SDK mit dem Fehler -32021, bevor etwas den Client erreicht.
- **Ein Tool ohne Eingabeschema** erhält seine Argumente nicht. Der Handler sieht nur den Kontext.

### `requestState` schützen

- **Codec des SDK:** `createRequestStateCodec({ key, ttlSeconds, bind })` signiert den `requestState` mit HMAC-SHA256. Der Schlüssel hat mindestens 32 Byte, die Frist ist in der Voreinstellung 600 Sekunden. Der Inhalt ist nicht verschlüsselt, der Client kann ihn lesen (`dist/index.d.mts`, `createRequestStateCodec`).
- **Prüfung:** `verify` des Codecs gehört in die Optionen des Servers unter `requestState.verify`. Das SDK ruft es bei `tools/call`, `prompts/get` und `resources/read` auf, sobald die Anfrage einen `requestState` trägt, vor dem Handler. Scheitert es, antwortet das SDK mit -32602 «Invalid or expired requestState» und `data.reason` gleich `invalid_request_state`. Den Grund (`malformed`, `mac`, `expired` oder `bind`) meldet es nur an `onerror` der Instanz, nicht an `onerror` von `serveStdio` (Quelltext `src/server/server.ts`).
- **Bindung:** `bind` erhält den Kontext der Anfrage, also Methode, ID, `_meta` und über HTTP die Anmeldung. Die Parameter der Anfrage sieht es nicht. Einen Digest der Parameter muss der Handler deshalb selbst in den Inhalt legen und beim Wiedereinstieg vergleichen.
- **Schlüssel:** Ein zufälliger Schlüssel pro Prozess genügt nur, wenn ein Prozess alle Runden bedient. Über stdio ist das der Fall.

## Sampling

- **Spezifikation:** Sampling ist seit 2026-07-28 veraltet, zusammen mit Roots und Logging (`changelog`, Abschnitt «Deprecated», SEP-2577). Entfernt wird es frühestens mit der ersten Revision ab dem 28.07.2027 (`deprecated`). Die Seite `client/sampling` sagt: «New implementations SHOULD NOT adopt it.»
- **SDK:** Die Typen für Sampling sind als veraltet markiert. `createMessage`, `requestSampling` und `elicitInput` werfen bei einer Anfrage der Ära 2026 (`docs/servers/sampling.md`).

## stdout, stderr und Konsole

- **stdout:** Nur `StdioServerTransport.send` schreibt dorthin (`dist/stdio.mjs`). Die Spezifikation verlangt, dass auf stdout nur gültige MCP-Nachrichten stehen (`basic/transports/stdio`).
- **stderr:** `console.warn` meldet sich bei einem ungültigen Namen eines Tools, bei zod älter als 4.2, bei `tools/list`, wenn das Eingabeschema eines Tools eine ungültige Angabe `x-mcp-header` trägt, und bei `createMcpHandler` mit `responseMode: 'json'`. Letzteres betrifft den Betrieb über HTTP in Phase 7.
- **JSON-Modus über HTTP:** `createMcpHandler` verwirft in diesem Modus Benachrichtigungen während eines Aufrufs, etwa zum Fortschritt. `subscriptions/listen` beantwortet es unabhängig davon immer über SSE, mit einem Keepalive alle 15 Sekunden und höchstens `maxSubscriptions` offenen Strömen, in der Voreinstellung 1024. Weil `McpServer` `listChanged` für Tools, Prompts und Ressourcen in der Voreinstellung deklariert, bleibt ein solcher Strom offen (Quelltext `src/server/createMcpHandler.ts`, `src/server/mcp.ts`).
- **ajv** benutzt `console` als Logger. Auf stdout schreibt es nur mit der Option `$comment: true`, die das SDK nicht setzt. Auf stderr schreibt es Warnungen, etwa bei einem unbekannten Format in einem Schema, und einen Fehler, wenn das Übersetzen eines Schemas scheitert. Das betrifft nur die beiden Wege, auf denen das SDK ajv benutzt.

## Kein Haken vor dem Handler

- Ein unbekanntes oder abgeschaltetes Tool endet als -32602, ein Fehler bei der Prüfung der Eingabe als Ergebnis mit `isError`, eine fehlerhafte Anfrage `tools/call` als -32602. Keines davon erreicht einen Handler von Ecclium oder `onerror` (Quelltext `src/server/mcp.ts`).
- Das Serverpaket hat keine Middleware zwischen einer MCP-Methode und ihrem Handler. `fallbackRequestHandler` greift nur bei Methoden, für die kein Handler registriert ist. Seine Middleware für HTTP (`requireBearerAuth`, `hostHeaderValidationResponse`, `originValidationResponse`, `oauthMetadataResponse`) prüft eine Anfrage vor `createMcpHandler`, nicht pro Methode.
- Ein Transport, der die Nachrichten beobachtet, sieht diese Fälle. Der Spike benutzt einen solchen, um sie zu protokollieren. Ob er auch als Haken für das Audit taugt, und ob ein Schema, das die Prüfung der Eingabe umhüllt, die bessere Wahl ist, sollte der Bau des Mounts entscheiden.
- Der Mount nimmt seit dem 18.10.2026 keinen dieser Wege. Er registriert kein Tool mit `registerTool`, sondern beantwortet `tools/list` und `tools/call` mit eigenen Handlern über `setRequestHandler`. Ein unbekanntes Tool und eine Eingabe, die nicht passt, erreichen so die Pipeline und ihr Audit. Vor diesen Handlern lehnt das SDK nur noch eine Anfrage in falscher Form und in der Ära 2026 einen `requestState`, der kein String ist, und einen fehlenden oder falschen Umschlag `_meta` ab, bis 2.5.0 einen solchen `requestState` auch in der Ära 2025 (ADR 0053, Umsetzung).

## Namen der Registrierung

Methoden, über die Code Tools, Prompts, Ressourcen oder Handler beim SDK anmeldet oder ändert: `registerTool`, `registerPrompt`, `registerResource`, `setRequestHandler`, `setNotificationHandler`, `fallbackRequestHandler`, `fallbackNotificationHandler`, `removeRequestHandler`, `removeNotificationHandler`, `registerCapabilities` und an einem registrierten Tool, Prompt, einer Ressource oder Vorlage `update`, `enable`, `disable`, `remove` und `enabled` (`dist/createMcpHandler-D4NN8WsG.d.mts`). Auch eine Zuweisung an `executor` eines Tools, `handler` eines Prompts oder `readCallback` einer Ressource oder Vorlage tauscht den Handler aus, denn das SDK liest diese Felder bei jeder Anfrage (Quelltext `src/server/mcp.ts`). Die Sperre `[arch:mcp-register]` kannte vor der Prüfung die ersten sieben Methoden. Seither erfasst sie auch `removeRequestHandler`, `removeNotificationHandler`, `registerCapabilities` und `readCallback`. Die übrigen Namen sind für eine Regel, die nach Namen sucht, zu allgemein.

## Belegt durch die Tests des Spikes

Die Tests in `packages/testkit/src/mcp-spike/round-trip.test.ts` laufen im Prozess, ohne Netz und ohne Client-Paket. Sie spielen den Client mit rohem JSON-RPC über `InMemoryTransport.createLinkedPair()` und belegen:

- `serveStdio` bedient über ein solches Paar auch die Ära 2026. Die Doku des SDK nennt dafür nur die Ära 2025 und rät für die Ära 2026 zu `createMcpHandler` (`docs/testing.md`). Die Tests des SDK benutzen das Paar aber für beide Ären, und der Spike bestätigt das.
- Der Shim reicht den geprüften `requestState` beim Wiedereinstieg an den Handler weiter, bei `accept`, `decline` und `cancel`.
- Ein älterer Client ohne Elicitation erhält ein Ergebnis mit `isError`, und der Handler läuft kein zweites Mal.
- Ein gefälschter `requestState` endet als -32602 mit `invalid_request_state`. Den Grund `mac` sieht nur `onerror` der Instanz.
- Der Codec weist einen `requestState` für eine andere Methode zurück (`bind`), einen aus einem Prozess mit anderem Schlüssel (`mac`) und einen nach 600 Sekunden (`expired`).
- Nach `server/discover` und einem Rückfall auf `initialize` entstehen zwei Instanzen, zuerst für die Ära 2026, dann für die Ära 2025.
- Über `StdioServerTransport` auf zwei Strömen stehen auf stdout nur JSON-RPC-Nachrichten.

Der Build von `testkit` übersetzt die Typdefinitionen des SDK ohne `skipLibCheck` und ohne die Typen des Browsers.

## Spike zu Elicitation

Der Spike klärt, wie sich echte Clients verhalten, wenn ein Server über `input_required` nachfragt: ob sie einen Dialog zeigen, was sie bei Annehmen, Ablehnen und Abbrechen senden und ob sie ohne Dialog antworten. Davon hängt ab, ob die Bestätigung von Schreibvorgängen über Elicitation in Phase 5 der Normalfall oder ein Randfall ist (Threat Model, T8). Der Server des Spikes liegt in `packages/testkit/src/mcp-spike/`. Er greift weder auf ChurchTools noch aufs Netz zu und braucht weder einen Tenant noch Zugangsdaten.

### Was die Clients dokumentieren

Stand 11.10.2026:

- **Claude Code** zeigt Rückfragen im Modus Formular und URL als Dialog. Über die Protokollversion 2026-07-28 deklariert es `elicitation: {form: {}, url: {}}` (Dokumentation von Claude Code, Seite «Connect Claude Code to tools via MCP», Abschnitt «Respond to MCP elicitation requests»). Im Dialog sendet «Decline» die Aktion `decline`, die Taste Esc die Aktion `cancel`. Ein Hook für das Ereignis `Elicitation` kann ohne Dialog annehmen, ablehnen oder abbrechen (Seite `hooks`, Abschnitt «Elicitation»).
- **Protokollversion bei Claude Code:** Ab Version 2.1.292 verhandelt Claude Code über stdio standardmässig 2026-07-28. Mit `MCP_PROTOCOL_NEGOTIATION=legacy`, ab Version 2.1.221, bleibt es bei der älteren Version. Laut Dokumentation kann ein Server auch mit einer neuen Version auf der älteren Protokollversion bleiben. Massgebend ist deshalb die Ära, die das Protokoll des Spikes zeigt, nicht die Version des Clients.
- **`claude -p`:** Mit der Option `--permission-prompts none`, ab Version 2.1.259, bricht Claude Code jede Rückfrage ab, die kein Hook beantwortet (Seite `headless`). Was ohne diese Option geschieht, ist nicht dokumentiert.
- **Claude Desktop:** Zu Elicitation gibt es keine Dokumentation, im Änderungsprotokoll bis Version 2.31226.1 vom 09.10.2026 keinen Eintrag. Berichte im öffentlichen Issue-Tracker von Claude Code nennen einen Code-Tab, der Rückfragen sofort ablehnt (Issue 96043), und einen Chat, der sich unabhängig von der Version der App als `claude-ai` in Version `0.1.0` meldet (Issue 100785). Beides ist nicht offiziell.

### Vorbereitung

1. Im Checkout auf dem Stand von `main` bauen: `mise exec -- pnpm build`.
2. Den Pfad von Node.js notieren: `mise which node`. Claude Desktop startet Server ohne den Suchpfad der Shell, deshalb steht Node.js überall mit absolutem Pfad.
3. Einen Ordner für die Protokolle ausserhalb des Checkouts anlegen.
4. Der Server startet überall mit demselben Befehl. Die Platzhalter `/pfad/zu/node`, `/pfad/zum/checkout` und `/pfad/zum/protokoll` ersetzen Sie durch Ihre Pfade:

   ```sh
   sh -c 'exec /pfad/zu/node /pfad/zum/checkout/packages/testkit/dist/mcp-spike/stdio.js 2>>/pfad/zum/protokoll/spike-$(date -u +%Y%m%dT%H%M%SZ)-$$.jsonl'
   ```

   Jeder Start schreibt sein Protokoll in eine eigene Datei, benannt nach der Zeit in UTC und der Nummer des Prozesses. stdout bleibt dem Protokoll von MCP vorbehalten.

### Läufe

In jedem Lauf bitten Sie das Modell, das Tool `spike_rueckfrage` des Servers `ecclium-elicitation` aufzurufen, und antworten auf jede Rückfrage innerhalb von 30 Sekunden. Zuerst erscheint der Dialog zur Freigabe des Tools, den Sie erlauben. Die Rückfrage selbst erkennen Sie an «Ecclium-Spike» und einem Kurzcode aus sechs Zeichen. Jeder Aufruf stellt eine neue Frage mit neuem Kurzcode. Pro Lauf gibt es drei Aktionen, jede mit einem eigenen Aufruf:

- **A:** annehmen, mit «Bestätigt» auf ja.
- **B:** ablehnen über «Decline» oder die entsprechende Schaltfläche.
- **C:** abbrechen mit Esc oder durch Schliessen des Dialogs.

| Nr. | Oberfläche                      | Einrichtung                                                                                                                                                         | Aktionen   |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | Claude Code, interaktiv         | Server mit `claude mcp add --scope user --transport stdio ecclium-elicitation -- sh -c '…'` eintragen, dann `claude --settings '{"disableAllHooks": true}'` starten | A, B, C    |
| 2   | Claude Code, interaktiv, Legacy | wie Lauf 1, gestartet mit `MCP_PROTOCOL_NEGOTIATION=legacy claude --settings '{"disableAllHooks": true}'`                                                           | A, B, C    |
| 3   | Claude Code, Hook lehnt ab      | Wegwerf-Ordner mit Hook, siehe unten                                                                                                                                | ein Aufruf |
| 4   | Claude Code, Hook nimmt an      | zweiter Wegwerf-Ordner mit Hook, siehe unten                                                                                                                        | ein Aufruf |
| 5   | `claude -p`                     | `claude -p "Rufe das Tool spike_rueckfrage auf." --allowedTools mcp__ecclium-elicitation__spike_rueckfrage --settings '{"disableAllHooks": true}'`                  | ein Aufruf |
| 6   | `claude -p`, ohne Rückfragen    | wie Lauf 5, zusätzlich `--permission-prompts none`                                                                                                                  | ein Aufruf |
| 7   | Claude Desktop, Code-Tab        | Server aus Lauf 1 (`~/.claude.json`), neue Sitzung im Code-Tab in einem Ordner ohne Hook für `Elicitation`, vorher mit `/hooks` geprüft                             | A, B, C    |
| 8   | Claude Desktop, Code-Tab        | Server in `claude_desktop_config.json` statt in `~/.claude.json`, Claude Desktop ganz beenden und neu starten, Hooks wie in Lauf 7 geprüft                          | A, B, C    |
| 9   | Claude Desktop, Chat            | Server aus Lauf 8, neuer Chat                                                                                                                                       | A, B, C    |

- **Versionen:** Notieren Sie vor jedem Lauf die Version von Claude Code (`claude --version`, im Code-Tab `/status`) und von Claude Desktop (Menü «Über»), dazu die Version von macOS. Die Läufe mit Claude Code brauchen mindestens Version 2.1.292.
- **Hooks:** Ein Hook für `Elicitation` beantwortet eine Rückfrage, ohne dass ein Dialog erscheint, und das Protokoll sieht dann aus wie eine Antwort ohne Dialog. Ausser in den Läufen 3 und 4 darf deshalb keiner aktiv sein. `--settings '{"disableAllHooks": true}'` schaltet für einen Lauf alle Hooks aus Projekt, Benutzer und Plugins ab, im Code-Tab prüfen Sie es mit `/hooks`.
- **Hooks für die Läufe 3 und 4:** Legen Sie zwei Ordner ausserhalb des Checkouts an und starten Sie `claude` darin, ohne `--settings`. Alle anderen Läufe starten Sie ausserhalb dieser beiden Ordner. Jeder erhält Einstellungen für das Projekt mit diesem Eintrag, wie es die Dokumentation von Claude Code zeigt (Seite `hooks`, Abschnitt «Answer a form request from a script»):

  ```json
  {
    "hooks": {
      "Elicitation": [
        {
          "matcher": "ecclium-elicitation",
          "hooks": [
            {
              "type": "command",
              "command": "${CLAUDE_PROJECT_DIR}/antwort.sh",
              "args": []
            }
          ]
        }
      ]
    }
  }
  ```

  Im ersten Ordner lehnt `antwort.sh` ab, im zweiten nimmt es an. Beide Dateien brauchen `chmod +x`.

  ```sh
  #!/bin/sh
  # Lauf 3: lehnt ab, ohne Dialog.
  exit 2
  ```

  ```sh
  #!/bin/sh
  # Lauf 4: nimmt an, ohne Dialog.
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"Elicitation","action":"accept","content":{"bestaetigt":true,"farbe":"blau"}}}'
  ```

- **Desktop:** Ein Eintrag in `claude_desktop_config.json` lädt Claude Desktop auch in Sitzungen des Code-Tabs. Schliessen Sie diese während Lauf 9 oder unterscheiden Sie die Läufe im Protokoll am Namen des Clients und an der Zeit. Der Eintrag lautet:

  ```json
  {
    "mcpServers": {
      "ecclium-elicitation": {
        "command": "sh",
        "args": [
          "-c",
          "exec /pfad/zu/node /pfad/zum/checkout/packages/testkit/dist/mcp-spike/stdio.js 2>>/pfad/zum/protokoll/spike-$(date -u +%Y%m%dT%H%M%SZ)-$$.jsonl"
        ]
      }
    }
  }
  ```

### Vorlage pro Aktion

```text
Lauf (Nr.):
Oberfläche:
Version Claude Code:
Version Claude Desktop:
macOS:
Aktion (A, B, C oder Hook):
Uhrzeit (UTC, wie ts im Protokoll):
Protokolldatei (nur der Name, ohne Pfad):
Hook für Elicitation aktiv: ja oder nein
Dialog sichtbar: ja oder nein
Kurzcode im Dialog:
Antwort des Modells:
Auffälligkeiten:
```

«Dialog sichtbar» ist Pflicht, auch bei einem Lauf, in dem kein Dialog zu erwarten ist. Nur so lässt sich eine Antwort ohne Dialog von einer Antwort mit Dialog unterscheiden, denn das Protokoll sieht beide gleich. Eine Aktion ohne Dialog, ohne Kurzcode oder mit `capability_absent` ordnen Sie dem Protokoll über Uhrzeit und Datei zu.

### Auswertung

Jede Aktion erhält einen von sechs Ausgängen, aus dem Protokoll des Servers und Ihrer Notiz zum Dialog. Bei einem älteren Client (`era` gleich `legacy` in `tool_call`) stellt der Shim des SDK die Frage: Dann stehen zwischen `input_required_issued` und `retry_received` zusätzlich `elicitation_sent` und `elicitation_answered` mit derselben Aktion.

| Ausgang                           | Im Protokoll                                                                | Dialog sichtbar |
| --------------------------------- | --------------------------------------------------------------------------- | --------------- |
| angenommen                        | `retry_received` mit `accept`, dazu der Wert von `valid`                    | ja              |
| angenommen ohne Dialog            | `retry_received` mit `accept`, dazu der Wert von `valid`                    | nein            |
| abgelehnt mit Dialog              | `retry_received` mit `decline`                                              | ja              |
| automatisch abgelehnt ohne Dialog | `retry_received` mit `decline` oder `cancel`, die rohe Aktion bleibt stehen | nein            |
| abgebrochen                       | `retry_received` mit `cancel`                                               | ja              |
| nicht unterstützt                 | einer der Fälle in der folgenden Liste                                      | ja oder nein    |

«Nicht unterstützt» hat vier Fälle, die in der Matrix mit ihrem Namen stehen:

- **keine Elicitation deklariert:** in der Ära 2026 `capability_absent`, in der Ära 2025 `input_required_issued` und danach `response_sent` mit `is_error`, ohne `elicitation_sent`.
- **Fehler des Clients:** in der Ära 2025 `elicitation_sent`, dann `elicitation_answered` mit `errorCode` und `response_sent` mit `is_error`.
- **Zeitüberschreitung:** in der Ära 2026 nach `input_required_issued` kein `retry_received` innerhalb von 600 Sekunden, in der Ära 2025 `elicitation_sent` ohne `elicitation_answered` und nach etwa 600 Sekunden `response_sent` mit `is_error`.
- **Aufruf abgebrochen:** `cancel_received` für den Aufruf, ohne `retry_received`.

Passt eine Aktion zu keinem dieser Muster, etwa mit `retry_received` und der Aktion `missing` oder mit `request_rejected`, halten Sie sie als «unklar» fest und geben die Zeilen unverändert weiter.

`tool_call` zeigt die Ära, die Protokollversion, den Namen, den der Client von sich angibt, und die deklarierten Capabilities. Der Name ist eine Selbstauskunft des Clients und kein Beleg.

### Weitergeben

Das Protokoll enthält nur Namen, Zahlen und feste Wörter, keine Antworten und keine Pfade. Auf stderr können aber auch Meldungen anderer Herkunft landen, etwa Warnungen von Node.js. Geben Sie deshalb nur Zeilen weiter, die mit dem Zeitstempel beginnen und ein bekanntes Ereignis tragen, und entfernen Sie jede andere Zeile vorher:

```sh
grep -E '^\{"ts":"[0-9T:.Z-]+","event":"(process_start|instance_created|client_hello|discover|tool_call|capability_absent|input_required_issued|retry_received|elicitation_sent|elicitation_answered|cancel_received|response_sent|request_rejected|server_error|entry_error|process_failed)"' spike-DATEI.jsonl > spike-DATEI.weitergeben.jsonl
```

Weitergegeben werden die gefilterten Dateien und die Notizen pro Aktion.

### Aufräumen

- Server austragen: `claude mcp remove --scope user ecclium-elicitation` und den Eintrag in `claude_desktop_config.json` entfernen, danach Claude Desktop neu starten.
- Die beiden Wegwerf-Ordner der Läufe 3 und 4 samt ihren Einstellungen löschen.
- Die Protokolle nach der Auswertung löschen.

### Ergebnisse

Die Läufe fanden am 11.10.2026 zwischen 18:28 und 18:44 UTC statt, mit Claude Code 2.1.296, Claude Desktop 2.31226.1 und macOS 27.0 (Build 26A428), gegen den Spike mit dem SDK 2.3.1. Alle Zeilen in den Protokollen trugen ein bekanntes Ereignis.

Abweichungen von der Anleitung:

- Die Läufe 1 bis 6 liefen ohne Eingriff einer Person, die Läufe 3 bis 6 als einzelne Befehle. In den Läufen 1 und 2 startete ein Skript `claude` in einem Pseudo-Terminal, wartete, bis die Rückfrage mit Kurzcode auf dem Bildschirm stand, und sendete dann die Tasten. «Dialog sichtbar» ist dort aus der Ausgabe des Bildschirms abgelesen, die den Dialog mit demselben Kurzcode zeigt wie das Protokoll. Die Antwortzeiten von 3 bis 5 Sekunden sind die Wartezeit des Skripts.
- In den Läufen 1 bis 4 war das Tool schon beim Start freigegeben, in den Läufen 1 und 2 mit `--allowedTools`. Ein Dialog zur Freigabe des Tools erschien deshalb nicht.
- Die Läufe 3 und 4 liefen mit `claude -p` statt interaktiv, weil Claude Code in einem neuen Ordner interaktiv zuerst fragt, ob es dem Ordner vertrauen soll. Die Hooks aus den Einstellungen des Projekts griffen auch so: Der angenommene Inhalt in Lauf 4 trägt genau die Felder, die der Hook sendet.
- In Lauf 7 lief nur die Aktion A, Lauf 8 lief nicht. Die Frage zum Code-Tab, ob überhaupt ein Dialog erscheint, beantwortet A. Ablehnen und Abbrechen sind nur in der Kommandozeile belegt. Der Code-Tab meldete sich zwar als `claude-code` in derselben Version, aber Name und Version sind eine Selbstauskunft. Nach dem Neustart von Claude Desktop für Lauf 9 meldete sich eine Verbindung ohne Aufruf als `claude-code` 2.1.295, woher sie kam, ist nicht festgehalten. Lauf 8 unterscheidet sich von Lauf 7 nur darin, woher der Code-Tab den Eintrag des Servers liest. Den Eintrag in `claude_desktop_config.json` gab es nur für Lauf 9, im Chat.
- In Lauf 9 genügte ein Aufruf statt A, B und C, weil der Chat keine Frage erhielt.
- Zwei Aufrufe um 18:24 und 18:25 UTC, vor Lauf 1, sind nicht ausgewertet, weil nicht notiert ist, ob ein Dialog erschien. Beide endeten nach etwa 50 Sekunden mit `decline`. Die übrigen Protokolle stammen von Verbindungen ohne Aufruf.

| Lauf | Oberfläche                                   | Client laut Protokoll | Ära                   | Aktion     | Dialog sichtbar | Antwort nach | Ausgang                                          |
| ---- | -------------------------------------------- | --------------------- | --------------------- | ---------- | --------------- | ------------ | ------------------------------------------------ |
| 1    | Claude Code, interaktiv                      | `claude-code` 2.1.296 | 2026-07-28            | A          | ja              | 4,5 s        | angenommen, Inhalt gültig                        |
| 1    | Claude Code, interaktiv                      | `claude-code` 2.1.296 | 2026-07-28            | B          | ja              | 4,5 s        | abgelehnt mit Dialog                             |
| 1    | Claude Code, interaktiv                      | `claude-code` 2.1.296 | 2026-07-28            | C          | ja              | 3,1 s        | abgebrochen                                      |
| 2    | Claude Code, interaktiv, Legacy              | `claude-code` 2.1.296 | 2025-11-25, über Shim | A          | ja              | 4,4 s        | angenommen, Inhalt gültig                        |
| 2    | Claude Code, interaktiv, Legacy              | `claude-code` 2.1.296 | 2025-11-25, über Shim | B          | ja              | 4,4 s        | abgelehnt mit Dialog                             |
| 2    | Claude Code, interaktiv, Legacy              | `claude-code` 2.1.296 | 2025-11-25, über Shim | C          | ja              | 3,1 s        | abgebrochen                                      |
| 3    | Claude Code, Hook lehnt ab, mit `-p`         | `claude-code` 2.1.296 | 2026-07-28            | Hook       | nein            | 0,37 s       | automatisch abgelehnt ohne Dialog (`decline`)    |
| 4    | Claude Code, Hook nimmt an, mit `-p`         | `claude-code` 2.1.296 | 2026-07-28            | Hook       | nein            | 0,15 s       | angenommen ohne Dialog, Inhalt gültig            |
| 5    | `claude -p`                                  | `claude-code` 2.1.296 | 2026-07-28            | keine      | nein            | 11 ms        | automatisch abgelehnt ohne Dialog (`cancel`)     |
| 6    | `claude -p --permission-prompts none`        | `claude-code` 2.1.296 | 2026-07-28            | keine      | nein            | 11 ms        | automatisch abgelehnt ohne Dialog (`cancel`)     |
| 7    | Claude Desktop, Code-Tab                     | `claude-code` 2.1.296 | 2026-07-28            | A          | ja              | 23,8 s       | angenommen, Inhalt gültig                        |
| 7    | Claude Desktop, Code-Tab                     |                       |                       | B, C       |                 |              | nicht gelaufen                                   |
| 8    | Claude Desktop, Code-Tab, Eintrag in Desktop |                       |                       | A, B, C    |                 |              | nicht gelaufen                                   |
| 9    | Claude Desktop, Chat                         | `claude-ai` 0.1.0     | 2025-11-25            | ein Aufruf | nein            |              | nicht unterstützt (keine Elicitation deklariert) |

Befunde:

- **Dialog:** Claude Code zeigt die Rückfrage interaktiv in beiden Ären als Dialog, mit der Frage samt Kurzcode, den beiden Feldern und dem Hinweis, dass Esc abbricht. «Decline» sendet `decline`, Esc sendet `cancel`, wie dokumentiert. Im Code-Tab von Claude Desktop erschien beim Annehmen in der Ära 2026 ebenfalls ein Dialog. Ein sofortiges Ablehnen wie in Issue 96043 trat mit dieser Version nicht auf.
- **Ältere Clients:** Mit `MCP_PROTOCOL_NEGOTIATION=legacy` verbindet sich Claude Code mit 2025-11-25 und deklariert Elicitation für Formular und URL. Der Shim fragt über `elicitation/create`, und die Antwort kommt mit derselben Aktion beim Handler an. Der Dialog ist derselbe wie in der Ära 2026, nur die Zeile «Fulfilling input required by 'tools/call' (round 1)» fehlt.
- **Hooks:** Ein Hook für `Elicitation` beantwortet die Rückfrage, ohne dass eine Person sie sieht, in beide Richtungen. Belegt ist das in den Läufen mit `claude -p`, dass ein Hook auch den interaktiven Dialog ersetzt, sagt die Dokumentation (siehe oben). Der Exit-Code 2 ergab `decline` nach 0,37 s, eine Antwort mit `accept` und Inhalt ergab nach 0,15 s gültigen angenommenen Inhalt. Im Protokoll des Servers unterscheidet sich eine solche Antwort in keinem Feld von einer Antwort mit Dialog, nur in der Zeit bis zur Antwort, und die beweist nichts. Eine angenommene Rückfrage belegt deshalb nicht, dass ein Mensch sie gesehen hat (Threat Model, T8).
- **`claude -p`:** Claude Code deklariert Elicitation für Formular und URL auch mit `-p` und brach die Rückfrage ohne Hook in beiden Läufen nach 11 ms ab, mit und ohne `--permission-prompts none`. Eine deklarierte Capability heisst also nicht, dass jemand antworten kann. Der Abbruch kam sofort und nicht erst nach einer Frist.
- **Chat von Claude Desktop:** Der Chat meldet sich als `claude-ai` in Version 0.1.0, wie Issue 100785 berichtet, verhandelt 2025-11-25 und deklariert nur `extensions` mit `io.modelcontextprotocol/ui`, keine Elicitation. Der Shim beantwortete den Aufruf mit `isError`, ohne zu fragen, und das Modell gab die Fehlermeldung wieder. Rückfragen über Elicitation gehen im Chat nicht.
- **Weiterer Client in Claude Desktop:** Gleichzeitig mit dem Chat startete Claude Desktop den Server für einen Client, der sich als `local-agent-mode-ecclium-elicitation` in Version 1.0.0 meldet, mit 2025-11-25, `extensions` mit `io.modelcontextprotocol/ui` und `roots`, ohne Elicitation. Über ihn lief kein Aufruf.

Für die Bestätigung von Schreibvorgängen in Phase 5 heisst das: Über Elicitation trägt sie in Claude Code interaktiv und im Code-Tab von Claude Desktop mit dem Eintrag aus Claude Code (Lauf 7). Mit einem Eintrag aus `claude_desktop_config.json` kündigte der Code-Tab im November 2026 keine Rückfrage an (siehe «Abnahme von Phase 5»). Im Chat von Claude Desktop bleibt nur die Bestätigung per Echo, und mit `claude -p` kommt ohne Hook keine Bestätigung zustande. Schreiben kann nach T8 nur der Kern mit einem Nachweis. Ablehnen, Abbrechen, ein Fehler oder eine Zeitüberschreitung liefern keinen, eine Rückfrage, die niemand beantwortet, führt also nicht zu einem Schreibvorgang.

### Abnahme von Phase 5

Am 08.11.2026 liefen Claude Code 2.1.318 und Claude Desktop 4.23118.0 unter macOS 27.2 mit dem gebauten Server gegen die Testinstanz, über einen eigenen Eintrag `ecclium-schreiben` mit dem Schreibkonto, `ECCLIUM_READ_ONLY=false`, den Toolsets `wiki` und `calendars` und `echo-allowed`, der Voreinstellung über stdio. Ausgewertet ist die Audit-Datei, nicht ein Protokoll des Spikes.

- **Claude Code, interaktiv:** Die Rückfrage erschien als Dialog mit dem Feld «Schreiben bestätigen» als Kästchen, den Knöpfen «Accept» und «Decline» und dem Hinweis, dass Esc abbricht. Zusammenfassung und Unterschied zeigte er gekürzt, mit einem Hinweis auf die weiteren Zeilen. Angenommen schrieben eine neue Seite, ein Abschnitt, ein neuer Termin und seine Änderung, im Audit mit `confirmation: elicitation`. Abgelehnt und mit Esc abgebrochen endeten je mit `denied` und `confirmation_required`, ohne zu schreiben. Im Audit unterscheiden sich die beiden nicht. Die Buchungsanfrage kam ohne Rückfrage in die Freigabe-Warteschlange, weil die Richtlinie die Ressource nicht nannte.
- **Code-Tab von Claude Desktop:** Er nutzte den Server des Eintrags aus `claude_desktop_config.json` über die Verbindung von Claude Desktop, dieselbe, deren stderr im Log des Eintrags steht, und diese kündigte keine Rückfrage an. Ecclium bestätigte deshalb über das Echo. Im Modus «Auto» führte der Code-Tab `ct_write_confirm` aus, ohne zu fragen, und zwei Abschnitte kamen mit `confirmation: echo` ins Wiki, auch der, den die Person ablehnen wollte. Im Modus «Fragen» lehnte die Person schon den Aufruf des Tools ab oder brach ihn ab. Er kam nie bei Ecclium an, und das Audit hat dazu keine Zeile.
- **Chat von Claude Desktop:** keine Rückfrage, wie im Spike. Das Echo bestätigte eine neue Seite, einen Abschnitt und einen neuen Termin, jedes Mal, nachdem die Person `ct_write_confirm` im Dialog des Clients einmal erlaubt hatte. Die Änderung eines Termins wartete in der Freigabe-Warteschlange, weil das Echo sie nicht bestätigt.

Ein Modus, in dem der Client Tools ohne Nachfrage ausführt, wirkt damit wie «immer erlauben» für `ct_write_confirm` und macht das Echo wirkungslos. Das Echo bleibt auf Schreibvorgänge beschränkt, die sich zurücknehmen lassen und niemanden benachrichtigen, und das Audit nennt den Weg. Wer einen solchen Modus nutzt, setzt `ECCLIUM_WRITE_CONFIRMATION` auf `elicitation-or-queue` oder `queue` ([`docs/security.md`](../security.md#bestätigung-vor-dem-schreiben)).

### Geplante Aufgabe im Code-Tab

Am 26.12.2026 liefen Claude Desktop 20.5529.0 und Claude Code 2.1.355 unter macOS 27.3 mit dem gebauten Server (Commit `311bb56`) gegen die Testinstanz, über einen Eintrag in `claude_desktop_config.json` mit einem Konto, das nur einen Kalender bearbeiten darf, dem Toolset `calendars` und `echo-allowed`. Ausgewertet sind die Audit-Datei und der Bericht der Aufgabe.

- **Geplante Aufgabe, Code-Tab:** Eine einmalige Aufgabe auf dem Rechner startete zur geplanten Zeit und rief `ct_calendars_list` und danach einmal `ct_appointments_create` auf. Beide Aufrufe kamen an, im Audit mit dem Modus `interactive`. Eine Rückfrage gab es nicht: Ecclium antwortete mit dem Plan und dem Token des Echos, und weil die Aufgabe `ct_write_confirm` nicht aufrufen sollte, wurde nichts geschrieben.
- **Chat:** derselbe Weg in einem gewöhnlichen Gespräch, ohne geplante Aufgabe.

- **Mit Dauerfreigabe, Code-Tab:** Am selben Tag rief eine zweite Aufgabe mit dem Server aus `f5cb490` und einer Dauerfreigabe in der Richtlinie dieselben zwei Tools auf ([ADR 0085](../adr/0085-dauerfreigabe-im-gespraech.md)). Der Termin entstand sofort, im Audit mit `confirmation: standing`, zuerst als `started`, dann als `verified`. Vor dem ersten Tool wartete die Aufgabe auf die Erlaubnis der App, eine Person lehnte sie einmal ab und liess sie dann zu. Dass eine Aufgabe ohne Person im Raum durchläuft, belegt dieser Lauf also nicht.
- **Gegenproben, ohne Claude:** Ein eigener Client über stdio ohne Rückfragen, mit `elicitation-or-queue`, legte mit derselben Freigabe zwei Termine an. Derselbe Termin noch einmal wurde übersprungen. In die Freigabe-Warteschlange gingen die Schreibvorgänge mit `writes-off-standing`, gesetzt und wieder entfernt ohne Neustart, einer anderen Identität, nach dem letzten Tag, mit einem anderen Namen des Kalenders in der Richtlinie und nach der Tagesgrenze. `ecclium undo` löschte alle drei Termine.

Ein Schreib-Tool ist aus einer geplanten Aufgabe also erreichbar. Ob ihr Client `ct_write_confirm` ohne Nachfrage ausführt, hängt von seinen Freigaben ab und ist hier nicht geprüft.

## Offene Punkte

- Ob eine geplante Aufgabe ausserhalb des Code-Tabs und eine Aufgabe in der Cloud über einen Connector ein Schreib-Tool von Ecclium erreichen.
- Wie der Code-Tab von Claude Desktop eine Rückfrage ablehnt und abbricht (Lauf 7 B und C). Mit einem Eintrag in `claude_desktop_config.json` kündigte er im November 2026 keine Rückfrage an (Lauf 8, siehe «Abnahme von Phase 5»). Ob ein Eintrag nur in Claude Code dort wieder eine Rückfrage ergibt, wie im Oktober 2026, ist nicht geprüft.
- Wie sich andere Clients als Claude Code und Claude Desktop bei Rückfragen verhalten.
