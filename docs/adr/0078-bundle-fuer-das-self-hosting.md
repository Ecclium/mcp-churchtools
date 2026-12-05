# ADR 0078: Bundle für das Self-Hosting mit Docker Compose und Caddy, ergänzt ADR 0036 und ADR 0038

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

Bis hierher gibt es die Bausteine des Self-Hostings einzeln: den Server über HTTP mit Bearer-Tokens und dem OAuth-Modus ([ADR 0073](0073-betrieb-ueber-http.md), [ADR 0074](0074-bearer-tokens-und-oauth-pruefung.md)), den Vertrag für den Container des Runners ([ADR 0036](0036-runner-container-vertrag.md)), die Vorlage für Squid ([ADR 0035](0035-proxy-und-grenze-im-netz.md)) und zwei Images, die nur auf dem Rechner entstehen ([ADR 0038](0038-container-images.md)). Wer Ecclium für eine Gemeinde betreiben will, muss daraus selbst eine Installation zusammenstellen und dabei Netze, Besitz der Dateien, TLS und die Grenze im Netz richtig treffen. Jeder dieser Punkte lässt sich so verfehlen, dass die Installation läuft und trotzdem offen ist.

Geprüft am 05.12.2026:

- **Strenge Prüfung der Dateien:** Der Kern prüft Richtlinie, Routinen, Anbieter und ihre Ordner immer streng: Eigentümer ist der Benutzer des Prozesses, Gruppe und andere schreiben nicht. `ECCLIUM_SECRET_FILE_CHECK=relaxed` lockert nur die Dateien mit Geheimnissen. Also muss im Container nicht nur `secrets/`, sondern auch `config/` dem Benutzer 65532 gehören.
- **Volumes:** Das Image hat weder `/data` noch `/keys`. Ein neues Volume gehört root.
- **Caddy 2.11.9** ist die aktuelle Version, im Index `caddy:2.11.9@sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b` vom 05.11.2026. Das Programm trägt die Datei-Capability `cap_net_bind_service`, braucht sie in einem Container aber nicht: Docker setzt im Netz-Namensraum jedes Containers `net.ipv4.ip_unprivileged_port_start=0`, und Caddy öffnete Port 443 mit `cap_drop: ALL`, `no-new-privileges` und ohne Netz. Ohne eigene Einstellung spricht Caddy auch HTTP/3 über UDP. Für Namen wie `localhost` stellt Caddy Zertifikate seiner eigenen Zertifizierungsstelle aus.
- **Squid:** Das Image `ubuntu/squid` hat `perl`, aber weder `curl` noch `nc`.
- **Ein Befehl, der alles einrichtet,** fehlt noch. Es gibt `ecclium init egress`, `ecclium policy init`, `ecclium token`, `ecclium config check` und `ecclium doctor`.

## Optionen

1. **Nur Doku:** Die Seiten beschreiben die Teile, jeder Betreiber schreibt seine Compose-Datei. Jede Installation ist dann anders und keine geprüft.
2. **Eine Compose-Datei mit Caddy, geprüft in CI,** dazu Beispiele für die Einstellungen und ein Hilfsdienst, der die Dateien übergibt.
3. **Ein Installationsprogramm,** das Ordner, Geheimnisse und Compose-Datei erzeugt. Es bräuchte eigene Prüfungen und wäre ein weiterer Weg, auf dem Geheimnisse entstehen.

## Entscheid

Gewählt ist die zweite Option. Das Bundle liegt in `deploy/selfhost/`, die Anleitung in `docs/betrieb/selfhost.md`.

- **Dateien:** `docker-compose.example.yml`, das der Betreiber unverändert als `docker-compose.yml` übernimmt; `.env.example` für Compose selbst mit `MCP_HOST`, `HTTP_PORT` und `PUBLIC_ADDRESS`; `server.env.example` und `runner.env.example` für die Variablen von Ecclium; `Caddyfile.example`; `policy.example.yaml`; `fix-perms.mjs`; die Vorlage für Squid in `egress/`. Was der Betreiber einstellt, steht in den drei Dateien mit Variablen. Pfade im Container, Adressen, Ports, erlaubte Hosts und der vertraute Proxy stehen in der Compose-Datei und gehen vor.
- **Dienste:** `server`, `runner`, `egress`, `caddy` im Profil `tls`, `cli` und `runner-cli` im Profil `cli`, `fix-perms` im Profil `setup`. `cli` hat die Umgebung des Servers, `runner-cli` die des Runners, jeweils aus derselben Datei wie ihr Dienst, damit ein Befehl für Betreiber nie mit einer anderen Konfiguration läuft als der Dienst.
- **Images:** `ecclium-mcp-churchtools-server:local` und `ecclium-mcp-churchtools-runner:local`, mit `pull_policy: never`. Bis es veröffentlichte Images gibt, baut Compose sie aus `image/`, einer Kopie von `dist/image/`. `pnpm run image:build` legt dort eine Kopie des Dockerfiles und `SHA256SUMS` ab und nennt die Prüfsumme von `SHA256SUMS`. Der Betreiber vergleicht beides, bevor er baut. Das Label `org.opencontainers.image.version` setzt nur `image:build`; Compose setzt es nicht und fügt eigene Labels hinzu. `ecclium --version` nennt die Version trotzdem.
- **Härtung:** Jeder Dienst erbt `read_only`, `/tmp` als tmpfs, `cap_drop: ALL` und `no-new-privileges` aus einem Anker und hat Grenzen für Prozesse und Speicher, Server und Runner die aus ADR 0036. Server, Runner und die Befehle starten Node.js mit `init: true`. Der Runner hat fünf Minuten, einen begonnenen Schreibvorgang zu beenden.
- **Netze:** `frontend` für Server und `cli`, der Weg zu ChurchTools und zum Anmeldedienst. `proxy` nur für Server und Caddy, intern, im Bereich `192.0.2.0/29` aus der Dokumentation (RFC 5737), der in keinem gerouteten Netz vorkommt. Caddy hat dort die feste Adresse `192.0.2.2`, der Server eine aus `192.0.2.4/30`. `edge` nur für Caddy, für Anfragen von aussen und Let's Encrypt. `runner-int` intern für Runner, `runner-cli` und Squid, `egress-ext` nur für Squid.
- **Vertrauter Proxy:** `ECCLIUM_TRUSTED_PROXIES=192.0.2.2`, nur die Adresse von Caddy, nicht das ganze Netz. Kein anderer Container kann diese Adresse bekommen, weil der Bereich der übrigen sie auslässt.
- **Ports:** Der Server nur an `127.0.0.1:${HTTP_PORT}`, für Clients auf demselben Rechner. Caddy an `${PUBLIC_ADDRESS:-127.0.0.1}:443`. Wer Caddy aus dem Internet erreichbar macht, setzt die Adresse in `.env` bewusst. Sonst veröffentlicht kein Dienst einen Port. Die Metriken des Servers liegen auf Port 9464 nur im Netz `frontend`.
- **Caddy:** per Digest des Index, ohne Capability. Den Port 443 öffnet er dank `net.ipv4.ip_unprivileged_port_start=0`, das nur im Netz-Namensraum des Containers gilt. Die Compose-Datei setzt den Wert ausdrücklich, damit er nicht an der Voreinstellung von Docker hängt. `/config` ist ein tmpfs, die Zertifikate liegen im Volume `caddy-data`. Das `Caddyfile` schaltet die Schnittstelle zur Verwaltung ab, installiert die eigene Wurzel nicht und spricht nur HTTP/1.1 und HTTP/2, weil der Port nur für TCP veröffentlicht ist. Weiter gehen nur `/mcp`, `/healthz`, `/.well-known/oauth-protected-resource` und `/.well-known/oauth-protected-resource/mcp`; jeder andere Pfad endet bei Caddy mit 404, auch `/readyz`, das ChurchTools fragen lässt, und `/metrics`. Caddy ersetzt `X-Forwarded-For` selbst. Port 80 veröffentlicht das Bundle nicht; das Zertifikat holt Caddy über Port 443.
- **Grenze im Netz:** Der Runner erreicht nur Squid, mit der Vorlage aus ADR 0035 unverändert und der Liste aus `ecclium init egress` in `egress/targets.conf`. Bis zur ersten Liste ist die Datei leer, und Squid lässt nichts durch. Der Server geht über `frontend` direkt hinaus; ihn begrenzt die Positivliste im Code (ADR 0009). Squid für den Server hiesse, den Weg zum Anmeldedienst und seine Schlüssel durch dieselbe Liste zu führen, und bringt gegen Code am Kern vorbei weniger, weil der Server keine fremden Texte an ein Modell gibt.
- **Image von Squid:** dasselbe Image `ubuntu/squid` per Digest wie die Vorlage aus ADR 0035 und der Job `e2e`, kein eigenes aus den Paketen von Ubuntu. Ein eigenes Image wäre ein drittes, das das Projekt baut, scannt und nachführt, für einen Dienst, der nur weiterleitet und keine Geheimnisse von Ecclium sieht. Renovate schlägt neue Digests vor, und der statische Test hält Vorlage und Compose-Datei gleich. Den Scan der Images aus ADR 0038 durchläuft Squid nicht.
- **Getrennte Geheimnisse:** `secrets/server/` nur für Server und `cli`, `secrets/runner/` nur für Runner und `runner-cli`, ebenso je zwei Volumes für Zustand und Tagesschlüssel. Der Runner sieht nie das Token, die Bearer-Tokens oder die Tagesschlüssel des Servers. Die Volumes der Tagesschlüssel werden nie gesichert.
- **Strenge Prüfung mit `fix-perms`:** Die Dateien mit Geheimnissen bleiben in der Voreinstellung streng geprüft. `fix-perms` läuft im Image des Runners als root, ohne Netz, nur mit `CHOWN` und `FOWNER`, und übergibt `config/`, `secrets/server/`, `secrets/runner/` und die vier Volumes von Ecclium dem Benutzer 65532: Ordner von `config/` 755 und Dateien 644, damit der Betreiber sie lesen kann; Geheimnisse 700 und 400; Volumes 700. `config/stop` und `secrets/` selbst bleiben beim Betreiber. Ohne `DAC_OVERRIDE` und `DAC_READ_SEARCH` öffnet das Skript jeden Ordner, bevor es seine Einträge übergibt, und schliesst ihn danach von unten. Einen Link, eine Datei mit zweitem Namen oder etwas anderes als Datei oder Ordner übergibt es nicht. Ein zweiter Lauf ändert nichts. Wer Dateien nicht übergeben kann, lockert die Geheimnisse mit `ECCLIUM_SECRET_FILE_CHECK=relaxed`; `config/` braucht `fix-perms` trotzdem.
- **Prüfung in CI:** `pnpm run selfhost:check` baut in den Jobs `image-smoke-amd64` und `image-smoke-arm64` nach dem Smoke-Test das Bundle aus seinen Beispielen auf und belegt acht Dinge: Kontext und Bau, die strenge Prüfung und `fix-perms`, Gesundheit und Ports, die Pfade über Caddy, die Netze, Fehlversuche mit gefälschtem `X-Forwarded-For`, einen Lauf des Runners durch Squid und ein Audit, das den Neuaufbau der Container übersteht. Als Name dient `mcp.localhost` mit der Zertifizierungsstelle von Caddy, ChurchTools und das Modell sind Stellvertreter in einem Netz ohne Weg hinaus. Die Richter sind reine Funktionen mit Gegenproben. Ein statischer Test hält Härtung, Netze, Ports, Einbindungen, Variablen, Digests und `Caddyfile` bei jedem Lauf von `check` fest.

## Konsequenzen

- Wer das Bundle nutzt, übernimmt eine geprüfte Zusammenstellung und stellt nur in drei Dateien mit Variablen ein. Eine Änderung an der Compose-Datei verlässt den geprüften Weg.
- Nach jeder Änderung in `config/` oder `secrets/` braucht der Betreiber root und danach `fix-perms`, weil die Dateien dem Benutzer 65532 gehören. Das ist der Preis der strengen Prüfung.
- Die Images entstehen auf dem Rechner des Betreibers aus dem Kontext, den er kopiert hat. Die Prüfsummen zeigen, dass die Kopie vollständig ist, nicht, dass der Rechner, auf dem sie entstand, sauber war. Das löst erst ein veröffentlichtes Image mit Herkunftsnachweis.
- In CI baut Compose mit dem Cache von `image:build`; einen Bau ohne Cache belegt der Job nicht eigens. Er nutzt aber dieselben Digests und dieselbe Sperrdatei. Unter Linux ohne buildx baute Compose die Images am 05.12.2026 auch mit dem klassischen Builder.
- Let's Encrypt, eine echte ChurchTools-Instanz, Docker Desktop und eine Sicherung mit Rückspielung belegt die Prüfung nicht.
- Ein anderer Reverse-Proxy als Caddy ist nicht vorgesehen. Hinter einem zusätzlichen Proxy zählen die Fehlversuche aller Clients zusammen.
- Die Prüfung verlängert jeden Job `image-smoke-*` um rund eine Minute.

## Umsetzung

- `deploy/selfhost/`: Compose-Datei, Beispiele, `Caddyfile.example`, `fix-perms.mjs`. `tests/selfhost-bundle.test.mts`: der statische Test.
- `scripts/image/build.mts` legt Dockerfile und `SHA256SUMS` in den Kontext und nennt die Prüfsumme von `SHA256SUMS`.
- `scripts/selfhost/run.mts`, `scripts/selfhost/verdict.mts`, `scripts/selfhost/client.mts`: die Prüfung hinter dem Proxy. `tests/scripts/selfhost.test.mts` gibt jedem Richter Fälle, die scheitern müssen. Der Schritt steht in beiden Jobs `image-smoke-*` zwischen Smoke-Test und Scan.
- Renovate führt die Digests von Caddy und Squid im Bundle nach, ohne selbst zu mergen.
- Lauf am 05.12.2026 unter Linux auf arm64 mit Docker 29.1.3 und Compose 2.40.3, ohne buildx: alle acht Proben bestanden in 52 Sekunden. Zeilen des Audits vor dem Neuaufbau 11, danach 11, nach einem weiteren Fehlversuch 12. Der erste Lauf scheiterte an einem Label, das Compose selbst setzt; seither übergeht der Vergleich die Labels von Compose.
