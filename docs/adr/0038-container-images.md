# ADR 0038: Container-Images aus den Tarballs, distroless und ohne Permission Model

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

ADR 0004 sieht zwei Images mit gleichem Inhalt vor, eines für den Server über HTTP und eines für den Runner der Routinen. Seit ADR 0075 baut `pnpm run product:pack` das Produkt und die Schnittstelle für Erweiterungen als zwei Tarballs. Festzulegen ist, worauf die Images aufbauen, wie die einzige Abhängigkeit aus der Registry, `zod`, mit Version und Prüfsumme feststeht, was den Prozess im Container begrenzt, woran Docker erkennt, ob er gesund ist, wie die Images geprüft und auf bekannte Schwachstellen gescannt werden und wie neue Digests der Basis-Images hereinkommen. Signaturen und Attestations betreffen erst veröffentlichte Images. Dazu kommt, wie die Secrets einer Plattform in einen Container kommen, wenn die strenge Prüfung der Dateien mit Geheimnissen sie abweist.

Geprüft am 05.12.2026:

- **Laufzeit:** `gcr.io/distroless/nodejs26-debian13:nonroot` hat einen Index für amd64 und arm64, dazu s390x und ppc64le, mit Node.js v26.14.0, dem Benutzer 65532, dem Entrypoint `/nodejs/bin/node` und ohne Shell. Es setzt `SSL_CERT_FILE`, das Node.js nur mit `--use-openssl-ca` liest. Gesetzt löst die Variable bei jedem Start die Warnung von Ecclium zu fremden Zertifizierungsstellen aus.
- **Permission Model von Node.js:** Unter `--permission` lehnt Node.js 26.14.0 `fsync`, `fdatasync`, `fchmod` und `futimes` auf jedem Dateideskriptor mit `ERR_ACCESS_DENIED` ab, auch `FileHandle.sync`, und zwar mit jeder Freigabe, auch mit `--allow-fs-write=*`. `fstat`, `ftruncate` und `link` gehen. Die Doku von Node.js 26.12.1 und 24.23.0 sagt dasselbe: Diese Funktionen «cannot be tied to a `--allow-fs-read` or `--allow-fs-write` grant». Ecclium flusht die Datei der Bearer-Tokens, die Audit-Dateien und seinen Zustand mit `fsync`. Im Image endete `ecclium token create` unter dem Permission Model deshalb mit 74 statt mit 0.
- **npm:** `npm ci` prüft die Prüfsumme eines Tarballs, den die Sperrdatei als Datei nennt. Eine geänderte Prüfsumme in der erzeugten `package-lock.json` liess den Bau mit `EINTEGRITY` scheitern.
- **Grösse,** gemessen an arm64: Die Schicht unter `/app` misst 17,5 MB, Node.js im Basis-Image 153 MB, die Bibliotheken von Debian rund 40 MB. Docker nennt für das ganze Image 277 MB.
- **Scan mit Grype 0.122.1** und seiner Datenbank vom 05.12.2026: In jedem der beiden Images sieht Grype 15 Pakete aus Debian 13.8, Node.js 26.14.0 als Programm und 4 Pakete aus npm, darunter `zod` und die Pakete von Ecclium. Das gebündelte JavaScript des Produkts sieht er nicht. Er meldet je Image 64 Befunde, 20 davon hoch oder kritisch: 9 in `libssl3t64` 3.5.9-1~deb13u1, für die Debian am 04.12.2026 die Version 3.5.10-1~deb13u1 veröffentlicht hat, und 11 ohne Fix in gcc-14-base, libatomic1, libgcc-s1, libgomp1, libstdc++6 und libc6. Am Abend des 05.12.2026 zeigte der Tag der Laufzeit noch auf denselben Digest, also auf einen Build ohne die neue libssl.
- **OpenSSL in Node.js:** Node.js 26.14.0 bindet OpenSSL 3.5.9 statisch ein und lädt die libssl von Debian nicht. Dieses OpenSSL sieht Grype nicht. OpenSSL 3.5.10 behebt 18 Schwachstellen.
- **Grype und Docker:** Grype erreicht Docker nur über den Socket an seinem üblichen Ort, den OrbStack und Colima nicht nutzen. Ein Archiv aus `docker image save` liest er mit jedem.
- **Renovate:** Seit Version 42 gilt ein Update, für das die Registry kein Datum liefert, als zu jung und bleibt liegen (`minimumReleaseAgeBehaviour` mit `timestamp-required`). Die Doku von Renovate nennt Docker Hub als einzige Registry von Images mit Datum.
- **Secrets der Plattformen,** nach ihrer Doku: Docker Compose ohne Swarm bindet eine Datei als Secret mit einem Bind Mount ein, also mit Eigentümer und Rechten des Hosts. Docker Swarm legt ein Secret ohne eigene Angaben als Datei von root ab, die alle lesen dürfen (444). Kubernetes gibt den Dateien eines Secrets in einem Volume nach seiner API-Referenz die Rechte 644, wenn nichts anderes angegeben ist, und legt sie nach dem Quelltext des Kubelets als Links in den Ordner `..data` an. Eine mit `subPath` eingebundene Datei führt Kubernetes bei einer Änderung des Secrets nicht nach. Ob sie dann ohne Link im Container liegt, sagt die Doku nicht. Die Leser von Ecclium verlangen für jede Datei mit einem Geheimnis den eigenen Benutzer als Eigentümer und keine Rechte für Gruppe und andere, und sie folgen keinem Link ([ADR 0055](0055-konfiguration-identitaet.md)).
- **Eigentümer unter macOS:** Übergibt ein Container unter macOS mit OrbStack eine eingebundene Datei an root, gehört sie im nächsten Container dem Benutzer, der sie liest. Die strenge Prüfung weist sie dort an ihren Rechten ab, unter Linux an ihrem Eigentümer.

## Optionen

Basis der Laufzeit:

1. **distroless `nodejs26-debian13:nonroot`:** ohne Shell und Paketverwaltung, mit dem Benutzer 65532, auf Debian wie die Bau-Stufe.
2. **`node:26-trixie-slim`:** mit Shell und apt, also mehr Pakete, die Korrekturen brauchen.
3. **Alpine:** musl statt glibc, nicht die Bibliothek, mit der die Tests laufen.
4. **Chainguard:** ohne Abonnement nur die neuesten Tags, also kein Pin auf eine Linie von Node.js.

Version und Prüfsumme von `zod`:

1. **Eine Sperrdatei des Images, die der Bau erzeugt,** mit `zod` aus `pnpm-lock.yaml`.
2. **Eine eingecheckte Sperrdatei des Images:** eine zweite Quelle, die von `pnpm-lock.yaml` abweichen kann.
3. **`zod` im Bündel:** widerspricht ADR 0022, nach dem Produkt und Erweiterungen sich ein `zod` teilen.

Begrenzung des Prozesses:

1. **Das Permission Model von Node.js,** mit Lesen nur unter den eingebundenen Ordnern und Schreiben nur in Zustand, Schlüssel und `/tmp`. Es lässt kein `fsync` zu.
2. **Der Container:** Benutzer, Rechte der Dateien, keine Shell und die Flags, mit denen der Container startet.

Healthcheck:

1. **Ein Unterbefehl `ecclium health`,** den das Image ohne Shell aufruft.
2. **curl oder wget im Image:** ein weiteres Werkzeug, meist mit einer Shell.
3. **Kein Healthcheck für den Runner:** Lebenszeichen nur über den Ping und die Metrikdatei.

Scanner:

1. **Grype,** Apache-2.0, über mise mit geprüfter Signatur seines Releases. Mit Grype soll auch der Release die SBOM prüfen, so gleichen Pull Request und Release gegen dieselbe Datenbank ab.
2. **Trivy oder OSV-Scanner:** ein zweiter Scanner neben dem des Release.
3. **Docker Scout:** braucht ein Konto.

Was blockiert:

1. **Hohe und kritische Befunde, für die es einen Fix gibt oder Grype keinen Zustand nennt,** ohne gültige Ausnahme.
2. **Jeder hohe und kritische Befund:** Die 11 Befunde ohne Fix in den Bibliotheken von Debian bräuchten dauernde Ausnahmen, die nichts beheben kann.
3. **Nur kritische Befunde.**

Ausnahmen:

1. **Eine eigene Datei** mit Grund, Beginn und Ende, gebunden an Paket und Version.
2. **`ignore` in der Konfiguration von Grype:** ohne Ende und ohne Grund.
3. **VEX-Dokumente:** gedacht für «nicht betroffen», nicht für einen Fix, der noch nicht im Basis-Image steckt.

Neue Digests:

1. **Renovate schlägt einen neuen Digest auch ohne Datum vor,** nur für die Pins im Dockerfile der Images. Wo die Registry ein Datum liefert, gelten die drei Tage.
2. **Die Voreinstellung von Renovate:** Ein Digest ohne Datum bliebe für immer liegen.
3. **Keine Wartezeit für diese Digests,** auch wo es ein Datum gibt.

Dateien mit Geheimnissen:

1. **Ein Schalter, der nur im offiziellen Image gilt** und dort Eigentümer und Rechte jeder Datei mit einem Geheimnis ungeprüft lässt, mit einer Warnung bei jedem Start.
2. **Derselbe Schalter überall,** auch für das Paket aus npm auf einem System mit anderen Benutzern.
3. **Kein Schalter:** Betreiber legen jede Datei dem Benutzer 65532 mit den Rechten 400 oder 600 ab, was nicht jede Plattform erlaubt.
4. **Eine Lockerung je Datei:** mehr Variablen für dieselbe Lage, eine Einbindung von Secrets.

## Entscheid

Gewählt sind jeweils die ersten Optionen der Basis, von `zod`, des Healthchecks, des Scanners, dessen, was blockiert, der Ausnahmen, der neuen Digests und der Dateien mit Geheimnissen und die zweite der Begrenzung.

- **Ein Dockerfile, zwei Ziele:** `deploy/images/Dockerfile` hat die Stufen `build`, `base`, `server` und `runner`. Server und Runner haben dieselben Schichten und unterscheiden sich nur in `CMD`, `HEALTHCHECK`, `EXPOSE` und einer Variablen (ADR 0004).
- **Bau aus den Tarballs:** `pnpm run image:build` legt in `dist/image/` beide Tarballs aus `dist/pack/`, eine `package.json` und eine erzeugte `package-lock.json` ab und baut beide Ziele. Die Sperrdatei nennt die Tarballs als Dateien mit ihrem SHA-512 und `zod` in der Version, die der Kern pinnt, mit der Prüfsumme aus `pnpm-lock.yaml`. So hat `zod` genau eine Quelle, die schon die Prüfung der Herkunft durchläuft (ADR 0021). Nennt ein Tarball ein anderes `zod` oder eine andere Schnittstelle als Kern und Schnittstelle, bricht das Skript ab. Die Bau-Stufe `node:24-trixie-slim` installiert mit `npm ci --ignore-scripts --omit=dev`, also ohne ein Skript eines Pakets.
- **Laufzeit:** distroless `nodejs26-debian13:nonroot`, als Benutzer `65532:65532`. Alle Dateien unter `/app` gehören root, und nur root darf sie schreiben. `SSL_CERT_FILE` ist leer.
- **Ohne Permission Model:** Der Entrypoint startet Node.js ohne `--permission`. Den Prozess begrenzt der Container: Benutzer 65532, Programmdateien, die er nicht schreiben kann, keine Shell, und die Flags, mit denen `scripts/e2e/compose.yaml` und der Smoke-Test den Container starten und die das Bundle für das Self-Hosting übernehmen soll, also `--read-only`, `--cap-drop ALL`, `no-new-privileges` und Grenzen für Speicher und Prozesse.
- **Entrypoint und Befehl:** Im `ENTRYPOINT` stehen Node.js und `dist/bin.js` des Produkts, im `CMD` nur der Unterbefehl, `serve-http` oder `runner`. Ein Befehl für Betreiber wie `docker compose run runner queue list` nimmt so dasselbe Node.js mit demselben Einstieg.
- **Pins:** Die Bau-Stufe, die Laufzeit und das Frontend von BuildKit aus der Zeile `syntax` sind per Digest gepinnt. BuildKit lädt das Frontend selbst als Image.
- **Healthcheck des Servers:** `ecclium health http` fragt den Server im selben Container einmal nach `/healthz`: an `127.0.0.1`, wenn `ECCLIUM_HTTP_ADDRESS` `0.0.0.0` oder `::` ist, sonst an diese Adresse, am Port aus `ECCLIUM_HTTP_PORT` und mit dem ersten Eintrag aus `ECCLIUM_ALLOWED_HOSTS` als `Host`, ohne Proxy, ohne TLS und ohne Token, mit höchstens einer Sekunde für die Verbindung und anderthalb für den Kopf und noch einmal für den Körper der Antwort. Gesund ist der Server nur mit 200 und einem Körper, der ganz und in der Frist kommt: Ein Server, der den Kopf schickt und dann hängt, ist es nicht. Für `::` gilt `127.0.0.1` und nicht `::1`, weil es `::1` in einem Container ohne IPv6 nicht gibt, während ein Server an `::` unter Linux auch IPv4 annimmt. Die Prüfung von `Host` und `Origin` im Server bleibt unverändert und sieht eine gewöhnliche Anfrage mit einem erlaubten Host.
- **Healthcheck des Runners:** `ecclium health runner` liest die Metrikdatei. Gesund ist der Daemon, solange er sie vor höchstens 20 Minuten plus 30 Minuten je Routine, die startet, geschrieben hat: Er schaut mindestens alle 15 Minuten nach seinen Routinen und schreibt die Datei danach neu, und ein Lauf dauert höchstens 30 Minuten. Dazu schreibt der Daemon die Datei auch bei seinem Start, und im Image des Runners ist `ECCLIUM_RUNNER_METRICS_FILE` auf `/data/metrics/runner.prom` voreingestellt.
- **Codes des Healthchecks:** `ecclium health` endet mit 0, wenn alles gesund ist, mit 69, wenn nicht, und mit 78 bei einer falschen Konfiguration. Docker zählt jeden Code ausser 0 als gescheiterte Prüfung. Die 1, die die Doku von Docker nennt, bleibt so einem Absturz von Node.js. Der Befehl braucht weder ChurchTools noch ein Token, schreibt nichts und nennt keinen Pfad. Jeder Healthcheck startet Node.js genau wie der Entrypoint.
- **Nur lokal:** Die Images heissen `ecclium-mcp-churchtools-server:dev` und `ecclium-mcp-churchtools-runner:dev`, ohne Registry im Namen. Ein `docker push` zielte damit auf `docker.io/library`, wohin nur Docker selbst schreiben darf. Veröffentlicht wird nichts, solange die Lizenztexte der gebündelten Pakete fehlen (ADR 0075). Namen unter `ghcr.io`, Signaturen mit cosign und Attestations kommen mit dem Release.
- **Scan:** `pnpm run image:scan` speichert jedes Image mit `docker image save` als Archiv und scannt es mit dem Grype, das `mise.toml` pinnt, mit `deploy/images/grype.yaml` und ohne eine Variable `GRYPE_` der Umgebung. Grype holt seine Datenbank selbst und muss nach einer neueren fragen können. Ist sie älter als fünf Tage, scheitert der Scan.
- **Was blockiert:** ein hoher oder kritischer Befund, für den Grype einen Fix kennt oder keinen Zustand nennt, ohne gültige Ausnahme. Befunde ohne Fix (`not-fixed`, `wont-fix`) nennt der Scan und lässt sie durch. Weniger schwere Befunde zählt er nur. Nennt Grype eine Schwere oder einen Zustand des Fixes, die Grype 0.122.1 nicht schreibt, endet der Scan mit 69, statt den Befund durchzulassen.
- **Ausnahmen:** `deploy/images/scan-exceptions.json` im Schema `image-scan-exceptions.v1`. Eine Ausnahme nennt die Kennungen der Befunde, Paket und installierte Version, einen Grund von mindestens 40 Zeichen auf einer Zeile und Beginn und Ende, höchstens 31 Tage auseinander. Sie gilt von ihrem Beginn bis und mit ihrem Ende und nur für genau diese Version, so deckt keine länger als 31 Tage ab heute. Eine, die erst beginnt, nennt der Scan und deckt noch nichts. Eine abgelaufene Ausnahme nennt der Scan und deckt nichts mehr. Eine Ausnahme, die in keinem der eigenen Images etwas deckt, nennt er als Hinweis, ohne zu scheitern. Gedacht ist sie für einen Fix, den es gibt, den aber noch kein Basis-Image trägt. Die erste deckt die 9 Befunde in `libssl3t64` bis zum 19.12.2026.
- **Kein leerer Scan:** In den eigenen Images muss Grype Debian 13, Node.js in der Hauptversion aus der Zeile `FROM` der Laufzeit, mindestens 10 Pakete aus Debian, `@ecclium/mcp-churchtools` und `zod` sehen, und keine Regel darf einen Befund ausblenden, weder eine in `grype.yaml` noch eine eingebaute von Grype. Sonst scheitert der Scan, damit ein Scan, der nichts sah, nie besteht. Was die Matcher von Grype selbst verwerfen, etwa weil Debian ein Paket als nicht betroffen führt, gilt wie die Datenbank als Wissen der Quelle und zählt nicht (`include-matcher-suppressions: false`): Am 05.12.2026 gab es in den eigenen Images keinen solchen Fall, und mitgezählt liesse jeder den Scan scheitern, ohne dass eine Ausnahme ihn decken könnte.
- **Codes des Scans:** 0, wenn jedes Image besteht, 1, wenn eines nicht besteht oder Aufruf oder Dockerfile nicht passen, 69, wenn der Scan nicht laufen konnte, etwa ohne das gepinnte Grype, ohne Docker oder ohne Datenbank, und 78 bei einer ungültigen Datei der Ausnahmen.
- **Neue Digests:** Für die drei Pins in `deploy/images/Dockerfile` schlägt Renovate einen neuen Digest desselben Tags auch ohne Datum der Registry vor (`minimumReleaseAgeBehaviour` mit `timestamp-optional`). Liefert die Registry ein Datum, wartet auch dieser Digest drei Tage. Sonst überspringen nur Aktualisierungen wegen einer bekannten Schwachstelle die Wartezeit. Gemergt wird nie automatisch: Die Jobs der Images bauen, prüfen und scannen die Images mit dem neuen Digest, bevor eine Person mergt.
- **Eine Quelle für Node.js:** Der Job `e2e` und der Smoke-Test lesen das Image von Node.js für ihre Stellvertreter und den Runner aus der Bau-Stufe des Dockerfiles. `scripts/e2e/compose.yaml` verlangt es als `E2E_NODE_IMAGE`. Ein neuer Digest dort erreicht Bau, `e2e` und Smoke-Test zugleich.
- **Dateien mit Geheimnissen:** `ECCLIUM_SECRET_FILE_CHECK` mit `strict` als Voreinstellung oder `relaxed`, für Server und Runner. `relaxed` lässt genau zwei Prüfungen aus, Eigentümer und Rechte für Gruppe und andere, und zwar beim Token für ChurchTools, beim Ordner der Runner-Tokens und jeder Datei darin, bei der Datei der Bearer-Tokens beim Start und bei jeder Anfrage, bei den Schlüsseln für Pseudonyme, beim Schlüssel der Kennzeichnung, bei den Schlüsseln der Modelle und bei der Datei der Ping-URL. Absoluter Pfad, kein Link am Ende, gewöhnliche Datei, Grösse, Zeilenende, BOM und Zeichen prüfen die Leser weiter. Den Ordner der Runner-Tokens lockert der Schalter mit, weil er auf derselben Einbindung liegt wie die Tokens. Streng bleiben die Dateien ohne Geheimnis, Richtlinie, Routinen und Anbieter, dazu Zustand, Audit und der Ordner der Tagesschlüssel, und `ecclium token`, das die Datei der Bearer-Tokens selbst schreibt. Die Prüfung läuft als Feld `secretFileCheck` der Konfiguration zu jedem Leser.
- **Marke des Images:** Die Bau-Stufe legt `/app/ecclium-image` an. Nur wenn `relaxed` verlangt ist, sieht der Lader mit `lstat` nach: Die Lockerung gilt nur, wenn dort eine gewöhnliche Datei von root steht, die Gruppe und andere nicht schreiben dürfen. Sonst bricht der Start mit `secret_file_check_outside_image` und 78 ab. Ein Link, ein Ordner, eine Datei eines anderen Benutzers oder eine, die andere schreiben dürfen, gelten nicht als Marke.
- **Sichtbar:** Jeder Start warnt mit `secret_file_check_relaxed`, über stdio, über HTTP, beim Runner und bei `ecclium run-once`. `ecclium config check` zeigt die Zeile «Geheimnis-Dateien» und bei jeder gelockerten Datei aus einer Variablen «Eigentümer und Dateirechte nicht geprüft». Die Befehle für Betreiber wie `ecclium queue` und `ecclium undo` warnen nicht; `ecclium config check` und `ecclium doctor` zeigen die Lockerung. `ecclium doctor` zählt die Lockerung als Befund und endet mit 65.
- **Prüfung:** `pnpm run image:smoke` prüft beide Images in Docker, in CI in den Jobs `image-smoke-amd64` auf `ubuntu-24.04` und `image-smoke-arm64` auf `ubuntu-24.04-arm`. Jeder Container läuft dabei nur lesbar, ohne Capabilities, mit `no-new-privileges` und den Grenzen aus `scripts/e2e/compose.yaml`. Geprüft werden dieselben Schichten, der Benutzer, Entrypoint und Healthcheck wie im Dockerfile, keine Shell, `/app`, Node.js 26, das `zod` des Kerns, die Marke des Images und keine Warnung von Node.js; der Server an `0.0.0.0` und an `::` mit `/healthz`, einem fremden Host, einer Anfrage ohne Token und `tools/list` mit einem Token, das das Image selbst angelegt hat; der Server mit den Secrets einer Plattform, Kopien von root mit den Rechten 444, gelockert bis «healthy», mit der Warnung und mit `tools/list`; `ecclium config check` mit diesen Dateien gelockert mit 0, streng, über einen Link und mit einer Marke, die `/dev/null` verdeckt, je mit 78; beide Images ohne Prozess als ungesund mit 69; der Runner gegen die Stellvertreter aus `scripts/e2e/` mit einer Vorschau, einem Lauf von Hand, einer Vorschau mit den Secrets einer Plattform gelockert mit einem Aufruf des Modells und streng mit 78 und dem Daemon bis «healthy»; und Speicher und Prozesse von Server und Daemon samt Healthcheck unter den Grenzen. Danach scannt `pnpm run image:scan` im selben Job die Images seiner Architektur.

## Konsequenzen

- Gelockert liest jeder die Geheimnisse mit, der im Container oder auf dem Host die Dateien lesen kann, und wer sie schreiben kann, schiebt ein eigenes Token oder einen eigenen Schlüssel unter. Das trägt dann die Plattform: Secrets, die nur lesbar eingebunden sind, und ein Container, in dem allein Ecclium läuft.
- Die Marke hält die Lockerung aus Installationen ausserhalb des Images heraus, auf Systemen mit anderen Benutzern. Gegen root im Container hilft sie nicht: Root könnte sie anlegen, liest die Dateien aber ohnehin. Ein eigenes Image aus dem Paket aus npm hat keine Marke und kann nicht lockern.
- Kubernetes legt die Dateien eines Secrets als Links an, denen Ecclium auch gelockert nicht folgt. Der Weg über `subPath` ist gegen einen Cluster noch nicht geprüft, und eine so eingebundene Datei führt Kubernetes bei einem neuen Token nicht nach.
- Ohne Permission Model hat der Prozess alle Rechte seines Benutzers im Container. Er liest jede Datei, die 65532 lesen darf, auch ausserhalb der eingebundenen Ordner, und kann Kindprozesse und Worker starten. Was er schreiben kann, hängt an den Flags des Containers: Ohne `--read-only` schreibt er in die oberste Schicht, wo 65532 Rechte hat, etwa in `/tmp` und sein Home. `/app` bleibt in jedem Fall geschützt.
- Lässt eine spätere Version von Node.js `fsync` unter dem Permission Model zu, lohnt eine neue Prüfung. Das braucht ein neues ADR.
- Im Container muss `ECCLIUM_HTTP_ADDRESS` `0.0.0.0` oder `::` sein. Die Voreinstellung `127.0.0.1` ist ausserhalb des Containers nicht erreichbar.
- Eine Korrektur in Node.js oder Debian kommt nur mit einem neuen Digest. Renovate schlägt ihn vor, eine Person mergt ihn nach den Jobs der Images.
- Ein neuer Befund mit Fix in der Datenbank von Grype macht die Jobs der Images in jedem Pull Request rot, auch in einem, der die Images nicht berührt. Dasselbe gilt am Tag nach dem Ende einer Ausnahme, erstmals am 20.12.2026. Behoben wird mit einem neuen Digest oder, solange es keinen gibt, mit einer Ausnahme in einem eigenen Pull Request.
- Der Scan sieht die Pakete aus Debian, das Programm Node.js und die Pakete aus npm im Image. Abhängigkeiten, die im Bündel des Produkts stecken, sieht er nicht. Sie stehen in `pnpm-lock.yaml` und laufen über die Prüfungen der Abhängigkeiten und die Sicherheitsmeldungen von Renovate.
- Das OpenSSL, das Node.js mitbringt, sieht der Scan nicht. Eine Korrektur darin kommt nur mit einer neuen Version von Node.js und einem neuen Build der Laufzeit.
- Der Scan braucht Netz für seine Datenbank. Ohne sie endet er mit 69.
- Wo die Registry kein Datum liefert, kommt ein neuer Digest ohne Wartezeit. Eine übernommene Laufzeit fiele dann nur einer Person auf, die vor dem Merge prüft.
- Ein verwundbares fremdes Image scannt CI nicht, weil es dafür ein fremdes Image laden müsste. Die Urteile des Scans prüfen Tests mit erfundenen Befunden.
- Fast die ganze Grösse des Images ist Node.js mit den Bibliotheken von Debian. Ecclium selbst trägt 17,5 MB bei.
- Unter macOS bilden eingebundene Ordner Eigentümer und Rechte anders ab als Linux. Massgebend für den Smoke-Test ist der Lauf in CI.
- undici prüft seine Fristen in Schritten von rund einer halben Sekunde. Gegen einen Server, der nach der Anfrage schweigt, endete die Probe am 05.12.2026 nach 2,0 Sekunden, gegen einen, der den Kopf schickt und dann hängt, ebenso. Schickt ein Server Kopf und Körper je kurz vor der Frist, erreicht die Probe die 5 Sekunden des Healthchecks; Docker zählt die Prüfung dann ohne den Satz von Ecclium als gescheitert.
- Der Healthcheck des Runners hält einen Daemon, der hängt, spätestens nach seiner Frist für ungesund. Ein Werkzeug wie autoheal startet den Container dann neu, Docker allein nicht.
- Der Healthcheck des Runners sieht nur, wann die Metrikdatei zuletzt geschrieben wurde, nicht von wem. Schreibt `ecclium run-once` regelmässig in dieselbe Datei, etwa aus einem zweiten Container mit demselben Volume, gilt ein Daemon, der hängt, weiter als gesund. Hängt ein neuer Daemon, bevor er die Datei bei seinem Start schreibt, gilt die Datei seines Vorgängers, bis ihre Frist verstrichen ist.
- Eine Zeit der Metrikdatei in der Zukunft, etwa nachdem die Uhr zurückgestellt wurde, zählt als eben geschrieben. Ein Daemon, der danach hängt, gilt so lange als gesund, bis die Uhr die Zeit der Datei eingeholt hat und die Frist verstrichen ist. Ein Daemon, der läuft, schreibt die Datei in seinem nächsten Durchgang mit der neuen Zeit.

## Umsetzung

- `deploy/images/Dockerfile`: die vier Stufen, die Pins und die Healthchecks.
- `scripts/image/context.mts` und `scripts/image/build.mts`: Kontext, Sperrdatei und Bau, `pnpm run image:build`. `tests/scripts/image-context.test.mts` bindet `zod` im Image an `zod` im Kern und prüft das Dockerfile.
- `scripts/image-smoke/`: Treiber, Client und Urteile, `pnpm run image:smoke`. `tests/scripts/image-smoke.test.mts` gibt jedem Urteil einen Fall, der scheitern muss. Treiber und `scripts/e2e/run.mts` teilen sich `prepare()` und damit die Stellvertreter.
- `packages/core/src/http/health-probe.ts` und `loadHealthConfig` in `packages/core/src/config/load.ts`: Probe und Konfiguration des Healthchecks. `packages/cli/src/health/`: der Befehl. `packages/cli/src/runner/daemon.ts`: die Metrikdatei beim Start.
- `scripts/image/scan.mts` und `scripts/image/scan-verdict.mts`: Treiber und Urteile des Scans, `pnpm run image:scan`. `tests/scripts/image-scan.test.mts` prüft das Urteil mit erfundenen Befunden, die Datei der Ausnahmen mit jedem Fehler, den sie haben kann, und die Konfiguration von Grype Wert für Wert.
- `deploy/images/grype.yaml` und `deploy/images/scan-exceptions.json`: die Konfiguration von Grype und die Ausnahmen. `mise.toml` und `mise.lock`: Grype 0.122.1 für linux-x64, linux-arm64 und macos-arm64, mit der Signatur seines Releases geprüft.
- `.github/renovate.json5`: die Regel für neue Digests, gehalten von `tests/toolchain.test.mts`. `scripts/e2e/run.mts` und `scripts/e2e/compose.yaml`: das Image von Node.js aus der Bau-Stufe, gehalten von `tests/scripts/e2e.test.mts`.
- `.github/workflows/ci.yml`: die Jobs `image-smoke-amd64` und `image-smoke-arm64` mit Smoke-Test und Scan, gehalten von `tests/workflows/image-smoke.test.mts`. `mise.lock` hat dafür Einträge für linux-arm64 von Node.js, pnpm und gitleaks.
- `packages/core/src/config/secret-files.ts`: Marke und Art der Prüfung. Die Leser in `packages/core/src/config/` und `packages/core/src/bearer/` nehmen die Prüfung als Argument, `loadConfig` entscheidet sie, meldet Problem und Warnung und hält sie als `secretFileCheck` in der Konfiguration. `packages/cli/` gibt sie an Server, Runner, Modelle und `ecclium doctor` weiter und hat die Texte. Die Tests weisen gelockert einen Link, einen Ordner, eine zu grosse und eine leere Datei, ein BOM und fremde Zeichen weiter ab, ebenso jede falsche Marke, und halten Richtlinie, Anbieter, Zustand und Schlüsselordner streng.
- Gegenproben am 05.12.2026, jede rot mit dem erwarteten Grund: eine geänderte Prüfsumme eines Tarballs (`EINTEGRITY`), `ecclium token create` unter dem Permission Model (74), eine Datei unter `/app`, die die Gruppe schreiben darf, ein Link ohne die Ausnahme für seine Rechte, eine Probe, die den Körper einer Antwort 200 nicht abwartet, ein Healthcheck des Runners, der einer Routine, die nicht startet, Zeit gibt, und je Job eine Änderung des Workflows, die ihn ohne seine Proben bestehen liesse.
- Gegenproben des Scans am 05.12.2026, jede mit 1: `pnpm run image:scan -- --image node:26.10.0` mit 596 blockierenden Befunden, darunter ein kritischer in Node.js 26.10.0 selbst, und mit 3512 Befunden, die eine eigene Regel von Grype ausblendet, alle zum Kernel im Paket `linux-libc-dev`, das die Laufzeit nicht hat; beide eigenen Images ohne die Ausnahme mit je 9 blockierenden Befunden in `libssl3t64`; beide mit einer Ausnahme, die am 04.12.2026 endete, die der Scan als abgelaufen nennt. Mit der Ausnahme bestehen beide an arm64 unter macOS in 12 bis 24 Sekunden, mit der Datenbank im Cache. Dazu je Regel des Workflows, von Renovate und des Scans selbst eine Änderung, die sie aufhebt und einen Test rot macht, beim Scan etwa für den Aufruf mit `--`, die Variablen `GRYPE_`, die Version von Grype, unbekannte Werte und den Beginn einer Ausnahme.
- Messung am 05.12.2026 an arm64, in zwei Läufen unter macOS mit Docker 29.8.2 und einem unter Linux (Ubuntu 24.04) mit Docker 29.1.3: alle acht Proben bestanden, höchstens 115,2 MiB und 16 Prozesse bei Grenzen von 256 MiB und 32. Die Probe auf eine Shell endete mit 127, gegen ein Image, das es nicht gibt, mit 125.
- Messung mit dem Schalter am 05.12.2026 an arm64, unter macOS mit Docker 29.8.2 und unter Linux (Ubuntu 24.04) mit Docker 29.1.3: alle elf Proben bestanden, höchstens 118,8 MiB und 16 Prozesse. Ein Image ohne die Marke scheiterte in genau vier Proben, an der Marke selbst und an den drei Proben mit gelockerter Prüfung. Eine Durchsicht aus drei Blickwinkeln (Umgehung der Marke, Tests, Doku) fand keinen Weg, die Lockerung ausserhalb des Images zu bekommen; jeder Test, den sie nachzog, wurde mit einer Änderung des Codes, die ihn aufhebt, rot.
- Kontext für das Bundle, seit dem 05.12.2026: `pnpm run image:build` legt eine Kopie von `deploy/images/Dockerfile` und `SHA256SUMS` über alle Dateien in `dist/image/` und nennt die Prüfsumme von `SHA256SUMS`. Die Images entstehen aus dem Dockerfile im Kontext. Das Bundle für das Self-Hosting baut daraus mit Docker Compose die Images `:local`, und `pnpm run selfhost:check` vergleicht sie in beiden Jobs `image-smoke-*` mit denen aus `image:build` ([ADR 0078](0078-bundle-fuer-das-self-hosting.md)).
