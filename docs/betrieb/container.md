# Container-Images

**In Entwicklung.** Es gibt noch keine veröffentlichten Images. Diese Seite beschreibt, wie Sie die beiden Images von Ecclium aus dem Quellcode bauen und auf Schwachstellen scannen, wie sie aufgebaut sind, wie Sie einen Container starten und wie Docker prüft, ob er gesund ist. Wie Sie Server und Runner mit Docker Compose hinter einem Reverse-Proxy betreiben, steht unter [Self-Hosting](selfhost.md).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools.

## Zwei Images

| Image                                | Startet                                                         | Healthcheck             | Port   |
| ------------------------------------ | --------------------------------------------------------------- | ----------------------- | ------ |
| `ecclium-mcp-churchtools-server:dev` | `ecclium serve-http`, den Server über HTTP ([HTTP](http.md))    | `ecclium health http`   | 8765   |
| `ecclium-mcp-churchtools-runner:dev` | `ecclium runner`, den Daemon der Routinen ([Runner](runner.md)) | `ecclium health runner` | keiner |

Beide entstehen aus `deploy/images/Dockerfile` und haben dieselben Schichten. Sie unterscheiden sich nur im Befehl, im Healthcheck, im Port und darin, dass das Image des Runners `ECCLIUM_RUNNER_METRICS_FILE` auf `/data/metrics/runner.prom` voreinstellt ([ADR 0004](../adr/0004-getrennte-images.md), [ADR 0038](../adr/0038-container-images.md)).

- Die Laufzeit ist das distroless Image mit Node.js 26 auf Debian 13, ohne Shell und ohne Paketverwaltung. Der Prozess läuft als Benutzer 65532.
- Ecclium liegt unter `/app`. Alles dort gehört root, und nur root darf es schreiben. Der Prozess kann es nur lesen.
- Im Entrypoint stehen Node.js und der Einstieg von Ecclium, im Befehl nur der Unterbefehl. Hängen Sie einen anderen Unterbefehl an den Namen des Images, etwa `queue list`, startet er dasselbe Node.js mit demselben Einstieg. `queue approve` verlangt ein Terminal: Starten Sie den Container dafür bei `docker run` mit `-it`.
- An arm64 gemessen nennt Docker für jedes Image 277 MB. Ecclium selbst trägt 17,5 MB bei, der Rest ist Node.js mit den Bibliotheken von Debian. Weil beide Images dieselben Schichten haben, belegen sie zusammen kaum mehr Platz als eines.

## Bauen

Sie brauchen einen Checkout wie unter «Bauen» in [Betrieb über stdio](stdio.md) und Docker mit BuildKit, etwa Docker Engine 25 oder neuer. Im Checkout:

```sh
pnpm run build
pnpm run product:pack
pnpm run image:build
```

- `pnpm run product:pack` packt das Produkt und die Schnittstelle für Erweiterungen als zwei geprüfte Tarballs in `dist/pack/` ([ADR 0075](../adr/0075-produktpaket.md)).
- `pnpm run image:build` legt in `dist/image/` die beiden Tarballs, eine `package.json`, eine erzeugte `package-lock.json`, eine Kopie des Dockerfiles, die Datei `ecclium-image-date` mit dem Tag in UTC, an dem der Kontext entstand, und `SHA256SUMS` mit der Prüfsumme jeder dieser Dateien ab und baut daraus beide Images für die Architektur Ihres Docker. Er nennt auch die Prüfsumme von `SHA256SUMS` selbst. Das Bundle für das Self-Hosting baut seine Images aus einer Kopie dieses Ordners ([Self-Hosting](selfhost.md)). Die Sperrdatei nennt die Tarballs mit ihrer Prüfsumme und `zod` in der Version und mit der Prüfsumme, die der Kern festlegt. `npm ci` prüft beim Bau jede dieser Prüfsummen und führt kein Skript eines Pakets aus. Nennt ein Tarball ein anderes `zod` als der Kern, bricht der Bau ab.
- Im Image liegt der Tag des Kontexts als `/app/ecclium-image-date`, wie `/app/ecclium-image` eine Datei von root, die sonst niemand schreiben darf. Ist er mehr als 90 Tage alt, meldet `ecclium doctor` einen Befund ([Prüfen mit `ecclium doctor`](doctor.md)). Es zählt der Tag des Kontexts, nicht der des Baus: Die Basis-Images sind per Digest fest, ein neues Bauen aus demselben Kontext macht nichts jünger. So baut auch Compose aus einer Kopie des Kontexts dasselbe Image wie `image:build`.
- `pnpm run image:build --context-only` legt nur `dist/image/` an und braucht kein Docker.
- Die Images bleiben auf Ihrem Rechner. Ihre Namen nennen keine Registry, und veröffentlicht wird nichts.
- Die Basis-Images und das Frontend von BuildKit sind per Digest festgelegt. Eine Korrektur in Node.js oder Debian kommt deshalb erst mit einem neuen Digest im Dockerfile. Renovate schlägt neue Digests vor, gemergt werden sie von Hand.

`pnpm run image:smoke` prüft beide Images danach in Docker, gegen Stellvertreter für ChurchTools und ein Modell und ohne Verbindung nach aussen. In CI läuft dieselbe Prüfung auf amd64 und arm64.

## Scan auf Schwachstellen

`pnpm run image:scan` scannt beide Images und die SBOMs der beiden Tarballs mit Grype auf bekannte Schwachstellen ([ADR 0038](../adr/0038-container-images.md), [ADR 0040](../adr/0040-release.md)). In CI läuft der Scan nach dem Smoke-Test, auf amd64 und auf arm64.

```sh
mise install
pnpm run image:scan
```

- Grype kommt über mise in der Version, die `mise.toml` festlegt. Eine andere Version lehnt der Scan ab.
- Der Scan speichert jedes Image mit `docker image save` als Archiv und gibt Grype das Archiv. So braucht Grype keinen Zugang zu Docker selbst.
- Die SBOMs liegen nach `pnpm run product:pack` neben den Tarballs in `dist/pack/`. Sie nennen, was im Bündel des Produkts steckt, auch den Code, den Abhängigkeiten selbst bündeln.
- Grype nimmt nur `deploy/images/grype.yaml`, keine Variable `GRYPE_` aus Ihrer Umgebung. Seine Datenbank lädt er aus dem Netz und fragt bei jedem Lauf nach einer neueren. Ist sie älter als fünf Tage, scheitert der Scan.
- `pnpm run image:scan -- --image <Image>` scannt ein anderes Image nach denselben Regeln für Befunde und Ausnahmen, etwa ein neues Basis-Image vor dem Wechsel. Was Grype in den eigenen Images sehen muss, und der Hinweis auf eine Ausnahme ohne Befund gelten dann nicht. Die SBOMs scannt dieser Aufruf nicht.

Blockierend ist ein hoher oder kritischer Befund, für den Grype einen Fix kennt oder keinen Zustand nennt, solange keine gültige Ausnahme ihn deckt. Hohe und kritische Befunde ohne Fix nennt der Scan unter «Ohne Fix, nicht blockierend», weniger schwere zählt er nur. Er prüft zudem, dass keine Regel von Grype einen Befund ausgeblendet hat, und für die eigenen Images, dass Grype Debian 13, Node.js in der Version der Laufzeit und die Pakete von Ecclium gesehen hat, in den SBOMs jeden Bestandteil. Ein Scan, der nichts sah, besteht so nie.

| Code | Bedeutung                                                                                                                                                                                                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Jedes Image und jede SBOM besteht.                                                                                                                                                                        |
| 1    | Ein Image oder eine SBOM hat einen blockierenden Befund, auch wegen einer abgelaufenen Ausnahme, oder Grype sah nicht, was er sehen muss, oder eine SBOM fehlt, oder Aufruf oder Dockerfile passen nicht. |
| 69   | Der Scan konnte nicht laufen: Grype fehlt oder hat eine andere Version, Docker oder die Datenbank ist nicht zu haben, oder Grype schreibt einen Wert, den der Scan nicht kennt.                           |
| 78   | Die Datei der Ausnahmen ist ungültig.                                                                                                                                                                     |

Was der Scan nicht sieht:

- Das OpenSSL, das Node.js mitbringt. Node.js lädt die libssl von Debian nicht, eine Korrektur darin kommt nur mit einer neuen Version von Node.js.
- Gebündelten Code ohne bekannte Version, heute den Parser Milo in undici.

### Wenn der Scan scheitert

Ein neuer Befund in der Datenbank von Grype lässt die Jobs der Images in jedem Pull Request scheitern, auch in einem, der die Images nicht berührt. Beheben Sie ihn in einem eigenen Pull Request:

1. Gibt es ein Basis-Image mit dem Fix, nehmen Sie seinen Digest. Meist hat Renovate ihn schon vorgeschlagen. Steht der Befund in einer SBOM, braucht es stattdessen eine neue Version der Abhängigkeit, bei gebündeltem Code die des Pakets, das ihn bündelt.
2. Gibt es noch keines, tragen Sie eine Ausnahme in `deploy/images/scan-exceptions.json` ein, wie unten beschrieben.
3. Kommt der Fix mit einem neuen Digest, entfernen Sie die Ausnahme. Deckt eine Ausnahme in keinem der eigenen Images und keiner SBOM einen Befund mehr, nennt der Scan sie mit «Hinweis», ohne zu scheitern.

Meldet der Scan, Grype habe Befunde selbst ausgeblendet, hat eine Regel in Grype selbst oder in `deploy/images/grype.yaml` gegriffen. Ausnahmen gehören nur in die Datei der Ausnahmen. Was die Matcher von Grype verwerfen, etwa weil Debian ein Paket als nicht betroffen führt, ist kein Befund und erscheint nicht.

Nennt der Scan eine Schwere oder einen Zustand des Fixes, die er nicht kennt, hat eine neue Version von Grype ihre Werte geändert. Der Scan endet dann mit 69, bis `scripts/image/scan-verdict.mts` die neuen Werte kennt.

### Ausnahmen

Eine Ausnahme ist für einen Fix gedacht, den es gibt, den aber noch kein Basis-Image trägt. Sie deckt genau die genannten Befunde in genau der installierten Version eines Pakets und gilt von ihrem Beginn bis und mit ihrem Ende:

```json
{
  "schema": "image-scan-exceptions.v1",
  "exceptions": [
    {
      "vulnerabilities": ["CVE-2026-12345"],
      "package": "libexample1",
      "version": "1.2.3-1~deb13u1",
      "reason": "Debian published the fix in 1.2.4-1~deb13u1, and no build of the runtime base carries it yet.",
      "since": "2026-12-05",
      "until": "2026-12-19"
    }
  ]
}
```

- `vulnerabilities`: die Kennungen der Befunde, als CVE oder GHSA, ohne Doppel.
- `package` und `version`: Name und installierte Version, wie der Scan sie nennt.
- `reason`: warum es noch keinen Fix im Image gibt, auf Englisch, mindestens 40 Zeichen auf einer Zeile.
- `since` und `until`: Beginn und Ende als Datum in UTC, höchstens 31 Tage auseinander. Vor ihrem Beginn und ab dem Tag nach ihrem Ende deckt die Ausnahme nichts, und der Scan nennt sie mit «Gilt erst ab» oder als abgelaufen.

Mit einer neuen Version des Pakets deckt die Ausnahme nichts mehr, auch wenn der Befund bleibt. Eine falsche Datei lehnt der Scan mit 78 ab und nennt jeden Fehler.

## Container starten

Starten Sie jeden Container der Images so wie der Smoke-Test:

| Flag                                    | Wirkung                                                                                                    |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--read-only`                           | Das Dateisystem des Containers ist nur lesbar.                                                             |
| `--tmpfs /tmp`                          | `/tmp` liegt im Speicher und ist schreibbar.                                                               |
| `--cap-drop ALL`                        | Der Prozess hat keine Capabilities.                                                                        |
| `--security-opt no-new-privileges:true` | Kein Programm im Container gewinnt Rechte dazu.                                                            |
| `--init`                                | Ein init gibt die Signale weiter (siehe «Benutzer und Rechte» in [Runner](runner.md#benutzer-und-rechte)). |
| `--pids-limit 32` und `--memory 256m`   | Grenzen für Prozesse und Speicher (siehe «Grenzen» in [Runner](runner.md#grenzen)).                        |

In drei Läufen des Smoke-Tests am 05.12.2026 an arm64, zwei unter macOS und einem unter Linux, brauchten Server und Daemon samt Healthcheck höchstens 115,2 MiB und 16 Prozesse.

Ein neues Volume von Docker gehört root. Übergeben Sie es vor dem ersten Start dem Benutzer 65532, wie unter «Benutzer und Rechte» in [Runner](runner.md#benutzer-und-rechte) beschrieben. Die Images selbst haben dafür keine Shell. Dasselbe gilt für eingebundene Dateien mit Geheimnissen wie die Token-Datei für ChurchTools: Sie gehören dem Benutzer 65532 und geben Gruppe und anderen keine Rechte, etwa mit den Rechten 600. Sonst startet Ecclium nicht und nennt den Grund. Erlaubt Ihre Plattform das nicht, lesen Sie «Geheimnisse einer Plattform».

### Geheimnisse einer Plattform

Docker Compose ohne Swarm bindet eine Datei als Secret mit Eigentümer und Rechten des Hosts ein. Legen Sie sie dort dem Benutzer 65532 mit den Rechten 400 oder 600 ab, dann prüft Ecclium sie streng und braucht keine Lockerung. Andere Plattformen geben Secrets als Dateien in den Container, die root gehören und die Gruppe oder andere lesen dürfen, Docker Swarm etwa nach seiner Voreinstellung mit den Rechten 444. Solche Dateien lehnt die strenge Prüfung ab. Für sie gibt es im offiziellen Image `ECCLIUM_SECRET_FILE_CHECK=relaxed`:

- Ecclium prüft dann Eigentümer und Rechte dieser Dateien nicht mehr: das Token für ChurchTools, den Ordner der Runner-Tokens und die Dateien darin, die Datei der Bearer-Tokens beim Start und bei jeder Anfrage, die Schlüssel für Pseudonyme, den Schlüssel der Kennzeichnung, die Schlüssel der Modelle und die Datei der Ping-URL.
- Weiter prüft es, dass der Pfad absolut ist und nicht in einem Link endet, dass er auf eine gewöhnliche Datei zeigt, ihre Grösse, ihr Zeilenende und ihre Zeichen.
- Streng bleiben die Dateien ohne Geheimnis, also Richtlinie, Routinen und Anbieter, dazu Zustand, Audit und der Ordner der Tagesschlüssel. `ecclium token` prüft die Datei der Bearer-Tokens weiter streng, weil es sie selbst schreibt.
- Jeder Start von Server und Runner warnt, auch `ecclium run-once`, solange die Prüfung gelockert ist. `ecclium config check` zeigt die Zeile «Geheimnis-Dateien» und bei jeder gelockerten Datei aus einer Variablen, dass Eigentümer und Dateirechte nicht geprüft sind. `ecclium doctor` meldet einen Befund und endet mit 65.
- Ausserhalb des offiziellen Images, etwa mit dem Paket aus npm, endet jeder Start mit 78. Das Image erkennt Ecclium an der Datei `/app/ecclium-image`, die root gehört und die sonst niemand schreiben darf.

Gelockert liest jeder die Geheimnisse mit, der im Container oder auf dem Host die Dateien lesen kann, und wer sie schreiben kann, schiebt ein eigenes Token unter. Binden Sie die Secrets darum nur lesbar ein, und nur in einen Container, in dem allein Ecclium läuft. Kann Ihre Plattform Eigentümer und Rechte setzen, wie Docker Swarm mit `uid`, `gid` und `mode`, legen Sie die Dateien besser dem Benutzer 65532 mit den Rechten 400 oder 600 ab und lassen die Prüfung streng.

Kubernetes legt die Schlüssel eines Secrets in einem Volume als Links an, damit es sie bei einer Änderung auf einen Schlag austauschen kann. Einem Link folgt Ecclium auch gelockert nicht. Ein möglicher Weg ist, jede Datei einzeln mit `subPath` einzubinden. Eine solche Datei führt Kubernetes bei einer Änderung des Secrets nicht nach: Starten Sie den Pod nach einem neuen Token neu. Gegen einen Cluster mit Kubernetes ist dieser Weg noch nicht geprüft, auch nicht, ob die Datei dann ohne Link im Container liegt.

Ein neues Token wirkt beim Runner ohne Neustart nur, wenn Sie den Ordner der Tokens von Ihrem Rechner einbinden ([Runner](runner.md#pfade)). Mit Secrets einer Plattform, die einzelne Dateien in den Container geben, starten Sie den Container nach einem neuen Token neu.

### Ohne Permission Model

Die Images starten Node.js ohne sein Permission Model (`--permission`). Unter diesem Modell lehnt Node.js 26 `fsync` auf jeder Datei ab, gleich welche Ordner es freigibt, und Ecclium sichert die Datei der Bearer-Tokens, die Audit-Dateien und seinen Zustand mit `fsync` auf dem Datenträger ab ([ADR 0038](../adr/0038-container-images.md)). Den Prozess begrenzt stattdessen der Container: der Benutzer 65532, Programmdateien, die er nicht schreiben kann, keine Shell und die Flags oben.

Ohne diese Flags hat der Prozess alle Rechte des Benutzers 65532 im Container. Ohne `--read-only` schreibt er etwa in `/tmp` und in sein Home in der obersten Schicht. `/app` bleibt in jedem Fall geschützt.

### Server

Im Container muss `ECCLIUM_HTTP_ADDRESS` `0.0.0.0` oder `::` sein. Die Voreinstellung `127.0.0.1` ist nur im Container selbst erreichbar. Ausserhalb von Loopback verlangt der Server `ECCLIUM_ALLOWED_HOSTS` ([HTTP](http.md)).

Die Datei der Bearer-Tokens legen Sie mit dem Image selbst an, dann gehört sie dem Benutzer 65532. Das neue Token geht allein auf stdout, hier direkt in eine Datei, die nur Ihr Benutzer lesen kann:

```sh
(umask 077 && docker run --rm --network none \
  --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges:true --init \
  --pids-limit 32 --memory 256m \
  -v ecclium-server-config:/config \
  -e ECCLIUM_HTTP_TOKENS_FILE=/config/http-tokens.yaml \
  ecclium-mcp-churchtools-server:dev token create claude-code-buero \
  > /pfad/zum/client-token)
```

Danach starten Sie den Server, hier nur für Clients auf demselben Rechner:

```sh
docker run -d --name ecclium-server \
  --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges:true --init \
  --pids-limit 32 --memory 256m \
  -p 127.0.0.1:8765:8765 \
  -v /pfad/zu/secrets:/run/secrets:ro \
  -v ecclium-server-config:/config:ro \
  -v ecclium-server-data:/data \
  -e ECCLIUM_CHURCHTOOLS_URL=https://example.church.tools \
  -e ECCLIUM_CHURCHTOOLS_TOKEN_FILE=/run/secrets/ct_token_server \
  -e ECCLIUM_TIME_ZONE=Europe/Zurich \
  -e ECCLIUM_STATE_DIR=/data \
  -e ECCLIUM_HTTP_TOKENS_FILE=/config/http-tokens.yaml \
  -e ECCLIUM_HTTP_ADDRESS=0.0.0.0 \
  -e ECCLIUM_ALLOWED_HOSTS=127.0.0.1:8765 \
  ecclium-mcp-churchtools-server:dev
```

Clients verbinden sich dann mit `http://127.0.0.1:8765/mcp`. Ohne `ECCLIUM_TOOLSETS` listet der Server nur `ct_whoami` ([Konfiguration](../configuration.md)).

### Runner

Pfade, Variablen, Rechte und Grenzen des Runners beschreibt «Container» in [Runner](runner.md#container). Das Image setzt `ECCLIUM_RUNNER_METRICS_FILE` schon auf `/data/metrics/runner.prom`, den Wert der Tabelle dort.

## Healthcheck

Jedes Image ruft für seinen Healthcheck `ecclium health` auf, ohne Shell und mit demselben Node.js und Einstieg wie der Entrypoint. Der Befehl braucht weder ChurchTools noch ein Token, schreibt nichts und nennt in seiner Ausgabe keinen Pfad und keinen Host. Docker zeigt die Ausgabe der letzten Prüfungen mit `docker inspect`.

| Code | Bedeutung                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- |
| 0    | gesund                                                                                                                        |
| 69   | nicht gesund, der Satz in der Ausgabe nennt den Grund                                                                         |
| 78   | Die Konfiguration ist ungültig. Mit ihr startet auch der Server oder der Runner nicht; prüfen Sie mit `ecclium config check`. |

Docker zählt jeden Code ausser 0 als gescheiterte Prüfung. Ein anderer Code, etwa 1, heisst, dass Node.js selbst abgebrochen ist.

- **`ecclium health http`** fragt den Server im selben Container einmal nach `/healthz`: an `127.0.0.1`, wenn `ECCLIUM_HTTP_ADDRESS` `0.0.0.0` oder `::` ist, sonst an diese Adresse, am Port aus `ECCLIUM_HTTP_PORT` und mit dem ersten Eintrag aus `ECCLIUM_ALLOWED_HOSTS` als `Host`. Er geht ohne Proxy, ohne TLS und ohne Token und wartet höchstens eine Sekunde auf die Verbindung und je anderthalb auf Kopf und Körper der Antwort. Gesund ist der Server bei 200 mit einer ganzen Antwort in der Frist.
- **`ecclium health runner`** liest die Metrikdatei aus `ECCLIUM_RUNNER_METRICS_FILE`. Gesund ist der Daemon, solange er sie vor höchstens 20 Minuten plus 30 Minuten je Routine, die startet, geschrieben hat. Eine Routine, die nicht startet, steht mit dem Status `refused` in der Datei und gibt keine Zeit dazu. Er schreibt sie bei seinem Start und nach jedem Durchgang, und er schaut mindestens alle 15 Minuten nach seinen Routinen ([Runner](runner.md#metrikdatei)).

| Image  | Intervall   | Frist      | Anlauf                               | Versuche |
| ------ | ----------- | ---------- | ------------------------------------ | -------- |
| Server | 30 Sekunden | 5 Sekunden | 30 Sekunden, alle 2 Sekunden geprüft | 3        |
| Runner | 60 Sekunden | 5 Sekunden | 60 Sekunden, alle 5 Sekunden geprüft | 3        |

Den Abstand der Prüfungen im Anlauf kennt Docker Engine ab Version 25. Docker selbst startet einen ungesunden Container nicht neu. Das tut erst ein Werkzeug wie autoheal oder ein Orchestrator, der den Zustand liest.
