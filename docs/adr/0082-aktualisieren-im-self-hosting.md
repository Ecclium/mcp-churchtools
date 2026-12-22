# ADR 0082: Aktualisieren einer Installation im Self-Hosting, ergänzt ADR 0040, ADR 0078 und ADR 0080

- Status: Angenommen am 22.12.2026
- Datum: 19.12.2026
- Fällt vor: Phase 8

## Kontext

Ecclium bündelt Abhängigkeiten in ein Produktpaket und zwei Images. Wird in einer davon eine Schwachstelle bekannt, hilft der Fix im Repository einer Gemeinde erst, wenn ihre Installation die neue Fassung bekommt. Wer selbst betreibt, aktualisiert heute von Hand: Das Bundle baut die Images aus einem kopierten Kontext ([ADR 0078](0078-bundle-fuer-das-self-hosting.md)), und `ecclium doctor` meldet ein Image, dessen Kontext älter als 90 Tage ist ([ADR 0080](0080-pruefen-mit-doctor-und-einrichten-mit-init.md)). Einen geprüften Weg von einer Fassung zur nächsten gibt es nicht. [ADR 0040](0040-release.md) lässt ausdrücklich offen, wie eine Installation beim Update die Attestation prüft.

Festzulegen ist, wie eine Installation im Self-Hosting neue Fassungen erfährt, holt, prüft und bei einem Fehler zurückkehrt, ohne die Grundsätze zu verletzen, die schon gelten:

- **Nichts meldet sich beim Projekt.** Ecclium meldet nichts an das Projekt und nichts an den Lizenzgeber eines Zusatzmoduls ([ADR 0009](0009-positivliste-ausgehend.md)).
- **Positivliste im Code und Grenze im Netz.** Jedes Ziel, das ein Prozess von Ecclium erreicht, steht in der Konfiguration. Der Runner erreicht nur Squid und über ihn nur die Ziele der Liste ([ADR 0009](0009-positivliste-ausgehend.md), [ADR 0035](0035-proxy-und-grenze-im-netz.md)).
- **Gehärtete Container.** Die Images sind distroless, ohne Shell, schreibgeschützt und ohne Capabilities, und kein Dienst sieht den Socket von Docker ([ADR 0038](0038-container-images.md), [ADR 0078](0078-bundle-fuer-das-self-hosting.md)).
- **Ein Werkzeug, das schreibt.** Ecclium schreibt mit den Rechten eines Kontos in ChurchTools. Ein Wechsel der Fassung ändert, was dieses Konto tut.

Geprüft am 19.12.2026:

- **Veröffentlichte Images gibt es noch nicht.** Das Bundle nimmt `ecclium-mcp-churchtools-server:local` und `ecclium-mcp-churchtools-runner:local` mit `pull_policy: never`. Squid und Caddy stehen per Digest in der Compose-Datei. Der Entwurf von `release.yml` attestiert nur die beiden Tarballs und veröffentlicht nichts ([ADR 0040](0040-release.md)).
- **`gh attestation verify`** nimmt laut seinem Handbuch auch ein Image als `oci://…`, prüft mit `--signer-workflow` den Workflow, der signiert hat, und mit `--source-ref` den Ref, und liest mit `--bundle-from-oci` die Attestation aus der Registry statt über die API von GitHub. Für ein Image verlangt es eine Anmeldung bei der Registry. Ob die Prüfung eines öffentlichen Images ohne Konto bei GitHub gelingt, ist nicht geprüft.
- **Watchtower,** das bekannteste Werkzeug, das Container selbst aktualisiert, ist seit Dezember 2025 archiviert. Es arbeitet über den Socket von Docker im Container.
- **Hinweise zu Sicherheitslücken:** GitHub bietet für die Security Advisories eines einzelnen Repositorys keinen Feed an, nur einen globalen für die Advisory Database. Ob `releases.atom` eines Repositorys verlässlich alle Releases nennt, ist nicht geprüft.

## Optionen

1. **Nur Doku:** Die Anleitung nennt die Befehle für Holen, Prüfen und Neustart. Jeder Betreiber tippt sie selbst, und keine Aktualisierung ist geprüft.
2. **Ein Befehl im Prozess, etwa `ecclium update`:** Er müsste die Registry fragen und Container ersetzen. Das erste ist ein Ziel ausserhalb der Konfiguration und für den Runner hinter Squid nicht erreichbar, das zweite braucht den Socket von Docker im Container, also Rechte von root auf dem Host.
3. **Ein Container, der die anderen aktualisiert** (das Muster von Watchtower): bequem, aber ein Dienst mit dem Socket von Docker im Bundle und mit einem Weg ins Netz. Das Werkzeug, auf das dieses Muster zurückgeht, wird nicht mehr gepflegt.
4. **Ein Skript des Bundles auf dem Host,** das der Betreiber aufruft: Es holt die nächste Fassung per Digest, prüft ihre Herkunft, sichert den Zustand, startet neu und kehrt bei einem Fehler zurück. Die Prozesse von Ecclium bleiben dabei, wie sie sind.

## Entscheid

Gewählt ist die vierte Option, `deploy/selfhost/update.sh`.

- **Wo es läuft:** auf dem Host, als Benutzer des Betreibers mit Zugriff auf Docker, im Ordner des Bundles. Kein Prozess von Ecclium fragt je nach einer neuen Fassung, und kein Dienst des Bundles bekommt den Socket von Docker. Positivliste und Grenze im Netz bleiben unverändert: Die Registry erreicht nur der Docker-Daemon des Hosts, und nur, wenn der Betreiber das Skript aufruft.
- **Images per Digest:** Die Compose-Datei nimmt die Images von Server und Runner als `ghcr.io/ecclium/mcp-churchtools-server@sha256:…` und `ghcr.io/ecclium/mcp-churchtools-runner@sha256:…` aus `.env`. Ein Tag allein startet nie. Der Bau aus dem Kontext bleibt als Weg für Betreiber, die nichts holen wollen; für sie gilt dieses ADR nicht.
- **Kanal:** `update.sh` bleibt in der installierten Minor-Version. Es löst den Tag der Minor-Version, etwa `0.1`, in einen Digest auf und nimmt eine Patch-Version nur, wenn sie neuer ist als die installierte. Ein Wechsel der Minor-Version braucht `--minor <Version>`, weil eine 0.x-Minor die Konfiguration ändern darf und der Abschnitt «Handlungsbedarf für Betreiber» im Changelog zu lesen ist.
- **Bundle:** Bringt die neue Fassung eine geänderte Compose-Datei, andere Digests für Squid oder Caddy oder eine neue Vorlage für Squid, holt das Skript das Bundle der Fassung aus dem Release, prüft dessen Prüfsumme und Attestation, zeigt die Änderungen an Dateien des Bundles und wendet sie erst nach einer Bestätigung im Terminal an. Dateien des Betreibers, also `.env` ausser den Digests, `server.env`, `runner.env`, `config/`, `secrets/` und `egress/targets.conf`, ändert es nie.
- **Prüfung der Herkunft** (geändert am 22.12.2026, siehe Nachtrag): Vor jedem Wechsel prüft das Skript jeden neuen Digest gegen die Attestation aus `release.yml`, mit `Ecclium/mcp-churchtools` als Repository, `Ecclium/mcp-churchtools/.github/workflows/release.yml` als Workflow und dem Ref, den [ADR 0040](0040-release.md) für den Release festlegt, in genau dieser Schreibweise. Scheitert die Prüfung oder fehlt das Werkzeug, ändert das Skript nichts und endet mit einem Fehler. Eine Option, die Prüfung zu übergehen, gibt es nicht.
- **Sicherung:** Vor dem Wechsel hält das Skript den Runner an, mit den fünf Minuten für einen begonnenen Schreibvorgang aus [ADR 0078](0078-bundle-fuer-das-self-hosting.md), danach den Server, und sichert `.env`, `config/` und die beiden Volumes mit dem Zustand in einen Ordner `backup/<Zeitpunkt>/` des Bundles. Die Volumes der Tagesschlüssel sichert es nie.
- **Start und Urteil:** Das Skript schreibt die neuen Digests nach `.env`, behält die bisherigen als `…_PREVIOUS` und startet mit `docker compose up -d --wait`. Danach ruft es `cli config check` und `runner-cli config check --runner` auf. Ein Dienst, der nicht gesund wird, oder eine Konfiguration, die nicht lädt, löst den Rückfall aus. Das Ergebnis von `ecclium doctor` zeigt es an, ein Befund daraus löst keinen Rückfall aus, weil etwa ein bald ablaufendes Token nichts mit der Fassung zu tun hat.
- **Rückfall:** Das Skript hält die Dienste an, legt die Volumes mit dem Zustand der gescheiterten Fassung neben die Sicherung, spielt die Sicherung zurück, setzt die bisherigen Digests und startet. Was die gescheiterte Fassung ins Audit schrieb, bleibt so als eigene Datei erhalten. `update.sh --rollback` kehrt auch später von Hand zur vorigen Fassung zurück, mit dem Zustand nur auf ausdrücklichen Wunsch (`--restore-state`).
- **Nachsehen ohne Ändern:** `update.sh --check` nennt die installierte und die neueste Fassung im Kanal, ändert nichts und endet mit einem eigenen Exit-Code, wenn eine neuere bereitsteht. Ein Betreiber kann es selbst planen, etwa mit cron, und sich so benachrichtigen lassen. Das Bundle bringt dafür keinen Zeitgeber mit und wendet keine Fassung ohne Aufruf an, weil ein Werkzeug, das in ChurchTools schreibt, nicht unbeobachtet die Fassung wechseln soll.
- **`ecclium doctor`:** Der Befund zum Alter des Images bleibt bei 90 Tagen und ohne Netz ([ADR 0080](0080-pruefen-mit-doctor-und-einrichten-mit-init.md)). Neu nennt `doctor` ab 30 Tagen einen Hinweis, der nicht für den Exit-Code zählt, mit dem Aufruf von `update.sh --check`.
- **Hinweise zu Sicherheitslücken:** Das Projekt veröffentlicht jede behobene Lücke als Security Advisory des Repositorys und den Fix als Patch-Version, deren Notizen mit einem Abschnitt «Sicherheit» beginnen. `SECURITY.md` und die Anleitung für das Self-Hosting sagen, wie Betreiber davon erfahren: die Releases des Repositorys beobachten oder ihren Feed abonnieren. Einen Feed nur für die Advisories eines Repositorys bietet GitHub nicht an.
- **Andere Betriebsarten:** Wer Ecclium über npm oder mit `docker run` über stdio betreibt, aktualisiert mit seinem Paketmanager oder mit einem neuen Digest. Die Anleitung nennt dafür die Befehle der Prüfung. `update.sh` gilt nur für das Bundle.

### Nachtrag vom 22.12.2026: eine Prüfung, am Bundle

Geprüft am 22.12.2026 mit `gh` 2.108.0 ohne Anmeldung: `gh attestation verify` verlangt ein Konto, sobald es die Attestation selbst holt, für eine Datei wie für ein Image, auch mit `--bundle-from-oci`. Liegt die Attestation als Datei daneben (`--bundle`), fragt es nach keinem Konto. Die Prüfung aus dem Entscheid hätte also von jeder Gemeinde ein Konto bei GitHub verlangt.

- **Das Bundle ist eine Datei des Release:** `ecclium-selfhost-<Version>.tar.gz`, daneben ihre Attestation. `update.sh` prüft nur dieses Bundle, mit Repository, Workflow und Ref wie im Entscheid und mit der Attestation als Datei.
- **Es deckt die Images:** `images.env` im Bundle nennt die Version und die Digests von Server und Runner. Weil die Attestation das Bundle deckt und ein Digest das Image, braucht `update.sh` keine zweite Prüfung an den Images. Ihre eigene Attestation bekommen sie im Release trotzdem, für Betreiber ohne das Bundle.
- **Inhalt:** alle Dateien aus `deploy/selfhost/` unter den Namen einer Installation, dazu `images.env`, `LICENSE`, `NOTICE` und `LICENSES/Apache-2.0.txt`. Neue Digests für Squid und Caddy kommen nur mit einer neuen Fassung von Ecclium.
- **Eigene Änderungen an Dateien des Bundles** zeigt das Skript als Unterschied. Sie gehen mit der Bestätigung verloren und bleiben in der Sicherung. Ohne Terminal ändert es nichts.
- **Leere Digests:** Der Entwurf des Release kennt keine veröffentlichten Images. Ein Bundle mit leeren Digests weist `update.sh` zurück.

Erwogen und verworfen: das Bundle im Image des Servers, weil ein Image seinen eigenen Digest nicht nennen kann und vor der ersten Installation keines da ist, und eine Prüfsumme allein, weil sie die Herkunft nicht belegt.

## Konsequenzen

- `update.sh` setzt veröffentlichte Images mit Attestation in der Registry voraus. Es entsteht mit dem ersten Release in Phase 8, und `release.yml` muss die Images dafür attestieren und die Attestation in die Registry legen ([ADR 0040](0040-release.md)).
- Die Compose-Datei wechselt von lokal gebauten Images zu Images per Digest. Eine Installation aus der Zeit vor dem Release stellt einmal von Hand um.
- Der Host einer Gemeinde verbindet bei jedem Aufruf mit `ghcr.io`, und GitHub sieht seine Adresse. Das Projekt sieht davon nur, was GitHub für ein öffentliches Paket anzeigt, die Zahl der Downloads. Ein Prozess von Ecclium verbindet dafür nie.
- Ohne Aufruf bleibt eine Installation auf ihrer Fassung. Der Hinweis ab 30 Tagen und der Befund ab 90 Tagen in `doctor` sind der einzige Anstoss, der ohne Netz auskommt.
- Ein Update hält Server und Runner für einige Minuten an. Läuft ein Schreibvorgang des Runners länger als fünf Minuten, bricht Docker ihn ab; der Snapshot davor bleibt ([ADR 0078](0078-bundle-fuer-das-self-hosting.md)).
- **Restrisiken:**
  - `update.sh` läuft mit dem Zugriff auf Docker und damit mit Rechten von root auf dem Host. Es bleibt deshalb ein kurzes Skript ohne Abhängigkeiten ausser Docker, Compose und dem Werkzeug der Prüfung, und es führt keinen Code aus, den es geholt hat.
  - Die Prüfung vertraut GitHub, Sigstore und dem Workflow des Release. Wer Workflows in einen Branch des Repositorys schreiben kann, erzeugt Attestations, die nur Workflow und Ref von einer echten trennen ([ADR 0040](0040-release.md)).
  - Ein Rückfall über eine Minor-Version hinweg spielt den Zustand zurück und verliert, was danach geschah, ausser der beiseitegelegten Datei des Audits. Formate des Zustands, die eine neue Minor-Version ändert, liest die vorige womöglich nicht.
  - Ein Betreiber, der nie aktualisiert, bleibt verwundbar. Ecclium kann ihn ohne Verbindung nach aussen nur über `doctor` erinnern.

## Umsetzung

- **Hinweis in `ecclium doctor`, seit dem 22.12.2026:** `packages/cli/src/doctor/image.ts` und `texts.ts` geben ab 30 Tagen einen Hinweis, der nicht für den Exit-Code zählt. Er nennt für das Self-Hosting den Aufruf von `update.sh --check`.
- **Images aus `.env`, seit dem 22.12.2026:** `SERVER_DIGEST` und `RUNNER_DIGEST` in `.env` nennen nur den Digest; Registry und Name stehen fest in der Compose-Datei. Ein Tag an dieser Stelle ergibt keinen gültigen Namen, und Compose startet nichts. `pull_policy: never` bleibt: Compose holt nie selbst ein Image, das tut später `update.sh` nach der Prüfung. Sind die Variablen leer oder fehlen sie, nimmt das Bundle wie bisher die lokal gebauten Images. Eine Installation von vorher muss darum nichts umstellen, bis sie zu den veröffentlichten Images wechselt. `tests/selfhost-bundle.test.mts` prüft beide Fälle an der Compose-Datei, `selfhost:check` startet das Bundle per Digest.
- **`update.sh`, seit dem 22.12.2026:** `deploy/selfhost/update.sh` mit `--check`, dem Wechsel innerhalb der Minor-Version, `--minor`, Sicherung, Rückfall und `--rollback`, mit oder ohne `--restore-state`. Was der Entscheid offen lässt, ist so gelöst:
  - **Version:** Sie kommt aus dem Label `org.opencontainers.image.version` des Images. Der Digest deckt das Label, darum kann ein älteres Image nicht als neueres gelten. Den Tag löst `docker buildx imagetools` auf, ohne das Image zu laden. Server und Runner müssen dieselbe Version nennen.
  - **Herkunft:** nach dem Nachtrag am Bundle, siehe unten. Fehlt `gh` oder scheitert die Prüfung, ändert sich nichts.
  - **Sicherung der Volumes:** mit `tar` aus dem Image von Caddy, das im Bundle schon per Digest steht. Die Images von Ecclium und Squid haben kein `tar`. Fehlt das Image, weil Caddy nicht läuft, lädt das Skript es vor der ersten Änderung. Der Container dafür hat kein Netz.
  - **`config/` wird gesichert, aber nie zurückgespielt,** abweichend vom Entscheid: Beide Dienste binden den Ordner nur lesbar ein, die neue Fassung kann ihn also nicht geändert haben, und ein Zurückspielen nähme einen Kill-Switch weg, den jemand inzwischen gesetzt hat.
  - **Gescheiterter Zustand:** Er liegt in `backup/<Zeitpunkt>/gescheitert/`. Lässt er sich nicht ablegen, etwa weil die Platte voll ist, überschreibt das Skript ihn nicht und endet mit einem eigenen Exit-Code.
  - **Exit-Codes:** 0 erledigt oder nichts zu tun, 10 neuere Fassung bei `--check`, 1 Fehler ohne Änderung, 20 Rückfall gelungen, 21 Rückfall gescheitert, 64 falscher Aufruf.
  - **Unterbruch:** Ctrl-C oder eine abgebrochene Verbindung während des Wechsels löst den Rückfall aus. Ein Stromausfall nicht: Dann bleiben die Dienste angehalten, bis der Betreiber sie startet.
  - **Prüfung:** `tests/selfhost-update.test.mts` führt das Skript mit Stellvertretern für Docker, `gh` und `flock` aus, `selfhost:check` mit Docker, einer Registry auf dem Rechner und drei Versionen, von denen eine nie gesund wird.
- **Bundle als Datei, seit dem 22.12.2026:** `pnpm run selfhost:pack` (`scripts/selfhost/pack.mts`) schreibt das Bundle nach `dist/pack/`. Liste, Reihenfolge, Zeit und Rechte sind fest, damit derselbe Commit dieselben Bytes ergibt. `tests/scripts/selfhost-pack.test.mts` entpackt es mit `tar`, vergleicht jede Datei und verlangt jede Datei aus `deploy/selfhost/`. Der Entwurf von `release.yml` attestiert das Bundle und prüft es danach ohne Token mit der Attestation als Datei ([ADR 0040](0040-release.md)).
- **Bundle in `update.sh`, seit dem 22.12.2026:**
  - **Holen:** mit `curl` vom Release unter dem Tag `v<Version>`, `ecclium-selfhost-<Version>.tar.gz` und daneben `ecclium-selfhost-<Version>.attestation.json`. Den Namen des Tags legt der erste Release fest ([ADR 0040](0040-release.md)).
  - **Prüfen:** erst die Attestation, dann den Inhalt. Enthält das Bundle einen Link oder eine Datei des Betreibers oder nennt `images.env` eine andere Version oder andere Digests als die Registry, ändert sich nichts. Neue Dateien des Bundles sind erlaubt, damit eine spätere Fassung welche mitbringen kann.
  - **Fragen:** Das Skript zeigt den Unterschied jeder geänderten Datei und ersetzt sie nach einem Ja im Terminal. `images.env` ersetzt es ohne Frage. Ändert sich keine andere Datei, läuft der Wechsel auch ohne Terminal.
  - **Neue Container:** Ein Container behält eine ersetzte Datei, die er einbindet, und Netze können sich ändern. Darum entfernt das Skript nach geänderten Dateien Container und Netze, nie Volumes, und startet alle Dienste neu, die liefen. Ihre Images, auch die von Squid und Caddy, lädt es vorher.
  - **Zurück:** Die bisherigen Dateien liegen in `backup/<Zeitpunkt>/bundle/`. Der Rückfall und `--rollback` holen sie von dort, `--rollback` braucht darum jetzt immer eine Sicherung. Eine Datei, die erst die neue Fassung brachte, entfernt nur der Rückfall.
  - **Images beim Weg zurück:** Fehlt eines, lädt das Skript es per Digest, ohne neue Prüfung. Den Digest schrieb ein früherer Wechsel nach seiner Prüfung in `.env`.
- **Prüfung ohne Konto, belegt am 22.12.2026:** Im Lauf des Entwurfs auf `main` mit dem Commit `f53d7af` prüfte `gh attestation verify` das Bundle mit der Attestation als Datei, ohne Token, gegen Repository, Workflow und Ref. Offen bis zum ersten Release sind das Hochladen beider Dateien und ein Wechsel mit ihnen.
- **Offen danach:** ein Wechsel zwischen zwei echten Fassungen, die Abschnitte zu npm und `docker run` und zu Hinweisen auf Sicherheitslücken.
