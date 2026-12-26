# Self-Hosting mit Docker Compose

**In Entwicklung.** Es gibt noch keine veröffentlichte Version und keine veröffentlichten Images. Diese Seite führt Sie mit dem Bundle aus `deploy/selfhost/` zu einer Installation auf einem Linux-Rechner: der Server über HTTP hinter Caddy mit TLS, der Runner der Routinen in einem internen Netz hinter Squid und die Befehle für Betreiber, alles mit Docker Compose ([ADR 0078](../adr/0078-bundle-fuer-das-self-hosting.md)). Die Dateien der ersten Einrichtung schreibt `ecclium init` aus Ihren Antworten ([ADR 0080](../adr/0080-pruefen-mit-doctor-und-einrichten-mit-init.md)).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools.

## Zuerst die Grenzen

- Geprüft ist das Bundle unter Linux auf amd64 und arm64, in CI bei jedem Pull Request mit Stellvertretern für ChurchTools und ein Modell ([Was die Prüfung belegt](#was-die-prüfung-belegt)). Gegen eine echte ChurchTools-Instanz, mit Let's Encrypt und mit Docker Desktop unter macOS oder Windows lief es noch nicht.
- Docker Desktop und manche NAS zeigen eingebundene Ordner mit anderen Besitzern, als Ecclium verlangt. Dort startet Ecclium womöglich nicht ([Ohne Besitz der Dateien](#ohne-besitz-der-dateien)).
- Die Images bauen Sie selbst aus dem Quellcode, bis es veröffentlichte gibt.
- Wer den Server aus dem Internet erreichen soll, braucht einen Namen im DNS, der auf den Rechner zeigt, und Port 443 von aussen.

## Was Sie brauchen

- Einen Linux-Rechner mit Docker Engine ab Version 28.0 und dem Plugin Docker Compose v2, mit lokalem Dateisystem, ohne Netzlaufwerk. Für `init` braucht es Compose ab Version 2.35: Ältere Versionen starten `init` nicht, solange `server.env` und `runner.env` fehlen. Docker Engine ab 28.0 braucht es für das Netz `runner-int`: Ältere Versionen legen es mit der Gateway-Art `isolated` nicht an, und das Bundle startet nicht.
- Einen Rechner mit dem Repository, Node.js, pnpm und Docker, um die Images zu bauen, wie unter [Container-Images](container.md#bauen). Das darf derselbe sein.
- In ChurchTools zwei Dienstkonten, eines für den Server und eines für den Runner, mit Token ([Dienstkonto](dienstkonto.md)). Runner und Server teilen kein Token.
- Für eine Routine mit Modell einen Anbieter und einen Schlüssel dafür ([Anbieter](../providers.md)).

## Aufbau

| Dienst       | Image                                  | Netze                      | Port am Rechner                        |
| ------------ | -------------------------------------- | -------------------------- | -------------------------------------- |
| `server`     | `ecclium-mcp-churchtools-server:local` | `frontend`, `proxy`        | `127.0.0.1:8765`                       |
| `runner`     | `ecclium-mcp-churchtools-runner:local` | `runner-int`               | keiner                                 |
| `egress`     | `ubuntu/squid` per Digest              | `runner-int`, `egress-ext` | keiner                                 |
| `caddy`      | `caddy` per Digest, Profil `tls`       | `edge`, `proxy`            | `127.0.0.1:443`, oder `PUBLIC_ADDRESS` |
| `cli`        | Image des Servers, Profil `cli`        | `frontend`                 | keiner                                 |
| `runner-cli` | Image des Runners, Profil `cli`        | `runner-int`               | keiner                                 |
| `init`       | Image des Servers, Profil `setup`      | `frontend`                 | keiner                                 |
| `fix-perms`  | Image des Runners, Profil `setup`      | keines                     | keiner                                 |

- `proxy` und `runner-int` sind interne Netze ohne Weg hinaus. Beide haben zudem die Gateway-Art `isolated`: Docker gibt dem Host darin keine Adresse, so erreichen Runner, Server und Caddy auch keinen Dienst des Docker-Hosts. Das Gateway von `proxy` steht fest auf `192.0.2.1`, ausserhalb der Adressen des Servers. Caddy erreicht den Server nur über `proxy`, mit der festen Adresse `192.0.2.2`, und nur ihr glaubt der Server die Kopfzeile `X-Forwarded-For` ([Rate-Limit und Reverse-Proxy](http.md#rate-limit-und-reverse-proxy)).
- Der Runner erreicht ChurchTools und das Modell nur über Squid ([Grenze im Netz mit Squid](egress.md)). Der Server geht über `frontend` direkt hinaus; ihn begrenzt die Positivliste im Code.
- Jeder Container läuft mit nur lesbarem Dateisystem, `/tmp` im Speicher, ohne Capabilities, ohne neue Rechte und mit Grenzen für Prozesse und Speicher ([Container starten](container.md#container-starten)). Sein Log hält Docker in höchstens drei Dateien zu 10 MB, damit Anfragen ohne Anmeldung die Platte nicht füllen, auf der auch Audit und Zähler liegen. `fix-perms` läuft als root, aber ohne Netz und nur mit den Capabilities `CHOWN` und `FOWNER`.
- Die Metriken des Servers antworten nur im Netz `frontend` unter `http://server:9464/metrics`, nie über Caddy und nie auf dem Rechner. Die des Runners liegen als Datei `/data/metrics/runner.prom` im Volume `runner-state` ([Runner](runner.md)).

Der Ordner der Installation sieht am Ende so aus:

```text
ecclium/                   700, Ihr Benutzer
  docker-compose.yml       aus docker-compose.example.yml, unverändert
  .env  Caddyfile  fix-perms.mjs  update.sh
  server.env  runner.env   aus ecclium init
  image/                   Kontext der Images, Kopie von dist/image/
  egress/squid.conf        Vorlage, unverändert
  egress/targets.conf      Liste aus ecclium init, später aus ecclium init egress
  init-state/              Ihr Benutzer, 700: Audit der Lesevorgänge von ecclium init
  config/                  nach fix-perms: Benutzer 65532, 755 und 644
    policy.yaml  providers.yaml  routines/
    stop/                  Ihr Benutzer, 755: Kill-Switches
  secrets/                 Ihr Benutzer, 700
    server/                nach fix-perms: Benutzer 65532, 700, Dateien 400
    runner/                nach fix-perms: Benutzer 65532, 700, Dateien 400
```

## 1. Images bauen

Bauen Sie auf dem Rechner mit dem Repository Produkt, Tarballs und den Kontext der Images:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run product:pack
pnpm run image:build --context-only
```

`dist/image/` enthält danach die beiden Tarballs, `package.json`, `package-lock.json`, eine Kopie des Dockerfiles, die Datei `ecclium-image-date` mit dem Tag des Kontexts und `SHA256SUMS`. Der letzte Befehl nennt die Prüfsumme von `SHA256SUMS` selbst. Notieren Sie sie.

Kopieren Sie `dist/image/` auf den Linux-Rechner als `image/` in den Ordner der Installation (Schritt 2) und vergleichen Sie dort:

```sh
cd /pfad/zu/ecclium
sha256sum image/SHA256SUMS
(cd image && sha256sum -c SHA256SUMS)
```

Die erste Zeile muss die notierte Prüfsumme zeigen, die zweite jede Datei mit «OK». Erst dann baut Docker Compose die Images daraus:

```sh
docker compose build
```

`npm ci` prüft beim Bau jede Prüfsumme der Sperrdatei und führt kein Skript eines Pakets aus ([Container-Images](container.md#bauen)). Die Images heissen `ecclium-mcp-churchtools-server:local` und `ecclium-mcp-churchtools-runner:local` und bleiben auf dem Rechner. Von denen aus `pnpm run image:build` unterscheiden sie sich nur in Labels: Das Label mit der Version setzt nur `image:build`, und Compose fügt eigene hinzu.

## 2. Ordner anlegen

Legen Sie den Ordner der Installation an und kopieren Sie die Dateien aus `deploy/selfhost/` des Repositorys hinein:

```sh
mkdir -m 700 /pfad/zu/ecclium
cd /pfad/zu/ecclium
cp /pfad/zum/repository/deploy/selfhost/docker-compose.example.yml docker-compose.yml
cp /pfad/zum/repository/deploy/selfhost/.env.example .env
cp /pfad/zum/repository/deploy/selfhost/Caddyfile.example Caddyfile
cp /pfad/zum/repository/deploy/selfhost/fix-perms.mjs fix-perms.mjs
cp /pfad/zum/repository/deploy/selfhost/update.sh update.sh
mkdir -m 755 egress
cp /pfad/zum/repository/deploy/selfhost/egress/squid.conf egress/squid.conf
```

`docker-compose.yml` ändern Sie nicht. In `.env` steht, was Docker Compose selbst liest: `MCP_HOST`, der Name des Servers, etwa `mcp.example.org`; `HTTP_PORT`, der Port am Rechner; `PUBLIC_ADDRESS`, die Adresse, an der Caddy wartet; `SERVER_DIGEST` und `RUNNER_DIGEST`, die Digests der veröffentlichten Images. Es gibt noch keine: Lassen Sie beide leer, dann nimmt das Bundle die Images aus Schritt 1. Ohne `MCP_HOST` endet jeder Befehl von Docker Compose mit einem Fehler. Bauen Sie dann die Images, wie Schritt 1 beschreibt. `server.env`, `runner.env`, `config/`, `egress/targets.conf` und `secrets/` schreibt Schritt 3.

### Aus dem Bundle eines Release

Sobald es einen Release gibt, ersetzt sein Bundle die Schritte 1 und 2. Noch gibt es keinen. Das Bundle enthält alle Dateien aus `deploy/selfhost/` unter ihren richtigen Namen, dazu `images.env` mit den Digests der Images. Prüfen Sie seine Herkunft, bevor Sie es entpacken; mit der Attestation als Datei braucht `gh` dafür kein Konto:

```sh
version=0.1.0
release=https://github.com/Ecclium/mcp-churchtools/releases/download/v$version
curl -fLO "$release/ecclium-selfhost-$version.tar.gz"
curl -fLO "$release/ecclium-selfhost-$version.attestation.json"
gh attestation verify "ecclium-selfhost-$version.tar.gz" \
  --bundle "ecclium-selfhost-$version.attestation.json" \
  --repo Ecclium/mcp-churchtools \
  --signer-workflow Ecclium/mcp-churchtools/.github/workflows/release.yml \
  --source-ref refs/heads/main
```

Nur wenn der letzte Befehl mit 0 endet, geht es weiter:

```sh
mkdir -m 700 /pfad/zu/ecclium
tar -xzf "ecclium-selfhost-$version.tar.gz" -C /pfad/zu/ecclium
cd /pfad/zu/ecclium
cp .env.example .env
. ./images.env
docker pull "ghcr.io/ecclium/mcp-churchtools-server@$SERVER_DIGEST"
docker pull "ghcr.io/ecclium/mcp-churchtools-runner@$RUNNER_DIGEST"
```

Übertragen Sie `SERVER_DIGEST` und `RUNNER_DIGEST` aus `images.env` nach `.env` und setzen Sie `MCP_HOST`. Docker Compose nimmt dann diese Images und baut keine. Spätere Fassungen holt [`update.sh`](#mit-updatesh).

## 3. Einrichten mit `ecclium init`

`ecclium init` fragt nach allem, was eine erste Installation braucht, prüft jede Antwort und schreibt erst, wenn alle passen:

```sh
docker compose --profile setup run --rm --user "$(id -u):$(id -g)" init
```

Mit `--user` läuft es als Ihr Benutzer, und die Dateien gehören Ihnen, bis `fix-perms` sie übergibt. Ohne die Option kann es nicht in den Ordner schreiben und endet mit 77. Es fragt nacheinander nach:

1. der Adresse Ihrer ChurchTools-Instanz, ohne Port;
2. der Zeitzone der Gemeinde, voreingestellt `Europe/Zurich`;
3. den Toolsets des Servers; ohne Toolset bietet er nur `ct_whoami` an ([Tools](../tools.md));
4. dem Token des Dienstkontos des Servers und dem Token des eigenen Dienstkontos des Runners ([Dienstkonto](dienstkonto.md));
5. der Stelle oder Rolle, die man zu Seiten von Ecclium fragt, ohne Kontaktdaten ([Richtlinie](../policy.md));
6. dem Sprachmodell der Routinen: Endpunkt, Name, Kurzname des Anbieters, Land des Rechenzentrums, ausserhalb der Schweiz und des EWR die Grundlage der Übermittlung, ob es sich an ein JSON-Schema hält, und dem Schlüssel des Anbieters ([Anbieter](../providers.md));
7. der Adresse des Anmeldediensts, leer ohne den [OAuth-Modus](http.md#oauth-modus).

Tokens und den Schlüssel tippen Sie unsichtbar. `init` zeigt sie nie und schreibt sie nur in `secrets/`. Eine Antwort, die nicht passt, fragt es noch einmal ab. Ctrl-C bricht ab, ohne eine Datei des Bundles zu schreiben; nur `init-state/` mit dem Audit seiner Lesevorgänge bleibt.

Mit jedem Token liest `init` die Rechte seines Kontos mit `ct_whoami`, beide Lesevorgänge in einem Lauf im Audit unter `init-state/`. Beim Server nennt es wie `ecclium doctor` Rechte, die seine Tools nicht brauchen, und Rechte, die ihnen fehlen ([Prüfen mit `ecclium doctor`](doctor.md)). Beim Runner nennt es die Rechte; welche seine Routinen brauchen, prüft `doctor --runner` in Schritt 7. Gehören beide Tokens zum selben Konto, warnt es. Ein Befund hält `init` nicht an. Erreicht es ChurchTools nicht, endet es mit 69.

Zum Schluss lädt `init` die Konfiguration von Server und Runner, wie die Container sie sehen werden. Erst wenn beide laden, schreibt es:

| Datei oder Ordner       | Inhalt                                                                         |
| ----------------------- | ------------------------------------------------------------------------------ |
| `server.env`            | Adresse von ChurchTools, Zeitzone, Toolsets, `ECCLIUM_READ_ONLY=true`          |
| `runner.env`            | Adresse von ChurchTools und Zeitzone                                           |
| `config/policy.yaml`    | `interactive.inquiriesTo`, keine Ziele zum Schreiben                           |
| `config/providers.yaml` | der Anbieter `default`                                                         |
| `egress/targets.conf`   | die Liste der Ziele für Squid                                                  |
| `secrets/server/`       | Token, Schlüssel der Kennzeichnung, eine leere Datei der Bearer-Tokens         |
| `secrets/runner/`       | Token, Schlüssel der Pseudonyme und der Kennzeichnung, Schlüssel des Anbieters |

Die drei Schlüssel erzeugt es selbst. Die Dateien in `secrets/` haben die Rechte 600, ihre Ordner 700. `init` überschreibt nie eine Datei: Liegt eine davon schon im Ordner, endet es vor der ersten Frage mit 73 und nennt sie. Scheitert das Schreiben, entfernt es, was es in diesem Lauf geschrieben hat. Ohne Terminal, etwa mit den Antworten aus einer Datei und `-T`, liest es jede Antwort als eine Zeile und endet bei der ersten, die nicht passt, mit 65; so prüft CI das Bundle.

## 4. Von Hand ergänzen

Der Server, den `init` einrichtet, liest nur. Was darüber hinausgeht, tragen Sie selbst ein:

- `config/policy.yaml`: Kontaktdaten unter `interactive.contacts` und unter `targets` die Ziele, auf die bestätigte Schreibvorgänge gehen dürfen ([Richtlinie](../policy.md)). Der Server schreibt erst mit `ECCLIUM_READ_ONLY=false` in `server.env`.
- `config/routines/`: die Routinen des Runners, wie unter [Runner einrichten](runner-einrichten.md). Eine Routine, die in ChurchTools schreibt, braucht einen Eintrag unter `unattended`.
- `runner.env`: `ECCLIUM_EGRESS_ALLOW_LAN` für ein Ziel im lokalen Netz, etwa ein Modell in Ihrem Netz. Danach erzeugen Sie die Liste der Ziele neu (Schritt 6).
- Jede Datei in `secrets/` hat die Rechte 600 und enthält ein Geheimnis. Ein weiteres Konto des Runners, das die Richtlinie nennt, bekommt sein Token in `secrets/runner/ct_token_<Alias>`, etwa so, ohne dass das Token in der Liste Ihrer Befehle landet:

```sh
(umask 077 && read -rs token && printf '%s\n' "$token" > secrets/runner/ct_token_<Alias>)
```

Jede Variable beschreibt [Konfiguration](../configuration.md). Die Pfade im Container setzt `docker-compose.yml`; seine Werte gehen vor. Wer ohne `init` einrichtet, findet in `deploy/selfhost/` die Beispiele `server.env.example`, `runner.env.example` und `policy.example.yaml` und legt die Dateien aus der Tabelle von Schritt 3 selbst an, die Schlüssel etwa mit `openssl rand -hex 32`.

## 5. Dateien übergeben

Ecclium läuft als Benutzer 65532 und verlangt, dass ihm Konfiguration und Geheimnisse gehören und Gruppe und andere sie nicht schreiben können. Vorher endet jeder Befehl mit 78, etwa so:

```sh
docker compose run --rm -T cli config check
```

`fix-perms` übergibt `config/`, `secrets/server/`, `secrets/runner/` und die Volumes dem Benutzer 65532:

```sh
docker compose --profile setup run --rm fix-perms
```

- `config/`: Ordner 755, Dateien 644, damit Sie sie weiter lesen. `config/stop` bleibt Ihr Ordner, nur das Schreibrecht für Gruppe und andere geht weg.
- `secrets/server/` und `secrets/runner/`: Ordner 700, Dateien 400. `secrets/` selbst bleibt Ihr Ordner mit 700.
- Einen Link, eine Datei mit einem zweiten Namen oder etwas, das weder Datei noch Ordner ist, lässt `fix-perms` unverändert und nennt es; dann endet es mit einem Fehler.
- `fix-perms` nennt, wie viele Dateien, Ordner und Volumes es übergeben hat. Ein zweiter Lauf ändert nichts mehr und meldet «Alles war schon übergeben, nichts geändert.»

Danach ändern Sie eine Datei in `config/` oder `secrets/` mit den Rechten von root, etwa mit `sudo`, und lassen `fix-perms` erneut laufen. Server und Runner lesen Richtlinie, Anbieter und Routinen nur beim Start, der Server auch sein Token für ChurchTools. Prüfen Sie die Konfiguration (Schritt 6) und starten Sie danach neu, mit dem Befehl aus Schritt 7. Ohne Neustart gelten die alten Regeln weiter, auch bei einem neuen Verbot.

## 6. Token, Liste der Ziele, Prüfung

Die Datei der Bearer-Tokens `secrets/server/http-tokens.yaml` ist nach `init` leer. Das Token für einen Client legt `cli` darin an. Das Token geht allein auf stdout, hier in eine Datei, die nur Sie lesen können:

```sh
(umask 077 && docker compose run --rm -T cli token create claude-code-buero > /pfad/zum/client-token)
```

Ein Token für Schreib-Tools braucht `--write` ([Bearer-Tokens](http.md#bearer-tokens)). Die Liste der Ziele für Squid hat `init` geschrieben. Neu erzeugt sie `runner-cli` aus der Konfiguration des Runners:

```sh
docker compose run --rm -T runner-cli init egress > egress/targets.conf.neu && mv egress/targets.conf.neu egress/targets.conf
```

Ersetzen Sie die Liste nur, wenn der Befehl mit 0 endet, und hängen Sie nie eine Liste an eine bestehende an ([Liste der Ziele erzeugen](egress.md#liste-der-ziele-erzeugen)). Nach jeder Änderung von `ECCLIUM_CHURCHTOOLS_URL`, der Anbieter, der Ping-URL oder von `ECCLIUM_EGRESS_ALLOW_LAN` in `runner.env` erzeugen Sie die Liste neu. Dann prüfen Sie die Konfiguration beider und starten neu (Schritt 7), denn auch Squid liest die Liste nur beim Start:

```sh
docker compose run --rm -T cli config check --http
docker compose run --rm -T runner-cli config check --runner
```

## 7. Starten

```sh
docker compose --profile tls up --detach --force-recreate
docker compose ps
```

Derselbe Befehl startet nach jeder Änderung neu. `--force-recreate` gehört dazu: Docker Compose erneuert einen Container sonst nur, wenn sich `docker-compose.yml`, `.env`, `server.env`, `runner.env` oder das Image ändern, nicht nach einer Änderung in `config/`, `secrets/`, `egress/` oder am `Caddyfile`. `docker compose restart` wiederum übernimmt keine Änderung der drei Dateien mit Variablen. Der Neustart unterbricht den Server kurz und beendet offene Rückfragen. Ohne Neustart wirken die Kill-Switches in `config/stop/`, die Bearer-Tokens und die Tokens des Runners.

Squid startet zuerst, der Runner erst, wenn Squid gesund ist. Nach kurzer Zeit zeigt `docker compose ps` Server, Runner und Squid als `healthy`; Caddy hat keinen Healthcheck und zeigt nur `running`. Ohne Routine in `config/routines/` meldet der Runner in `docker compose logs runner`, dass er ohne Arbeit wartet, und bleibt gesund. Legen Sie Routinen an wie in Schritt 4 und starten Sie danach mit demselben Befehl neu. Ein Runner, der nicht gesund wird, nennt den Grund in `docker compose logs runner`; endet er mit 69, erreicht er ChurchTools nicht durch Squid, meist weil ein Ziel in der Liste fehlt, etwa nach einer Änderung von `runner.env` ohne neue Liste (Schritt 6).

Dann prüfen Sie Server und Runner mit `doctor` ([Prüfen mit `ecclium doctor`](doctor.md)):

```sh
docker compose run --rm -T cli doctor --http
docker compose run --rm -T runner-cli doctor --runner
```

Beide enden ohne Befund mit 0. `cli doctor --http` liest die Rechte des Kontos des Servers, vergleicht die Uhr mit ChurchTools und prüft die Bearer-Tokens, den Anmeldedienst und das Alter des Images. `runner-cli doctor --runner` prüft dazu den Weg durch Squid, die Anbieter, die Routinen und die Konten des Runners.

Ohne das Profil `tls` startet Caddy nicht, und der Server ist nur unter `http://127.0.0.1:8765/mcp` auf diesem Rechner erreichbar, etwa für Claude Code auf demselben Rechner ([Claude Code](http.md#claude-code)). Ein anderer Reverse-Proxy als Caddy ist im Bundle nicht vorgesehen: Der Server glaubt `X-Forwarded-For` nur von der Adresse von Caddy, und hinter einem anderen Proxy zählen die Fehlversuche aller Clients zusammen.

## 8. Reverse-Proxy und TLS

Caddy nimmt Anfragen an den Namen aus `MCP_HOST` an und gibt nur weiter:

- `/mcp`, den Weg der Clients;
- `/healthz`, für eine Überwachung von aussen;
- `/.well-known/oauth-protected-resource` und `/.well-known/oauth-protected-resource/mcp`, die Metadaten des [OAuth-Modus](http.md#oauth-modus). Ohne ihn antwortet der Server dort mit 404.

Jeder andere Pfad endet bei Caddy mit 404, auch `/readyz`, weil jede Frage dort ChurchTools fragen lässt, und `/metrics`. Caddy ersetzt `X-Forwarded-For` durch die Adresse des Clients und übernimmt keine Angabe des Clients selbst.

Voreingestellt wartet Caddy nur an `127.0.0.1:443`. Für Clients aus dem Internet, etwa claude.ai:

1. Legen Sie im DNS für Ihren Namen, etwa `mcp.example.org`, einen Eintrag an, der auf die öffentliche Adresse des Rechners zeigt.
2. Setzen Sie in `.env` `MCP_HOST=mcp.example.org` und `PUBLIC_ADDRESS` auf die Adresse des Rechners, an der Anfragen von aussen ankommen, etwa `203.0.113.10`. Öffnen Sie Port 443 in der Firewall.
3. Starten Sie Caddy und den Server neu: `docker compose --profile tls up --detach --force-recreate`.

Caddy holt dann für den Namen ein Zertifikat von Let's Encrypt über Port 443 und erneuert es selbst; die Zertifikate liegen im Volume `caddy-data`. Port 80 veröffentlicht das Bundle nicht. Clients verbinden sich mit `https://mcp.example.org/mcp` und dem Bearer-Token aus Schritt 6.

Ein Name wie `mcp.localhost` bekommt ein Zertifikat der lokalen Zertifizierungsstelle von Caddy, nicht von Let's Encrypt. So prüft CI das Bundle.

## Anhalten, Rücknahme und Freigabe

Die Befehle für Betreiber laufen in `cli` und `runner-cli`, mit derselben Konfiguration wie Server und Runner:

```sh
docker compose run --rm -T cli audit verify
docker compose run --rm -T runner-cli audit show --run <Lauf>
docker compose run --rm -T runner-cli queue list --runner
docker compose run --rm -T runner-cli run-once <Kennung>
docker compose run --rm -T runner-cli doctor --runner
```

Eine Freigabe verlangt ein Terminal und den Prüfwert aus `queue show`. Rufen Sie `queue approve` darum ohne `-T` auf, damit Docker Compose dem Befehl Ihr Terminal gibt:

```sh
docker compose run --rm -T runner-cli queue show --runner <Kennung>
docker compose run --rm runner-cli queue approve --runner <Kennung> --confirm <Prüfwert>
```

Einen Eintrag des Servers geben Sie ebenso in `cli` frei, ohne `--runner`:

```sh
docker compose run --rm -T cli queue show <Kennung>
docker compose run --rm cli queue approve <Kennung> --confirm <Prüfwert>
```

Welche Befehle mit der Umgebung des Runners laufen, nennt [Befehle für Betreiber](runner.md#befehle-für-betreiber). Einen Kill-Switch legen Sie als Datei in `config/stop/` an, ohne root und ohne Neustart ([Anhalten](runner.md#anhalten)). `doctor --runner` prüft in `runner-cli` auch den Weg durch Squid ([Prüfen mit `ecclium doctor`](doctor.md)).

## Aktualisieren

Bauen Sie den Kontext der Images neu (Schritt 1), ersetzen Sie `image/` durch die neue Kopie, vergleichen Sie die Prüfsummen und starten Sie mit den neuen Images:

```sh
docker compose build
docker compose --profile tls up --detach --force-recreate
```

Ein neues Bauen aus demselben Kontext macht die Images nicht jünger, weil ihre Basis-Images per Digest fest sind. Ab 30 Tagen gibt `ecclium doctor` einen Hinweis, der nicht zählt. Ist der Kontext älter als 90 Tage, meldet `ecclium doctor` das Alter des Images als Befund; dann braucht es eine neuere Fassung von Ecclium.

Kommt mit einer neuen Version eine neue `docker-compose.example.yml`, ein neues `Caddyfile.example` oder eine neue Vorlage für Squid, ersetzen Sie Ihre Kopie vor dem Start und vergleichen Ihre Einstellungen mit den neuen Beispielen. Der Runner beendet einen begonnenen Schreibvorgang, bevor er anhält, und hat dafür bis zu fünf Minuten.

### Mit `update.sh`

`update.sh` wechselt zwischen veröffentlichten Images ([ADR 0082](../adr/0082-aktualisieren-im-self-hosting.md)). Noch gibt es keine: Solange `SERVER_DIGEST` und `RUNNER_DIGEST` in `.env` leer sind, endet das Skript mit einem Fehler und ändert nichts. Es läuft auf dem Rechner im Ordner der Installation, als Benutzer mit Zugriff auf Docker, und braucht Docker mit Compose und buildx, `flock`, `curl` und `gh`.

```sh
./update.sh --check
./update.sh
./update.sh --minor 0.2
./update.sh --rollback
```

- `--check` nennt die installierte und die neueste Fassung derselben Minor-Version und ändert nichts. Es endet mit 10, wenn eine neuere bereitsteht, sonst mit 0. So können Sie es selbst planen, etwa mit cron. Das Bundle wechselt nie von sich aus.
- Ohne Option wechselt das Skript zur neuesten Patch-Version, mit `--minor` zu einer neueren Minor-Version. Lesen Sie davor im Changelog, was Sie als Betreiber tun müssen.
- Vor jedem Wechsel holt es das Bundle der neuen Fassung vom Release und prüft dessen Herkunft. Das Bundle nennt die Digests beider Images, die Prüfung gilt also auch für sie. Ein Konto bei GitHub braucht es dafür nicht. Ist die Herkunft nicht belegt oder fehlt `gh`, ändert es nichts. Eine Option, die das übergeht, gibt es nicht.
- Ändern sich Dateien des Bundles, etwa `docker-compose.yml` mit neuen Digests für Squid und Caddy, zeigt es die Unterschiede und fragt im Terminal, bevor es sie ersetzt. Was Sie selbst an diesen Dateien geändert haben, geht dabei verloren und liegt danach in der Sicherung. Ohne Terminal, etwa aus cron, ändert es dann nichts. Ihre eigenen Dateien ersetzt es nie: `.env` bis auf die Digests, `server.env`, `runner.env`, `config/`, `secrets/` und `egress/targets.conf`.
- Dann hält es Runner und Server an und sichert `.env`, die Dateien des Bundles, `config/` und beide Volumes mit dem Zustand nach `backup/<Zeitpunkt>/`, nie die Tagesschlüssel. Die Sicherung enthält das Audit. Alte Ordner löscht das Skript nicht; löschen Sie sie, wenn Sie sie nicht mehr brauchen. Den neuesten braucht `--rollback`. Haben sich Dateien des Bundles geändert, starten auch Squid, Caddy und eigene Dienste des Projekts neu, sofern sie liefen.
- Wird die neue Fassung nicht gesund oder lädt sie die Konfiguration nicht, kommt die vorige mit ihrem Zustand und ihren Dateien zurück, und das Skript endet mit 20. Den Zustand der gescheiterten Fassung samt Audit finden Sie in `backup/<Zeitpunkt>/gescheitert/`. Endet es mit 21, läuft auch die vorige nicht wieder; sehen Sie dann in den Logs nach.
- `--rollback` kehrt zur vorigen Fassung zurück, mit ihren Dateien des Bundles, und behält den Zustand. Unterscheiden sich die Dateien, fragt es auch hier. Mit `--restore-state` spielt es auch den Zustand aus der Sicherung zurück; was seither geschah, liegt dann nur noch in der Sicherung dieses Aufrufs.
- `config/` spielt es nie zurück, damit ein Kill-Switch, den Sie inzwischen gesetzt haben, stehen bleibt. Die gesicherte Fassung liegt als `config.tar` in der Sicherung.

## Sichern

Docker legt die Volumes unter dem Namen des Projekts an, `ecclium_` und dem Namen aus `docker-compose.yml`:

- `ecclium_server-state` und `ecclium_runner-state`: Audit, Zustand, Warteschlange, Snapshots, Entwürfe. Sichern Sie diese beiden.
- `ecclium_server-keys` und `ecclium_runner-keys`: die Tagesschlüssel. Sichern Sie diese nie; ohne sie lassen sich alte Pseudonyme nicht mehr auflösen, und so soll es sein ([ADR 0031](../adr/0031-persistenz-und-tagesschluessel.md)).
- `ecclium_caddy-data`: die Zertifikate, die Caddy neu holen kann.
- Dazu den Ordner der Installation ohne `secrets/`; die Geheimnisse sichern Sie getrennt.

Ein Audit, das `--force-recreate` überlebt, belegt die Prüfung in CI; eine Sicherung und ihre Rückspielung belegt sie nicht.

## Ohne Besitz der Dateien

Kann Ihr Rechner Dateien nicht dem Benutzer 65532 übergeben, etwa ein Ordner auf einem NAS oder unter Docker Desktop, lockert `ECCLIUM_SECRET_FILE_CHECK=relaxed` in `server.env` und `runner.env` die Prüfung der Geheimnisse ([Geheimnisse einer Plattform](container.md#geheimnisse-einer-plattform)). Die Dateien in `config/`, Zustand und Audit prüft Ecclium weiter streng; `fix-perms` brauchen Sie dafür trotzdem. Ob das unter Docker Desktop reicht, ist nicht geprüft.

## Was die Prüfung belegt

`pnpm run selfhost:check` baut das Bundle in den Jobs `image-smoke-amd64` und `image-smoke-arm64` bei jedem Pull Request auf, mit den Beispielen dieses Ordners, Stellvertretern für ChurchTools und ein Modell und `mcp.localhost` als Name ([ADR 0078](../adr/0078-bundle-fuer-das-self-hosting.md)). Es belegt:

1. Die Kopie des Kontexts passt zu `SHA256SUMS`, und Compose baut daraus Images mit demselben Benutzer, Entrypoint, Befehl, Healthcheck, denselben Variablen und Labels wie `image:build`.
2. Compose baut die Images und startet `init` ohne `server.env` und `runner.env`. Mit den Antworten auf stdin liest `init` beide Konten am Stellvertreter von ChurchTools, endet mit 0, schreibt jede Datei des Bundles und zeigt weder Token noch Schlüssel. Ein zweiter Lauf endet vor der ersten Frage mit 73 und ändert nichts. Dafür steht der Stellvertreter von ChurchTools auch im Netz `frontend`.
3. Vor `fix-perms` endet `config check` mit 78. Danach gehören die Ordner wie oben beschrieben, ein zweiter Lauf ändert nichts und meldet das, und `token create`, beide `config check` und `init egress` gehen.
4. Server, Runner und Squid werden gesund, Caddy läuft. Nur der Server und Caddy veröffentlichen einen Port, beide nur an `127.0.0.1`.
5. Über Caddy antworten `/healthz` und die Metadaten vom Server, `/readyz`, `/metrics`, `/` und jeder andere Pfad mit 404 von Caddy. Ohne Token und mit falschem Token antwortet der Server mit 401, mit dem Token mit seinen Tools.
6. Die Metriken antworten nur im Netz `frontend`. Aus dem Netz `edge` von Caddy ist der Server nicht erreichbar, am Rechner nur auf seinem Port. Aus dem Netz `proxy` antwortet am Gateway auf Port 22 nichts, auch keine abgewiesene Verbindung.
7. Fehlversuche mit gefälschtem `X-Forwarded-For` zählen für die Adresse des Clients und enden mit 429, ein anderer Client bekommt weiter 401.
8. Ein Lauf von Hand liest das Wiki, fragt das Modell und legt einen Entwurf ab, beides nur durch Squid.
9. Das Audit des Servers übersteht `docker compose up --force-recreate`, und `audit verify` prüft danach eine Zeile mehr.
10. `cli doctor --http` und `runner-cli doctor --runner` enden ohne Befund mit 0. Der Server liest die Rechte seines Kontos mit einer Zeile mehr im Audit, beide messen die Uhr am Stellvertreter von ChurchTools, das Token zeigt seinen letzten Gebrauch, und beide nennen das Alter des Images mit dem Tag aus `ecclium-image-date`.
11. `update.sh` wechselt mit einer lokalen Registry und Stellvertretern für `gh` und `curl` zwischen Fassungen. `--check` endet mit 0 und mit 10. Ohne belegte Herkunft ändert sich nichts, ebenso ohne Terminal, wenn sich Dateien des Bundles ändern. Eine Fassung mit anderer Compose-Datei und anderer Vorlage für Squid, deren Server nie gesund wird, endet mit 20: Die vorige läuft wieder mit ihrem Zustand und ihren Dateien, und der Zustand der gescheiterten liegt daneben. Die nächste Fassung läuft mit den geänderten Dateien, und `--rollback --restore-state` führt zu den vorigen zurück. Die Prüfung der Herkunft an einem echten Release belegt das nicht.
