# Logzeilen

<!-- Erzeugt mit `pnpm docs:generate` aus dem Katalog der Logzeilen. Nicht von Hand ändern. -->

Diese Seite entsteht mit `pnpm docs:generate` aus dem Katalog der Logzeilen im Kern ([ADR 0054](adr/0054-secret-fehler-logger-audit.md)). Ein Test liest jeden Aufruf eines Loggers im Code und scheitert an einer Zeile, die hier fehlt, an einer anderen Stufe und an einem Feld, das hier nicht steht. Ändern Sie die Seite deshalb nicht von Hand.

Ecclium schreibt seine Logzeilen als JSON Lines nach stderr, über stdio also dorthin, wo der Client stderr hinschreibt, etwa in eine Logdatei je Server. Eine Zeile trägt nur die Felder unten und nur Werte einer festen Form: keinen Text aus ChurchTools, keine Namen oder Kennungen von Personen, keine Pfade, Adressen oder Hosts und kein Token. Ein Ereignis, das nicht unter «Ereignisse» steht, schreibt der Logger als `invalid_event`, auch das eines Plugins, damit kein Name aus Daten in eine Zeile kommt. Neben den Logzeilen gehen nach stderr die Kopien der Zeilen des Audits, siehe [Audit-Ereignisse](audit-events.md), und die Meldungen der Kommandozeile für Betreiber.

## Felder

In dieser Reihenfolge, jedes nur, wenn es einen Wert hat. Die Felder des Kerns bindet der Kern an den Logger eines Aufrufs, ein Aufruf kann sie nicht setzen.

| Feld | Gesetzt von | Bedeutung |
| --- | --- | --- |
| `ts` | Logger | Zeit der Zeile in UTC, auf die Millisekunde. |
| `level` | Logger | Stufe der Zeile: `debug`, `info`, `warn`, `error`. |
| `event` | Logger | Name des Ereignisses, einer der Namen unter «Ereignisse» oder `invalid_event`. |
| `tenantId` | Kern | Kennung des Mandanten, über stdio `default`. |
| `runId` | Kern | Kennung des Laufs einer Routine. |
| `eventId` | Kern | Kennung des Aufrufs, gleich der `eventId` seiner Zeile im Audit. So finden Sie die Logzeilen zu einer Zeile des Audits. |
| `tool` | Kern | Name des Tools des Aufrufs. |
| `prompt` | Aufruf | Name eines Prompts aus dem Katalog, nie der Wert eines Arguments. |
| `code` | Aufruf | Stabiler Fehlercode, etwa `upstream` oder `policy_denied`, nie eine Meldung. |
| `reason` | Aufruf | Grund einer abgewiesenen Anmeldung über HTTP, einer aus fester Liste: `missing`, `scheme`, `form`, `checksum`, `unknown`, `expired`, `not_yet_valid`, `algorithm`, `type`, `key`, `signature`, `issuer`, `audience`, `subject`, `scope`, `jwt_expired`, `keys`, `tokens_file`, `failed`. Nie ein Wert der Anfrage. |
| `mode` | Kern | Wie der Aufruf lief: interaktiv, unbeaufsichtigt oder durch den Betreiber. |
| `redaction` | Kern | Stufe der Maskierung des Aufrufs. |
| `readOnly` | Kern | Ob der Aufruf nur lesen durfte. |
| `durationMs` | Aufruf | Dauer in Millisekunden, höchstens ein Tag. |
| `count` | Aufruf | Eine Zahl, deren Bedeutung das Ereignis nennt, höchstens 1'000'000. |
| `method` | Aufruf | Methode einer Anfrage an ChurchTools: `GET` liest, `POST`, `PUT`, `PATCH` und `DELETE` schreiben. Eine Anfrage an ein Modell und der Ping des Runners sind immer `POST`, eine Anfrage an den Anmeldedienst immer `GET`. |
| `purpose` | Aufruf | Zweck einer Anfrage: `model` für eine Anfrage an ein Sprachmodell, `ping` für den Ping des Runners an eine Überwachung ([ADR 0009](adr/0009-positivliste-ausgehend.md)), `oauth` für Metadaten und Schlüssel des Anmeldediensts im OAuth-Modus ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md)). Anfragen an ChurchTools tragen das Feld nicht. |
| `status` | Aufruf | Status einer Antwort von ChurchTools, einem Modell, dem Dienst des Pings oder dem Anmeldedienst, 100 bis 599. |
| `attempt` | Aufruf | Nummer eines Versuchs, 1 bis 10. Heute nur in `run_model_answered`: 2, wenn der Anbieter nach einer Antwort, die nicht zählte, ein zweites Mal gefragt wurde. |
| `file` | Aufruf | Name einer Audit-Datei nach ihrem festen Muster, nie ein Pfad, nur im Anker. |
| `seq` | Aufruf | Stelle des Kopfs der Kette einer Audit-Datei, nur im Anker. |
| `hash` | Aufruf | SHA-256 des Kopfs der Kette einer Audit-Datei, hexadezimal, nur im Anker. |
| `dropped` | Logger | Zahl der Felder, die ein Aufruf mitgab und der Logger wegliess, weil Name oder Wert nicht erlaubt war. |

## Ereignisse

Je Ereignis die Stufe und die Felder, die ein Aufruf höchstens setzt. Die Felder des Kerns kommen je nach Logger dazu.

### Pipeline der Tools

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `audit_withheld` | `warn` | `code` | Die Zeile eines Aufrufs kam nicht ganz in die Audit-Datei. Ecclium hält das Ergebnis zurück, der Aufruf endet mit `policy_denied`. |
| `pseudonym_keys_unavailable` | `warn` | keine | In `strict` fehlte der Schlüssel für die Pseudonyme eines Aufrufs. Der Aufruf endet mit einem Fehler. |
| `quota_file_full` | `warn` | keine | Ein Zähler passte nicht mehr in seine Datei im Ordner `quota` des Zustandsordners: Die Datei hätte 64 KiB überschritten, mehr als 1'000 Akteure an einem Tag gezählt, mehr als 64 Zähler der Schreibvorgänge eines Akteurs oder mehr Zähler einer eigenen Datei, als sie hält. Der Aufruf, der Lauf oder der Schreibvorgang endet wie bei jedem anderen Fehler des Stores, ein Lesen mit `sensitivity: special` und ein Schreibvorgang, den die Richtlinie begrenzt, laufen also nicht. Am nächsten UTC-Tag beginnt eine neue Datei. Die Zeile nennt weder Akteur noch Schlüssel. |
| `read_budget_exhausted` | `warn` | keine | Das Lesebudget des Akteurs für diesen UTC-Tag ist aufgebraucht. Der Aufruf endet mit `policy_denied`, ohne ChurchTools zu fragen. |
| `read_budget_unavailable` | `warn` | keine | Ecclium konnte das Lesebudget nicht zählen. Der Aufruf endet mit `policy_denied`, ohne ChurchTools zu fragen. |
| `tool_boundary_failed` | `warn` | keine | Für den Datenumschlag liess sich keine Grenze finden, die im Ergebnis nicht vorkommt. Das Ergebnis geht nicht hinaus. |
| `tool_call` | `info` | `code`, `durationMs` | Ein Aufruf eines Tools ist zu Ende, mit oder ohne Fehler. `code` nennt den Fehler, `durationMs` die Dauer. Zu jedem Aufruf gehört eine Zeile im Audit. |
| `tool_output_invalid` | `warn` | keine | Das Ergebnis eines Tools passte nicht zu seinem Schema, oder das Audit konnte eine Kennung darin nicht nennen. Es geht nicht hinaus. |
| `tool_pseudonym_failed` | `warn` | keine | In `strict` liess sich eine Kennung einer Person im Ergebnis nicht durch ihr Pseudonym ersetzen. Das Ergebnis geht nicht hinaus. |
| `tool_result_too_large` | `warn` | keine | Das Ergebnis eines Tools war grösser als 64 KiB, so wie der Client es erhielte. Ecclium kürzt nie, der Aufruf endet mit einem Fehler. |

### Lauf einer Routine

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `run_answer_refused` | `warn` | `count` | Die Antwort des Modells eines Laufs nannte eine Person, die nicht in seinen Daten stand, oder ein Text oder ein Name verletzte die ContentPolicy. `count` nennt die Zahl der Felder. Der Lauf schreibt nichts. |
| `run_model_answered` | `info` | `attempt`, `durationMs` | Das Modell eines Laufs hat eine Antwort gegeben, die zum Schema der Blöcke passt. `attempt` nennt die Zahl der Versuche, `durationMs` die Dauer. |
| `run_model_failed` | `warn` | `code`, `durationMs` | Der Aufruf des Modells eines Laufs scheiterte. `code` nennt den Fehler, `validation` eine Antwort, die nicht zum Schema passt, `durationMs` die Dauer. |
| `run_names_hidden` | `warn` | `count` | Die ContentPolicy wies Namen von Personen ab, die ein Lauf aus ChurchTools las, etwa einen Namen mit einem Punkt, der wie eine Webadresse aussieht. Der Bericht zeigt dafür «(Name nicht darstellbar)». `count` nennt die Zahl dieser Namen. Der Lauf geht weiter. |
| `run_page_ambiguous` | `warn` | keine | Zwei Seiten der Kategorie tragen den Titel, auf den ein Lauf schreiben soll. Der Lauf schreibt nichts. Nennen Sie in der Richtlinie die Seite mit ihrer GUID statt der Kategorie. |
| `run_page_missing` | `warn` | keine | Die Seite, auf die ein Lauf schreiben soll, steht nicht in ihrer Kategorie, das Konto des Laufs sieht sie nicht, oder die Kategorie hat mehr als 1000 Seiten, mehr als ein Lauf durchsucht. Ein Lauf legt keine Seite an, er schreibt nichts, und Ecclium versucht diese Auslösung nicht noch einmal. Legen Sie die Seite an, oder nennen Sie sie in der Richtlinie mit ihrer GUID. |
| `run_prompt_too_large` | `warn` | keine | Die Daten eines Laufs ergäben zusammen mit Prompt, Systemtext und Schema der Antwort eine Anfrage an das Modell über 1'984 KiB, 64 KiB unter der Grenze von 2 MiB des ausgehenden Wegs. Ecclium sendet sie nicht, und der Lauf endet endgültig mit `run_prompt_too_large`, im Audit mit `validation` und beim Runner mit dem Exit-Code 65. Ein späterer Versuch derselben Auslösung läse dieselben Daten. Verkleinern Sie die Eingaben der Routine, etwa mit einem kürzeren Zeitraum oder einem kleineren `maxItems`. |
| `run_read_failed` | `warn` | `code` | Ein Lauf einer Routine konnte eine Eingabe nicht lesen. `code` nennt den Fehler. Der Lauf endet, ohne das Modell zu fragen. |
| `run_read_limit` | `warn` | `count` | Ein Lauf einer Routine brauchte mehr Aufrufe, als eine Eingabe (200) oder ein Lauf (400) haben darf, oder ein Eintrag einer Quelle bekäme einen Aufruf, nachdem die Eingabe schon `maxItems` Einträge hat. `count` nennt die Aufrufe des Laufs oder die Einträge der Eingabe. Der Lauf endet endgültig, ohne das Modell zu fragen. |
| `run_rendered` | `info` | `count`, `durationMs` | Ein Lauf einer Routine hat seinen Abschnitt gerendert, und er besteht die ContentPolicy. `count` nennt die Zahl der Einträge der Blöcke, `durationMs` die Dauer des Laufs bis dahin. |
| `run_rights_drift` | `warn` | `count` | Das Konto eines Laufs hat Rechte, die keine seiner Routinen braucht, und die Richtlinie nennt heute keine Ausnahme dafür. `count` nennt die Zahl dieser Rechte, nie ihre Namen. Der Schreibvorgang kommt in die Freigabe-Warteschlange, ausser er wiederholt einen eigenen Abschnitt, und der Lauf endet nicht. |
| `run_rights_drift_accepted` | `warn` | `count` | Das Konto eines Laufs hat Rechte, die keine seiner Routinen braucht, aber die befristete Ausnahme `acceptRightsDrift` der Richtlinie gilt heute. `count` nennt die Zahl dieser Rechte. Die Rechte halten den Schreibvorgang nicht auf, und seine Zeile im Audit trägt `rightsDriftAccepted`. |
| `run_section_refused` | `warn` | keine | Der gerenderte Abschnitt eines Laufs verletzte die ContentPolicy, auch wenn jedes Feld für sich sie bestand, etwa durch den Text der Vorlage. Der Lauf schreibt nichts. |
| `run_write_failed` | `warn` | `code` | Der Abschnitt eines Laufs ist nicht geschrieben. `code` nennt den Fehler, etwa `policy_denied` für einen Kill-Switch, `not_found` für eine Seite, die fehlt, und `conflict` für eine Seite, die es in ihrer Kategorie zweimal gibt oder die sich zweimal vor dem Schreiben geändert hat. Ob ein späterer Lauf es noch einmal versucht, hängt vom Grund ab, nicht allein vom Code: `policy_denied` nach einem Fehler im Audit und `conflict` für eine geänderte Seite sind vorübergehend, ein Kill-Switch und eine doppelte Seite endgültig. |
| `run_write_queued` | `info` | keine | Der Abschnitt eines Laufs wartet in der Freigabe-Warteschlange auf den Betreiber, etwa weil eine Grenze der Richtlinie erreicht ist, das Ziel umbenannt wurde, das Konto zu weite Rechte hat oder eine Person den Abschnitt der Periode geändert hat. Geschrieben ist nichts. |
| `run_write_retried` | `info` | `code` | Die Seite eines Laufs hat sich zwischen dem Plan und dem Lesen unmittelbar vor dem Schreiben geändert, bevor etwas gesendet war. Der Lauf liest sie neu und versucht es genau einmal noch. `code` ist `conflict`. |
| `run_write_skipped` | `info` | keine | Die Seite trägt den Abschnitt dieser Routine und Periode schon mit demselben Text und gültigem Prüfcode. Der Lauf schreibt nichts und gilt als erledigt. |
| `run_written` | `info` | `durationMs` | Ein Lauf einer Routine hat seinen Abschnitt ins Wiki geschrieben, und das Lesen danach zeigt ihn wie geplant. `durationMs` nennt die Dauer des Schreibens. |

### Write-Guard

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `adoption_call` | `info` | `code`, `durationMs` | Eine Übernahme mit `ecclium marker adopt` ist zu Ende, als Vorschau oder mit `--confirm`, mit oder ohne Fehler. `code` nennt den Fehler, `durationMs` die Dauer. Zu jeder Übernahme gehört eine Zeile vom Typ `adoption` im Audit. Text der Seite und Zeilen der Kennzeichnung stehen nie darin. |
| `content_contact` | `warn` | keine | Ein Text enthält eine E-Mail-Adresse, Telefonnummer, IBAN oder AHV-Nummer, die nicht in `interactive.contacts` der Richtlinie steht. Der Aufruf endet ohne Schreiben. |
| `content_html` | `warn` | keine | Ein Text enthält HTML, einen Kommentar oder einen Verweis auf ein Zeichen wie `&amp;`. Der Aufruf endet ohne Schreiben. |
| `content_image` | `warn` | keine | Ein Text enthält ein Bild. Der Aufruf endet ohne Schreiben. |
| `content_link` | `warn` | keine | Ein Text enthält einen Link. Der Aufruf endet ohne Schreiben. |
| `content_marking` | `warn` | keine | Ein Text enthält eine Zeile, die sich als Kennzeichnung von Ecclium liest: bei einer neuen Seite oder einem Abschnitt jede, bei einer Änderung einer Seite eine, die die Seite nicht schon hat. Diese Zeile setzt nur der Kern. Der Aufruf endet ohne Schreiben. |
| `content_masked` | `warn` | keine | Ein Text enthält eine Maske der Schwärzung, ein Pseudonym oder die Grenze eines Datenumschlags. Der Aufruf endet ohne Schreiben. |
| `content_mention` | `warn` | keine | Ein Text erwähnt eine Person mit einem Link. Der Aufruf endet ohne Schreiben. |
| `content_reference` | `warn` | keine | Ein Text enthält eine Referenz oder Fussnote in Markdown. Der Aufruf endet ohne Schreiben. |
| `content_too_deep` | `warn` | keine | Ein Text verschachtelt Listen oder Hervorhebung tiefer als erlaubt. Der Aufruf endet ohne Schreiben. |
| `content_too_long` | `warn` | keine | Ein Text eines Schreibvorgangs ist länger als 64 KiB oder hat mehr als 2000 Sternchen, Unterstriche, Tilden und Ausrufezeichen. Der Aufruf endet ohne Schreiben, der Grund steht in `contentViolations` des Audits. |
| `content_unparsable` | `warn` | keine | Die ContentPolicy konnte einen Text nicht als Markdown lesen oder las seine geschriebene Form anders. Der Aufruf endet ohne Schreiben. |
| `content_unsupported` | `warn` | keine | Ein Text nutzt Markdown ausserhalb der erlaubten Teilmenge, oder ein Titel enthält Zeichen von Markdown oder mehr als eine Zeile. Der Aufruf endet ohne Schreiben. |
| `content_web_address` | `warn` | keine | Ein Text enthält etwas, das eine Darstellung als Webadresse verlinken könnte. Der Aufruf endet ohne Schreiben. |
| `marking_changed` | `warn` | keine | Auf der Seite steht ein Abschnitt mit der Kennzeichnung des Abschnitts, den Ecclium anhängen soll, aber jemand hat ihn seither geändert. Ob es eine Wiederholung ist, entscheidet der Betreiber: Der Schreibvorgang kommt in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. |
| `marking_repeated` | `info` | keine | Auf der Seite steht derselbe Abschnitt schon als eigener von Ecclium, mit der Kennzeichnung desselben Tages. Ecclium hängt ihn nicht ein zweites Mal an, der Aufruf endet mit `skipped`. |
| `policy_count_unavailable` | `warn` | keine | Ecclium konnte einen Schreibvorgang nicht gegen die Grenze der Richtlinie zählen, etwa ohne Ordner für den Zustand. Beim Planen kommt der Schreibvorgang in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. Bei der Prüfung unmittelbar vor dem Senden endet er mit `policy_denied`, und Ecclium schreibt nicht. Nur nach einer Freigabe mit `ecclium queue approve` schreibt Ecclium trotzdem, weil die Freigabe auch die Grenze ersetzt, und der Schreibvorgang fehlt dann im Zähler des Tages. |
| `policy_limit_reached` | `warn` | keine | Die Grenze der Schreibvorgänge dieses Tools auf dieses Ziel für den UTC-Tag ist erreicht. Beim Planen kommt der Schreibvorgang in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. Bei der Prüfung unmittelbar vor dem Senden endet er mit `policy_denied`. In keinem Fall schreibt Ecclium. |
| `policy_name_changed` | `warn` | keine | Das Ziel in ChurchTools trägt nicht mehr den Namen, den die Richtlinie erwartet, oder sein Name ist nicht zu lesen. Gezählt wird nichts. Beim Planen kommt der Schreibvorgang in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. Bei der Prüfung unmittelbar vor dem Senden endet er mit `policy_denied`. In keinem Fall schreibt Ecclium. |
| `policy_no_entry` | `warn` | keine | Die Richtlinie hat Einträge, aber keiner deckt dieses Tool und dieses Ziel. Beim Planen kommt der Schreibvorgang in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. Bei der Prüfung unmittelbar vor dem Senden endet er mit `policy_denied`. In keinem Fall schreibt Ecclium. |
| `policy_not_interactive` | `warn` | keine | Ein Schreibvorgang kam ausserhalb des interaktiven Modus und aus keinem Lauf einer Routine. Ecclium schreibt ihn nicht, der Aufruf endet mit `policy_denied`. |
| `policy_queue_only` | `warn` | keine | Die Richtlinie schickt diese Art von Schreibvorgang immer in die Warteschlange der Freigaben, etwa einen in eine Gruppe oder einen Dienst. Beim Planen kommt der Schreibvorgang in die Freigabe-Warteschlange, ohne Warteschlange endet er mit `confirmation_required`. Bei der Prüfung unmittelbar vor dem Senden endet er mit `policy_denied`. In keinem Fall schreibt Ecclium. |
| `queue_reject_call` | `info` | `code`, `durationMs` | Eine Abweisung mit `ecclium queue reject` ist zu Ende, mit oder ohne Fehler. `code` nennt den Fehler, `durationMs` die Dauer. Zu jeder gehört eine Zeile vom Typ `approval` im Audit. Inhalt des Eintrags steht nie darin. |
| `snapshot_failed` | `warn` | `code` | Ecclium konnte vor dem Senden den bisherigen Stand nicht als Snapshot festhalten. Der Schreibvorgang geht nicht an ChurchTools und endet mit `failed`. `code` ist `internal`. |
| `snapshot_incomplete` | `warn` | `code` | Nach dem Anlegen einer Seite, eines Termins oder einer Buchung konnte Ecclium Kennung und Version nicht im Snapshot ergänzen. Das Angelegte bleibt, sein Snapshot aber unvollständig, und `ecclium undo` kann es nicht zurücknehmen. `code` ist `internal`. |
| `undo_call` | `info` | `code`, `durationMs` | Eine Rücknahme mit `ecclium undo` ist zu Ende, mit oder ohne Fehler. `code` nennt den Fehler, `durationMs` die Dauer. Zu jeder Rücknahme gehört eine Zeile vom Typ `undo` im Audit. Text einer Seite und Felder eines Termins oder einer Buchung stehen nie darin. |
| `write_answer_refused` | `warn` | `code` | Die Antwort auf eine Rückfrage gehört nicht zu diesem Aufruf: anderes Tool, andere Eingabe, anderer Akteur oder ein Zustand in fremder Form. Ecclium schreibt nichts, der Aufruf endet mit `confirmation_required`. |
| `write_answer_replayed` | `warn` | `code` | Eine Antwort auf eine Rückfrage oder ein Token von `ct_write_confirm` kam ein zweites Mal. Ecclium schreibt nichts, der Aufruf endet mit `confirmation_required`. |
| `write_audit_failed` | `error` | keine | Die Zeile eines Aufrufs, der womöglich geschrieben hat, erreichte die Audit-Datei nicht. Bis zum Neustart des Servers plant und schreibt der Write-Guard nichts mehr. |
| `write_committed` | `info` | keine | Ein Schreibvorgang ist geschrieben und gelesen: Die Version ist die geplante, und Text oder Felder sind die gesendeten. Löscht eine Rücknahme einen Termin oder eine Buchung, ist das Gelöschte weg. |
| `write_conflict` | `warn` | `code` | Das Ziel eines Schreibvorgangs hat sich seit dem Plan oder seit dem Einreihen in die Freigabe-Warteschlange geändert, bei einer Freigabe auch nur, was seine Zusammenfassung über das Ziel sagt, oder es liest sich nach dem Schreiben nicht wie geplant. `code` ist `conflict`. |
| `write_echo_refused` | `warn` | `code` | Eine Bestätigung mit `ct_write_confirm` gilt nicht: Das Token ist ungültig, abgelaufen oder für einen anderen Akteur, die Zusammenfassung ist nicht die von Ecclium, oder der Plan lässt das Echo nicht zu. Ecclium schreibt nichts, der Aufruf endet mit `confirmation_required`. |
| `write_not_confirmed` | `info` | `code` | Die Person hat eine Rückfrage abgelehnt, abgebrochen oder nicht mit «Ja» angenommen. Ecclium schreibt nichts, der Aufruf endet mit `confirmation_required`. |
| `write_outcome_unknown` | `warn` | `code` | Nach einem Fehler beim Schreiben ist offen, ob die Änderung ChurchTools erreicht hat, und das Lesen danach konnte es nicht klären. Das Ziel ist von Hand zu prüfen. |
| `write_plan_gone` | `warn` | `code` | Der Plan zu einer Antwort auf eine Rückfrage oder zu einem Token von `ct_write_confirm` liegt nicht mehr vor, etwa weil er kurz vor der Antwort ablief. Ecclium schreibt nichts, der Aufruf endet mit `confirmation_required`. Eine Antwort nach zehn Minuten oder nach einem Neustart weist schon das SDK ab, nur mit `mcp_server_error` und ohne Zeile im Audit. |
| `write_plans_full` | `warn` | `code` | 100 Schreibvorgänge warten in diesem Prozess schon auf eine Bestätigung. Ein neuer Plan endet mit `policy_denied`, bis ältere beantwortet oder nach zehn Minuten verfallen sind. |
| `write_queue_failed` | `warn` | `code` | Ecclium konnte einen Eintrag der Freigabe-Warteschlange nicht festhalten, zählen oder entscheiden, oder einen Entscheid nicht im Zähler der Entscheide zählen. Geschrieben ist nichts, `code` ist `internal`. |
| `write_queue_full` | `warn` | `code` | Für diesen Mandanten warten schon 100 Einträge in der Freigabe-Warteschlange. Der Schreibvorgang wird weder geschrieben noch eingereiht, `code` ist `policy_denied`. |
| `write_queue_share_full` | `warn` | `code` | Für den Akteur des Aufrufs warten schon 20 Einträge in der Freigabe-Warteschlange, etwa für ein Token über HTTP oder eine Routine. Der Schreibvorgang wird weder geschrieben noch eingereiht, `code` ist `policy_denied`. Andere Akteure reihen weiter ein, bis 100 Einträge des Mandanten warten. |
| `write_queued` | `info` | keine | Ein Schreibvorgang wartet als verschlüsselter Eintrag in der Freigabe-Warteschlange auf den Betreiber, unter der Kennung der Zeile seines Aufrufs im Audit. Geschrieben ist nichts. |
| `write_refused` | `warn` | `code` | Der Write-Guard plant oder schreibt nicht: Schreiben ist gesperrt oder nicht zu prüfen, die Art des Schreibvorgangs läuft nicht, die Rechte des Kontos sind nicht zu lesen, oder die Uhr weicht mehr als fünf Minuten von ChurchTools ab. `code` nennt den Fehler. |

### Lesender Zugriff über den Kern

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `read_names_refused` | `warn` | `code` | Ein Tool, das Namen anderer Personen nicht meldet, wollte Einteilungen in Dienste lesen. Ecclium weist das ab. |
| `read_operation_collision` | `warn` | `code` | Die Antwort einer Operation liess sich nicht eindeutig maskiert schreiben. Sie geht nicht hinaus. |
| `read_operation_refused` | `warn` | `code` | Ein anderes Tool als `ct_api_execute_read` wollte den lesenden Zugriff auf die API nutzen. Ecclium weist das ab. |
| `read_operation_too_large` | `warn` | `code` | Die Antwort einer Operation war maskiert zu gross für ein Ergebnis. Sie geht nicht hinaus. |
| `read_search_refused` | `warn` | `code` | Ein Tool, das nicht als besonders schützenswert eingestuft ist, wollte Personen oder Gruppen lesen. Ecclium weist das ab. |

### Mount und Prompts

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `mcp_call_failed` | `error` | keine | Ein Aufruf eines Tools scheiterte im Mount, etwa an einem Ergebnis ohne die Marke der Maskierung. Der Client erhält `internal`. |
| `mcp_http_error` | `error` | keine | Der Handler des MCP-SDK meldete beim Betrieb über HTTP einen Fehler. Die Meldung des SDK steht nicht in der Zeile, weil sie Text des Clients enthalten kann. |
| `mcp_server_error` | `error` | keine | Das MCP-SDK meldete einen Fehler des Servers. Die Meldung des SDK steht nicht in der Zeile, weil sie Text des Clients enthalten kann. |
| `mcp_stdio_error` | `error` | keine | Die Verbindung über stdio meldete einen Fehler. |
| `mcp_validator_refused` | `error` | keine | Code wollte ein JSON Schema mit dem Prüfer des MCP-SDK übersetzen, was der Mount nie tut. Der Prüfer hat abgelehnt. |
| `prompt_refused` | `warn` | `prompt`, `code` | Ein Prompt wurde mit Argumenten abgerufen, die er nicht annimmt. `prompt` nennt ihn, nie den Wert eines Arguments. |
| `prompt_served` | `info` | `prompt` | Ein Prompt wurde abgerufen. `prompt` nennt ihn. |
| `prompt_unknown` | `warn` | keine | Ein Prompt, den es nicht gibt, wurde abgerufen. |

### Client für ChurchTools

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `churchtools_agenda_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über den Ablauf eines Events die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_agenda_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf den Ablauf eines Events nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_agenda_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über den Ablauf eines Events nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_appointment_create_missing` | `warn` | `code`, `status` | ChurchTools kennt den Kalender nicht, in dem Ecclium einen Termin anlegen wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_appointment_create_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf das Anlegen eines Termins nicht angenommen, etwa weil sie keine Kennung oder einen anderen Kalender nannte. Der Termin kann trotzdem entstanden sein. |
| `churchtools_appointment_create_status` | `warn` | `code`, `status` | ChurchTools hat auf das Anlegen eines Termins nicht mit 201 geantwortet. `status` nennt den Status, `code` den Fehler. Ob ChurchTools trotzdem geschrieben hat, zeigt erst das Lesen danach. |
| `churchtools_appointment_delete_missing` | `warn` | `code`, `status` | ChurchTools kennt den Termin nicht mehr, den Ecclium zurücknehmen wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_appointment_delete_status` | `warn` | `code`, `status` | ChurchTools hat auf das Löschen eines Termins, den Ecclium angelegt hatte, nicht mit 204 geantwortet. `status` nennt den Status, `code` den Fehler. Ob ChurchTools trotzdem gelöscht hat, zeigt erst das Lesen danach. |
| `churchtools_appointment_foreign` | `warn` | `code` | Die Antwort auf einen Termin nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_appointment_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über einen Termin die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_appointment_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf einen Termin nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_appointment_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über einen Termin nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_appointment_update_missing` | `warn` | `code`, `status` | ChurchTools kennt den Termin oder seinen Kalender nicht, den Ecclium ändern wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_appointment_update_status` | `warn` | `code`, `status` | ChurchTools hat auf das Ändern eines Termins nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler. Ob ChurchTools trotzdem geschrieben hat, zeigt erst das Lesen danach. |
| `churchtools_appointments_foreign` | `warn` | `code` | Die Antwort auf die Termine von Kalendern nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_appointments_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Termine von Kalendern nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_appointments_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Termine von Kalendern nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_booking_create_missing` | `warn` | `code`, `status` | ChurchTools kennt die Ressource nicht, für die Ecclium eine Buchung anfragen wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_booking_create_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf das Anfragen einer Buchung nicht angenommen, etwa weil sie keine Kennung oder eine andere Ressource nannte. Die Buchung kann trotzdem entstanden sein. |
| `churchtools_booking_create_status` | `warn` | `code`, `status` | ChurchTools hat auf das Anfragen einer Buchung nicht mit 201 geantwortet. `status` nennt den Status, `code` den Fehler. Bei 422 bucht ChurchTools die Ressource nur zusammen mit einem Termin. Ob ChurchTools trotzdem geschrieben hat, zeigt erst das Lesen danach. |
| `churchtools_booking_delete_missing` | `warn` | `code`, `status` | ChurchTools kennt die Buchung nicht mehr, die Ecclium zurücknehmen wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_booking_delete_status` | `warn` | `code`, `status` | ChurchTools hat auf das Löschen einer Buchung, die Ecclium angefragt hatte, nicht mit 204 geantwortet. `status` nennt den Status, `code` den Fehler. Ob ChurchTools trotzdem gelöscht hat, zeigt erst die Liste der Buchungen ihres Tages. |
| `churchtools_booking_foreign` | `warn` | `code` | Die Antwort auf eine Buchung nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_booking_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über eine Buchung die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_booking_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf eine Buchung nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_booking_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über eine Buchung nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_bookings_foreign` | `warn` | `code` | Die Antwort auf die Buchungen einer Ressource nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_bookings_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Buchungen einer Ressource nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_bookings_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Buchungen einer Ressource nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_calendar_input_refused` | `warn` | `code` | Ecclium hat eine Eingabe für Kalender, Termine oder Ressourcen abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_calendar_write_refused` | `warn` | `code` | Ecclium hat eine Eingabe zum Schreiben eines Termins oder einer Buchung oder zum Lesen für einen solchen Plan abgewiesen, etwa einen Titel, eine Zeit oder eine Kennung, bevor es ChurchTools fragte. |
| `churchtools_calendars_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Kalender nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_calendars_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Kalender nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_context_mismatch` | `error` | `code` | Ein Aufruf hatte einen anderen Mandanten als der Client. Das ist ein Fehler im Code, Ecclium fragt ChurchTools nicht. |
| `churchtools_event_assignments_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über die Einteilungen eines Events die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_event_assignments_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Einteilungen eines Events nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_event_assignments_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Einteilungen eines Events nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_event_input_refused` | `warn` | `code` | Ecclium hat eine Eingabe für Events oder Dienste abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_event_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über ein Event die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_event_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf ein Event nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_event_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über ein Event nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_events_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Events eines Zeitraums nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_events_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Events eines Zeitraums nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_group_members_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über die Mitglieder einer Gruppe die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_group_members_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Mitglieder einer Gruppe nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_group_members_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Mitglieder einer Gruppe nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_group_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über eine Gruppe die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_group_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf eine Gruppe nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_group_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über eine Gruppe nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_groups_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Suche nach Gruppen nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_groups_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Suche nach Gruppen nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_groups_term_refused` | `warn` | `code` | Ecclium hat einen Suchbegriff für die Suche nach Gruppen abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_operation_answer_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf eine Operation über `ct_api_execute_read` nicht angenommen, etwa weil sie kein Objekt war oder zu viele Elemente hatte. |
| `churchtools_operation_input_refused` | `warn` | `code` | Ecclium hat einen Wert in Pfad oder Query einer Operation abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_operation_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über eine Operation über `ct_api_execute_read` die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_operation_refused` | `warn` | `code` | Eine Operation, die der Katalog der Escape Hatch nicht freigibt, wurde verlangt. Ecclium fragt ChurchTools nicht. |
| `churchtools_operation_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über eine Operation über `ct_api_execute_read` nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_operation_too_large` | `warn` | `code` | Die Antwort auf eine Operation war grösser als ihre Grenze. |
| `churchtools_operation_unknown` | `warn` | `code` | Eine Operation, die der Katalog der Escape Hatch nicht kennt, wurde verlangt. Ecclium fragt ChurchTools nicht. |
| `churchtools_permissions_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Rechte des Dienstkontos nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_permissions_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Rechte des Dienstkontos nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_permissions_unknown` | `warn` | keine | Die Rechte des Dienstkontos hatten eine Form, die Ecclium nicht kennt. `ct_whoami` nennt sie dann nicht. |
| `churchtools_person_groups_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über die Gruppen einer Person die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_person_groups_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Gruppen einer Person nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_person_groups_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Gruppen einer Person nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_person_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über eine Person die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_person_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf eine Person nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_person_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über eine Person nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_persons_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Suche nach Personen nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_persons_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Suche nach Personen nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_persons_term_refused` | `warn` | `code` | Ecclium hat einen Suchbegriff für die Suche nach Personen abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_read_input_refused` | `warn` | `code` | Ecclium hat eine Kennung zum Lesen einer Person oder Gruppe abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_resource_types_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Arten von Ressourcen nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_resource_types_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Arten von Ressourcen nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_resources_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Ressourcen nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_resources_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Ressourcen nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_search_foreign` | `warn` | `code` | Die Antwort auf die globale Suche nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_search_input_refused` | `warn` | `code` | Ecclium hat eine Eingabe für die globale Suche abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_search_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die globale Suche nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_search_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die globale Suche nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_search_term_refused` | `warn` | `code` | Ecclium hat einen Suchbegriff abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_service_groups_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Dienstgruppen nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_service_groups_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Dienstgruppen nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_services_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Dienste nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_services_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Dienste nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_song_input_refused` | `warn` | `code` | Ecclium hat eine Eingabe für Songs abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_song_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über einen Song die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_song_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf einen Song nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_song_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über einen Song nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_songs_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Suche nach Songs nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_songs_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Suche nach Songs nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_throttled` | `warn` | `code` | Die eigene Drosselung von Ecclium hat eine Anfrage an ChurchTools zurückgehalten. Der Aufruf endet mit `rate_limited`. |
| `churchtools_whoami_anonymous` | `warn` | `code` | ChurchTools hat das Token keinem Konto zugeordnet oder simuliert ein anderes Konto. Der Aufruf endet mit `auth`. |
| `churchtools_whoami_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf das Dienstkonto selbst (`whoami`) nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_whoami_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über das Dienstkonto selbst (`whoami`) nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_wiki_categories_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Kategorien des Wikis nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_wiki_categories_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Kategorien des Wikis nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_wiki_input_refused` | `warn` | `code` | Ecclium hat eine Eingabe für das Wiki abgewiesen, bevor es ChurchTools fragte. |
| `churchtools_wiki_page_create_missing` | `warn` | `code`, `status` | ChurchTools kennt die Kategorie nicht, in der Ecclium eine Seite anlegen wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_wiki_page_create_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf das Anlegen einer Seite im Wiki nicht angenommen, etwa weil sie keine Kennung der Seite nannte. Die Seite kann trotzdem entstanden sein. |
| `churchtools_wiki_page_create_status` | `warn` | `code`, `status` | ChurchTools hat auf das Anlegen einer Seite im Wiki nicht mit 201 geantwortet. `status` nennt den Status, `code` den Fehler. Bei 400 steht in der Kategorie womöglich schon eine Seite mit diesem Titel. Ob ChurchTools trotzdem geschrieben hat, zeigt erst das Lesen danach. |
| `churchtools_wiki_page_missing` | `warn` | `code`, `status` | ChurchTools kennt beim Lesen über eine Seite des Wikis die Kennung nicht (404). Der Aufruf endet mit `not_found`. |
| `churchtools_wiki_page_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf eine Seite des Wikis nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_wiki_page_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über eine Seite des Wikis nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_wiki_page_update_missing` | `warn` | `code`, `status` | ChurchTools kennt die Seite oder ihre Kategorie nicht, die Ecclium ändern wollte (404). Der Aufruf endet mit `not_found`. |
| `churchtools_wiki_page_update_status` | `warn` | `code`, `status` | ChurchTools hat auf das Ändern einer Seite im Wiki nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler. Ob ChurchTools trotzdem geschrieben hat, zeigt erst das Lesen danach. |
| `churchtools_wiki_pages_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Seiten einer Kategorie des Wikis nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_wiki_pages_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Seiten einer Kategorie des Wikis nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_wiki_search_foreign` | `warn` | `code` | Die Antwort auf die Suche im Wiki nannte Einträge, nach denen nicht gefragt war. Ecclium hat sie abgewiesen. |
| `churchtools_wiki_search_refused` | `warn` | `code` | Ecclium hat die Antwort von ChurchTools auf die Suche im Wiki nicht angenommen, etwa weil sie nicht zum Schema passte. |
| `churchtools_wiki_search_status` | `warn` | `code`, `status` | ChurchTools hat auf das Lesen über die Suche im Wiki nicht mit 200 geantwortet. `status` nennt den Status, `code` den Fehler des Aufrufs. |
| `churchtools_wiki_write_input_refused` | `warn` | `code` | Ecclium hat einen Titel, einen Text oder eine Kennung zum Schreiben im Wiki abgewiesen, bevor es ChurchTools fragte. |

### Ausgehender Weg

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `http_aborted` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Anfrage wurde abgebrochen, etwa weil der Client den Aufruf beendet hat. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_auth_refused` | `warn` | `reason` | Eine Anfrage über HTTP kam ohne gültige Anmeldung. Sie erhielt 401, bevor ihr Körper gelesen wurde, bei `keys` 503 mit `Retry-After: 30`. `reason` nennt den Grund: ohne Kopfzeile `Authorization` (`missing`), mit einem anderen Verfahren als `Bearer` (`scheme`), ein Token in falscher Form (`form`) oder mit falscher Prüfsumme (`checksum`), unbekannt oder widerrufen (`unknown`), abgelaufen (`expired`), noch nicht gültig (`not_yet_valid`), die Datei der Tokens fehlt, ist nicht lesbar oder ungültig (`tokens_file`, `ecclium token list` nennt das Problem), oder die Prüfung selbst scheiterte (`failed`). Für ein JWT im OAuth-Modus dazu: ein Algorithmus, der nicht eingestellt ist (`algorithm`), ein falscher Typ (`type`), kein passender Schlüssel (`key`), eine Signatur, die nicht stimmt (`signature`), ein fremder Aussteller (`issuer`), eine andere Adresse als Audience (`audience`), ein Subjekt, das nicht neutral ist (`subject`), kein bekannter Scope (`scope`), abgelaufen bei gültiger Signatur, richtigem Aussteller und richtiger Audience (`jwt_expired`) oder keine Schlüssel des Anmeldediensts, die der Server benutzen darf (`keys`). Der Client erhält bei jedem Grund ausser `keys` dieselbe Antwort. Bei `form`, `checksum`, `unknown`, `expired`, `not_yet_valid`, `algorithm`, `type`, `key`, `signature`, `issuer`, `audience`, `subject` und `scope` steht der Fehlversuch zusätzlich als Zeile vom Typ `auth` im Audit, höchstens 60 je Minute ([Audit-Ereignisse](audit-events.md)). Den Namen eines Tokens nennt diese Logzeile nie. |
| `http_body_batch` | `warn` | keine | Der Körper einer Anfrage über HTTP war eine Liste von JSON-RPC-Nachrichten. Der Server nimmt je Anfrage eine Nachricht an, wie die Spezifikation von MCP seit der Version 2025-06-18. Sie erhielt 400. |
| `http_body_not_json` | `warn` | keine | Ein `POST` über HTTP kam ohne JSON als Typ des Inhalts. Es erhielt 415. |
| `http_body_too_deep` | `warn` | keine | Der Körper einer Anfrage über HTTP verschachtelte tiefer als 64 Ebenen. Sie erhielt 400. |
| `http_body_too_large` | `warn` | keine | Der Körper einer Anfrage über HTTP war grösser als 1 MiB. Sie erhielt 413, ohne dass er ganz gelesen wurde. |
| `http_body_unparsable` | `warn` | keine | Der Körper einer Anfrage über HTTP war kein gültiges JSON. Sie erhielt 400. |
| `http_body_unreadable` | `warn` | keine | Der Körper einer Anfrage über HTTP liess sich nicht lesen, etwa weil die Verbindung abbrach. Sie erhielt 400. |
| `http_client_error` | `warn` | keine | Node.js konnte eine Anfrage über HTTP nicht lesen: Kopfzeilen über 16 KiB (431), zu lange Erweiterungen eines Stücks des Körpers (413), Kopfzeilen nicht innerhalb von 10 Sekunden oder die ganze Anfrage nicht innerhalb von 120 Sekunden (408) oder eine Form, die das Protokoll nicht erlaubt (400). Beendet oder kappt der Client die Verbindung mitten in einer Anfrage, schreibt das keine Zeile und erhält keine Antwort. |
| `http_closed` | `info` | `count` | Der Server über HTTP hat nach einem Signal geschlossen. Das Feld `count` nennt, wie viele Zeilen nicht auf stderr kamen. Es ist die letzte Zeile des Prozesses. |
| `http_connect` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Es kam keine Verbindung zu ChurchTools, zum Anbieter des Modells, zum Dienst des Pings oder zum Anmeldedienst zustande. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_encoding` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Antwort hatte eine Kodierung, die der ausgehende Weg nicht annimmt. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_failed` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Anfrage scheiterte aus einem anderen Grund im Netz. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_host_refused` | `warn` | keine | Eine Anfrage über HTTP nannte in `Host` einen Namen, für den der Server nicht antwortet. Sie erhielt 403, bevor die Anmeldung geprüft wurde. |
| `http_internal_error` | `error` | keine | Die Anwendung des Servers über HTTP scheiterte selbst. Der Client erhielt 500 mit einem festen Satz. |
| `http_interrupted` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Verbindung brach ab, bevor die Antwort ganz da war. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_last_use_failed` | `warn` | keine | Der Server konnte den Tag der letzten Verwendung eines Bearer-Tokens nicht im Zustandsordner festhalten, etwa weil der Ordner `quota` fehlt, eine Sperre nicht frei wurde, der Store nicht in fünf Sekunden antwortete oder die Datei `<Mandant>.last-use.json` nicht die Form hat, die Ecclium schreibt. Die Anmeldung gilt trotzdem. Bis die Datei wieder gilt oder entfernt ist, schreibt jede Anmeldung mit einem Token diese Zeile. Die Zeile nennt das Token nicht. |
| `http_last_use_not_pruned` | `warn` | keine | Der Server über HTTP konnte die Tage der letzten Verwendung, die mehr als 365 Tage zurückliegen, nicht entfernen, etwa weil eine Sperre nicht frei wurde oder die Datei `<Mandant>.last-use.json` nicht die Form hat, die Ecclium schreibt. Der Server läuft weiter und versucht es am nächsten UTC-Tag wieder. |
| `http_last_use_pruned` | `info` | `count` | Der Server über HTTP hat beim Start oder an einem neuen UTC-Tag Tage der letzten Verwendung entfernt, die mehr als 365 Tage zurückliegen. Das Feld `count` nennt, wie viele. |
| `http_lines_limited` | `warn` | keine | In einer Minute kamen mehr als 60 Anfragen über HTTP, die vor der Anmeldung eine Zeile ohne eigene Grenze schreiben: `http_host_refused`, `http_origin_refused` und `http_auth_refused` mit einem Grund, der nicht gegen die Adresse des Clients zählt (`missing`, `scheme`, `jwt_expired`, `keys`, `tokens_file`, `failed`). Bis zum Ende des Fensters von 60 Sekunden, das mit der ersten Zeile begann, schreibt der Server keine weitere solche Zeile, damit ein Client ohne Token die Platte des Logs nicht füllt; die Antworten bleiben gleich, und die Metriken zählen sie weiter. Die Zeile steht einmal je Fenster und nennt keine Adresse. |
| `http_listen_refused` | `warn` | keine | Ein Client verlangte über HTTP `subscriptions/listen`. Der Server bietet keine Abonnements an und antwortete mit einem Fehler, bevor das SDK die Anfrage sah. |
| `http_not_ready` | `warn` | keine | ChurchTools antwortete auf die Frage von `/readyz` nach dem Konto des Servers nicht mit dem Konto, nicht in zehn Sekunden, oder die eigene Drosselung hatte keinen Platz frei, nachdem es vorher geantwortet hatte oder noch nie gefragt worden war. `/readyz` antwortet nun mit 503. Den Grund nennen die Zeilen des Clients davor, etwa `churchtools_whoami_status` oder `churchtools_throttled`. Die Zeile steht nur beim Wechsel, höchstens einmal je Minute. |
| `http_origin_refused` | `warn` | keine | Eine Anfrage über HTTP kam mit einem `Origin`, den der Server nicht annimmt. Sie erhielt 403, bevor die Anmeldung geprüft wurde. |
| `http_principals_full` | `warn` | keine | In einer Minute schickten mehr als 10'000 angemeldete Prinzipale Anfragen über HTTP. Jeder weitere zählt bis zum Ende des Fensters in einem gemeinsamen Zähler. Die Zeile steht einmal je Fenster des gemeinsamen Zählers. |
| `http_proxy` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Der Proxy aus `ECCLIUM_EGRESS_PROXY` hat den Tunnel zu ChurchTools, zum Anbieter des Modells, zum Dienst des Pings oder zum Anmeldedienst abgewiesen oder vor seiner Antwort abgebrochen, meist weil das Ziel nicht auf seiner Liste steht ([ADR 0035](adr/0035-proxy-und-grenze-im-netz.md)). `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_ready` | `info` | keine | ChurchTools antwortete auf die Frage von `/readyz` nach dem Konto des Servers, nachdem es vorher nicht geantwortet hatte oder noch nie gefragt worden war. `/readyz` antwortet nun mit 200. Die Zeile steht nur beim Wechsel, höchstens einmal je Minute. |
| `http_redirect` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | ChurchTools, der Anbieter des Modells, der Dienst des Pings oder der Anmeldedienst hat auf eine andere Adresse verwiesen. Der ausgehende Weg folgt keinem Verweis. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_refused` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Der ausgehende Weg hat das Ziel einer Anfrage abgewiesen, bevor er etwas sendete. Das ist ein Fehler im Code, nie im Netz. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_request_malformed` | `warn` | keine | Eine Anfrage über HTTP nannte kein Ziel in Form eines Pfads, etwa die vollständige Adresse, die nur ein Proxy annimmt, verlangte mit `CONNECT` einen Tunnel oder hatte Kopfzeilen oder eine Methode, die der Server nicht lesen kann. Sie erhielt 400. |
| `http_requests_limited` | `warn` | keine | Ein Token schickte in einem Fenster von 60 Sekunden mehr Anfragen über HTTP, als `ECCLIUM_HTTP_REQUESTS_PER_MINUTE` erlaubt, voreingestellt 120. Die Anfrage und jede weitere bis zum Ende des Fensters erhielt 429 mit `Retry-After`, bevor ihr Körper gelesen wurde. Die Zeile steht einmal je Token und Fenster und nennt das Token nicht. |
| `http_response` | `info` | `durationMs`, `method`, `purpose`, `status` | ChurchTools, der Anbieter des Modells, der Dienst des Pings oder der Anmeldedienst hat geantwortet. `method` nennt die Methode der Anfrage, `status` den Status, `durationMs` die Dauer, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. Die Adresse nennt keine Zeile. |
| `http_scope_refused` | `warn` | keine | Eine Anmeldung, die nur lesen darf, rief über HTTP ein Schreib-Tool auf. Die Pipeline hat den Aufruf abgelehnt und im Audit verzeichnet, der Client erhielt danach 403 mit `insufficient_scope`. |
| `http_server_error` | `error` | keine | Der Server über HTTP meldete nach dem Start einen Fehler, etwa weil keine Verbindung mehr angenommen werden konnte. Er läuft weiter. |
| `http_sign_in_addresses_full` | `warn` | keine | Gescheiterte Anmeldungen kamen in einer Minute von mehr als 10'000 Adressen. Jede weitere Adresse zählt bis zum Ende des Fensters in einem gemeinsamen Zähler mit derselben Grenze, damit viele Adressen den Speicher nicht füllen. Die Zeile steht einmal je Fenster des gemeinsamen Zählers. |
| `http_sign_ins_limited` | `warn` | keine | Von einer Adresse kamen in einem Fenster von 60 Sekunden mehr gescheiterte Anmeldungen, als `ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE` erlaubt, voreingestellt 10. Jeder weitere Fehlversuch bis zum Ende des Fensters erhielt 429 mit `Retry-After` statt 401 und schreibt keine Zeile `http_auth_refused`; ein gültiges Token geht weiter durch. Als Adresse zählt die der Verbindung, hinter einem Proxy aus `ECCLIUM_TRUSTED_PROXIES` die aus `X-Forwarded-For`, bei IPv6 das ganze `/64`. Die Zeile steht einmal je Adresse und Fenster und nennt die Adresse nicht. |
| `http_start_failed` | `error` | `code` | Der Start von `ecclium serve-http` scheiterte, nachdem die Startmeldungen geschrieben waren, etwa beim Bau der Pipeline. Das Feld `code` nennt die Art des Fehlers, nie seine Meldung. Der Befehl endet mit 70. |
| `http_status` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Antwort hatte einen Status, den der ausgehende Weg nicht annimmt, beim Ping des Runners und beim Anmeldedienst jeden ausser 2xx und 3xx. `status` nennt ihn. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_timeout` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Anfrage dauerte länger als ihre Grenze. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_tls` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die gesicherte Verbindung kam nicht zustande, etwa wegen des Zertifikats. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |
| `http_too_large` | `warn` | `code`, `durationMs`, `method`, `purpose`, `status` | Die Antwort war grösser als die Grenze ihrer Operation. `code` nennt den Fehler, `durationMs` die Dauer bis dahin, `method` die Methode der Anfrage, `purpose` steht nur bei einer Anfrage an ein Modell, beim Ping des Runners und bei einer Anfrage an den Anmeldedienst. |

### Anmeldedienst im OAuth-Modus

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `oauth_keys_fetched` | `info` | `count` | Der Server hat die Schlüssel des Anmeldediensts im OAuth-Modus geholt, beim Start, nach einer Stunde oder für eine unbekannte Kennung eines Schlüssels ([ADR 0074](adr/0074-bearer-tokens-und-oauth-pruefung.md)). `count` nennt, wie viele davon er benutzen darf. |
| `oauth_keys_not_fetched` | `warn` | `code` | Der Server konnte die Schlüssel des Anmeldediensts nicht holen oder nicht benutzen. `code` nennt die Art: `network` für einen Fehler im Netz, `upstream` für eine Antwort, die nicht passt, `internal` für einen Fehler im Code. Die Zeile des ausgehenden Wegs davor nennt den Status der Antwort oder die Art des Fehlers. Der Server behält bisherige Schlüssel bis eine Stunde nach ihrem Abruf und versucht es frühestens 30 Sekunden später wieder. |

### Audit

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `audit_auth_lines_limited` | `warn` | keine | In einer Minute kamen mehr als 60 abgewiesene Anmeldungen über HTTP, die als Zeile vom Typ `auth` ins Audit gehören. Bis zum Ende des Fensters von 60 Sekunden, das mit der ersten Zeile begann, schreibt der Server keine weitere solche Zeile, damit Fehlversuche von vielen Adressen das Audit nicht ohne Grenze wachsen lassen; die Anfragen erhalten weiter 401. Die Zeile steht einmal je Fenster und nennt weder Adresse noch Token. Die Gründe stehen weiter in `http_auth_refused`. |
| `audit_chain_anchor` | `info` | `file`, `seq`, `hash` | Der Anker beim Schliessen einer Audit-Datei: `file` nennt die Datei, `seq` und `hash` die letzte Zeile ihrer Kette, beim Ende des Prozesses, beim Wechsel des Tages und beim Neuöffnen. Danach kommt keine Zeile mehr in die Datei. `ecclium audit verify` prüft, dass die Datei mit dieser Zeile endet. |
| `audit_chain_write_anchor` | `info` | `file`, `seq`, `hash` | Der Anker der offenen Audit-Datei nach jedem Aufruf, der geschrieben haben kann, auch nach `ecclium undo` und `ecclium queue approve`: `file` nennt die Datei, `seq` und `hash` den Kopf ihrer Kette. Danach können weitere Zeilen folgen. `ecclium audit verify` prüft, dass die Zeile, die er nennt, noch dieselbe ist. |
| `audit_file_closed` | `info` | `count` | Die Audit-Datei ist geschlossen. `count` nennt die Zeilen, die nicht ganz in die Datei kamen. |
| `audit_files_deleted` | `info` | `count` | Ecclium hat Audit-Dateien nach ihrer Frist oder leere Dateien gelöscht. `count` nennt ihre Zahl. |
| `audit_files_not_deleted` | `warn` | `count` | Ecclium konnte Audit-Dateien nach ihrer Frist nicht löschen oder den Ordner nicht ganz lesen. `count` nennt die Zahl der Dateien, die liegen blieben. |
| `audit_invalid_actor` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `actor` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_actor_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `actor_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_actor_kind` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `actor_kind` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_attempt` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `attempt` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_auth_reason` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `auth_reason` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_confirmation` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `confirmation` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_content_violations` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `content_violations` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_data_protection_regime` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `data_protection_regime` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_decision` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `decision` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_duration_ms` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `duration_ms` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_egress_off` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `egress_off` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_error_code` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `error_code` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_event_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `event_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_mode` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `mode` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_object_refs` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `object_refs` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_object_refs_omitted` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `object_refs_omitted` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_outcome` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `outcome` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_period` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `period` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_plugin_hashes` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `plugin_hashes` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_policy_hash` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `policy_hash` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider_endpoint_host` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider_endpoint_host` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider_hosting_country` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider_hosting_country` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider_model` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider_model` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider_transfer_basis` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider_transfer_basis` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_provider_vendor` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `provider_vendor` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_queue_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `queue_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_rights_drift_accepted` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `rights_drift_accepted` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_routine_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `routine_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_run_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `run_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_run_result` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `run_result` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_run_step` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `run_step` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_sent` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `sent` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_tenant_id` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `tenant_id` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_tool` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `tool` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_ts` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `ts` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_type` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `type` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_undoes` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `undoes` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_invalid_write_state` | `error` | `code`, `count` | Ein Erzeuger gab für das Feld `write_state` einer Zeile des Audits einen Wert, den die Senke nicht annimmt. Die Zeile trägt einen Platzhalter oder lässt das Feld weg, bei einer Liste nennt `count` ihre Länge. |
| `audit_lines_lost` | `warn` | `count` | Seit der letzten Zeile dieser Art kamen Zeilen des Audits nicht ganz in die Audit-Datei, über HTTP höchstens eine solche Zeile je Minute. `count` nennt ihre Zahl. Prüfen Sie Platz und Rechte im Zustandsordner; `ecclium_http_audit_lines_lost_total` unter `/metrics` zählt dieselben Zeilen seit dem Start. |
| `audit_missing_auth_reason` | `error` | `code`, `count` | Eine Zeile vom Typ `auth` kam ohne den Grund der abgewiesenen Anmeldung. Die Zeile im Audit hält den Fehlversuch trotzdem fest, mit dem Platzhalter `unknown` in `authReason`. |
| `audit_missing_decision` | `error` | `code`, `count` | Eine Zeile vom Typ `approval` kam ohne den Entscheid. Die Zeile im Audit trägt in `decision` den Platzhalter `rejected`, der keinen Schreibvorgang behauptet. |
| `audit_missing_error_code` | `error` | `code`, `count` | Eine Zeile mit `error` oder `denied` kam ohne Fehlercode. Die Zeile im Audit trägt einen Platzhalter. |
| `audit_missing_queue_id` | `error` | `code`, `count` | Eine Zeile vom Typ `approval` kam ohne die Kennung des Eintrags der Freigabe-Warteschlange. Die Zeile im Audit trägt in `queueId` die Null-UUID als Platzhalter, die keinen Eintrag nennt. |
| `audit_missing_run_id` | `error` | `code`, `count` | Eine Zeile vom Typ `run` kam ohne die Kennung ihres Laufs. Die Zeile im Audit trägt in `runId` die Null-UUID als Platzhalter, die keinen Lauf nennt. |
| `audit_missing_run_result` | `error` | `code`, `count` | Eine Zeile vom Typ `run` kam ohne den Ausgang des Laufs. Die Zeile im Audit trägt in `runResult` den Platzhalter `failed`, der keinen Schreibvorgang behauptet, und sagte sie `ok`, dann den Ausgang `error`. |
| `audit_missing_undoes` | `error` | `code`, `count` | Eine Zeile vom Typ `undo` kam ohne die Kennung des Schreibvorgangs, den sie zurücknimmt. Die Zeile im Audit trägt in `undoes` die Null-UUID als Platzhalter, die keinen Schreibvorgang nennt. |
| `audit_reserved_event_id` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `event_id` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_reserved_prev_hash` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `prev_hash` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_reserved_seq` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `seq` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_reserved_ts` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `ts` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_reserved_v` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `v` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_reserved_withheld_after_read` | `error` | `code`, `count` | Ein Erzeuger setzte das Feld `withheld_after_read` einer Zeile des Audits, das nur die Senke oder der Schreiber der Datei setzt. Es fällt weg. |
| `audit_schema_mismatch` | `error` | `code`, `count` | Die gebaute Zeile passte nicht zum Schema des Audits, ein Fehler im Code. Die Zeile trägt nur Platzhalter. |
| `audit_unknown_fields` | `error` | `code`, `count` | Eine Zeile kam mit Feldern, die das Schema nicht kennt. `count` nennt ihre Zahl, die Felder fallen weg. |
| `audit_unreadable` | `error` | `code`, `count` | Ecclium konnte die Angaben einer Zeile nicht lesen. Die Zeile trägt nur Platzhalter. |

### Snapshots, Freigabe-Warteschlange und Tagesschlüssel

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `day_keys_destroyed` | `info` | `count` | Ecclium hat Tagesschlüssel der Snapshots nach ihrer Frist von 30 Tagen vernichtet, beim Start oder beim Wechsel des UTC-Tages. Snapshots dieser Tage lassen sich nicht mehr öffnen, in keiner Kopie. `count` nennt die Zahl der Schlüssel. Mit einem Ordner aus `ECCLIUM_STATE_DIR` löscht Ecclium dabei auch die Snapshots dieser Tage, was `snapshots_deleted` meldet. |
| `day_keys_not_destroyed` | `warn` | keine | Ecclium konnte nicht jeden Tagesschlüssel der Snapshots nach seiner Frist vernichten, etwa weil der Ordner `snapshot` im Ordner aus `ECCLIUM_KEYS_DIR` nicht mehr privat ist oder darin ein Ordner unter dem Namen eines Schlüssels steht. Die übrigen hat es vernichtet. Ecclium versucht es spätestens nach einer Stunde erneut. Mit einem Ordner aus `ECCLIUM_STATE_DIR` steht dafür `snapshots_not_deleted`. |
| `queue_approve_call` | `info` | `code`, `durationMs` | Eine Freigabe mit `ecclium queue approve` ist zu Ende, mit oder ohne Fehler. `code` nennt den Fehler, `durationMs` die Dauer. Zu jeder gehört eine Zeile vom Typ `approval` im Audit, nach dem Entscheid mit dem Zustand des Schreibvorgangs. Inhalt des Eintrags und Text des Ziels stehen nie darin. |
| `queue_day_keys_destroyed` | `info` | `count` | Ecclium hat Tagesschlüssel der Freigabe-Warteschlange nach ihrer Frist von 14 Tagen vernichtet, beim Start oder beim Wechsel des UTC-Tages. Einträge dieser Tage lassen sich nicht mehr öffnen, in keiner Kopie. `count` nennt die Zahl der Schlüssel. |
| `queue_entries_deleted` | `info` | `count` | Ecclium hat Einträge und Entscheide der Freigabe-Warteschlange nach ihrer Frist von 14 Tagen gelöscht, beim Start oder beim Wechsel des UTC-Tages, auch wenn es nur liest. Diese Schreibvorgänge lassen sich nicht mehr freigeben. `count` nennt die Zahl der gelöschten Dateien. Die Tagesschlüssel ihrer Tage meldet `queue_day_keys_destroyed`. |
| `queue_not_purged` | `warn` | keine | Ecclium konnte nicht jeden Eintrag der Freigabe-Warteschlange nach seiner Frist löschen oder nicht jeden Tagesschlüssel seines Tages vernichten, etwa weil der Ordner `queue` im Ordner aus `ECCLIUM_STATE_DIR` oder im Ordner aus `ECCLIUM_KEYS_DIR` nicht mehr privat ist, oder weil die Uhr keinen Tag ergab. Ecclium versucht es spätestens nach einer Stunde erneut. |
| `snapshots_deleted` | `info` | `count` | Ecclium hat Snapshots nach ihrer Frist von 30 Tagen gelöscht, beim Start oder beim Wechsel des UTC-Tages, auch wenn es nur liest. Diese Schreibvorgänge lassen sich nicht mehr zurücknehmen. `count` nennt die Zahl der gelöschten Teile, einer oder zwei je Schreibvorgang. Die Tagesschlüssel ihrer Tage meldet `day_keys_destroyed`. |
| `snapshots_not_deleted` | `warn` | keine | Ecclium konnte nicht jeden Snapshot nach seiner Frist löschen oder nicht jeden Tagesschlüssel seines Tages vernichten, etwa weil der Ordner `snapshots` im Ordner aus `ECCLIUM_STATE_DIR` oder der Ordner `snapshot` im Ordner aus `ECCLIUM_KEYS_DIR` nicht mehr privat ist, oder weil die Uhr keinen Tag ergab. Ecclium versucht es spätestens nach einer Stunde erneut. |

### Prozess über stdio

| Ereignis | Stufe | Felder | Bedeutung |
| --- | --- | --- | --- |
| `process_sighup` | `info` | keine | Der Runner erhielt `SIGHUP`, etwa weil sein Terminal geschlossen wurde, und endet wie nach `SIGTERM`. |
| `process_sigint` | `info` | keine | Der Prozess erhielt `SIGINT` und endet. |
| `process_sigterm` | `info` | keine | Der Prozess erhielt `SIGTERM` und endet. |
| `process_uncaught_exception` | `error` | `code` | Ein Fehler wurde nirgends abgefangen. Der Prozess endet mit 70. |
| `process_unhandled_rejection` | `error` | `code` | Eine Promise wurde abgelehnt, ohne dass jemand darauf wartete. Der Prozess endet mit 70. |
| `stdio_closed` | `info` | `count` | Der Server über stdio ist beendet. `count` nennt die Zeilen, die nicht auf stderr kamen. Es ist die letzte Zeile. |
| `stdio_start_failed` | `error` | `code` | Der Start über stdio ist gescheitert. `code` nennt den Grund, die Meldung für Betreiber steht davor. |
