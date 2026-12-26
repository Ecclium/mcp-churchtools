# ADR 0085: Befristete Dauerfreigabe für eine Identität, ergänzt ADR 0029 und ADR 0032

- Status: Angenommen am 26.12.2026
- Datum: 26.12.2026
- Fällt vor: Phase 8
- Ergänzt: [ADR 0028](0028-audit-ereignis-und-datei-sink.md), [ADR 0029](0029-write-guard.md), [ADR 0032](0032-richtlinie-und-pruefcode.md), [ADR 0055](0055-konfiguration-identitaet.md)

## Kontext

Ein KI-Assistent kann Aufgaben nach Zeitplan ausführen und dabei Ecclium über MCP aufrufen. Ein solcher Aufruf hat für Ecclium den Modus `interactive`, denn er kommt von einem Client und nicht vom Runner. Jeder Schreibvorgang verlangt deshalb eine Bestätigung ([ADR 0029](0029-write-guard.md)), und in einer geplanten Aufgabe sitzt niemand davor, der sie gibt.

Am 26.12.2026 rief eine geplante Aufgabe im Code-Tab von Claude Desktop an der Testinstanz `ct_appointments_create` auf. Der Aufruf kam an, der Client kündigte keine Rückfrage an, und Ecclium antwortete mit dem Plan und dem Token des Echos ([Befunde zu Rückfragen](../research/mcp-sdk-und-elicitation.md)). Daraus folgt zweierlei:

- Mit `elicitation-or-queue`, der Voreinstellung über HTTP, landet jeder Schreibvorgang einer solchen Aufgabe in der Freigabe-Warteschlange.
- Mit `echo-allowed`, der Voreinstellung über stdio, kann das Modell sich mit `ct_write_confirm` selbst bestätigen, sobald der Client dieses Tool ohne Nachfrage ausführt. Das gilt dann für jedes Ziel, das die Richtlinie erlaubt, ohne Ende, und das Audit unterscheidet es nicht von einem «Ja», das eine Person im Client gegeben hat.

Der Betreiber will eine wiederkehrende Aufgabe einmal freigeben, für ein bestimmtes Ziel und eine bestimmte Zeit. Bisher sagt ADR 0029, dass eine Anfrage den Nachweis aus der Richtlinie nie erreicht. Dieser Satz gilt mit diesem ADR nicht mehr ohne Ausnahme.

## Optionen

1. **Beim Echo bleiben:** kein Umbau. Die Freigabe läge aber in einer Einstellung des Clients, die weder Ziel noch Ende kennt und die Ecclium nicht sieht.
2. **Dauerfreigabe an einem Eintrag der Richtlinie, für eine benannte Identität:** Der Betreiber legt Ziel, Tools, Zahl je Tag und Ende fest. Eine Anfrage kann daran nichts ändern.
3. **Ein eigener Modus für geplante Aufgaben:** Ecclium müsste dem Client glauben, dass ein Aufruf aus einer Aufgabe kommt. Kein Feld des Protokolls belegt das.

Für die Trennung von Aufgabe und Gespräch im OAuth-Modus:

1. **Freigabe für das Subjekt der Person:** Sie gilt dann auch, wenn dieselbe Person im Chat schreibt.
2. **Zusätzlich an die Kennung des Clients im Token binden:** Das trennt nur, wenn Aufgabe und Chat verschiedene Clients verwenden. Beim selben Connector ist das nicht der Fall, und die Prüfung der Tokens müsste ein weiteres Feld auswerten ([ADR 0074](0074-bearer-tokens-und-oauth-pruefung.md)).

## Entscheid

Gewählt sind die Dauerfreigabe an einem Eintrag der Richtlinie und das Subjekt der Person.

```yaml
interactive:
  targets:
    - target: { kind: calendar, id: 4, name: Gemeindekalender }
      tools: [ct_appointments_create]
      maxPerDay: 3
      standing:
        - identity: stdio:geplante-aufgabe
          until: 2027-03-15
```

- **Wo sie steht:** Ein Eintrag in `interactive.targets` bekommt das freiwillige Feld `standing`, eine Liste aus `identity` und `until`. Die Richtlinie lässt je Ziel und Tool nur einen Eintrag zu, darum gelten Name, Tools und `maxPerDay` mit und ohne Dauerfreigabe gleich. `maxPerDay` zählt weiter je Identität und je Tool: Ein Eintrag mit beiden Tools einer Seite und `maxPerDay: 3` lässt sechs Schreibvorgänge am Tag zu. Eine Richtlinie ohne `standing` behält ihren Hash.
- **Für wen sie gilt:** `identity` ist das ganze Subjekt, wie es im Audit steht: `stdio:<Name>`, `bearer:<Name>` oder `oauth:<Subjekt>`. Platzhalter gibt es nicht. Jede andere Identität bestätigt wie bisher.
- **Was sie erlaubt:** drei Schreibvorgänge, eine Seite im Wiki ändern, einen Abschnitt anhängen und einen neuen Termin anlegen. Das Ziel ist eine einzelne Seite (`wiki_page`) oder ein Kalender (`calendar`). Das sind Vorhaben, die auch das Echo bestätigen dürfte: Tools des Kerns, die sich zurücknehmen lassen und niemanden benachrichtigen. Nennt ein Eintrag mit `standing` ein anderes Tool oder Ziel, startet Ecclium nicht. Mit `ECCLIUM_SNAPSHOTS=off` ruht jede Dauerfreigabe, und Start und `ecclium config check` sagen das, ebenso mit `ECCLIUM_WRITE_CONFIRMATION=queue`.
- **Wann sie endet:** `until` ist Pflicht und nennt den letzten UTC-Tag, höchstens 90 Tage nach dem Tag des Starts. Danach bestätigt die Identität wieder wie jede andere. Anders als bei einer Routine ([ADR 0084](0084-termine-aus-routinen.md)) führt der Ablauf nicht von sich aus in die Freigabe-Warteschlange, denn im Gespräch kann ein Mensch antworten. Ein Tag in der Vergangenheit verhindert den Start nicht. Ohne lesbare Uhr gilt die Freigabe als abgelaufen.
- **Wie sie sich widerrufen lässt:** Eine leere Datei `writes-off-standing` im Ordner der Kill-Switches hält alle Dauerfreigaben ohne Neustart an, und Ecclium fragt wieder. Sonst entfernt der Betreiber den Eintrag und startet neu.
- **Was vorgeht:** Jeder Grund für die Freigabe-Warteschlange gilt weiter: ein Ziel ohne Eintrag, ein umbenanntes Ziel, eine erreichte Tagesgrenze, ein Unterschied über 120 Zeilen oder 12'000 Zeichen und `ECCLIUM_WRITE_CONFIRMATION=queue`. Die allgemeinen Kill-Switches halten auch diese Schreibvorgänge an.
- **Der Nachweis:** Der Kern stellt ihn selbst aus, auf dem eigenen Weg `standing`, nur im Modus `interactive` und nie für den Lauf einer Routine. Er prüft Identität, Tool, Ziel, Ende und Kill-Switch vor der Wahl des Wegs der Bestätigung und noch einmal unmittelbar vor dem Senden. Ist die Freigabe dazwischen weggefallen, schreibt er nicht. Rechte, ContentPolicy, Vergleich mit der Basis, Snapshot und Lesen danach bleiben unverändert. Zwei Aufrufe zugleich auf dasselbe Ziel schreibt ein Prozess nacheinander, denn ohne Rückfrage kann ein Client beide in einem Zug schicken, und ein Termin entstünde doppelt.
- **Was das Modell sieht:** Die Beschreibungen der drei Tools gehen an jede Identität gleich. Sie sagen deshalb, dass der Aufruf auch sofort schreiben kann und keine Vorschau ist.
- **Was der Betreiber sieht:** Das Audit nennt `standing` als Weg der Bestätigung, auch in der Zeile vor dem Senden, und `ecclium audit show` zählt diese Schreibvorgänge für sich. `ecclium config check` und `ecclium doctor` nennen jede Dauerfreigabe mit ihrem Ende, und jeder Start warnt. Bei `oauth:` sagt die Warnung, dass die Freigabe auch im Gespräch dieser Person gilt.
- **Konto:** Die Anleitung empfiehlt für geplante Aufgaben ein eigenes Dienstkonto, das nur die freigegebenen Ziele schreiben darf, und `ECCLIUM_WRITE_CONFIRMATION=elicitation-or-queue`, damit sich das Modell nicht über das Echo alles Übrige selbst bestätigt. Wer Aufgabe und Gespräch trennen will, betreibt für die Aufgabe einen zweiten Server mit eigener Adresse und eigenem Konto. `ecclium doctor` meldet Schreibrechte, die kein Eintrag nennt.

## Konsequenzen

- Der Satz aus [ADR 0029](0029-write-guard.md), dass eine Anfrage den Nachweis aus der Richtlinie nie erreicht, gilt weiter für den Nachweis eines Laufs. Den Nachweis `standing` löst eine Anfrage aus, aber sie bestimmt weder Identität noch Ziel, Ende oder Zahl.
- Der erste Eintrag in `interactive.targets` schliesst die Liste für jede Identität: Alles, was kein Eintrag nennt, geht danach in die Freigabe-Warteschlange. Wer nur eine Aufgabe freigeben will, muss die übrigen Ziele also ebenfalls eintragen. Das gilt schon heute, trifft mit Dauerfreigaben aber mehr Betreiber.
- Die Dauerfreigabe ersetzt keine Einstellung des Clients. Fragt er vor dem Aufruf eines Tools nach, wartet die Aufgabe trotzdem.
- Das Schema des Audits nimmt einen weiteren Wert für `confirmation` auf, ohne neue Version, weil es vor dem ersten Release keine anderen Leser gibt.
- **Restrisiken:**
  - Liest das Modell einen Text mit versteckten Anweisungen, kann es im selben Gespräch Inhalte auf das freigegebene Ziel schreiben, ohne dass sie jemand vorher sieht. Ziel, Tagesgrenze, ContentPolicy und Rücknahme begrenzen den Schaden, verhindern ihn aber nicht.
  - In einem öffentlichen Kalender ist ein solcher Termin sofort für alle sichtbar.
  - Im OAuth-Modus betrifft beides auch das gewöhnliche Gespräch der Person.
  - Über stdio wählt der Betreiber das Subjekt in der Konfiguration des Clients. Verwenden zwei Einträge dasselbe Subjekt, etwa die Voreinstellung `local-stdio`, gilt die Freigabe für beide.

## Umsetzung

- **Kern, seit dem 26.12.2026:** Die Richtlinie liest `standing`, und der Write-Guard stellt den Nachweis aus und prüft ihn unmittelbar vor dem Senden noch einmal.
- **Kommandozeile, seit dem 26.12.2026:** Start, `ecclium config check`, `ecclium doctor` und `ecclium audit show` verhalten sich, wie der Entscheid es beschreibt. Die [Anleitung](../betrieb/geplante-aufgaben.md) richtet eine geplante Aufgabe ein.
- **Lauf an der Testinstanz, am 26.12.2026:** Eine geplante Aufgabe im Code-Tab von Claude Desktop legte mit einer Dauerfreigabe einen Termin an, ohne Bestätigung in Ecclium ([Befunde](../research/mcp-sdk-und-elicitation.md#geplante-aufgabe-im-code-tab)). Mit dem Kill-Switch, nach dem letzten Tag, für eine andere Identität, bei einem anderen Namen des Ziels und nach der Tagesgrenze ging der Schreibvorgang in die Freigabe-Warteschlange. Nicht an einer Instanz belegt sind die beiden Tools des Wikis und zwei gleichzeitige Aufrufe, sie zeigen nur Tests.
