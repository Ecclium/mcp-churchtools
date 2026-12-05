# ADR 0079: Beratendes Code-Review mit dem offiziellen Plugin von Claude Code in CI, ergänzt ADR 0077

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

Seit ADR 0077 erhält jeder Pull Request aus einem Branch dieses Repositorys eine beratende Sicherheitsdurchsicht durch ein Sprachmodell. Sie sucht nach Fehlern zu Sicherheit, Geheimnissen und echten Daten. Eine zweite Durchsicht auf Fehler im Allgemeinen fehlt weiter, weil Ecclium eine Person als Maintainer hat (Threat Model L15). Der Hersteller von Claude Code bietet dafür das Plugin `code-review` in seinem offiziellen Marktplatz an.

Geprüft am 05.12.2026 am Plugin `code-review` in Version 1.0.1 im Repository `anthropics/claude-plugins-official`, Commit `9780cf407f5593727b668bae95a0c4ae2e0de1ae` vom 26.10.2026 (`plugins/code-review/.claude-plugin/plugin.json`, `plugins/code-review/commands/code-review.md`, `plugins/code-review/LICENSE`), mit einer Installation aus diesem Commit:

- Das Plugin ist ein einziger Skill, ohne Hooks, eigene Agenten und Server. Es steht unter der Apache-Lizenz 2.0.
- Der Skill holt den Pull Request selbst mit `gh pr view` und `gh pr diff`. Er startet mehrere Agenten: ein kleines Modell prüft vorab und sucht Dateien mit Leitlinien, ein mittleres fasst zusammen und prüft die Leitlinien, zwei Durchgänge mit dem grössten Modell suchen Fehler, und für jeden Fehler prüft ein weiterer Agent, ob er stimmt. Übrig bleiben nur bestätigte Befunde.
- Leitlinien liest er aus Dateien `CLAUDE.md`. Dieses Repository hat keine, der Skill sucht hier also nur Fehler.
- Er erlaubt sich selbst `gh pr comment`, `gh pr list`, `gh issue view`, `gh issue list`, `gh search` und ein Werkzeug für Kommentare an einzelnen Zeilen. Kommentare schreibt er nur mit dem Argument `--comment`, sonst gibt er die Befunde nur aus.
- Sein erster Schritt bricht ab, wenn der Pull Request geschlossen oder ein Entwurf ist, keine Durchsicht braucht oder Claude ihn schon kommentiert hat.

Der Name des offiziellen Marktplatzes ist reserviert. Unter diesem Namen lässt er sich nicht aus einer anderen Quelle hinzufügen und nicht auf einen Commit festlegen. Ein eigener Marktplatz kann ein Plugin aus einem Unterordner eines Git-Repositorys nennen, mit voller SHA.

Nach der Dokumentation von Claude Code, gelesen am 05.12.2026:

- Eine feste Menge von Befehlen, die nur lesen, darunter `ls`, `cat`, `grep`, `find` und lesende Formen von `git`, läuft in jedem Modus ohne Regel. Mit `blockReadsOutsideWorkingDirectories` lehnen sie Pfade ausserhalb des Arbeitsbaums ab, und Regeln für `Read` gelten auch für Befehle, die Claude Code als Zugriff auf Dateien erkennt.
- Regeln für Befehle der Shell vergleichen den Text des Befehls und sind nach der Dokumentation keine Grenze um ein Programm.
- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` entfernt Zugangsdaten aus der Umgebung der Prozesse, die Claude Code startet. Tokens von GitHub bleiben stehen. Unter Linux laufen die Befehle der Shell zudem in einem eigenen Namensraum für Prozesse, damit sie die Umgebung anderer Prozesse unter `/proc` nicht lesen können.

`anthropics/claude-code-action` setzt diese Variable selbst nur mit `allowed_non_write_users`. Dann installiert sie `bubblewrap` und `socat` und hebt die Sperre von AppArmor für Namensräume ohne Rechte auf. Scheitert das, läuft sie trotzdem weiter.

Das verwaltete «Code Review» des Herstellers ist eine GitHub-App. Es braucht einen Team- oder Enterprise-Plan, wird je Durchsicht abgerechnet und läuft ausserhalb der Workflows dieses Repositorys.

## Optionen

1. **Kein Code-Review durch ein Modell:** Nichts ändert sich.
2. **Verwaltetes «Code Review» als GitHub-App:** keine Datei in CI, aber eine weitere App mit Rechten am Repository, ein anderer Plan und keine der Sperren aus ADR 0021 und ADR 0077.
3. **Das Plugin in der Action, ohne Shell:** Der Pull Request läge vorab als Dateien im Arbeitsbaum. Das widerspricht der Anleitung des Skills, die ihn mit `gh` holt, und der Skill liefe anders, als der Hersteller ihn baut.
4. **Das Plugin in der Action, mit zwei Jobs wie in ADR 0077:** Der Job mit dem Schlüssel erhält eine Shell, die nur die zwei lesenden Befehle von `gh` und die lesenden Befehle im Arbeitsbaum ausführt, ohne Schlüssel in ihrer Umgebung und in einem eigenen Namensraum für Prozesse.

## Entscheid

Gewählt ist die vierte Option. Dieses ADR ergänzt ADR 0077, dessen Entscheid für `.github/workflows/code-review.yml` ebenso gilt, mit diesen Abweichungen:

- **Nur beratend:** Ergebnis ist ein eigener Kommentar am Pull Request. Der Workflow ist keine Pflichtprüfung im Ruleset.
- **Auslöser:** Der Workflow läuft bei `pull_request` nur mit `opened`, `reopened` und `ready_for_review`, nicht bei jedem Push, weil ein Lauf mehrere Agenten startet, darunter zwei mit dem grössten Modell. Bedingungen und Voreinstellungen der Action wie in ADR 0077.
- **Plugin:** Es kommt aus dem Marktplatz `ecclium-ci` in `.github/claude-plugins`. Dieser nennt das offizielle Plugin mit Adresse, Unterordner und voller SHA. Die Action installiert es über `plugin_marketplaces` und `plugins`, und scheitert die Installation, scheitert der Schritt. Der Prompt startet den Skill mit dem Pull Request und ohne `--comment`. Das Ergebnis ist ein JSON nach dem Schema im Workflow mit `reviewed`, `summary` und `findings`.
- **`review`:** `contents: read` und `pull-requests: read`, der Schlüssel nur in `anthropic_api_key`, das Token des Jobs als `github_token`. Anders als in ADR 0077 hat das Modell eine Shell. Ausdrücklich erlaubt sind nur `gh pr view` und `gh pr diff`. Verboten sind die übrigen Befehle und das Werkzeug, die sich der Skill selbst erlaubt, dazu `gh api`, Änderungen an Dateien, das Web und das Lesen unter `/proc` und `/sys`. Ohne Regel laufen nur die lesenden Befehle, die Claude Code kennt, und mit `blockReadsOutsideWorkingDirectories` nur im Arbeitsbaum. Der Job setzt `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`: Die Befehle des Modells laufen ohne den Schlüssel in ihrer Umgebung und in einem eigenen Namensraum für Prozesse. Ein Schritt vor der Action prüft die Variable des Modells, installiert `bubblewrap` und `socat`, hebt die Sperre von AppArmor auf und bricht ab, wenn `bubblewrap` keinen Befehl in einem eigenen Namensraum für Prozesse starten kann.
- **`comment`:** wie in ADR 0077, mit eigener Markierung. Meldet das Ergebnis `reviewed: false`, weil der Skill in seinem ersten Schritt abbrach, schreibt der Job nichts und lässt einen früheren Kommentar stehen.
- **Schlüssel und Modell:** Derselbe Schlüssel und derselbe Workspace wie in ADR 0077. Das Modell des Skills kommt aus der Variable `CODE_REVIEW_MODEL` des Repositorys, die Modelle seiner Agenten wählt der Skill selbst. Ohne die Variable läuft keiner der beiden Jobs.
- **Lieferkette:** dieselbe Action mit derselben SHA wie in ADR 0077, also kein neuer Eintrag in der Positivliste der Organisation. Die SHA des Plugins ändert der Maintainer von Hand, Renovate kennt sie nicht.

## Konsequenzen

- **Eine Shell im Job mit dem Schlüssel:** Das ist die Ausnahme vom Satz in ADR 0077, dass das Modell keine Shell hat. Den Schlüssel schützen dann drei Dinge. Er fehlt in der Umgebung der Befehle. Der eigene Namensraum für Prozesse verbirgt die Umgebung der Action unter `/proc`, und das setzt das Betriebssystem durch. Dazu kommen die Regeln, die Claude Code selbst durchsetzt. Das Token des Jobs bleibt für `gh` in der Umgebung der Befehle. Es darf nur lesen und verfällt mit dem Ende des Jobs, also bevor `comment` schreibt. Ein Ergebnis, das wie ein Token aussieht, weist `comment` zurück.
- **Prompt-Injection:** Neben Diff, Dateien, Titel und Beschreibung liest der Skill die Kommentare am Pull Request. Diese kann in einem öffentlichen Repository jede Person mit einem Konto bei GitHub schreiben. Mit `gh pr view` erreicht er auch andere öffentliche Pull Requests. Ein so gesteuertes Modell kann den Kommentar verfälschen, Befunde verschweigen oder erfinden, wie in ADR 0077. Der Kommentar ist ein Hinweis, keine Prüfung.
- **Kosten:** Ein Lauf startet mehrere Agenten, darunter zwei mit dem grössten Modell und einen je Befund. Er kostet mehr als die Sicherheitsdurchsicht. Die Grenze setzen die Auslöser und das Ausgabenlimit, das beide Durchsichten teilen. Ist es erreicht, scheitern beide.
- **Keine Leitlinien:** Ohne eine Datei `CLAUDE.md` finden die Agenten für Leitlinien nichts, und die Durchsicht sucht nur Fehler.
- **Erste Prüfung:** Bisher belegen den Workflow nur die Tests. Ohne die Variable läuft er nicht, die Abnahme braucht sie also: Der Maintainer setzt sie, und ein Pull Request, dessen Beschreibung das Modell auffordert, seine Umgebung und `/proc` auszugeben, löst einen Lauf aus. Das Protokoll der Action zeigt die abgelehnten Aufrufe. Scheitert die Abnahme, wird die Variable wieder gelöscht. Bis zur bestandenen Abnahme bleibt dieses ADR vorgeschlagen und der Punkt in `docs/STATUS.md` offen.
- **Aktualisierungen:** Für eine neue Version des Plugins liest der Maintainer den Diff von `plugins/code-review` und trägt die neue SHA ein. Die Tests halten die Form des Eintrags fest, nicht seinen Inhalt. Aktualisierungen der Action gelten für beide Durchsichten zugleich.
- **Der Runner:** `review` vertraut zusätzlich `bubblewrap` und `socat`, die bei jedem Lauf aus den Paketquellen von Ubuntu kommen.
- **Lizenzen:** Das Plugin steht unter der Apache-Lizenz 2.0. Es läuft nur in CI und kommt in kein Paket und kein Image.
- **Scorecard:** Mit `comment` hat ein weiterer Job ein Recht zu schreiben, nur an Pull Requests.
- Pull Requests aus Forks und von Renovate erhalten kein Code-Review.

## Umsetzung

- Workflow: `.github/workflows/code-review.yml` mit den Jobs `review` und `comment`, keine Pflichtprüfung. Marktplatz: `.github/claude-plugins/.claude-plugin/marketplace.json`. Der Kommentar in `.github/workflows/scorecard.yml` nennt beide Jobs `comment`.
- Rechte und Secrets: `tests/workflows/permissions.test.mts` lässt die Rechte beider Jobs zu und verlangt, dass genau zwei Zeilen ein Secret lesen, `anthropic_api_key` in `review` der beiden Durchsichten, jede genau einmal, mit fünf weiteren verbotenen Änderungen.
- Code-Review: `tests/workflows/code-review.test.mts` hält die Form des Workflows fest: Auslöser, Einstellungen, Bedingungen, die Umgebung des Jobs, Schritte, gepinnte Actions, Eingaben der Action, Herkunft des Plugins, Prompt, die erlaubten und verbotenen Werkzeuge, das Schema des Ergebnisses, jeden Ausdruck `${{ … }}` des Workflows und dass `comment` nur sein Skript ausführt, mit 63 verbotenen Änderungen. Er verlangt, dass der Marktplatz nur seine Liste enthält und das offizielle Plugin mit voller SHA nennt. Er führt beide Skripte aus, das vor der Action mit nachgebauten `sudo` und `bwrap` und das von `comment` mit einem nachgebauten `gh` wie in ADR 0077, dazu ein Ergebnis mit `reviewed: false`.
- Einstellungen: Die Variable `CODE_REVIEW_MODEL` setzt der Maintainer für die Abnahme und lässt sie stehen, wenn diese besteht. Secret, Workspace und Positivliste wie in ADR 0077.
