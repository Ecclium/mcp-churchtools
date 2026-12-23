# ADR 0084: Neue Termine aus Routinen, ergänzt ADR 0029, ADR 0032 und ADR 0071

- Status: Vorgeschlagen
- Datum: 23.12.2026
- Fällt vor: Phase 8
- Ergänzt: [ADR 0029](0029-write-guard.md), [ADR 0032](0032-richtlinie-und-pruefcode.md), [ADR 0036](0036-runner-container-vertrag.md), [ADR 0071](0071-grenze-zwischen-kern-und-pro.md), [ADR 0072](0072-schreibende-anfragen.md)

## Kontext

Eine Routine schreibt bisher nur einen Abschnitt ins Wiki. Viele wiederkehrende Aufgaben einer Gemeinde sind aber Termine, etwa jeden Monat der Redaktionsschluss des Gemeindebriefs. Wer sie im Gespräch anlegt, bestätigt jeden einzeln. Der Betreiber will eine solche Aufgabe einmal freigeben und danach laufen lassen.

Eine Freigabe für alle Zukunft trägt drei Risiken: Ein Text aus fremden Daten steht unbesehen in einem Kalender, ein zweiter Lauf legt denselben Termin noch einmal an, und eine vergessene Freigabe gilt weiter, wenn sie niemand mehr braucht.

Die Schutzstufen dafür gibt es schon: Richtlinie mit Zielen und Grenzen, Beweis der Bestätigung, Kill-Switches, Snapshot, Lesen danach und Audit ([ADR 0029](0029-write-guard.md), [ADR 0032](0032-richtlinie-und-pruefcode.md)).

## Optionen

1. **Nur anlegen, Texte allein aus der Routine:** Was im Kalender steht, hat der Betreiber selbst geschrieben und mit der Routine freigegeben.
2. **Texte aus dem Modell oder aus gelesenen Daten:** Das öffnet einem fremden Text den Weg in einen Kalender, den womöglich alle sehen.
3. **Auch bestehende Termine ändern:** Ein Lauf könnte die Arbeit eines Menschen überschreiben, und ein Ändern kann Verknüpftes verschieben ([ADR 0072](0072-schreibende-anfragen.md)).

Gegen doppelte Termine:

1. **Prüfcode in der Beschreibung,** wie im Wiki: Jeder, der den Termin sieht, liest eine technische Zeile. [ADR 0032](0032-richtlinie-und-pruefcode.md) schliesst sie für Termine aus.
2. **Ein eigenes Gedächtnis auf der Festplatte:** ein weiterer Zustand, der mit ChurchTools auseinanderlaufen kann.
3. **Der Vergleich von Titel, Beginn und Ende,** den der Write-Guard für jeden neuen Termin schon macht.

## Entscheid

Gewählt sind neue Termine mit Texten allein aus der Routine und der Vergleich von Titel, Beginn und Ende.

- **Was ein Lauf schreiben darf:** einen Abschnitt im Wiki oder einen neuen einzelnen Termin mit Beginn und Ende, mit `ct_appointments_create`. Ändern und Löschen eines Termins, Buchungsanfragen, Gruppen, Dienstanfragen und die Escape Hatch weist der Write-Guard für einen Lauf ab, bevor er etwas liest.
- **Freigabe:** ein Eintrag der Routine in `unattended` mit dem Ziel `calendar`, wie bei einer Seite mit `maxPerRun` und `maxPerDay`. Ohne Eintrag schreibt kein Lauf in einen Kalender.
- **Ende der Freigabe:** Ein Eintrag kann mit `until` den letzten UTC-Tag nennen, höchstens 366 Tage nach dem Tag des Starts. Danach läuft die Routine weiter, und der Schreibvorgang geht mit dem Grund `entry_expired` in die Freigabe-Warteschlange. Das Feld gilt für jedes Ziel und ist freiwillig. Eine Richtlinie ohne `until` behält ihren Hash. Ohne lesbare Uhr gilt ein Eintrag mit `until` als abgelaufen. Ein Tag in der Vergangenheit verhindert den Start nicht, sonst hielte eine abgelaufene Freigabe alle anderen Routinen an.
- **Kontaktangaben:** Titel und Beschreibung dürfen nur Kontaktangaben aus `interactive.contacts` enthalten. Die Ausnahme für Kontaktangaben aus den gelesenen Daten gilt nur für einen Abschnitt im Wiki ([ADR 0030](0030-contentpolicy.md)).
- **Wiederholung:** Steht im Kalender ein Termin mit gleichem Titel, Beginn und Ende, endet der Schreibvorgang in `skipped`. Der Termin trägt keine Kennzeichnung.
- **Rechte des Kontos:** Darf das Konto eines Laufs in Kalender schreiben, die kein Eintrag seines Alias nennt, geht jeder Schreibvorgang des Laufs in die Warteschlange, wie bei den Kategorien des Wikis. `ecclium doctor` vergleicht die Kalender auch für das Konto eines Servers, sobald der interaktive Teil Ziele nennt. Ein abgelaufener Eintrag zählt beim Vergleich weiter mit, damit der Ablauf als Grund erscheint und nicht ein zu weites Recht.
- **Dauer beim Stoppen:** Der Name des Kalenders für die Richtlinie kommt aus der Lesung, die der Plan ohnehin macht. Ein Termin braucht so sieben Anfragen, gleich viele wie der längste Schreibvorgang im Wiki, und die Frist beim Stoppen aus [ADR 0036](0036-runner-container-vertrag.md) bleibt. Eine Suche davor gibt es nicht, der Schreibvorgang beginnt sofort.
- **Rücknahme:** Jeder Termin eines Laufs hat einen Snapshot. `ecclium undo` löscht ihn, solange ihn niemand geändert hat.

## Konsequenzen

- Der Betreiber sieht die Texte eines Termins, bevor er ihn freigibt, und kein Modell und kein fremder Text ändert sie danach.
- Wer `until` setzt, verlängert die Freigabe bewusst oder findet die Termine in der Warteschlange.
- Ein Konto, das für Routinen in Kalender schreibt, braucht `edit category` nur für die Kalender seiner Einträge.
- Ein Server, dessen interaktiver Teil Ziele, aber keinen Kalender nennt, bekommt in `ecclium doctor` neu einen Befund, wenn sein Konto Kalender bearbeiten darf.
- **Restrisiken:**
  - Verschiebt, benennt oder löscht jemand den Termin und startet danach jemand die Routine für dieselbe Periode von Hand, legt sie ihn ein zweites Mal an. Nach Zeitplan läuft eine erledigte Periode nicht noch einmal ([ADR 0034](0034-zeitplan-semantik.md)).
  - Hat der Kalender um den Termin mehr als 50 Einträge, schreibt Ecclium nicht, weil es einen gleichen Termin nicht ausschliessen kann ([ADR 0029](0029-write-guard.md)).
  - Steht ein öffentlicher Kalender in der Richtlinie, sehen den Termin sofort auch Menschen ohne Anmeldung.

## Umsetzung

- **Kern, seit dem 23.12.2026:** Der Write-Guard, die Richtlinie und die Pipeline lassen einen neuen Termin für einen Lauf zu (`packages/core/src/write/guard.ts`, `packages/core/src/policy/engine.ts`, `packages/core/src/pipeline/pipeline.ts`). Tests belegen Anlegen, Wiederholung, Ablauf, zu weite Rechte, einen umbenannten Kalender, die gesperrten Vorhaben und die Zahl der Anfragen.
- **Runner, seit dem 23.12.2026:** Das Ziel `calendar` in `routine.v1` nimmt genau `ct_appointments_create`, den Namen des Kalenders und den Termin mit Titel, Tag, Beginn, Ende und freiwilliger Beschreibung. `inputs`, `generate`, `checks` und `template` weist der Lader daneben ab. Der Termin entsteht in `packages/workflows/src/run/appointment.ts`:
  - **Tag ab Beginn der Periode:** Der Vergleich von Titel, Beginn und Ende erkennt eine Wiederholung nur, wenn jeder Lauf einer Periode denselben Termin ergibt. Der Tag zählt deshalb ab dem ersten Tag der Periode und nicht ab der Auslösung.
  - **Ortszeit:** Beginn und Ende gelten in der Zone aus `ECCLIUM_TIME_ZONE` und werden für den Tag des Termins in UTC gerechnet, ohne neue Abhängigkeit (`packages/core/src/schedule/local.ts`). Eine doppelte Stunde gilt beim ersten Mal, eine ausgelassene rückt um die Lücke vor, und der Termin behält seine Dauer.
  - **Platzhalter:** nur `{{period}}` und `{{month}}`, Monat und Jahr des Termins aus einer festen Liste. Namen aus den Sprachdaten der Laufzeit könnten sich mit einer Version von Node.js ändern, und die Wiederholung erkennte den Titel nicht mehr.
  - **Vergangenes:** Ein Termin, der schon geendet hat, beendet den Lauf mit `run_appointment_past`. Eine Vorschau zeigt ihn und sagt das dazu.
  - **Betrieb:** `ecclium policy init --routine` schlägt den Eintrag für den Kalender vor und nennt einen öffentlichen Kalender. `ecclium doctor --runner` meldet jeden Eintrag nach seinem letzten Tag als Befund. Mit `ECCLIUM_READ_ONLY=true` oder `ECCLIUM_SNAPSHOTS=off` startet ein Runner mit einer solchen Routine nicht, wie bei einer Seite im Wiki.
- **Beispiel, seit dem 23.12.2026:** `routines/redaktionsschluss-gemeindebrief.yaml`, ein Termin je Monat in einem internen Kalender.
- **Offen:** ein Lauf an der Testinstanz. Buchungsanfragen sind nicht Teil dieses Entscheids, solange nicht geprüft ist, ob eine Ressource sie von selbst genehmigt ([ADR 0072](0072-schreibende-anfragen.md)).
