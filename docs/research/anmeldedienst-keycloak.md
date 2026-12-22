# Keycloak als Anmeldedienst im OAuth-Modus: Befunde

Stand: 23.12.2026, mit Keycloak 26.8.2 und, für Client ID Metadata Documents, 26.8.4

Dieses Dokument hält fest, was Keycloak im OAuth-Modus von Ecclium ausstellt und wo es seine Metadaten anbietet, und worauf sich jede Aussage stützt. Die Entscheide, die darauf aufbauen, stehen in [ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md), die Anleitung in [OAuth-Modus mit Keycloak](../betrieb/oauth.md).

## Methode

- Zwei Proben am 03.12.2026 und am 04.12.2026, je an einem lokalen Container von Keycloak 26.8.2 im Modus für die Entwicklung, nur an `127.0.0.1`, mit einem Wegwerf-Konto für die Verwaltung. Ein eigenes Skript legte über die API der Verwaltung einen Realm an, wie die Anleitung ihn beschreibt, holte Tokens über die Anmeldung mit Passwort und las die Orte der Metadaten. Danach wurde der Container entfernt.
- Festgehalten ist nur Struktur: Statuscodes, Namen von Fehlern, Claims und Kopfzeilen, Typen, Anzahlen und ob ein Wert einer Erwartung gleicht. Kein Token, kein Schlüssel, kein Geheimnis und kein Wert eines Claims.
- Die Tokens kamen über die Anmeldung mit Passwort, nicht über den Ablauf mit Code, den claude.ai und ChatGPT nehmen. Der Ablauf mit Code ist nur bis zur Antwort des Endpunkts der Autorisierung vor der Anmeldung geprüft; ob Keycloak darin Scopes und Audience gleich zuordnet, ist nicht geprüft. Den Beleg von Ende zu Ende bringt der Test mit den Clients.
- Ergänzt um die Doku von Keycloak, «Configuring the hostname (v2)», gelesen am 04.12.2026.

## Befunde

### Signatur und Schlüssel (03.12.2026)

- Ein neuer Realm signiert mit `RS256`. Er hat Schlüssel für `RS256`, für `RSA-OAEP` zum Verschlüsseln und zwei symmetrische, keinen für `ES256`.
- Mit einem Schlüssel der Art `ecdsa-generated` auf P-256 und `ES256` als voreingestelltem Algorithmus des Realms signiert Keycloak Zugriffs- und ID-Tokens mit `ES256`. Der Schlüssel allein ändert den Algorithmus nicht.
- Danach enthält das JSON Web Key Set drei Schlüssel: den für `ES256`, den für `RSA-OAEP` mit `use: enc` und den für `RS256`; die symmetrischen erscheinen nicht. Mit der Voreinstellung von Ecclium (`ES256`, `EdDSA`) bleibt davon nur der erste.
- Jeder Kopf trägt `alg`, `kid` und `typ`, sonst nichts.

### Zugriffstoken (03.12.2026)

- `typ` ist `at+jwt` nur mit dem Attribut `access.token.header.type.rfc9068` des Clients, sonst `JWT`.
- Mit einem Client-Scope mit Audience-Mapper ist `aud` eine Liste aus der Adresse des Servers und `account`.
- `scope` ist ein Text mit Leerzeichen, darin der voreingestellte Scope für das Lesen, `openid`, `profile` und `email`; ein Claim `scp` gibt es nicht. Der optionale Scope für das Schreiben erscheint nur, wenn der Client ihn anfragt.
- `sub` ist eine UUID in Kleinbuchstaben mit 36 Zeichen und passt auf das neutrale Muster von Ecclium.
- `nbf` fehlt, ein Zugriffstoken gilt voreingestellt 300 Sekunden.
- Mit `profile` und `email` trägt das Zugriffstoken auch Name und E-Mail-Adresse der Person.
- Ein ID-Token trägt immer `typ: JWT`, den Client als einzige Audience und keinen Claim `scope`.

### Metadaten (03.12.2026)

| Ort                                                      | Status |
| -------------------------------------------------------- | ------ |
| `/.well-known/oauth-authorization-server/realms/<Realm>` | 200    |
| `/.well-known/openid-configuration/realms/<Realm>`       | 404    |
| `/realms/<Realm>/.well-known/openid-configuration`       | 200    |
| `/realms/<Realm>/.well-known/oauth-authorization-server` | 200    |

- Jeder Ort mit 200 nennt den erwarteten Aussteller, `jwks_uri` auf dem Origin des Ausstellers, `authorization_response_iss_parameter_supported: true` (RFC 9207), einen `registration_endpoint`, die beiden Scopes von Ecclium und `offline_access` in `scopes_supported`.
- `client_id_metadata_document_supported` fehlt, und `token_endpoint_auth_methods_supported` nennt `none` nicht, ohne die experimentellen Funktionen.

### Scope für das Schreiben an einer Rolle (04.12.2026)

Der Client-Scope für das Schreiben hat unter «Scope» eine Rolle des Realms zugewiesen. Ein Client hat den Scope für das Lesen als «Default» und den für das Schreiben als «Optional», ein zweiter nur den für das Lesen.

| Client       | Person     | angefragt        | Ergebnis                                  |
| ------------ | ---------- | ---------------- | ----------------------------------------- |
| beide Scopes | ohne Rolle | Lesen, Schreiben | 200, im Token nur der Scope für das Lesen |
| beide Scopes | mit Rolle  | Lesen, Schreiben | 200, beide Scopes                         |
| beide Scopes | ohne Rolle | Schreiben        | 200, nur der Scope für das Lesen          |
| beide Scopes | mit Rolle  | Lesen            | 200, nur der Scope für das Lesen          |
| nur Lesen    | mit Rolle  | Lesen, Schreiben | 400, `invalid_scope`                      |
| nur Lesen    | ohne Rolle | Lesen            | 200, der Scope für das Lesen              |

- Am Endpunkt der Autorisierung, vor jeder Anmeldung: Der Client mit nur dem Scope für das Lesen, der beide anfragt, erhält eine Weiterleitung an die Redirect-URI mit `error=invalid_scope` und ohne Code; der Client mit beiden Scopes erhält die Seite der Anmeldung.
- Eine Registrierung eines Clients ohne Token am `registration_endpoint` erhält 403.

### Öffentlicher Name (Doku, 04.12.2026)

Die Option `hostname` nimmt die ganze Adresse, etwa `https://login.example.org`, und legt damit die Adressen fest, die Keycloak in Metadaten und Tokens nennt. Die Adressen des Backchannels sind voreingestellt dieselben (`hostname-backchannel-dynamic=false`). Ohne die Option leitet Keycloak Schema, Host und Port aus der Anfrage ab.

### Client ID Metadata Documents (Probe vom 23.12.2026)

Anlass war ChatGPT, dessen Anmeldung Keycloak 26.8.2 im Test mit den Clients mit «Client Metadata fetch failed» abwies. Je ein lokaler Container mit `--features=cimd,resource-indicators` und demselben Realm erhielt die Anfrage an den Endpunkt der Autorisierung, die claude.ai und ChatGPT senden, mit der Adresse ihres echten Dokuments als `client_id`. Geprüft ist nur, ob das Anmeldeformular kommt:

| Keycloak | «Trusted domains»                                                    | claude.ai            | ChatGPT                                       |
| -------- | -------------------------------------------------------------------- | -------------------- | --------------------------------------------- |
| 26.8.2   | `claude.ai`, `chatgpt.com`, `openai.com`                             | 200, Anmeldeformular | 400, «Client Metadata fetch failed»           |
| 26.8.4   | `claude.ai`, `chatgpt.com`, `openai.com`                             | 200, Anmeldeformular | 400, «Invalid Client ID: domain not allowed.» |
| 26.8.4   | `claude.ai`, `chatgpt.com`, `openai.com`, `persistent.oaistatic.com` | 200, Anmeldeformular | 200, Anmeldeformular                          |

- **Ursache:** Keycloak bis 26.8.2 wies ein Dokument mit einem Feld ab, das es nicht kennt. Das von ChatGPT nennt `token_endpoint_auth_methods_supported` ([Issue 51236](https://github.com/keycloak/keycloak/issues/51236)). Behoben ist es in 26.8.4 vom 21.12.2026. Der Leitfaden von Keycloak sagte am 23.12.2026 noch, ChatGPT werde nicht unterstützt; die Probe zeigt für 26.8.4 bis zum Anmeldeformular das Gegenteil.
- **Positivliste:** Keycloak prüft jede Adresse im Dokument gegen «Trusted domains», auch die des Logos. Das Logo von ChatGPT liegt auf `persistent.oaistatic.com`.
- **Metadaten:** Mit `cimd` nennt Keycloak `client_id_metadata_document_supported`, `none` am Token-Endpunkt und `iss` in der Antwort.
- **PKCE (nur gelesen):** Der Executor `pkce-enforcer` wirkt nicht im Profil mit `client-id-metadata-document`. Er braucht eine eigene Richtlinie mit der Bedingung `client-updater-context` und `ByAnonymous` ([Issue 52795](https://github.com/keycloak/keycloak/issues/52795), [Ergänzung der Doku](https://github.com/keycloak/keycloak/pull/53929)).
- **`resource-indicators` (nur gelesen):** Mit dieser Funktion weist Keycloak laut seinem Leitfaden eine Anfrage mit `resource` ab, wenn die Adresse nicht an einem eigenen Client für den Server steht. Ohne sie beachtet Keycloak `resource` nicht, und die Audience kommt aus dem Mapper.
- **Offene Fehlerberichte bei Keycloak am 23.12.2026:** Das Feld `scope` eines Dokuments verbindet beliebige Client-Scopes des Realms ([55130](https://github.com/keycloak/keycloak/issues/55130)); entzogene Fähigkeiten bleiben nach dem Auffrischen eines Dokuments bestehen ([55132](https://github.com/keycloak/keycloak/issues/55132)); ein Dokument einer zugelassenen Domain kann ohne Anmeldung einen Client mit Dienstkonto anlegen ([55106](https://github.com/keycloak/keycloak/issues/55106)); der Schutz vor privaten Adressen beim Abruf fehlt oder lässt sich umgehen ([50531](https://github.com/keycloak/keycloak/issues/50531), [56434](https://github.com/keycloak/keycloak/issues/56434)); so angelegte Clients räumt Keycloak nicht auf ([53143](https://github.com/keycloak/keycloak/issues/53143)).

## Folgen für Ecclium

- Die Prüfung nimmt `aud` als Liste an, die die Adresse genau enthält, nicht nur als Text gleich der Adresse ([ADR 0074](../adr/0074-bearer-tokens-und-oauth-pruefung.md), Umsetzung).
- Die Anleitung verlangt `ECCLIUM_OAUTH_ALGORITHMS=RS256` oder `ES256` als voreingestellten Algorithmus des Realms, den Typ `at+jwt` im Client oder `ECCLIUM_OAUTH_ALLOW_JWT_TYP=true`, beide Scopes an jedem Client und die Option `hostname`.
- Die Metadaten des Servers und die Antwort 401 nennen den Scope für das Schreiben, wenn der Server Schreib-Tools hat. Mit der Anmeldung über Passwort erhielt eine Person ohne Rolle dabei ohne Fehler nur den Scope für das Lesen, solange der Client beide Scopes hat; ob der Ablauf mit Code dasselbe tut, zeigt der Test mit den Clients.
- Ecclium liest aus dem Token nur Aussteller, Audience, Zeiten, Subjekt und Scopes. Die Anleitung rät, `profile` und `email` aus den Scopes des Clients zu nehmen.

## Offen

- Der Ablauf mit Code von claude.ai und ChatGPT bis zum Token, darin die Zuordnung der Scopes zur Rolle, die Erneuerung mit `offline_access` und die experimentellen Funktionen für Client ID Metadata Documents und Resource Indicators prüft der Test mit den Clients.
- Client ID Metadata Documents mit Keycloak 26.8.4 nach dem Anmeldeformular: Anmeldung, Tausch des Codes, bei ChatGPT mit `private_key_jwt`, Token, Tools, die Richtlinie für PKCE und die Einrichtung ohne `resource-indicators`. Das prüft ein Lauf mit beiden Clients vor v0.1.0.
