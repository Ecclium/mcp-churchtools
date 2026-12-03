# Messung unter Last

Dieses Skript misst, ob der Server über HTTP seine Event-Loop zu lange anhält, wenn viele Clients gleichzeitig Tools aufrufen. Audit-Datei, Zähler des Lesebudgets und die Datei der Tokens liest und schreibt der Server synchron. Was daraus unter Last folgt, regelt [ADR 0073](../../docs/adr/0073-betrieb-ueber-http.md) im Abschnitt «Synchrone Zugriffe auf Dateien», die Zahlen stehen dort unter «Umsetzung». Das Skript läuft nicht in CI, weil es einen Port bindet und über eine Minute braucht.

## Aufruf

```sh
pnpm build
node scripts/bench/http-load.mts > messung.json
```

Optionen, alle als ganze Zahl:

| Option           | Voreinstellung | Bedeutung                                                      |
| ---------------- | -------------- | -------------------------------------------------------------- |
| `--clients`      | 20             | Clients, jeder mit eigenem Token                               |
| `--takt`         | 30             | Dauer der Phase `takt` in Sekunden                             |
| `--grenze`       | 30             | Dauer der Phase `grenze` in Sekunden                           |
| `--aufrufe`      | 100            | Aufrufe je Client in der Phase `dauerlast`                     |
| `--verzoegerung` | 100            | Wartezeit des Stellvertreters für ChurchTools in Millisekunden |

## Was es tut

Das Skript startet `ecclium serve-http` aus dem gebauten Paket in seinem eigenen Hauptthread. ChurchTools vertritt das Double aus `testkit`, das jede Anfrage nach der Wartezeit beantwortet und keine Verbindung öffnet. Der Server bindet wirklich, an `127.0.0.1` mit einem Port vom System, und schreibt in eine echte Audit-Datei und einen echten Zustandsordner in einem temporären Ordner, den das Skript am Ende löscht. Seine Logzeilen gehen in eine Datei in diesem Ordner, so wie der Server auf stderr schreibt.

Die Clients laufen in einem eigenen Worker-Thread, damit das Histogramm von `perf_hooks` nur die Event-Loop des Servers sieht. Jeder ruft `ct_persons_get` auf, ein Tool mit besonderen Personendaten, so dass jeder Aufruf das Lesebudget zählt und seine Zeile vor dem Ergebnis in der Audit-Datei steht.

| Phase       | Last                           | Zweck                                                                                                         |
| ----------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `ruhe`      | 5 Sekunden ohne Client         | Vergleich: was das Histogramm in Ruhe zeigt                                                                   |
| `takt`      | jeder Client alle 3 Sekunden   | Aufrufe mit Ergebnis, unter der Drosselung zu ChurchTools                                                     |
| `grenze`    | jeder Client alle 0,5 Sekunden | so viel, wie ein Token mit der Voreinstellung von 120 Anfragen je Minute senden darf; diese Phase entscheidet |
| `dauerlast` | jeder Client ohne Pause        | Reserve; mit den Voreinstellungen nicht möglich                                                               |

Für den Lauf hebt das Skript das Rate-Limit auf 10'000 Anfragen je Minute, was nur `dauerlast` nutzt, die Drosselung zu ChurchTools auf 500 Anfragen je Minute und das Lesebudget auf 1'000 Aufrufe am Tag. Alle Phasen zählen zusammen gegen dieses Budget je Token; mit den Voreinstellungen sind es 170 Aufrufe je Client. Wer `--takt`, `--grenze` oder `--aufrufe` so hebt, dass ein Client mehr als 1'000 Aufrufe macht, misst danach Abweisungen durch das Budget. Über der Drosselung enden Aufrufe mit `rate_limited`, nachdem der Server das Lesebudget gezählt und die Zeile ins Audit geschrieben hat.

Gemessen werden je Phase die Verzögerung der Event-Loop (50. und 99. Perzentil, Maximum, mit einer Auflösung von 10 Millisekunden, die jeder Wert enthält), ihre Auslastung, die Dauer jedes Aufrufs beim Client, die Dauer laut Audit und die Ergebnisse laut `/metrics`. Danach prüft das Skript die Ketten der Audit-Dateien gegen die Anker im Log, ob der Zähler des Lesebudgets jeden Aufruf zählte und ob die Zähler von `/metrics` zu den Antworten passen.

Die Ausgabe ist JSON mit deutschen Schlüsseln, ohne Token, Pfad und Host. Das Skript endet mit 0, wenn das 99. Perzentil in `grenze` höchstens 100 Millisekunden beträgt und jede Prüfung hält, mit 1 sonst, mit 64 bei falschen Optionen und mit 70, wenn der Bau fehlt oder der Lauf scheitert.

## Grenzen der Zahlen

- Der Stellvertreter antwortet ohne TLS und ohne Netz. ChurchTools antwortet langsamer, und TLS kostet Rechenzeit in derselben Event-Loop.
- macOS wartet bei `fsync` nicht, bis das Gerät die Daten hält; das täte erst `F_FULLFSYNC`. Zahlen unter Linux sagen deshalb mehr. Auch eine virtuelle Maschine schreibt auf eine virtuelle Platte.
- Die Zahlen gelten für den Rechner, auf dem sie entstanden. Die Ausgabe nennt Node.js, Plattform, Zahl der Kerne und den Typ des Dateisystems des Zustandsordners.
- Alle Daten sind synthetisch: Die Tokens entstehen beim Lauf, der Stellvertreter antwortet mit erfundenen Namen.
