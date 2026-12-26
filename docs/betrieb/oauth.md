# OAuth-Modus mit Keycloak

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Am 23.12.2026 haben sich claude.ai und ChatGPT auf beiden Wegen dieser Seite mit Keycloak 26.8.4 angemeldet, gelesen und geschrieben ([Befunde](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684), [Clients verbinden](clients.md)). Diese Seite beschreibt, wie Sie Ecclium im OAuth-Modus betreiben, damit sich claude.ai und ChatGPT anmelden, mit Keycloak ab 26.8.4 als Anmeldedienst. Die Schritte in Keycloak stehen von Hand und mit Platzhaltern da, eine fertige Datei für einen Realm gibt es nicht ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md)).

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools, ebenso wenig zu Keycloak, Anthropic oder OpenAI.

## Brauchen Sie den OAuth-Modus?

Für die meisten Gemeinden nicht. Claude Desktop verbindet sich über stdio ([Betrieb über stdio](stdio.md)), Claude Code und eigene Skripte mit einem Bearer-Token ([Betrieb über HTTP](http.md)). Den OAuth-Modus brauchen Sie nur für Clients, die keinen anderen Weg kennen:

- claude.ai im Web, in der App für den Desktop und in der Mobile-App, über einen eigenen Connector;
- ChatGPT im Web, als eigener MCP-Server.

Dafür brauchen Sie zwei Dienste, die diese Clients aus dem Internet über `https` erreichen: den Server von Ecclium und einen Anmeldedienst, den Sie selbst betreiben. Ecclium bringt keinen Anmeldedienst mit, er prüft nur die Tokens, die Ihr Dienst ausstellt ([ADR 0037](../adr/0037-anmeldung-am-server.md)). Beide Anbieter verbinden sich aus ihrer eigenen Infrastruktur, nicht vom Gerät der Person; Anthropic veröffentlicht die Adressbereiche dafür. Eine Firewall vor einem der beiden Dienste muss sie durchlassen.

## Wie die Anmeldung abläuft

1. Der Client ruft die Adresse des Servers ohne Token auf, etwa `https://mcp.example.org/mcp`, und erhält 401. Die Kopfzeile `WWW-Authenticate` nennt in `resource_metadata` die Adresse der Metadaten des Servers und in `scope` die Scopes, die der Client anfragen soll.
2. Der Client liest die Metadaten des Servers nach RFC 9728 unter `/.well-known/oauth-protected-resource/mcp`. Sie nennen die Adresse des Servers in `resource`, Ihren Anmeldedienst in `authorization_servers` und die Scopes in `scopes_supported`.
3. Der Client liest die Metadaten des Anmeldediensts, schickt die Person dorthin zur Anmeldung und erhält ein Zugriffstoken, ein JWT.
4. Mit diesem Token fragt der Client den Server. Ecclium prüft Signatur, Aussteller, Audience, Zeit, Subjekt und Scopes und weist alles andere ab ([Betrieb über HTTP](http.md), «OAuth-Modus»).

Die Metadaten des Servers antworten ohne Anmeldung, nur auf `GET` und `HEAD`, mit `Cache-Control: no-store` und ohne Kopfzeilen für CORS, an zwei Orten: `/.well-known/oauth-protected-resource/mcp`, den ein Client zuerst versucht, und `/.well-known/oauth-protected-resource`. Sie entstehen ganz aus der Konfiguration, weil die Adresse einer Anfrage nie den öffentlichen Namen des Servers nennt. Den Scope für das Schreiben nennen Metadaten und Antwort 401 nur, wenn der Server Schreib-Tools anbietet; ein Server, der nur liest, lässt so keinen Client nach Schreibrechten fragen. Ohne OAuth-Modus enden beide Orte mit 404.

## Teil 1: der zugesagte Weg mit vorab registrierten Clients

Auf diesem Weg legen Sie für jeden Connector in Keycloak einen eigenen Client an und tragen seine Kennung und sein Geheimnis im Connector ein. Er braucht keinen experimentellen Schalter von Keycloak, und auf ihm prüft der Test mit den Clients, ob claude.ai und ChatGPT sich anmelden ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md), «Zugesagter Weg»). Geprüft sind die Einstellungen von Keycloak über seine API der Verwaltung ([Befunde zu Keycloak](../research/anmeldedienst-keycloak.md)). Das Verhalten der Clients zeigte der Test mit den Clients am 06. und 07.12.2026: Beide senden PKCE mit `S256` und `resource` mit der Adresse des Servers, claude.ai fragt `ecclium:read ecclium:write offline_access` an, ChatGPT ohne den Schalter für OpenID Connect `ecclium:read ecclium:write` ([Befunde](../research/mcp-clients-ueber-http.md#test-mit-den-clients)). Die Bezeichnungen der Oberfläche von Keycloak stehen hier nach seiner Doku; an einer laufenden Konsole sind sie nicht geprüft, denn der Test richtete Keycloak über seine API der Verwaltung ein.

### Voraussetzungen

- Keycloak ab 26.8.4. Ältere Versionen haben Sicherheitslücken, die auch diesen Teil treffen: Eine umging PKCE, das der Client verlangt (CVE-2026-125652), eine andere die Prüfung der Domain einer Redirect-URI (CVE-2026-118425). Die Clients sind mit 26.8.2 geprüft und am 23.12.2026 auch mit 26.8.4, ohne die Mobile-App von claude.ai. Halten Sie Keycloak auf dem neuesten Stand seiner Reihe.
- Keycloak läuft mit einer Datenbank, wie die Doku von Keycloak es für den Betrieb beschreibt, hinter einem Reverse-Proxy mit TLS und einem eigenen Namen im DNS, auf dieser Seite `login.example.org`. Der Server von Ecclium hat einen zweiten Namen, hier `mcp.example.org`.
- Keycloak kennt seinen öffentlichen Namen: Setzen Sie die Option `hostname` auf die ganze Adresse, etwa `https://login.example.org`. Sie legt die Adressen fest, die Keycloak in Metadaten und Tokens nennt, auch für Anfragen, die ihn über ein internes Netz erreichen. Ohne sie nennt er die Adresse, unter der eine Anfrage ankam, und Aussteller und Adresse der Schlüssel passen nicht mehr zu dem, was Ecclium erwartet.
- Ecclium erreicht Keycloak unter diesem Namen, über das DNS oder über den Reverse-Proxy, auch wenn beide auf demselben Rechner laufen. Aussteller und Adresse der Schlüssel brauchen einen Namen mit Punkt, keine IP-Adresse und nicht `localhost`. Ecclium liest die Schlüssel nur auf dem Origin des Ausstellers, bei Keycloak ist das immer so. Liegen die Schlüssel eines anderen Anmeldediensts bewusst auf einem anderen Origin, nennen Sie genau diesen in `ECCLIUM_OAUTH_KEYS_ORIGIN`.
- Die Verwaltungskonsole von Keycloak ist nicht aus dem Internet erreichbar. Sperren Sie die Pfade der Verwaltung am Reverse-Proxy oder geben Sie ihnen mit der Option `hostname-admin` einen eigenen, nur intern erreichbaren Namen.

### Dieselbe Adresse an vier Stellen

Die Adresse des Servers, hier `https://mcp.example.org/mcp`, steht an vier Stellen genau gleich: in `ECCLIUM_OAUTH_RESOURCE`, mit ihrem Host in `ECCLIUM_ALLOWED_HOSTS`, im Audience-Mapper beider Client-Scopes und im Connector des Clients. Genau gleich heisst: Kleinbuchstaben im Host, kein `/` am Ende, kein Port 443, kein Pfad ausser `/mcp`. Ecclium vergleicht die Audience eines Tokens Byte für Byte mit `ECCLIUM_OAUTH_RESOURCE`, und claude.ai verlangt, dass `resource` in den Metadaten der Adresse im Connector gleicht.

### Realm

1. Legen Sie einen Realm nur für Ecclium an, hier `ecclium`. Der Aussteller lautet dann `https://login.example.org/realms/ecclium`. Teilen Sie ihn nicht mit anderen Anwendungen: Wer in ihm ein Konto hat, kann sich bei Ecclium anmelden, sobald ihm jemand eine der Rollen unten gibt.
2. Lassen Sie die Registrierung von Konten aus, wie ein neuer Realm sie voreinstellt. Konten legen Sie von Hand an (siehe «Konten»).
3. Algorithmus der Signatur: Ein neuer Realm signiert mit `RS256`. Ecclium nimmt voreingestellt nur `ES256` und `EdDSA`. Wählen Sie eins von zwei:
   - Setzen Sie bei Ecclium `ECCLIUM_OAUTH_ALGORITHMS=RS256`.
   - Oder legen Sie in den Einstellungen des Realms unter «Keys» einen Schlüssel der Art `ecdsa-generated` auf der Kurve P-256 an und stellen Sie unter «Tokens» `ES256` als voreingestellten Algorithmus der Signatur ein. Ein Schlüssel allein genügt nicht: Keycloak signiert dann weiter mit `RS256`, und jedes JWT scheitert an Ecclium mit dem Grund `algorithm`.
4. Registrierung von Clients ohne Token: Keycloak nennt in seinen Metadaten einen Endpunkt für Dynamic Client Registration, weist eine Registrierung ohne Token aber in der Voreinstellung mit 403 ab. Lassen Sie die Richtlinien dafür, wie sie sind. Prüfen Sie es nach der Einrichtung; erwartet ist 403:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' \
  -d '{"redirect_uris":["https://client.example.net/callback"]}' \
  https://login.example.org/realms/ecclium/clients-registrations/openid-connect
```

Kommt ein anderer Code, etwa 201, hat der Aufruf einen Client angelegt, und jeder kann das ebenso. Löschen Sie unter «Clients» den Client mit dieser Redirect-URI, stellen Sie unter «Clients», «Client registration» die Richtlinien für anonyme Anfragen zurück und rufen Sie erneut auf, bis 403 kommt. Starten Sie Ecclium vorher nicht.

5. Laufzeit des Zugriffstokens: Ecclium prüft ein Token selbst und fragt Keycloak nicht bei jeder Anfrage. Sperren Sie ein Konto oder nehmen Sie ihm eine Rolle, gilt sein Zugriffstoken deshalb bis zu seinem Ablauf weiter. Lassen Sie «Access Token Lifespan» unter «Tokens» kurz, wie Keycloak ihn mit 5 Minuten voreinstellt. Ein Token, das von `iat` bis `exp` länger als 24 Stunden gilt, weist Ecclium ab.

### Rollen für Lesen und Schreiben

Legen Sie zwei Rollen des Realms an, hier `ecclium-lesen` und `ecclium-schreiben`. Geben Sie `ecclium-lesen` jeder Person, die Ecclium benutzen darf, und `ecclium-schreiben` nur denen, die über Ecclium schreiben dürfen. Wer lesen und schreiben darf, entscheidet allein der Anmeldedienst: Ecclium prüft nur, welcher Scope im Token steht ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md), «Scopes»).

### Client-Scopes

Legen Sie unter «Client scopes» zwei Scopes an, mit dem Protokoll OpenID Connect, mit «Include in token scope» und ohne sie jedem neuen Client des Realms mitzugeben:

1. `ecclium:read` mit einem Mapper der Art «Audience»: «Included Custom Audience» ist die Adresse des Servers, `https://mcp.example.org/mcp`, eingeschlossen im Zugriffstoken, nicht im ID-Token. Unter der Registerkarte «Scope» dieses Client-Scopes weisen Sie ihm die Rolle `ecclium-lesen` zu. Ohne Rolle gibt Keycloak den Scope jedem Konto des Realms, und jedes Konto liest über Ecclium.
2. `ecclium:write` mit demselben Mapper. Unter der Registerkarte «Scope» dieses Client-Scopes weisen Sie ihm die Rolle `ecclium-schreiben` zu. Dann erhält nur eine Person mit dieser Rolle den Scope; eine Person ohne sie, deren Client beide Scopes anfragt, erhält ohne Fehler nur `ecclium:read`, wenn sie die Rolle `ecclium-lesen` hat.

Die Namen der Scopes stellen Sie bei Ecclium mit `ECCLIUM_OAUTH_SCOPE_READ` und `ECCLIUM_OAUTH_SCOPE_WRITE` ein, voreingestellt sind genau diese zwei. Der Scope für das Schreiben gibt `read` und `write`, wie ein Bearer-Token mit `--write`.

Keycloak setzt mit dem Mapper `aud` als Liste aus der Adresse des Servers und `account`. Ecclium nimmt eine Liste an, die die Adresse genau enthält; `account` dürfen Sie stehen lassen.

### Ein Client je Connector

Legen Sie für jeden Connector einen eigenen Client an, für claude.ai etwa `claude-ai`, für ChatGPT `chatgpt`:

- Protokoll OpenID Connect, «Client authentication» an, so dass der Client ein Geheimnis hat, nur «Standard flow»; «Direct access grants», «Implicit flow» und «Service accounts» bleiben aus.
- «Valid redirect URIs» genau eine Adresse, ohne Platzhalter:
  - für claude.ai `https://claude.ai/api/mcp/auth_callback`, wie Anthropic sie für eigene Connectoren nennt;
  - für ChatGPT die Adresse, die ChatGPT beim Anlegen des Connectors zeigt. Meldet der Anmeldedienst seinen Aussteller nach RFC 9207, wie Keycloak es tut, ist das laut OpenAI `https://chatgpt.com/connector_platform_oauth_redirect`. Am 07.12.2026 schickte ChatGPT die Person mit Keycloak 26.8.2 genau an diese Adresse zurück. Übernehmen Sie trotzdem die Adresse, die ChatGPT zeigt.
- «Web origins» bleibt leer; den Code tauschen beide Clients von ihren Servern aus gegen ein Token, nicht aus dem Browser.
- Unter den erweiterten Einstellungen PKCE mit der Methode `S256`, wie die MCP-Spezifikation es von Clients verlangt.
- Den Typ `at+jwt` nach RFC 9068 im Kopf des Zugriffstokens schalten Sie in den erweiterten Einstellungen des Clients ein (Attribut `access.token.header.type.rfc9068`). Sonst setzt Keycloak `JWT`, und Sie müssen bei Ecclium `ECCLIUM_OAUTH_ALLOW_JWT_TYP=true` setzen. Dann trennen nur noch Audience und Scope ein Zugriffstoken von einem ID-Token desselben Diensts.
- Unter «Client scopes» des Clients: `ecclium:read` als «Default», `ecclium:write` als «Optional». Geben Sie jedem Client beide, auch wenn über ihn nur wenige schreiben sollen: Bietet der Server Schreib-Tools an, fragt der Client beide an, und Keycloak weist eine Anfrage nach einem Scope, den der Client nicht hat, mit `invalid_scope` ab, so dass sich niemand anmelden kann. Wer schreibt, entscheidet die Rolle.
- Entfernen Sie `profile` und `email` aus den Scopes des Clients. Ecclium liest aus dem Token nur Aussteller, Audience, Zeiten, Subjekt und Scopes; Name und E-Mail-Adresse müssen nicht im Token stehen, das der Client hält. ChatGPT fragt `email` an, wenn sein Schalter für OpenID Connect an ist, und scheitert dann (siehe «Connector in ChatGPT»).
- Lassen Sie `offline_access` als optionalen Scope stehen, wie Keycloak ihn voreinstellt. claude.ai fragt ihn laut der Doku von Anthropic zusätzlich an, wenn Keycloak ihn in seinen Metadaten nennt, und erneuert das Token damit, ohne dass sich die Person neu anmeldet. Am 07.12.2026 fragte claude.ai `offline_access` an und holte acht Minuten nach der Anmeldung ohne neue Anmeldung ein Token; das spricht für eine Erneuerung, die Art der Anfrage hält das Log aber nicht fest. ChatGPT fragt `offline_access` nur mit seinem Schalter für OpenID Connect an. Wie lange das geht, bestimmen die Einstellungen der Offline-Sitzungen des Realms. Danach verbindet sich die Person neu.
- Unter «Credentials» steht das Geheimnis, das Sie im Connector eintragen. Behandeln Sie es wie ein Passwort.

### Konten

Legen Sie die Konten der Personen von Hand an, mit Benutzername und Passwort, wie Ihre Regeln es verlangen; eine zweite Stufe der Anmeldung stellt Keycloak bereit. Geben Sie jedem Konto die Rolle `ecclium-lesen` und die Rolle `ecclium-schreiben` nur, wo sie nötig ist. Ein Konto ohne Rolle erhält ein Token ohne die Scopes von Ecclium, und Ecclium weist es mit dem Grund `scope` ab. Am 18.12.2026 zeigte eine Probe an Keycloak 26.8.2 mit einem Realm nach dieser Anleitung: Ein Konto ohne Rolle erhielt ein Zugriffstoken ohne `ecclium:read`, ohne `ecclium:write` und ohne die Adresse des Servers in `aud`; ein Konto mit `ecclium-lesen` nur `ecclium:read`, eines mit beiden Rollen beide Scopes. Ein Konto nur mit `ecclium-schreiben` erhielt nur `ecclium:write`, das bei Ecclium auch lesen lässt. Die Registrierung ohne Token beantwortete Keycloak mit 403, ein Zugriffstoken galt 300 Sekunden.

Keycloak setzt als Subjekt eine UUID in Kleinbuchstaben. Ecclium nimmt nur ein neutrales Subjekt nach `^[a-z0-9_-]{1,64}$` an und nennt die Person im Audit als `oauth:<Subjekt>`, nie mit Namen oder E-Mail-Adresse. Wer hinter einem Eintrag steht, finden Sie in Keycloak unter den Konten mit dieser ID ([Datenschutz](../privacy.md)).

Ob ein Token so aussieht, wie Ecclium es erwartet, zeigt Keycloak im Client unter «Client scopes», «Evaluate»: Wählen Sie eine Person und den optionalen Scope `ecclium:write` und sehen Sie sich das erzeugte Zugriffstoken an. `aud` enthält die Adresse des Servers, `scope` enthält `ecclium:read` nur bei einer Person mit der Rolle `ecclium-lesen` und `ecclium:write` nur bei einer Person mit der Rolle `ecclium-schreiben`.

### Ecclium einstellen und starten

```sh
export ECCLIUM_OAUTH_ISSUER=https://login.example.org/realms/ecclium
export ECCLIUM_OAUTH_RESOURCE=https://mcp.example.org/mcp
export ECCLIUM_ALLOWED_HOSTS=mcp.example.org
export ECCLIUM_OAUTH_ALGORITHMS=ES256
```

Mit `RS256` im Realm setzen Sie `ECCLIUM_OAUTH_ALGORITHMS=RS256`. Alles Weitere zum Start, zu Adresse und Port und zu den Exit-Codes steht in [Betrieb über HTTP](http.md).

- **Reihenfolge:** Starten Sie Keycloak vor Ecclium. Ecclium liest Metadaten und Schlüssel vor dem Port und endet mit 69, wenn Keycloak nicht antwortet, auch wenn daneben Bearer-Tokens gelten.
- **Reverse-Proxy:** Geben Sie zum Server von Ecclium nur `/mcp`, `/healthz`, `/.well-known/oauth-protected-resource/mcp` und `/.well-known/oauth-protected-resource` frei, nicht `/readyz`.
- **Proxy für ausgehende Verbindungen:** Mit `ECCLIUM_EGRESS_PROXY` holt der Server Metadaten und Schlüssel über den Proxy; der Proxy muss dann `login.example.org` erreichen ([Ausgehende Verbindungen](egress.md)).

Prüfen Sie von aussen, bevor Sie einen Connector anlegen:

```sh
curl -s https://mcp.example.org/.well-known/oauth-protected-resource/mcp
curl -s -o /dev/null -D - https://mcp.example.org/mcp
```

Der erste Aufruf zeigt die Metadaten mit Ihrer Adresse und Ihrem Aussteller, der zweite 401 mit `resource_metadata` und `scope` in `WWW-Authenticate`.

### Connector in claude.ai

Legen Sie in den Einstellungen von claude.ai einen eigenen Connector an, mit der Adresse `https://mcp.example.org/mcp`. Der Dialog «Benutzerdefinierten Konnektor hinzufügen» hat ein Feld «OAuth-Client», das auf «OAuth-Client von Claude (CIMD)» steht. Wählen Sie dort den eigenen Client; erst dann fragt der Dialog nach Kennung und Geheimnis. Tragen Sie die Kennung des Clients, hier `claude-ai`, und sein Geheimnis in diese Felder ein, nicht als Kopfzeile. Kopieren Sie das Geheimnis ganz; fehlt ein Teil, scheitert die Anmeldung mit einer Meldung, die in die Irre führt (siehe «Fehlersuche»). So hat es am 23.12.2026 mit Keycloak 26.8.4 funktioniert ([Befunde](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684)), in der Mobile-App am 07.12.2026 mit 26.8.2 ([Befunde](../research/mcp-clients-ueber-http.md#test-mit-den-clients)). Danach meldet sich jede Person, die den Connector benutzt, einmal bei Keycloak an. Derselbe Connector gilt in der App für den Desktop und in der Mobile-App. Ohne Geheimnis behandelt claude.ai den Client laut der Doku von Anthropic als öffentlichen Client; das ist nicht dieser Weg.

### Connector in ChatGPT

Legen Sie in ChatGPT im Web unter `chatgpt.com/plugins` mit «Add custom MCP server» einen Server mit der Adresse `https://mcp.example.org/mcp` an, mit der Anmeldung über OAuth und hinterlegten Zugangsdaten, nicht über Client ID Metadata Documents oder Dynamic Client Registration. Tragen Sie die Kennung des Clients, hier `chatgpt`, und sein Geheimnis ein. Tragen Sie die Redirect-URI, die ChatGPT dabei zeigt, im Client in Keycloak ein.

Lassen Sie den Schalter für OpenID Connect im Dialog aus. Mit ihm fragt ChatGPT zusätzlich `openid email offline_access` an, und Keycloak schickt die Person ohne Anmeldeformular mit `invalid_scope` zurück, weil der Client nach dieser Anleitung `email` nicht hat. So hat es am 23.12.2026 mit Keycloak 26.8.4 funktioniert ([Befunde](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684)).

## Teil 2: der experimentelle Weg mit Client ID Metadata Documents

Auf diesem Weg legen Sie keinen Client an und tragen kein Geheimnis ein. claude.ai und ChatGPT nennen Keycloak die Adresse eines Dokuments, das ihren Client beschreibt (Client ID Metadata Documents). Keycloak liest es und legt den Client bei der ersten Anmeldung selbst an, wenn die Adresse auf Ihrer Positivliste steht.

**Der Standard bleibt Teil 1.** Keycloak führt diesen Weg als experimentell. Lesen Sie vorher, was das heisst:

- Die Funktion kann mit jeder neuen Version von Keycloak brechen. Ein Mitwirkender von Keycloak schrieb am 16.12.2026, sie sei für den Betrieb nicht unterstützt, und eine Datenbank, mit der sie lief, lasse sich womöglich nicht mehr auf spätere Versionen bringen ([Kommentar](https://github.com/keycloak/keycloak/issues/51236#issuecomment-7772991345)). Nehmen Sie dafür ein Keycloak, das nur Ecclium dient, und sichern Sie seine Datenbank, bevor Sie die Funktion einschalten und vor jeder Aktualisierung.
- Keycloak ruft Adressen ab, die ein Client ihm nennt. Mehrere Fehlerberichte dazu sind offen, etwa zu Namen, die auf eine private Adresse zeigen ([Threat Model](../threat-model.md), Restrisiken, «OAuth-Modus»). Die Positivliste unten ist deshalb Pflicht.
- Wer Dokumente unter einer Domain der Positivliste ablegen kann, kann einen Client anmelden. Keycloak prüft die Domain, nicht die genaue Adresse.

Geprüft ist dieser Weg am 23.12.2026 mit Keycloak 26.8.4, eingerichtet wie hier beschrieben: claude.ai und ChatGPT meldeten sich an, lasen und schrieben, eine Person ohne die Rolle für das Schreiben konnte nur lesen, und die Richtlinie für PKCE wies Anfragen ohne `S256` ab ([Befunde](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684)). Das Ergebnis gilt für diese Version und diesen Tag. Keycloak bis 26.8.2 weist ChatGPT ab, weil es ein Feld in dessen Dokument nicht kennt ([Befunde](../research/anmeldedienst-keycloak.md#client-id-metadata-documents-probe-vom-23122026)). Die Schritte folgen der Doku von Keycloak, [«Integrating with Model Context Protocol (MCP)»](https://www.keycloak.org/securing-apps/mcp-authz-server).

### Was aus Teil 1 gilt

Richten Sie zuerst alles aus Teil 1 ein, ausser «Ein Client je Connector» und den beiden Abschnitten zu den Connectoren: Realm, Rollen, Client-Scopes mit ihrem Audience-Mapper, Konten und Ecclium. Clients aus Teil 1 dürfen daneben bestehen bleiben. Drei Dinge sind anders:

- **Scopes für alle Clients:** Keycloak legt den Client selbst an und gibt ihm die Client-Scopes des Realms. Setzen Sie unter «Client scopes» des Realms `ecclium:read` und `ecclium:write` beide auf «Optional». Wer lesen und schreiben darf, entscheiden weiter die Rollen. Legen Sie in diesem Realm keine Client-Scopes für anderes an: Ein Dokument kann in seinem Feld `scope` jeden Client-Scope des Realms verlangen.
- **Typ des Tokens:** Der Schalter für `at+jwt` sitzt im Client, den es vorher nicht gibt. Setzen Sie bei Ecclium `ECCLIUM_OAUTH_ALLOW_JWT_TYP=true`. Dann trennen nur Audience und Scope ein Zugriffstoken von einem ID-Token, auch für Clients aus Teil 1.
- **Registrierung ohne Token:** Die Probe aus «Realm» muss weiter 403 ergeben. Client ID Metadata Documents brauchen Dynamic Client Registration nicht.

### 1. PKCE erzwingen

Beginnen Sie damit, denn die Richtlinie wirkt nur auf Clients, die Keycloak danach anlegt. Im Profil aus Schritt 3 wirkt der Executor `pkce-enforcer` nicht, er braucht eine eigene Richtlinie ([Fehlerbericht](https://github.com/keycloak/keycloak/issues/52795)):

1. Legen Sie unter «Realm settings», «Client policies», «Profiles» das Profil `ecclium-pkce` an, mit dem Executor `pkce-enforcer` und «Auto-configure» an.
2. Legen Sie unter «Policies» die Richtlinie `ecclium-pkce` an, mit der Bedingung `client-updater-context` und dem Wert `ByAnonymous`, und ordnen Sie ihr das Profil `ecclium-pkce` zu.

Prüfen Sie nach der ersten Anmeldung unter «Clients», dass beim neuen Client PKCE verlangt ist, mit der Methode `S256`. Fehlt es, stellen Sie es dort von Hand ein.

### 2. Keycloak mit der Funktion starten

Starten Sie Keycloak ab 26.8.4 mit `--features=cimd`. Schalten Sie `resource-indicators` nicht dazu: Die Audience setzt der Mapper aus Teil 1, und mit dieser zweiten experimentellen Funktion weist Keycloak laut seiner Doku eine Anfrage mit `resource` ab, wenn der Server nicht zusätzlich als eigener Client mit seiner Adresse eingerichtet ist. Clients aus Teil 1, die `resource` senden, könnten sich dann nicht mehr anmelden.

### 3. Positivliste

Legen Sie unter «Realm settings», «Client policies», «Profiles» das Profil `ecclium-cimd` an, mit dem Executor `client-id-metadata-document`:

| Einstellung                                               | Wert                                                                 | Warum                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| «Allow http scheme»                                       | aus                                                                  | Dokumente kommen nur über `https`.                                             |
| «Trusted domains»                                         | `claude.ai`, `chatgpt.com`, `openai.com`, `persistent.oaistatic.com` | Gilt für jede Adresse im Dokument, auch für Logo und Bedingungen.              |
| «Restrict same domain»                                    | aus                                                                  | Logo und Bedingungen von ChatGPT liegen auf anderen Domains als sein Dokument. |
| «Only Allow Confidential Client»                          | aus                                                                  | claude.ai ist ein öffentlicher Client ohne Geheimnis.                          |
| «Accept Public Client with Confidential-only Grant Types» | an                                                                   | Das Dokument von claude.ai nennt eine solche Art; Keycloak lässt sie dann weg. |

Legen Sie dann unter «Policies» die Richtlinie `ecclium-cimd` an, mit der Bedingung `client-id-uri`, «URI scheme» `https` und «Trusted domains» `claude.ai` und `chatgpt.com`, und ordnen Sie ihr das Profil `ecclium-cimd` zu. Diese kürzere Liste entscheidet, wer überhaupt ein Dokument nennen darf.

Nehmen Sie nur auf, was Sie brauchen: Für claude.ai allein genügt an beiden Stellen `claude.ai`. Tragen Sie die Domains einzeln ein, nie mit `*`; eine leere Liste lässt niemanden zu. Ändert ein Anbieter sein Dokument, kann eine Domain fehlen; dann meldet Keycloak «Invalid Client ID: domain not allowed.», und sein Log nennt den Host. Nehmen Sie ihn nur auf, wenn er dem Anbieter gehört.

### 4. Prüfen und verbinden

Rufen Sie `ecclium doctor --http` auf. Die Zeile zu Client ID Metadata Documents sagt, ob die Metadaten von Keycloak nennen, was claude.ai und ChatGPT suchen ([Prüfen mit `ecclium doctor`](doctor.md)). Fehlt es, versucht claude.ai laut der Doku von Anthropic Dynamic Client Registration, die Keycloak abweist.

- **claude.ai:** Legen Sie den Connector im Dialog aus Teil 1 an und achten Sie darauf, dass im Feld «OAuth-Client» «OAuth-Client von Claude (CIMD)» steht, ohne Kennung und Geheimnis. Ein Connector, der ohne diese Wahl entstand, versuchte am 23.12.2026 Dynamic Client Registration und scheiterte (siehe «Meldungen der Clients»).
- **ChatGPT:** Wählen Sie beim Anlegen des Servers die Anmeldung über Client ID Metadata Documents, ohne Zugangsdaten. Im Lauf vom 23.12.2026 fragte ChatGPT auf diesem Weg zusätzlich `openid email offline_access` an, und Keycloak nahm das an, anders als in Teil 1.

Keycloak zeigt nach der Anmeldung eine Seite, auf der die Person dem Client zustimmt. Sagen Sie den Personen, dass dort nur claude.ai oder ChatGPT stehen darf und sie nur zustimmen, wenn sie die Verbindung selbst begonnen haben.

### Den Weg wieder schliessen

Schalten Sie unter «Policies» die Richtlinie `ecclium-cimd` aus und löschen Sie unter «Clients» die Clients, deren Kennung mit `https://` beginnt. Löschen allein genügt nicht: Solange die Richtlinie gilt, legt Keycloak den Client bei der nächsten Anmeldung neu an. Ein schon ausgestelltes Zugriffstoken gilt bis zu seinem Ablauf.

## Fehlersuche

Jede abgewiesene Anmeldung schreibt die Logzeile `http_auth_refused` mit ihrem Grund in `reason` ([Logzeilen](../log-events.md)). Die Antwort 401 ist für jeden Grund gleich, damit ein Client nicht erfährt, welche Prüfung scheiterte; nur eine Anfrage ohne Token oder mit einem anderen Verfahren erhält sie ohne `error="invalid_token"`, und `keys` erhält 503. Die Gründe, die als Fehlversuch zählen, stehen zusätzlich als Zeile vom Typ `auth` im Audit und zählen gegen die Adresse des Clients. Über der Grenze einer Adresse erhält ein solcher Fehlversuch 429 statt 401 und schreibt weder die Logzeile noch eine Zeile ins Audit ([Betrieb über HTTP](http.md), «Rate-Limit und Reverse-Proxy» und «Fehlversuche im Audit»).

| Grund           | Zählt | Bedeutung                                                                                                                                            | Was Sie prüfen                                                                                                                                                |
| --------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`       | nein  | Die Anfrage trug kein Token.                                                                                                                         | Nichts, so beginnt jede Anmeldung eines Clients.                                                                                                              |
| `scheme`        | nein  | Die Kopfzeile `Authorization` nennt ein anderes Verfahren als `Bearer`.                                                                              | Den Client.                                                                                                                                                   |
| `form`          | ja    | Das Token hat nicht die Form eines JWT, ein Pflicht-Claim fehlt oder hat einen falschen Typ, oder es gilt von `iat` bis `exp` länger als 24 Stunden. | Ob der Client ein Zugriffstoken sendet; ein JWT an einem Server ohne OAuth-Modus endet ebenfalls so.                                                          |
| `algorithm`     | ja    | Der Algorithmus im Kopf steht nicht in `ECCLIUM_OAUTH_ALGORITHMS`.                                                                                   | `RS256` im Realm: `ECCLIUM_OAUTH_ALGORITHMS=RS256` oder `ES256` als voreingestellten Algorithmus des Realms (siehe «Realm»).                                  |
| `type`          | ja    | Der Kopf nennt nicht `at+jwt`.                                                                                                                       | Den Typ `at+jwt` im Client oder `ECCLIUM_OAUTH_ALLOW_JWT_TYP=true`.                                                                                           |
| `key`           | ja    | Kein Schlüssel passt zur Kennung im Kopf.                                                                                                            | Einen neuen Schlüssel holt der Server spätestens fünf Minuten nach dem letzten Abruf; ein Schlüssel einer anderen Art passt nie.                              |
| `signature`     | ja    | Die Signatur stimmt nicht.                                                                                                                           | Ob das Token aus diesem Realm stammt.                                                                                                                         |
| `issuer`        | ja    | `iss` gleicht nicht `ECCLIUM_OAUTH_ISSUER`.                                                                                                          | Den Aussteller genau so, wie die Metadaten von Keycloak ihn nennen, und die Option `hostname` von Keycloak.                                                   |
| `audience`      | ja    | `aud` enthält die Adresse des Servers nicht.                                                                                                         | Den Audience-Mapper in beiden Client-Scopes, `ecclium:read` als «Default» des Clients und die Adresse an vier Stellen.                                        |
| `not_yet_valid` | ja    | `nbf` oder `iat` liegt mehr als 60 Sekunden in der Zukunft.                                                                                          | Die Uhren von Keycloak und Ecclium.                                                                                                                           |
| `jwt_expired`   | nein  | Das Token ist abgelaufen, Signatur, Aussteller und Audience stimmen.                                                                                 | Nichts, der Client erneuert es; tritt es dauernd auf, die Uhren.                                                                                              |
| `subject`       | ja    | Das Subjekt hat keine neutrale Form, etwa eine E-Mail-Adresse.                                                                                       | Den Anmeldedienst; Keycloak setzt eine UUID.                                                                                                                  |
| `scope`         | ja    | Das Token nennt keinen der beiden Scopes.                                                                                                            | Die Rolle `ecclium-lesen` der Person, die Namen in `ECCLIUM_OAUTH_SCOPE_READ` und `ECCLIUM_OAUTH_SCOPE_WRITE` und «Include in token scope» der Client-Scopes. |
| `keys`          | nein  | Der Server hat seit einer Stunde keine Schlüssel holen können; die Anfrage erhielt 503 mit `Retry-After: 30`.                                        | Ob Keycloak erreichbar ist; die Logzeilen `oauth_keys_not_fetched` nennen die Art des Fehlers.                                                                |
| `failed`        | nein  | Die Prüfung selbst scheiterte.                                                                                                                       | Das Log des Servers.                                                                                                                                          |

Die Gründe der Bearer-Tokens, etwa `checksum` oder `unknown`, stehen in [Betrieb über HTTP](http.md). Scheitert schon der Start, nennt seine Meldung den Grund: 69, wenn Keycloak nicht antwortet, kein Ort Metadaten liefert, etwa bei einem falsch geschriebenen Realm, oder Keycloak die Schlüssel nicht herausgibt; 78, wenn eine Antwort nicht lesbar ist oder Aussteller, Adresse der Schlüssel oder Schlüssel nicht zur Konfiguration passen.

Ein Aufruf eines Schreib-Tools ohne den Scope für das Schreiben ist kein Fehlversuch: Die Anmeldung gilt, die Pipeline lehnt den Aufruf ab und hält ihn im Audit fest, und der Client erhält 403 mit `error="insufficient_scope"`, dem Scope für das Schreiben, hier `ecclium:write`, und dem Verweis auf die Metadaten. Ein Client kann daraufhin den Scope anfragen; eine Person ohne die Rolle erhält ihn nicht. claude.ai bietet dann an, den Connector neu zu verbinden, ChatGPT, die Zugriffsrechte zu aktualisieren. Beides ändert nichts, solange die Rolle fehlt.

### Meldungen der Clients

Manche Fehler zeigen sich nur im Client oder in Keycloak, weil die Anfrage Ecclium nie erreicht. Diese sah der Test mit den Clients am 06. und 07.12.2026 ([Befunde](../research/mcp-clients-ueber-http.md#test-mit-den-clients)), die letzten vier Zeilen die Probe ([Befunde](../research/anmeldedienst-keycloak.md#client-id-metadata-documents-probe-vom-23122026)) und der Lauf vom 23.12.2026 ([Befunde](../research/mcp-clients-ueber-http.md#lauf-mit-keycloak-2684)):

| Was Sie sehen                                                                                                                                                                                                                  | Ursache                                                                                                                                          | Was Sie tun                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| claude.ai meldet nach der Anmeldung, der Anmeldedienst habe die Verbindung abgelehnt und eine Person mit Verwaltungsrechten müsse sie zulassen. Das Log von Keycloak nennt beim Tausch des Codes `invalid_client_credentials`. | Das Geheimnis im Connector stimmt nicht, etwa weil beim Kopieren ein Teil fehlte. Ein Doppelklick markiert ein Geheimnis mit `-` oft nicht ganz. | Das Geheimnis ganz kopieren, den Connector trennen und neu verbinden.                                                                                                     |
| ChatGPT kehrt ohne Anmeldeformular zurück, Keycloak leitet mit `invalid_scope` zurück.                                                                                                                                         | Der Schalter für OpenID Connect ist an, ChatGPT fragt `email` an.                                                                                | Den Server in ChatGPT mit ausgeschaltetem Schalter neu anlegen.                                                                                                           |
| Keycloak zeigt eine Fehlerseite statt der Anmeldung, die Anfrage an `…/auth` endet mit 400.                                                                                                                                    | Der Client des Connectors fehlt im Realm, etwa nach einem neu angelegten Realm, oder die Redirect-URI passt nicht.                               | Kennung und Redirect-URI des Clients in Keycloak prüfen und den Connector neu anlegen.                                                                                    |
| Keycloak meldet «Client Metadata fetch failed».                                                                                                                                                                                | ChatGPT auf dem Weg aus Teil 2 mit Keycloak vor 26.8.4, oder Keycloak erreicht das Dokument nicht.                                               | Keycloak auf 26.8.4 oder neuer bringen und prüfen, ob es das Internet über `https` erreicht.                                                                              |
| Keycloak meldet «Invalid Client ID: domain not allowed.».                                                                                                                                                                      | Eine Domain aus dem Dokument des Clients fehlt auf der Positivliste (Teil 2).                                                                    | Den Host im Log von Keycloak lesen und die Positivliste prüfen.                                                                                                           |
| claude.ai meldet, die Registrierung beim Anmeldedienst sei fehlgeschlagen. Keycloak antwortet unter `…/clients-registrations/…` mit 403.                                                                                       | Der Connector entstand ohne Wahl des OAuth-Clients, claude.ai versucht Dynamic Client Registration.                                              | Den Connector entfernen und im Dialog «Benutzerdefinierten Konnektor hinzufügen» neu anlegen, mit eigenem Client (Teil 1) oder «OAuth-Client von Claude (CIMD)» (Teil 2). |
| ChatGPT meldet nach einem neuen Verbinden `Unknown tool`, und bei Ecclium kommt keine Anfrage an.                                                                                                                              | ChatGPT kennt die Tools des Servers nicht mehr; warum, ist nicht bekannt.                                                                        | Den Server in ChatGPT entfernen und neu anlegen.                                                                                                                          |
