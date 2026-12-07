# ADR 0077: Beratende Sicherheitsdurchsicht in CI, löst ADR 0050 ab

- Status: Angenommen am 01.12.2026
- Anmeldung geändert durch ADR 0079 (angenommen am 07.12.2026): ein Token des Abos von Claude statt eines Schlüssels der API
- Datum: 01.12.2026
- Fällt vor: Phase 7

## Kontext

Ecclium hat eine Person als Maintainer. Jeder Pull Request durchläuft die Pflichtprüfungen aus ADR 0021, aber niemand sieht eine Änderung ein zweites Mal durch (Threat Model L15, Scorecard «Code-Review»). Eine Durchsicht durch ein Sprachmodell ersetzt keine Person. Sie kann aber auf Fehler zu Sicherheit, Geheimnissen und echten Daten hinweisen, bevor gemergt wird.

ADR 0050 übernimmt den Entscheid von ADR 0021 zu den Workflows: Alle Jobs lesen nur, ausser dem Job von OpenSSF Scorecard, und kein Job nutzt Secrets. Eine Durchsicht, die ein Modell über eine API aufruft und ihr Ergebnis am Pull Request zeigt, braucht beides, einen Schlüssel für die API und das Recht, einen Kommentar zu schreiben. Ein angenommener Entscheid ändert sich nur durch ein neues ADR, das ihn ablöst (ADR 0001).

Geprüft am 30.11.2026 am Quelltext von `anthropics/claude-code-action` in Version 1.0.290, Commit `4411a9e9b0283becf4b924f7bce360fd7756c78c` vom 25.11.2026 (`action.yml`, `bun.lock`, `src/entrypoints/run.ts`, `src/github/token.ts`, `src/modes/agent/index.ts`, `docs/security.md`, `docs/usage.md`):

- Die Action ist eine Composite-Action. Sie installiert Bun über `oven-sh/setup-bun` 2.2.0, gepinnt auf `0c5077e51419868618aeaa5fe8019c62421857d6`, ohne Cache, und ihre Pakete mit `bun install --production` aus ihrem `bun.lock` mit Prüfsummen.
- Claude Code installiert sie bei jedem Lauf mit dem Installationsskript des Herstellers, in einer festen Version, bei diesem Commit 2.1.332. Das Skript und die Prüfsumme der Binärdatei kommen vom Server des Herstellers, nicht aus dem Repository der Action.
- Ohne die Eingabe `github_token` tauscht sie ein OIDC-Token des Jobs beim Hersteller gegen ein Token seiner GitHub-App. Das braucht `id-token: write` und die installierte App. Mit `github_token` nimmt sie das übergebene Token.
- Pull Requests aus Forks überspringt sie seit Version 1.0.288 von selbst (`allow_fork_prs`, voreingestellt aus). Bots weist sie ab, solange `allowed_bots` leer ist.
- In der Voreinstellung prüft ein Modell jeden Aufruf eines Werkzeugs, den keine Regel erlaubt, und kann ihn zulassen («auto mode»). Eine feste Liste gilt nur mit `--permission-mode default`.
- Mit einer Eingabe `prompt` und ohne `track_progress` läuft sie im Agent-Modus. Dann schreibt sie selbst keinen Kommentar und gibt mit `--json-schema` ein JSON als Ausgabe `structured_output` zurück.
- Releases erscheinen fast täglich, zwischen dem 13.11.2026 und dem 30.11.2026 waren es zwanzig.

Die eigene Action des Herstellers für Sicherheitsdurchsichten, `anthropics/claude-code-security-review`, hatte am selben Tag keine Releases. Sie installiert bei jedem Lauf Claude Code in der neuesten Version über npm, Python-Pakete mit offenen Versionsbereichen und Node.js 18, das sein Lebensende erreicht hat.

Ein Secret des Repositorys erreicht jeder Workflow, der auf einem Branch dieses Repositorys läuft, auch einer, den ein Pull Request selbst ändert. Bedingungen im Workflow schützen das Secret davor nicht. Pull Requests aus Forks erhalten keine Secrets.

## Optionen

1. **Keine Durchsicht durch ein Modell:** Nichts ändert sich, eine zweite Durchsicht fehlt weiter.
2. **`anthropics/claude-code-security-review`:** für genau diesen Zweck gebaut, aber ohne Releases und mit Installationen ohne feste Version in jedem Lauf. Das widerspricht ADR 0021 an mehreren Stellen.
3. **`anthropics/claude-code-action` in einem Job:** Der Job liest, hält den Schlüssel und schreibt den Kommentar selbst. Einfach, aber Schlüssel und Schreibrecht lägen beim Modell, das Text aus dem Pull Request liest.
4. **`anthropics/claude-code-action` in zwei Jobs:** Der eine hält den Schlüssel und liest nur, der andere schreibt den Kommentar und hat keinen Schlüssel.

## Entscheid

Gewählt ist die vierte Option. Dieses ADR löst ADR 0050 ab und übernimmt dessen Entscheid, Konsequenzen und Umsetzung und damit den von ADR 0021 unverändert. Ersetzt werden nur drei Sätze aus ADR 0021: Neben dem Job von OpenSSF Scorecard hat auch der Job `comment` ein Recht zu schreiben. Der Satz, dass kein Job Secrets nutzt, erhält eine Ausnahme für das eine Secret im Job `review`. Und mit genau einer SHA stehen in der Positivliste der Organisation nicht mehr nur die Actions von Scorecard, sondern auch die Action der Durchsicht und `oven-sh/setup-bun`. Beide Jobs stehen in `.github/workflows/security-review.yml`.

- **Nur beratend:** Ergebnis ist ein Kommentar am Pull Request. Der Workflow ist keine Pflichtprüfung im Ruleset. Ein Lauf, der scheitert oder übersprungen wird, hält keinen Merge auf.
- **Nur Branches dieses Repositorys:** Der Workflow läuft nur bei `pull_request` mit `opened`, `synchronize`, `reopened` und `ready_for_review`, nie bei `pull_request_target`, `workflow_run` oder Kommentaren. Der Job `review` läuft nur für Pull Requests aus Branches dieses Repositorys, nicht für Entwürfe und nicht für Pull Requests von Renovate, und `comment` nur nach ihm. Die Action überspringt Forks zusätzlich selbst. `allow_fork_prs`, `allowed_bots`, `allowed_non_write_users` und `restrict_untrusted_prs` behalten ihre Voreinstellung.
- **`review`:** `contents: read` und `pull-requests: read`. Ein Schritt vor der Action schreibt den Diff zwischen der Basis und dem Testmerge in eine Datei im Arbeitsbaum und bricht ab, wenn die Variable des Modells kein schlichter Name ist, weil sie in die Optionen der Action eingeht. Das Secret `ANTHROPIC_API_KEY` steht nur in der Eingabe `anthropic_api_key` der Action. Sie erhält das Token des Jobs als `github_token`, also keine GitHub-App des Herstellers und kein OIDC-Token. Claude Code läuft mit `--permission-mode default` und ohne eine Regel, die ein Werkzeug erlaubt. Ohne Rückfrage lässt dieser Modus nach der Dokumentation von Claude Code nur das Lesen von Dateien im Arbeitsbaum zu, und jede Rückfrage wird in diesem Lauf abgelehnt. Die Einstellung `blockReadsOutsideWorkingDirectories` lässt die Werkzeuge für Dateien jeden Pfad ausserhalb des Arbeitsbaums ablehnen. Verboten sind ausserdem ausdrücklich die Shell, Änderungen an Dateien, Zugriffe auf das Web und das Lesen unter `/proc` und `/sys`, wo Prozesse ihre Umgebung samt Schlüssel zeigen. Das Ergebnis ist ein JSON nach dem Schema im Workflow.
- **`comment`:** nur `pull-requests: write`, kein Secret, kein Checkout und keine Action, nur das Skript im Workflow mit `bash`, `jq` und `gh` des Runners. Es prüft die Form des JSON, weist ein Ergebnis zurück, das wie ein Schlüssel der API oder ein Token von GitHub aussieht, auch hinter den Escapes von JSON, maskiert jedes Zeichen mit einer Bedeutung in Markdown, bricht Erwähnungen auf, kürzt lange Texte und schreibt oder aktualisiert genau einen markierten Kommentar.
- **Schlüssel und Modell:** Der Schlüssel stammt aus einem eigenen Workspace beim Anbieter mit Ausgabenlimit und wird vom Maintainer gesetzt. Das Modell kommt aus der Variable `SECURITY_REVIEW_MODEL` des Repositorys, nicht aus einer Datei im Repository. Ohne die Variable läuft keiner der beiden Jobs. Sie ist zugleich der Schalter, um die Durchsicht abzuschalten.
- **Lieferkette:** Die Action ist auf eine volle SHA gepinnt. Die Organisation erlaubt sie und `oven-sh/setup-bun` nur mit genau ihrer SHA. Renovate öffnet einen Pull Request für die Action erst nach einer Freigabe im Dependency Dashboard und übernimmt sie nie automatisch.

## Konsequenzen

- Wer den ganzen Entscheid zur Lieferkette lesen will, liest ADR 0021, ADR 0050 und dieses ADR zusammen. ADR 0050 trägt den Status «Abgelöst durch ADR 0077», sein Text bleibt unverändert. Verweise auf ADR 0021 und ADR 0050 in Code und Dokumentation bleiben stehen und meinen den Entscheid, den dieses ADR übernimmt.
- **Der Schlüssel auf Branches:** Wer einen Branch in dieses Repository pushen kann, also der Maintainer, die Renovate-App und wer eines dieser Konten übernimmt, kann einen Workflow schreiben, der den Schlüssel liest (Threat Model L5, L21, L25). Der Schaden ist das Ausgabenlimit, bis der Schlüssel widerrufen ist. Ein Environment mit einer Freigabe je Lauf hätte das verhindert, aber jeden Push auf einen Pull Request aufgehalten. Workload-Identity-Federation über OIDC hätte den dauerhaften Schlüssel ersetzt, ein solcher Workflow bekäme aber ebenfalls Tokens, nur kurzlebige.
- **Prompt-Injection:** Diff, Dateien, Titel und Beschreibung eines Pull Requests sind Text, den das Modell liest, darunter auch Fakten aus fremden Quellen wie die Texte des Doku-Index. Ein so gesteuertes Modell kann den Kommentar verfälschen, Befunde verschweigen oder erfinden. Es kann nicht schreiben, keinen Befehl ausführen und das Netz nur über die API des Anbieters erreichen. Der Kommentar ist ein Hinweis, keine Prüfung. Den Schlüssel gibt es im Job nur in der Umgebung der Prozesse unter `/proc`, ausserhalb des Arbeitsbaums. Diese Sperren setzt Claude Code selbst durch, nicht das Betriebssystem, und Regeln für `Read` gelten für Grep und Glob nach seiner Dokumentation nach bestem Bemühen. Gelänge es einem Modell trotzdem, den Schlüssel in sein Ergebnis zu schreiben, hielte `comment` ihn nur zurück, solange er erkennbar bleibt.
- **Was bei jedem Lauf aus dem Netz kommt:** das Installationsskript von Claude Code und die Prüfsumme der Binärdatei vom Server des Herstellers, Bun und die Pakete der Action mit Prüfsummen aus der gepinnten SHA. Wer den Server des Herstellers übernimmt, erreicht den Job `review` mit dem Schlüssel und dem Leserecht, nicht das Schreibrecht.
- **Der Runner:** `review` und `comment` vertrauen `bash`, `git`, `jq` und `gh` aus dem Image des Runners, wie jeder Job seinem `git`.
- **Renovate:** Dass Renovate einen übersprungenen Job als bestanden zählt und Pull Requests mit Automerge weiter selbst mergt, zeigt erst sein nächster solcher Pull Request.
- **Lizenzen:** Die Action und `oven-sh/setup-bun` stehen unter der MIT-Lizenz. Claude Code, das die Action bei jedem Lauf installiert, steht unter den Bedingungen des Herstellers. Es läuft nur in CI und kommt in kein Paket und kein Image.
- **Kosten:** Jeder Push auf einen Pull Request startet einen Lauf, ein neuer bricht den laufenden ab. Die Grenze setzt das Ausgabenlimit.
- **Aktualisierungen:** Neue Versionen der Action erscheinen fast täglich. Jede Übernahme braucht zuerst neue Einträge in der Positivliste der Organisation, auch für `oven-sh/setup-bun`, wenn sich dessen SHA in `action.yml` ändert.
- **Scorecard:** Die Prüfung «Token-Permissions» kann für das Schreibrecht des Jobs `comment` Punkte abziehen.
- Pull Requests aus Forks erhalten keine Durchsicht.

## Umsetzung

- Workflow: `.github/workflows/security-review.yml` mit den Jobs `review` und `comment`, keine Pflichtprüfung. Der Kommentar in `.github/workflows/scorecard.yml` nennt Scorecard als einzigen Job mit Schreibrecht auf `main`.
- Rechte und Secrets aller Workflows: `tests/workflows/permissions.test.mts` verlangt, dass jeder Workflow ohne Rechte beginnt, jeder Job genau `contents: read` erhält, ausser einer festen Liste mit Scorecard, `review` und `comment`, und dass genau eine Zeile ein Secret liest, `anthropic_api_key` in `review`. Er weist `pull_request_target`, `workflow_run` und `secrets: inherit` zurück, auch mit `on` in Anführungszeichen und mit einem Ausdruck über mehrere Zeilen. Eine Liste verbotener Änderungen an den echten Workflows muss vollständig gemeldet werden.
- Durchsicht: `tests/workflows/security-review.test.mts` hält die Form des Workflows fest: Auslöser, Einstellungen, Bedingungen, Schritte, gepinnte Actions, die Eingaben der Action, das Token des Jobs, jeden Ausdruck `${{ … }}` des Workflows, die Optionen von Claude Code und dass `comment` nur sein Skript ausführt, mit einer Liste verbotener Änderungen. Er führt beide Skripte aus: das, das den Diff schreibt und die Variable prüft, in einem Repository mit zwei Commits, und das von `comment` mit einem nachgebauten `gh`, das seinen Filter mit dem echten `jq` anwendet: neuer Kommentar, Aktualisierung des letzten, Maskierung, Kürzung und keine Veröffentlichung bei einem Schlüssel oder Token, einer anderen Form, einer unklaren Kennung oder einem Fehler von `gh`.
- Renovate: `.github/renovate.json5` nennt die Action in der Regel für Actions mit genau einer SHA und verlangt für sie eine Freigabe im Dependency Dashboard. `tests/toolchain.test.mts` verlangt, dass jede Action eines Jobs mit Schreibrecht oder Secret ausser `actions/checkout` in dieser Regel steht.
- Positivliste der Organisation, Secret, Variable, Ausgabenlimit und dass Actions keine Pull Requests freigeben dürfen: Einstellungen, als belegt mit Datum in `docs/STATUS.md`.
