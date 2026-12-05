# ADR 0004: Getrennte Container-Images für Server und Runner, gleicher Inhalt aus dem npm-Tarball, Trennung über Rechte und Zugangsdaten

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

Im Self-Hosting laufen zwei Dienste. Der Server beantwortet Anfragen von MCP-Clients, liest aus ChurchTools, schreibt nur, wenn der Betreiber Schreib-Tools freischaltet, und muss einen Port anbieten. Der Runner führt Routinen nach Zeitplan aus, schreibt nur, was die Richtlinie erlaubt, bietet keinen Port an und erreicht im Self-Hosting das Netz nur über einen Proxy (ADR 0009). Die beiden brauchen verschiedene Zugangsdaten, Rechte und Netze.

Veröffentlicht wird genau ein Produktpaket, `@ecclium/mcp-churchtools`, gebündelt und mit dem Befehl `ecclium` (ADR 0022). Festzulegen ist, ob Server und Runner ein gemeinsames Image haben oder zwei, und was darin liegt.

## Optionen

1. **Ein Image, die Rolle über den Befehl:** ein Build und eine Prüfung, aber die Rolle ist nur ein Argument beim Start. Wer ein Image betreibt, sieht ihm nicht an, wofür es gedacht ist, und Rechte und Netze hängen allein an der Compose-Datei.
2. **Zwei Images mit verschiedenem Inhalt,** der Server ohne den Code des Runners: weniger Code im Server, aber zwei Builds, zwei Prüfungen und zwei Stände, die auseinanderlaufen können, obwohl das veröffentlichte Paket beides enthält.
3. **Zwei Images mit gleichem Inhalt aus genau dem npm-Tarball,** getrennt über Befehl, Rechte, Zugangsdaten und Netz.

## Entscheid

Gewählt ist die dritte Option.

- Zwei Images aus einem Dockerfile mit zwei Zielen und denselben Schichten. Beide enthalten genau die beiden Tarballs, die `pnpm run product:pack` baut und prüft und die als npm-Pakete veröffentlicht werden, damit in keinem Image Code liegt, der nicht auch im Paket geprüft wurde. Veröffentlicht heissen sie `ghcr.io/ecclium/mcp-churchtools-server` und `ghcr.io/ecclium/mcp-churchtools-runner`; bis dahin baut sie jeder lokal als `ecclium-mcp-churchtools-server:dev` und `ecclium-mcp-churchtools-runner:dev` ([ADR 0038](0038-container-images.md)).
- Jedes Image hat seinen festen Befehl und seinen Healthcheck. Der Server bekommt sein eigenes Dienstkonto, der Runner ein eigenes, auf seine Routinen beschränktes (ADR 0023). Der Runner hängt nur an einem internen Netz (ADR 0009).
- **Abgrenzung:** Basis-Image, Bau, Begrenzung des Prozesses und Healthcheck regelt [ADR 0038](0038-container-images.md), Signaturen und Attestations das Release. Wie der Runner-Container von aussen zu betreiben ist, regelt der Runner-Container-Vertrag in [ADR 0036](0036-runner-container-vertrag.md).

## Konsequenzen

- Beide Images haben dieselbe Stückliste und werden gemeinsam geprüft. Ein Fund betrifft immer beide.
- Restrisiken: Der Code des Runners liegt auch im Image des Servers. Wer den Server-Container übernimmt, hat diesen Code, aber nicht die Zugangsdaten des Runners und nicht dessen Netz.
- Der Runner-Container-Vertrag ist seit dem 13.11.2026 als ADR 0036 vorgeschlagen und seit dem 15.11.2026 angenommen.

## Umsetzung

- `deploy/images/Dockerfile` baut beide Images aus den Tarballs, mit den Zielen `server` und `runner` auf derselben Stufe `base` ([ADR 0038](0038-container-images.md)).
- `pnpm run image:smoke` prüft in den Jobs `image-smoke-amd64` und `image-smoke-arm64`, dass beide Images dieselben Schichten haben und sich nur in Befehl und Healthcheck unterscheiden.
