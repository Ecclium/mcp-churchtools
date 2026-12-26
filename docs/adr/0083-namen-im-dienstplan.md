# ADR 0083: Namen im Dienstplan nur von sichtbaren Personen, ergänzt ADR 0055, ADR 0064 und ADR 0067

- Status: Angenommen am 22.12.2026
- Datum: 22.12.2026
- Fällt vor: Phase 8

## Kontext

`ct_services_get_assignments` liest die Einteilungen eines Events mit `GET /api/events/{eventId}` und nennt je Einteilung die Person ([ADR 0064](0064-leserechte-und-felder-der-lese-tools.md)). ChurchTools prüft dabei nur das Recht auf das Event und auf die Dienstgruppe, nicht das auf die Person: Am 12.12.2026 nannte es an der Testinstanz eine Person aus einem Bereich, den das Dienstkonto nicht sehen darf, mit Kennung, Vor- und Nachname, sobald sie in einen sichtbaren Dienst eingeteilt war. Kein anderes der geprüften festen Tools zeigte sie. `GET /api/persons` lässt eine solche Person ohne Fehler weg (F24, F29).

Wer einem Dienstkonto nur einen Bereich gibt, erwartet, dass Ecclium nur Personen dieses Bereichs nennt. Eine Gemeinde, deren Dienstplan intern ohnehin alle Namen zeigt, will dagegen womöglich den ganzen Plan.

Der Maintainer hat am 22.12.2026 entschieden: Das Verhalten wird eine Einstellung. Voreingestellt ist die enge Fassung, der Betreiber kann die weite erlauben.

## Optionen

1. **Nur dokumentieren:** Die Rechte des Dienstkontos wären dann im Dienstplan keine Grenze, ohne dass ein Betreiber es merkt.
2. **Das Recht `churchdb: view alldata` des Kontos prüfen:** Das Recht gilt je Bereich, und die Einteilung nennt den Bereich der Person nicht. Alle Namen oder keiner wäre zu grob.
3. **ChurchTools fragen, welche der eingeteilten Personen das Konto sieht:** eine Anfrage mehr je Seite, dafür entscheidet ChurchTools selbst.
4. **Jede Person einzeln lesen:** bis zu 25 Anfragen je Seite für dieselbe Auskunft.

## Entscheid

Gewählt ist die dritte Option, mit einer Einstellung.

- **Einstellung:** `ECCLIUM_ASSIGNMENT_NAMES` mit `visible-persons` (Voreinstellung) und `all`, für Server und Runner je für sich. Mit `all` warnt jeder Start mit `assignment_names_all`.
- **Prüfung:** Nach Event und Diensten fragt der Client `GET /api/persons` mit `ids[]` nach den Personen der Seite, jede einmal, mit `page=1` und `limit=25`, und liest daraus nur die Kennungen. Eine Einteilung, deren Person fehlt, behält Platz, Dienst und Stand, `assigned` bleibt `true`, und `person` ist `null`. Eine Kennung, nach der niemand gefragt hat, bewirkt nichts.
- **Wann die Anfrage entfällt:** mit `all` und auf einer Seite, auf der niemand genannt werden könnte. Gegen das Lesebudget zählt weiter der Aufruf, nicht die Anfrage.
- **Fehler:** Scheitert die Prüfung oder hat ihre Antwort eine andere Form, endet der Aufruf mit einem Fehler. Ohne Prüfung geht kein Name hinaus.
- **Verborgene Namen:** Ein Dienst mit `hidePersonName` nennt niemanden, auch mit `all`.
- **Rechte:** `ct_services_get_assignments` nennt `churchdb: view alldata` unter seinen Rechten. Es öffnet die Namen je Bereich. Ohne das Recht kommt die Liste trotzdem, nennt aber höchstens das Dienstkonto selbst, weil ChurchTools ihm den eigenen Datensatz immer zeigt. Der Hinweis im Ergebnis nennt das Recht. Mit `all` meldet `ecclium doctor` sein Fehlen nur, wenn ein anderes Tool es braucht.
- **Escape Hatch:** Die Maske aus [ADR 0067](0067-generischer-lesezugriff.md) ersetzt in der Voreinstellung die Felder `eventServices` und `responsible` ganz durch `[masked]`, bei jeder Stufe der Maskierung, auch `off`. Sie kennt die Form der Antwort nicht und kann einzelne Personen darin nicht prüfen. Mit `all` bleiben beide Felder.

## Konsequenzen

- Eine bestehende Installation, deren Konto `view alldata` nicht hat, nennt nach dem Update im Dienstplan niemanden mehr, auch nicht in der Routine `dienstplan-report` und im Prompt `dienstplan_wochenende`. Der Betreiber gibt dem Konto das Recht für die gewünschten Bereiche oder setzt `all`.
- Das Recht gilt für Routinen, die Einteilungen lesen, nicht mehr als zu weit ([ADR 0032](0032-richtlinie-und-pruefcode.md)).
- **Restrisiken:**
  - Die Listen möglicher Personen eines Dienstes in der Escape Hatch (`/events/…/candidates`) bleiben offen. Sie sind `special` und nur mit dem Toolset `api` erreichbar.
  - Namen, die jemand in den Titel oder die Notiz eines Events schreibt, prüft niemand gegen die Rechte.
  - Zwischen dem Lesen des Events und der Prüfung kann sich ein Recht ändern.
- **Belegt am 26.12.2026** an der Testinstanz, mit zwei sichtbaren und einer nicht sichtbaren Person in Diensten, die Namen zeigen: Die Voreinstellung nannte genau die zwei sichtbaren, `all` alle drei, und die Escape Hatch verbarg `eventServices` nur in der Voreinstellung. `GET /api/persons` nimmt also mehrere `ids[]` zugleich an.
- **Nicht belegt:** die Antwort von `GET /api/persons` bei archivierten Personen. Fehlt eine Person deshalb zu Unrecht, nennt der Dienstplan einen Namen zu wenig, nicht einen zu viel.
