# ADR 0075: Produktpaket mit rolldown und Prüfungen am Tarball, ergänzt ADR 0022 und ADR 0066

- Status: Vorgeschlagen
- Datum: 05.12.2026
- Fällt vor: Phase 7

## Kontext

ADR 0022 legt zwei npm-Pakete fest: das Produkt `@ecclium/mcp-churchtools` mit der Kommandozeile, gebündelt ausser `zod` und der Schnittstelle für Erweiterungen, und `@ecclium/mcp-churchtools-plugin-api`. Bis Phase 7 gab es kein Bündel. Kein Paket hatte ein Feld `files`, `pnpm pack` hätte Quellen, Tests und `tsconfig` gepackt und `dist/docs-index.json` weggelassen, und ADR 0066 konnte die Prüfung gegen Rohquellen im gepackten Paket nur an einer Annäherung zeigen. Vorgesehen war bisher tsdown als Werkzeug zum Bündeln.

Geprüft am 04.12.2026:

- **tsdown 0.23.7** bringt 14 Abhängigkeiten, rund zehn davon neu im Lockfile, darunter `defu`, `hookable` und `picomatch` ohne Herkunftsnachweis. `lockfile-provenance` meldete sie.
- **esbuild 0.28.2** hat ein Installationsskript, das `allowBuilds` und `strictDepBuilds` sperren (ADR 0021).
- **rolldown 1.2.18** steht schon im Lockfile, über Vite 8.3.8, unter MIT, mit Herkunftsnachweis, ohne Installationsskript und mit eigener Programmierschnittstelle.
- **fd 2:** Der Start über stdio darf `node:util` und `node:process` nicht vor seinen ersten Meldungen laden, weil beide fd 2 nicht blockierend machen (ADR 0054). Das gilt nur, solange das Bündel diese Trennung in eigenen Chunks behält.
- **Doku-Index:** Der Kern lädt ihn mit `new URL('../dist/docs-index.json', import.meta.url)`. Das Bündel muss diesen Ausdruck behalten und die Datei neben die Chunks legen.

## Optionen

1. **tsdown:** Bequeme Konfiguration, aber neue Pakete ohne Herkunftsnachweis in der Werkzeugkette.
2. **esbuild:** Verbreitet, aber nur mit einer Ausnahme für sein Installationsskript.
3. **rolldown direkt,** über seine Programmierschnittstelle aus einem eigenen Skript.
4. **Kein Bündel,** die Pakete des Workspace einzeln veröffentlichen: widerspricht ADR 0022.

## Entscheid

Gewählt ist die dritte Option statt des bisher vorgesehenen tsdown.

- **Befehl:** `pnpm run product:pack` nach `pnpm run build`. Er schreibt nach `dist/pack/`, das git ignoriert, und veröffentlicht nichts. Er läuft in `pnpm ci:check` und damit in den Jobs `check`, `compat` und `minimum`, ohne Netz.
- **Eingang:** die Ausgabe von tsc, `packages/cli/dist/bin.js`, nicht die Quellen. Gebündelt wird, was Build, Typprüfung und Tests schon gesehen haben, und die Pakete des Workspace lösen sich über ihre Exporte `default` auf.
- **Bündel:** ESM für Node.js mit Aufteilung in Chunks, damit der Start über stdio seinen eigenen Chunk behält. Ausserhalb bleiben nur die eingebauten Module von Node.js, `zod` mit seinen Unterpfaden und die Schnittstelle für Erweiterungen. Keine Sourcemaps. Kommentare mit Lizenzangaben (`/*!`, `//!`, `@license`, `@preserve`) bleiben, alle anderen fallen weg. Neben den Chunks liegt `dist/docs-index.json`, byte-gleich mit dem Bau.
- **Manifeste:** Das Skript erzeugt beide Manifeste. Die Quellpakete behalten `workspace:*` und die Bedingung `@ecclium/source`. Das Produkt hat ein Kommando `ecclium`, `exports` nur mit `./package.json`, damit niemand Chunks importiert, und als Abhängigkeiten genau `zod` in der Version des Kerns und die Schnittstelle in derselben Version wie das Produkt. Die Schnittstelle hat keine Abhängigkeiten, `zod` als Peer wie im Quellpaket und übernimmt `exports` aus `publishConfig`. Keines hat Skripte, und keines trägt ein Feld, das das Skript nicht schreibt. `files` nennt nur `dist/`, `LICENSE`, `NOTICE`, `LICENSES/` und beim Produkt `README.md`.
- **`private`:** Beide Manifeste behalten `"private": true`. npm installiert Tarballs trotzdem, aber `npm publish` weist sie ab. Das Feld fällt erst mit dem Release in Phase 8.
- **Zwei Tarballs, immer zusammen:** Das Produkt nennt die Schnittstelle als Abhängigkeit in genau seiner Version. Wer aus Tarballs installiert, gibt beide an. Ein Plugin und das Produkt teilen sich dann eine Schnittstelle und ein `zod`.
- **Prüfungen am entpackten Tarball:** Das Skript entpackt beide mit `tar` des Systems und prüft:
  - dass das Tarball nur `package/` enthält, denn npm installiert nur, was darunter liegt;
  - die Dateien gegen eine Liste erlaubter Pfade, ohne Quellen, Tests, Sourcemaps und Unterordner im Bündel, und die Pflichtdateien `package.json`, `LICENSE`, `NOTICE`, jede Datei aus `LICENSES/`, beim Produkt `README.md`, `dist/bin.js` und `dist/docs-index.json`, bei der Schnittstelle `dist/index.js` und `dist/index.d.ts`. Ein Link im Tarball bricht ab;
  - die Manifeste wie oben beschrieben, bei beiden mit `license` `Elastic-2.0` und `type` `module`. `exports` nennt beim Produkt nur `./package.json`, bei der Schnittstelle nur Dateien in `dist/` und nie die Bedingung `@ecclium/source`;
  - jeden Import jedes Chunks mit dem Parser von rolldown, auch `import()`, `require`, das `__require` des Bündels, eine Funktion aus `createRequire`, die sofort aufgerufen wird, `module.require`, `require.resolve` und `import.meta.resolve`. Erlaubt sind andere Chunks im selben Ordner, eingebaute Module, `zod` und die Schnittstelle. Diese Liste steht in der Prüfung selbst und nicht in der Konfiguration des Bündels, damit ein Paket, das versehentlich draussen bleibt, hier scheitert. Ein Import mit berechnetem Namen scheitert immer. Die Prüfung ist keine Sandbox: Eingebaute Module wie `node:child_process` bleiben erlaubt, und einen Aufruf über eine umbenannte Funktion sieht sie nicht;
  - dass `dist/bin.js`, der Chunk des Starts über stdio und alles, was beide statisch laden, weder `node:util`, `node:process` noch `node:sys` laden, auch ohne Präfix;
  - dass kein Pfad des Rechners darin steht: der Arbeitsbereich, auch aufgelöst, und das Home-Verzeichnis;
  - dass keine Rohquelle des Doku-Index darin liegt, mit der Erkennung aus `docs-index` (ADR 0066);
  - mit `gitleaks dir` und den Regeln aus `.gitleaks.toml`, mit einer Ausnahme in `scripts/pack/gitleaks.toml`: Ganze Lizenzkommentare der Form `/*! … License … */` dürfen eine E-Mail-Adresse enthalten. Ein gebündeltes Paket nennt so seinen Urheber, und die Lizenz verlangt, dass der Hinweis bleibt. Die Ausnahme gilt nur für die Regel der E-Mail-Adressen, aber für jede Adresse in einem solchen Kommentar. Gemeldet werden Regel, Datei und Zeile, nie der Fund.
- **Rauchtest ohne Netz:** Nur wenn alle Prüfungen bestehen, kommen beide Pakete in einen eigenen `node_modules` ausserhalb des Arbeitsbereichs, damit Node.js kein Paket aus dessen `node_modules` findet, mit `zod` aus dem Arbeitsbereich. Dann laufen `ecclium --version`, `ecclium config check` mit einer Beispieladresse und einem erfundenen Token, ein Aufruf von `ct_docs_search_api` über stdio, der Treffer aus dem Index liefern muss, und eine Messung von fd 2: Nach dem Chunk des Starts über stdio blockiert fd 2, nach dem Chunk der übrigen Befehle nicht. Die zweite Messung zeigt, dass die Messung einen Unterschied überhaupt sieht.
- **Installation mit npm:** Eine Installation beider Tarballs mit npm in einem leeren Container holt `zod` aus der Registry, braucht also Netz, und läuft deshalb nicht in `check`. Sie gehört zum Release-Pfad in Phase 8. Bis dahin läuft sie von Hand, wie in `CONTRIBUTING.md` beschrieben.

## Konsequenzen

- Das Produkt hängt zur Laufzeit nur von `zod` und der Schnittstelle ab. Jede andere Abhängigkeit steckt im Bündel. Eine Sicherheitskorrektur in einer gebündelten Abhängigkeit braucht deshalb eine neue Version des Produkts, nicht nur eine neue Installation.
- Die Trennung von fd 2 aus ADR 0054 hängt jetzt auch davon ab, wie rolldown die Chunks schneidet. Ändert eine neue Version von rolldown den Schnitt, scheitert `product:pack` an der Prüfung der Importe oder an der Messung, nicht erst im Betrieb.
- Werkzeuge, die Abhängigkeiten in `node_modules` suchen, sehen im Bündel nichts. Seit dem 21.12.2026 entsteht deshalb neben jedem Tarball eine SBOM aus dem Lockfile und den Listen des gebündelten Codes, und Grype prüft sie ([ADR 0040](0040-release.md), ADR 0022, ADR 0053).
- **Lizenzlücke, offen bis Phase 8:** Das Produkt trägt `LICENSE` mit der Elastic License 2.0, `NOTICE` und unter `LICENSES/` die Texte der Apache License 2.0 und von CC BY 4.0. Die Lizenztexte der gebündelten Pakete unter MIT und anderen freizügigen Lizenzen liegen ihm noch nicht bei, und von ihren Lizenzkommentaren behält das Bündel nur die markierten. Weil beide Pakete `private` bleiben und nichts veröffentlicht wird, gibt es noch keine Weitergabe. Vor dem ersten Release erzeugt Phase 8 die Hinweise Dritter aus dem Lockfile und aus der Liste des gebündelten Codes, und die Prüfung der Dateien verlangt sie dann im Tarball (ADR 0058).
- `pnpm ci:check` wird um das Bündeln, Packen und den Rauchtest länger, lokal um rund sieben Sekunden.
- Das Produkt hat keine Programmierschnittstelle. Wer Ecclium erweitert, baut gegen die Schnittstelle für Erweiterungen.

## Umsetzung

- `scripts/pack/bundle.mts`: Aufruf von rolldown, Liste dessen, was draussen bleibt, Karte der Chunks in `dist/pack/bundle.json`, die nicht ins Paket kommt.
- `scripts/pack/manifest.mts`: Erzeugen der beiden Manifeste.
- `scripts/pack/check.mts`: die Prüfungen am entpackten Tarball. `tests/scripts/pack-check.test.mts` gibt jeder Prüfung ein Paket, das auf eine Weise kaputt ist.
- `scripts/pack/smoke.mts`: der Rauchtest. `scripts/pack/gitleaks.toml`: die Ausnahme für Lizenzkommentare.
- `scripts/pack/main.mts`: der Ablauf von `pnpm run product:pack`.
- `ecclium --version` gibt die Version aus `packages/cli/src/version.ts` aus, die auch die Manifeste tragen.
- Gegenproben am 05.12.2026, jede rot mit dem erwarteten Grund: `undici` ausserhalb des Bündels, `dist/docs-index.json` fehlt, Chunks von stdio und `main` vertauscht, Ausnahme für gitleaks entfernt, Installationsskript im Manifest, Sourcemaps in der Schnittstelle.
- Messung am 05.12.2026: 48 Chunks, Produkt 1,7 MB als Tarball und 8,5 MB entpackt, Schnittstelle 68 KB als Tarball und 252 KB entpackt. Eine Installation beider Tarballs mit npm in `node:24-trixie-slim` löste die Schnittstelle aus ihrem Tarball auf und installierte genau ein `zod`.
