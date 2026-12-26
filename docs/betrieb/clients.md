# Clients verbinden

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Diese Seite sagt, welcher KI-Assistent sich auf welchem Weg mit Ecclium verbindet, wie er einen Schreibvorgang bestätigt und mit welcher Version das geprüft ist. Die Schritte für jeden Weg stehen in [Betrieb über stdio](stdio.md), [Betrieb über HTTP](http.md) und [OAuth-Modus mit Keycloak](oauth.md).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools, ebenso wenig zu Anthropic oder OpenAI.

## Überblick

| Client                                  | Weg                               | Anleitung                                                  | Bestätigung eines Schreibvorgangs | Geprüft                                              |
| --------------------------------------- | --------------------------------- | ---------------------------------------------------------- | --------------------------------- | ---------------------------------------------------- |
| Claude Desktop, Chat                    | stdio                             | [Betrieb über stdio](stdio.md#claude-desktop)              | Echo mit `ct_write_confirm`       | 07.12.2026 mit 18.44023.0, das Echo am 08.11.2026    |
| Claude Code                             | HTTP mit Bearer-Token, oder stdio | [Betrieb über HTTP](http.md#claude-code)                   | Rückfrage im Client               | 06.12.2026 mit 2.1.337 über HTTP                     |
| claude.ai im Web und in der Mobile-App  | OAuth-Modus, eigener Connector    | [OAuth-Modus mit Keycloak](oauth.md#connector-in-claudeai) | Rückfrage im Client               | 23.12.2026, Mobile-App 07.12.2026, Version unbekannt |
| ChatGPT im Web und in der App für macOS | OAuth-Modus, eigener MCP-Server   | [OAuth-Modus mit Keycloak](oauth.md#connector-in-chatgpt)  | Rückfrage im Client               | 23.12.2026, Version unbekannt                        |

«Geprüft» heisst: Am genannten Tag hat sich der Client gegen einen Server von Ecclium aus dem Quellcode und die Testinstanz verbunden, gelesen und, wo die Spalte davor es nennt, mit der Bestätigung geschrieben, im OAuth-Modus am 07.12.2026 mit Keycloak 26.8.2 und am 23.12.2026 mit 26.8.4. claude.ai und ChatGPT ändern sich ohne Ankündigung und nennen keine Version; ein Ergebnis gilt für sie nur für den Tag des Tests. Die Einzelheiten stehen in [MCP-Clients über HTTP](../research/mcp-clients-ueber-http.md#test-mit-den-clients), auch zum [Lauf vom 23.12.2026](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684).

## Bestätigen, bevor Ecclium schreibt

Bevor Ecclium schreibt, bestätigt eine Person den Schreibvorgang, auf einem von drei Wegen ([Sicherheit](../security.md#bestätigung-vor-dem-schreiben)). Ausgenommen ist nur, was eine [Dauerfreigabe](geplante-aufgaben.md) in Ihrer Richtlinie im Voraus erlaubt:

- **Rückfrage im Client:** Der Client zeigt einen Dialog mit dem, was geschrieben würde. Erst ein «Ja» schreibt. Den Dialog zeigt die Oberfläche des Clients, das Modell sieht ihn nicht. Sagt das Modell danach, es habe keine Rückfrage gegeben, gilt das nicht: Ob und wie bestätigt wurde, steht im Audit ([Betrieb über stdio](stdio.md), «Audit prüfen und auswerten»).
- **Echo mit `ct_write_confirm`:** Kann ein Client keine Rückfrage zeigen, ruft das Modell nach dem «Ja» der Person im Chat `ct_write_confirm` auf. Das gilt nur für Schreibvorgänge, die sich zurücknehmen lassen und niemanden benachrichtigen, und beweist nicht, dass ein Mensch zugestimmt hat. Über HTTP gibt es das Echo nur mit `ECCLIUM_WRITE_CONFIRMATION=echo-allowed`.
- **Freigabe-Warteschlange:** Alles andere wartet, bis Sie es mit `ecclium queue approve` freigeben ([Betrieb über stdio](stdio.md#freigabe-warteschlange)).

Die Erlaubnis für ein Tool, die ein Client selbst erfragt, etwa wenn claude.ai ein Tool immer laufen lassen darf, ist etwas anderes. Sie lässt das Modell ein Tool ohne Nachfrage aufrufen, die Bestätigung von Ecclium vor einem Schreibvorgang ersetzt sie nicht.

Hängt das Modell denselben Abschnitt mit demselben Text am selben Tag ein zweites Mal an dieselbe Seite, gilt er als derselbe Abschnitt, und der Aufruf endet mit `skipped`, ohne zu schreiben. Der Tag ist der Tag in UTC, er wechselt in Mitteleuropa um 1 Uhr, in der Sommerzeit um 2 Uhr ([ADR 0032](../adr/0032-richtlinie-und-pruefcode.md)).

## Claude Desktop

Der Chat von Claude Desktop startet Ecclium über stdio aus `claude_desktop_config.json` ([Betrieb über stdio](stdio.md#claude-desktop)). Er kündigt keine Rückfrage an, auch nicht mit Version 18.44023.0 am 07.12.2026. Mit der Voreinstellung `echo-allowed` bietet Ecclium ihm deshalb `ct_write_confirm` an; was sich nicht zurücknehmen lässt oder jemanden benachrichtigt, geht in die Freigabe-Warteschlange. Das Echo im Chat ist am 08.11.2026 mit Version 4.23118.0 geprüft ([Phase 5](../status/phase-5.md)).

Der Code-Tab von Claude Desktop führte `ct_write_confirm` am 08.11.2026 im Modus «Auto» ohne Nachfrage aus ([Befunde zu Rückfragen](../research/mcp-sdk-und-elicitation.md)). Lassen Sie ihn mit einem Server, der schreibt, nicht in diesem Modus laufen.

Wie eine geplante Aufgabe im Code-Tab ohne Rückfrage auf ein bestimmtes Ziel schreibt, steht unter [Geplante Aufgabe in der Claude-App](geplante-aufgaben.md).

## Claude Code

Claude Code verbindet sich über HTTP mit einem Bearer-Token, das ein kleines Skript in die Kopfzeile setzt ([Betrieb über HTTP](http.md#claude-code)), oder über stdio ([Betrieb über stdio](stdio.md#claude-code)). Für das Schreiben braucht das Token den Scope `write`. Claude Code zeigt vor jedem Schreibvorgang eine Rückfrage als Dialog; Ablehnen und Esc schreiben nichts.

## claude.ai

claude.ai im Web, in der App für den Desktop und in der Mobile-App verbindet sich über einen eigenen Connector im OAuth-Modus ([OAuth-Modus mit Keycloak](oauth.md#connector-in-claudeai)). Ein Connector gilt für alle drei; geprüft sind das Web und die Mobile-App, die App für den Desktop nicht. Jede Person meldet sich einmal bei Ihrem Anmeldedienst an. Nur wer dort die Rolle für das Schreiben hat, sieht die Schreib-Tools; die anderen sehen nur die Tools, die lesen.

claude.ai zeigt vor jedem Schreibvorgang eine Rückfrage. Einen Connector ohne Anmeldung gibt es für Ecclium nicht ([ADR 0037](../adr/0037-anmeldung-am-server.md)); claude.ai brach mit einem solchen Connector am 07.12.2026 ohnehin nach `initialize` ab, wie offene Fehlerberichte es beschreiben ([MCP-Clients über HTTP](../research/mcp-clients-ueber-http.md#test-mit-den-clients)).

## ChatGPT

ChatGPT im Web verbindet sich über einen eigenen MCP-Server im OAuth-Modus, angelegt unter `chatgpt.com/plugins` mit «Add custom MCP server» ([OAuth-Modus mit Keycloak](oauth.md#connector-in-chatgpt)). Lassen Sie dort den Schalter für OpenID Connect aus. ChatGPT zeigt vor jedem Schreibvorgang eine Rückfrage. Ein «Ja» im Chat genügt nicht, es zählt erst die Antwort in diesem Dialog. Fehlt einer Person die Rolle für das Schreiben, lehnt Ecclium das Schreiben ab. Derselbe Server steht auch in der App für macOS zur Verfügung; die Mobile-App von ChatGPT ist nicht geprüft.

**Codex in der App von ChatGPT** benutzt denselben Server. Für das Schreiben stellen Sie die Berechtigung in Codex so ein, dass es vor Aktionen um Genehmigung fragt. Es zeigt dann zuerst seine eigene Frage, ob das Tool laufen darf, und danach die Rückfrage von Ecclium. Mit «Uneingeschränkter Zugriff» lehnt Codex die Rückfrage ab, ohne sie zu zeigen, und Ecclium schreibt nichts.

Lassen Sie Codex mit «Uneingeschränkter Zugriff» nicht an einem Gerät arbeiten, auf dem Sie bei ChurchTools angemeldet sind. Nach einem abgelehnten Schreibvorgang wollte Codex am 23.12.2026 die Seite stattdessen im Browser anlegen. Was ein Client am Server vorbei tut, sieht Ecclium nicht: Es gibt dafür keine Rückfrage, keine Zeile im Audit und kein `ecclium undo`.

## Grenzen

- Den Weg mit Client ID Metadata Documents, auf dem sich ein Client ohne vorab registrierten Client anmeldet, nimmt Keycloak nur mit einem experimentellen Schalter an. Am 23.12.2026 lasen und schrieben claude.ai und ChatGPT so mit Keycloak 26.8.4; mit einer anderen Version kann das anders sein ([OAuth-Modus mit Keycloak](oauth.md), «Teil 2»). Standard bleibt der vorab registrierte Client.
- Andere Clients sind nicht geprüft. Ein Client, der über HTTP noch eine Protokollversion vor 2026-07-28 spricht, liest wie jeder andere; ein Schreibvorgang wartet bei ihm in der Freigabe-Warteschlange ([Betrieb über HTTP](http.md), «Schreiben über HTTP»).
