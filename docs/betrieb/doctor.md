# Prüfen mit `ecclium doctor`

`ecclium doctor` prüft, worauf der Server oder der Runner sich verlässt, und schreibt einen Bericht auf stdout, der ohne Nacharbeit in ein öffentliches Issue darf ([ADR 0080](../adr/0080-pruefen-mit-doctor-und-einrichten-mit-init.md)). Er schreibt nichts nach ChurchTools, fragt kein Modell an und legt ausser einer Zeile im Audit je gelesenem Konto nichts ab. Zum Proxy baut er nur Tunnel, die er nach dem Handshake mit TLS wieder schliesst, und zu ChurchTools öffnet er für den Runner eine Verbindung ohne Proxy, um zu prüfen, dass sie scheitert.

## Aufruf

Wie `ecclium config check` kennt `doctor` drei Arten:

```sh
ecclium doctor             # der Server über stdio
ecclium doctor --http      # der Server über HTTP
ecclium doctor --runner    # der Runner
```

Jede Art nimmt `--show-values`. `--http` und `--runner` zusammen sind ein falscher Aufruf.

Rufen Sie `doctor` mit derselben Umgebung auf wie das, was er prüfen soll, und für den Runner dort, wo der Runner läuft: im Self-Hosting im Netz `runner-int`, sonst prüft er den Weg eines anderen Rechners. `doctor` lädt die Konfiguration seiner Art wie der Start von `ecclium stdio`, `ecclium serve-http` oder `ecclium runner`. Ist sie ungültig, zeigt er die Probleme wie `ecclium config check`, prüft nichts weiter und fragt nichts an. Setzt die Umgebung bei einer Prüfung des Servers Variablen, die nur der Runner liest, weist der Bericht auf `--runner` hin.

Im [Bundle für das Self-Hosting](selfhost.md) laufen die Prüfungen in den Diensten `cli` und `runner-cli`:

```sh
docker compose run --rm -T cli doctor --http
docker compose run --rm -T runner-cli doctor --runner
```

`cli` liest dieselbe `server.env`, dieselben Geheimnisse und denselben Zustand wie der Server, nicht aber die Variablen, die das Bundle nur dem Dienst `server` setzt, etwa Adresse, Port und erlaubte Hosts. Diese prüft `doctor --http` dort darum nicht.

## Was `doctor` für den Server prüft

Ohne Option und mit `--http`:

- **Konfiguration:** ob sie gültig ist, und die Warnungen des Starts. Warnungen zählen nicht für den Exit-Code.
- **Dateien mit Geheimnissen:** Steht `ECCLIUM_SECRET_FILE_CHECK` auf `relaxed`, meldet `doctor` einen Befund, wie für den Runner.
- **Richtlinie:** Hash, Einträge, Lesebudget, jede Dauerfreigabe mit ihrem letzten Tag und die Befunde, wie `ecclium config check` sie zeigt. Sie zählen nicht für den Exit-Code, ausser einem leeren interaktiven Teil bei einem Server, der Tools zum Schreiben anbietet: Eine bestätigte Schreibanfrage erreicht dann jedes Ziel, auf das das Konto schreiben darf ([ADR 0032](../adr/0032-richtlinie-und-pruefcode.md)). Ein Server ohne solche Tools, etwa mit `ECCLIUM_READ_ONLY=true`, schreibt nie; bei ihm zählt der Befund nicht.
- **Konto des Servers:** `doctor` liest die Rechte mit `ct_whoami` und dem Token des Servers, im Modus `operator` und mit einer Zeile im Audit. Er vergleicht sie mit den Rechten, die die angebotenen Tools brauchen. Befunde sind Rechte, die kein angebotenes Tool braucht, Rechte zum Schreiben trotz `ECCLIUM_READ_ONLY=true` und Rechte, die ein Tool braucht und die `ct_whoami` nicht zeigt. Mit dem Toolset `api` liest der Server, was das Konto lesen darf; ein Recht zum Lesen zählt dann nie als zu weit. Ohne `ECCLIUM_STATE_DIR`, was über stdio erlaubt ist, gibt es keine Audit-Datei. Dann liest `doctor` nichts aus ChurchTools und sagt, dass Konto und Uhr nicht geprüft sind.
- **Bearer-Tokens,** nur mit `--http`: `doctor` liest die Datei aus `ECCLIUM_HTTP_TOKENS_FILE` wie der Start, mit der Prüfung von Eigentümer und Rechten. Weist der Start sie ab, ist das ein Befund. Hält sie kein Token und ist kein Anmeldedienst gesetzt, auch. Je Name urteilt `doctor` über die Einträge, die heute gelten ([Bearer-Tokens](http.md)):
  - Ein Name läuft in höchstens 30 Tagen ab: Befund. Ersetzen Sie das Token rechtzeitig mit `ecclium token rotate`.
  - Ein Name ist seit über 90 Tagen nicht benutzt: Befund. Den letzten Gebrauch hält der Server im Zustandsordner fest; fehlt er, zählt der Tag der Erstellung. Lässt sich der Zustandsordner nicht lesen, ist der Gebrauch nicht geprüft.
  - Gelten alle Einträge eines Namens nicht mehr: Befund. Gelten alle erst ab einem späteren Tag: nicht geprüft.
- **Anmeldedienst,** nur mit `--http`: Ist `ECCLIUM_OAUTH_ISSUER` gesetzt, liest `doctor` die Metadaten und die Schlüssel des Anmeldedienstes wie der Start von `ecclium serve-http` ([OAuth](oauth.md)). Scheitert das, ist es ein Befund: Der Server startet dann nicht. Eine zweite Zeile sagt, ob die Metadaten Client ID Metadata Documents ankündigen und dabei `none` und `S256` nennen, wie claude.ai und ChatGPT es für diesen Weg suchen ([OAuth](oauth.md), «Teil 2»). Sie ist nie ein Befund, weil der Server auch ohne diesen Weg läuft; fehlt eine der Angaben, beginnt sie mit «Hinweis». Positivliste und PKCE im Anmeldedienst sieht `doctor` nicht.

## Was `doctor --runner` prüft

- **Ausgehender Weg** ([Grenze im Netz mit Squid](egress.md)):
  - Über den Proxy aus `ECCLIUM_EGRESS_PROXY` ein Tunnel zu jedem Ziel der Liste aus `ecclium init egress`, also zu ChurchTools, zu jedem Anbieter der Datei der Anbieter und zum Host der Ping-URL, je mit einem Handshake mit TLS im Tunnel. Zertifikat und Name prüft `doctor` wie jede Verbindung von Ecclium. Eine Anfrage geht nie hinaus, auch nicht an ein Modell oder an die Ping-URL.
  - Ein Tunnel zu `ecclium-doctor.invalid:443`, einem Namen ausserhalb jeder Liste. Erwartet ist 403. Gibt der Proxy den Tunnel, lässt er fremde Ziele durch. Antwortet er mit 502 oder 503, hat er den Namen aufzulösen versucht, statt ihn an der Liste abzuweisen.
  - Ein Tunnel zu `ecclium-doctor.` vor dem Namen von ChurchTools und einer zu ChurchTools auf einem anderen Port, meist 444. Erwartet ist für beide 403, weil die Liste jedes Ziel mit genau seinem Namen und Port nennt. Gibt der Proxy einen der Tunnel, ist seine Liste weiter, etwa nach Endung, ohne die Regel für den Port oder von Hand erweitert. Der Bericht nennt dabei keinen Namen, auch nicht mit `--show-values`.
  - Eine Verbindung über TCP direkt zu ChurchTools, ohne den Proxy, ohne TLS und ohne Daten. Sie muss scheitern. Wird die Verbindung abgewiesen oder hat sie keine Route, hat der Name aufgelöst, und das ist ein Befund: Der Runner fragt dann einen Resolver, der Namen ausserhalb seines internen Netzes auflöst, und über Anfragen an DNS können Daten am Proxy vorbei nach aussen gehen. Docker leitet in einem Netz mit `internal: true` seit Docker 26.0 (CVE-2024-29018) keine Anfrage nach aussen weiter. Sagt der Fehler nicht, wie weit der Versuch kam, nennt der Bericht das ohne Befund. Löst schon der Name nicht auf, sagt der Bericht das: Ob eine Verbindung zu einer IP-Adresse durchkäme, zeigt die Prüfung dann nicht. Kommt in 10 Sekunden keine Verbindung zustande, gilt das wie für den Runner mit derselben Frist als kein Weg; ob schon der Name nicht auflöste, zeigt die Prüfung dann nicht.
  - Weist der Proxy jedes Ziel mit 403 ab, auch ChurchTools, ist die Liste wohl unvollständig oder stammt aus einer anderen Konfiguration. Erzeugen Sie sie neu und ersetzen Sie die Datei.
  - Erreicht `doctor` den Proxy nicht, prüft er die übrigen Ziele nicht. Gibt der Proxy auf einen Tunnel in der Frist keine Antwort, prüft er die übrigen weiter: Squid wartet nach seiner Voreinstellung bis zu einer Minute auf ein Ziel, `doctor` nur 10 Sekunden auf die Antwort.
  - Mit `ECCLIUM_EGRESS=off` prüft `doctor` den Weg nicht und meldet einen Befund.
- **Dateien mit Geheimnissen:** Steht `ECCLIUM_SECRET_FILE_CHECK` auf `relaxed`, meldet `doctor` einen Befund, weil Ecclium dann Eigentümer und Rechte dieser Dateien nicht prüft ([Container-Images](container.md#geheimnisse-einer-plattform)).
- **Anbieter:** je Anbieter Modell, Land und Grundlage der Übermittlung wie in `ecclium config check`, welche Routinen ihn nutzen, und für jedes genutzte Modell, ob sich die Datei des Schlüssels verwenden lässt. Den Schlüssel liest `doctor` und verwirft ihn sofort.
- **Richtlinie:** Hash, Einträge, Lesebudget, jede Dauerfreigabe mit ihrem letzten Tag und die Befunde, wie `ecclium config check` sie zeigt.
- **Routinen:** welche starten und welche nicht, mit Grund.
- **Abgelaufene Freigaben:** jeder Eintrag in `unattended`, dessen letzter Tag aus `until` vorbei ist, mit Routine und Datum, als Befund. Die Routine läuft dann weiter, aber was sie an dieses Ziel schreibt, wartet in der Freigabe-Warteschlange ([ADR 0084](../adr/0084-termine-aus-routinen.md)).
- **Konten des Runners:** das eigene Konto `runner` und jeder Alias der Richtlinie. Je Konto liest `doctor` die Rechte mit `ct_whoami` und dem Token des Kontos, im Modus `operator` und mit einer Zeile im Audit. Er vergleicht sie wie der Write-Guard vor dem Schreiben eines Laufs mit den Rechten, die die Tools der startenden Routinen des Kontos brauchen, bei `edit category` mit den Kategorien des Wikis und den Kalendern und bei `create bookings` mit den Ressourcen der Einträge des Kontos ([ADR 0032](../adr/0032-richtlinie-und-pruefcode.md), [ADR 0084](../adr/0084-termine-aus-routinen.md)). Rechte zählen nur für Routinen, die starten: Was nur eine Routine braucht, die nicht startet, etwa ohne ihren Anbieter, gilt als zu weit. Rechte, die die Routinen brauchen und die das Konto nicht hat, nennt der Bericht ebenfalls als Befund: Ein Schreibvorgang scheitert dann am Recht, und ein Lesen liefert womöglich weniger oder nichts, weil ChurchTools eine Liste ohne Recht oft leer statt mit einem Fehler beantwortet. Gilt eine Ausnahme `acceptRightsDrift`, nennt der Bericht ihr Ende. Eine Ausnahme, obwohl die Rechte passen, ist ein Befund, weil sie eine spätere Drift verdecken würde. Nennt `ct_whoami` für zwei Konten dieselbe Person, ist das ein Befund: Die Routinen beider Konten lesen und schreiben dann mit denselben Rechten.

## Was `doctor` für alle drei Arten prüft

- **Uhr:** `doctor` vergleicht die lokale Uhr mit der Uhr von ChurchTools, aus dem Header `Date` der Antworten auf die Lesevorgänge oben. Er fragt dafür nichts eigenes an. Der Header zählt ganze Sekunden, und die Antwort kann irgendwann zwischen Senden und Empfangen entstanden sein. Ein Befund braucht darum mehr als 60 Sekunden über dieser Unsicherheit; ein langsames Netz macht keinen. Geht die Uhr falsch, stimmen Zeitstempel in Audit und Logs nicht, und Anmeldungen über OAuth oder die Zeitpläne des Runners können scheitern. Ohne Antwort von ChurchTools ist die Uhr nicht geprüft.
- **Alter des Images:** nur im offiziellen Image ([Container-Images](container.md)). Der Bau schreibt den Tag seines Kontexts in die Datei `/app/ecclium-image-date`. Ab 30 Tagen gibt `doctor` einen Hinweis, der nicht für den Exit-Code zählt: Prüfen Sie dann, ob es eine neuere Fassung von Ecclium gibt ([ADR 0082](../adr/0082-aktualisieren-im-self-hosting.md)). `doctor` fragt selbst nie danach. Ist das Image älter als 90 Tage, ist es ein Befund: Die Basis-Images von Node.js und Debian sind per Digest fest, darum macht ein neues Bauen aus demselben Kontext nichts jünger. Aktualisieren Sie Ecclium auf eine neuere Fassung. Ausserhalb des Images, ohne lesbare Datei von root, die sonst niemand schreiben darf, oder mit einem Tag nach dem heutigen ist das Alter nicht geprüft.

## Bericht

- Ziele heissen nach ihrer Rolle, etwa «ChurchTools» oder «Anbieter ‹default›». Rechte stehen mit Modul und Name, Routinen und Konten mit ihrer Kennung und ihrem Alias. Bearer-Tokens stehen als «Token 1», «Token 2» in der Reihenfolge von `ecclium token list`, ohne Tage, weil ein Name eine Person nennen kann. Der Bericht nennt keinen Host, keinen Pfad, keine ID aus ChurchTools und keinen Namen einer Person.
- Mit `--show-values` nennt er Name und Port jedes Ziels, den Host jedes Endpunkts, den Anmeldedienst, die Namen und Tage der Bearer-Tokens und die Abweichung der Uhr in Sekunden, nie einen Pfad oder ein Token. Den Bericht einer ungültigen Konfiguration zeigt er immer ohne Werte; die Werte zeigt `ecclium config check --show-values` mit der Option seiner Art.
- Eine Zeile, die mit «Befund» beginnt, verlangt einen Blick. Eine Zeile, die mit «Hinweis» beginnt, rät zu etwas und zählt nie für den Exit-Code. Die übrigen sagen, was in Ordnung ist oder was nicht geprüft wurde. Was nicht geprüft wurde, zählt nie für den Exit-Code.
- Die letzte Zeile nennt, wie viele Befunde für den Exit-Code zählen.
- Auf stderr stehen die Zeilen des Logs, etwa der Abschluss der Audit-Datei.

## Exit-Codes

| Code | Bedeutung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Kein Befund, der für den Exit-Code zählt. Befunde zur Richtlinie zählen nicht, weil sie oft gewollt sind, etwa ein leerer interaktiver Teil bei einem Runner ohne Server oder bei einem Server, der nur liest. Ebenso wenig ein direkter Weg des Runners, der schon am Namen oder an der Frist scheitert: Im internen Netz von Docker ist das der Normalfall. Was nicht geprüft wurde, zählt nie.                                                                                                                                              |
| 64   | Falscher Aufruf, auch `--http` mit `--runner`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 65   | Mindestens ein Befund, der zählt: für den Server zu Dateien mit Geheimnissen, zum leeren interaktiven Teil eines Servers, der Tools zum Schreiben anbietet, zum Konto, zu den Bearer-Tokens oder zum Anmeldedienst, für den Runner zu Weg, Dateien mit Geheimnissen, Anbietern, Routinen oder Konten, für alle zu Uhr und Alter des Images. Auch mit `ECCLIUM_EGRESS=off` oder `ECCLIUM_SECRET_FILE_CHECK=relaxed` und für jede Prüfung eines Kontos, die nicht zustande kam oder nicht ganz, etwa Rechte, die `ct_whoami` nicht lesen konnte. |
| 70   | Interner Fehler.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 78   | Die Konfiguration der geprüften Art ist ungültig. `doctor` prüft dann nichts weiter.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Was diese Fassung nicht prüft

- Die Sperre privater und besonderer Adressen im Proxy. Ein Name ausserhalb der Liste endet in der Vorlage schon vorher mit 403, auch eine private Adresse als Ziel. Die Sperre selbst bräuchte einen Namen der Liste, der auf eine private Adresse zeigt. Sie belegt nur ein Lauf der Vorlage mit Docker ([Grenze im Netz mit Squid](egress.md#prüfen)).
- Ob die Ping-URL ihre Prüfung erreicht: `doctor` prüft nur Tunnel und TLS zu ihrem Host, ohne Ping.
- Die Höhe einer Sicherheitsstufe: `doctor` vergleicht nur Modul und Name eines Rechts. Braucht ein Tool eine Sicherheitsstufe, gilt jede Stufe als nötig, auch eine höhere.
- Ob ein Client den Server über HTTP erreicht: `doctor --http` lädt Adresse, Port und erlaubte Hosts nur mit der Konfiguration und bindet keinen Port. Im Bundle sieht der Dienst `cli` diese Variablen nicht ([Aufruf](#aufruf)). Den Weg über den Proxy belegt `/healthz` ([Server über HTTP](http.md)).
- Ob ein Reverse-Proxy vor dem Server steht: Bindet der Server ausserhalb von Loopback ohne `ECCLIUM_TRUSTED_PROXIES`, zeigt `doctor --http` die Warnung des Starts, die nicht zählt. Er kann einen Reverse-Proxy nicht von einem Port unterscheiden, den der Host nur auf Loopback veröffentlicht ([Rate-Limit und Reverse-Proxy](http.md#rate-limit-und-reverse-proxy)).
- Die Uhr gegenüber dem Anmeldedienst: `doctor` vergleicht sie nur mit ChurchTools.
- `ct_whoami` nennt je Recht höchstens 10 IDs und gibt bei mehr als 150 gesetzten Rechten einen Fehler. Darf ein Konto in mehr als 10 Kategorien des Wikis oder in mehr als 10 Kalendern schreiben, prüft `doctor` das Recht `edit category` nicht ganz und meldet einen Befund; einen Fehler meldet er ebenso.
- Rechte, die ein Konto über eine Gruppe hat, zeigt `ct_whoami` womöglich nicht.
