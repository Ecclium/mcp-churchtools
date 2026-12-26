# Betrieb über stdio

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Diese Seite beschreibt, wie Sie Ecclium aus dem Quellcode bauen und als lokalen Server über stdio in Claude Desktop oder Claude Code einbinden. Über stdio startet der Client den Server als eigenen Prozess auf Ihrem Rechner und spricht mit ihm über stdin und stdout.

In der Voreinstellung bietet der Server nur das Tool `ct_whoami` an. Es zeigt, mit welchem Konto Ecclium ChurchTools liest und welche Rechte ChurchTools diesem Konto gibt. Auf ausdrücklichen Wunsch kommen mit dem Toolset `persons` die Tools für Personen und Gruppen dazu, siehe «Personen und Gruppen», mit dem Toolset `events` die Tools für Events, Abläufe und Dienste, siehe «Events und Dienste», mit dem Toolset `calendars` die Tools für Kalender, Termine, Ressourcen und Buchungen, siehe «Kalender und Ressourcen», mit dem Toolset `wiki` die Tools des Wikis und mit dem Toolset `songs` die Tools für Songs, siehe «Songs». Sie lesen nur und ändern in ChurchTools nichts. Erst wenn Sie das Schreiben ausdrücklich einschalten, kommen Tools dazu, die Seiten im Wiki anlegen und ändern, Termine anlegen und ändern und Buchungen anfragen, jedes erst nach einer Bestätigung, ausser mit einer [Dauerfreigabe](geplante-aufgaben.md), siehe [Schreiben einschalten](#schreiben-einschalten).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools.

Geprüft am 19.10.2026 unter macOS 27.0 mit Claude Code 2.1.302 und Claude Desktop 2.31226.1: In beiden Clients erschien der Server mit genau `ct_whoami` und antwortete mit dem Konto und seinen Rechten. Am 23.10.2026 liefen auch die Suchtools in beiden Clients, mit Claude Code 2.1.308 und Claude Desktop 3.6556.2. Mit einem Dienstkonto, das nur das Wiki sehen darf, ist das in Claude Code geprüft. Windows deckt diese Seite nicht ab: Dort kann Ecclium die Token-Datei nicht sicher lesen und lehnt sie ab ([ADR 0055](../adr/0055-konfiguration-identitaet.md)).

## Voraussetzungen

- macOS auf Apple Silicon (arm64) oder Linux auf x64, eine Shell wie zsh oder bash und Git. Für andere Plattformen siehe «Einrichtung» in [CONTRIBUTING.md](../../CONTRIBUTING.md).
- mise, der Versionsmanager, über den das Projekt Node.js und pnpm in festen Versionen bezieht. Wie Sie mise einrichten, steht in [CONTRIBUTING.md](../../CONTRIBUTING.md) unter «Einrichtung».
- Claude Desktop oder Claude Code.
- Ein eigenes Dienstkonto in ChurchTools mit einem Login-Token, nicht Ihr persönliches Konto. Wie Sie es anlegen, welche Rechte es braucht und wie Sie sein Token holen und erneuern, steht unter [Dienstkonto in ChurchTools](dienstkonto.md).

## Bauen

Holen Sie den Quellcode mit Git als Klon des Repositorys `ecclium/mcp-churchtools` in einen Ordner Ihrer Wahl. Auf dieser Seite heisst er `/pfad/zum/checkout`. Führen Sie im Ordner des Checkouts aus:

```sh
MISE_LOCKED=1 mise install
mise exec -- pnpm install
mise exec -- pnpm build
mise which node
```

Der erste Befehl installiert Node.js und pnpm in den Versionen aus `mise.toml` und prüft dabei die Prüfsummen aus `mise.lock`. `pnpm build` übersetzt alle Pakete, der Einstieg des Servers liegt danach in `packages/cli/dist/bin.js`. `mise which node` gibt den absoluten Pfad von Node.js aus. Er ersetzt in den Beispielen `/pfad/zu/node`, denn Claude Desktop startet Server ohne den Suchpfad der Shell. Der Client startet den Server dann mit diesem Befehl:

```sh
/pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js stdio
```

Nach jeder Änderung am Checkout, etwa nach `git pull`, bauen Sie neu und starten den Client neu.

## Token-Datei

Ecclium liest das Login-Token des Dienstkontos aus einer Datei. Legen Sie die Datei leer und mit den Rechten 600 an, ausserhalb des Checkouts und in einem Ordner, den nur Ihr Benutzer lesen kann:

```sh
(umask 077 && touch /pfad/zur/token-datei)
```

Öffnen Sie die Datei in einem Editor und fügen Sie das Token als einzige Zeile ein. Geben Sie das Token nie auf der Kommandozeile ein, sonst steht es in der History der Shell.

Vor dem Lesen prüft Ecclium die Datei und bricht den Start ab, wenn eine dieser Bedingungen nicht erfüllt ist:

- Der Pfad ist absolut und ausgeschrieben, ohne `~` und ohne Variable.
- Die Datei ist eine gewöhnliche Datei und kein symbolischer Link.
- Sie gehört dem Benutzer, unter dem der Client läuft, und weder die Gruppe noch andere haben Rechte darauf.
- Sie enthält genau eine Zeile aus sichtbaren ASCII-Zeichen, höchstens 4 KiB und ohne BOM. Ein Zeilenumbruch am Ende ist erlaubt.

Den Ordnern über der Datei vertraut Ecclium, ohne sie zu prüfen. Wer in einen davon schreiben darf, kann die Datei ersetzen.

Die Beispiele nennen nur die Token-Datei. Das Token direkt in der Variable `ECCLIUM_CHURCHTOOLS_TOKEN` nimmt Ecclium nur über stdio an, mit einer Warnung bei jedem Start: Es steht dann im Klartext in der Konfiguration des Clients, und andere Programme Ihres Benutzers können es lesen, solange der Server läuft.

## Konfiguration prüfen

Prüfen Sie die Einstellungen, bevor Sie einen Client einrichten. Der Befehl ist derselbe, den der Client startet, mit `config check` statt `stdio`:

```sh
env -i ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js config check
```

Mit `env -i` sieht die Prüfung nur diese beiden Variablen und keine aus Ihrer Shell, etwa eine alte Variable mit dem Präfix `ECCLIUM_`. Die Prüfung liest die Token-Datei und prüft Eigentümer und Rechte, ChurchTools fragt sie nicht an. Sie zeigt jede Einstellung mit ihrer Herkunft, den Host der Adresse nur mit `--show-values` und das Token nie. Ist die Konfiguration gültig, endet sie mit 0, sonst mit 78 und einem Hinweis zu jedem Problem.

Ob ChurchTools das Token annimmt, zeigt erst ein Aufruf von `ct_whoami`, denn auch der Start fragt ChurchTools nicht an.

Die Beispiele setzen nur die Adresse und die Token-Datei. Alle übrigen Einstellungen behalten ihre Voreinstellung: nur lesen, Maskierung `standard`, kein Toolset und damit nur `ct_whoami`, keine Audit-Datei, Stufe des Logs `info`. Alle Variablen stehen mit Erklärung in [.env.example](../../.env.example) und in der Referenz [docs/configuration.md](../configuration.md), die Tools mit ihren Feldern in [docs/tools.md](../tools.md). Den Ordner für die Audit-Datei empfehlen wir zusätzlich, siehe «Audit-Datei».

## Claude Desktop

Claude Desktop liest seine Server aus der Datei `claude_desktop_config.json`, unter macOS im Ordner `~/Library/Application Support/Claude/`. Übernehmen Sie den Eintrag `ecclium` aus [beispiele/claude-desktop.json](beispiele/claude-desktop.json) unter `mcpServers`, neben allfällige andere Server, und ersetzen Sie die Platzhalter durch Ihre Adresse und Ihre absoluten Pfade. Ein Server mit freiem Netzzugriff gehört nicht in denselben Client, siehe «Grenzen». Beenden Sie Claude Desktop ganz, bevor Sie die Datei ändern: Läuft es noch, kann es sie mit seinem alten Stand überschreiben. Starten Sie es danach neu, damit es den Eintrag liest.

## Claude Code

In Claude Code tragen Sie den Server mit einem Befehl für Ihren Benutzer ein. Ersetzen Sie vorher die Platzhalter:

```sh
claude mcp add-json --scope user ecclium '{"type":"stdio","command":"/pfad/zu/node","args":["/pfad/zum/checkout/packages/cli/dist/bin.js","stdio"],"env":{"ECCLIUM_CHURCHTOOLS_URL":"https://example.church.tools","ECCLIUM_CHURCHTOOLS_TOKEN_FILE":"/pfad/zur/token-datei"}}'
```

Der Befehl übergibt den Eintrag als JSON in einfachen Anführungszeichen. Die kürzere Form `claude mcp add` mit `--env` nahm Claude Code 2.1.302 so nicht an: `--env` nahm dort alle folgenden Wörter bis `--`, auch den Namen des Servers. Mit `--scope user` gilt der Server in jedem Projekt Ihres Benutzers. Der Befehl steht danach in der History der Shell, er enthält aber nur den Pfad der Token-Datei, nicht das Token. Dieselben Angaben in der Form der Konfiguration von Claude Code stehen in [beispiele/claude-code.json](beispiele/claude-code.json). `claude mcp list` führt den Server danach auf, `claude mcp remove --scope user ecclium` trägt ihn wieder aus.

Im Checkout liegt absichtlich keine Datei `.mcp.json`. Claude Code böte den Server sonst jedem an, der Claude Code im Checkout startet, auch ohne Dienstkonto und Token-Datei.

## Was der KI-Assistent sieht

- Ohne Toolset ein einziges Tool, `ct_whoami`, ohne Argumente und nur lesend. Seine Beschreibung ist englisch, wie alle Texte für das Modell. Was die Tools für Personen und Gruppen zeigen, steht unter «Personen und Gruppen», was die des Wikis zeigen, unter «Wiki».
- Ein Aufruf sendet nacheinander zwei Anfragen an ChurchTools: `GET /api/whoami` für das Konto und `GET /api/permissions/global` für seine Rechte. Andere Adressen als die aus `ECCLIUM_CHURCHTOOLS_URL` fragt der Server nicht an.
- Das Ergebnis nennt die Personen-ID, Vor- und Nachname und die E-Mail-Adresse des Dienstkontos. Die E-Mail-Adresse ist maskiert: das erste Zeichen, drei Sterne und die Domain, etwa `m***@example.org`. Vor- und Nachname maskiert die Voreinstellung `standard` nicht, `strict` kürzt den Nachnamen und ersetzt die Personen-ID durch ein Pseudonym, siehe «Stufe `strict` und Schlüsseldatei». Darf das Dienstkonto keine Personen sehen, liefert ChurchTools seine E-Mail-Adresse nicht mit, und dort steht `null`.
- Dazu kommen die gesetzten Rechte je Modul, nach Namen sortiert. Rechte, die das Konto nicht hat, fehlen. Ein Recht mit einer Liste von IDs, etwa für einzelne Wiki-Kategorien, zeigt die 10 kleinsten IDs und ihre Gesamtzahl. Hat das Konto mehr als 150 gesetzte Rechte, gibt das Tool statt der Liste einen Fehler mit dem Rat, dem Dienstkonto nur die Rechte seiner Tools zu geben. Kennt Ecclium die Form der Antwort zu den Rechten nicht, stehen sie als unbekannt da.
- Lehnt ChurchTools das Token ab oder ist ChurchTools nicht erreichbar, erhält der KI-Assistent nur einen festen englischen Satz. Den Code, `auth` oder `network`, nennt die Zeile des Audits auf stderr. Keine Fehlermeldung nennt einen Wert aus der Konfiguration oder aus ChurchTools.

## Log und Audit auf stderr

stdout gehört dem Protokoll MCP. Alles andere schreibt Ecclium nach stderr, in dieser Reihenfolge:

1. Beim Start Hinweise als deutscher Text, je Hinweis eine Zeile, etwa die Warnung, wenn das Token in der Variable steht. Ist die Konfiguration ungültig oder lässt sich die Audit-Datei nicht öffnen, endet der Server nach den Hinweisen mit 78.
2. Danach schreibt Ecclium nur noch Zeilen in JSON, je Zeile ein Ereignis. Logzeilen tragen das Feld `event`, etwa `http_response` für jede Anfrage an ChurchTools, ab der Stufe aus `ECCLIUM_LOG_LEVEL`. Alle Ereignisse mit ihren Feldern stehen unter [Logzeilen](../log-events.md). Jeder Aufruf eines Tools ergibt eine Zeile des Audits mit `type` gleich `tool_call`, dem Mandanten `default`, dem Subjekt `stdio:local-stdio` aus `ECCLIUM_STDIO_SUBJECT`, dem Modus `interactive`, dem Namen des Tools, dem Ausgang und bei einem Fehler dessen Code. Die Logzeilen eines Aufrufs, darunter `tool_call`, tragen die `eventId` seiner Zeile im Audit, die Zeilen des Transports wie `http_response` tragen keine.
3. Beim Ende mit Audit-Datei die Zeile `audit_file_closed`, die im Feld `count` nennt, wie viele Zeilen des Audits nicht ganz in die Datei kamen, dann die Zeile `stdio_closed`, die im Feld `count` nennt, wie viele Zeilen auf stderr verloren gingen. Kam vor dem Ende ein Signal, steht davor `process_sigterm` oder `process_sigint`. Kommt es erst danach, folgt seine Zeile. Diese Zeilen schreibt Ecclium bei jeder Stufe aus `ECCLIUM_LOG_LEVEL`.

Node.js selbst kann weitere Zeilen schreiben, etwa eine Warnung, wenn es die Datei aus `NODE_EXTRA_CA_CERTS` nicht laden kann. Überspringen Sie Zeilen, die kein JSON sind.

Weder das Token noch Namen, E-Mail-Adressen oder andere Werte aus den Antworten von ChurchTools stehen in diesen Zeilen. Tests mit erfundenen Werten prüfen das. Wohin die Zeilen gehen, bestimmt der Client. Ohne `ECCLIUM_STATE_DIR` schreibt Ecclium keine eigene Datei, mit dem Ordner nur die Audit-Datei, siehe «Audit-Datei».

Ecclium wartet nicht auf stderr. Liest der Client stderr nicht oder zu langsam, gehen Zeilen verloren, auch Zeilen des Audits. Ecclium zählt sie und nennt die Zahl beim Ende, doch auch diese letzte Zeile kann verloren gehen. Die Antworten auf stdout erreichen den Client trotzdem. Mit der Audit-Datei sind die Zeilen des Audits auf stderr nur Kopien, ohne die Kennungen der Objekte. Jede Zeile geht zuerst in die Datei, und was sie dort nicht aufnimmt, zählt `audit_file_closed`.

Der Server endet mit einem dieser Codes:

| Code | Bedeutung                                                                                                                                                                                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Die Verbindung hat geendet: Der Client hat stdin geschlossen, stdout ist abgebrochen, oder die ungelesene Eingabe lag über 1 MiB.                                                        |
| 64   | Nach `stdio` stand ein weiteres Argument.                                                                                                                                                |
| 69   | Der Proxy aus `ECCLIUM_EGRESS_PROXY` gab beim Start keinen Tunnel zu ChurchTools: nicht erreichbar, keine Antwort oder abgewiesen ([ADR 0035](../adr/0035-proxy-und-grenze-im-netz.md)). |
| 70   | Ein interner Fehler, gemeldet mit einer festen Meldung ohne Einzelheiten.                                                                                                                |
| 78   | Die Konfiguration ist ungültig, oder die Audit-Datei lässt sich nicht öffnen.                                                                                                            |
| 130  | Der Server hat sich nach dem Signal `SIGINT` beendet, das vor dem Ende der Verbindung kam.                                                                                               |
| 143  | Der Server hat sich nach dem Signal `SIGTERM` beendet, das vor dem Ende der Verbindung kam.                                                                                              |

Kommt das erste Signal erst nach dem Ende der Verbindung, steht es im Log, und der Code bleibt 0. Ein zweites Signal beendet den Server sofort, mit dem Code dieses zweiten Signals.

## Audit-Datei

Mit `ECCLIUM_STATE_DIR` schreibt Ecclium jede Zeile des Audits zuerst in eine eigene Datei und erst danach als Kopie nach stderr. Das Audit liegt dann bei Ihnen, gleich was der Client mit stderr macht. Ohne die Variable gibt es keine Audit-Datei, und das Audit geht nur nach stderr. Mit den Toolsets `persons`, `events` und `api` wird der Ordner nötig: Das Ergebnis eines Tools, das Personen nennt oder ganze Antworten von ChurchTools weitergibt, gibt Ecclium nur heraus, wenn seine Zeile ganz in der Audit-Datei steht.

Legen Sie einen Ordner auf einer lokalen Platte an, als Ihr Benutzer und ausserhalb des Checkouts. Der Befehl legt jeden fehlenden Ordner auf dem Weg mit den Rechten 700 an:

```sh
(umask 077 && mkdir -p /pfad/zum/zustandsordner)
```

Nehmen Sie keinen Ordner auf einem Netzlaufwerk: Antwortet es nicht, hält es bei jedem Schreiben den ganzen Server an. Nehmen Sie auch keinen Ordner, den ein Dienst synchronisiert, unter macOS etwa iCloud Drive mit «Schreibtisch» und «Dokumente», denn er kopiert die Audit-Datei an andere Orte. Dasselbe gilt für Backups: Erfasst eines den Ordner, liegen Kopien der Datei dort.

Setzen Sie die Variable in der Konfiguration des Clients neben die Adresse und die Token-Datei, im Abschnitt `env` des Eintrags `ecclium`:

```json
"ECCLIUM_STATE_DIR": "/pfad/zum/zustandsordner"
```

`config check` prüft den Ordner, wenn Sie die Variable dort ebenfalls setzen, und legt nichts an. Der Start bricht mit 78 und einem Hinweis ab, wenn eine dieser Bedingungen nicht erfüllt ist:

- Der Pfad ist absolut und eindeutig geschrieben, ohne `/` am Ende, ohne `//`, `.` und `..`, mit höchstens 960 Zeichen und in UTF-8 höchstens 960 Bytes. Ein Umlaut zählt dabei doppelt.
- Der Ordner ist ein Ordner und kein symbolischer Link, gehört Ihrem Benutzer, und weder die Gruppe noch andere haben Rechte darauf. Dasselbe gilt für einen Ordner `audit` darin.
- Ecclium kann darin beim Start den Ordner `audit` mit den Rechten 700 anlegen, falls er fehlt, und eine neue Datei mit den Rechten 600 öffnen.

In der Datei steht:

- Je Start und UTC-Tag eine Datei `audit-JJJJ-MM-TT-hhmmss-<Prozess>-<Nummer>.jsonl` mit dem Datum und der Uhrzeit des Öffnens in UTC. Ecclium öffnet nie eine Datei, die schon da ist.
- Je Aufruf eine Zeile mit Zeit, Mandant, Subjekt, Modus, Tool, Ausgang, bei einem Fehler seinem Code, der Dauer, der ID des Ereignisses und den Kennungen der Objekte, nach denen der Aufruf fragt, und der Personen und Gruppen, die sein Ergebnis nennt, etwa `person:12`. Die Zeile eines Schreib-Tools nennt dazu den Zustand des Schreibvorgangs, den Weg der Bestätigung, das Ziel und den Hash der Richtlinie, und je Rücknahme mit `ecclium undo` und je Entscheid über die Freigabe-Warteschlange kommt eine eigene Zeile dazu. Die Kopie auf stderr ist dieselbe Zeile ohne die Kennungen. Keine Inhalte aus ChurchTools, keine Namen und kein Token. Alle Felder stehen unter [Audit-Ereignisse](../audit-events.md), das JSON Schema einer Zeile in [`schemas/audit-event.v1.json`](../../schemas/audit-event.v1.json).
- Eine Zeile zählt nur, wenn sie mit einem Zeilenumbruch endet. Eine Zeile, die mit `~` endet, und ein letztes Stück ohne Zeilenumbruch sind Reste einer Zeile, die nicht ganz in die Datei kam. Überspringen Sie solche Zeilen wie Zeilen, die kein JSON sind.
- Jede ganze Zeile trägt am Ende `seq` und `prevHash`, eine Hash-Kette je Datei: `seq` zählt die ganzen Zeilen ab 1, `prevHash` ist der SHA-256 der vorigen ganzen Zeile, bei der ersten Zeile des Namens der Datei. Reste einer Zeile gehören nicht dazu. Die Kopie auf stderr hat beides nicht.

Beim Schliessen einer Datei, beim Wechsel des UTC-Tages und bevor Ecclium eine gelöschte Datei ersetzt, schreibt es den Anker der Kette als eigene Logzeile auf stderr: `audit_chain_anchor` mit dem Namen der Datei, ohne Pfad, der `seq` und dem Hash ihrer letzten ganzen Zeile. Nach jedem Schreibvorgang schreibt es denselben Anker für die offene Datei als `audit_chain_write_anchor`. Eine Datei ohne Zeile hat keinen Anker. Sammeln Sie das Log, etwa weil Ihr Client stderr in eine Logdatei schreibt, haben Sie damit einen Anker ausserhalb der Datei: Wer die Datei ändert, muss dann auch jede Kopie des Logs ändern. Nach dem Anker beim Schliessen darf für dieselbe Datei weder eine Zeile noch ein weiterer Anker folgen. Prüfen Sie deshalb alle Kopien des Logs zusammen, mit einem `--log` je Kopie: Hängt jemand an die Datei Zeilen und an eine Kopie einen passenden Anker an, widerspricht dieser dem Anker beim Schliessen aus den übrigen Kopien. Kette und Anker prüft `ecclium audit verify`, siehe «Audit prüfen und auswerten». Am Anker schreibt Ecclium die Datei auch mit `fsync` auf die Platte, nicht nach jeder Zeile, weil das unter macOS rund 3 ms je Zeile kostet.

Frist und Löschung: Die Dateien bleiben so viele Monate, wie `ECCLIUM_AUDIT_RETENTION_MONTHS` sagt, voreingestellt 12, einstellbar von 1 bis 120. Eine Datei bleibt mindestens bis zum Ende des Tages, der so viele Kalendermonate nach dem Tag in ihrem Namen liegt, und so lange nach ihrer letzten Änderung. Danach löscht Ecclium sie beim nächsten Start oder Wechsel des UTC-Tages. Ein laufender Server wechselt den Tag auch ohne Aufruf kurz nach Mitternacht in UTC, nach einem Ruhezustand des Rechners spätestens eine Stunde danach. Teilen sich mehrere Einträge oder Clients einen Zustandsordner, gilt für alle Dateien darin die kürzeste Frist, mit der einer von ihnen startet. Geht die Uhr des Rechners weit vor, löscht Ecclium auch Dateien, deren Frist nach der richtigen Zeit noch läuft. Unter zwölf Monaten warnt jeder Start, weil die Datenschutzverordnung der Schweiz ein Protokoll mindestens ein Jahr verlangt, wo sie eines verlangt. Ecclium löscht dabei nur im Ordner `audit`, nur gewöhnliche Dateien Ihres Benutzers mit dem Namen einer Audit-Datei, ohne Rechte für andere und ohne einem Link zu folgen, nie die Datei eines laufenden Tages. Die Logzeile `audit_files_deleted` nennt die Zahl gelöschter Dateien, `audit_files_not_deleted` die Zahl fälliger Dateien, die bleiben mussten, etwa weil eine davon anderen Rechte gibt. Eine Datei ohne Zeile entfernt der Server beim Ende selbst, eine leere Datei eines früheren Tages, etwa nach einem Absturz, die nächste Löschung, sobald ihre letzte Änderung eine Stunde zurückliegt.

Löscht jemand die Datei, während der Server läuft, legt Ecclium eine neue an, mit höchstens 64 Versuchen je Start. Danach laufen Tools mit Personendaten der besonderen Kategorie erst nach einem Neustart wieder. Lässt sich die Datei nicht beschreiben, etwa weil die Platte voll ist, geht die Zeile verloren, und der Server zählt sie. Das Ergebnis eines Tools mit Personendaten der besonderen Kategorie, etwa eines Tools für Personen und Gruppen, hält er dann zurück.

Grenzen der Audit-Datei:

- Kopien der Dateien, etwa in Backups, in synchronisierten Ordnern oder an einem getrennten Ort, löscht Ecclium nicht. Für sie gilt Ihre eigene Frist.
- Eine geschriebene Zeile übersteht einen Absturz des Servers oder des Clients. Einen Stromausfall oder einen Absturz des Betriebssystems übersteht sie erst nach dem nächsten Anker.
- Die Kette erkennt eine geänderte, fehlende oder vertauschte Zeile und eine umbenannte Datei. Wer die Datei ändern kann, kann aber auch die Kette neu berechnen, das zeigt erst ein Anker aus einer Kopie des Logs. Fälschungssicher ist das nicht.
- Die Datei schützt nicht gegen Ihren eigenen Benutzer: Wer unter ihm Programme ausführt, kann sie lesen, ändern oder löschen. Ecclium erkennt nur, dass sie gelöscht wurde.
- Unter Windows lassen sich Eigentümer und Rechte des Ordners nicht prüfen. Dort gibt es keine Audit-Datei, und ein gesetztes `ECCLIUM_STATE_DIR` bricht den Start ab.
- Welches Datenschutzrecht für Ihre Gemeinde gilt und was es für ein Protokoll verlangt, steht unter [Datenschutz, «Welches Recht gilt»](../privacy.md#welches-recht-gilt). Die Audit-Datei liegt auf demselben Rechner wie der Server und damit nicht getrennt vom System. Trifft Sie etwa die Pflicht zum Protokoll nach der Datenschutzverordnung der Schweiz, verlangt sie diese Trennung, und die Dateien kopieren Sie dann selbst an einen getrennten Ort. Ecclium verspricht keine Konformität mit einem Datenschutzrecht. Was Ecclium sonst ablegt, steht ebenfalls unter [Datenschutz](../privacy.md).
- Ob ChurchTools die Lesezugriffe über die API selbst je Konto protokolliert, ist nicht geprüft.

## Audit prüfen und auswerten

Zwei Befehle lesen die Audit-Dateien: `audit verify` prüft sie, `audit show` fasst sie zusammen. Beide brauchen nur `ECCLIUM_STATE_DIR` mit demselben Ordner wie in der Konfiguration des Clients, für `audit verify` auch eine abweichende Frist in `ECCLIUM_AUDIT_RETENTION_MONTHS`. Adresse und Token brauchen sie nicht, und die Token-Datei öffnen sie nie. Eine unbekannte Variable mit dem Präfix `ECCLIUM_` bricht sie ab wie den Start, die übrigen bekannten Variablen lesen sie nicht. Sie prüfen den Zustandsordner und den Ordner `audit` wie der Start, öffnen jede Datei, ohne einem Link zu folgen, und lesen nur: Sie legen nichts an, ändern nichts und löschen nichts. Ihre Ausgabe nennt keinen Pfad, nur die Namen der Dateien, und Kennungen nur, wenn Sie nach einer fragen.

### Kette und Anker prüfen

```sh
env -i ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js audit verify --log /pfad/zum/log
```

`audit verify` prüft jede Datei im Ordner `audit` gegen ihre Kette und, mit `--log`, gegen die Anker in einem Log, das stderr des Servers enthält. `--log` darf mehrmals stehen, etwa für ein rotiertes Log, und `-` liest stdin, etwa `cat altes.log neues.log | … audit verify --log -`. Als Anker zählt eine Zeile mit `{"ts":"` und dem Ereignis `audit_chain_anchor` oder `audit_chain_write_anchor`, auch wenn ein Client eine Zeit oder seinen Namen davorsetzt. Packt ein Client die Zeilen von stderr selbst in JSON, findet `audit verify` darin keinen Anker und sagt das am Ende.

Es meldet jeden Befund mit dem Namen der Datei und, wo es eine gibt, der Nummer der Zeile, nie mit ihrem Inhalt:

- eine geänderte, entfernte, eingefügte oder verschobene Zeile, an der Stelle, an der die Kette bricht,
- eine umbenannte oder vertauschte Datei an ihrer ersten Zeile,
- eine Datei, deren Zeilen keine Kette tragen. Dateien aus einer Version von Ecclium vor der Kette lassen Sie mit `--allow-unchained` zu; `audit verify` zählt sie dann nur. Ohne die Option sieht eine solche Datei gleich aus wie eine, aus der jemand die Felder der Kette entfernt hat,
- mit Ankern auch eine geänderte Zeile, die ein Anker nennt, eine gekürzte Datei und Zeilen nach dem Anker beim Schliessen,
- eine Datei, die ein Anker nennt, die aber fehlt, solange ihre Frist nicht abgelaufen ist. Nach Ablauf der Frist zählt sie nur,
- zwei verschiedene Anker im Log für dieselbe Zeile einer Datei, zwei verschiedene Anker beim Schliessen oder einen Anker nach dem beim Schliessen. Derselbe Anker in mehreren Kopien des Logs zählt einmal,
- einen Eintrag mit dem Namen einer Audit-Datei, der keine private Datei mit einem einzigen Link ist, etwa ein Link oder eine Datei mit Rechten für andere. Ihn liest `audit verify` nicht.

Reste von Zeilen, die mit `~` enden, gehören nicht zur Kette. `audit verify` nennt ihre Zahl, damit Sie auch einen Rest sehen, den jemand eingefügt hat. Nennt ein Log Anker zu mehr als 100'000 Dateien oder mehr als 1'000'000 Anker, prüft es die übrigen nicht und endet mit 65. Prüfen Sie dann mit einem Log über einen kürzeren Zeitraum.

Eine Datei ohne Anker ist kein Befund: Ein Absturz, ein Client, der stderr verwirft, oder ein Log, das niemand aufbewahrt, hinterlassen keinen. Ohne `--log` prüft `audit verify` nur die Ketten, eine gekürzte Datei oder eine geänderte letzte Zeile zeigt erst ein Anker. Die Datei eines laufenden Servers prüft es so weit, wie sie geschrieben ist. Hat eine Datei Anker nach Schreibvorgängen, aber keinen beim Schliessen, läuft ihr Server noch oder endete ohne Ordnung: Zeilen nach ihrem letzten Anker sind dann kein Befund, `audit verify` nennt nur die Zahl solcher Dateien. Dateien aus einer Version von Ecclium vor der Kette zählt es als «ohne Kette» und wertet sie nicht als Fehler, eine Datei mit nur einem Teil ihrer Zeilen in einer Kette schon. Die Kette erkennt keine Änderung durch jemanden, der auch die Kette neu berechnet, das zeigt erst ein Anker aus einer Kopie des Logs, die er nicht ändern konnte.

| Code | Bedeutung                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------- |
| 0    | Die Ketten sind ganz und passen zu den Ankern.                                                                    |
| 64   | Der Aufruf ist falsch.                                                                                            |
| 65   | Es gibt mindestens einen Befund.                                                                                  |
| 66   | Der Ordner `audit` fehlt, oder ein Log lässt sich nicht lesen.                                                    |
| 70   | Ein interner Fehler.                                                                                              |
| 74   | Eine Datei liess sich nicht ganz lesen, sonst gibt es keinen Befund.                                              |
| 78   | Die Konfiguration ist ungültig, etwa ohne `ECCLIUM_STATE_DIR` oder mit Rechten für andere auf dem Ordner `audit`. |

Bei einem Befund bewahren Sie die Dateien und das Log unverändert auf, vergleichen sie mit einer Kopie an einem getrennten Ort, falls Sie eine haben, und klären, wer Zugriff auf den Zustandsordner hatte.

### Aufrufe zählen und eine Kennung suchen

```sh
env -i ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js audit show --since 2026-10-01 --until 2026-10-31
env -i ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js audit show --object person:42
```

`audit show` zählt je UTC-Tag und Tool die Aufrufe, ausgeführt, mit Fehler und abgelehnt, und wie viele Ergebnisse Ecclium nach dem Lesen zurückhielt. Schreibvorgänge, die das Echo oder eine Dauerfreigabe bestätigte, zählt es je in einer eigenen Zeile. Rücknahmen mit `ecclium undo` zählt es je Tag in einer eigenen Zeile, und mit `--object` nennt es sie «Rücknahme». Der Tag kommt aus der Zeit der Zeile. Ohne `--since` und `--until` zeigt es alle Tage in den Dateien, mit ihnen die Tage dazwischen, beide eingeschlossen, jeweils in der Form JJJJ-MM-TT in UTC.

Mit `--object` zeigt es stattdessen jeden Aufruf, der eine Kennung nennt, mit Zeit in UTC, Tool, Subjekt und Ausgang, etwa für die Auskunft an eine Person, wer ihre Daten über Ecclium gelesen hat. Die Kennung schreiben Sie wie im Audit, `person:42`, `group:7` oder `wiki_page:` mit einer GUID. Führende Nullen einer Zahl zählen nicht, `person:0042` sucht `person:42`. Andere Kennungen nennt die Ausgabe nicht. Sie zeigt die ersten 1'000 Treffer und darunter die Zahl aller. Eine Zeile nennt höchstens 100 Kennungen, mehr kann bisher nur `ct_api_execute_read` finden. Dann zählt `audit show`, in wie vielen Zeilen die gesuchte unter den fehlenden sein kann. Ohne Treffer kann eine Person trotzdem über Ecclium gelesen worden sein, etwa vor dem ältesten Tag im Ordner, bei einem Start ohne Zustandsordner, in einer Zeile, die nicht in die Datei kam, oder in einer Liste der Escape Hatch, deren Anfrage keine Kennungen nennt.

Zeilen, die nicht zum Schema der Ereignisse passen, zählt `audit show` und lässt sie aus. Die Ketten prüft es nicht, das tut `audit verify`. Es endet mit 0, mit 74, wenn Dateien sich nicht lesen liessen, deren Aufrufe dann fehlen, und sonst mit denselben Codes wie `audit verify`. Die Läufe einer Routine zeigt es erst mit dem Runner.

Die Ausgabe mit `--object` ist eine Auskunft über eine Person. Geben Sie sie nur an Stellen weiter, die sie bekommen dürfen.

## Toolsets

Welche Tools der Server neben `ct_whoami` anbietet, legen Sie mit `ECCLIUM_TOOLSETS` fest: eine mit Komma getrennte Liste von Bereichen, ohne Leerzeichen ([ADR 0062](../adr/0062-toolsets.md)).

| Toolset     | Bereiche                                    | Tools in dieser Version                                                                                                                       |
| ----------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `persons`   | Personen und Gruppen                        | `ct_persons_search`, `ct_persons_get`, `ct_persons_get_groups`, `ct_groups_search`, `ct_groups_get`, `ct_groups_get_members`, `ct_search`     |
| `events`    | Events und Dienste                          | `ct_events_list`, `ct_events_get`, `ct_events_get_agenda`, `ct_services_list`, `ct_services_get_assignments`                                  |
| `calendars` | Kalender, Termine, Ressourcen und Buchungen | `ct_calendars_list`, `ct_appointments_list`, `ct_appointments_get`, `ct_resources_list`, `ct_bookings_list`                                   |
| `wiki`      | Wiki                                        | `ct_wiki_categories_list`, `ct_wiki_pages_list`, `ct_wiki_page_get`, `ct_wiki_search`                                                         |
| `songs`     | Songs                                       | `ct_songs_search`, `ct_songs_get`                                                                                                             |
| `docs`      | Dokumentation von ChurchTools               | `ct_docs_search_api`, `ct_docs_get_operation`, `ct_docs_search_rights`, `ct_docs_get_right`, `ct_docs_search_academy`, `ct_docs_read_academy` |
| `api`       | Lesender Zugriff auf die API                | `ct_api_search_actions`, `ct_api_execute_read`                                                                                                |

`all` schaltet alle ein ausser `api`, auch die Toolsets späterer Versionen. `api` nennen Sie ausdrücklich, allein, in einer Liste oder als `all,api` für alle ([ADR 0067](../adr/0067-generischer-lesezugriff.md)). Ist die Variable leer oder nicht gesetzt, bietet der Server nur `ct_whoami` an. Beim Start nennt Ecclium auf stderr die Toolsets, die eingeschaltet sind, und jedes, das in dieser Version noch keine Tools mitbringt. Ein unbekannter Name, ein doppelter oder `all` neben einem anderen Namen als `api` bricht den Start ab. Die frühere Variable `ECCLIUM_SEARCH_TOOLS` bricht den Start ebenfalls ab, mit dem Hinweis auf `ECCLIUM_TOOLSETS=persons`.

Die Tabelle nennt die Tools, die lesen. Mit `ECCLIUM_READ_ONLY=false` bietet `wiki` dazu `ct_wiki_page_create`, `ct_wiki_page_update` und `ct_wiki_page_append_section` an und `calendars` dazu `ct_appointments_create`, `ct_appointments_update` und `ct_bookings_create`, und mit dem Echo kommt `ct_write_confirm` dazu, siehe [Schreiben einschalten](#schreiben-einschalten).

## Stufe `strict` und Schlüsseldatei

Mit `ECCLIUM_REDACTION=strict` kürzt Ecclium Nachnamen auf den ersten Buchstaben, ersetzt die Kennungen von Personen durch Pseudonyme und prüft Freitext auf E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern. Was die Stufe leistet und wo sie endet, steht unter [Sicherheit](../security.md#stufe-strict). Sie braucht einen Schlüssel für die Pseudonyme und geht nicht zusammen mit dem Toolset `api`.

### Schlüsseldatei anlegen

Legen Sie die Datei wie die Token-Datei ausserhalb des Checkouts an, in einem Ordner, den nur Ihr Benutzer lesen kann, und nicht in einem Ordner, den ein Dienst in die Cloud synchronisiert:

```sh
(umask 077 && openssl rand -hex 32 > /pfad/zur/schluessel-datei)
```

Der Befehl schreibt 64 zufällige Zeichen aus `0` bis `9` und `a` bis `f` und einen Zeilenumbruch in eine Datei mit den Rechten 600. Ecclium prüft sie wie die Token-Datei, siehe «Token-Datei», und verlangt genau diese Form, mit oder ohne Zeilenumbruch am Ende. Ein Schlüssel, dessen 32 Bytes alle gleich sind, etwa lauter Nullen, gilt nicht. Sie müssen den Schlüssel nie ansehen oder eingeben.

Sichern Sie die Datei getrennt von den Audit-Dateien, etwa verschlüsselt an einem Ort ausserhalb des Rechners. Mit einem neuen Schlüssel bekommt jede Person ein anderes Pseudonym, mehr hängt nicht daran. Wer die Datei hat, kann jedes Pseudonym in die Kennung zurückübersetzen ([Datenschutz](../privacy.md#pseudonyme)).

### Einschalten

Setzen Sie im Abschnitt `env` des Eintrags `ecclium` neben der Adresse und der Token-Datei:

```json
"ECCLIUM_REDACTION": "strict",
"ECCLIUM_PSEUDONYM_KEY_FILE": "/pfad/zur/schluessel-datei"
```

Prüfen Sie die Konfiguration davor:

```sh
env -i ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei ECCLIUM_REDACTION=strict ECCLIUM_PSEUDONYM_KEY_FILE=/pfad/zur/schluessel-datei /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js config check
```

Die Prüfung liest die Schlüsseldatei und zeigt die Zeile «Pseudonym-Schlüssel», nie den Pfad, auch nicht mit `--show-values`, und nie den Schlüssel. Ohne Schlüsseldatei, mit einer, die Ecclium nicht annimmt, und zusammen mit dem Toolset `api`, auch über `all,api`, endet sie mit 78, und der Server startet so nicht. Unter Windows gibt es `strict` über stdio nicht, weil Ecclium die Datei dort nicht sicher lesen kann.

Was der KI-Assistent in `strict` sieht:

- `ct_whoami` nennt das Dienstkonto mit einem Pseudonym statt der Kennung, `p1_` und 39 Zeichen, und mit gekürztem Nachnamen.
- Die Tools für Personen, Gruppen und Dienste nennen jede Person mit Pseudonym und gekürztem Nachnamen. Bei `ct_search` steht der ganze Name in einem Feld, dort bleibt nur sein erster Buchstabe. Die Tools, die eine Person über ihre Kennung lesen, nehmen nur ein Pseudonym aus einem Ergebnis desselben oder des vorigen UTC-Tages an. Eine Zahl weist Ecclium ab, ohne ChurchTools zu fragen.
- In Seiten des Wikis, Notizen, Beschreibungen und Titeln steht an Stelle einer gefundenen E-Mail-Adresse, Telefonnummer, IBAN oder AHV-Nummer eine Marke.

Die Audit-Datei nennt weiter die echten Kennungen. Die Pseudonyme gelten je Subjekt aus `ECCLIUM_STDIO_SUBJECT`. Clients mit demselben Subjekt sehen dieselben, geben Sie jedem Client ein eigenes, wenn Sie das trennen wollen.

### Schlüssel wechseln

Ecclium übersetzt ein Pseudonym am Tag seiner Ausgabe und am folgenden UTC-Tag zurück. Damit Pseudonyme, die der KI-Assistent schon kennt, beim Wechsel gültig bleiben:

1. Legen Sie eine neue Datei an wie oben.
2. Setzen Sie `ECCLIUM_PSEUDONYM_KEY_FILE` auf die neue und `ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE` auf die bisherige Datei und starten Sie den Client neu. Solange die zweite Variable gesetzt ist, warnt jeder Start auf stderr.
3. Ist der UTC-Tag nach dem Wechsel vorbei, entfernen Sie `ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE`, starten neu und löschen die bisherige Datei samt ihren Sicherungen.

Solange die zweite Variable gesetzt ist, nimmt Ecclium auch ein Pseudonym an, das jemand mit dem bisherigen Schlüssel neu bildet. Ist der bisherige Schlüssel abhandengekommen, setzen Sie die zweite Variable deshalb nicht. Die Pseudonyme des laufenden und des vorigen Tages gelten dann nicht mehr, und der KI-Assistent findet die Personen über die Suche neu.

## Schreiben einschalten

In der Voreinstellung liest Ecclium nur. Schalten Sie das Schreiben ein, legt der KI-Assistent über Ecclium Seiten im Wiki an, ändert sie und hängt Abschnitte an, legt Termine an und ändert sie und fragt Buchungen an. Jeder Schreibvorgang wartet auf eine Bestätigung, steht in der Audit-Datei und lässt sich in der Voreinstellung 30 Tage lang zurücknehmen ([ADR 0029](../adr/0029-write-guard.md), [Sicherheit](../security.md#bestätigung-vor-dem-schreiben)). Dieser Abschnitt führt der Reihe nach durch das Einschalten. Die Abschnitte danach beschreiben die einzelnen Teile genauer.

### Was die Schreib-Tools tun

- **Wiki:** `ct_wiki_page_create` legt eine Seite in Markdown in einer Kategorie an. `ct_wiki_page_update` ersetzt den Text einer Seite in Markdown, `ct_wiki_page_append_section` hängt einen Abschnitt an, beide nur mit der Version, die das Modell gelesen hat. Hat sich die Seite seither geändert, schreiben sie nichts. Seiten in HTML ändern sie nicht, und eine Seite löscht Ecclium nie. Was Ecclium dem Wiki hinzufügt, trägt die Kennzeichnung, siehe [Kennzeichnung im Wiki](#kennzeichnung-im-wiki). ChurchTools entfernt Leerraum an beiden Enden eines Texts, eine Seite, die Ecclium schreibt, endet deshalb ohne Zeilenumbruch.
- **Termine:** `ct_appointments_create` legt einen einzelnen Termin mit Beginn und Ende in einem Kalender an, ohne Serie und ohne Event. `ct_appointments_update` ändert Titel, Beschreibung, Beginn und Ende eines einzelnen Termins, aber keinen mit einer Serie, einer Adresse, einem Link, einem Bild, Anmeldungen oder einem verknüpften Event, einer Buchung oder einer Einladung, soweit das Dienstkonto sie sieht. Beginn und Ende verschiebt es nur bei einem Termin, den das Dienstkonto angelegt hat.
- **Buchungen:** `ct_bookings_create` fragt eine Buchung einer Ressource an. Die Verwalter der Ressource genehmigen sie in ChurchTools, und ChurchTools schickt ihnen dafür eine Mail mit Titel, Beschreibung und Zeit ([Sicherheit](../security.md#mails-aus-churchtools)). Ob eine Ressource eine Anfrage auch von selbst genehmigen kann, ist nicht geprüft. Geben Sie dem Schreibkonto deshalb nur Ressourcen, deren Anfragen ein Mensch genehmigt.
- **Gemeinsam:** Zeiten nehmen die Tools in UTC auf die volle Minute, einen Termin oder eine Buchung über ganze Tage nicht. Steht derselbe Termin schon im Kalender oder dieselbe Buchung schon bei der Ressource, schreibt Ecclium nichts. Jeder Text geht durch die ContentPolicy: Links, Bilder, HTML und Adressen von Websites lehnt sie ab ([Sicherheit](../security.md#was-ecclium-ins-wiki-schreibt)). Alle Felder und Grenzen stehen in der [Referenz der Tools](../tools.md).

### Der Reihe nach

1. **Schreibkonto.** Legen Sie ein eigenes Dienstkonto zum Schreiben an, mit Rechten nur für die Kategorien, Kalender und Ressourcen, in die Ecclium schreiben soll, und legen Sie sein Token in eine eigene Token-Datei wie unter [Token-Datei](#token-datei). Wir empfehlen dafür einen eigenen Eintrag im Client, etwa `ecclium-schreiben`, neben dem Eintrag `ecclium`, dessen Konto nichts schreiben darf ([Dienstkonto](dienstkonto.md#ein-eigenes-konto-zum-schreiben)).
2. **Nur lesen ausschalten.** Im Eintrag zum Schreiben setzen Sie `ECCLIUM_READ_ONLY` auf `false` und `ECCLIUM_TOOLSETS` auf `wiki`, `calendars` oder `wiki,calendars`, je nachdem, was Ecclium schreiben soll. Jeder Start warnt dann, dass Ecclium schreiben darf. Geben Sie dem Eintrag ein eigenes Subjekt in `ECCLIUM_STDIO_SUBJECT`, etwa `schreiben`, damit das Audit seine Aufrufe von denen des lesenden Eintrags trennt.
3. **Zustandsordner.** Schreiben braucht `ECCLIUM_STATE_DIR`, für die Audit-Datei, die Snapshots, die Freigabe-Warteschlange, die Zähler der Richtlinie und die Kill-Switches. Ohne ihn startet ein Server mit `ECCLIUM_READ_ONLY=false` nicht. Legen Sie ihn an wie unter [Audit-Datei](#audit-datei). Beide Einträge dürfen denselben Ordner nutzen, dann liegt das Audit an einem Ort.
4. **Ordner `stop`.** Darin liegen die Kill-Switches. Ecclium legt ihn nicht an, und ohne ihn startet ein Server mit `ECCLIUM_READ_ONLY=false` nicht, und `ecclium undo` und `ecclium queue` enden mit 78. Legen Sie ihn einmal an:

   ```sh
   (umask 077 && mkdir /pfad/zum/zustandsordner/stop)
   ```

   Wie Sie damit das Schreiben anhalten, steht unten unter «Schreiben sofort anhalten». Weder die Gruppe noch andere dürfen darin schreiben, sonst startet der Server ebenfalls nicht, weil sie einen Kill-Switch entfernen könnten. Einen anderen Ordner als `stop` im Zustandsordner nennen Sie mit `ECCLIUM_KILL_SWITCH_DIR`, als absoluten Pfad; dann sucht Ecclium die Kill-Switches nur dort ([Konfiguration](../configuration.md)).

5. **Ordner der Tagesschlüssel.** Legen Sie den Ordner für `ECCLIUM_KEYS_DIR` an und nehmen Sie ihn aus jeder Sicherung, siehe [Ordner der Tagesschlüssel](#ordner-der-tagesschlüssel). Ohne ihn startet ein Server mit `ECCLIUM_READ_ONLY=false` nicht.
6. **Schlüssel des Prüfcodes.** Nur mit `wiki`: Legen Sie die Datei für `ECCLIUM_MARKER_KEY_FILE` an und sichern Sie sie, siehe [Kennzeichnung im Wiki](#kennzeichnung-im-wiki).
7. **Richtlinie.** Legen Sie die Datei für `ECCLIUM_POLICY_FILE` an. Mit `wiki` ist `interactive.inquiriesTo` Pflicht, der Text nach «Rückfragen an» in der Kennzeichnung. Nennen Sie unter `interactive.targets` jedes Ziel, auf das Ecclium schreiben soll, mit Kennung und Namen und einer Obergrenze je Tag. Ohne Einträge darf ein bestätigter Schreibvorgang auf jedes Ziel, das das Dienstkonto schreiben darf. Ein Beispiel mit Platzhaltern:

   ```yaml
   schema: policy.v1
   interactive:
     inquiriesTo: 'Sekretariat, sekretariat@example.org'
     contacts:
       - sekretariat@example.org
     targets:
       - target: { kind: wiki_category, id: 12, name: Berichte }
         tools:
           - ct_wiki_page_create
           - ct_wiki_page_update
           - ct_wiki_page_append_section
         maxPerDay: 10
       - target: { kind: calendar, id: 4, name: Gemeindekalender }
         tools: [ct_appointments_create, ct_appointments_update]
         maxPerDay: 10
       - target: { kind: resource, id: 6, name: Saal }
         tools: [ct_bookings_create]
         maxPerDay: 5
   ```

   Die Kennungen zeigen `ct_wiki_categories_list`, `ct_calendars_list` und `ct_resources_list`. Weicht ein Name in ChurchTools ab, schreibt Ecclium nicht auf dieses Ziel, und der Schreibvorgang wartet auf Ihre Freigabe. Nach einigen Tagen schlägt `ecclium policy init --interactive` Einträge aus dem Audit vor. Alle Felder stehen unter [Richtlinie](../policy.md).

8. **Weg der Bestätigung.** `ECCLIUM_WRITE_CONFIRMATION` legt fest, wer einen Schreibvorgang bestätigt ([Sicherheit](../security.md#bestätigung-vor-dem-schreiben)):
   - `echo-allowed`, die Voreinstellung über stdio: Kann der Client nachfragen, zeigt er eine Rückfrage mit dem Unterschied. Kann er es nicht, bestätigt das Echo mit `ct_write_confirm` im Freigabedialog des Clients, was sich zurücknehmen lässt und niemanden benachrichtigt, also eine neue Seite, eine Änderung oder einen Abschnitt im Wiki und einen neuen Termin. Das Ändern eines Termins und eine Buchungsanfrage warten dann in der Freigabe-Warteschlange.
   - `elicitation-or-queue`: nur Rückfrage oder Freigabe-Warteschlange, nie das Echo.
   - `queue`: Jeder Schreibvorgang wartet auf Ihre Freigabe mit `ecclium queue approve`. Wählen Sie das, wenn sicher sein soll, dass ein Mensch jeden Schreibvorgang sieht, bevor er geschieht. Das gilt nur, solange der Client keine Befehle mit Ihren Ordnern und Ihrem Token ausführen kann ([Sicherheit](../security.md#bestätigung-vor-dem-schreiben)).

   Für eine geplante Aufgabe, vor der niemand sitzt, gibt es die [Dauerfreigabe](geplante-aufgaben.md) in der Richtlinie. Ein Unterschied über 120 Zeilen oder 12'000 Zeichen geht auf jedem Weg in die Freigabe-Warteschlange. Claude Code zeigte die Rückfrage im Oktober 2026 als Dialog, der Chat von Claude Desktop kündigte keine Rückfrage an und kennt damit nur das Echo und die Warteschlange ([Befunde zu Rückfragen](../research/mcp-sdk-und-elicitation.md)). Im November 2026 nutzte auch der Code-Tab von Claude Desktop die Einträge aus `claude_desktop_config.json` ohne Rückfrage. Führt Ihr Client Tools ohne Nachfrage aus, etwa in einem Modus «Auto», bestätigt er das Echo ohne Sie: Setzen Sie dann `elicitation-or-queue` oder `queue`.

9. **Zeitzone.** Setzen Sie `ECCLIUM_TIME_ZONE` auf die Zeitzone der ChurchTools-Installation, etwa `Europe/Zurich`. Dann zeigen Rückfrage, Freigabe-Warteschlange und Rücknahme die Zeiten in dieser Zone, und Ecclium lehnt einen Termin oder eine Buchung ab, deren Beginn und Ende beide auf Mitternacht fallen, weil ChurchTools sie womöglich als ganztägig speichert. Geprüft hat das keine Probe. Die Tools selbst nehmen Zeiten immer in UTC.
10. **Eintrag und Prüfung.** Der Eintrag zum Schreiben steht neben dem Eintrag `ecclium` unter `mcpServers`, für Claude Desktop so, die Platzhalter durch Ihre Adresse und Ihre Pfade ersetzt:

    ```json
    "ecclium-schreiben": {
      "command": "/pfad/zu/node",
      "args": ["/pfad/zum/checkout/packages/cli/dist/bin.js", "stdio"],
      "env": {
        "ECCLIUM_CHURCHTOOLS_URL": "https://example.church.tools",
        "ECCLIUM_CHURCHTOOLS_TOKEN_FILE": "/pfad/zur/token-datei-schreiben",
        "ECCLIUM_READ_ONLY": "false",
        "ECCLIUM_TOOLSETS": "wiki,calendars",
        "ECCLIUM_STDIO_SUBJECT": "schreiben",
        "ECCLIUM_STATE_DIR": "/pfad/zum/zustandsordner",
        "ECCLIUM_KEYS_DIR": "/pfad/zum/schluesselordner",
        "ECCLIUM_MARKER_KEY_FILE": "/pfad/zur/pruefcode-schluessel",
        "ECCLIUM_POLICY_FILE": "/pfad/zur/richtlinie.yaml",
        "ECCLIUM_TIME_ZONE": "Europe/Zurich"
      }
    }
    ```

    In Claude Code tragen Sie denselben Eintrag unter dem Namen `ecclium-schreiben` mit `claude mcp add-json` ein wie unter [Claude Code](#claude-code), mit `"type":"stdio"` vorne. Prüfen Sie vorher mit `config check` und denselben Variablen, wie unter [Konfiguration prüfen](#konfiguration-prüfen): Die Prüfung nennt die Warnung, dass Ecclium schreiben darf, sonst keine Probleme. Danach starten Sie den Client neu und prüfen mit `ct_whoami` im neuen Eintrag, dass er das Schreibkonto mit genau seinen Rechten zeigt.

Rufen Sie `ecclium undo` und `ecclium queue` mit den Variablen dieses Eintrags auf, mit demselben Subjekt, siehe [Rücknahme](#rücknahme) und [Freigabe-Warteschlange](#freigabe-warteschlange).

### Schreiben sofort anhalten

Eine leere Datei `writes-off` im Ordner `stop` des Zustandsordners oder, wenn Sie `ECCLIUM_KILL_SWITCH_DIR` gesetzt haben, im Ordner daraus hält jedes Schreiben an, ohne Neustart:

```sh
touch /pfad/zum/zustandsordner/stop/writes-off
```

Ecclium schaut vor jedem Planen und unmittelbar vor jedem Schreiben nach, ob die Datei da ist, ihr Inhalt zählt nicht. Ein angehaltener Schreibvorgang endet mit `policy_denied`, `ecclium undo` und `ecclium queue approve` enden mit 77, und Lesen geht weiter. Ist `stop` im Betrieb kein Ordner mehr, ein Link oder nicht zu lesen, gilt das Schreiben ebenfalls als angehalten. Fehlt er schon beim Start, startet der Server nicht. Mit `rm /pfad/zum/zustandsordner/stop/writes-off` geht es weiter.

Eine Datei `writes-off-standing` im selben Ordner hält nur die Dauerfreigaben an: Ecclium verlangt dann auch dort wieder eine Bestätigung ([Geplante Aufgabe in der Claude-App](geplante-aufgaben.md)).

Soll Ecclium dauerhaft nur lesen, setzen Sie im Eintrag zum Schreiben `ECCLIUM_READ_ONLY` auf `true` und lassen `ECCLIUM_STATE_DIR` und `ECCLIUM_KEYS_DIR` stehen, bis 31 Tage um sind: So löscht Ecclium Snapshots und Einträge der Freigabe-Warteschlange nach ihrer Frist und vernichtet ihre Tagesschlüssel. Entfernen Sie den Eintrag erst danach, oder löschen Sie den Ordner der Tagesschlüssel selbst ([Ordner der Tagesschlüssel](#ordner-der-tagesschlüssel)).

## Ordner der Tagesschlüssel

Sobald Ecclium schreibt, mit `ECCLIUM_READ_ONLY=false`, braucht es neben dem Zustandsordner einen zweiten Ordner, den `ECCLIUM_KEYS_DIR` nennt. Darin legt Ecclium je Tag einen zufälligen Schlüssel an, der den Schlüssel jedes Snapshots verschlüsselt, also des Stands vor einem Schreibvorgang, mit dem sich dieser mit `ecclium undo` zurücknehmen lässt, siehe [Rücknahme](#rücknahme). Nach 30 Tagen vernichtet es den Schlüssel eines Tages, und was er verschlüsselt hat, lässt sich nicht mehr lesen, auch nicht aus einer Sicherung ([Datenschutz](../privacy.md#tagesschlüssel), [ADR 0031](../adr/0031-persistenz-und-tagesschluessel.md)). Das wirkt nur, wenn der Ordner in keiner Sicherung liegt. Die gesicherten Stände selbst, die Snapshots, liegen verschlüsselt im Ordner `snapshots` des Zustandsordners ([Datenschutz](../privacy.md#snapshots)). Snapshots entstehen mit den Schreib-Tools des Wikis und mit jedem Schreibvorgang eines Termins oder einer Buchung. Von den Wegen der Bestätigung gibt es die Rückfrage im Client, das Echo mit `ct_write_confirm` und die Freigabe-Warteschlange, siehe [Freigabe-Warteschlange](#freigabe-warteschlange). Auch ihre Einträge verschlüsselt Ecclium mit Tagesschlüsseln, im Ordner `queue`, und vernichtet sie schon nach 14 Tagen.

Legen Sie den Ordner wie den Zustandsordner auf einer lokalen Platte an, als Ihr Benutzer, ausserhalb des Checkouts und neben dem Zustandsordner, nicht darin und nicht darüber. Ist er derselbe, liegt er im Zustandsordner oder enthält er ihn, startet Ecclium nicht. Der Befehl legt den Ordner mit den Rechten 700 an:

```sh
(umask 077 && mkdir -p /pfad/zum/schluesselordner)
```

Unter macOS nehmen Sie ihn danach aus Time Machine:

```sh
tmutil addexclusion /pfad/zum/schluesselordner
```

Erfasst ein anderes Backup den Ordner, nehmen Sie ihn dort ebenso heraus, und nehmen Sie keinen Ordner, den ein Dienst synchronisiert. Setzen Sie die Variable im Abschnitt `env` des Eintrags, der schreibt, neben den Zustandsordner, mit zwei Einträgen also in `ecclium-schreiben` (siehe «Schreiben einschalten»):

```json
"ECCLIUM_KEYS_DIR": "/pfad/zum/schluesselordner"
```

Ecclium legt darin die Ordner der Zwecke selbst an, `snapshot` und `queue`, mit den Rechten 700, und die Schlüssel mit 600. `ecclium config check` prüft den Ordner wie den Zustandsordner, mit höchstens 896 Bytes in UTF-8 statt 960, weil die Namen der Schlüssel darin länger sind, und zeigt seinen Pfad nur mit `--show-values`. Vernichtet wird nur, solange Ecclium mit der Variable läuft, auch nur lesend: Lassen Sie sie gesetzt, nachdem Sie das Schreiben abgeschaltet haben, bis 31 Tage um sind, oder löschen Sie den Ordner selbst. Ob lokale Snapshots von Time Machine den Ordner trotz Ausschluss enthalten, ist nicht geprüft. Wer den Rechner verwaltet, kann ihn ebenso lesen wie den Zustandsordner.

Wollen Sie keine Snapshots, setzen Sie `ECCLIUM_SNAPSHOTS` auf `off`. Dann hält Ecclium nichts fest, kein Schreibvorgang lässt sich zurücknehmen, und jeder Start mit `ECCLIUM_READ_ONLY=false` warnt. Den Schlüsselordner braucht Ecclium zum Schreiben trotzdem. Snapshots, die schon liegen, löscht es weiter nach ihrer Frist.

## Rücknahme

Ein Schreibvorgang des Kerns lässt sich zurücknehmen, solange sein Snapshot da ist, 30 Tage lang ([ADR 0031](../adr/0031-persistenz-und-tagesschluessel.md)). Seine Kennung nennt das Ergebnis des Schreib-Tools als `undoId`, und dieselbe steht in seiner Zeile im Audit als `eventId`. Rufen Sie den Befehl mit derselben Konfiguration auf wie den Server, mit `ECCLIUM_READ_ONLY=false`, Zustandsordner und Schlüsselordner:

```sh
env -i ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner ECCLIUM_KEYS_DIR=/pfad/zum/schluesselordner ECCLIUM_READ_ONLY=false /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js undo 11111111-2222-4333-8444-555555555555
```

Setzen Sie dazu jede weitere Variable, mit der der Server läuft, etwa `ECCLIUM_STDIO_SUBJECT` und `ECCLIUM_TIME_ZONE`. Mit zwei Einträgen nehmen Sie die Token-Datei und das Subjekt des Eintrags zum Schreiben, etwa `/pfad/zur/token-datei-schreiben` und `ECCLIUM_STDIO_SUBJECT=schreiben`, sonst fehlt dem Konto das Recht zum Schreiben.

Den Schreibvorgang eines Laufs einer Routine nehmen Sie nicht so zurück, sondern mit `ecclium undo --run <Lauf>` oder `ecclium undo --runner <Kennung>` und der Konfiguration des Runners, mit dem Konto der Routine ([Runner der Routinen](runner.md#rücknahme)). Mit der Konfiguration des Servers endet der Befehl dafür mit 64.

Nennt keine Zeile in den Audit-Dateien der letzten 45 Tage den Schreibvorgang, endet der Befehl mit 66 und nimmt nichts zurück: Er könnte zu einem Lauf gehören, dessen Zeile verloren ging. Wissen Sie, dass es ein Schreibvorgang des Servers war, rufen Sie den Befehl mit `--server` auf. Gehört er zu einem Lauf, nehmen Sie ihn in ChurchTools von Hand zurück.

- **Was er schreibt:** Bei einer geänderten oder ergänzten Seite den Text von vor dem Schreibvorgang, unverändert. Eine neue Seite löscht er nicht, ihr Text wird «Diese Seite hat Ecclium am <Datum> angelegt und am <Datum> zurückgenommen.», und ihr Titel bleibt. Bei einem geänderten Termin Titel, Beschreibung, Beginn und Ende von vor dem Schreibvorgang, Untertitel und Sichtbarkeit bleiben, wie sie sind. Einen neuen Termin und eine neue Buchungsanfrage löscht er, aber nur, solange sie so sind, wie Ecclium sie angelegt hat, eine Buchung mit demselben Status, und an einem Termin nichts hängt. Gibt es sie schon nicht mehr, ist nichts zu tun.
- **Was er zeigt:** den Unterschied Zeile für Zeile, nachdem er geschrieben hat, statt zu schreiben, wenn jemand die Seite geändert hat, und wenn nach dem Senden unklar ist, ob die Rücknahme ankam, mit `-` für Zeilen der Seite jetzt und `+` für Zeilen danach. Der Text einer Seite ist fremder Text: Steuerzeichen, Escape-Folgen, Zeichen für die Richtung des Texts, unsichtbare Zeichen und jedes Zeichen ausser ASCII, Umlauten, «ß» und «» ‹› zeigt er als `\u{…}`, einen Backslash als `\\` vor einem zweiten Backslash, vor `u`, vor einem Leerzeichen, vor einem Zeichen, das als `\u{…}` erscheint, und am Ende des Texts, damit eine Seite Ihr Terminal nicht steuern kann.
- **Von Hand geändert:** Hat jemand die Seite oder den Termin seit dem Schreibvorgang geändert, schreibt er nichts, zeigt, was die Rücknahme ändern würde, und endet mit 65. Bei einer Seite zählt dafür ihr Text: Steht er noch genau so, wie der Schreibvorgang ihn liess, nimmt der Befehl ihn auch in einer höheren Version zurück, etwa nachdem er einen späteren Schreibvorgang auf derselben Seite zurückgenommen hat. Mehrere Schreibvorgänge auf derselben Seite nehmen Sie deshalb den neuesten zuerst zurück. Mit `--overwrite` schreibt er trotzdem, bei einem Termin aber nur, wo auch ein Schreib-Tool ihn ändern dürfte: Würde das einen Termin verschieben, den das Dienstkonto nicht angelegt hat, endet er mit 77. Einen neuen Termin oder eine Buchungsanfrage, die jemand seither geändert oder genehmigt hat, löscht er nie, auch nicht mit `--overwrite`.
- **Selbst zurücknehmbar:** Jede Rücknahme steht im Audit als Zeile vom Typ `undo`, deren Feld `undoes` den zurückgenommenen Schreibvorgang nennt. Eine Rücknahme, die zurückschreibt, hält den Stand davor in einem eigenen Snapshot fest, und der Befehl nennt am Ende ihre Kennung, damit Sie auch sie zurücknehmen können. Ein Löschen lässt sich nicht zurücknehmen: Wieder anlegen hiesse eine neue Kennung, und eine neue Buchungsanfrage schickte den Verwaltern der Ressource wieder eine Mail. Legen Sie einen Eintrag dann in ChurchTools neu an.
- **Was gilt:** Kill-Switches, die Rechte des Dienstkontos, die Uhr und das Lesen des Ziels vor und nach dem Schreiben gelten wie für jeden Schreibvorgang. Ob eine Buchung gelöscht ist, zeigt nur die Liste ihrer Tage, weil ChurchTools beim Lesen einer gelöschten Buchung mit einem Fehler antwortet. Die Richtlinie gilt nicht, und eine Rücknahme zählt nicht gegen ihre Obergrenzen, weil Sie sie selbst auslösen, nicht das Modell.
- **Exit-Codes:** 0 zurückgenommen oder nichts zu tun; 64 falscher Aufruf; 65 von Hand geändert, dazwischen geändert, vorher leer oder von ChurchTools abgewiesen; 66 kein Snapshot, Snapshots aus, eine neue Seite, ein neuer Termin oder eine Buchung ohne Kennung, eine Seite oder ein geänderter Termin, die es nicht mehr gibt, oder eine Buchung, die sich nicht lesen lässt und die die Liste ihrer Tage nicht nennt; 69 ChurchTools nicht erreicht oder Ausgang unklar; 70 interner Fehler; 74 die Audit-Datei kann die Zeile nicht aufnehmen, der Snapshot der Rücknahme liess sich nicht festhalten, oder die Zeile einer Rücknahme, die womöglich geschrieben hat, kam nicht in die Audit-Datei; 77 Schreiben aus, ausgeschaltet oder gesperrt, ein Recht fehlt, das Token wird abgewiesen, keine Markdown-Seite, ein Termin mit Teilen wie einer Serie oder einem verknüpften Event, einer über ganze Tage, ein fremder, den die Rücknahme verschöbe, oder die Uhr weicht ab; 78 Konfiguration oder ein Ordner, der sich nicht nutzen lässt.

Wie jedes Schreiben verlangt der Befehl den Ordner der Kill-Switches, `stop` im Zustandsordner oder den aus `ECCLIUM_KILL_SWITCH_DIR`, den Ecclium nicht selbst anlegt: Ohne ihn endet der Befehl mit 78, mit einer Datei `writes-off` darin mit 77. Legen Sie ihn einmal an, mit `(umask 077 && mkdir /pfad/zum/zustandsordner/stop)`, und schalten Sie das Schreiben mit einer leeren Datei `writes-off` darin aus. War eine Seite vor dem Schreibvorgang leer, nimmt der Befehl ihn nicht zurück, weil Ecclium keine leere Seite schreibt.

Die Kennung prüft der Befehl, bevor er eine Datei liest, und nennt sie in keiner Meldung. Zurücknehmen lassen sich Schreibvorgänge der Schreib-Tools des Wikis, von Terminen und von Buchungen. Gibt es zu einer Kennung keinen Snapshot, endet der Befehl mit 66.

## Freigabe-Warteschlange

Kann niemand einen Schreibvorgang im Client bestätigen, oder schickt ihn die Richtlinie zu Ihnen, schreibt Ecclium nicht, sondern legt ihn verschlüsselt in die Freigabe-Warteschlange ([ADR 0031](../adr/0031-persistenz-und-tagesschluessel.md), [Datenschutz](../privacy.md#freigabe-warteschlange)). Das geschieht, wenn der Client nicht nachfragen kann und das Echo den Schreibvorgang nicht bestätigt, wenn der Unterschied für eine Rückfrage zu lang ist, mit `ECCLIUM_WRITE_CONFIRMATION=queue`, für eine Art Schreibvorgang, die nur der Betreiber bestätigen darf, und wenn die Richtlinie für das Ziel keinen Eintrag hat, ein Name abweicht, die Obergrenze des Tages erreicht ist oder sich der Zähler nicht lesen lässt ([Richtlinie](../policy.md)). Das Ergebnis des Schreib-Tools nennt dann `state: queued` und die Kennung des Eintrags als `queueId`, dieselbe wie die `eventId` der Zeile des Aufrufs im Audit. Rufen Sie die Befehle mit derselben Konfiguration auf wie den Server, mit Zustandsordner und Schlüsselordner:

```sh
env -i ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei ECCLIUM_STATE_DIR=/pfad/zum/zustandsordner ECCLIUM_KEYS_DIR=/pfad/zum/schluesselordner ECCLIUM_READ_ONLY=false /pfad/zu/node /pfad/zum/checkout/packages/cli/dist/bin.js queue list
```

- **`queue list`** zeigt jeden Eintrag mit Kennung, Zeit, Zusammenfassung und dem Grund, aus dem er wartet, dazu freigegebene, abgewiesene, verfallene und solche, die sich nicht öffnen lassen.
- **`queue show <Kennung>`** zeigt den ganzen Unterschied zum Stand beim Einreihen, Zeile für Zeile, bei einer neuen Seite ihren ganzen Titel, und den Prüfwert, den `approve` verlangt.
- **`queue approve <Kennung> --confirm <Prüfwert>`** gibt einen Eintrag frei und schreibt sofort, wie `ecclium undo` ([ADR 0029](../adr/0029-write-guard.md)). Der Befehl schreibt nur, wenn Sie ihn selbst in einem Terminal aufrufen, und nur mit dem Prüfwert, den `queue show` für diesen Eintrag zeigt. Ohne Terminal oder ohne Prüfwert in der richtigen Form endet er mit 64, bevor er eine Datei liest, mit dem Prüfwert eines anderen Eintrags mit 65, und beide Male entscheidet er nichts. Ecclium plant den Schreibvorgang auf dem Stand des Ziels von jetzt neu und schreibt nur, wenn dabei derselbe Plan und dieselbe Zusammenfassung herauskommen wie beim Einreihen. Der Befehl zeigt die Zusammenfassung, den Unterschied zum Stand unmittelbar vor dem Schreiben, die neue Version und die Kennung, mit der `ecclium undo` den Schreibvorgang zurücknimmt. Den Inhalt des Eintrags vernichtet Ecclium mit dem Entscheid, und eine Zeile vom Typ `approval` hält den Schreibvorgang im Audit fest. Was der Befehl schreibt, sehen Sie vorher mit `queue show`. Einen Eintrag aus einem Lauf einer Routine gibt der Befehl nur mit `--runner` und der Konfiguration des Runners frei, mit dem Konto, das die Richtlinie für die Routine nennt, wie der Lauf selbst, nie mit dem Token des Servers ([Runner der Routinen](runner.md#befehle-für-betreiber)). Mit der Konfiguration des Servers endet `approve` für einen solchen Eintrag mit 64; ansehen und abweisen lässt er sich auch so.
- **`queue reject <Kennung>`** weist einen Eintrag ab: Ecclium vernichtet seinen Inhalt sofort, behält nur einen Vermerk ohne Inhalt und schreibt eine Zeile vom Typ `approval` ins Audit. In ChurchTools ändert sich nichts.
- **Was eine Freigabe ersetzt:** Sie ersetzt, wofür die Richtlinie den Schreibvorgang zu Ihnen schickte: einen fehlenden Eintrag, einen anderen Namen oder die erreichte Obergrenze. Der Schreibvorgang zählt trotzdem gegen die Obergrenze, ohne dass sie ihn sperrt. Kill-Switches, `ECCLIUM_READ_ONLY`, die Rechte des Dienstkontos, die ContentPolicy, die Version des Ziels und die Uhr gelten wieder.
- **Geändertes Ziel:** Hat sich das Ziel seit dem Einreihen geändert, oder sagt die Zusammenfassung von jetzt etwas anderes, etwa einen anderen Titel der Seite, einen öffentlichen Kalender oder eine weitere Buchung zur selben Zeit, schreibt `approve` nichts, entscheidet nichts, zeigt die Zusammenfassung von jetzt und endet mit 65. Freigeben lässt sich der Eintrag dann nicht mehr, weisen Sie ihn mit `queue reject` ab und lassen Sie den Schreibvorgang neu planen. Jede andere Meldung, die nicht geschrieben hat, sagt, ob der Eintrag weiter wartet oder die Freigabe verbraucht ist.
- **Einmal entschieden:** Über einen Eintrag entscheidet nur der erste Befehl, auch wenn zwei gleichzeitig laufen. Ecclium zählt jeden Entscheid dafür im Ordner `quota` ([Datenschutz](../privacy.md#zähler-des-lesebudgets)). Endet ein Befehl zwischen dem Zählen und dem Vermerk, zeigt `queue list` den Eintrag als «schon entschieden, ohne Vermerk», und er lässt sich nicht mehr entscheiden. Hat der Befehl seine Zeile noch geschrieben, zeigt `ecclium audit show` den Ausgang, sonst steht keine Zeile im Audit. Antwortet der Zähler nicht rechtzeitig, entscheidet der Befehl nicht und sagt, dass offen ist, ob gezählt wurde: Ob sich der Eintrag noch entscheiden lässt, zeigt dann `queue list`.
- **Was er zeigt:** Zusammenfassung und Unterschied sind fremder Text, aus ChurchTools und vom Modell. Jedes Zeichen, das Ihr Terminal steuern könnte, zeigt der Befehl als `\u{…}` wie bei der Rücknahme. Was der Kern beim Einreihen schon sichtbar gemacht hat, zeigt er mit jedem Backslash doppelt, den Unterschied nach einer Freigabe wie die Rücknahme.
- **Frist und Obergrenze:** Ein Eintrag gilt seinen Tag und die 14 Tage danach, dann verfällt er, und Ecclium löscht ihn mit seinem Tagesschlüssel beim Start oder Wechsel des UTC-Tages. Für einen Mandanten warten höchstens 100 Einträge und davon höchstens 20 desselben Akteurs, auch solche, die sich nicht öffnen lassen, bis sie verfallen. Über stdio ist das ein Akteur je Installation, im Runner einer je Routine. Ein weiterer Schreibvorgang wird dann weder geschrieben noch eingereiht.
- **Exit-Codes:** 0 erledigt, auch `show` eines entschiedenen Eintrags; 64 falscher Aufruf, auch eine Freigabe ohne Terminal oder ohne Prüfwert in der richtigen Form; 65 ein Entscheid über einen schon entschiedenen Eintrag, ein Prüfwert eines anderen Eintrags, ein Ziel oder eine Zusammenfassung, die sich seit dem Einreihen oder während der Freigabe geändert haben, oder ein Text, den die ContentPolicy oder ChurchTools abweist; 66 kein Eintrag unter der Kennung, er ist verfallen, oder das Ziel einer Freigabe gibt es in ChurchTools nicht mehr, dann wartet der Eintrag weiter; 69 ChurchTools nicht erreicht oder der Ausgang eines Schreibvorgangs unklar; 70 interner Fehler; 74 die Audit-Datei kann die Zeile nicht aufnehmen, der Stand vor dem Schreiben liess sich nicht festhalten, oder die Zeile eines festgehaltenen Entscheids kam nicht hinein; 77 der Aufruf wurde abgewiesen, etwa weil der Server nur liest, das Schreiben ausgeschaltet ist, ein Recht fehlt oder die Uhr abweicht; 78 Konfiguration, ein fehlender Ordner, ein Ordner `queue` oder `quota`, der sich nicht nutzen lässt, eine Audit-Datei, die sich nicht öffnen lässt, oder mit `--runner` für einen Eintrag aus einem Lauf eine Token-Datei seines Kontos, die fehlt oder die Ecclium abweist, oder eine Routine, für die die Richtlinie kein Konto mehr nennt. 64 gilt auch für einen Eintrag aus einem Lauf ohne `--runner` und mit `--runner` für einen, der aus keinem Lauf stammt.

Mit zwei Einträgen nehmen Sie auch hier die Token-Datei und das Subjekt des Eintrags zum Schreiben. Den Ordner `queue` im Zustandsordner legt der Start eines Servers an, der schreibt. `approve` verlangt `ECCLIUM_READ_ONLY=false`. Mit diesem Wert verlangt jeder der vier Befehle den Ordner der Kill-Switches, sonst endet er mit 78. Die Kennung prüft der Befehl, bevor er eine Datei liest, und nennt sie in keiner Meldung. Nur `approve` fragt ChurchTools an. Kann der Client Befehle ausführen, kann er auch `approve` aufrufen; was dann hilft, steht in [Sicherheit](../security.md#bestätigung-vor-dem-schreiben). Einträge entstehen mit jedem Schreib-Tool. Kann der Client nicht nachfragen, kommen das Ändern eines Termins und eine Buchungsanfrage immer hierher, weil das Echo sie nicht bestätigt.

## Kennzeichnung im Wiki

Jede Seite und jeder Abschnitt, die Ecclium dem Wiki hinzufügt, endet mit einer Zeile mit festem Wortlaut, etwa «Automatisch erstellt am 05.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.» Am Prüfcode erkennt Ecclium seine eigenen Abschnitte, damit es denselben Abschnitt am selben Tag nicht zweimal anhängt. Ein Abschnitt, dessen Code nicht mehr zu seinem Inhalt passt, gilt als von Hand geändert, und Ecclium ersetzt ihn nie ([ADR 0032](../adr/0032-richtlinie-und-pruefcode.md)). Eine Änderung an bestehendem Text bekommt keine Zeile, Termine und Buchungen auch nicht.

Mit `ECCLIUM_READ_ONLY=false` und dem Toolset `wiki` startet Ecclium nur mit zwei Angaben. Die erste ist der Schlüssel des Prüfcodes, eine Datei wie die Schlüsseldatei der Pseudonyme, aber mit einem eigenen Schlüssel:

```sh
(umask 077 && openssl rand -hex 32 > /pfad/zur/pruefcode-schluessel)
```

Nennen Sie die Datei in `ECCLIUM_MARKER_KEY_FILE` und sichern Sie sie. Ein neuer Schlüssel macht jede bisherige Kennzeichnung ungültig, dann hält Ecclium jeden seiner Abschnitte für von Hand geändert. Steht in der Datei derselbe Schlüssel wie für die Pseudonyme, startet Ecclium nicht.

Die zweite ist der Text nach «Rückfragen an», in der Richtlinie, die `ECCLIUM_POLICY_FILE` nennt ([Richtlinie](../policy.md)):

```yaml
schema: policy.v1
interactive:
  inquiriesTo: 'Sekretariat, sekretariat@example.org'
  contacts:
    - sekretariat@example.org
```

Der Text ist eine Zeile Klartext von höchstens 200 Zeichen, ohne Links und ohne Adressen von Websites. Eine E-Mail-Adresse oder Telefonnummer darin muss auch unter `contacts` stehen. Nennen Sie eine Stelle statt einer Person, wenn Sie keinen Namen im Wiki wollen ([Datenschutz](../privacy.md#kennzeichnung-im-wiki)).

## Wiki

`ct_wiki_categories_list` nennt die Kategorien des Wikis, die das Dienstkonto sehen darf, `ct_wiki_pages_list` die Seiten einer Kategorie mit Titel, Version und dem Zeitpunkt der letzten Änderung, aber ohne Text, beide 25 je Aufruf mit weiteren Seiten. `ct_wiki_page_get` liest eine Seite und gibt einen langen Text in Teilen von höchstens 16'000 Bytes, geschnitten an einem Zeilenumbruch, wo eine Zeile hineinpasst, sonst zwischen zwei Zeichen. Den Text maskiert Ecclium nicht, auch keine E-Mail-Adressen oder Telefonnummern darin ([ADR 0026](../adr/0026-klassifizierte-ausgabeschemas.md)). `ct_wiki_search` sucht Seiten nach einem Begriff, in allen Kategorien, die das Konto sehen darf, oder in einer, und gibt die ersten 20 Treffer in der Folge von ChurchTools mit GUID, Kategorie, Titel und einem Ausschnitt des Texts. Weitere Seiten gibt es nicht. Gibt es mehr Treffer, sagt das Ergebnis, Sie sollen genauer oder in einer Kategorie suchen. Nennt ChurchTools eine Seite in einer anderen Form als mit ihrer GUID, steht dort `null`. Namen, Titel, Ausschnitte und Text stehen im Datenumschlag, Personen aus den Metadaten der Antworten von ChurchTools gibt keines der vier Tools weiter. Sie brauchen keinen Zustandsordner. Schalten Sie sie mit `ECCLIUM_TOOLSETS=wiki` ein, die Rechte des Dienstkontos stehen unter [Dienstkonto](dienstkonto.md#rechte).

## Dokumentation

Die sechs Tools des Toolsets `docs` schlagen in der Dokumentation von ChurchTools nach, die mit Ecclium ausgeliefert wird: den Operationen der API aus dem OpenAPI-Dokument, den Rechten und den frei zugänglichen deutschen Hilfeseiten der ChurchTools Academy ([ADR 0027](../adr/0027-inhalte-des-doku-index.md), [ADR 0066](../adr/0066-doku-index.md)). Sie lesen nichts aus ChurchTools und von keiner anderen Adresse, brauchen kein Recht und keinen Zustandsordner und zählen nicht gegen das Lesebudget.

- `ct_docs_search_api` sucht Operationen über englische Wörter, `ct_docs_get_operation` liest eine Operation über ihre `operationId` oder über Methode und Pfad, etwa `GET /api/groups/12/members`, mit Parametern, Anfrage, Antworten und den Rechten, die sie verlangt. Die Rechte stehen nur, wo das Projekt sie mit einem Beleg zugeordnet hat: einem Befund mit der Version von ChurchTools, an der er gefunden wurde, der Beschreibung der Operation im OpenAPI-Dokument oder einer Hilfeseite neben einem der beiden.
- `ct_docs_search_rights` sucht Rechte über Modul, Namen oder deutsche Bezeichnung, `ct_docs_get_right` liest ein Recht mit Bezeichnung, erklärenden Hilfeseiten und den Operationen, die es verlangen.
- `ct_docs_search_academy` sucht Hilfeseiten, `ct_docs_read_academy` liest eine mit Titel und Link, eine lange in Teilen von höchstens 16'000 Bytes.

So schalten Sie sie ein: Setzen Sie `ECCLIUM_TOOLSETS` auf `docs`. Jedes Ergebnis nennt seine Quelle mit Abrufdatum, beim OpenAPI-Dokument mit Lizenz CC BY 4.0, bei der Academy mit Link. Texte aus der Dokumentation stehen im Datenumschlag, weil sie aus dem Netz kommen. Mit `docs` oder `api` liest der Start den Index einmal, das dauert etwa eine Sekunde und braucht einige Dutzend MiB Speicher. Ohne beide liest er ihn nicht. Fehlt der Index oder ist er beschädigt, bricht der Start mit einer Meldung und 70 ab. Installieren Sie Ecclium dann neu, im Quellcode mit `pnpm build`, oder nehmen Sie `docs` und `api` aus `ECCLIUM_TOOLSETS`.

## Lesender Zugriff auf die API

Für alles, was kein eigenes Tool hat, ruft `ct_api_execute_read` eine lesende Operation der API von ChurchTools auf, die Ecclium freigibt, und gibt die ganze Antwort weiter ([ADR 0067](../adr/0067-generischer-lesezugriff.md)). `ct_api_search_actions` sucht diese Operationen in der Dokumentation, die mit Ecclium ausgeliefert wird, und nennt je Operation Pfad, Parameter, Sensibilität und die Rechte, die das Projekt ihr mit Beleg zugeordnet hat. Die Suche fragt ChurchTools nicht.

- Freigegeben sind nur Operationen mit `GET`, jede von Hand eingestuft: die Bereiche, für die Ecclium Tools hat, und die Rechte, mit ihren Stammdaten wie Gruppentypen und Rollen. Nie erreichbar sind Operationen mit Tokens oder Geheimnissen, Dateien, Finanzen, Protokollen, Exporten und Einstellungen, ebenso Seelsorge und Gesundheit, Kommunikation zwischen Personen, übergreifende Stammdaten und die Liste der Geburtstage. Ecclium weist sie ab, bevor es ChurchTools fragt.
- Den Pfad baut Ecclium nur aus der Vorlage der Operation, mit geprüften Werten, und es sendet nur Parameter, die die Operation kennt. Eine Adresse, eine Kopfzeile oder ein anderer Host aus einer Eingabe gelangt nicht in die Anfrage.
- Die Antwort geht als JSON-Text im Datenumschlag hinaus. Ecclium verbirgt Felder mit einem Geheimnis, etwa den Abo-Link eines Kalenders, ganz und maskiert E-Mail-Adressen, Telefonnummern und Geburtsdaten. Adressen, Angaben zur Konfession, Notizen und alle anderen Felder gehen unmaskiert hinaus, soweit das Dienstkonto sie sehen darf. Die Einteilungen eines Events (`eventServices`) und die Verantwortlichen im Ablauf (`responsible`) verbirgt Ecclium ganz, ausser mit `ECCLIUM_ASSIGNMENT_NAMES=all`, weil ChurchTools darin auch Personen nennt, die das Konto sonst nicht sehen darf. Die Listen möglicher Personen eines Dienstes bleiben lesbar, ihre Abwesenheiten mit Grund und Kommentar (`absences`) verbirgt Ecclium ganz, ausser mit `ECCLIUM_ABSENCE_DETAILS=shown`. Die eigentliche Grenze sind die Rechte des Dienstkontos.
- Eine Antwort wird nie gekürzt. Passt sie nicht in ein Ergebnis, etwa 20 bis 30 KiB JSON, endet der Aufruf mit einem Hinweis, weniger Einträge mit `limit` oder einem Filter zu holen.
- Lehnt ChurchTools eine Operation ab, nennt der Fehler die Rechte, die das Projekt ihr zugeordnet hat. Hat sie keine Zuordnung, verweist er auf `ct_api_search_actions`.

So schalten Sie sie ein: Setzen Sie `ECCLIUM_TOOLSETS` auf `api` oder nehmen Sie `api` in die Liste auf, und setzen Sie `ECCLIUM_STATE_DIR` auf einen Ordner nach «Audit-Datei». `ct_api_execute_read` behandelt Ecclium wie die Tools für Personen: Sein Ergebnis geht nur mit seiner Zeile in der Audit-Datei hinaus, jeder Aufruf zählt gegen das Lesebudget, und es läuft nie unbeaufsichtigt. Ohne den Ordner meldet `config check` ein Problem, und der Start bricht mit 78 ab. Unter Windows gibt es über stdio kein Toolset `api`. Bei jedem Start meldet Ecclium auf stderr, dass `api` eingeschaltet ist und was unmaskiert bleibt. Wie `docs` liest der Start dafür den Index der Dokumentation und bricht ohne ihn mit 70 ab. Schalten Sie `api` nur für eine Instanz ein, deren Daten der KI-Assistent im Rahmen der Rechte des Dienstkontos sehen darf.

## Songs

`ct_songs_search` sucht Songs nach einem Begriff, 10 je Aufruf mit weiteren Seiten, je mit Kennung, Name, Kategorie, Autor, Copyright, CCLI-Nummer und den ersten 3 Arrangements mit Kennung, Name, Tonart und ob es das Standard-Arrangement ist, das Standard-Arrangement zuerst. `ct_songs_get` liest einen Song über seine Kennung mit bis zu 20 Arrangements. Hat ein Song mehr, sagt das Ergebnis es. Texte, Akkorde, Noten, Dateien und Links eines Songs gibt keines der beiden Tools weiter.

So schalten Sie sie ein: Setzen Sie `ECCLIUM_TOOLSETS` auf `songs`. Songs nennen keine Personen von ChurchTools. Die Tools brauchen keinen Zustandsordner und zählen nicht gegen das Lesebudget. Name, Kategorie, Autor, Copyright, CCLI-Nummer und die Angaben der Arrangements stehen im Datenumschlag. Die Rechte des Dienstkontos stehen unter [Dienstkonto](dienstkonto.md#rechte).

- Eine leere Suche kann auch heissen, dass dem Konto das Recht für eine Kategorie fehlt, das Ergebnis sagt das. Einen Song einer Kategorie ohne Recht lehnt ChurchTools ab, und das Ergebnis nennt das Recht.
- Ein Name, ein Autor, ein Copyright oder eine CCLI-Nummer über 255 Zeichen, eine Tonart über 32 Zeichen und mehr als 100 Arrangements eines Songs beenden den Aufruf mit einem Fehler.

## Events und Dienste

`ct_events_list` nennt die Events zwischen zwei Tagen, höchstens 31 Tage einschliesslich beider Enden, je mit Kennung, Name, Beginn, Ende, ob es abgesagt ist, und dem Kalender, 25 je Aufruf, das früheste zuerst. `ct_events_get` liest ein Event mit Notiz und Beschreibung, `ct_events_get_agenda` seinen Ablauf, 10 Punkte je Aufruf, je mit Position, Art, Titel, Beginn, Dauer in Sekunden, Notiz und Lied. `ct_services_list` nennt die Dienste mit ihrer Dienstgruppe und ob sie die Namen der Eingeteilten verbergen, 25 je Aufruf. `ct_services_get_assignments` nennt, wer in die Dienste eines Events eingeteilt ist, 25 je Aufruf, je mit der Kennung des Platzes, Dienst, ob die Einteilung angenommen und zugesagt ist, und der Person mit Kennung und Namen.

So schalten Sie sie ein: Setzen Sie `ECCLIUM_TOOLSETS` auf `events` und `ECCLIUM_STATE_DIR` auf einen Ordner nach «Audit-Datei». Die Einteilungen nennen Personen. Deshalb gibt Ecclium ihr Ergebnis wie bei den Tools für Personen nur heraus, wenn seine Zeile in der Audit-Datei steht, und jeder Aufruf zählt gegen das Lesebudget, siehe «Personen und Gruppen». Ohne den Ordner meldet `config check` ein Problem, und der Start bricht mit 78 ab. Unter Windows gibt es über stdio kein Toolset `events`. Bei jedem Start meldet Ecclium auf stderr, dass das Toolset `events` eingeschaltet ist. Die Rechte des Dienstkontos stehen unter [Dienstkonto](dienstkonto.md#rechte).

- Beginn und Ende stehen in UTC, wie ChurchTools sie liefert, mit «T» und `Z`. Die Tage für `ct_events_list` geben Sie als `JJJJ-MM-TT` an.
- `ct_events_list` fragt ChurchTools nach höchstens 51 Events und gibt davon die 50 frühesten weiter, auf zwei Seiten. Gibt es mehr, sagt ein Hinweis, dass Sie weniger Tage wählen sollen. Für die Einteilungen fragt Ecclium ChurchTools nach dem Event, den Diensten und danach, welche der eingeteilten Personen das Dienstkonto sehen darf, je Seite neu, und jede Seite zählt gegen das Lesebudget. Ob ChurchTools die Liste selbst kürzt, ist nicht geprüft.
- Einteilungen gibt nur `ct_services_get_assignments` weiter, `ct_events_get` nie. Bei einem Dienst, der die Namen verbirgt, bei einem Dienst, der in der Liste der Dienste fehlt, und wenn ChurchTools keine Kennung der Person ab 1 oder keinen Nachnamen liefert, steht statt der Person `null`, und das Ergebnis sagt das. Dasselbe gilt für eine Person, die das Dienstkonto nicht sehen darf, ausser mit `ECCLIUM_ASSIGNMENT_NAMES=all`; der Start warnt dann. Die anfragende Person einer Einteilung liest Ecclium nie.
- Wer für einen Punkt des Ablaufs verantwortlich ist und die Notizen der Dienstgruppen dazu liest Ecclium nicht.
- Namen von Events, Kalendern, Diensten, Dienstgruppen, Punkten und Liedern, Notizen und Beschreibungen stehen im Datenumschlag, Namen von Personen nicht, wie bei den Tools für Personen.
- Ein leeres Ergebnis kann auch heissen, dass dem Konto das Recht fehlt. Das Ergebnis sagt das und nennt das Recht. Eine verweigerte Anfrage nennt das Recht, eine unbekannte Kennung den Weg zur Kennung über `ct_events_list`. Ein Event ohne Ablauf meldet `ct_events_get_agenda` vermutlich wie eine unbekannte Kennung, geprüft ist das nicht.
- Eine Notiz eines Punkts über 1000 Zeichen, eine Notiz eines Events über 2000 und eine Beschreibung über 7000 Zeichen beenden den Aufruf mit einem Fehler. Volle Seiten mit sehr langen Namen ausserhalb von ASCII können ein Ergebnis über 64 KiB bringen, der Aufruf endet dann ebenfalls mit einem Fehler.

## Kalender und Ressourcen

`ct_calendars_list` nennt die Kalender, die das Dienstkonto sehen darf, je mit Kennung, Name und ob er öffentlich oder privat ist, 25 je Aufruf. `ct_appointments_list` nennt die Termine von bis zu 10 Kalendern zwischen zwei Tagen, höchstens 31 Tage einschliesslich beider Enden, je mit Kennung, Kalender, Titel, Untertitel, ob er ganze Tage dauert, dem Namen des Orts, Beginn und Ende, 25 je Aufruf, der früheste zuerst. Jeder Tag einer Serie ist ein eigener Eintrag mit der Kennung der Serie. `ct_appointments_get` liest einen Termin über die Kennungen seines Kalenders und von ihm selbst, mit Beschreibung, Link und seinen 25 frühesten Daten. `ct_resources_list` nennt die Ressourcen, etwa Räume, mit ihrem Typ, 25 je Aufruf, und `ct_bookings_list` die Buchungen von bis zu 10 Ressourcen zwischen zwei Tagen, je mit Kennung, Titel, Ressource, Stand, Termin, Beginn und Ende, 25 je Aufruf.

So schalten Sie sie ein: Setzen Sie `ECCLIUM_TOOLSETS` auf `calendars`. Keines der fünf Tools nennt Personen in einem eigenen Feld. Sie brauchen keinen Zustandsordner und zählen nicht gegen das Lesebudget. Die Rechte des Dienstkontos stehen unter [Dienstkonto](dienstkonto.md#rechte).

- Termine und Buchungen fragt ein Tool nur mit den Kennungen der Kalender oder Ressourcen ab. Sie kommen aus `ct_calendars_list` und `ct_resources_list`.
- Beginn und Ende stehen in UTC, wie ChurchTools sie liefert, mit «T» und `Z`. Einen Termin oder eine Buchung über ganze Tage geben die Listen mit Beginn und Ende als Tag allein weiter, `JJJJ-MM-TT`, wie ChurchTools ihn liefert. Die Daten eines einzelnen Termins tragen eine Uhrzeit. Die Tage für die Listen geben Sie als `JJJJ-MM-TT` an.
- ChurchTools nimmt für Termine und Buchungen keine Grenze an. Ecclium liest höchstens 1000 Einträge einer Antwort und gibt davon die 50 frühesten weiter, auf zwei Seiten. Gibt es mehr, sagt ein Hinweis, dass Sie weniger Tage oder weniger Kalender oder Ressourcen wählen sollen. Mehr als 1000 Einträge beenden den Aufruf mit einem Fehler, der um weniger Tage, Kalender oder Ressourcen bittet.
- Vom Ort eines Termins liest Ecclium nur den Namen, nie Strasse, Postleitzahl, Ort oder Koordinaten. Den Link eines Kalenders zum Abonnieren und die Person, die eine Buchung beantwortet hat, liest es nie.
- Den Stand einer Buchung gibt Ecclium als Zahl weiter, wie ChurchTools sie liefert. Was die Zahlen bedeuten, nennt es nicht.
- Titel, Untertitel, Namen, Orte, Beschreibungen und Links stehen im Datenumschlag.
- Eine leere Liste der Kalender oder Ressourcen kann auch heissen, dass dem Konto das Recht fehlt, das Ergebnis sagt das. Termine und Buchungen eines Kalenders oder einer Ressource ohne Recht lehnt ChurchTools ab, und das Ergebnis nennt das Recht. Ob ChurchTools aus einer Liste mit mehreren Kennungen die ohne Recht stillschweigend weglässt, ist nicht geprüft, das Ergebnis sagt das bei einer leeren Liste. Einen Termin eines Kalenders oder eine Buchung einer Ressource, nach dem nicht gefragt war, weist Ecclium mit einem Fehler ab.
- Eine Beschreibung über 7000 und ein Link über 1000 Zeichen beenden den Aufruf mit einem Fehler. Volle Seiten mit sehr langen Namen ausserhalb von ASCII können ein Ergebnis über 64 KiB bringen, der Aufruf endet dann ebenfalls mit einem Fehler.

## Personen und Gruppen

`ct_persons_search` sucht Personen, `ct_groups_search` Gruppen nach ihrem Namen. Beide lesen nur und geben je Treffer nur die Kennung und den Namen weiter, höchstens 50 Treffer je Aufruf, ohne weitere Seiten. Gibt es mehr, sagt das Ergebnis es. Über die Kennung lesen vier weitere Tools eine Person, die Gruppen einer Person, eine Gruppe und ihre Mitglieder, siehe «Lesen über die Kennung». Personen und Gruppen einer Gemeinde lassen auf die Religionszugehörigkeit schliessen. Deshalb bietet Ecclium die sechs Tools und die globale Suche `ct_search` nur mit dem Toolset `persons` an und gibt ein Ergebnis nur heraus, wenn seine Zeile in der Audit-Datei steht ([ADR 0060](../adr/0060-leserechte-und-felder-der-suchtools.md), [ADR 0064](../adr/0064-leserechte-und-felder-der-lese-tools.md)).

So schalten Sie sie ein: Setzen Sie im Abschnitt `env` des Eintrags `ecclium` neben der Adresse und der Token-Datei `ECCLIUM_TOOLSETS` auf `persons` und `ECCLIUM_STATE_DIR` auf einen Ordner nach «Audit-Datei»:

```json
"ECCLIUM_TOOLSETS": "persons",
"ECCLIUM_STATE_DIR": "/pfad/zum/zustandsordner"
```

Ohne den Ordner meldet `config check` ein Problem, und der Start bricht mit 78 ab. Unter Windows gibt es über stdio keine Audit-Datei und damit kein Toolset `persons`. Bei jedem Start meldet Ecclium auf stderr, dass das Toolset `persons` eingeschaltet ist.

Geben Sie dem Dienstkonto dafür die Rechte der Tools aus der Tabelle unter [Rechte](dienstkonto.md#rechte), nur für die Bereiche und Gruppentypen, die gelesen werden sollen, keine Sicherheitsstufe für Personen und für `ct_groups_get` die niedrigste Stufe für Gruppen. Hat das Konto mehr Rechte, weist Ecclium es nicht ab. Welche es hat, zeigt `ct_whoami`.

Was die Suchtools tun und was nicht:

- `ct_persons_search` sendet `GET /api/persons`, `ct_groups_search` `GET /api/groups`, je mit genau dem Suchbegriff, der ersten Seite und 51 Einträgen. Kommt ein 51. Eintrag, sagt das Ergebnis, dass es mehr Treffer gibt. Zahlen wie die Gesamtzahl der Treffer gibt Ecclium nicht weiter, weil offen ist, ob ChurchTools darin Einträge mitzählt, die das Konto nicht sehen darf.
- Ein Begriff trifft den Anfang oder einen Teil eines Namens, auch kleingeschrieben, bei Personen auch einen ganzen Vor- oder Nachnamen und Vor- und Nachname in dieser Reihenfolge, aber nicht in der umgekehrten und nie die E-Mail-Adresse. Ob ein ganzer Name einer Gruppe trifft, ist nicht geprüft. Er hat 1 bis 100 Zeichen ohne Leerzeichen am Rand und ohne Steuerzeichen. Eine Suche ohne Begriff, die alle Personen zeigte, lehnt Ecclium ab.
- Namen von Personen gibt die Voreinstellung `standard` unmaskiert und ohne Datenumschlag weiter, wie bei `ct_whoami`. `strict` kürzt den Nachnamen und ersetzt die Kennung durch ein Pseudonym. Namen von Gruppen stehen im Datenumschlag, weil Personen der Gemeinde sie frei wählen.
- Ein leeres Ergebnis kann auch heissen, dass dem Konto das Recht fehlt: ChurchTools antwortet dann mit einer leeren Liste, nicht mit einem Fehler. Das Ergebnis sagt das und nennt das Recht.
- Personen ausserhalb der Bereiche des Kontos und Gruppen ausserhalb seiner Gruppentypen findet die Suche nicht, ohne Fehler. Gruppen mit der Sichtbarkeit «intern» findet sie dagegen auch ohne Recht auf Gruppen. Ob versteckte Gruppen ausgelassen werden, ist nicht geprüft.
- Passt der Name des Dienstkontos zum Begriff, kann sein eigener Datensatz unter den Treffern sein.
- Die Zeile des Audits nennt das Tool, den Ausgang und in der Audit-Datei die Kennungen der gefundenen Personen oder Gruppen, etwa `person:12`, nie den Suchbegriff oder einen Namen. Die Kopie auf stderr nennt keine Kennung (siehe «Audit-Datei»).
- `ct_search` ist die globale Suche von ChurchTools. Sie sucht je Aufruf eine Art, Personen, Gruppen, Songs oder Seiten des Wikis, und gibt höchstens 50 Treffer nur mit Kennung, bei Seiten mit GUID, und Titel weiter, Personen mit Kennung und Namen. Anders als `ct_persons_search` findet sie eine Person auch mit dem Nachnamen vor dem Vornamen. Weil sie Personen findet, behandelt Ecclium sie wie die übrigen sechs Tools: mit Audit-Datei und Lesebudget, auch wenn Sie Songs oder Seiten suchen. Mit dem Toolset `persons` findet sie deshalb auch Songs und Seiten des Wikis, die das Konto sehen darf, auch wenn die Toolsets `songs` und `wiki` aus sind.
- Die sieben Tools zusammen, jedes weitere Tool mit Personendaten der besonderen Kategorie und jedes Tool, das Namen anderer Personen nennt, etwa `ct_services_get_assignments`, haben ein gemeinsames Lesebudget von 200 Aufrufen je Subjekt und UTC-Tag. Danach antworten sie bis 00:00 UTC mit einer Ablehnung, und das Log nennt den Grund mit `read_budget_exhausted`. Die Zähler liegen im Ordner `quota` des Zustandsordners und überstehen einen Neustart ([ADR 0063](../adr/0063-quotastore-als-datei.md)). Was darin steht, sagt [Datenschutz](../privacy.md).

### Lesen über die Kennung

`ct_persons_get` liest eine Person über ihre Kennung und gibt Kennung, Vor- und Nachname weiter und ob sie archiviert ist. `ct_persons_get_groups` nennt höchstens 50 Gruppen einer Person, je mit Kennung und Name der Gruppe, der Kennung der Rolle und dem Stand der Mitgliedschaft, etwa `active`. `ct_groups_get` liest eine Gruppe mit Name, Treffzeit, Notiz, Höchstzahl der Mitglieder, Zielgruppe, Gründung und Ende. `ct_groups_get_members` nennt die Mitglieder einer Gruppe, 50 je Aufruf mit weiteren Seiten, je mit Kennung und Namen der Person, der Kennung der Rolle und dem Stand der Mitgliedschaft.

- Kontaktdaten, Geburtstag und Adresse gibt keines der vier Tools weiter.
- Namen von Gruppen, Treffzeit und Notiz stehen im Datenumschlag, Namen von Personen nicht, wie bei der Suche.
- Die Tools senden `GET /api/persons/{personId}`, `GET /api/persons/{personId}/groups` ohne Parameter, `GET /api/groups/{groupId}` und `GET /api/groups/{groupId}/members` mit `page` und 50 Einträgen, nie `personFields[]` oder `include`. Sie nehmen nur Kennungen als ganze Zahlen an, keine GUID, in `strict` für Personen nur Pseudonyme.
- Die Gruppen einer Person zeigen, was ChurchTools ohne seine Schalter für vergangene, inaktive, angefragte und zu löschende Mitgliedschaften zeigt.
- Fehlt dem Dienstkonto die niedrigste Stufe von «Gruppeninfos sehen - bis zum gewählten Sicherheitslevel», gibt ChurchTools die Angaben einer Gruppe nicht mit. `ct_groups_get` gibt dann nur Kennung und Name weiter und nennt das Recht. Gründung und Ende nimmt Ecclium nur als Tag ohne Zeit an, weil keine Probe ihr Format gezeigt hat. Kommt eine andere Form, endet der Aufruf mit einem Fehler.
- Mitglieder ausserhalb der Bereiche des Kontos lässt ChurchTools ohne Eintrag weg. Weil die Seiten von ChurchTools sie womöglich mitzählen, kann eine spätere Seite leer sein, und das Ergebnis sagt das.
- Eine unbekannte Kennung ergibt einen Fehler mit dem Rat, die Kennung über die Suche zu finden, eine verweigerte Person oder Gruppe einen Fehler, der das Recht nennt. Leere Gruppen einer Person und eine leere erste Seite der Mitglieder nennen die Rechte, weil ChurchTools ohne sie leer antwortet, auch wenn ChurchTools weitere Seiten meldet.
- Jeder Aufruf und jede Seite der Mitglieder zählt gegen das Lesebudget.
- 50 Mitglieder oder Gruppen mit sehr langen Namen ausserhalb von ASCII, etwa 255 Zeichen mit Umlauten, können ein Ergebnis über 64 KiB bringen. Der Aufruf endet dann mit einem Fehler, wie bei der Suche.

## Prompts

Ein Prompt ist eine feste Vorlage für einen häufigen Ablauf. Sie wählen ihn in Ihrem KI-Assistenten aus, geben die Argumente ein, und sein Text erscheint im Gespräch als Ihre Nachricht. In Claude Code geben Sie ihn als Befehl ein, etwa `/mcp__ecclium__dienstplan_wochenende 2026-10-31`, wenn der Server in Ihrer Konfiguration `ecclium` heisst. Claude Code setzt in ein Argument nur das erste Wort ein, auch zwischen Anführungszeichen (geprüft mit Version 2.1.314). Am 31.10.2026 sah der KI-Assistent die ganze Eingabe trotzdem daneben und arbeitete mit ihr, ob das immer so ist, ist nicht geprüft. Für die Rechte-Diagnose geben Sie in Claude Code deshalb am besten ein Wort ohne Leerzeichen ein, etwa `/mcp__ecclium__rechte_diagnose ct_groups_get_members` oder die `operationId`. Andere Clients wie Claude Desktop bieten Prompts in ihrer Oberfläche an, wenn sie Prompts unterstützen.

| Prompt                  | Titel                                              | Argument                                                                                                                 | Angeboten mit                     |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| `dienstplan_wochenende` | Dienstplan-Überblick für ein Wochenende            | `samstag`, ein Samstag als `JJJJ-MM-TT`                                                                                  | `events`, mit `ECCLIUM_STATE_DIR` |
| `wiki_seite_entwerfen`  | Wiki-Seite aus Stichworten                         | `stichworte`, ein Text von höchstens 2'000 Zeichen                                                                       | `wiki`                            |
| `rechte_diagnose`       | Rechte-Diagnose bei einem fehlgeschlagenen Zugriff | `zugriff`, ein Text von höchstens 2'000 Zeichen: das Tool, die `operationId` oder Methode und Pfad, gern mit der Meldung | `docs`                            |

Der Server bietet einen Prompt nur an, wenn er alle Tools anbietet, auf die sich der Prompt stützt. Ohne Toolsets gibt es also keine Prompts. Für einen Prompt liest der Server nichts aus ChurchTools: Er prüft die Argumente, setzt sie in den Text und schreibt eine Zeile ins Log, keine ins Audit. Erst die Tools, die der KI-Assistent danach aufruft, lesen. Der Entwurf einer Seite bleibt ein Entwurf, Ecclium legt die Seite nicht an. Die Rechte-Diagnose liest das Konto des Servers und schlägt in der Dokumentation nach, die mit Ecclium kommt. Ihr Text lässt nur Rechte vorschlagen, die die Dokumentation mit Beleg verlangt, und von einer Sicherheitsstufe für Personen abraten, wie die Anleitung zum [Dienstkonto](dienstkonto.md). Ob der KI-Assistent sich daran hält, entscheidet das Modell. Die Rechte vergeben Sie selbst in ChurchTools. Die Texte stehen ganz in [docs/prompts.md](../prompts.md).

## Smoke-Test

Mit `scripts/smoke.mts` prüfen Sie, ob der gebaute Server mit Ihrem Dienstkonto wie erwartet antwortet, ohne einen Client einzurichten. Der Smoke-Test startet den Server zweimal über stdio, einmal in der neueren und einmal in der älteren Fassung des Protokolls MCP. Er listet die Tools und die Prompts, ruft `ct_whoami` und die sechs Tools der Dokumentation auf und prüft die Antworten, die Zahl der Anfragen an ChurchTools, die Audit-Datei und das Ende des Servers. Er liest nur, schreibt nichts in ChurchTools und gibt nur die Form der Antworten aus, keine Namen, Kennungen, Adressen und nie das Token. Für den Server legt er einen eigenen Zustandsordner im temporären Ordner an und löscht ihn danach wieder.

```sh
env -i ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/pfad/zur/token-datei /pfad/zu/node /pfad/zum/checkout/scripts/smoke.mts
```

Der Server bekommt nur die Adresse, die Token-Datei, den Zustandsordner, `ECCLIUM_READ_ONLY=true`, auch wenn Ihre Shell etwas anderes setzt, und `ECCLIUM_TOOLSETS=docs`, mit dem Schalter unten `ECCLIUM_TOOLSETS=persons,events,calendars,wiki,songs,docs` und mit dem zweiten Schalter dazu `api`. Das Token nimmt der Smoke-Test nur aus der Datei, unter einem absoluten Pfad. Variablen wie `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS` oder `NODE_USE_ENV_PROXY` weist er ab. Schreibt der Server nach seinen Startmeldungen Text auf stderr, der kein JSON ist, gilt das als Fehler, weil darin unbemerkt ein Name stehen könnte.

Die sechs Tools der Dokumentation ruft der Smoke-Test in jedem Lauf auf, auch ohne Schalter, weil sie nur im Index lesen, der mit Ecclium kommt, und ChurchTools nicht fragen. So prüft er auch auf einer Instanz Ihrer Gemeinde, ob der Index Ihrer Installation brauchbar ist. Er sucht Operationen mit «group members» und liest den Eintrag der Operation `GET /api/groups/12/members`, die die Mitglieder einer Gruppe liefert, sucht Rechte mit «view alldata» und liest `churchdb: view alldata`, sucht Hilfeseiten der Academy mit «Rechte» und liest die erste gefundene Seite. Er prüft die Form jedes Ergebnisses, die Quelle mit Lizenz oder Link und dass jeder Text im Datenumschlag steht, nicht den Wortlaut der Dokumentation. Fehlt der Index oder ist er beschädigt, startet der Server nicht, und der Lauf scheitert.

Die Tools für Personen und Gruppen, für Events und Dienste, für Kalender und Ressourcen, für Songs und die Suchen ruft der Smoke-Test nur auf einer Testinstanz mit synthetischen Daten auf, die eine Wiki-Kategorie `testinstanz-kennung` trägt, wie sie die Proben in `scripts/spike/` verlangen. Setzen Sie dafür `ECCLIUM_SMOKE_ALLOW_SEARCH` auf den ersten Teil des Hosts, von Hand getippt und nicht aus der Variablen der Adresse kopiert, und `ECCLIUM_SMOKE_QUERY` auf einen Suchbegriff. Der Smoke-Test liest dann mit dem Token zuerst die Wiki-Kategorien und die Version von ChurchTools. Sieht das Konto nicht genau eine solche Kategorie, die es weder bearbeiten noch löschen darf, bricht er ab, ohne den Server zu starten. Sonst sucht er Personen und Gruppen mit dem Begriff, Personen mit einem erfundenen Begriff ohne Treffer und mit einem Begriff nur aus Leerzeichen, den der Server abweisen muss, ohne ChurchTools zu fragen. Mit der ersten gefundenen Person ruft er danach `ct_persons_get` und `ct_persons_get_groups` auf, mit der ersten gefundenen Gruppe `ct_groups_get` und die erste Seite von `ct_groups_get_members`. Findet die Suche keine Person oder keine Gruppe, entfallen diese Aufrufe. Danach sucht er mit `ct_events_list` ein Event in bis zu drei Zeiträumen von 31 Tagen ab einer Woche vor dem Tag des Laufs, liest mit dem ersten gefundenen Event `ct_events_get`, `ct_events_get_agenda` und `ct_services_get_assignments` und ruft `ct_services_list` auf. Findet er kein Event, meldet er den Befund `kein_event_gefunden`, hat das Event keinen Ablauf, den Befund `kein_ablauf`. Zuletzt ruft er `ct_calendars_list` auf, sucht mit dem ersten Kalender in denselben Zeiträumen einen Termin mit `ct_appointments_list`, liest den ersten gefundenen mit `ct_appointments_get`, ruft `ct_resources_list` auf und sucht mit der ersten Ressource Buchungen mit `ct_bookings_list`. Fehlt ein Kalender, ein Termin, eine Ressource oder eine Buchung, meldet er den Befund `kein_kalender_gefunden`, `kein_termin_gefunden`, `keine_ressource_gefunden` oder `keine_buchung_gefunden`. Unter `ganztaegig` sagt er, ob ein Eintrag über ganze Tage mit Zeit oder als Tag allein kam. Danach sucht er Songs mit `ct_songs_search`, liest den ersten mit `ct_songs_get`, liest die Kategorien des Wikis mit `ct_wiki_categories_list` und die Seiten der ersten Kategorie mit `ct_wiki_pages_list`, sucht im Wiki mit `ct_wiki_search`, liest die erste Seite, deren Treffer GUID und Kategorie trägt, mit `ct_wiki_page_get`, ohne einen solchen Treffer die erste Seite der Liste, und ruft `ct_search` für jede der vier Arten auf. Unter `quelle` sagt er, ob die gelesene Seite aus der Suche oder aus der Liste kam. Die Songs sucht er mit `ECCLIUM_SMOKE_SONG_QUERY`, wenn Sie diese Variable setzen, sonst mit dem Begriff aus `ECCLIUM_SMOKE_QUERY`, ebenso `ct_search` für Songs. Fehlt ein Song, eine Kategorie, eine Seite in der Liste, ein Treffer im Wiki oder ein Treffer der globalen Suche, meldet er den Befund `kein_lied_gefunden`, `keine_kategorie_gefunden`, `keine_wikiseite_gefunden`, `keine_seite_gefunden` oder `globale_suche_ohne_treffer`, trägt ein Treffer im Wiki keine GUID, den Befund `seite_ohne_guid`. Unter `guid` sagt er, ob die Treffer der Seiten eine GUID trugen, und unter `artfremd`, ob eine Suche einen Treffer einer anderen Art als der gefragten bekam. Zuletzt prüft er, dass jedes Tool, das der Server anbietet, einen Aufruf bekam. Ein Tool, für dessen Aufruf ChurchTools nichts lieferte, etwa `ct_events_get` ohne Event, nennt er unter `ohneAufruf`. Was fehlte, sagt ein Befund oben oder, wenn schon der Aufruf davor scheiterte, ein Fehler. Ein solches Tool lässt den Lauf nicht scheitern: Dass jedes Tool mit Daten lief, zeigt erst ein leeres `ohneAufruf`. Bekam ein Tool aus einem anderen Grund keinen Aufruf, etwa weil der Server ein Tool anbietet, das der Smoke-Test nicht kennt, scheitert der Lauf mit `nicht_aufgerufen`. Gibt der Server die Liste der Tools oder der Prompts nur in Seiten heraus, gilt sie als abweichend. Ohne Schalter prüft er, dass der Server nur die Rechte-Diagnose anbietet. Mit Schalter ruft er alle drei Prompts mit erfundenen Werten ab, einem Samstag, Stichworten und einem fehlgeschlagenen Zugriff, prüft den Text und ob der Server einen Freitag als Samstag abweist, ohne Schalter nur die Rechte-Diagnose. In beiden Fällen muss der Server einen leeren Zugriff abweisen, und unter `prompts` steht, ob alles so war.

Die beiden Tools des lesenden Zugriffs auf die API ruft der Smoke-Test nur mit einem zweiten Schalter auf, `ECCLIUM_SMOKE_ALLOW_API`, wieder mit dem ersten Teil des Hosts von Hand getippt, und nur zusammen mit `ECCLIUM_SMOKE_ALLOW_SEARCH`, also nur hinter dem Wächter der Testinstanz. Ohne den ersten Schalter bricht er mit 78 ab. Er sucht mit `ct_api_search_actions` nach «wiki categories», liest mit `ct_api_execute_read` die Kategorien des Wikis und die Rechte des Kontos und prüft, dass jede Antwort als JSON im Datenumschlag steht. Danach muss der Server drei Aufrufe abweisen, ohne ChurchTools zu fragen: das CSRF-Token, das Ecclium nie liest, eine `operationId`, die es nicht gibt, und einen Wert des Pfads, der aus seiner Vorlage hinaus will. Unter `warnung` steht, ob der Server beim Start vor `api` gewarnt hat.

Mit `ECCLIUM_REDACTION=strict` und `ECCLIUM_PSEUDONYM_KEY_FILE`, unter denselben Namen wie beim Server, prüft der Smoke-Test die Stufe `strict` (siehe «Stufe `strict` und Schlüsseldatei»). Er gibt beide an den Server weiter und liest die Schlüsseldatei wie die Token-Datei nur, um den Schlüssel in allem zu suchen, was der Server schreibt, mit dem Fehler `schluessel` auf stdout und stderr und `audit` in der Audit-Datei. Er verlangt dann bei `ct_whoami` und in jedem Ergebnis, das eine Person nennt, ein Pseudonym statt der Kennung und einen gekürzten Nachnamen, ruft die Tools, die über die Kennung lesen, mit dem Pseudonym aus der Suche auf und prüft, dass ein Pseudonym weder im Log noch in der Audit-Datei steht. Mit dem Schalter der Suchtools ruft er `ct_persons_get` zusätzlich mit einer Zahl auf. Der Server muss sie abweisen, sonst scheitert der Lauf mit `rohe_kennung`, und zwar ohne ChurchTools zu fragen, sonst mit `anfragen`. `ECCLIUM_REDACTION=off`, eine Schlüsseldatei ohne `strict` und `strict` zusammen mit `ECCLIUM_SMOKE_ALLOW_API` weist er mit 78 ab, weil der Server mit `strict` kein `api` anbietet. Unter `maskierung` steht die Stufe des Laufs.

Die Ausgabe ist JSON. `ergebnis` sagt `bestanden` oder `gescheitert`, `fehler` nennt die gescheiterten Prüfungen und `befunde` Hinweise, die den Lauf nicht scheitern lassen, etwa `sicherheitsstufe`, wenn das Konto eine Sicherheitsstufe für Personen hat. Eine Stufe für Gruppen meldet er nicht, weil `ct_groups_get` die niedrigste braucht und die Rechte von ChurchTools die Stufen nur als Kennungen nennen. Der Smoke-Test endet mit einem dieser Codes:

| Code | Bedeutung                                                                                                                                                                                                                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Alle Prüfungen sind bestanden.                                                                                                                                                                                                                                                                                                |
| 1    | Mindestens eine Prüfung ist gescheitert, siehe `fehler`.                                                                                                                                                                                                                                                                      |
| 64   | Nach dem Befehl stand ein Argument.                                                                                                                                                                                                                                                                                           |
| 69   | Die Instanz war für das Lesen der Wiki-Kategorien nicht erreichbar, etwa wegen Netz, TLS, Zeitlimit, einer Weiterleitung oder einer zu grossen Antwort.                                                                                                                                                                       |
| 70   | Ein interner Fehler, oder die Ausgabe ist zurückgehalten, weil sie womöglich Daten aus ChurchTools enthielte.                                                                                                                                                                                                                 |
| 77   | Die Kennkategorie fehlt, ist doppelt, bearbeitbar oder löschbar, die Antwort zu den Wiki-Kategorien hat eine andere Form, oder einer der Schalter passt nicht zum Host.                                                                                                                                                       |
| 78   | Eine Variable fehlt oder ist ungültig, der Schalter der Escape Hatch steht ohne den der Suchtools oder mit `strict`, die Token-Datei oder die Schlüsseldatei ist unsicher, ChurchTools weist das Token ab, der temporäre Ordner ist nicht beschreibbar, der Server ist nicht gebaut, oder der Smoke-Test läuft unter Windows. |

Unter Windows läuft der Smoke-Test nicht, weil es dort über stdio keine Audit-Datei gibt.

## Smoke-Test für das Schreiben

`scripts/smoke-write.mts` prüft das Schreiben an einer Testinstanz mit synthetischen Daten, nie an der Instanz einer Gemeinde. Geschrieben wird nur von Ecclium selbst, vom gebauten Server und von seinen Befehlen `ecclium undo` und `ecclium queue approve`, jeweils über Pipeline und Write-Guard. Der Smoke-Test sendet selbst keine schreibende Anfrage an ChurchTools. Er ruft nur Tools und diese Befehle auf und beantwortet die Rückfragen, wie es ein Client, eine Person und der Betreiber täten.

Er läuft nur hinter dem Wächter der schreibenden Proben in `scripts/spike/` und mit denselben Variablen: `ECCLIUM_SPIKE_BASE_URL`, `ECCLIUM_SPIKE_ALLOW_WRITE` mit dem ersten Teil des Hosts, von Hand getippt, die Token-Datei eines eigenen, eng berechtigten Schreibkontos in `ECCLIUM_SPIKE_WRITE_TOKEN_FILE` unter einem absoluten Pfad, die State-Datei von `00-inventory` in `ECCLIUM_SPIKE_STATE_FILE`, der Schreibbereich im Wiki, der Kalender und die Ressource der Proben in `ECCLIUM_SPIKE_WRITE_CATEGORY_ID`, `ECCLIUM_SPIKE_WRITE_CALENDAR_ID` und `ECCLIUM_SPIKE_WRITE_RESOURCE_ID`, dazu zwei neue State-Dateien, `ECCLIUM_SPIKE_WRITE_STATE_FILE` für die Seite und `ECCLIUM_SPIKE_WRITE_CALENDAR_STATE_FILE` für Termine und Buchungen. Ist `ECCLIUM_SPIKE_TOKEN_FILE` zugleich gesetzt, bricht er ab. Der Wächter prüft lesend die Kennkategorie `testinstanz-kennung`, genau diese Ziele mit genau ihren Rechten, dass im Schreibbereich nur die Seite «main» liegt und dass Kalender und Ressource am Tag des Laufs leer sind. Dann fragt er im Terminal, und erst ein «ja» startet den Server. Den Aufruf mit allen Variablen zeigt `scripts/spike/README.md`, die Werte setzen Sie wie dort in Variablen der Shell.

Der Server bekommt `ECCLIUM_READ_ONLY=false`, die Toolsets `wiki,calendars`, je einen eigenen Zustandsordner und Ordner der Tagesschlüssel, einen zufälligen Schlüssel des Prüfcodes, die Zeitzone `Europe/Zurich` und eine Richtlinie, deren Abschnitt `interactive` genau Schreibbereich, Kalender und Ressource mit den Namen nennt, die der Wächter eben gelesen hat. Geschrieben wird an einem Tag 14 Tage nach dem Lauf, zwischen 09:00 und 11:00 Uhr UTC. Drei Prozesse laufen nacheinander auf denselben Ordnern, damit sich ein Schreibvorgang auch nach dem Ende seines Prozesses zurücknehmen lässt:

1. Neuere Fassung des Protokolls, mit Rückfrage: Eine neue Seite wird mit «Nein» abgelehnt und mit «Ja» angelegt, ein Abschnitt angehängt. Zwischen den beiden Runden einer Änderung der Seite kommt ein weiterer Abschnitt dazu, und die Änderung muss danach mit einem Konflikt enden, ohne zu schreiben. `ecclium undo` des ersten Abschnitts endet danach mit 65 und schreibt nichts, erst mit `--overwrite` mit 0, und der Text ist wieder der nach dem Anlegen; das des zweiten endet danach mit 65, weil sein Text nicht mehr auf der Seite steht. Ein Termin wird angelegt, derselbe noch einmal übersprungen und der erste zurückgenommen. Ein zweiter Termin wird angelegt, in Titel und Zeit geändert und die Änderung zurückgenommen. Eine Buchungsanfrage wird gestellt, im Status «angefragt» gefunden und zurückgenommen.
2. Ältere Fassung, mit Rückfrage: Ein Abschnitt wird über die Rückfrage angehängt, die der Server dem Client als eigene Anfrage stellt.
3. Ältere Fassung, ohne Rückfrage: Das Echo weist eine falsche Zusammenfassung ab, danach auch die richtige mit demselben Token, und schreibt erst mit einem neuen Token und der richtigen Zusammenfassung. Ein Termin wird über das Echo angelegt und zurückgenommen. Die Änderung des zweiten Termins wartet in der Freigabe-Warteschlange, `ecclium queue list` und `ecclium queue approve` schreiben sie, und `undo` nimmt sie zurück. Den zweiten Termin selbst löscht `undo` nicht, weil er seit dem Anlegen geändert wurde, auch nicht mit `--overwrite`. Zuletzt werden alle Abschnitte und das Anlegen der Seite zurückgenommen, der neueste Schreibvorgang zuerst und ohne `--overwrite`, die Seite trägt danach nur noch den festen Satz der Rücknahme.

Zwischen zwei Schreibvorgängen wartet der Smoke-Test eine Sekunde. Danach prüft er die Audit-Dateien: eine Zeile je Aufruf mit dem Zustand des Schreibvorgangs und dem Weg der Bestätigung, eine je Lauf von `undo` und eine je Freigabe, keine mit dem Token oder einem Text des Laufs. `ecclium audit verify` prüft die Ketten gegen die Anker aus dem Log aller Prozesse. Er sucht das Token in allem, was Server und Befehle ausgegeben haben, prüft, dass die Rechte des Kontos noch eng sind, und liest, was im Kalender und bei der Ressource bleibt.

Die Buchungsanfrage schickt den Verwaltern der Ressource eine Mail. Zwei Dinge bleiben stehen, weil Ecclium sie nicht löscht: die Seite mit dem Satz der Rücknahme und der geänderte Termin. Ihre Kennungen stehen in den beiden State-Dateien, sobald der Smoke-Test sie kennt. Räumen Sie danach mit `07-wiki-cleanup` und der State-Datei der Seite und mit `11-calendar-write` und der State-Datei der Termine auf, wie in `scripts/spike/README.md` beschrieben. Bricht der Lauf ab, gilt dasselbe. Ohne dieses Aufräumen weist der Wächter den nächsten Lauf ab, bevor etwas geschrieben wird.

Die Ausgabe ist JSON aus festen Wörtern: je Schritt `wie erwartet` oder `abweichend`, das Ergebnis der Prüfungen von Audit, Kette, Token, Rechten und Resten, unter `aufraeumen` die Proben, die danach laufen müssen, unter `befunde` Hinweise, die den Lauf nicht scheitern lassen, `fehler` und `ergebnis`. Die Buchungsanfrage sucht der Smoke-Test am Wächter vorbei in jedem Status. Zeigt `ct_bookings_list` sie nicht, meldet er den Befund `buchungsliste_ohne_anfrage`. Die Codes sind dieselben wie beim lesenden Smoke-Test. 77 heisst hier, dass der Wächter abgelehnt oder niemand «ja» getippt hat, und dann ist nichts geschrieben.

## Grenzen

- Nur `ct_whoami`, mit dem Toolset `persons` die sechs Tools für Personen und Gruppen und die globale Suche, mit `events` die fünf Tools für Events, Abläufe und Dienste, mit `calendars` die fünf Tools für Kalender, Termine, Ressourcen und Buchungen, mit `wiki` die vier Tools des Wikis, mit `songs` die zwei Tools für Songs, mit `docs` die sechs Tools der Dokumentation und mit `api` die zwei Tools des lesenden Zugriffs auf die API. Mit `ECCLIUM_READ_ONLY=false` schreiben die drei Tools des Wikis nur Seiten in Markdown, löschen keine und ändern keine Seite in HTML, und die drei Tools für Termine und Buchungen schreiben nur einzelne Termine ohne Serie und verknüpfte Teile und Buchungen nur als Anfrage.
- Drei Prompts, je mit dem Toolset ihrer Tools. Ein Prompt beschreibt nur Schritte, was der KI-Assistent daraus macht, entscheidet das Modell.
- Der Start fragt ChurchTools nicht an. Ein ungültiges oder entzogenes Token zeigt sich erst beim ersten Aufruf eines Tools.
- `ct_whoami` verlangt kein Recht in ChurchTools. Geprüft ist das bisher nur mit einem Konto, das zwei Rechte im Wiki hatte, nicht mit einem Konto ganz ohne Rechte.
- Rechte, die das Konto über eine Gruppe erhält, können fehlen. Ein entzogenes Recht kann noch eine Weile erscheinen, auf einer Testinstanz mit ChurchTools 3.137 einmal mindestens etwa zwanzig Minuten lang (siehe [Befunde zur API von ChurchTools](../research/churchtools-api.md)).
- Ein Client, der stderr nicht liest, verliert Zeilen des Logs und, ohne Audit-Datei, des Audits, wie oben beschrieben.
- Der KI-Assistent kann, was er über Ecclium liest, über ein anderes Tool desselben Clients weitergeben, etwa nach einer Injection, auch über ein eingebautes Tool des Clients mit Netzzugriff. Betreiben Sie Ecclium nicht im selben Client wie Server mit freiem Netzzugriff, und prüfen Sie, welche eingebauten Tools mit Netzzugriff Ihr Client anbietet.
