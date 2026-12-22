# Mitwirken

Danke, dass Sie zu Ecclium beitragen möchten. Diese Seite beschreibt, wie ein Beitrag aussieht, den das Projekt übernehmen kann.

Ecclium steht am Anfang. Den aktuellen Stand finden Sie in [docs/STATUS.md](docs/STATUS.md). Bevor Sie eine grössere Änderung beginnen, eröffnen Sie bitte ein Issue, damit der Zuschnitt vorher geklärt ist. Sicherheitslücken melden Sie nicht in einem Issue, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Developer Certificate of Origin

Ecclium verlangt kein Contributor License Agreement (CLA), mit dem Sie dem Projekt Rechte über die Apache License 2.0 hinaus einräumen. Stattdessen bestätigen Sie mit jedem Commit das Developer Certificate of Origin 1.1 (DCO) der Linux Foundation: Sie dürfen den Beitrag unter der Apache License 2.0 einreichen, unter der Beiträge eingehen. Verbindlich ist der englische Wortlaut:

```text
Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

Sinngemäss auf Deutsch, ohne rechtliche Verbindlichkeit: Mit Ihrem Beitrag bestätigen Sie,

- (a) dass Sie ihn ganz oder teilweise selbst erstellt haben und ihn unter der Open-Source-Lizenz einreichen dürfen, die in der Datei genannt ist, oder
- (b) dass er auf früherer Arbeit beruht, die nach Ihrem besten Wissen unter einer passenden Open-Source-Lizenz steht, und dass Sie nach dieser Lizenz berechtigt sind, diese Arbeit mit Änderungen, die ganz oder teilweise von Ihnen stammen, unter derselben Open-Source-Lizenz einzureichen (es sei denn, Sie dürfen sie unter einer anderen Lizenz einreichen), wie in der Datei angegeben, oder
- (c) dass Sie ihn unverändert und direkt von einer Person erhalten haben, die (a), (b) oder (c) bestätigt hat,
- (d) und dass Sie verstehen und damit einverstanden sind: Projekt und Beitrag sind öffentlich, und ein Nachweis des Beitrags samt den Personendaten, die Sie mitschicken, auch Ihrem Sign-off, wird dauerhaft aufbewahrt und darf im Einklang mit dem Projekt oder den beteiligten Open-Source-Lizenzen weitergegeben werden.

Die Open-Source-Lizenz, unter der Sie einreichen, ist für Ecclium die Apache License 2.0, ihr Text liegt in [LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt). Das Projekt selbst steht unter der Elastic License 2.0, die keine Open-Source-Lizenz ist, und gibt Ihren Beitrag mit dem übrigen Quellcode unter ihr weiter. Rechte über die Apache License 2.0 hinaus räumen Sie ihm nicht ein ([ADR 0058](docs/adr/0058-elastic-license-2-0.md)).

Das Sign-off ist eine Zeile am Ende der Commit-Message. Git setzt sie mit `git commit -s`:

```text
Signed-off-by: Max Mustermann <max.mustermann@example.org>
```

Name und E-Mail-Adresse im Sign-off müssen zum Autor oder zur Autorin des Commits passen. Ein Pseudonym ist in Ordnung, wenn es dauerhaft zu Ihnen gehört, etwa Ihr GitHub-Konto mit der dazugehörigen noreply-Adresse. Anonyme Beiträge nimmt das Projekt nicht an. Die Adresse im Sign-off wird öffentlich. Wenn Sie Ihre private Adresse nicht zeigen möchten, verwenden Sie die noreply-Adresse von GitHub.

## Commits und Pull Requests

- Commit-Messages auf Englisch nach Conventional Commits 1.0.0, etwa `fix: reject tokens without prefix` oder `docs(adr): record the node line`.
- Kleine Commits, die je eine Sache ändern.
- Pull Requests werden per Squash gemergt. Der Titel des Pull Requests wird zum Titel des Commits auf `main` und folgt deshalb ebenfalls Conventional Commits, mit einem der Typen `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` oder `test`. Die Nachrichten der zusammengefassten Commits samt Sign-off stehen darunter.
- Jeder Commit trägt das Sign-off seiner Autorin oder seines Autors. Der Git-Hook aus der Einrichtung weist einen Commit ohne Sign-off ab, in CI prüft der Job `dco` jeden Commit des Pull Requests. Ausgenommen ist nur ein Merge-Commit mit genau zwei Eltern, der nichts ausser dem Zusammenführen enthält, wie ihn «Update branch» auf GitHub erzeugt. Während eines Merges prüft der Hook das Sign-off nicht, das übernimmt der Job `dco`. Ein fehlendes Sign-off setzen Sie nachträglich mit `git rebase --signoff origin/main`, in einem Fork mit dem Remote des Projekts, etwa `upstream/main`, und übertragen den Branch danach mit `git push --force-with-lease`.
- Jede neue Abhängigkeit wird im Commit begründet: Zweck, Lizenz, erwogene Alternativen. Eine kleine Zahl von Abhängigkeiten ist ein Qualitätsmerkmal.

Pull Requests aus Branches dieses Repositorys, ausser Entwürfen und denen von Renovate, erhalten zusätzlich eine beratende Sicherheitsdurchsicht durch ein Sprachmodell, als Kommentar am Pull Request ([ADR 0077](docs/adr/0077-sicherheitsdurchsicht-in-ci.md)). Sie ist keine Pflichtprüfung und ersetzt keine Durchsicht durch eine Person. Pull Requests aus Forks erhalten sie nicht, weil ihr Inhalt das Modell steuern könnte und Läufe aus Forks keinen Schlüssel erhalten. Sobald es eingeschaltet ist, schreibt dazu ein Code-Review mit dem offiziellen Plugin `code-review` von Claude Code einen zweiten Kommentar, einmal beim Öffnen, Wiederöffnen oder bei «Ready for review» ([ADR 0079](docs/adr/0079-code-review-in-ci.md)). Auch das ist keine Pflichtprüfung.

## Sprache

- Code, Bezeichner, Kommentare, Commit-Messages, Issues und Pull Requests auf Englisch.
- Texte für Menschen, also README, Dokumentation und Meldungen der Kommandozeile, auf Deutsch zuerst, nach Kapitel 9 der [Markenrichtlinie](brand/README.md): Anrede «Sie», Schweizer Schreibweise mit `ss`, Anführungszeichen «so», keine Geviertstriche, keine Ausrufezeichen.
- Kommentare erklären das Warum. Wo ein Architekturentscheid die Begründung trägt, nennen sie seine Nummer, etwa «ADR 0022». Die Entscheide stehen in [docs/adr/](docs/adr/README.md).

## Keine echten Daten

Dieses Repository ist öffentlich, und jeder Commit bleibt sichtbar. Deshalb gehören in Code, Tests, Beispiele, Protokollauszüge, Screenshots, Commit-Messages, Issues und Pull Requests:

- keine echten Hostnamen, Tenant-Namen, Subdomains, IP-Adressen, lokalen Pfade oder Benutzernamen,
- keine Namen, E-Mail-Adressen, Telefonnummern, Gruppen- oder Personen-IDs aus einer echten ChurchTools-Instanz,
- keine Tokens oder andere Zugangsdaten.

Verwenden Sie Platzhalter: `https://example.church.tools`, `demo-tenant`, `person-id-1`, `max.mustermann@example.org`, `10.0.0.0/8`. Testdaten sind vollständig erfunden.

Zitieren Sie Quellen ohne Host: mit Titel, Version und Abschnitt, bei der ChurchTools-API mit Version und `operationId`.

Ein Git-Hook aus der Einrichtung unten prüft jeden Commit und jede Commit-Message mit gitleaks. Er sucht nach Zugangsdaten, Hosts unter `church.tools`, internen Hostnamen, IPv4- und IPv6-Adressen, E-Mail-Adressen, Telefonnummern aus der Schweiz, Liechtenstein, Deutschland und Österreich, AHV-Nummern, IBAN und Home-Pfaden. Dazu kommen Dateien, die nie ins Repository gehören, etwa `.env`, Schlüssel oder Datenexporte. Welche Platzhalter die Prüfung durchlässt, steht am Anfang von `.gitleaks.toml`. Er prüft auch die Namen der Dateien und weist Binärdateien und die üblichen Exportformate ausserhalb von `brand/` zurück, weil gitleaks Binärdateien nicht liest. Namen, IDs und ChurchTools-Instanzen auf einer eigenen Domain erkennt er nicht. Ein Kommentar `gitleaks:allow` schaltet einen Fund nicht ab, und eine Datei `.gitleaksignore` weisen Hook und CI zurück. Er fängt Versehen ab, Ihre eigene Durchsicht ersetzt er nicht.

## Fremder Quelltext und Clean Room

Fremder Quelltext wird nicht in den Kern kopiert, auch nicht unter einer freien Lizenz. Ist eine Ausnahme nötig, wird sie vorher entschieden, im Code markiert und in `NOTICE` mit Quelle und Lizenz vermerkt ([ADR 0058](docs/adr/0058-elastic-license-2-0.md)).

Das gilt besonders für andere quelloffene MCP-Server für ChurchTools. Ecclium übernimmt aus ihnen keinen Quelltext, auch keine einzelnen Funktionen oder Tests, auch nicht unter einer freien Lizenz wie MIT. Ideen, der Zuschnitt von Tools und Namensschemata dürfen einfliessen, Code nicht. So bleibt die Herkunft jeder Zeile im Kern klar. Für den Fork eines dieser Projekte, den der Maintainer betreibt, gilt zusätzlich die Trennung aus [ADR 0017](docs/adr/0017-clean-room-gegenueber-fork.md). Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools.

Beobachtungen an der ChurchTools-API selbst sind willkommen. Beschreiben Sie dann das Verhalten der API, nicht fremden Code.

## Zusage für den freien Kern

Was einmal im freien Kern war, bleibt dort. Die Zusage und was sie absichert, stehen in [PROMISE.md](PROMISE.md).

## Einrichtung

Node.js und alle Werkzeuge sind in `mise.toml` gepinnt, ihre Prüfsummen stehen in `mise.lock`. Sie brauchen dafür nur mise, den Versionsmanager, über den das Projekt alle Werkzeuge bezieht.

1. Installieren Sie die Werkzeuge im Locked-Modus. mise verlangt dann für jedes Werkzeug einen Eintrag mit Download-Adresse für Ihre Plattform in `mise.lock` und prüft beim Herunterladen die Prüfsumme, die dort steht:

   ```sh
   MISE_LOCKED=1 mise install
   ```

   `mise.lock` enthält Einträge für Linux auf x64 und macOS auf arm64. Auf anderen Plattformen bricht die Installation im Locked-Modus ab. Eröffnen Sie dann bitte ein Issue, damit die Plattform geprüft in `mise.lock` aufgenommen wird.

2. Installieren Sie die Abhängigkeiten mit dem gepinnten pnpm:

   ```sh
   mise exec -- pnpm install
   ```

   pnpm installiert nur Versionen, die seit mindestens drei Tagen veröffentlicht sind, und führt keine Install-Skripte aus. Die übrigen Schutzeinstellungen stehen mit Begründung in `pnpm-workspace.yaml`.

3. Richten Sie die Git-Hooks ein. Die Hooks und `pnpm ci:local` brauchen Git 2.41 oder neuer, sonst scheitert die Prüfung auf Binärdateien:

   ```sh
   mise exec -- lefthook install
   ```

4. Prüfen Sie, ob die Hooks laufen: Beim nächsten Commit erscheint die Ausgabe von lefthook mit den Schritten `secrets`, `file-names`, `binary-files`, `ignore-file` und `format`, danach für die Commit-Message `secrets` und `sign-off`, und gitleaks meldet «no leaks found». Fehlt die Ausgabe, sind die Hooks nicht aktiv. Meldet ein Schritt «command not found», fehlt mise im Pfad.

## Prüfungen

Vor einem Pull Request muss dieser Befehl ohne Fehler durchlaufen:

```sh
mise exec -- pnpm check
```

Er prüft nacheinander Formatierung, Typen, Lint und die Architekturregeln, danach drei Dinge, die über den Code hinausgehen: die Lizenzen der Abhängigkeiten aller Pakete im Workspace, die Schutzeinstellungen von pnpm und die relativen Links in der Dokumentation. Zuletzt laufen die Tests. Die einzelnen Schritte gibt es auch als eigene Befehle, etwa `pnpm lint`, `pnpm check:arch`, `pnpm test` oder `pnpm check:licenses`. `pnpm format` behebt die Formatierung. Hat sich ein Tool oder eine Variable geändert, führen Sie `pnpm docs:generate` aus. Der Befehl schreibt die Referenzen `docs/tools.md` und `docs/configuration.md` neu. Ein Test vergleicht beide mit dem Code und scheitert, solange sie veraltet sind.

Dabei gilt:

- Jede exportierte Funktion und jeder exportierte Typ braucht einen Dokumentationskommentar (JSDoc) mit Zweck, Parametern, Ergebnis und Fehlerfällen. Exportierte Funktionen und Klassen der Pakete brauchen zusätzlich ein Beispiel. ESLint prüft das.
- Im Code der Pakete ist `console` verboten. Im Betrieb über stdio gehört stdout dem MCP-Protokoll: Auf stdout und stderr schreiben nur die Orte, die `tests/architecture/boundaries.json` nennt, also der Logger und die Meldungen der Kommandozeile (ADR 0053). Das MCP-SDK importieren nur der Mount in `packages/core/src/mcp/` und der Server. Tools, Prompts, Ressourcen und Handler registriert nur `packages/core/src/mcp/mount.ts` (ADR 0024). Im Paket für Tests gilt eine benannte Ausnahme für den Spike zu Elicitation in `packages/testkit/src/mcp-spike/`: Er importiert das SDK, sein `server.ts` registriert, und sein Start `stdio.ts` schreibt sein Protokoll auf stderr (ADR 0053). Netzverbindungen öffnet nur der ausgehende Weg in `packages/core/src/http/` (ADR 0022). Einen Transport baut nur die Composition Root über den Subpfad `./http` von core, und nur sie erreicht über den Subpfad `./composition` den Zeilenschreiber für stderr, Logger und Senke des Audits (ADR 0054). Das Testdouble auf dem `MockAgent` baut nur `packages/testkit/src/http-double/` über `./http/testing`, und kein Code der Pakete lädt `node:diagnostics_channel` (ADR 0056). Kein Modul der Pakete importiert `node:process`, und im ausgelieferten Code lädt `node:util` nur der Befehl der Kommandozeile für `parseArgs`, weil beide fd 2 nicht blockierend machen. Prüfungen von Typen kommen aus `node:util/types` (ADR 0054). Der Code der Pakete hält keinen veränderlichen Zustand auf Modulebene, Tests ausgenommen. Ein Modul mit Ausnahme braucht ein eigenes ADR (ADR 0051). Kein Kommentar `eslint-disable` schaltet eine dieser Regeln ab.
- Welches Paket welches importieren darf, steht ebenfalls in `tests/architecture/boundaries.json` (ADR 0022). `pnpm check:arch` prüft jeden Import mit dependency-cruiser, ESLint prüft Ausgaben, das Laden von Modulen, das SDK, Netzverbindungen und Zustand auf Modulebene. Zu jeder Regel gibt es unter `tests/architecture/` einen Test mit einem Beispiel, das sie verletzt.
- Tests bauen keine Verbindung nach aussen auf (ADR 0052). Eine Sperre im Testprozess lässt jeden Test scheitern, der eine andere Adresse als `127.0.0.1` oder `::1` anspricht, einen Namen auflöst, auch `localhost`, einen TCP-Server auf einer anderen Adresse öffnet oder einen Worker-Thread startet, auch wenn der Code den Fehler abfängt. Kindprozesse mit Node.js erben die Sperre. Ein Test, der einen Server braucht, bindet ihn an `127.0.0.1` oder `::1` und spricht ihn über diese Adresse an. Startet ein Test ein Programm, das seine Umgebung selbst prüft, gibt er ihm mit `withoutNetworkGuard` aus `tests/support/no-network.mts` eine Umgebung ohne die Sperre. Ebenso startet ein Test, der prüft, ob ein Deskriptor blockiert, sein Kind mit einer eigenen Umgebung ohne die Sperre, denn sie lädt `node:process` und macht fd 2 nicht blockierend, wenn fd 2 eine Pipe oder ein Socket ist.
- Abhängigkeiten werden auf eine genaue Version gepinnt, nicht auf einen Bereich. Zur Laufzeit sind nur freizügige Lizenzen erlaubt, für Werkzeuge der Entwicklung einige mehr. Die Listen stehen in `scripts/check-licenses.mts`. Die Prüfung sieht, was pnpm installiert, also jedes Paket im Lockfile. Code, den eine Abhängigkeit in ihre eigenen Dateien bündelt, steht nicht im Lockfile und bleibt ihr verborgen. Für das MCP-SDK führt ADR 0053 diesen Code mit Lizenz und bekannten Schwachstellen auf. Ein Test gleicht die Liste mit dem installierten Paket ab und meldet sich bei jeder neuen Version des SDK.
- Eine Ausnahme vom Mindestalter von drei Tagen gibt es nur für Sicherheitskorrekturen, als genaue Version in `pnpm-workspace.yaml` mit einem Kommentar direkt darüber, der mit dem Datum beginnt und den Grund nennt. `pnpm check` weist eine Ausnahme ohne diese Angaben ab.
- Ein Override unter `overrides` in `pnpm-workspace.yaml` gibt einer Abhängigkeit einer Abhängigkeit eine andere Version, als deren Bereich erlaubt. Es gibt ihn nur für eine Sicherheitskorrektur, die die Abhängigkeit noch nicht übernommen hat: für ein Paket, wahlweise mit dem Bereich, den er ersetzt, auf eine genaue Version aus der Registry, auf einer eigenen Zeile mit einem Kommentar mit Datum und Grund direkt darüber. Der Kommentar sagt auch, wann der Override wegfällt. `pnpm check` weist jede andere Form ab, auch einen Bereich, eine Adresse oder `link:` als Ziel, und einen Override, den pnpm anwendet, der aber nicht so in der Datei steht.

### Produktpaket

`pnpm run product:pack` baut nach `pnpm run build` die beiden Tarballs in `dist/pack/`: das Produkt `@ecclium/mcp-churchtools` mit der gebündelten Kommandozeile und die Schnittstelle für Erweiterungen `@ecclium/mcp-churchtools-plugin-api` ([ADR 0075](docs/adr/0075-produktpaket.md)). Der Befehl entpackt beide wieder, prüft Dateien, Manifeste, jeden Import des Bündels, den Start über stdio, Pfade des Rechners, Rohquellen des Doku-Index und Geheimnisse mit gitleaks und startet das Bündel ohne Netz. Er veröffentlicht nichts, beide Manifeste bleiben `private`. CI führt ihn in `check`, `compat` und `minimum` aus.

`pnpm run selfhost:pack` legt danach das Bundle für das Self-Hosting als `ecclium-selfhost-<Version>.tar.gz` daneben ([ADR 0082](docs/adr/0082-aktualisieren-im-self-hosting.md)). Eine neue Datei in `deploy/selfhost/` gehört auch in die Liste in `scripts/selfhost/pack.mts`; ein Test verlangt sie.

Die Tarballs gehören zusammen: Das Produkt hängt nur von `zod` und genau der Version der Schnittstelle ab, die daneben liegt. Eine Installation beider Tarballs mit npm holt `zod` aus der Registry, braucht also Netz, und läuft deshalb nicht in CI. Von Hand prüfen Sie sie so in einem leeren Container, aus dem Ordner des Repositorys:

```sh
docker run --rm -v "$PWD/dist/pack:/pack:ro" -w /tmp node:24-trixie-slim sh -c 'npm install --ignore-scripts --no-audit --no-fund /pack/ecclium-mcp-churchtools-plugin-api-*.tgz /pack/ecclium-mcp-churchtools-[0-9]*.tgz && npx --no-install ecclium --version'
```

### In CI

Für jeden Pull Request laufen die folgenden Prüfungen. Jede ist Pflicht für den Merge nach `main`:

| Prüfung                  | Was sie prüft                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow-lint`          | Die Workflows mit actionlint und shellcheck, dazu zizmor ab mittlerer Schwere. In CI prüft zizmor auch, ob jede gepinnte SHA zur Action und zur Version im Kommentar passt.                                                                                                                                                                                                                                                                                                                  |
| `secret-scan`            | Die Geschichte bis zum geprüften Commit, die Dateien, alle Dateinamen und die Nachrichten aller Commits bis dorthin mit gitleaks, dazu Binär- und Exportdateien ausserhalb von `brand/`.                                                                                                                                                                                                                                                                                                     |
| `check`                  | Build, das Packen und Prüfen des Produktpakets und die Prüfungen von `pnpm check` mit der Version von Node.js für die Entwicklung, von den Tests alle ausser denen unter `tests/architecture/`, in einem Netz-Namensraum nur mit Loopback (ADR 0052).                                                                                                                                                                                                                                        |
| `compat`                 | Dasselbe mit der nächsten Linie von Node.js.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `minimum`                | Dasselbe mit der ältesten unterstützten Version von Node.js.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `coverage-security-core` | Build und die Tests mit Abdeckung, im selben Netz-Namensraum. 18 Ordner des Sicherheitskerns, darunter die Maskierung und der ausgehende Weg, sind zu 100 Prozent abgedeckt (siehe `vitest.config.mts`), ganz `packages/core/src/` zu mindestens 80 Prozent. Lokal: `pnpm run coverage:security`.                                                                                                                                                                                            |
| `architecture`           | Die Tests unter `tests/architecture/`, einmal mit der Version von Node.js für die Entwicklung, im selben Netz-Namensraum: unter anderem die Grenzen der Pakete und Orte, jede Regel von dependency-cruiser und der Architektur in ESLint mit einem Beispiel, das sie verletzt, und die Exporte der Pakete. Lokal: `pnpm run test:architecture`.                                                                                                                                              |
| `e2e`                    | Den Vertrag des Runner-Containers mit Docker Compose: der gebaute Runner im Image von Node.js, Squid aus der Vorlage und Stellvertreter für ChurchTools und ein Modell (ADR 0036). Lokal: `pnpm run e2e`.                                                                                                                                                                                                                                                                                    |
| `image-smoke-amd64`      | Die beiden Images aus den Tarballs, gebaut und in Docker geprüft: Benutzer, Entrypoint und Healthcheck, der Server mit `/healthz`, Host-Liste und Token, der Runner gegen die Stellvertreter aus `e2e`, Speicher und Prozesse, dann das Bündel `deploy/selfhost/` hinter Caddy (ADR 0078), danach der Scan der Images und der SBOMs beider Tarballs mit Grype (ADR 0038, ADR 0040). Lokal: `pnpm run image:build && pnpm run image:smoke && pnpm run selfhost:check && pnpm run image:scan`. |
| `image-smoke-arm64`      | Dasselbe auf arm64.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `deps-review`            | Neue oder geänderte Abhängigkeiten auf bekannte Schwachstellen.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `pr-title`               | Den Titel nach Conventional Commits und mit gitleaks.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `dco`                    | Das Sign-off jedes Commits und die Commit-Messages mit gitleaks.                                                                                                                                                                                                                                                                                                                                                                                                                             |

`secret-scan`, `pr-title` und `dco` scheitern ausserdem, solange irgendwo eine Datei `.gitleaksignore` liegt, weil gitleaks sie von sich aus liest und eine Zeile darin jeden Fund abschaltet.

`lockfile-provenance` ist keine Pflichtprüfung. Der Job meldet jede neue Version im Lockfile, die ohne Herkunftsnachweis über einen vertrauenswürdigen Herausgeber erschienen ist. Renovate mergt eine solche Aktualisierung dann nicht von selbst. Sehen Sie sich die genannten Pakete an, bevor Sie von Hand mergen. Nehmen Sie den Job nie als Pflichtprüfung ins Ruleset auf: Das Ruleset kennt keine Ausnahmen, und Sie könnten solche Aktualisierungen sonst auch selbst nicht mehr mergen.

Nach dem Merge laufen die Jobs aus `ci.yml` ausser `deps-review` und `lockfile-provenance` noch einmal auf `main`. `secret-scan` prüft dann auch die Nachricht des Squash-Commits, die sich im Dialog des Merge ändern lässt. Ein Fund dort steht schon auf `main` und wird nach ADR 0014 als Vorfall behandelt.

Dieser Befehl führt lokal aus: die Prüfung der Workflows, zizmor dabei ohne Netz, den Scan der Geschichte, der Dateinamen und der Commit-Messages mit gitleaks, die Prüfung auf Binär- und Exportdateien ausserhalb von `brand/` sowie auf allen drei Versionen von Node.js Build und die Prüfungen von `pnpm check` ohne die Tests unter `tests/architecture/`, diese einmal mit der Version für die Entwicklung. Den Scan der Dateien, die Prüfung der Abhängigkeiten, Titel und Sign-off prüft nur CI.

```sh
mise exec -- pnpm ci:local
```

Er braucht die Versionen von Node.js für `compat` und `minimum`. Installieren Sie sie einmal mit `MISE_ENV=compat MISE_LOCKED=1 mise install` und `MISE_ENV=minimum MISE_LOCKED=1 mise install`.

## Für Maintainer: Pull Requests aus Forks

Workflows aus einem Fork laufen erst, wenn eine Maintainerin oder ein Maintainer sie mit «Approve and run» freigibt. Die Prüfungen laufen dann mit dem Code aus dem Pull Request: Wer ein Prüfskript, einen Workflow oder eine Konfiguration ändert, kann damit die eigene Prüfung grün machen. Die Prüfungen schützen vor Versehen, gegen Absicht schützen nur die Freigabe und die Durchsicht ([ADR 0021](docs/adr/0021-supply-chain-baseline.md)).

Sehen Sie sich vor der Freigabe diese Teile des Diffs an. Jede Änderung dort verlangt, dass Sie sie verstanden haben, bevor der Lauf startet:

- `.github/**`. Eine neue Workflow-Datei ist ein Stoppsignal.
- `scripts/**`, besonders `scripts/ci/**`.
- `.gitleaks.toml` und `lefthook.yml`.
- `.gitleaksignore` an jedem Ort, auch wenn die Prüfungen sie abweisen.
- Alles, was mise liest: `mise*.toml`, `mise*.lock`, `.mise*.toml`, `mise/`, `.mise/`, `.config/` und `.tool-versions`. Die Action, die mise in CI installiert, erklärt jede Konfigurationsdatei von mise im Arbeitsverzeichnis für vertrauenswürdig und übernimmt aus diesen Dateien Umgebungsvariablen und Pfade für alle folgenden Schritte eines Jobs. Jeder Befehl, den mise auf Anweisung dieser Dateien ausführt, etwa ein Skript unter `[env]` oder ein Hook, erhält das Token des Jobs und kann es über `$GITHUB_ENV` an diese Schritte geben, auch wenn das Skript ausserhalb dieser Pfade liegt. Ein Eintrag unter `[env]`, der `MISE_GITHUB_TOKEN` ausliest, gibt es mit der Umgebung weiter (ADR 0050).
- `package.json` samt `scripts`, `packages/*/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.npmrc` und `.pnpmfile.*`. pnpm lädt keine Datei `.pnpmfile.*`, solange `pnpm-workspace.yaml` `ignorePnpmfile: true` enthält und nichts die Umgebungsvariable `pnpm_config_ignore_pnpmfile` setzt, etwa ein Eintrag unter `[env]` in einer Datei von mise. Sonst führt pnpm eine solche Datei bei jedem Befehl aus, auch bei der Installation in CI und wenn Install-Skripte gesperrt sind.
- Ein neuer Name in der Regel, mit der Renovate automatisch übernimmt (`.github/renovate.json5`). Der Pull Request belegt, dass die gepinnte Version und die Versionen, auf die Renovate wartet, mit Herkunftsnachweis über einen vertrauenswürdigen Herausgeber erschienen sind, in den Daten der Registry also mit `dist.attestations.provenance` und `_npmUser.trustedPublisher`.
- Einstellungen für Editoren in `.vscode/`.
- Konfigurationen der Prüfungen: `eslint.config.mjs`, `.dependency-cruiser.mjs`, `vitest.config.mts`, `tsconfig*.json`, `.prettierrc.json` und `.prettierignore`, dazu jede Konfiguration von ESLint oder Prettier in einem Unterordner.
- Tests der Regeln und Prüfungen: `tests/architecture/**`, `tests/fixtures/network/**`, `tests/hooks/**`, `tests/scripts/**`, `tests/support/**`, `tests/workflows/**` und `tests/toolchain.test.mts`. Jede Testdatei, auch unter `packages/`, läuft in CI mit allem, was sie importiert, und kann die Prüfungen verfälschen.

Dieselbe Durchsicht gilt, bevor Sie den Branch eines Pull Requests lokal auschecken. Hooks, Skripte, Prettier aus `node_modules` und die Konfiguration von mise laufen dann auf Ihrem Rechner, sobald Sie Git, mise oder pnpm aufrufen. Schaltet der Branch `ignorePnpmfile` aus, gilt das auch für eine Datei `.pnpmfile.*`. `pnpm run` installiert vorher, wenn `node_modules` nicht zum Lockfile passt.
