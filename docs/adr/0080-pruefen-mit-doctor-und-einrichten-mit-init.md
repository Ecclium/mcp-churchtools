# ADR 0080: Prüfen mit `ecclium doctor` und Einrichten mit `ecclium init`, ergänzt ADR 0035 und ADR 0078

- Status: Vorgeschlagen
- Datum: 06.12.2026
- Fällt vor: Phase 7

## Kontext

Seit dem 13.11.2026 prüft `ecclium doctor` den Runner: den Weg durch den Proxy, die Anbieter, die Routinen und die Rechte seiner Konten ([ADR 0035](0035-proxy-und-grenze-im-netz.md)). Für den Server gibt es keine solche Prüfung. Zu weite oder fehlende Rechte seines Kontos, eine falsche Uhr, ein Bearer-Token kurz vor dem Ablauf, ein Anmeldedienst, der nicht antwortet, und ein altes Image zeigen sich erst, wenn etwas scheitert. Mehrere Entscheide versprechen diese Prüfungen schon: [ADR 0074](0074-bearer-tokens-und-oauth-pruefung.md) eine Warnung 30 Tage vor dem Ablauf eines Tokens und einen Hinweis auf Tokens, die 90 Tage niemand brauchte, [ADR 0060](0060-leserechte-und-felder-der-suchtools.md) einen Befund für eine Sicherheitsstufe, die kein Tool braucht. Ein Befehl, der das Bundle für das Self-Hosting einrichtet, fehlt ebenfalls noch ([ADR 0078](0078-bundle-fuer-das-self-hosting.md)).

Geprüft am 06.12.2026:

- **Uhr von ChurchTools:** Jede Antwort, deren Kopfzeilen die Proben beschreiben, trug einen Header `Date`, auch bei Fehlern (Befund F22 in [ChurchTools-API](../research/churchtools-api.md)). Er zählt nach RFC 9110 ganze Sekunden.
- **Images:** Die Basis-Images von Node.js und Debian sind im Dockerfile per Digest fest. Aus demselben Kontext entsteht darum dasselbe Image, auch Wochen später; `selfhost:check` vergleicht das Image von Compose mit dem von `image:build` ([ADR 0078](0078-bundle-fuer-das-self-hosting.md)).
- **Arten der Befehle:** `ecclium config check`, `ecclium queue` und `ecclium undo` wählen den Runner mit `--runner`. Einzig `ecclium doctor` prüfte ohne Option den Runner. Ein Release gibt es noch nicht.
- **Bundle:** Der Dienst `cli` liest dieselbe `server.env`, dieselben Geheimnisse und denselben Zustand wie der Server, nicht aber die Variablen, die die Compose-Datei nur dem Dienst `server` setzt, etwa Adresse, Port und erlaubte Hosts.

## Optionen

1. **Ein Befehl je Prüfung,** etwa für Tokens, Uhr und Rechte. Jeder bräuchte eigene Aufrufe und Exit-Codes, und niemand sähe auf einen Blick, ob die Installation steht.
2. **Prüfungen bei jedem Start des Servers.** Eine Uhr, die eine Minute falsch geht, oder ein altes Image hielten dann den Dienst an. Der Start prüft die Datei der Tokens und den Anmeldedienst ohnehin schon.
3. **`ecclium doctor` mit drei Arten wie `ecclium config check`,** jede mit den Prüfungen, auf die sich ihr Prozess verlässt, und einem Exit-Code für alles, was zählt.

## Entscheid

Gewählt ist die dritte Option.

- **Arten:** `ecclium doctor` prüft den Server über stdio, `ecclium doctor --http` den Server über HTTP, `ecclium doctor --runner` den Runner mit allem, was der Befehl bisher prüfte. Beide Optionen zusammen sind ein falscher Aufruf (64). Das ändert die Bedeutung des Befehls ohne Option; ohne Release trifft das keinen Betreiber. Jede Art lädt die Konfiguration wie der Start ihres Prozesses und endet bei einer ungültigen mit 78, ohne etwas anzufragen. Stehen dann Variablen nur des Runners in der Umgebung einer Prüfung des Servers, nennt der Bericht `--runner`.
- **Konto des Servers:** `doctor` liest die Rechte mit `ct_whoami` und dem Token des Servers, im Modus `operator` und mit einer Zeile im Audit, wie für die Konten des Runners. Der Bedarf sind die Rechte der Tools, die der Server mit seinen Toolsets und `ECCLIUM_READ_ONLY` anbietet, und die Kategorien der Ziele des interaktiven Teils. Der Vergleich ist derselbe wie für ein Konto des Runners, mit Modul und Name jedes Rechts: Befunde sind Rechte, die kein angebotenes Tool braucht, darunter eine Sicherheitsstufe, Rechte zum Schreiben eines Servers, der nur liest, und Rechte, die ein Tool braucht und die das Konto nicht hat. Mit dem Toolset `api` gilt ein Recht zum Lesen nie als zu weit. Ohne Zustandsordner, was über stdio erlaubt ist, gibt es kein Audit, und `doctor` liest nichts aus ChurchTools.
- **Leerer interaktiver Teil:** Er zählt für den Exit-Code, wenn der Server ein Tool zum Schreiben anbietet, das ein Recht verlangt: Dann erreicht eine bestätigte Schreibanfrage jedes Ziel, auf das das Konto schreiben darf ([ADR 0032](0032-richtlinie-und-pruefcode.md)). Ein Server ohne solche Tools, etwa mit `ECCLIUM_READ_ONLY=true`, schreibt nie; bei ihm und beim Runner bleibt es ein Befund der Richtlinie, der nicht zählt.
- **Uhr, für alle drei Arten:** `doctor` fragt dafür nichts eigenes an. Er misst die Antworten, die die Prüfung der Konten ohnehin holt, und behält die mit der kürzesten Wartezeit, auch eine mit Fehlerstatus. Die Zeit von ChurchTools liegt in der Sekunde, die der Header nennt, und die Antwort entstand irgendwann zwischen Senden und Empfangen. Gerechnet wird mit der Mitte von beidem, die halbe Sekunde und die halbe Wartezeit sind die Unsicherheit. Ein Befund braucht mehr als 60 Sekunden über dieser Unsicherheit. Eine Minute liegt weit unter den fünf Minuten, ab denen der Write-Guard nicht mehr schreibt, und weit über dem, was ein Rechner mit NTP abweicht; ein langsames Netz macht so keinen Befund. Ohne Antwort oder ohne lesbaren Header ist die Uhr nicht geprüft.
- **Bearer-Tokens, nur über HTTP:** `doctor` liest die Datei wie der Start, mit der Prüfung von Eigentümer und Rechten. Eine Datei, die der Start abweist, ist ein Befund, ebenso eine ohne Token, wenn kein Anmeldedienst gesetzt ist. Je Name zählen die Einträge, die heute gelten, mit dem spätesten Ablauf und der frühesten Erstellung: Sonst gäbe jedes `ecclium token rotate` sieben Tage lang einen falschen Befund. Ein Ablauf in höchstens 30 Tagen ist ein Befund, ein letzter Gebrauch vor über 90 Tagen auch. Der letzte Gebrauch kommt aus dem Zustandsordner ([ADR 0074](0074-bearer-tokens-und-oauth-pruefung.md)), sonst zählt der Tag der Erstellung; lässt sich der Ordner nicht lesen, ist der Gebrauch nicht geprüft. Gelten alle Einträge eines Namens nicht mehr, ist das ein Befund. Gelten alle erst später, ist der Name nicht geprüft.
- **Anmeldedienst, nur über HTTP:** Mit `ECCLIUM_OAUTH_ISSUER` liest `doctor` Metadaten und Schlüssel mit demselben Code wie der Start von `ecclium serve-http` und beendet den Transport gleich danach. Scheitert das, ist es ein Befund, weil der Server dann nicht startet.
- **Alter des Images, für alle drei Arten:** `image:build` schreibt den Tag in UTC, an dem der Kontext entsteht, in die Datei `ecclium-image-date` des Kontexts, die `SHA256SUMS` nennt. Das Image legt sie als `/app/ecclium-image-date` neben die Markierung des offiziellen Images ([ADR 0038](0038-container-images.md)). Es zählt der Tag des Kontexts, nicht der des Baus: Mit Basis-Images per Digest macht ein neues Bauen nichts jünger, und ein Tag aus dem Bau liesse das Image von Compose von dem aus `image:build` abweichen. Älter als 90 Tage ist ein Befund. Ausserhalb des offiziellen Images, ohne Datei von root, die sonst niemand schreiben darf, oder mit einem Tag nach dem heutigen ist das Alter nicht geprüft.
- **Zählen:** Jeder dieser Befunde zählt für den Exit-Code 65. Was nicht geprüft ist, zählt nie. Die Befunde zur Richtlinie zählen wie bisher nicht, ausser dem leeren interaktiven Teil eines Servers, der schreibt.
- **Bericht:** Er darf ohne Nacharbeit in ein öffentliches Issue. Ohne `--show-values` heissen Tokens «Token 1», «Token 2» in der Reihenfolge von `ecclium token list`, ohne Tage. Der Anmeldedienst und die Abweichung der Uhr in Sekunden stehen nur mit `--show-values` da. Die Texte eines gescheiterten Anmeldedienstes nennen ihn nie.
- **Einrichten mit `ecclium init`:** Dieser Teil folgt, solange dieses ADR nicht angenommen ist. Entschieden ist am 06.12.2026, dass ein eigener Dienst des Bundles während der Einrichtung den Ordner des Bundles und damit beide Tokens für ChurchTools sieht, einmalig, als Benutzer des Betreibers und vor `fix-perms`.

## Konsequenzen

- `ecclium doctor` ohne Option prüft jetzt den Server über stdio. Anleitungen, das Bundle und der Job `e2e` rufen für den Runner `doctor --runner` auf.
- Jede Prüfung eines Servers oder Runners mit Zustandsordner schreibt je gelesenem Konto eine Zeile ins Audit.
- Ein Image, dessen Kontext älter als 90 Tage ist, lässt `doctor` mit 65 enden, auch frisch gebaut. Abhilfe ist nur eine neuere Fassung von Ecclium.
- Im Bundle sieht `cli doctor --http` Adresse, Port und erlaubte Hosts des Dienstes `server` nicht und prüft sie dort nicht.
- Restrisiken:
  - Die Höhe einer Sicherheitsstufe prüft `doctor` nicht: Braucht ein Tool eine Stufe, gilt jede als nötig.
  - `ct_whoami` nennt je Recht höchstens 10 Kennungen und gibt bei mehr als 150 gesetzten Rechten einen Fehler. Rechte aus einer Gruppe zeigt es womöglich nicht.
  - Die Uhr misst `doctor` nur gegenüber ChurchTools, nicht gegenüber dem Anmeldedienst.
  - Eine Bindung des Servers über HTTP ausserhalb von Loopback ohne vertrauten Proxy zeigt `doctor --http` nur als Warnung des Starts, die nicht für den Exit-Code zählt, wo [ADR 0073](0073-betrieb-ueber-http.md) einen Befund vorsieht. `doctor` kann einen Reverse-Proxy nicht von einem Port unterscheiden, den der Host nur auf Loopback veröffentlicht; das Beispiel für den Container, das an `0.0.0.0` bindet, endete sonst immer mit 65. Ein Reverse-Proxy ohne `ECCLIUM_TRUSTED_PROXIES` lässt das Rate-Limit nur die Adresse des Proxys zählen.

## Umsetzung

- **Befehl:** `packages/cli/src/doctor/`: `doctor.ts` wählt die Art, `server.ts` prüft den Server, `server-rights.ts` das Konto, `clock.ts` die Uhr, `http-tokens.ts` die Tokens, `sign-in.ts` den Anmeldedienst, `image.ts` das Alter des Images, `texts.ts` hat alle Texte. Der Vergleich der Rechte ist `serverRightsOf` des Kerns in `packages/core/src/pipeline/run-write.ts`, neben dem Vergleich für die Konten des Runners.
- **Image:** `scripts/image/build.mts` schreibt `ecclium-image-date` in den Kontext und in `SHA256SUMS`, `deploy/images/Dockerfile` legt die Datei als root ins Image.
- **Prüfung:** Tests je Prüfung mit Doubles für ChurchTools, den Anmeldedienst, das Dateisystem und die Uhr, je mit Gegenprobe, ohne Abhängigkeit vom heutigen Tag. `selfhost:check` ruft im Bundle `cli doctor --http --show-values` und `runner-cli doctor --runner` auf und verlangt 0, die Rechte des Servers mit einer Zeile mehr im Audit, eine gemessene Uhr, das Token mit seinem letzten Gebrauch und das Alter des Images mit dem Tag aus dem Kontext. Am 06.12.2026 bestand das unter Linux auf arm64 mit Docker 29.1.3 alle 9 Proben in 53 s.
- **Anleitung:** [Prüfen mit `ecclium doctor`](../betrieb/doctor.md).
