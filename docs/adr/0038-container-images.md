# ADR 0038: Container-Images aus den Tarballs, distroless und ohne Permission Model

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

ADR 0004 sieht zwei Images mit gleichem Inhalt vor, eines für den Server über HTTP und eines für den Runner der Routinen. Seit ADR 0075 baut `pnpm run product:pack` das Produkt und die Schnittstelle für Erweiterungen als zwei Tarballs. Festzulegen ist, worauf die Images aufbauen, wie die einzige Abhängigkeit aus der Registry, `zod`, mit Version und Prüfsumme feststeht, was den Prozess im Container begrenzt, woran Docker erkennt, ob er gesund ist, und wie die Images geprüft werden. Signaturen und Attestations betreffen erst veröffentlichte Images.

Geprüft am 05.12.2026:

- **Laufzeit:** `gcr.io/distroless/nodejs26-debian13:nonroot` hat einen Index für amd64 und arm64, dazu s390x und ppc64le, mit Node.js v26.14.0, dem Benutzer 65532, dem Entrypoint `/nodejs/bin/node` und ohne Shell. Es setzt `SSL_CERT_FILE`, das Node.js nur mit `--use-openssl-ca` liest. Gesetzt löst die Variable bei jedem Start die Warnung von Ecclium zu fremden Zertifizierungsstellen aus.
- **Permission Model von Node.js:** Unter `--permission` lehnt Node.js 26.14.0 `fsync`, `fdatasync`, `fchmod` und `futimes` auf jedem Dateideskriptor mit `ERR_ACCESS_DENIED` ab, auch `FileHandle.sync`, und zwar mit jeder Freigabe, auch mit `--allow-fs-write=*`. `fstat`, `ftruncate` und `link` gehen. Die Doku von Node.js 26.12.1 und 24.23.0 sagt dasselbe: Diese Funktionen «cannot be tied to a `--allow-fs-read` or `--allow-fs-write` grant». Ecclium flusht die Datei der Bearer-Tokens, die Audit-Dateien und seinen Zustand mit `fsync`. Im Image endete `ecclium token create` unter dem Permission Model deshalb mit 74 statt mit 0.
- **npm:** `npm ci` prüft die Prüfsumme eines Tarballs, den die Sperrdatei als Datei nennt. Eine geänderte Prüfsumme in der erzeugten `package-lock.json` liess den Bau mit `EINTEGRITY` scheitern.
- **Grösse,** gemessen an arm64: Die Schicht unter `/app` misst 17,5 MB, Node.js im Basis-Image 153 MB, die Bibliotheken von Debian rund 40 MB. Docker nennt für das ganze Image 277 MB.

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

## Entscheid

Gewählt sind jeweils die ersten Optionen der Basis, von `zod` und des Healthchecks und die zweite der Begrenzung.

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
- **Prüfung:** `pnpm run image:smoke` prüft beide Images in Docker, in CI in den Jobs `image-smoke-amd64` auf `ubuntu-24.04` und `image-smoke-arm64` auf `ubuntu-24.04-arm`. Jeder Container läuft dabei nur lesbar, ohne Capabilities, mit `no-new-privileges` und den Grenzen aus `scripts/e2e/compose.yaml`. Geprüft werden dieselben Schichten, der Benutzer, Entrypoint und Healthcheck wie im Dockerfile, keine Shell, `/app`, Node.js 26, das `zod` des Kerns und keine Warnung von Node.js; der Server an `0.0.0.0` und an `::` mit `/healthz`, einem fremden Host, einer Anfrage ohne Token und `tools/list` mit einem Token, das das Image selbst angelegt hat; beide Images ohne Prozess als ungesund mit 69; der Runner gegen die Stellvertreter aus `scripts/e2e/` mit einer Vorschau, einem Lauf von Hand und dem Daemon bis «healthy»; und Speicher und Prozesse von Server und Daemon samt Healthcheck unter den Grenzen.

## Konsequenzen

- Ohne Permission Model hat der Prozess alle Rechte seines Benutzers im Container. Er liest jede Datei, die 65532 lesen darf, auch ausserhalb der eingebundenen Ordner, und kann Kindprozesse und Worker starten. Was er schreiben kann, hängt an den Flags des Containers: Ohne `--read-only` schreibt er in die oberste Schicht, wo 65532 Rechte hat, etwa in `/tmp` und sein Home. `/app` bleibt in jedem Fall geschützt.
- Lässt eine spätere Version von Node.js `fsync` unter dem Permission Model zu, lohnt eine neue Prüfung. Das braucht ein neues ADR.
- Im Container muss `ECCLIUM_HTTP_ADDRESS` `0.0.0.0` oder `::` sein. Die Voreinstellung `127.0.0.1` ist ausserhalb des Containers nicht erreichbar.
- Eine Korrektur in Node.js oder Debian kommt nur mit einem neuen Digest. Automatische Aktualisierungen der Digests und ein Scan der Images auf Schwachstellen folgen in einem eigenen Schritt dieser Phase.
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
- `.github/workflows/ci.yml`: die Jobs `image-smoke-amd64` und `image-smoke-arm64`, gehalten von `tests/workflows/image-smoke.test.mts`. `mise.lock` hat dafür Einträge für linux-arm64 von Node.js, pnpm und gitleaks.
- Gegenproben am 05.12.2026, jede rot mit dem erwarteten Grund: eine geänderte Prüfsumme eines Tarballs (`EINTEGRITY`), `ecclium token create` unter dem Permission Model (74), eine Datei unter `/app`, die die Gruppe schreiben darf, ein Link ohne die Ausnahme für seine Rechte, eine Probe, die den Körper einer Antwort 200 nicht abwartet, ein Healthcheck des Runners, der einer Routine, die nicht startet, Zeit gibt, und je Job eine Änderung des Workflows, die ihn ohne seine Proben bestehen liesse.
- Messung am 05.12.2026 an arm64, in zwei Läufen unter macOS mit Docker 29.8.2 und einem unter Linux (Ubuntu 24.04) mit Docker 29.1.3: alle acht Proben bestanden, höchstens 115,2 MiB und 16 Prozesse bei Grenzen von 256 MiB und 32. Die Probe auf eine Shell endete mit 127, gegen ein Image, das es nicht gibt, mit 125.
