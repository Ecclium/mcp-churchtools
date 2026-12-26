# Konfiguration

<!-- Erzeugt mit `pnpm docs:generate` aus der Tabelle der Variablen. Nicht von Hand ändern. -->

Diese Seite entsteht mit `pnpm docs:generate` aus der Tabelle der Variablen im Kern ([ADR 0055](adr/0055-konfiguration-identitaet.md)). Ein Test vergleicht sie mit dem Code. Ändern Sie sie deshalb nicht von Hand.

Ecclium liest seine Konfiguration aus Variablen der Umgebung. Jede trägt das Präfix `ECCLIUM_`. Eine unbekannte oder falsch geschriebene Variable mit diesem Präfix bricht den Start ab. `ecclium config check` zeigt jede Einstellung mit ihrer Herkunft und prüft die Konfiguration, ohne ChurchTools anzufragen.

Die Spalte «Server nur über stdio» sagt, ob der Server die Variable nur im Betrieb über stdio nimmt und nicht über HTTP. Die Spalte «Runner» sagt, ob der Runner der Routinen sie nimmt. Er hat ein eigenes Konto und liest nie mit dem Token des Servers.

| Variable | Werte | Voreinstellung | Geheimnis | Server nur über stdio | Runner |
| --- | --- | --- | --- | --- | --- |
| `ECCLIUM_CHURCHTOOLS_URL` | Adresse mit `https` | keine | nein | nein | ja |
| `ECCLIUM_CHURCHTOOLS_TOKEN_FILE` | absoluter Pfad | keine | nein | nein | nein |
| `ECCLIUM_CHURCHTOOLS_TOKEN` | Login-Token | keine | ja | ja | nein |
| `ECCLIUM_SECRET_FILE_CHECK` | `strict`, `relaxed` | `strict` | nein | nein | ja |
| `ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE` | ganze Zahl von 1 bis 500 | `300` | nein | nein | ja |
| `ECCLIUM_READ_ONLY` | `true`, `false` | `true` | nein | nein | ja |
| `ECCLIUM_REDACTION` | `standard`, `off`, `strict` | `standard` | nein | nein | ja |
| `ECCLIUM_ASSIGNMENT_NAMES` | `visible-persons`, `all` | `visible-persons` | nein | nein | ja |
| `ECCLIUM_ABSENCE_DETAILS` | `hidden`, `shown` | `hidden` | nein | nein | nein |
| `ECCLIUM_PSEUDONYM_KEY_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_TOOLSETS` | Liste aus `persons`, `events`, `calendars`, `wiki`, `songs`, `docs`, `api`, mit Komma getrennt, oder `all` für alle ausser `api`, oder `all,api` | leer | nein | nein | nein |
| `ECCLIUM_STATE_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_KEYS_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_KILL_SWITCH_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_SNAPSHOTS` | `on`, `off` | `on` | nein | nein | ja |
| `ECCLIUM_WRITE_CONFIRMATION` | `echo-allowed`, `elicitation-or-queue`, `queue` | `echo-allowed` | nein | nein | ja |
| `ECCLIUM_TIME_ZONE` | `UTC` oder Name einer Zeitzone wie `Europe/Zurich` | keine | nein | nein | ja |
| `ECCLIUM_AUDIT_RETENTION_MONTHS` | ganze Zahl von 1 bis 120 | `12` | nein | nein | ja |
| `ECCLIUM_POLICY_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_MARKER_KEY_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_ROUTINES_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_PROVIDERS_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_RUNNER_TOKENS_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_DRAFTS_DIR` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_NOTIFY_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_RUNNER_METRICS_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_RUNNER_PING_URL_FILE` | absoluter Pfad | keine | nein | nein | ja |
| `ECCLIUM_EGRESS_PROXY` | Adresse wie `http://egress:3128` | keine | nein | nein | ja |
| `ECCLIUM_EGRESS` | `off` | keine | nein | nein | ja |
| `ECCLIUM_EGRESS_ALLOW_LAN` | Liste aus Name und Port wie `modell.example.org:8443`, mit Komma getrennt | keine | nein | nein | ja |
| `ECCLIUM_HTTP_TOKENS_FILE` | absoluter Pfad | keine | nein | nein | nein |
| `ECCLIUM_HTTP_ADDRESS` | IP-Adresse wie `127.0.0.1` oder `::1` | `127.0.0.1` | nein | nein | nein |
| `ECCLIUM_HTTP_PORT` | ganze Zahl von 1 bis 65'535 | `8765` | nein | nein | nein |
| `ECCLIUM_ALLOWED_HOSTS` | Liste aus Hosts mit oder ohne Port wie `mcp.example.org:8443`, mit Komma getrennt | keine | nein | nein | nein |
| `ECCLIUM_TRUSTED_PROXIES` | Liste aus IP-Adressen und Bereichen wie `10.0.0.0/8`, mit Komma getrennt | keine | nein | nein | nein |
| `ECCLIUM_HTTP_REQUESTS_PER_MINUTE` | ganze Zahl von 1 bis 10'000 | `120` | nein | nein | nein |
| `ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE` | ganze Zahl von 1 bis 1'000 | `10` | nein | nein | nein |
| `ECCLIUM_HTTP_METRICS_PORT` | ganze Zahl von 1 bis 65'535 | keine | nein | nein | nein |
| `ECCLIUM_HTTP_METRICS_ADDRESS` | IP-Adresse wie `127.0.0.1` oder `::1` | `127.0.0.1` | nein | nein | nein |
| `ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS` | Liste aus Hosts mit oder ohne Port wie `mcp.example.org:8443`, mit Komma getrennt | keine | nein | nein | nein |
| `ECCLIUM_OAUTH_ISSUER` | Adresse mit `https` wie `https://login.example.org/realms/ecclium` | keine | nein | nein | nein |
| `ECCLIUM_OAUTH_RESOURCE` | Adresse wie `https://mcp.example.org/mcp` | keine | nein | nein | nein |
| `ECCLIUM_OAUTH_ALGORITHMS` | Liste aus `ES256`, `ES384`, `ES512`, `EdDSA`, `Ed25519`, `RS256`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`, mit Komma getrennt | `ES256,EdDSA` | nein | nein | nein |
| `ECCLIUM_OAUTH_ALLOW_JWT_TYP` | `true`, `false` | `false` | nein | nein | nein |
| `ECCLIUM_OAUTH_SCOPE_READ` | Name eines Scopes mit höchstens 128 Zeichen | `ecclium:read` | nein | nein | nein |
| `ECCLIUM_OAUTH_SCOPE_WRITE` | Name eines Scopes mit höchstens 128 Zeichen | `ecclium:write` | nein | nein | nein |
| `ECCLIUM_OAUTH_KEYS_ORIGIN` | Adresse mit `https` | keine | nein | nein | nein |
| `ECCLIUM_STDIO_SUBJECT` | Bezeichnung mit höchstens 32 Zeichen | `local-stdio` | nein | ja | nein |
| `ECCLIUM_LOG_LEVEL` | `debug`, `info`, `warn`, `error` | `info` | nein | nein | ja |

## `ECCLIUM_CHURCHTOOLS_URL`

Adresse der ChurchTools-Instanz, nur mit `https`, ohne Pfad und in Kleinbuchstaben, etwa `https://example.church.tools`. Eine IP-Adresse oder `localhost` nimmt Ecclium nicht an. Der Server verbindet sich nur mit genau dieser Adresse. Pflicht.

## `ECCLIUM_CHURCHTOOLS_TOKEN_FILE`

Absoluter Pfad einer Datei mit dem Login-Token des Dienstkontos. Die Datei muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben, etwa mit den Rechten 600. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte ungeprüft lassen. Pflicht, ausser im Betrieb über stdio mit `ECCLIUM_CHURCHTOOLS_TOKEN`. Für den Runner nicht erlaubt: Er liest nie mit dem Token des Servers, sondern mit seinem eigenen Konto aus `ECCLIUM_RUNNER_TOKENS_DIR`.

## `ECCLIUM_CHURCHTOOLS_TOKEN`

Das Login-Token selbst statt einer Datei, nur im Betrieb über stdio und mit einer Warnung beim Start. Sicherer ist die Token-Datei. Beides zugleich bricht den Start ab.

## `ECCLIUM_SECRET_FILE_CHECK`

Legt fest, wie Ecclium Eigentümer und Rechte der Dateien mit Geheimnissen prüft. Mit `strict` muss jede Datei dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben. Mit `relaxed` prüft Ecclium beim Token von ChurchTools, den Tokens des Runners und ihrem Ordner, der Datei der Tokens für HTTP, den Schlüsseln für Pseudonyme, die Kennzeichnung und die Modelle und der Adresse des Pings weder Eigentümer noch Rechte, etwa für Secrets eines Orchestrators mit einem fremden Eigentümer. Link, gewöhnliche Datei, Grösse und Zeichen prüft es weiter. `relaxed` gilt nur im offiziellen Image, sonst endet der Start mit dem Code 78. Jeder Start von Server und Runner warnt, auch `ecclium run-once`, und `ecclium doctor` meldet einen Befund. Die Dateien der Richtlinie, der Routinen und der Anbieter, der Zustandsordner und der Ordner der Schlüssel bleiben streng geprüft.

## `ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE`

Legt fest, wie viele Anfragen der Server im Mittel höchstens pro Minute an ChurchTools sendet. Die Drosselung zählt je ChurchTools-Instanz und Prozess selbst. Ist ihr Kontingent erschöpft, endet ein Aufruf sofort mit `rate_limited`.

## `ECCLIUM_READ_ONLY`

Legt fest, ob der Server nur liest. Mit `true` registriert er keine Schreib-Tools. Mit `false` und dem Toolset `wiki` bietet er die Schreib-Tools des Wikis an, `ct_wiki_page_create`, `ct_wiki_page_update` und `ct_wiki_page_append_section`, mit dem Toolset `calendars` die für Termine und Buchungen, `ct_appointments_create`, `ct_appointments_update` und `ct_bookings_create`. Alle schreiben erst nach einer Bestätigung oder mit einer Dauerfreigabe der Richtlinie. Mit `false` warnt jeder Start, dass Ecclium schreiben darf, und der Start verlangt `ECCLIUM_STATE_DIR`, `ECCLIUM_KEYS_DIR` und den Ordner der Kill-Switches, über stdio `ECCLIUM_KILL_SWITCH_DIR` oder den Unterordner `stop` des Zustandsordners, über HTTP `ECCLIUM_KILL_SWITCH_DIR`, mit dem Toolset `wiki` dazu `ECCLIUM_MARKER_KEY_FILE` und `interactive.inquiriesTo` in der Richtlinie.

## `ECCLIUM_REDACTION`

Stufe der Maskierung. `standard` maskiert E-Mail-Adressen, Telefonnummern und Geburtsdaten und ersetzt Strasse, Postleitzahl und Koordinaten einer Adresse und Beträge durch eine Marke. `off` schaltet die Masken ab, nur im Betrieb über stdio und mit einer Warnung beim Start. `strict` kürzt zusätzlich Nachnamen auf den ersten Buchstaben, ersetzt die Kennungen von Personen durch Pseudonyme und prüft Freitext auf E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern. Es braucht `ECCLIUM_PSEUDONYM_KEY_FILE` und geht nicht zusammen mit dem Toolset `api`. Beim Runner ist die Stufe eine Obergrenze für die Daten an ein Modell: Mit `strict` gibt jede Routine dem Modell ihre Daten in `strict`, auch wenn die Richtlinie `standard` erlaubt; mit `standard` entscheidet die Richtlinie.

## `ECCLIUM_ASSIGNMENT_NAMES`

Welche Personen der Dienstplan nennt, also die Einteilungen in die Dienste eines Events. Mit `visible-persons` nennt er nur Personen, die das Dienstkonto in ChurchTools sehen darf, mit dem Recht «Personen eines Bereiches sehen» (`churchdb: view alldata`) für ihren Bereich. Bei allen anderen Einteilungen steht, dass der Platz besetzt ist, ohne Name und Kennung. Ohne dieses Recht nennt er also höchstens das Konto selbst. Mit `all` nennt er jede Person, die ChurchTools zum Event liefert, auch aus Bereichen, die das Konto nicht sehen darf, und jeder Start warnt. Dienste, die in ChurchTools die Namen verbergen, bleiben in beiden Fällen ohne Namen. Mit dem Toolset `api` blendet `visible-persons` in den Antworten die Felder `eventServices` und `responsible` ganz aus. Server und Runner haben je ihre eigene Einstellung.

## `ECCLIUM_ABSENCE_DETAILS`

Legt fest, ob der lesende Zugriff auf die API (Toolset `api`) Abwesenheiten von Personen zeigt. ChurchTools nennt sie in der Liste möglicher Personen eines Dienstes an einem Event, mit Zeitraum, Grund, etwa Krankheit, und Kommentar. Mit `hidden` blendet Ecclium das Feld `absences` in jeder Antwort ganz aus. Dass eine Person abwesend ist, bleibt in der Liste sichtbar, weil ChurchTools es in `scoreHints` als Abzug nennt. Mit `shown` erreichen Grund und Kommentar den KI-Assistenten, und jeder Start warnt. Abfragen, die nur Abwesenheiten lesen, bleiben in beiden Fällen gesperrt. Der Runner kennt die Variable nicht, weil er das Toolset `api` nicht anbietet.

## `ECCLIUM_PSEUDONYM_KEY_FILE`

Absoluter Pfad einer Datei mit dem Schlüssel für die Pseudonyme der Maskierung `strict`: genau 64 Zeichen aus `0` bis `9` und `a` bis `f`, höchstens mit einem Zeilenumbruch am Ende, so wie `openssl rand -hex 32` ihn schreibt. Die Datei muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben, etwa mit den Rechten 600. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte ungeprüft lassen. Wer den Schlüssel hat, kann jedes Pseudonym in die Kennung einer Person zurückübersetzen. Sichern Sie ihn trotzdem, damit Pseudonyme nach einer Wiederherstellung gleich bleiben. Mit `strict` ist die Variable nötig, ohne `strict` bewirkt der Schlüssel in dieser Version nichts.

## `ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE`

Nur während eines Wechsels des Schlüssels für Pseudonyme: absoluter Pfad einer Datei mit dem bisherigen Schlüssel, in derselben Form und mit denselben Rechten wie `ECCLIUM_PSEUDONYM_KEY_FILE`, die dann den neuen enthält. Ecclium übersetzt so auch Pseudonyme aus dem bisherigen Schlüssel zurück, neue entstehen nur mit dem neuen. Jeder Start warnt, solange die Variable gesetzt ist. Entfernen Sie sie, sobald der UTC-Tag nach dem Wechsel vorbei ist. Ohne `ECCLIUM_PSEUDONYM_KEY_FILE` oder mit demselben Schlüssel bricht der Start ab.

## `ECCLIUM_TOOLSETS`

Legt fest, welche Bereiche von Tools der Server anbietet: eine mit Komma getrennte Liste aus `persons` (Personen und Gruppen), `events` (Events und Dienste), `calendars` (Kalender, Termine, Ressourcen und Buchungen), `wiki`, `songs`, `docs` (der Index der Dokumentation von ChurchTools) und `api` (der lesende Zugriff auf jede Operation der API, die Ecclium freigibt), ohne Leerzeichen, oder `all` für alle ausser `api`, oder `all,api` für alle. Leer oder nicht gesetzt bietet der Server nur `ct_whoami` an. `persons`, `events` und `api` verlangen im Betrieb über stdio `ECCLIUM_STATE_DIR` für die Audit-Datei. Die Variable ersetzt `ECCLIUM_SEARCH_TOOLS`: Statt `ECCLIUM_SEARCH_TOOLS=true` gilt `ECCLIUM_TOOLSETS=persons`. Den Runner hält sie vom Start ab: Seine Routinen lesen nur mit den Lese-Tools, die für Routinen zugelassen sind, begrenzt durch die Rechte ihres Kontos.

## `ECCLIUM_STATE_DIR`

Absoluter Pfad eines Ordners für den Zustand des Servers: für die Audit-Datei im Unterordner `audit`, die Zähler im Unterordner `quota` und, wenn Ecclium schreibt, die Snapshots im Unterordner `snapshots` und die Freigabe-Warteschlange im Unterordner `queue`. Den Ordner selbst legt Ecclium nicht an, diese Unterordner darin schon. Im Unterordner `stop` liegen über stdio die Kill-Switches, wenn `ECCLIUM_KILL_SWITCH_DIR` keinen anderen Ordner nennt: Eine Datei `writes-off` darin hält jedes Schreiben ohne Neustart an. Diesen Unterordner legt Ecclium nicht an, und ohne ihn startet ein Server über stdio mit `ECCLIUM_READ_ONLY=false` nicht. Über HTTP liegt dort auch der Tag der letzten Verwendung jedes Bearer-Tokens, im Unterordner `quota`. Pflicht mit `ECCLIUM_READ_ONLY=false`, für den Server über HTTP und für den Runner immer. Der Ordner muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben, etwa mit den Rechten 700.

## `ECCLIUM_KEYS_DIR`

Absoluter Pfad eines eigenen Ordners für die Tagesschlüssel, mit denen Ecclium die Snapshots von Schreibvorgängen und die Einträge der Freigabe-Warteschlange verschlüsselt, in den Unterordnern `snapshot` und `queue`. Den Ordner selbst legt Ecclium nicht an, beim Start aber den Unterordner `snapshot`, den Unterordner `queue` mit dem ersten Eintrag. Der Ordner muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben, etwa mit den Rechten 700. Er darf nicht der Ordner aus `ECCLIUM_STATE_DIR` sein, nicht darin liegen und ihn nicht enthalten und gehört in keine Sicherung. Beim Start und beim Wechsel des UTC-Tages vernichtet Ecclium die Tagesschlüssel der Snapshots, die älter sind als 30 Tage, und die der Freigabe-Warteschlange, die älter sind als 14 Tage: Ein Snapshot bleibt an seinem Tag und an den 30 Tagen danach lesbar, ein Eintrag der Warteschlange an seinem Tag und an den 14 Tagen danach, danach in keiner Kopie mehr. Pflicht mit `ECCLIUM_READ_ONLY=false`, über stdio und über HTTP, und für den Runner.

## `ECCLIUM_KILL_SWITCH_DIR`

Absoluter Pfad des Ordners der Kill-Switches, in seiner eindeutigen Form und höchstens 896 Bytes lang. Eine leere Datei `writes-off` darin hält jedes Schreiben ohne Neustart an, `writes-off-<Mandant>` das eines Mandanten und `writes-off-routine-<Routine>` die Läufe einer Routine. `writes-off-standing` hält die Dauerfreigaben der Richtlinie an, Ecclium verlangt dann wieder eine Bestätigung. Ecclium schaut vor jedem Planen und unmittelbar vor jedem Schreiben nach, ob eine Datei da ist; ihr Inhalt zählt nicht. Den Ordner legt Ecclium nicht an. Er muss ein Ordner sein, kein Link, und weder die Gruppe noch andere Benutzer dürfen darin schreiben, etwa mit den Rechten 700 oder 755, weil sie sonst einen Kill-Switch entfernen könnten. Wem er gehört, prüft Ecclium nicht, damit Sie einen Kill-Switch ohne Rechte von root anlegen können, auch in einem Ordner, den ein Container nur lesbar einbindet. Er darf im Zustandsordner liegen, aber nicht der Zustandsordner sein, ihn nicht enthalten und nicht in dessen Unterordnern `audit`, `quota`, `snapshots`, `queue` oder `runner` liegen, und er darf weder in den Ordnern aus `ECCLIUM_KEYS_DIR` und `ECCLIUM_RUNNER_TOKENS_DIR` liegen noch sie enthalten. Ohne die Variable ist es über stdio der Unterordner `stop` des Ordners aus `ECCLIUM_STATE_DIR`. Für den Runner Pflicht und für den Server über HTTP mit `ECCLIUM_READ_ONLY=false`, im Container `/config/stop`, damit beide nie in einem Ordner `stop` im eigenen Volume suchen statt in dem, den Sie auf dem Rechner anlegen. Ein Server über HTTP, der nur liest, braucht ihn nicht. Geprüft wird der Ordner beim Start, wenn Ecclium schreibt, und beim Runner für eine Routine mit einem Entwurf als Datei.

## `ECCLIUM_SNAPSHOTS`

Legt fest, ob Ecclium vor jedem Schreibvorgang den bisherigen Stand als Snapshot festhält, mit dem sich der Schreibvorgang zurücknehmen lässt. Ein Snapshot liegt verschlüsselt im Unterordner `snapshots` des Ordners aus `ECCLIUM_STATE_DIR`, den der Start eines Servers anlegt, der schreibt, und sein Schlüssel ist mit einem Tagesschlüssel aus `ECCLIUM_KEYS_DIR` verschlüsselt. Die Frist ist fest 30 Tage: Ein Snapshot bleibt an seinem Tag und an den 30 Tagen danach lesbar, danach löscht Ecclium beim Start oder beim Wechsel des UTC-Tages den Snapshot und vernichtet seinen Tagesschlüssel, solange `ECCLIUM_STATE_DIR` und `ECCLIUM_KEYS_DIR` gesetzt sind, auch wenn es nur liest oder die Snapshots ausgeschaltet sind. Snapshots entstehen mit den Schreib-Tools, in dieser Version mit denen des Wikis und denen für Termine und Buchungen. Mit `off` hält Ecclium keinen Snapshot fest, kein Schreibvorgang lässt sich zurücknehmen, und jeder Start mit `ECCLIUM_READ_ONLY=false` warnt, auch der des Runners. Ein Runner mit einer Routine, die ins Wiki schreibt, startet mit `off` nicht, weil kein Mensch den Schreibvorgang eines Laufs sieht; eine Vorschau läuft.

## `ECCLIUM_WRITE_CONFIRMATION`

Legt fest, wie Ecclium einen Schreibvorgang bestätigen lässt, bevor es schreibt. Mit `echo-allowed`, der Voreinstellung über stdio, stellt Ecclium eine Rückfrage im Client, wenn der Client sie kann, sonst gilt die Bestätigung mit `ct_write_confirm`, wenn sich der Schreibvorgang zurücknehmen lässt und niemanden ausserhalb des Clients benachrichtigt, sonst kommt er in die Freigabe-Warteschlange. Mit `elicitation-or-queue`, der Voreinstellung über HTTP, gilt nie die Bestätigung mit `ct_write_confirm`, nur die Rückfrage oder die Freigabe-Warteschlange. Mit `queue` wartet jeder Schreibvorgang auf die Freigabe des Betreibers. Steht die Variable über HTTP auf `echo-allowed`, warnt jeder Start. Ein Eintrag der Freigabe-Warteschlange liegt verschlüsselt im Unterordner `queue` des Ordners aus `ECCLIUM_STATE_DIR`, `ecclium queue list` zeigt, was wartet, `ecclium queue approve` gibt einen Eintrag in Ihrem Terminal mit dem Prüfwert aus `ecclium queue show` frei und schreibt ihn sofort, und `ecclium queue reject` weist ihn ab. Das Ändern eines Termins mit `ct_appointments_update` und eine Buchungsanfrage mit `ct_bookings_create` bestätigt `ct_write_confirm` nie, weil ChurchTools dabei Personen ausserhalb des Clients benachrichtigen kann.

## `ECCLIUM_TIME_ZONE`

Die Zeitzone, in der die Rückfrage vor einem Schreibvorgang, `ecclium queue show` und `ecclium undo` Beginn und Ende von Terminen und Buchungen zeigen, mit dem Namen der Zone, etwa `Europe/Zurich`. Erlaubt ist `UTC` oder der Name einer Zeitzone aus Gebiet und Ort, keine Angabe wie `+01:00` und keine Abkürzung wie `CET`. Ohne die Variable zeigen die Texte die Zeiten in UTC. Die Tools nehmen Zeiten immer in UTC, auch mit der Variable. Mit ihr lehnt Ecclium einen Termin und eine Buchung ab, deren Beginn und Ende beide auf Mitternacht dieser Zone fallen, weil ChurchTools sie womöglich als ganztägig speichert, was keine Probe geprüft hat. Tragen Sie deshalb die Zeitzone der ChurchTools-Installation ein. Der Runner rechnet in dieser Zone die Zeitpläne der Routinen und ihre Perioden und startet ohne die Variable nicht, damit Texte und Zeitpläne dieselbe Zone zeigen. Auch `ecclium policy init --routine` rechnet in ihr `maxPerDay` und endet ohne sie mit 78.

## `ECCLIUM_AUDIT_RETENTION_MONTHS`

Wie viele Monate die Audit-Dateien bleiben, von 1 bis 120. Danach löscht Ecclium sie beim Start oder beim Wechsel des UTC-Tages, nur im Ordner `audit` und nur Dateien mit dem Namen einer Audit-Datei. Eine Datei bleibt mindestens bis zum Ende des Tages, der so viele Kalendermonate nach ihrem Tag liegt. Unter zwölf Monaten warnt jeder Start, weil das Protokoll dann kürzer bleibt als ein Jahr. Ohne `ECCLIUM_STATE_DIR` gibt es keine Audit-Datei, und die Variable bewirkt nichts. Kopien, etwa in Backups, löscht Ecclium nicht.

## `ECCLIUM_POLICY_FILE`

Absoluter Pfad der Datei mit der Richtlinie im Format `policy.v1`, in YAML oder JSON. Sie legt fest, auf welche Ziele bestätigte Schreibvorgänge gehen dürfen, wie oft je Tag, und wie hoch das Lesebudget ist (`docs/policy.md`). Die Datei muss dem Benutzer gehören, unter dem Ecclium läuft, und Gruppe und andere Benutzer dürfen sie nicht ändern, etwa mit den Rechten 644 oder 600. Ecclium liest sie beim Start, eine Änderung wirkt nach einem Neustart. Ohne die Variable gilt die Voreinstellung: Erlaubt ist, was das Dienstkonto darf, ausser bei Gruppen und Diensten, und das Lesebudget ist 200 Aufrufe je Akteur und UTC-Tag. Der Runner startet ohne die Variable nicht. Ist `LOG_TOKENS` oder `LOG_STREAM` gesetzt, bricht der Start ab, weil die Bibliothek für YAML die Datei sonst nach stdout schriebe.

## `ECCLIUM_MARKER_KEY_FILE`

Absoluter Pfad einer Datei mit dem Schlüssel für den Prüfcode der Kennzeichnung: genau 64 Zeichen aus `0` bis `9` und `a` bis `f`, höchstens mit einem Zeilenumbruch am Ende, so wie `openssl rand -hex 32` ihn schreibt. Die Datei muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben, etwa mit den Rechten 600. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte ungeprüft lassen. Jede Seite und jeder Abschnitt, die Ecclium im Wiki hinzufügt, endet mit einer Zeile mit einem Prüfcode aus diesem Schlüssel, an dem Ecclium seine eigenen Abschnitte wiedererkennt. Wer den Schlüssel hat, kann Abschnitte als eigene von Ecclium ausgeben. Sichern Sie die Datei: Ein neuer Schlüssel macht jeden bisherigen Prüfcode ungültig. Es muss ein anderer Schlüssel sein als der für die Pseudonyme. Mit `ECCLIUM_READ_ONLY=false` und dem Toolset `wiki` ist die Variable Pflicht, ebenso `interactive.inquiriesTo` in der Richtlinie.

## `ECCLIUM_ROUTINES_DIR`

Absoluter Pfad des Ordners mit den Routinen im Format `routine.v1`, je eine Datei `<Kennung>.yaml`, mit ihren Prompts und Vorlagen im Ordner selbst oder in einem Ordner darunter (`docs/routines.md`). Ordner und Dateien müssen dem Benutzer gehören, unter dem Ecclium läuft, und Gruppe und andere Benutzer dürfen sie nicht ändern, etwa mit den Rechten 755 für Ordner und 644 für Dateien. Der Runner liest die Routinen und startet ohne die Variable nicht, und `ecclium policy init --routine` lädt alle Routinen des Ordners und schlägt für eine davon einen Eintrag vor. Der Server prüft beim Start nur die Form des Pfads. Ist `LOG_TOKENS` oder `LOG_STREAM` gesetzt, bricht der Start ab, weil die Bibliothek für YAML die Routinen sonst nach stdout schriebe.

## `ECCLIUM_PROVIDERS_FILE`

Absoluter Pfad der Datei mit den Anbietern von Sprachmodellen im Format `providers.v1` (`docs/providers.md`): je Alias Anbieter, Modell, Land des Rechenzentrums, Endpunkt mit `https`, ob der Anbieter strukturierte Ausgabe kann, der Pfad der Datei mit dem Schlüssel und ausserhalb der Schweiz und des EWR die Grundlage der Übermittlung. Der Start liest und prüft die Datei wie die Richtlinie, die Dateien der Schlüssel liest erst der Runner. Ein Anbieter ausserhalb ohne Grundlage und ein Schlüssel in der Datei selbst verhindern den Start. Ist `LOG_TOKENS` oder `LOG_STREAM` gesetzt, bricht der Start ab, weil die Bibliothek für YAML die Datei sonst nach stdout schriebe. Nicht gesetzt: kein Modell, Routinen mit Modell starten nicht.

## `ECCLIUM_RUNNER_TOKENS_DIR`

Absoluter Pfad des Ordners mit den Token-Dateien der Konten des Runners: `ct_token_runner` für das eigene Konto des Runners, mit dem eine Routine ohne Eintrag in der Richtlinie liest, und je Alias der Richtlinie eine Datei `ct_token_<Alias>`, etwa `ct_token_bericht` für den Alias `bericht` (`docs/policy.md`). Jede Datei hält das Login-Token eines eigenen Dienstkontos mit nur den Rechten seiner Routinen und muss dem Benutzer gehören, unter dem Ecclium läuft, ohne Rechte für Gruppe und andere, etwa mit den Rechten 600. Der Ordner muss ebenfalls diesem Benutzer gehören, darf kein Link sein und nicht im Ordner aus `ECCLIUM_STATE_DIR` liegen, und weder die Gruppe noch andere dürfen darin schreiben, etwa mit den Rechten 700 oder 755. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte von Ordner und Dateien ungeprüft lassen. Jeder Start prüft den Ordner, und der Runner prüft vor dem ersten Lauf seine eigene Datei und die Datei jedes Alias der Richtlinie und startet ohne den Ordner nicht. Ein Lauf liest die Datei seines Kontos neu, ein neues Token wirkt ohne Neustart. Die Befehle für einen Lauf laden die Konfiguration des Runners und nehmen ihre Konten aus diesem Ordner: `ecclium undo --run` und `ecclium undo --runner`, `ecclium queue approve --runner` und `ecclium marker adopt --run` schreiben mit dem Konto der Routine, `ecclium policy init --routine` liest mit dem Konto aus `--credential`. Der Runner und diese Befehle lesen nie mit dem Token aus `ECCLIUM_CHURCHTOOLS_TOKEN_FILE`.

## `ECCLIUM_DRAFTS_DIR`

Absoluter Pfad des Ordners, in den der Runner die Entwürfe der Routinen mit dem Ziel `draft` und dem Kanal `file` schreibt, je Routine und Periode eine Datei `<Routine>-<Periode>.md` (`docs/routines.md`). Ein zweiter Lauf derselben Periode ersetzt die Datei in einem Schritt. Fehlt der Ordner, legt der Runner ihn mit den Rechten 700 an, nicht aber einen Ordner darüber, und jede Datei darin mit den Rechten 600. Ein bestehender Ordner muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben. Nur der Runner schreibt hinein. Beim Start prüft Ecclium die Form des Pfads und dass er weder der Zustandsordner ist noch ihn enthält und nicht im Ordner der Schlüssel, im Ordner der Token-Dateien, im Ordner der Kill-Switches oder in einem der Ordner `audit`, `quota`, `snapshots`, `queue`, `runner` oder `stop` des Zustandsordners liegt, weil ein Entwurf oder eine Meldung dort eine Datei von Ecclium verdürbe. Die Entwürfe enthalten Personendaten. Wie lange sie bleiben, ist Ihre Sache als Betreiber: Ecclium löscht sie nicht. Nicht gesetzt: Eine Routine mit dem Ziel `draft` und dem Kanal `file` startet nicht.

## `ECCLIUM_NOTIFY_FILE`

Absoluter Pfad der Datei, an die der Runner nach jedem Lauf einer Routine, deren `notify` den Kanal `file` nennt, eine Zeile in JSON anhängt: Zeit, Routine, Periode, Lauf, Ausgang und Code, nie Inhalt. Fehlt die Datei, legt der Runner sie mit den Rechten 600 an. Eine bestehende Datei muss dem Benutzer gehören, unter dem Ecclium läuft, darf für die Gruppe und andere Benutzer keine Rechte haben und kein Link sein. Nur der Runner schreibt hinein. Beim Start prüft Ecclium die Form des Pfads und dass er nicht im Ordner der Schlüssel, im Ordner der Token-Dateien, im Ordner der Kill-Switches oder in einem der Ordner `audit`, `quota`, `snapshots`, `queue`, `runner` oder `stop` des Zustandsordners liegt, weil ein Entwurf oder eine Meldung dort eine Datei von Ecclium verdürbe. Die Datei wächst mit jedem Lauf. Wie bei einem Log ist das Rotieren Ihre Sache als Betreiber, etwa mit logrotate. Nicht gesetzt: Eine Routine, deren `notify` den Kanal `file` nennt, startet nicht.

## `ECCLIUM_RUNNER_METRICS_FILE`

Absoluter Pfad der Metrikdatei des Runners im Textformat von Prometheus (`docs/betrieb/runner.md`): je Routine die nächste Zeit, zu der der Runner sie wieder ansieht, das Ende des letzten erfolgreichen Laufs und der Status des letzten Laufs, dazu der Kopf der Kette der offenen Audit-Datei. Der Daemon schreibt sie bei seinem Start und ersetzt sie nach jedem Durchgang in einem Schritt, `ecclium run-once` nach jedem Aufruf, und führt dabei die Werte der Routinen weiter, die er nicht ausgeführt hat. Fehlt der Ordner der Datei, legt der Runner ihn mit den Rechten 700 an, nicht aber einen Ordner darüber, und die Datei mit den Rechten 600. Ein bestehender Ordner muss dem Benutzer gehören, unter dem Ecclium läuft, und für die Gruppe und andere Benutzer keine Rechte haben. Eine Überwachung liest die Datei deshalb als derselbe Benutzer. Beim Start prüft Ecclium die Form des Pfads, dass der Name der Datei mit einem Buchstaben oder einer Ziffer beginnt und höchstens 128 Zeichen aus Buchstaben ohne Umlaute, Ziffern, Punkt, Bindestrich und Unterstrich hat, dass der Pfad nicht der Zustandsordner ist oder ihn enthält, keine andere Datei der Konfiguration ist, etwa die Datei der Meldungen, die Richtlinie oder eine Schlüsseldatei, nicht der Ordner der Entwürfe ist und nicht im Ordner der Routinen, im Ordner der Schlüssel, im Ordner der Token-Dateien, im Ordner der Kill-Switches oder in einem der Ordner `audit`, `quota`, `snapshots`, `queue`, `runner` oder `stop` des Zustandsordners liegt. Die Datei enthält keine Personendaten. Nicht gesetzt: Der Runner schreibt keine Metrikdatei.

## `ECCLIUM_RUNNER_PING_URL_FILE`

Absoluter Pfad einer Datei mit der Ping-URL des Runners im Format von Healthchecks, etwa `https://hc-ping.com/<uuid>` ([ADR 0009](adr/0009-positivliste-ausgehend.md), `docs/betrieb/runner.md`). Nach jedem Durchgang, in dem eine Routine fällig war oder von Hand lief, sendet der Runner ein `POST` ohne Inhalt und ohne Kopfzeile `Authorization` an die Adresse, oder an die Adresse mit `/fail`, wenn ein Lauf endgültig scheiterte, ein vorübergehender Fehler auch beim zweiten Versuch einer Auslösung auftrat oder einen Lauf von Hand beendete, eine fällige Routine ihren Lauf nicht beginnen konnte, ein Lauf seine Meldung, seine Zeile im Audit oder seinen Abschluss im Gedächtnis der Läufe nicht schreiben konnte, das Schreiben gesperrt ist oder eine Routine nicht startet. Ein vorübergehender Fehler beim ersten Versuch einer Auslösung sendet keinen Ping. Eine Vorschau sendet nie einen. Mit `ECCLIUM_EGRESS_PROXY` geht der Ping über den Proxy. Ein Ping, der scheitert, ändert keinen Lauf und keinen Exit-Code, nur eine Zeile im Log. Wer den Pfad der Adresse kennt, kann der Prüfung einen Erfolg oder einen Fehler melden, deshalb kommt die Adresse aus einer Datei: eine gewöhnliche Datei des Benutzers, unter dem Ecclium läuft, ohne Rechte für die Gruppe und andere Benutzer, nur mit der Adresse und höchstens einem Zeilenumbruch am Ende. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte ungeprüft lassen. Ecclium nimmt nur `https` mit einem Namen, der einen Punkt hat, ohne IP-Adresse, Benutzer und Query, mit einem Pfad von höchstens 251 Zeichen ohne Schrägstrich am Ende. Der Runner liest die Datei bei seinem Start, eine neue Adresse gilt nach einem Neustart; der Server prüft nur, dass der Pfad absolut ist. Log und Audit nennen die Adresse nie, `ecclium config check --runner` nur den Port, mit `--show-values` auch den Host. Nicht gesetzt: Der Runner sendet keinen Ping.

## `ECCLIUM_EGRESS_PROXY`

Der Proxy für alle ausgehenden Verbindungen des Prozesses, als `http://host:port` mit ausgeschriebenem Port, in kleinen Buchstaben, ohne Benutzer, Passwort, Pfad und Query, etwa `http://egress:3128` ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md)). Gesetzt gehen der Server, der Runner und die Befehle über ihn zu ChurchTools und zu den Modellen, jede Verbindung als Tunnel mit `CONNECT`, durch den TLS bis zum Ziel läuft. Der Proxy sieht Host und Port jedes Ziels, nie Inhalte oder Token. Beim Start prüfen der Server über stdio und der Runner einen Tunnel zu ChurchTools, ohne eine Anfrage zu senden, und brechen mit 69 ab, wenn der Proxy nicht erreichbar ist, nicht antwortet oder den Tunnel abweist. `HTTP_PROXY`, `HTTPS_PROXY` und `NODE_USE_ENV_PROXY` nutzt Ecclium nicht. Nicht gesetzt: Der Server verbindet direkt, der Runner startet nur mit `ECCLIUM_EGRESS=off`.

## `ECCLIUM_EGRESS`

Nur `off`: Der Runner startet ohne Proxy und damit ohne Grenze im Netz ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md)). Er warnt dann bei jedem Start, und die Zeile vom Typ `run` jedes Laufs im Audit trägt den Vermerk `egressOff`. Zusammen mit `ECCLIUM_EGRESS_PROXY` bricht der Start ab. Für den Server und die Befehle ändert die Variable nichts. Nicht gesetzt: Der Runner verlangt `ECCLIUM_EGRESS_PROXY`.

## `ECCLIUM_EGRESS_ALLOW_LAN`

Ziele im lokalen Netz für die Grenze im Netz des Runners, als Liste aus höchstens 16 Zielen `Name:Port` mit Komma, etwa `modell.example.org:8443` ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md), `docs/betrieb/egress.md`). Jedes Ziel muss Name und Port der Adresse von ChurchTools oder des Endpunkts eines Anbieters sein, mit ausgeschriebenem Port, auch 443, sonst bricht der Start ab. Wie für jede Adresse der Konfiguration nimmt Ecclium einen Namen mit Punkt in kleinen Buchstaben an, keine IP-Adresse und kein `localhost`. Die Variable wirkt nur über die Liste, die `ecclium init egress` für Squid erzeugt: Dort darf ein solches Ziel einen anderen Port als 443 haben und an einer privaten Adresse liegen, alle anderen Ziele nicht. Unspezifiziert, Loopback, Link-Local, Multicast und reserviert sperrt die Vorlage auch für sie. Den Host der Ping-URL nimmt die Variable nicht, er braucht Port 443. Ein Runner mit `ECCLIUM_EGRESS=off` warnt, wenn die Variable gesetzt ist. Nicht gesetzt: Jedes Ziel braucht Port 443 und eine öffentliche Adresse.

## `ECCLIUM_HTTP_TOKENS_FILE`

Absoluter Pfad der Datei mit den Bearer-Tokens, mit denen sich Clients am Server über HTTP anmelden, etwa `/config/http-tokens.yaml`. Die Datei hält je Token nur seinen Namen, den SHA-256 des Tokens, die Scopes `read` oder `read` und `write` und die Tage, an denen es entstand und zuletzt gilt, nie das Token selbst. `ecclium token create`, `rotate` und `revoke` schreiben sie und legen sie mit den Rechten 600 an, `ecclium token list` zeigt, was darin steht. Die Datei muss dem Benutzer gehören, unter dem Ecclium läuft, und Gruppe und andere Benutzer dürfen sie nicht ändern, weil darin steht, wer den Server benutzen darf. Im offiziellen Image kann `ECCLIUM_SECRET_FILE_CHECK` Eigentümer und Rechte ungeprüft lassen. Pflicht für `ecclium serve-http`, ausser im OAuth-Modus mit `ECCLIUM_OAUTH_ISSUER`; mit beiden gelten Bearer-Tokens und JWT zugleich. Für den Runner nicht erlaubt.

## `ECCLIUM_HTTP_ADDRESS`

Die Adresse, an die `ecclium serve-http` bindet, als ausgeschriebene IP-Adresse, etwa `127.0.0.1`, `0.0.0.0` oder `::1`, nie ein Name wie `localhost` ([ADR 0073](adr/0073-betrieb-ueber-http.md), `docs/betrieb/http.md`). Eine Adresse ausserhalb von Loopback, also nicht `127.0.0.1` oder `::1`, braucht `ECCLIUM_ALLOWED_HOSTS`, sonst bricht der Start ab: Eine fremde Webseite könnte den Server sonst über DNS-Rebinding ansprechen. Für den Runner nicht erlaubt.

## `ECCLIUM_HTTP_PORT`

Der Port von `ecclium serve-http`, von 1 bis 65'535. Ist der Port belegt, bricht der Start mit 78 ab. Für den Runner nicht erlaubt.

## `ECCLIUM_ALLOWED_HOSTS`

Die Hosts, die eine Anfrage an `ecclium serve-http` in den Kopfzeilen `Host` und `Origin` nennen darf, als Liste mit Komma, etwa `mcp.example.org` oder `mcp.example.org:8443, 127.0.0.1:8765` ([ADR 0073](adr/0073-betrieb-ueber-http.md), `docs/betrieb/http.md`). Jeder Eintrag ist ein Name oder eine IP-Adresse in eindeutiger Schreibweise, mit oder ohne Port, ohne Schema und ohne Pfad, eine IPv6-Adresse in Klammern. Ein Eintrag ohne Port erlaubt nur den Namen ohne Port. Gesetzt gelten nur diese Einträge, auch die Namen von Loopback nur, wenn die Liste sie nennt. Pflicht mit einer Adresse ausserhalb von Loopback. Für den Runner nicht erlaubt. Nicht gesetzt: `localhost`, `127.0.0.1` und `[::1]` mit dem Port des Servers.

## `ECCLIUM_TRUSTED_PROXIES`

Die Adressen oder Bereiche der Reverse-Proxys, denen `ecclium serve-http` die Kopfzeile `X-Forwarded-For` glaubt, als Liste mit Komma, etwa `10.0.0.0/8` oder `192.0.2.10, fd00::/8` ([ADR 0073](adr/0073-betrieb-ueber-http.md), `docs/betrieb/http.md`). Das Rate-Limit zählt Fehlversuche je Adresse eines Clients: Kommt eine Anfrage von einer dieser Adressen, liest der Server `X-Forwarded-For` von rechts, höchstens 20 Einträge, und es gilt die erste Adresse, die nicht in der Liste steht, oder die linke der gelesenen, wenn alle darin stehen. Fehlt die Kopfzeile oder ist ein gelesener Eintrag keine blosse Adresse, gilt die Adresse der Verbindung, ebenso für jede Anfrage von einer anderen Adresse. Jeder Eintrag in eindeutiger Schreibweise, ohne Klammern und ohne Port, kein Bit nach der Länge gesetzt, höchstens so weit wie `10.0.0.0/8` bei IPv4 und `fc00::/7` bei IPv6, höchstens 32 Einträge. Bindet der Server ausserhalb von Loopback ohne die Liste, warnt der Start. Für den Runner nicht erlaubt. Nicht gesetzt, zählt nur die Adresse der Verbindung.

## `ECCLIUM_HTTP_REQUESTS_PER_MINUTE`

Wie viele Anfragen `ecclium serve-http` je Token und Minute annimmt ([ADR 0073](adr/0073-betrieb-ueber-http.md)). Die nächste Anfrage im selben Fenster von 60 Sekunden erhält 429 mit `Retry-After`. Kein Wert schaltet die Grenze ab. Für den Runner nicht erlaubt.

## `ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE`

Wie viele gescheiterte Anmeldungen `ecclium serve-http` je Adresse eines Clients und Minute mit 401 beantwortet ([ADR 0073](adr/0073-betrieb-ueber-http.md)). Jeder weitere Fehlversuch im selben Fenster von 60 Sekunden erhält 429 mit `Retry-After`; ein gültiges Token geht auch dann durch. Eine Anfrage ohne Token oder mit einem anderen Schema als `Bearer` zählt nicht, ebenso wenig ein JWT, das nur abgelaufen ist, und eine Abweisung, weil die gesetzte Datei der Tokens fehlt oder ungültig ist, die Schlüssel des Anmeldediensts fehlen oder die Prüfung scheiterte. Ohne `ECCLIUM_HTTP_TOKENS_FILE` zählt ein Token mit dem Präfix `ecclium_mcp_` als Fehlversuch. Eine IPv6-Adresse zählt mit ihrem ganzen `/64`. Kein Wert schaltet die Grenze ab. Für den Runner nicht erlaubt.

## `ECCLIUM_HTTP_METRICS_PORT`

Der Port, an dem `ecclium serve-http` seine Metriken im Textformat von Prometheus unter `/metrics` anbietet, ohne Anmeldung ([ADR 0073](adr/0073-betrieb-ueber-http.md), `docs/betrieb/http.md`). Die Metriken enthalten nur Zahlen, keine Namen von Tokens und keine Adressen. Von 1 bis 65'535 und nicht der Port aus `ECCLIUM_HTTP_PORT`, sonst bricht der Start ab. Für den Runner nicht erlaubt. Nicht gesetzt: Der Server bietet keinen solchen Port an.

## `ECCLIUM_HTTP_METRICS_ADDRESS`

Die Adresse, an die der Port aus `ECCLIUM_HTTP_METRICS_PORT` bindet, als ausgeschriebene IP-Adresse, etwa `127.0.0.1`, `0.0.0.0` oder `::1`, nie ein Name wie `localhost`. Voreingestellt ist `127.0.0.1`. Eine Adresse ausserhalb von Loopback, also nicht `127.0.0.1` oder `::1`, braucht `ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS`, sonst bricht der Start ab: Eine fremde Webseite könnte die Metriken sonst über DNS-Rebinding abfragen. Ohne `ECCLIUM_HTTP_METRICS_PORT` wirkt die Variable nicht, ihre Form prüft jeder Start trotzdem. Für den Runner nicht erlaubt.

## `ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS`

Die Hosts, unter denen eine Überwachung wie Prometheus den Port aus `ECCLIUM_HTTP_METRICS_PORT` erreicht, als Liste mit Komma in derselben Form wie `ECCLIUM_ALLOWED_HOSTS`, etwa der Name des Containers in einem Netz von Docker mit seinem Port wie `ecclium:9464`. Der Port der Metriken vergleicht die Kopfzeile `Host` jeder Anfrage genau mit diesen Einträgen und weist eine Anfrage mit `Origin` immer ab. Pflicht mit einer Adresse ausserhalb von Loopback in `ECCLIUM_HTTP_METRICS_ADDRESS`. Ohne `ECCLIUM_HTTP_METRICS_PORT` wirkt die Variable nicht, ihre Form prüft jeder Start trotzdem. Für den Runner nicht erlaubt. Nicht gesetzt: nur `localhost`, `127.0.0.1` und `[::1]` mit dem Port der Metriken.

## `ECCLIUM_OAUTH_ISSUER`

Der Aussteller des Anmeldediensts im OAuth-Modus von `ecclium serve-http`, genau so, wie ihn der Dienst in seinen Metadaten unter `issuer` nennt, etwa `https://login.example.org/realms/ecclium` ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md), `docs/betrieb/http.md`). Gesetzt schaltet er den OAuth-Modus ein: Beim Start liest der Server die Metadaten und die Schlüssel des Dienstes, danach meldet sich ein Client mit einem JWT dieses Dienstes an. Nur mit `https`, einem Namen mit Punkt, keiner IP-Adresse und nicht `localhost`, ohne Query und Fragment und in seiner eindeutigen Form; ein `/` am Ende gehört dazu, wenn der Dienst es setzt. Der Server muss den Dienst unter diesem Namen erreichen, auch die Adresse seiner Schlüssel. Zusammen mit `ECCLIUM_HTTP_TOKENS_FILE` gelten beide Wege der Anmeldung. Pflicht zusammen mit `ECCLIUM_OAUTH_RESOURCE`. Für den Runner nicht erlaubt. Nicht gesetzt: kein OAuth-Modus.

## `ECCLIUM_OAUTH_RESOURCE`

Die Adresse des Servers im OAuth-Modus, genau so, wie sie im Connector des Clients steht, etwa `https://mcp.example.org/mcp`. Jedes JWT muss sie in `aud` nennen, Zeichen für Zeichen, damit ein Token für einen anderen Dienst bei diesem Server nichts öffnet. Nur `https`, der Host mit oder ohne Port und `/mcp`, in Kleinbuchstaben, ohne den Port 443 und ohne Schrägstrich am Ende; `http` nur für `localhost`, `127.0.0.1` und `[::1]`. Host und Port müssen genau einem Eintrag in `ECCLIUM_ALLOWED_HOSTS` gleichen, ohne die Liste einem Namen von Loopback mit dem Port aus `ECCLIUM_HTTP_PORT`, sonst bricht der Start ab. Pflicht mit `ECCLIUM_OAUTH_ISSUER`, ohne ihn nicht erlaubt. Für den Runner nicht erlaubt.

## `ECCLIUM_OAUTH_ALGORITHMS`

Die Algorithmen, mit denen ein JWT im OAuth-Modus signiert sein darf, als Liste mit Komma ohne Leerzeichen, etwa `ES256,RS256`. Nur Algorithmen mit öffentlichem Schlüssel: `none` und Algorithmen mit gemeinsamem Geheimnis wie `HS256` nimmt der Server nie an, und der Algorithmus im Kopf eines Tokens wählt nie selbst. Keycloak signiert voreingestellt mit `RS256`; setzen Sie dann `RS256`, oder legen Sie im Realm einen Schlüssel für `ES256` an und stellen Sie `ES256` als voreingestellten Algorithmus des Realms ein. Ein Schlüssel allein genügt nicht. Nur mit `ECCLIUM_OAUTH_ISSUER`. Für den Runner nicht erlaubt.

## `ECCLIUM_OAUTH_ALLOW_JWT_TYP`

Ob ein JWT im OAuth-Modus statt des Typs `at+jwt` nach RFC 9068 auch den Typ `JWT` tragen darf. Setzen Sie `true` nur, wenn Ihr Anmeldedienst `at+jwt` nicht setzt; Keycloak setzt es nur mit einem Schalter je Client. Nur mit `ECCLIUM_OAUTH_ISSUER`. Für den Runner nicht erlaubt.

## `ECCLIUM_OAUTH_SCOPE_READ`

Der Scope des Anmeldediensts, mit dem ein JWT lesen darf. Der Server sucht ihn im Claim `scope` des Tokens und weist ein Token ohne einen der beiden Scopes ab. Nur mit `ECCLIUM_OAUTH_ISSUER`. Für den Runner nicht erlaubt.

## `ECCLIUM_OAUTH_SCOPE_WRITE`

Der Scope des Anmeldediensts, mit dem ein JWT lesen und schreiben darf, wie ein Bearer-Token mit dem Scope `write`. Er muss sich vom Scope zum Lesen unterscheiden. Vergeben Sie ihn im Anmeldedienst nur Personen, die über Ecclium schreiben sollen. Nur mit `ECCLIUM_OAUTH_ISSUER`. Für den Runner nicht erlaubt.

## `ECCLIUM_OAUTH_KEYS_ORIGIN`

Der eine Origin, auf dem die Schlüssel des Anmeldediensts im OAuth-Modus liegen dürfen, wenn er nicht der des Ausstellers ist, etwa `https://keys.example.org` ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md)). Nennen die Metadaten in `jwks_uri` einen anderen Origin, bricht der Start ab, damit geänderte Metadaten den Server nicht zu Schlüsseln auf einem fremden Server schicken. Nur `https` und ein Name mit Punkt, allenfalls mit Port, ohne Pfad. Er ersetzt den Origin des Ausstellers, er kommt nicht dazu. Nur mit `ECCLIUM_OAUTH_ISSUER`. Für den Runner nicht erlaubt. Nicht gesetzt: der Origin des Ausstellers.

## `ECCLIUM_STDIO_SUBJECT`

Das Subjekt, also eine neutrale Bezeichnung dessen, der den Server über stdio nutzt. Erlaubt sind Kleinbuchstaben, Ziffern und Bindestriche, am Anfang ein Buchstabe. Die Bezeichnung erscheint im Audit als Akteur und darf deshalb kein Personenname sein.

## `ECCLIUM_LOG_LEVEL`

Legt fest, ab welcher Stufe der Server Zeilen des Logs auf stderr schreibt.

## Umbenannte Variablen

Bekommt eine Variable einen neuen Namen, gilt der alte noch eine Minor-Version lang. Ecclium übernimmt seinen Wert dann für den neuen Namen und warnt bei jedem Start. Sind beide Namen gesetzt, bricht der Start ab. `ecclium config check` nennt den alten Namen neben der Einstellung.

Bisher wurde keine Variable umbenannt.

## Nicht mehr gültig

Diese Namen gibt es nicht mehr. Ist einer gesetzt, bricht der Start mit einem Hinweis auf die Variable ab, die ihn ersetzt.

- `ECCLIUM_SEARCH_TOOLS`: Statt `ECCLIUM_SEARCH_TOOLS=true` gilt `ECCLIUM_TOOLSETS=persons`.
