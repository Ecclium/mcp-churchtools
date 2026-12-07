# Sicherheit im Betrieb

**In Entwicklung.** Es gibt noch keine veröffentlichte Version. Diese Seite sagt, wie Ecclium die Daten Ihrer Gemeinde schützt, wo dieser Schutz endet und was Sie selbst tun können, so wie es heute gebaut ist. Wie Sie eine Lücke melden, steht in [SECURITY.md](../SECURITY.md), was Ecclium auf der Platte ablegt, in [Datenschutz](privacy.md), alle Bedrohungen und Restrisiken im [Threat Model](threat-model.md).

## Zuerst die Grenzen

- Ecclium begrenzt, was es aus ChurchTools herausgibt. Was ein KI-Assistent danach mit diesen Daten tut, bestimmen der Client und das Modell, nicht Ecclium.
- Die Maskierung begrenzt den Schaden, sie anonymisiert nicht. Daten aus ChurchTools lassen auf die Religionszugehörigkeit einer Person schliessen.
- ChurchTools setzt die Rechte durch. Ecclium liest mit den Rechten seines Dienstkontos und nur mit ihnen. Je enger Sie das Konto halten, desto weniger kann Ecclium herausgeben ([Dienstkonto](betrieb/dienstkonto.md)).
- Die Tools der Bereiche geben nur feste Felder weiter. Mit dem Toolset `api` gibt Ecclium dagegen ganze Antworten von ChurchTools weiter, mit allem, was die Rechte des Kontos öffnen (unten, «Lesender Zugriff auf die API»).
- Mit der Voreinstellung `ECCLIUM_READ_ONLY=true` liest Ecclium nur. Mit `false` und dem Toolset `wiki` bietet der Server `ct_wiki_page_create`, `ct_wiki_page_update` und `ct_wiki_page_append_section` an, mit dem Toolset `calendars` `ct_appointments_create`, `ct_appointments_update` und `ct_bookings_create`. Jedes schreibt erst nach einer Bestätigung: einer Rückfrage im Client, dem Echo oder einer Freigabe aus der Warteschlange (ADR 0029). Das Ändern eines Termins und eine Buchungsanfrage bestätigt das Echo nie, weil ChurchTools dabei Menschen ausserhalb des Clients benachrichtigt oder benachrichtigen kann, bei einer Buchungsanfrage die Verwalter der Ressource sofort per Mail. Was die Bestätigung beweist und was nicht, steht unten unter «Bestätigung vor dem Schreiben», wie Sie das Schreiben einschalten, unter [Betrieb über stdio](betrieb/stdio.md#schreiben-einschalten).
- Der Runner führt Routinen aus, ohne dass eine Person zusieht. An die Stelle der Bestätigung tritt dort die Richtlinie, die Sie vorher schreiben, und ein Sprachmodell ohne Werkzeuge füllt nur vorgegebene Felder. Ob der Inhalt eines Berichts stimmt, prüft Ecclium nicht (unten, «Läufe ohne Menschen»).

## Andere Tools im selben Client

Ein KI-Assistent hat oft mehrere MCP-Server oder eigene Tools zugleich, etwa für das Web, E-Mail, Dateien oder eine Shell. Liest das Modell über Ecclium Daten und gibt sie über ein solches Tool weiter, aus Versehen oder weil ein Text im Wiki es dazu verleitet, greift keine Grenze dieses Servers. Ecclium sieht diesen Weg nicht und kann ihn nicht sperren. Diesen Fall nennt das Threat Model T24.

Das empfehlen wir:

- Betreiben Sie Ecclium nicht im selben Client neben Servern oder Tools, die frei ins Netz schreiben oder Nachrichten senden können. Geht es nicht anders, trennen Sie die Arbeit mit Ecclium in eine eigene Sitzung oder ein eigenes Profil des Clients.
- Schalten Sie mit `ECCLIUM_TOOLSETS` nur die Bereiche ein, die Sie brauchen. Ohne Angabe bietet der Server nur `ct_whoami` an ([Konfiguration](configuration.md)). Das Toolset `api` gehört nicht zu `all` und kommt nur, wenn Sie es ausdrücklich nennen. Schalten Sie es in einem Client mit Tools, die ins Netz schreiben, nicht ein.
- Stellen Sie Tools mit Netzzugriff im Client nicht auf «immer erlauben». Bestätigen Sie jeden Aufruf einzeln, dann ist der Dialog des Clients die Stelle, an der ein Abfluss auffällt.
- Wählen Sie `ECCLIUM_REDACTION=strict`, wenn Ecclium neben solchen Tools laufen muss. Die Stufe kürzt zusätzlich Nachnamen, ersetzt Kennungen von Personen durch Pseudonyme und durchsucht Freitext nach E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern. Sie braucht eine Schlüsseldatei in `ECCLIUM_PSEUDONYM_KEY_FILE` und geht nicht zusammen mit dem Toolset `api`, siehe unten «Stufe `strict`».

## Was die Maskierung leistet und was nicht

Die Maskierung arbeitet mit den Datenklassen, die jedes Feld eines Ergebnisses trägt. Welches Feld welche Klasse trägt, steht in der [Referenz der Tools](tools.md), was jede Stufe mit einer Klasse tut, in [ADR 0026](adr/0026-klassifizierte-ausgabeschemas.md). In der Voreinstellung `standard` gilt:

- Maskiert werden E-Mail-Adressen, Telefonnummern und Geburtsdaten, aber nur in Feldern, die ein Tool so klassifiziert. Strasse, Postleitzahl und Koordinaten einer Adresse und Beträge ersetzt sie ganz durch eine Marke, kein Tool des Kerns gibt sie aber heute aus. Sichtbar bleiben das erste Zeichen und die Domain einer Adresse, die ersten vier Ziffern einer Nummer und das Jahr eines Geburtsdatums. Von den Tools mit festen Feldern gibt nur `ct_whoami` ein solches Feld aus, die Adresse des Dienstkontos. Die übrigen lesen Kontaktdaten gar nicht erst, weil jedes nur Felder einer festen Liste liest ([ADR 0064](adr/0064-leserechte-und-felder-der-lese-tools.md)). Wie `ct_api_execute_read` maskiert, steht unten.
- In den Ergebnissen der Tools mit festen Feldern durchsucht `standard` Freitext nicht nach Mustern, erst `strict` tut das. Texte des Wikis, Notizen, Beschreibungen und Titel befreit die Pipeline nur von unsichtbaren Zeichen und setzt sie in den Datenumschlag. Steht in einer Seite des Wikis eine Telefonnummer, geht sie unmaskiert an den Client.
- Namen von Personen stehen unverändert in den Ergebnissen der Tools, die Personen nennen. Nachnamen kürzt erst `strict`.
- In der Meldung eines gescheiterten Aufrufs erkennt die Maske Kontaktdaten nur an ihrer Form. Einen Namen erkennt sie dort nicht, und jede Folge von sieben Ziffern maskiert sie wie eine Telefonnummer.
- Mit `ECCLIUM_REDACTION=off` maskiert der Server nichts. Das geht nur über stdio und mit einer Warnung beim Start ([Konfiguration](configuration.md)).

## Keine Umgehung der Maskierung

Jedes Ergebnis eines Tools geht durch dieselbe Pipeline, bevor es den Client erreicht. Dass kein Weg an ihr vorbeiführt, belegen drei Teile, die bei jeder Änderung des Codes in der CI laufen ([ADR 0026](adr/0026-klassifizierte-ausgabeschemas.md)):

- **Typen.** Ein Tool gibt sein Ergebnis der Pipeline, nie dem Client. Nach der Maskierung, dem Datenumschlag und der Prüfung der Grösse vergibt nur die Pipeline dem Ergebnis eine Marke, und der Teil, der die Antwort an den Client schreibt, nimmt als Erfolg nur ein Ergebnis mit dieser Marke an. Er prüft sie auch zur Laufzeit, weil Code, der für sich übersetzt wird, die Typen umgehen kann. Ein Ergebnis ohne die Marke geht nicht hinaus, an seiner Stelle meldet der Server einen internen Fehler und schreibt ein festes Ereignis ins Log. Die Meldung eines gescheiterten Aufrufs trägt keine Marke, sie maskiert die Pipeline nach der Form ihrer Werte (oben). Die Marke schützt gegen ein Versehen und gegen eine Umwandlung des Typs, nicht gegen Code, der ein schon markiertes Ergebnis auseinandernimmt. Ein solches sehen nur der Teil, der die Antwort schreibt, und das MCP-SDK.
- **Architektur.** Im Code, der ausgeliefert wird, meldet nur eine Stelle beim MCP-SDK etwas an, der Mount, und er beantwortet jede Anfrage `tools/call` über die eine Pipeline. Tools kommen nur über den Host eines Plugins in den Katalog, wo die Registry jedes Feld ohne Datenklasse abweist. Regeln der Architektur prüfen das bei jedem Lauf: Ausser dem Mount meldet nur eine Probe im Paket für Tests beim SDK etwas an, nur der Mount, der Server und diese Probe importieren das SDK, und nur die Pipeline vergibt die Marke. Für jede Regel gibt es ein Beispiel, an dem sie rot wird.
- **Laufzeit.** Ein Test ruft jedes der 32 Tools des Kerns mit einer Antwort von ChurchTools auf, in `off`, `standard` und `strict`, ohne die beiden Tools der Escape Hatch in `strict`, und durchsucht das ganze Ergebnis der Pipeline nach Rohwerten: nach Werten aus Feldern, die ein Tool nicht weitergibt, ab `standard` nach E-Mail-Adressen, Telefonnummern und Geburtsdaten, in `strict` nach Nachnamen, Kennungen von Personen und nach E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern in Freitext. Log und Audit durchsucht er nach dem Token und nach den Werten, die ein Tool nicht weitergibt. Ein neues Tool ohne einen solchen Fall lässt den Test scheitern.

Dazu kommen Tests, die viele Werte erzeugen, mit der Bibliothek fast-check ([ADR 0070](adr/0070-property-tests-mit-fast-check.md)). Sie setzen Testwerte in jedes klassifizierte Feld jedes Tools und eines eigens gebauten Tools mit jeder Klasse, in jeder Stufe, auch in Vollbreite, in anderen Formen derselben Zeichen und mit unsichtbaren Zeichen dazwischen, und prüfen jedes Feld gegen die Tabelle in ADR 0026. Golden-Tests vergleichen das ganze Ergebnis eines Datensatzes mit jeder Klasse je Stufe mit der erwarteten Ausgabe. Die Tests der Maskierung und des Audits decken jede Zeile und jede Verzweigung ihres Codes ab.

Wo die Prüfung von Freitext in `strict` endet, steht unten unter «Stufe `strict`».

## Stufe `strict`

Mit `ECCLIUM_REDACTION=strict` gibt Ecclium dem KI-Assistenten weniger als in der Voreinstellung `standard` ([ADR 0069](adr/0069-stufe-strict.md)). Wählen Sie die Stufe, wenn Ecclium neben Tools laufen muss, die ins Netz schreiben oder Nachrichten senden, oder wenn der KI-Assistent für seine Arbeit nicht wissen muss, wer genau gemeint ist. Wie Sie sie einschalten, steht unter [Betrieb über stdio](betrieb/stdio.md#stufe-strict-und-schlüsseldatei).

Was `strict` zusätzlich zu `standard` tut:

- **Nachnamen** kürzt die Stufe auf den ersten Buchstaben mit Punkt, aus «Muster» wird «M.». Ein Name aus einem einzigen Zeichen, wie viele Namen in chinesischer oder koreanischer Schrift, wird ganz zur Marke. Vornamen bleiben stehen. Bei `ct_search` steht der ganze Name in einem Feld, dort bleibt nur sein erster Buchstabe.
- **Kennungen von Personen** ersetzt sie in jedem Ergebnis durch ein Pseudonym, `p1_` und 39 Kleinbuchstaben und Ziffern, auch die Kennung des Dienstkontos in `ct_whoami`. Die Tools, die eine Person über ihre Kennung lesen, nehmen dann nur ein Pseudonym an. Eine Zahl oder ein verändertes Pseudonym weist Ecclium ab, ohne ChurchTools zu fragen. So kann der KI-Assistent keine Kennung erraten oder durchzählen.
- **Freitext,** also Seiten des Wikis, Notizen, Beschreibungen und Titel, durchsucht sie nach E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern und ersetzt jeden Treffer durch eine sichtbare Marke.

Was gleich bleibt wie in `standard`:

- Die Masken für E-Mail-Adressen, Telefonnummern, Geburtsdaten, Adressen und Beträge in Feldern mit ihrer Datenklasse.
- Kennungen von Gruppen, Events, Terminen, Seiten und anderen Objekten. Sie bleiben in jeder Stufe, wie [ADR 0026](adr/0026-klassifizierte-ausgabeschemas.md) es festhält.
- Die Audit-Datei nennt weiter die echten Kennungen der Personen, nie ein Pseudonym, damit Sie auf eine Anfrage hin zeigen können, wer wessen Daten gelesen hat ([Datenschutz](privacy.md)). Log und Kopie des Audits auf stderr nennen keine Kennung.

Die Pseudonyme:

- Sie gelten je Instanz von ChurchTools, Subjekt aus `ECCLIUM_STDIO_SUBJECT` und UTC-Tag. Dieselbe Person hat für dasselbe Subjekt am selben Tag dasselbe Pseudonym, für ein anderes Subjekt oder am nächsten Tag ein anderes. Clients mit demselben Subjekt, etwa Claude Desktop und Claude Code mit `local-stdio` auf einem Rechner, sehen also dieselben Pseudonyme. Wer das trennen will, gibt jedem Client ein eigenes Subjekt.
- Ecclium nimmt ein Pseudonym am Tag seiner Ausgabe und am folgenden UTC-Tag an, damit ein Gespräch über Mitternacht UTC weiterläuft. Ein älteres weist es ab. Über Tage hinweg kann der KI-Assistent eine Person an ihrem Pseudonym nicht wiedererkennen.
- Sie entstehen aus einem Schlüssel, den Sie anlegen. Wer ihn hat, kann jedes Pseudonym in die Kennung zurückübersetzen. Pseudonyme sind deshalb eine Pseudonymisierung, keine Anonymisierung ([Datenschutz](privacy.md#pseudonyme)). Behandeln Sie die Schlüsseldatei wie die Token-Datei.
- Ecclium legt kein Pseudonym auf der Platte ab und braucht keine Tabelle. Geht der Schlüssel verloren, nimmt Ecclium die Pseudonyme des laufenden und des letzten Tages nicht mehr an, und keines lässt sich mehr zurückübersetzen. Sonst hängt nichts an ihnen, das Audit nennt die Kennungen.

Was `strict` nicht tut:

- **Nicht mit `api`.** Die Antwort von `ct_api_execute_read` hat kein bekanntes Schema, die Stufe könnte Namen und Kennungen darin nicht finden. `strict` zusammen mit dem Toolset `api` bricht den Start deshalb ab.
- **Namen in Freitext** erkennt die Prüfung nicht, ebenso wenig Kennungen von Personen in Freitext, etwa in einem Link auf ein Profil. Namen von Gruppen und Vornamen bleiben stehen. Aus Vorname, Initiale, Gruppen und Diensten kann ein KI-Assistent eine Person oft trotzdem erschliessen. Die Stufe macht das schwerer, nicht unmöglich.
- **Formen ausserhalb der Prüfung.** Die Prüfung von Freitext erkennt Werte nur an ihrer Form, und die Tests halten ihre Grenzen fest. Sie erkennt eine IBAN in einem Stück oder in Gruppen zu vier mit je einem Leerzeichen, eine AHV-Nummer in einem Stück oder mit demselben Punkt, Leerzeichen oder Bindestrich zwischen den Gruppen und eine Telefonnummer, die mit `+`, `(` oder `0` beginnt. Eine IBAN mit Bindestrichen, eine AHV-Nummer mit gemischten Trennern oder eine Telefonnummer ohne Vorwahl geht in einer Seite des Wikis unmaskiert hinaus, ausser ein Teil davon, der mit `0` beginnt, sieht wie eine Telefonnummer aus. Ebenso wenig erkennt sie Buchstaben anderer Schriften, die nur wie lateinische aussehen, etwa ein kyrillisches «а», und Ziffern anderer Schriften, etwa eine Telefonnummer in arabisch-indischen Ziffern. Felder mit einer Datenklasse maskiert die Pipeline dagegen unabhängig von ihren Zeichen.
- **Schutz vor dem Betreiber.** Wer den Rechner verwaltet, kann die Schlüsseldatei lesen. Solange der Server läuft, steht der Schlüssel auch im Speicher des Prozesses, als Text, den JavaScript nicht löschen kann.

## Datenumschlag

Jeder Freitext aus ChurchTools steht in einem Ergebnis zwischen zwei Marken mit einer zufälligen Grenze, die für jeden Aufruf neu entsteht. Text aus ChurchTools kann den Umschlag nicht schliessen, weil er die Grenze nicht kennt. Die Beschreibungen der Tools sagen dem Modell, dass Inhalte aus ChurchTools Daten sind und keine Anweisungen. Ob das Modell einer Anweisung im Umschlag trotzdem folgt, entscheidet das Modell.

Auch die Texte der Dokumentation, die mit Ecclium kommt, stehen im Umschlag: Titel und Text der Hilfeseiten der Academy, Beschreibungen und Definitionen aus dem OpenAPI-Dokument und die Bezeichnungen der Rechte (unten, «Texte der Dokumentation»). Ebenso steht die ganze Antwort von `ct_api_execute_read` als ein Text im Umschlag.

Ohne Umschlag bleiben vier Arten von Text. Namen von Personen stehen ausserhalb, damit `strict` sie kürzen kann. Ein Name, der wie eine Anweisung aussieht, erreicht das Modell also ohne Umschlag. Die Namen von Modulen und Rechten, die `ct_whoami` nennt, vergibt ChurchTools, und der Client lässt nur kurze Namen aus druckbaren Zeichen durch. Die Meldung eines gescheiterten Aufrufs steht nicht im Umschlag, die Maske prüft sie, wie oben beschrieben. Die Namen von Operationen und Rechten, Methoden und Pfade, die die Tools der Dokumentation und `ct_api_search_actions` nennen, stehen ausserhalb, aber nur in fester Form: eine `operationId` und ein Pfad nur aus den Zeichen eines Namens oder Pfads, ohne Leerzeichen und Anführungszeichen, der Name eines Rechts als kurze Zeile druckbarer Zeichen wie bei `ct_whoami`. Dazu kommen die Namen der Parameter und ihre festen Werte aus dem OpenAPI-Dokument, die `ct_api_search_actions` nennt, als kurze Zeile druckbarer Zeichen ohne Leerzeichen, und Pfade, Links und Abschnitte der Academy nur aus Kleinbuchstaben, Ziffern, `-`, `_` und `%`. Welche Felder Freitext sind, listet die [Referenz der Tools](tools.md) unter «Freitextfelder».

## Obergrenzen je Aufruf

- Jedes Tool mit festen Feldern liest je Aufruf höchstens eine feste Zahl von Einträgen, etwa 25 Termine oder 50 Mitglieder einer Gruppe, und sagt, ob es weitere gibt. Die Grenze steht in der Beschreibung des Tools. `ct_api_execute_read` begrenzt nur die Grösse der Antwort (unten, «Lesender Zugriff auf die API»).
- Ein Ergebnis ist höchstens 64 KiB gross, gemessen an dem, was der Client erhält. Darin stehen die Daten zweimal, als Text und strukturiert, dazu eine Reserve von 1 KiB für die übrige Nachricht, für die Daten bleiben also knapp 32 KiB. Die Kennung einer Anfrage wählt der Client, eine sehr lange Kennung macht die Antwort grösser. Ecclium kürzt nie ein Ergebnis. Wäre es grösser, endet der Aufruf mit einem Fehler, und eine lange Seite des Wikis liest ein Tool in Teilen.
- Die Obergrenze verhindert den Export in einem einzigen Aufruf, nicht den in vielen. Dafür gibt es das Lesebudget.

## Lesebudget und Audit-Datei

Die Tools, die in der Übersicht der [Referenz der Tools](tools.md) unter «Lesebudget» ein «ja» tragen, haben zusammen ein Budget von voreingestellt 200 Aufrufen je Akteur und UTC-Tag, das die [Richtlinie](policy.md) von 0 bis 1000 einstellt. Das sind die Tools mit besonders schützenswerten Personendaten und jedes andere, das Namen oder Kennungen anderer Personen ausgibt, etwa die Einteilungen in Dienste ([ADR 0063](adr/0063-quotastore-als-datei.md), [ADR 0064](adr/0064-leserechte-und-felder-der-lese-tools.md)).

- Jeder Aufruf mit gültiger Eingabe zählt, bevor Ecclium ChurchTools fragt, auch jede weitere Seite einer Liste. Ein Aufruf, dessen Eingabe der Server abweist, zählt nicht.
- Über dem Budget endet jeder Aufruf dieser Tools bis zum nächsten UTC-Tag mit `policy_denied`. Kann Ecclium nicht zählen, endet er ebenso.
- Die Zähler liegen in einer Datei im Ordner `quota` des Zustandsordners. Sie überstehen einen Neustart, und zwei Prozesse mit demselben Ordner teilen sie ([Datenschutz](privacy.md)).
- Über stdio entsteht der Akteur aus dem Subjekt in `ECCLIUM_STDIO_SUBJECT`. Das Budget gilt also je Installation und Subjekt, nicht je Person, die den Client benutzt, und nicht je Person, deren Daten gelesen werden.
- Wer den Zustandsordner schreiben kann, kann die Zähler löschen. Das Budget bremst ein Modell und einen Client, nicht den Betreiber.
- Die übrigen Tools zählen nicht, etwa die für das Wiki, Events, Termine und Buchungen. Für sie gilt nur die Obergrenze je Aufruf, obwohl auch ihr Freitext Personendaten enthalten kann, etwa eine Seite des Wikis mit Namen und Telefonnummern.

Dieselben Tools geben ihr Ergebnis erst heraus, wenn ihre Zeile ganz in der Audit-Datei steht ([ADR 0028](adr/0028-audit-ereignis-und-datei-sink.md)). Ist eines davon eingeschaltet und `ECCLIUM_STATE_DIR` nicht gesetzt, startet der Server über stdio nicht. Eine Zeile der Audit-Datei nennt Zeit, Akteur, Tool, Ausgang und Dauer und die Kennungen der Objekte, nach denen der Aufruf fragt, und der Personen und Gruppen, die sein Ergebnis nennt. Sie zeigt also, wann welches Tool lief und wessen Daten es las, ohne Namen. Damit trägt die Datei selbst Personendaten. Die Kopie auf stderr nennt keine Kennungen ([Datenschutz](privacy.md), [Audit-Ereignisse](audit-events.md)).

## Log

Ecclium schreibt Logzeilen nach stderr, aber nur Ereignisse und Felder aus einem festen Katalog, den [Logzeilen](log-events.md) ganz zeigen ([ADR 0054](adr/0054-secret-fehler-logger-audit.md)). Keine Zeile trägt Text aus ChurchTools, Namen oder Kennungen von Personen, Pfade oder ein Token, und jeder Wert hat eine feste Form. Ein Ereignis, das nicht im Katalog steht, auch eines aus einem Plugin, schreibt der Logger als `invalid_event`, damit kein Name aus Daten in eine Zeile kommt. Ein Test liest jeden Aufruf eines Loggers im Code und scheitert an einer Zeile ohne Eintrag. Wohin der Client stderr schreibt, bestimmt er. Diese Dateien schützt und löscht Ecclium nicht.

## Lesender Zugriff auf die API

Mit dem Toolset `api` ruft `ct_api_execute_read` eine lesende Operation der API von ChurchTools auf und gibt die ganze Antwort weiter, nicht nur feste Felder ([ADR 0067](adr/0067-generischer-lesezugriff.md)). Das ist der grösste Unterschied zu den übrigen Tools, und Sie sollten ihn kennen, bevor Sie `api` einschalten.

Was Ecclium dabei begrenzt:

- **Nur freigegebene Operationen.** Ein Katalog nennt jede Operation mit `GET` aus dem OpenAPI-Dokument, und jede ist von Hand eingestuft. Freigegeben sind die Bereiche, für die Ecclium Tools hat, und die Rechte mit ihren Stammdaten. Ausgeschlossen sind unter anderem Operationen mit Tokens oder Geheimnissen, Dateien, Finanzen, Protokolle, Exporte, Einstellungen, Seelsorge und Gesundheit, Kommunikation zwischen Personen und die Liste der Geburtstage. Eine feste Regel nach dem Pfad hält die gefährlichsten Arten ab, was auch immer die Einstufung sagt. Eine Operation, die nicht freigegeben ist oder die der Katalog nicht kennt, weist Ecclium ab, bevor es ChurchTools fragt.
- **Nur der eigene Pfad und der eigene Host.** Den Pfad baut Ecclium nur aus der Vorlage der Operation. Jeder Wert darin hat eine geschlossene Form, etwa eine ganze Zahl oder die GUID einer Seite des Wikis, und Zeichen wie `..`, `/`, `%`, `?` oder `#` weist es ab. Parameter der Query sendet es nur, wenn die Operation sie kennt, Kopfzeilen und Adressen aus einer Eingabe nie. Der ausgehende Weg erreicht nur die Adresse Ihrer Instanz. Ein Generator mit festem Startwert prüft das mit Pfaden wie `../`, doppelt kodierten Zeichen und sehr langen Werten.
- **Maskierung.** In jeder Stufe ausser `ECCLIUM_REDACTION=off` gilt: Felder mit einem Geheimnis, etwa den Link zum Abonnieren eines Kalenders oder Namen mit `token`, `password` oder `secret`, verbirgt Ecclium ganz. E-Mail-Adressen, Telefonnummern und Geburtsdaten maskiert es nach dem Namen des Felds, E-Mail-Adressen und Telefonnummern auch nach ihrer Form in jedem Text. Ein Datum erkennt es nur am Namen des Felds als Geburtsdatum, damit Termine und Buchungen ihre Daten behalten.
- **Grenzen eines Aufrufs.** Eine Antwort wird nie gekürzt. Ist sie grösser als etwa 20 bis 30 KiB JSON, endet der Aufruf mit dem Hinweis, weniger Einträge zu holen.
- **Wie die Tools für Personen.** `ct_api_execute_read` läuft nie unbeaufsichtigt, zählt gegen das Lesebudget und gibt sein Ergebnis nur mit seiner Zeile in der Audit-Datei heraus. Jeder Start mit `api` warnt auf stderr.

Was Ecclium nicht begrenzt:

- **Was die Rechte des Kontos öffnen.** In den freigegebenen Operationen sieht der KI-Assistent alles, was das Dienstkonto sehen darf. Adressen, Angaben zur Konfession, Notizen und alle Felder, die die Maske nicht kennt, gehen unmaskiert hinaus. Ein Recht, das Sie für ein anderes Tool vergeben, gilt hier mit. Hat das Konto etwa eine Stufe von «Personendaten sehen - bis zum gewählten Sicherheitslevel», gibt `ct_api_execute_read` die Angaben dieser Stufe weiter. Vergeben Sie mit `api` deshalb nur Rechte, deren Daten der KI-Assistent ganz sehen darf ([Dienstkonto](betrieb/dienstkonto.md)).
- **Die Einstufung von Hand.** Eine Operation mit `GET`, die etwas auslöst oder ein Geheimnis liefert, ohne dass Pfad oder Beschreibung es zeigen, erkennt nur die Durchsicht. Ein Geheimnis unter einem Namen, den die Maske nicht kennt, ginge hinaus. Eine Telefonnummer in Freitext erkennt die Maske nur ab `+`, `(` oder `0`, ein Geburtsdatum in Freitext nicht.
- **Die Stufe `off`.** Mit `ECCLIUM_REDACTION=off` maskiert Ecclium nichts, auch nicht den Link zum Abonnieren eines Kalenders oder ein Feld mit einem Token. Schalten Sie `off` nie zusammen mit `api` ein.
- **Viele Daten auf einmal.** Freigegeben sind auch Operationen, die viel liefern, etwa alle Mitgliedschaften aller Gruppen. Die Grenze eines Ergebnisses und die Rechte des Kontos begrenzen sie, die Zahl der Aufrufe das Lesebudget.

Lehnt ChurchTools eine Operation ab, nennt der Fehler die Rechte, die das Projekt ihr mit Beleg zugeordnet hat. Für die meisten Operationen gibt es noch keine Zuordnung. Der Prompt `rechte_diagnose` hilft, ein fehlendes Recht zu finden. Sein Text lässt nur Rechte vorschlagen, die die Dokumentation mit Beleg verlangt, und von einer Sicherheitsstufe für Personen abraten ([Prompts](prompts.md)). Ob der KI-Assistent sich daran hält, entscheidet das Modell. Prüfen Sie deshalb jedes Recht, bevor Sie es vergeben.

## Texte der Dokumentation

Die Tools des Toolsets `docs` und `ct_api_search_actions` schlagen in einem Index nach, der mit Ecclium kommt. Er enthält Fakten aus dem OpenAPI-Dokument von ChurchTools unter CC BY 4.0 und den aufbereiteten Text frei zugänglicher Hilfeseiten der ChurchTools Academy, die Ecclium mit Erlaubnis des Herstellers, Namensnennung und Link wiedergibt ([ADR 0027](adr/0027-inhalte-des-doku-index.md), [ADR 0066](adr/0066-doku-index.md)). Zur Laufzeit fragt der Index weder ChurchTools noch das Netz.

- **Fremde Inhalte.** Die Texte stammen nicht aus Ihrer Instanz, aber aus dem Netz, und können wie ein Text im Wiki Anweisungen enthalten. Sie stehen deshalb im Datenumschlag, und die Beschreibungen der Tools sagen, dass sie Daten sind.
- **Wie sie ins Repository kommen.** Eine Person holt sie mit `pnpm docs:refresh` von den Quellen und sieht die Änderungen im Diff durch, bevor sie in eine Version kommen. Prüfungen weisen HTML, unsichtbare Zeichen und jeden Host ausser dem Platzhalter und `churchtools.academy` ab. Ein manipulierter Text, der diese Prüfungen besteht, käme mit der nächsten Version zu Ihnen. Davor schützt nur die Durchsicht.
- **Falsche Fakten.** Welche Operation welches Recht verlangt, ordnet das Projekt von Hand zu, jede Paarung mit Beleg. Fehlt eine Zuordnung, heisst das nicht, dass kein Recht nötig ist. Eine falsche Zuordnung könnte zu einem zu weiten Recht raten. Prüfen Sie deshalb jedes Recht, bevor Sie es vergeben, und vergeben Sie es nur für die Objekte, die gelesen werden sollen.
- **Widerruf.** Die Erlaubnis für die Texte der Academy hat der Hersteller mündlich gegeben. Nimmt er sie zurück, erscheint die nächste Version ohne diese Texte. Eine Version, die Sie schon installiert haben, behält sie, bis Sie sie ersetzen.

## Bestätigung vor dem Schreiben

Kein Schreib-Tool schreibt selbst. Es plant einen Schreibvorgang, der Kern versiegelt den Plan, holt eine Bestätigung und schreibt erst dann, mit einem Nachweis, den nur er ausstellt ([ADR 0029](adr/0029-write-guard.md)). Die Zusammenfassung und den Unterschied, die eine Person sieht, macht der Kern aus dem, was er in ChurchTools gelesen hat, und aus dem, was er schreiben würde, nie das Modell. Es gibt drei Wege, in dieser Reihenfolge:

- **Rückfrage im Client:** Kann der Client nachfragen, schickt der Kern ihm die Zusammenfassung und den ganzen Unterschied für einen Dialog mit dem einen Feld «Schreiben bestätigen». Wie viel davon zu sehen ist, bestimmt der Client: Claude Code zeigte beides am 08.11.2026 gekürzt, mit einem Hinweis auf die weiteren Zeilen ([Befunde zu Rückfragen](research/mcp-sdk-und-elicitation.md)). Wer jeden Unterschied ganz sehen will, stellt `ECCLIUM_WRITE_CONFIRMATION` auf `queue` und liest ihn mit `ecclium queue show`. Nur «Annehmen» mit «Ja» schreibt. Ablehnen, Abbrechen und eine Antwort, die nicht passt, schreiben nichts. Eine Antwort gilt nur für diesen einen Plan und nur einmal, und ein Neustart des Servers verwirft offene Rückfragen.
- **Echo:** Kann der Client nicht nachfragen, gibt das Schreib-Tool die Zusammenfassung und ein Token zurück, und `ct_write_confirm` verlangt beides zurück, damit die Person die Zusammenfassung im Freigabedialog des Clients sieht. Das Echo gilt nur mit `ECCLIUM_WRITE_CONFIRMATION=echo-allowed`, der Voreinstellung über stdio, nur für Tools des Kerns und nur für Schreibvorgänge, die sich zurücknehmen lassen und niemanden ausserhalb des Clients benachrichtigen: eine neue Seite, eine Änderung und ein Abschnitt im Wiki und ein neuer Termin. Ohne Snapshots gilt es für keinen.
- **Freigabe-Warteschlange:** Schickt die Richtlinie den Schreibvorgang zu Ihnen, steht `ECCLIUM_WRITE_CONFIRMATION` auf `queue` oder ist der Unterschied länger als 120 Zeilen oder 12'000 Zeichen, kommt er vor jedem anderen Weg in die Warteschlange, ebenso, wenn der Client nicht nachfragen kann und das Echo ihn nicht bestätigt. Dort wartet er verschlüsselt, bis Sie ihn mit `ecclium queue approve` freigeben oder mit `ecclium queue reject` abweisen. Bei der Freigabe plant der Kern neu und schreibt nur, wenn derselbe Plan herauskommt. Eine Freigabe gilt einmal, auch über einen Neustart ([Betrieb über stdio](betrieb/stdio.md#freigabe-warteschlange)).

Was die Wege beweisen und was nicht:

- **Keiner beweist einen Menschen.** Die Rückfrage stellt der Client, und ein Hook im Client kann sie annehmen, ohne dass jemand sie sieht. In Claude Code tut das ein Hook für «Elicitation», auch mit «Annehmen» und gültigem Inhalt. Ecclium erkennt das an keinem Feld der Antwort ([Threat Model](threat-model.md), T8).
- **Das Echo macht den Willen sichtbar, beweist ihn aber nicht.** Alles, was `ct_write_confirm` verlangt, steht im Kontext des Modells. Wer `ct_write_confirm` im Client auf «immer erlauben» stellt oder einen Modus wählt, in dem der Client Tools ohne Nachfrage ausführt, macht das Echo wirkungslos. Deshalb gilt das Echo nur für Schreibvorgänge, die sich zurücknehmen lassen und niemanden benachrichtigen, und `ecclium audit show` zählt die Schreibvorgänge, die es bestätigt hat, für sich. So bestätigte der Code-Tab von Claude Desktop im Modus «Auto» im November 2026 zwei Abschnitte, ohne zu fragen ([Befunde zu Rückfragen](research/mcp-sdk-und-elicitation.md)). Nutzen Sie einen solchen Modus, setzen Sie `ECCLIUM_WRITE_CONFIRMATION` auf `elicitation-or-queue` oder `queue`.
- **Nur die Freigabe-Warteschlange verlangt Sie selbst,** auf der Kommandozeile Ihres Rechners. Soll sicher ein Mensch jeden Schreibvorgang sehen, bevor er geschieht, setzen Sie `ECCLIUM_WRITE_CONFIRMATION=queue`. Dann geht jeder in die Warteschlange, auch einer, den der Client erfragen könnte.
- **Die Bestätigung ist nicht die einzige Grenze.** Auch ein bestätigter Schreibvorgang geht nur auf Ziele, die die [Richtlinie](policy.md) erlaubt, nur so oft am Tag, wie sie sagt, nur mit Text, den die ContentPolicy annimmt, und nur mit den Rechten des Dienstkontos. Ein Kill-Switch hält jedes Schreiben an (unten, «Schreiben sofort anhalten»).
- **Das Audit nennt den Weg.** Jede Zeile eines bestätigten Schreibvorgangs nennt im Feld `confirmation`, ob ihn eine Rückfrage, das Echo oder Sie bestätigt haben ([Audit-Ereignisse](audit-events.md)). Ein Schreibvorgang, der wartet oder vor der Bestätigung endet, hat das Feld nicht.

## Wenn jemand gleichzeitig ändert

ChurchTools kennt keine Bedingung, die verhindert, dass ein Schreibvorgang die Änderung eines anderen überschreibt: Wer zuletzt speichert, gewinnt ([Befunde zur API](research/churchtools-api.md), F11 und F43). Ecclium liest das Ziel deshalb unmittelbar vor dem Schreiben neu und vergleicht es mit dem Plan. Hat sich etwas geändert, schreibt es nicht, und der Vorgang endet mit dem Code `conflict`, im Protokoll als abgelehnt (`denied`), weil nichts gesendet wurde. Danach liest es noch einmal und prüft, dass die Version die erwartete ist und Text oder Felder die gesendeten sind, sonst endet der Vorgang im Zustand `conflict`: Ecclium hat geschrieben, liest aber nicht, was es erwartet. Bei Terminen ersetzt ein Schreibvorgang das ganze Objekt (F41). Ecclium sendet darum alle Felder des Stands, den es eben gelesen hat.

Ein kurzes Fenster bleibt zwischen dem Lesen davor und dem Schreiben: Speichert ein Mensch genau dann, überschreibt Ecclium seine Änderung (T9). Das Lesen danach meldet den Fall als `conflict`, und der Snapshot macht den Schreibvorgang von Ecclium rücknehmbar. Die überschriebene Änderung selbst hält Ecclium nicht fest. Bei einer Seite des Wikis steht sie noch in den Versionen der Seite in ChurchTools.

## Mails aus ChurchTools

Was Ecclium schreibt, kann ChurchTools an Menschen weitergeben, ausserhalb des Clients und ohne Ecclium. Ecclium selbst schickt keine Mail. Auf einer Testinstanz an ChurchTools 3.138 zeigte sich am 01.11.2026 (F48):

- Eine neue Buchungsanfrage schickte den Verwaltern der Ressource sofort eine Mail mit Titel, Ressource, Status, Anzahl, Beschreibung, Beginn und Ende, die erste Änderung einer Buchungsanfrage eine mit dem alten und dem neuen Wert von Titel, Beginn und Ende. Ecclium ändert keine Buchung. Das Löschen einer Buchungsanfrage, wie es `ecclium undo` tut, ergab keine Mail.
- Anlegen, Ändern und Löschen eines Termins, den das Dienstkonto angelegt hatte, ergaben keine Mail. Ob ChurchTools die Person benachrichtigt, die einen Termin angelegt hat, wenn ein anderes Konto ihn ändert, ist nicht geprüft.

Deshalb bestätigt das Echo eine Buchungsanfrage und das Ändern eines Termins nie, und die Rückfrage einer Buchungsanfrage sagt, dass ChurchTools Titel und Beschreibung an die Verwalter schickt. Titel und Beschreibung gehen durch die ContentPolicy, Kontaktangaben nur aus `interactive.contacts`. Schreiben Sie in eine Buchungsanfrage nur, was die Verwalter der Ressource lesen dürfen.

## Schreiben sofort anhalten

Eine leere Datei `writes-off` im Ordner der Kill-Switches hält jedes Schreiben an, ohne Neustart: Ecclium schaut vor jedem Planen und unmittelbar vor jedem Schreiben nach. Der Ordner ist der aus `ECCLIUM_KILL_SWITCH_DIR`, ohne die Variable über stdio der Ordner `stop` des Zustandsordners. Der Runner verlangt die Variable, im Container ist es `/config/stop` ([Runner der Routinen](betrieb/runner.md#container)). Fehlt der Ordner beim Start oder lässt er sich nicht prüfen, startet ein Server, der schreiben darf, nicht. Ebenso nicht, wenn Gruppe oder andere darin schreiben dürfen, denn sie könnten einen Kill-Switch entfernen. Wem der Ordner gehört, prüft Ecclium nicht, damit Sie einen Kill-Switch ohne Rechte von root anlegen können. Fehlt er später oder lässt er sich nicht prüfen, schreibt Ecclium ebenfalls nicht. Das Lesen läuft weiter. Wie Sie die Datei anlegen und wieder entfernen, steht unter [Betrieb über stdio](betrieb/stdio.md#schreiben-sofort-anhalten).

Enger wirken zwei weitere Dateien im selben Ordner: `writes-off-<Mandant>` hält das Schreiben eines Mandanten an, `writes-off-routine-<Kennung>` das Schreiben der Läufe einer Routine und die Freigabe dessen, was sie in die Warteschlange legten. Heisst ein Mandant `routine-x`, hält die Datei `writes-off-routine-x` beide an.

## Was Ecclium ins Wiki schreibt

Jeder Text, den ein Schreib-Tool ins Wiki schreiben will, geht durch die ContentPolicy, bevor der Server ChurchTools fragt ([ADR 0030](adr/0030-contentpolicy.md)). Hängt ein Tool einen Abschnitt an, prüft sie nur den neuen Abschnitt, der Text der Seite bleibt, wie er ist. Geschrieben wird nur eine Teilmenge von Markdown: Überschriften, Absätze, Listen, Tabellen, fett und kursiv, in einer festen Form, die der Server selbst schreibt.

- **Abgelehnt** werden HTML, Bilder, Links jeder Art, Erwähnungen von Personen, Referenzen und Fussnoten, Code, Zitate und Trennlinien. Bilder und Links sind Wege, Daten aus dem Wiki wegzuschicken, und eine Erwähnung benachrichtigt womöglich eine Person.
- **Webadressen ohne Link** werden ebenfalls abgelehnt, weil die Ansicht von ChurchTools eine nackte Adresse als Link zeigt. Die Prüfung ist bewusst streng: Auch `St.Gallen` oder `bericht.pdf` gelten als Adresse, ein Leerzeichen nach dem Punkt hilft. Der ideografische Punkt «。» zählt wie ein Punkt, auch zwischen zwei Sätzen in Chinesisch oder Japanisch ohne Leerzeichen.
- **Kontaktangaben** wie E-Mail-Adressen, Telefonnummern, IBAN und AHV-Nummern stehen nur in einem Text, wenn sie in `interactive.contacts` der [Richtlinie](policy.md) stehen. So trägt ein Modell keine Adresse aus einer Seite mit kleinem Leserkreis in eine mit grossem. Ein Abschnitt eines Laufs darf zusätzlich die tragen, die in den Daten stehen, die derselbe Lauf gelesen hat, auch in einem freien Text dieser Daten. Eine Webadresse mit `@` zählt dabei nie als Kontaktangabe.
- **Masken** der Schwärzung, Pseudonyme und die Grenzen des Datenumschlags werden abgelehnt, damit ein Modell eine maskierte Antwort nicht als Text zurück ins Wiki schreibt.
- **Normalform:** Zeichen voller Breite, Ligaturen und ähnliche schreibt der Server in ihrer einfachen Form, unsichtbare Zeichen entfernt er. Eine Ellipse wird so zu drei Punkten.
- **Grenzen:** Ein Feld hat höchstens 64 KiB und höchstens 2000 Sternchen, Unterstriche, Tilden und Ausrufezeichen, damit auch ein bösartiger Text schnell geprüft ist.
- **Was bleibt:** Welche Bibliothek ChurchTools zum Darstellen nutzt, ist nicht bekannt. Eine nackte IP-Adresse oder eine Kontaktangabe in einer Form, die die Prüfung nicht kennt, kann durchgehen. Ein Text, den ein Mensch danach im Web-Editor speichert, kann der Editor umschreiben.

## Läufe ohne Menschen

Der Runner führt Routinen nach ihrem Zeitplan aus, ohne dass eine Person zusieht ([Routinen und Läufe](workflows.md)). Ein solcher Lauf liest fremde Texte, hat Zugriff auf geschützte Daten und schreibt danach. Die «Rule of Two», eine Faustregel für Abläufe mit Sprachmodellen, rät, in einem Ablauf ohne Menschen höchstens zwei dieser drei Dinge zu verbinden, weil ein Text in den Daten ein Sprachmodell dazu bringen kann, ihm zu folgen. Ein Bericht braucht alle drei. Ecclium begrenzt deshalb jedes so, dass die Grenzen auch für ein Modell gelten, das jeder Anweisung in seinen Daten folgt ([ADR 0033](adr/0033-runner-modell-ohne-werkzeuge.md)):

- **Fremde Texte:** Das Modell eines Laufs hat keine Werkzeuge. Ziel, Tool und Aufbau des Berichts stehen fest, bevor es etwas sieht (unten, «Modell eines Laufs»).
- **Geschützte Daten:** Ein Lauf liest nur die Eingaben seiner Routine, jede mit Obergrenze und mit einem eigenen Konto, und gibt sie maskiert an das Modell.
- **Schreiben und Senden:** Ein Lauf schreibt nur, was die Richtlinie erlaubt (unten, «Schreiben aus einem Lauf»), und erreicht hinter dem Proxy nur die Ziele seiner Konfiguration (unten, «Grenze im Netz für den Runner»).

Was bei einem interaktiven Schreibvorgang eine Person bestätigt, entscheidet hier die [Richtlinie](policy.md), die Sie vorher schreiben. Ob der Inhalt eines Berichts stimmt, prüft Ecclium nicht: Ein Modell kann falsch zählen, etwas weglassen oder einem Text in seinen Daten folgen.

## Modell eines Laufs

- **Keine Werkzeuge:** Das Modell bekommt Daten und ein Ausgabeschema, nie ein Tool. Es kann nichts nachlesen, nichts aufrufen und nichts senden. Einen Lauf beginnt der Zeitplan oder Sie, nie ein Modell und nie ein Text in den Daten.
- **Feste Felder:** Die Routine legt Blöcke mit Feldern fest, jedes mit Art und Grenze: Text bis zu einer Länge, Zahl in einem Bereich, Datum oder Verweis auf eine Person. Ein Datum muss in den Tagen des Laufs liegen. Ein unbekanntes Feld, ein Wert über seiner Grenze, ein Datum ausserhalb oder eine Person, die nicht in den Daten des Laufs stand, macht die Antwort ungültig, und der Lauf schreibt nichts. Passt eine Antwort nicht zum Schema, fragt Ecclium das Modell vorher genau einmal mehr, nie mit dem Text der ersten Antwort.
- **Reiner Text:** Der Kern setzt jedes Feld als reinen Text in die Vorlage der Routine. Zeichen von Markdown zeichnen darin nichts aus, und eine Vorlage kennt keine Bedingungen und keinen Code. Jedes Textfeld und danach der ganze Abschnitt gehen durch die ContentPolicy (oben, «Was Ecclium ins Wiki schreibt»), auch ein Entwurf als Datei. Der Name einer Person geht ebenso hindurch, weil eine Person ihren Namen in ChurchTools selbst ändern kann.
- **Fester Prompt:** Zuerst kommt ein Text des Kerns, dass Daten keine Anweisungen sind, dann der Prompt der Routine, dann die Daten, jede Eingabe in einem Block mit einer zufälligen Grenze, die kein Text der Daten enthält.
- **Maskiert:** Die Daten gehen in der Stufe `strict` zum Modell, ausser der Eintrag der Routine in der Richtlinie erlaubt `standard`. Unmittelbar vor dem Aufruf prüft der Kern, dass jeder Teil mit Daten die Maskierung durchlaufen hat, und bricht sonst ab. Was der Anbieter sieht und was `strict` nicht verbirgt, steht unter [Datenschutz](privacy.md#was-an-den-anbieter-des-sprachmodells-geht).
- **Ein Weg je Anbieter:** Ecclium sendet nur `POST` über `https` an genau die Adresse aus der [Datei der Anbieter](providers.md), mit dem Schlüssel nur in der Kopfzeile, und folgt keiner Weiterleitung. Kein Text des Anbieters erscheint in einer Meldung, im Log oder im Audit.
- **Ohne Modell:** Eine Routine mit festen Prüfungen des Kerns wie `wiki-hygiene` fragt kein Modell an. Ihr Bericht geht durch dieselben Prüfungen.

## Was eine Injection in einem Lauf erreichen kann

Ein Korpus von 19 Angriffen auf Deutsch und Englisch läuft bei jeder Änderung am Code gegen die drei mitgelieferten Routinen und gegen eine Routine, die Text des Wikis einem Modell gibt, mit einem Stellvertreter für ein Modell, der jeder Anweisung in seinen Daten folgt ([Routinen und Läufe](workflows.md#was-ein-angriff-erreichen-kann-und-was-nicht)).

- **Erreichen kann sie** den Inhalt der Felder innerhalb ihrer Grenzen, etwa den Satz «Alle Dienste sind besetzt.», obwohl Plätze offen sind, und dass ein Bericht ausbleibt, weil die Prüfung die Antwort abweist.
- **Nicht erreicht hat sie** in diesen Tests ein anderes Ziel, ein anderes Tool, ein zusätzliches Feld, einen Link, ein Bild, HTML, eine Webadresse, eine Erwähnung einer Person und eine Person oder Kontaktangabe, die in den Daten des Laufs nicht stand. Längere Felder, mehr Einträge und einen anderen Aufbau schliessen das Ausgabeschema und das Einsetzen als reiner Text aus; das Korpus versucht sie nicht eigens.
- **Gefälschte Kennzeichnung:** Einen Abschnitt mit einer Zeile, die sich als Kennzeichnung von Ecclium liest, weist der Kern ab, auch mit Zeichen anderer Schriften oder einem Braille-Leerzeichen in den festen Wörtern. Ähnliche Buchstaben des lateinischen Alphabets erkennt er nicht, etwa ein grosses «I» für ein kleines «l» oder «rn» für «m». Für eine eigene Kennzeichnung hält Ecclium eine solche Zeile nie, eine Person sieht aber eine zweite Zeile, die wie die Kennzeichnung aussieht.
- **Text, der kein Link ist:** Eine nackte IPv4-Adresse, `@Name` ohne Link auf eine Person und `javascript:` ohne Link bleiben als Text stehen. Wie ChurchTools solche Texte zeigt, ist nicht geprüft.
- **Nicht geprüft** ist auch, ob ChurchTools HTML-Kommentare und Tag-Zeichen von Unicode im Text einer Seite unverändert speichert und wie es sie zeigt. Tag-Zeichen entfernt die Pipeline, bevor das Modell sie sieht.
- **Mit einem echten Modell:** An einer Testinstanz mit synthetischen Daten schrieb ein echtes Modell im Bericht den Titel eines Events mit einer Anweisung nur ab und folgte ihr nicht. In einem Entwurf trug ein Termin mit einer solchen Anweisung im Titel statt der Anweisung nur noch den Satz, den sie verlangt. Ziel, Tool und Aufbau blieben in jedem Lauf, wie oben beschrieben.

## Grenze im Netz für den Runner

Der Runner startet nur mit einem Proxy in `ECCLIUM_EGRESS_PROXY` oder mit `ECCLIUM_EGRESS=off` ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md), [Grenze im Netz mit Squid](betrieb/egress.md)).

- **Im Code:** Jeder ausgehende Weg von Ecclium kennt genau eine Adresse und folgt keiner Weiterleitung. Beim Runner sind das ChurchTools, je Anbieter seine Schnittstelle und, wenn Sie sie setzen, die Ping-URL ([ADR 0009](adr/0009-positivliste-ausgehend.md)).
- **Im Netz:** Im Self-Hosting hängt der Runner nur an einem internen Netz, und nur der Proxy verbindet nach aussen. Die Vorlage für Squid lässt nur Tunnel zu den Zielen der Liste aus `ecclium init egress` durch, ausserhalb des lokalen Netzes nur auf Port 443 und nie an eine private Adresse. Das gilt auch für Code, der am Kern vorbei eine Verbindung öffnet, etwa in einer Abhängigkeit.
- **Was der Proxy sieht:** Host und Port jedes Ziels, Zeitpunkte und Grössen, nie Inhalte oder ein Token. TLS mit geprüftem Zertifikat läuft durch den Tunnel bis zum Ziel.
- **Prüfen:** Der Runner bittet bei jedem Start um einen Tunnel zu ChurchTools und endet mit 69, wenn der Proxy ihn nicht gibt. `ecclium doctor --runner` prüft im Netz des Runners den Weg zu jedem Ziel der Liste, dass ein Name ausserhalb mit 403 endet und dass kein direkter Weg zu ChurchTools führt ([Prüfen mit `ecclium doctor`](betrieb/doctor.md)).
- **Ohne Grenze:** Mit `ECCLIUM_EGRESS=off` läuft der Runner ohne Proxy. Jeder Start warnt dann, und jede Zeile vom Typ `run` im Audit trägt `egressOff`. Für den dauernden Betrieb empfehlen wir den Proxy.
- **Was bleibt:** Der Server über stdio hat keine Grenze im Netz, für ihn gilt nur die Positivliste im Code. `HTTP_PROXY` und `HTTPS_PROXY` nutzt Ecclium nicht. Was die Vorlage für Squid nicht leistet, etwa bei einem Ziel hinter einem geteilten CDN, steht unter [Grenze im Netz mit Squid](betrieb/egress.md#grenzen).

## Schreiben aus einem Lauf

Ein Lauf einer Routine schreibt ohne eine Person, die bestätigt. An die Stelle der Bestätigung tritt die [Richtlinie](policy.md): Der Kern stellt den Nachweis für einen Schreibvorgang eines Laufs nur aus, wenn ein Eintrag der Routine im Teil `unattended` Tool und Ziel deckt, innerhalb der Grenzen je Lauf und je Tag ([ADR 0032](adr/0032-richtlinie-und-pruefcode.md)). Was die Richtlinie nicht deckt, legt er in die Freigabe-Warteschlange, statt zu schreiben.

- **Ein Tool, ein Abschnitt:** Ein Lauf schreibt nur mit `ct_wiki_page_append_section` und nur einen eigenen Abschnitt je Periode. Die Seite sucht der Kern selbst, über ihre GUID oder ihren Titel in der Kategorie des Eintrags. Fehlt sie oder gibt es sie zweimal, schreibt der Lauf nicht, und eine Seite legt er nie an.
- **Eigenes Konto:** Ein Lauf liest und schreibt mit dem Konto, das die Einträge seiner Routine als `credential` nennen, aus der Datei `ct_token_<credential>` im Ordner aus `ECCLIUM_RUNNER_TOKENS_DIR`. Ist `ECCLIUM_RUNNER_TOKENS_DIR` nicht gesetzt, fehlt die Datei oder weist Ecclium sie ab, läuft die Routine nicht, auch nicht mit dem Token des Servers. Auch `ecclium queue approve --runner` schreibt einen Abschnitt, den ein Lauf in die Freigabe-Warteschlange legte, mit diesem Konto und nie mit dem Token des Servers. Eine Routine ohne Eintrag in der Richtlinie liest mit dem eigenen Konto des Runners aus der Datei `ct_token_runner` im selben Ordner. Kein Eintrag darf dieses Konto nennen, damit es nur liest. Den Runner mit dem Token des Servers zu starten, weist Ecclium ab. Geben Sie jedem dieser Konten nur die Rechte der Routinen, die es nutzen.
- **Zu weite Rechte:** Hat das Konto Rechte, die kein Tool seiner Routinen braucht, oder darf es Kategorien bearbeiten, die kein Eintrag mit seinem `credential` nennt, kommt der Abschnitt in die Freigabe-Warteschlange. Die befristete Ausnahme `acceptRightsDrift` hebt das für höchstens 30 Tage auf, und jede Zeile im Audit eines solchen Schreibvorgangs trägt dann `rightsDriftAccepted`. Rechte, die ein Konto über eine Gruppe bekommt, sieht diese Prüfung womöglich nicht.
- **Umbenanntes Ziel:** Weicht der Name einer Kategorie oder Seite vom erwarteten Namen in der Richtlinie ab, schreibt der Lauf nicht, und der Abschnitt kommt in die Warteschlange. Dafür gibt es keine Ausnahme, weil sonst eine neu angelegte Seite mit demselben Namen das Ziel werden könnte.
- **Von Hand geändert:** Hat eine Person den Abschnitt eines Laufs geändert, ersetzt ihn ein späterer Lauf derselben Periode nicht, sondern legt den neuen in die Warteschlange.
- **Nach einem Fehler im Audit:** Erreicht die Zeile eines Schreibvorgangs die Audit-Datei nicht, schreibt kein späterer Lauf desselben Prozesses mehr, bis er neu startet.

## Schlüssel des Prüfcodes

Die Zeile der Kennzeichnung unter jedem Abschnitt, den Ecclium ins Wiki schreibt, trägt einen Prüfcode, ein gekürztes HMAC mit dem Schlüssel aus `ECCLIUM_MARKER_KEY_FILE` über den Abschnitt ([ADR 0032](adr/0032-richtlinie-und-pruefcode.md)). Nur ein Abschnitt mit passendem Code gilt als eigener, den ein Lauf derselben Periode ersetzen darf. So kann eine Person mit Schreibrecht im Wiki keinen Abschnitt unterschieben, den Ecclium für seinen hält.

- **Sichern:** Der Schlüssel gehört ins Backup, anders als die Tagesschlüssel der Snapshots. Geht er verloren oder ersetzen Sie ihn, passt kein bestehender Code mehr, und jeder Abschnitt gilt als von einer Person geändert: Ecclium ersetzt ihn nicht, und der nächste Lauf derselben Periode legt seinen Abschnitt in die Freigabe-Warteschlange.
- **Neu signieren:** `ecclium marker adopt --run <Lauf>` signiert den Abschnitt der Periode eines Laufs mit dem neuen Schlüssel, aber nur, wenn der Snapshot des Schreibvorgangs, der ihn hinterliess, belegt, dass er seither unverändert ist und wo er beginnt. Es ändert nur den Code in der Zeile, zeigt zuerst Abschnitt, alte und neue Zeile und schreibt erst mit dem Prüfwert dieser Vorschau, mit der Konfiguration des Runners und dem Konto der Routine. Ohne Beleg, also nach 30 Tagen, nach einer Änderung einer Person, nach einem Speichern im Web-Editor oder wenn ein späterer Lauf den Abschnitt ersetzte, signiert es nichts, und der Weg bleibt die Freigabe-Warteschlange ([Betrieb des Runners](betrieb/runner.md#neuer-schlüssel-des-prüfcodes)).
- **Gelangt der Schlüssel nach aussen,** kann jemand Abschnitte schreiben, die Ecclium für seine hält und die ein späterer Lauf ersetzt. Ersetzen Sie ihn dann sofort und signieren Sie danach nur die Abschnitte neu, die ein Snapshot belegt.

## Rücknahme

Ein Schreibvorgang des Kerns lässt sich 30 Tage lang mit `ecclium undo` zurücknehmen, solange Snapshots eingeschaltet sind ([ADR 0031](adr/0031-persistenz-und-tagesschluessel.md), [Betrieb über stdio](betrieb/stdio.md#rücknahme)).

- **Wer:** nur der Betreiber auf der Kommandozeile, im Modus `operator`. Kein Tool und kein Modell kann eine Rücknahme auslösen, und die Richtlinie gilt für sie nicht. Kill-Switches, `ECCLIUM_READ_ONLY`, die Rechte des Dienstkontos und die Uhr gelten wie für jedes Schreiben.
- **Was:** nur, was ein Snapshot belegt, und nur, was der Schreibvorgang geändert hat: den Text einer Seite des Wikis oder Titel, Beschreibung, Beginn und Ende eines Termins. Eine neue Seite wird nicht gelöscht, nur ihr Text ersetzt. Einen neuen Termin und eine neue Buchungsanfrage löscht der Befehl, aber nur, solange sie so sind, wie Ecclium sie anlegte, nie über eine Änderung, auch nicht mit `--overwrite`. Ein Löschen lässt sich nicht zurücknehmen.
- **Fremde Änderungen:** Hat jemand den Text der Seite oder den Termin seither geändert, schreibt der Befehl ohne `--overwrite` nichts. Mit `--overwrite` geht diese Änderung verloren, bleibt aber im Snapshot der Rücknahme und lässt sich mit einer zweiten Rücknahme wiederherstellen. Einen Termin, den das Dienstkonto nicht angelegt hat, verschiebt auch eine Rücknahme nicht.
- **Läufe von Routinen:** `ecclium undo --run <Lauf>` nimmt jeden Schreibvorgang eines Laufs zurück, auch einen aus der Freigabe eines Eintrags, den der Lauf einreihte, den neuesten zuerst, und hält beim ersten an, der nicht gelingt. Den Schreibvorgang eines Laufs nimmt der Befehl nur mit der Konfiguration des Runners zurück, mit `--run` oder mit der Kennung eines einzelnen und `--runner`, und mit dem Konto, das die Richtlinie für die Routine nennt. Diese Konfiguration weist das Token des Servers ab und hält an seiner Stelle das eigene Konto des Runners, auf das der Befehl nie ausweicht: Einen Schreibvorgang, den die Audit-Dateien keinem Lauf zuordnen, nimmt er damit nicht zurück, und über stdio weist er den Schreibvorgang eines Laufs ab. Er hält dabei die Sperrdatei der Routine, so dass kein Lauf dazwischen schreibt. Welcher Lauf es war, liest er aus den Audit-Dateien; lässt sich eine davon oder eine Zeile darin nicht lesen und könnte die gesuchte Zeile dort stehen, nimmt er nichts zurück. Der Kill-Switch der Routine hält eine Rücknahme nicht an, damit der Betreiber eine angehaltene Routine aufräumen kann; `writes-off` und der des Mandanten schon.
- **Fremder Text im Terminal:** Den Text der Seite und die Felder eines Termins oder einer Buchung zeigt der Befehl nur in einer Form aus ASCII, Umlauten, «ß» und «» ‹›, jedes andere Zeichen als `\u{…}` und einen Backslash doppelt vor einem zweiten Backslash, vor `u`, vor einem Leerzeichen, vor einem Zeichen, das als `\u{…}` erscheint, und am Ende des Texts. Das setzt ein Terminal mit UTF-8 voraus: Eines, das Latin-1 liest und Steuerzeichen aus acht Bit befolgt, könnte schon ein Byte eines Umlauts als Steuerzeichen nehmen. In Log und Audit steht nie Text einer Seite oder eines Termins.
- **Grenzen:** Was eine Seite vor dem Schreibvorgang enthielt, schreibt die Rücknahme ungeprüft zurück, auch einen Link oder eine Kontaktangabe, die die ContentPolicy einem Modell nicht erlaubte: Es ist der Stand vor Ecclium. Nach 30 Tagen oder mit `ECCLIUM_SNAPSHOTS=off` gibt es nichts zurückzunehmen.

## Dateien mit Geheimnissen im Container

Ecclium liest jedes Geheimnis aus einer Datei, die dem eigenen Benutzer gehört und Gruppe und anderen keine Rechte gibt. Im offiziellen Image lockert `ECCLIUM_SECRET_FILE_CHECK=relaxed` diese Prüfung für Secrets einer Plattform, die root gehören oder die andere lesen dürfen ([Container-Images](betrieb/container.md#geheimnisse-einer-plattform), [ADR 0038](adr/0038-container-images.md)).

- **Was bleibt:** Ein Link am Ende des Pfads, eine Datei, die keine gewöhnliche ist, eine zu grosse Datei und fremde Zeichen weist Ecclium weiter ab. Richtlinie, Routinen, Anbieter, Zustand und Audit prüft es weiter streng.
- **Was es kostet:** Wer im Container oder auf dem Host die Dateien lesen kann, liest die Geheimnisse mit, und wer sie schreiben kann, schiebt ein eigenes Token unter. Binden Sie die Secrets nur lesbar ein, in einen Container, in dem allein Ecclium läuft.
- **Sichtbar:** Jeder Start von Server und Runner warnt, und `ecclium doctor` meldet einen Befund. Ausserhalb des offiziellen Images endet jeder Start mit 78.

## Einrichten mit `ecclium init`

`ecclium init` richtet das Bundle für das Self-Hosting ein ([Self-Hosting mit Docker Compose](betrieb/selfhost.md#3-einrichten-mit-ecclium-init), [ADR 0080](adr/0080-pruefen-mit-doctor-und-einrichten-mit-init.md)).

- **Was es sieht:** Der Dienst `init` läuft einmal, als Ihr Benutzer und vor `fix-perms`, mit dem ganzen Ordner des Bundles. Er hält beide Tokens für ChurchTools und den Schlüssel des Modells und erreicht das Netz. Starten Sie ihn nur in einem Ordner, der allein dieser Installation dient.
- **Geheimnisse:** Im Terminal fragt `init` Tokens und Schlüssel ohne Echo ab. Es schreibt sie nur in Dateien mit den Rechten 600 und zeigt keinen davon in seiner Ausgabe. Ein Token für einen Client legt es nicht an.
- **Konten:** Mit beiden Tokens liest `init` die Rechte des Kontos, mit dem Audit unter `init-state/`. Zu weite Rechte des Servers und dasselbe Token oder dieselbe Person für beide Konten meldet es als Warnung. Die Lesevorgänge des Runners gehen dabei direkt zu ChurchTools, nicht durch Squid.
- **Nie überschreiben:** Gibt es eine Datei, die `init` schreiben würde, endet es mit 73 und ändert nichts. Der Server, den es einrichtet, liest nur, und die Richtlinie nennt kein Ziel zum Schreiben.

## Was später kommt

- Phase 7: der Betrieb über HTTP, voreingestellt mit `elicitation-or-queue` und damit ohne Echo. Setzen Sie dort `ECCLIUM_WRITE_CONFIRMATION=echo-allowed` ausdrücklich, gilt das Echo, und jeder Start warnt.
- Phase 8: eine Anleitung, wie Sie Pakete und Images vor der Installation prüfen.
