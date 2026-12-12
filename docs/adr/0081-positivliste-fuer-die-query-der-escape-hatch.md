# ADR 0081: Positivliste für die Parameter der Query der Escape Hatch, ergänzt ADR 0067

- Status: Vorgeschlagen
- Datum: 12.12.2026
- Fällt vor: Phase 8

## Kontext

Die Escape Hatch liest nur Operationen, die von Hand eingestuft und erlaubt sind ([ADR 0067](0067-generischer-lesezugriff.md)). Die Einstufung sieht die Operation an, nicht die Parameter ihrer Query. Bisher sendete der Kern jeden Parameter, den das OpenAPI-Dokument deklariert und dessen Art er sicher füllen kann. Zurückhalten liessen sich einzelne Parameter nur über eine Liste je Operation, und die führte nur `GET /api/persons` mit den beiden Filtern nach dem Geburtstag.

Geprüft am 12.12.2026 an den Fakten des OpenAPI-Dokuments (ChurchTools 3.138):

- Die 114 erlaubten Operationen deklarieren zusammen 249 Parameter der Query.
- Einige davon filtern oder sortieren nach Feldern, die die Maske verbirgt, oder wählen Felder einer Person für die Antwort, etwa `personFields[]` und `orderFields[]` an der Liste der Mitglieder einer Gruppe.
- Werte von `include[]` an erlaubten Operationen holen Daten aus Bereichen, deren eigene Operationen ausgeschlossen sind, etwa Einladungen zu Terminen (`meetingRequests`), Zahlen zu Beiträgen (`publicPostsStatistic`) und Tags. `GET /api/events` nimmt `include` als freien Text.
- Mit jedem `pnpm docs:refresh` können Parameter und Werte dazukommen. Eine Liste der zurückgehaltenen Parameter lässt sie ungeprüft durch.

## Optionen

1. **Die Liste der zurückgehaltenen Parameter erweitern.** Klein, aber jeder neue Parameter und jeder neue Wert eines Zusatzes geht hinaus, bis jemand ihn bemerkt.
2. **Positivliste je Operation:** Eine Tabelle von Hand entscheidet über jeden Parameter der Query und bei Zusätzen über jeden Wert. Was sie nicht nennt, sendet der Kern nie.
3. **Ganze Operationen ausschliessen,** sobald ein Parameter Probleme macht. Das nähme die Liste der Mitglieder und alle Termine aus der Escape Hatch.

## Entscheid

Gewählt ist die zweite Option.

- **Tabelle:** `sentQuery` in `packages/core/src/churchtools/catalog/classification.ts` nennt für jede erlaubte Operation jeden Parameter der Query mit `true` (wird gesendet) oder `false` (wird nie gesendet). Ein Parameter, dessen Name mit `include` beginnt und dessen Art `enum` ist, wird Wert für Wert entschieden.
- **Laufzeit:** Ein Parameter ohne Entscheid gilt als zurückgehalten. Er bleibt deklariert, eine Anfrage damit endet mit der Meldung, dass Ecclium ihn nicht sendet. Zurückgehaltene Werte fallen aus der Liste der Werte, so dass weder die Prüfung einer Anfrage noch `ct_api_search_actions` sie kennt. Ein Entscheid für einen Parameter oder Wert, den das Dokument nicht deklariert, und ein zurückgehaltener Pflichtparameter machen die Operation unlesbar, wie ein falscher Eintrag der Tabelle der IDs.
- **Test:** Ein Test wird rot, solange ein Parameter der Query einer erlaubten Operation oder ein Wert eines Zusatzes keinen Entscheid hat. Ein neuer Parameter aus den Fakten wartet so auf einen Entscheid, bevor er gesendet wird.
- **Was zurückgehalten wird:**
  - Filter und Sortierungen, deren Name ein Feld nennt, das die Maske verbirgt: E-Mail, Telefon, Geburtsdatum und Geheimnisse. Ein Test prüft das über alle Operationen.
  - Parameter, die Felder einer Person für die Antwort wählen oder nach ihnen sortieren.
  - Werte von Zusätzen, die in einen ausgeschlossenen Bereich führen (Kommunikation zwischen Personen, übergreifende Stammdaten) oder Personen an eine Operation mit der Sensitivität `none` hängen, und das Durchschnittsalter einer Gruppe.
  - Zusätze als freier Text.

## Konsequenzen

- Was die Escape Hatch liest, bestimmt jetzt die Operation mit ihren Parametern. Die Sensitivität einer Operation gilt damit auch für das, was ihre Zusätze holen.
- Jeder neue Parameter des Dokuments braucht einen Eintrag von Hand. Das ist gewollt: Der Test macht die Entscheidung sichtbar, statt sie zu überspringen.
- Einige Abfragen gehen über die Escape Hatch nicht mehr, etwa die Felder einer Person in der Liste der Mitglieder oder die Einteilungen eines Events über `include`. Die festen Lese-Tools bleiben dafür.
- Die Maske bleibt die zweite Linie: Sie verbirgt nach Feldname und Form, und ein Feld, das sie nicht kennt, geht hinaus. Neu verbirgt sie `age` ganz, weil Alter und Jahr zusammen verraten, ob ein Geburtstag schon war.
- Welche Felder ChurchTools unter einem Zusatz liefert, prüft keine Probe. Zurückgehaltene Zusätze werden deshalb nicht gesendet, statt maskiert.

## Umsetzung

- Tabelle und Typen: `packages/core/src/churchtools/catalog/classification.ts` und `types.ts`.
- Prüfung beim Nachschlagen: `lookupOperation` in `packages/core/src/churchtools/catalog/catalog.ts`.
- Tests: `catalog.test.ts` (Laufzeit) und `classification.test.ts` (Vollständigkeit, Namen maskierter Felder, Felder einer Person, Werte der Zusätze).
