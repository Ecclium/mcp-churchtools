# ADR 0040: Release: Entwurf mit Attestation der Tarballs, Trusted und Staged Publishing, Release-PR lokal

- Status: Vorgeschlagen
- Datum: 06.12.2026
- Fällt vor: Phase 7 für den Entwurf, Phase 8 für den ersten Release

## Kontext

Für den ersten Release fehlt noch der Workflow, der ihn baut, signiert und veröffentlicht. Er bekommt als einziger Workflow neben Scorecard Rechte zum Schreiben auf `main` ([ADR 0021](0021-supply-chain-baseline.md)). Bevor er etwas veröffentlicht, soll der Weg bis zur Signatur einmal laufen, mit den Rechten, die er braucht, und mit den Prüfungen der Images aus [ADR 0038](0038-container-images.md). Zu entscheiden ist, was ein solcher Entwurf tut und was er auslässt, solange die Lizenztexte der gebündelten Pakete fehlen ([ADR 0075](0075-produktpaket.md)) und beide Pakete `private` sind.

Geprüft am 06.12.2026:

- **Start von Hand:** Ein Workflow mit `workflow_dispatch` lässt sich nur starten, wenn die Datei auf dem Standardbranch liegt. Wer ihn mit `--ref` auf einen Branch startet, lässt die Fassung der Datei aus diesem Branch laufen.
- **Action:** `actions/attest` 4.2.2 vom 04.08.2026, MIT. `actions/attest-build-provenance` ist seit Version 4 nur noch eine Hülle darum. Die Eingabe `subject-checksums` nimmt eine Datei im Format von `sha256sum` und attestiert alle Einträge in einer Attestation. Ohne `push-to-registry` liegt die Attestation nur bei GitHub. Dafür braucht der Job `id-token: write` und `attestations: write`.
- **Was öffentlich wird:** In einem öffentlichen Repository signiert die Action über die öffentliche Instanz von Sigstore. Ins Transparenzlog Rekor kommt ein Eintrag der Art `dsse` 0.0.1 mit der Prüfsumme der Hülle, der Prüfsumme der signierten Aussage und der Signatur samt Zertifikat. Das Zertifikat nennt Repository, Workflow mit Ref, Commit, Auslöser und den Lauf. Nachgesehen an der Attestation eines anderen öffentlichen Projekts. Der Eintrag ist dauerhaft und lässt sich nicht löschen. Die Aussage selbst, mit den Namen und Prüfsummen der Dateien und der Provenienz nach SLSA, liegt bei GitHub, ist im Repository öffentlich zu sehen und lässt sich dort über die API löschen.
- **Tarballs:** `pnpm run product:pack` ergab unter macOS in zwei Läufen 65 Sekunden auseinander für beide Tarballs dieselben SHA-256. Ob Linux auf amd64 und arm64 byte-gleiche Tarballs packt, war beim Entscheid nicht gemessen (siehe Umsetzung).
- **Images:** Das Image eines Release enthält ein anderes Tarball als ein Image aus einem Probelauf, mit anderer Version und anderem Commit, und hat deshalb einen anderen Digest. Eine Attestation eines Images aus einem Probelauf deckt nie ein veröffentlichtes. Nicht gemessen: Mit Docker 28 im klassischen Store entsteht der Digest des Manifests vermutlich erst beim Push.
- **Runner:** `ubuntu-24.04` hat laut den Angaben von GitHub Docker 28.0.4, Buildx 0.39.1 und Compose 2.38.2. Die Jobs der Images in `ci.yml` brauchten am 06.12.2026 4 Minuten 49 Sekunden auf amd64 und 5 Minuten 32 Sekunden auf arm64.

## Optionen

1. **Kein Entwurf vor dem ersten Release:** `release.yml` entsteht ganz mit dem Release. Rechte, Signatur und Prüfung laufen dann zum ersten Mal, wenn es zählt.
2. **Entwurf ohne Attestation:** Er baut, prüft und scannt auf beiden Architekturen und nennt die Prüfsummen der Tarballs. Keine öffentliche Spur, aber der Weg der Signatur bleibt bis zum Release ungeprüft.
3. **Entwurf mit Attestation der Tarballs:** wie die zweite Option, dazu signiert ein eigener Job die beiden Tarballs der Version 0.0.0 aus einem Lauf auf `main`, ohne eine Datei hochzuladen. Der Weg läuft einmal ganz, und jeder Probelauf hinterlässt einen dauerhaften Eintrag in Rekor für eine Version, die nie erscheint.

## Entscheid

Gewählt ist die dritte Option. Für den Entwurf gilt:

- **Start:** nur von Hand mit `workflow_dispatch`, ohne Eingaben. Es läuft höchstens ein Lauf zugleich, und ein laufender wird nie abgebrochen. Der Workflow beginnt ohne Rechte, kein Job nutzt Secrets oder einen Cache.
- **Images:** Die Jobs `images-amd64` und `images-arm64` lesen nur und laufen mit denselben Schritten wie `image-smoke-amd64` und `image-smoke-arm64` in `ci.yml`: Installation, Bau, `product:pack` mit den Prüfungen am Tarball, `image:build`, `image:smoke`, `selfhost:check` und `image:scan`. Direkt nach dem Packen schreibt jeder die SHA-256 der beiden Tarballs in die Zusammenfassung des Laufs, `images-amd64` auch als Ausgabe. Ein Test hält die Schritte gleich wie in `ci.yml`.
- **Attestation:** Der Job `attest` läuft erst, wenn beide Jobs der Images bestanden haben. Er hat `attestations: write`, `contents: read` und `id-token: write`, holt keinen Code aus dem Repository und führt keinen aus. Die Prüfsummen bekommt sein Skript über eine Variable der Umgebung, nie als Ausdruck im Text. Er bricht ab, wenn der Lauf nicht von `main` kommt oder wenn die Zeilen nicht genau die zwei Tarballs einer Version nennen. Sonst signiert `actions/attest` die Prüfsummen aus `images-amd64`, gepinnt per SHA.
- **Der Abbruch für andere Refs schützt nur vor einem Versehen:** Ein Lauf von einem Branch läuft mit der Fassung aus diesem Branch, die ihn nicht haben muss. Was zählt, ist die Prüfung: `gh attestation verify` mit `--repo Ecclium/mcp-churchtools`, `--signer-workflow Ecclium/mcp-churchtools/.github/workflows/release.yml` und `--source-ref refs/heads/main`, für einen bestimmten Stand dazu mit seinem Commit (`--source-digest`). Ohne `--source-ref` gälte auch eine Attestation aus der Fassung eines Branches. Organisation und Repository stehen so, wie das Zertifikat sie schreibt: `gh` vergleicht sie mit Gross- und Kleinschreibung, und mit `ecclium/mcp-churchtools` scheitert die Prüfung.
- **Images ohne Attestation:** Der Entwurf baut, prüft und scannt die Images, attestiert sie aber nicht. Das tut erst der Release, im selben Lauf wie den Push.
- **Nichts wird veröffentlicht:** kein Paket auf npm, kein Push eines Images, kein Release auf GitHub, keine Datei als Artefakt.

Offen bis vor Phase 8, dann in diesem ADR zu entscheiden: wie der Pull Request eines Release entsteht, ohne dass ein Workflow ihn mit seinem eigenen Token öffnet oder eine App einen langlebigen Schlüssel hält; die Veröffentlichung auf npm per OIDC ohne gespeichertes Token und erst nach der Freigabe einer Person (Trusted und Staged Publishing); ein Environment mit Freigabe, das nur `main` erreicht; Attestation und Signatur der Images beim Push, gebaut aus demselben Tarball wie das Paket auf npm, auch wenn amd64 und arm64 verschiedene Bytes packen; SBOM und Hinweise Dritter im Tarball; die Prüfung der Attestation beim Update einer Installation.

## Konsequenzen

- Jeder Lauf des Entwurfs auf `main` schreibt einen dauerhaften, öffentlichen Eintrag in Rekor, der Repository, Workflow, Commit und Lauf nennt. Die Aussage mit den Namen und Prüfsummen der Tarballs liegt bei GitHub; wer sie vor dem Löschen kopiert, behält sie. Personen, Hosts oder Tenants nennt keiner der beiden.
- Die Organisation erlaubt `actions/attest` nur mit seiner genauen SHA. Ohne diesen Eintrag startet der Job nicht, und jedes Update der Action braucht vor dem Merge einen neuen. Renovate nennt die Action in der Regel für genaue SHAs.
- Ein Lauf dauert etwa so lang wie der langsamere Job der Images, rund sechs Minuten.
- Restrisiken:
  - Wer Workflows in einen Branch dieses Repositorys schreiben kann, kann mit einer eigenen Fassung Attestations für dieses Repository erzeugen (L21 im Bedrohungsmodell). Nur die Prüfung mit Workflow, Ref und Commit trennt sie von einer echten.
  - `attest` signiert die Prüfsummen, die `images-amd64` meldet, und prüft nur ihre Form. Ein kompromittiertes Werkzeug in diesem Job, von mise oder aus dem Lockfile, könnte andere Prüfsummen melden. Dieselben Werkzeuge bauen aber auch das Tarball selbst.
  - Scorecard gab bei «Token-Permissions» nach dem Merge die volle Punktzahl. Eine neue Fassung der Prüfung kann für die Rechte des Jobs `attest` Punkte abziehen.

## Umsetzung

- **Workflow:** `.github/workflows/release.yml` mit den Jobs `images-amd64`, `images-arm64` und `attest`.
- **Prüfung:** `tests/workflows/release.test.mts` verlangt nur den Start von Hand, dieselben Schritte wie die Jobs der Images in `ci.yml` plus die Prüfsummen direkt nach dem Packen, `attest` mit genau seiner Prüfung und der Action, keine Bedingung und nichts, das veröffentlicht. Beide Skripte, die die Prüfsummen von einem Job zum anderen tragen, laufen dort mit bash, mit gültigen und ungültigen Eingaben; jede Regel bricht eine Mutation. `tests/workflows/permissions.test.mts` nennt die Rechte von `attest`, `tests/toolchain.test.mts` und `.github/renovate.json5` die Action in der Regel für genaue SHAs.
- **Probelauf:** am 06.12.2026 von Hand auf `main` mit dem Commit `7c710dc`, nach dem Eintrag der Action in der Positivliste der Organisation. Er bestand in 5 Minuten 43 Sekunden: `images-amd64` in 4 Minuten 20 Sekunden, `images-arm64` in 5 Minuten 29 Sekunden, `attest` in 6 Sekunden. Beide Architekturen packten Byte für Byte dieselben Tarballs. Ein Pack desselben Commits im Container `node:24.23.0-bookworm` auf amd64 und auf arm64 ergab dieselben SHA-256, und `gh attestation verify` 2.106.1 nahm beide Tarballs mit Repository, Workflow, Ref und Commit an. Unter macOS packt `pnpm run product:pack` dasselbe tar, komprimiert es aber anders. Ein Tarball von macOS lässt sich deshalb nicht gegen die Attestation prüfen, eines aus dem Lauf oder von Linux schon.
