# Geplante Aufgabe in der Claude-App

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Diese Seite beschreibt, wie eine geplante Aufgabe in der Claude-App (Claude Desktop) über Ecclium in einen Kalender oder auf eine Seite im Wiki schreibt, ohne dass jemand jeden Schreibvorgang bestätigt.

Ecclium ist ein unabhängiges Projekt und steht in keiner Verbindung zum Hersteller von ChurchTools, ebenso wenig zu Anthropic.

Geprüft am 26.12.2026 im Code-Tab: Eine Aufgabe startete zur geplanten Zeit auf dem Rechner und erreichte `ct_appointments_create` ([Befunde](../research/mcp-sdk-und-elicitation.md#geplante-aufgabe-im-code-tab)). Mit einer Dauerfreigabe legte eine Aufgabe dort am selben Tag an einer Testinstanz einen Termin an, nachdem eine Person die Tools in der App erlaubt hatte. Nicht geprüft sind ein Lauf, bei dem niemand in der App antwortet, das Schreiben ins Wiki mit einer Dauerfreigabe, eine Aufgabe ausserhalb des Code-Tabs und eine Aufgabe in der Cloud.

## Was eine Dauerfreigabe tut

Vor einer geplanten Aufgabe sitzt niemand, der eine Rückfrage beantwortet. Mit einer Dauerfreigabe erlauben Sie einer Identität im Voraus, bis zu einem bestimmten Tag auf ein bestimmtes Ziel zu schreiben ([ADR 0085](../adr/0085-dauerfreigabe-im-gespraech.md)). Sie steht in der [Richtlinie](../policy.md), und das Modell kann sie nicht ändern.

- **Möglich sind drei Schreibvorgänge:** eine Seite im Wiki ändern, einen Abschnitt anhängen und einen neuen Termin anlegen.
- **Sie sehen vorher nichts.** Liest die Aufgabe einen Text mit versteckten Anweisungen, etwa im Wiki, in einer Mail oder auf einer Website, kann das Modell auf das freigegebene Ziel schreiben, was dort steht. Geben Sie nur ein Ziel frei, auf dem ein Fehler wenig kostet. In einem öffentlichen Kalender ist ein Termin sofort für alle sichtbar.
- **Alles Übrige bleibt, wie es ist:** Tagesgrenze, Prüfung der Texte, Audit und Rücknahme gelten auch hier.

Soll ein Bericht nach festem Ablauf entstehen, ist der [Runner](runner-einrichten.md) der engere Weg: Sein Modell bekommt von Ecclium keine Tools.

## Einrichten

Nehmen Sie für Aufgaben einen eigenen Eintrag in der Konfiguration des Clients, mit eigenem Konto und eigenem Subjekt. So gilt die Dauerfreigabe nicht für Ihre gewöhnlichen Gespräche.

1. **Dienstkonto.** Legen Sie ein eigenes Konto an, das nur auf das freigegebene Ziel schreiben darf, wie unter [Ein eigenes Konto zum Schreiben](dienstkonto.md#ein-eigenes-konto-zum-schreiben).
2. **Ordner und Dateien.** Richten Sie Zustandsordner, Ordner der Tagesschlüssel und Kill-Switches ein wie unter [Schreiben einschalten](stdio.md#schreiben-einschalten), getrennt von denen anderer Einträge.
3. **Richtlinie.** Nennen Sie das Ziel, die Identität und den letzten Tag. `until` ist ein Tag in UTC und liegt höchstens 90 Tage nach dem Start:

   ```yaml
   schema: policy.v1
   interactive:
     targets:
       - target: { kind: calendar, id: 4, name: Redaktionskalender }
         tools: [ct_appointments_create]
         maxPerDay: 3
         standing:
           - identity: stdio:geplante-aufgabe
             until: 2027-03-15
   ```

   `maxPerDay` gilt je Tool. Sobald `targets` einen Eintrag hat, wartet jeder Schreibvorgang auf ein anderes Ziel in der Freigabe-Warteschlange.

4. **Eintrag im Client.** Beenden Sie die App ganz, bevor Sie `claude_desktop_config.json` ändern, und starten Sie sie danach neu:

   ```json
   "ecclium-aufgaben": {
     "command": "/pfad/zu/node",
     "args": ["/pfad/zum/checkout/packages/cli/dist/bin.js", "stdio"],
     "env": {
       "ECCLIUM_CHURCHTOOLS_URL": "https://example.church.tools",
       "ECCLIUM_CHURCHTOOLS_TOKEN_FILE": "/pfad/zur/token-datei-aufgaben",
       "ECCLIUM_READ_ONLY": "false",
       "ECCLIUM_TOOLSETS": "calendars",
       "ECCLIUM_STDIO_SUBJECT": "geplante-aufgabe",
       "ECCLIUM_WRITE_CONFIRMATION": "elicitation-or-queue",
       "ECCLIUM_STATE_DIR": "/pfad/zum/zustandsordner-aufgaben",
       "ECCLIUM_KEYS_DIR": "/pfad/zum/schluesselordner-aufgaben",
       "ECCLIUM_POLICY_FILE": "/pfad/zur/richtlinie-aufgaben.yaml",
       "ECCLIUM_TIME_ZONE": "Europe/Zurich"
     }
   }
   ```

   - `ECCLIUM_STDIO_SUBJECT` ist der Teil nach `stdio:` in der Richtlinie. Verwenden Sie es in keinem anderen Eintrag.
   - `elicitation-or-queue` ist wichtig: Mit der Voreinstellung `echo-allowed` könnte sich das Modell Schreibvorgänge ohne Dauerfreigabe mit `ct_write_confirm` selbst bestätigen, wenn die App dieses Tool ohne Nachfrage ausführt.
   - Für das Wiki setzen Sie `ECCLIUM_TOOLSETS` auf `wiki` und ergänzen `ECCLIUM_MARKER_KEY_FILE` und in der Richtlinie `interactive.inquiriesTo`.

5. **Prüfen.** Rufen Sie `ecclium config check` und `ecclium doctor` mit denselben Variablen auf. Beide nennen die Dauerfreigabe mit ihrem letzten Tag, `doctor` auch Rechte des Kontos, die über die Ziele hinausgehen. Rechte, die laut `doctor` fehlen, geben Sie dem Konto nur, wenn die Aufgabe das Tool dazu braucht: Das Toolset `calendars` enthält etwa auch Tools für Ressourcen und Buchungen.
6. **Aufgabe anlegen.** Legen Sie die geplante Aufgabe im Code-Tab an. Schreiben Sie in ihren Auftrag, welchen Server und welches Tool sie verwendet, das Ziel mit Kennung und Namen, und dass sie einen abgelehnten Aufruf nicht wiederholt.
7. **Erster Lauf.** Starten Sie die Aufgabe einmal von Hand und bleiben Sie dabei. Fragt die App, ob ein Tool von Ecclium laufen darf, erlauben Sie nur die Tools, die die Aufgabe braucht. Die Dauerfreigabe ersetzt diese Frage der App nicht: Ohne Ihre Antwort wartet die Aufgabe.

## Kontrollieren und anhalten

- **Nachsehen:** `ecclium audit show` zählt in einer eigenen Zeile, was per Dauerfreigabe geschrieben wurde. Jede Zeile dieser Schreibvorgänge im Audit hat `confirmation: standing`.
- **Zurücknehmen:** `ecclium undo` mit der Kennung des Schreibvorgangs, wie unter [Rücknahme](stdio.md#rücknahme).
- **Sofort anhalten:** Eine leere Datei `writes-off-standing` im Ordner der Kill-Switches hält alle Dauerfreigaben ohne Neustart an. Ecclium verlangt dann wieder eine Bestätigung, in diesem Eintrag also über die Freigabe-Warteschlange. `writes-off` hält jedes Schreiben an.
- **Verlängern oder beenden:** Setzen Sie `until` neu, oder entfernen Sie `standing`, und starten Sie die App neu. Nach dem letzten Tag wartet jeder Schreibvorgang der Aufgabe in der Freigabe-Warteschlange, bis Sie ihn mit `ecclium queue` freigeben oder abweisen.

## Über HTTP

Über HTTP nennen Sie als Identität `bearer:<Name>` des Tokens oder `oauth:<Subjekt>` der Person. Ein Connector in claude.ai meldet die Person an, nicht die Aufgabe: Eine Dauerfreigabe für `oauth:` gilt darum auch, wenn diese Person selbst im Chat schreibt, und jeder Start warnt davor. Wer das trennen will, betreibt für Aufgaben einen zweiten Server mit eigener Adresse und eigenem Dienstkonto.

## Wenn nichts geschrieben wird

- **Der Schreibvorgang wartet in der Freigabe-Warteschlange:** Die Freigabe ist abgelaufen oder angehalten, Identität, Tool oder Ziel stimmen nicht mit der Richtlinie überein, das Ziel heisst in ChurchTools anders, die Tagesgrenze ist erreicht, oder die Änderung hat über 120 Zeilen oder 12'000 Zeichen.
- **Die Dauerfreigaben wirken nicht:** Mit `ECCLIUM_WRITE_CONFIRMATION=queue` oder `ECCLIUM_SNAPSHOTS=off` ruhen sie, und der Start sagt es.
- **Ecclium startet nicht:** Ein Eintrag mit `standing` nennt ein anderes Ziel als eine einzelne Seite oder einen Kalender, ein weiteres Tool, oder ein `until` in mehr als 90 Tagen.
