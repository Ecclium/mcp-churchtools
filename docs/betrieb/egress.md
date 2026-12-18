# Grenze im Netz mit Squid

Der Runner liest fremde Texte und schreibt danach. Im Self-Hosting hängt er deshalb nur an einem internen Netz, und nur ein Proxy verbindet nach aussen ([ADR 0035](../adr/0035-proxy-und-grenze-im-netz.md)). Der Proxy lässt nur die Ziele der Konfiguration durch, auch für Code, der am Kern von Ecclium vorbei eine Verbindung öffnet. Diese Seite beschreibt die Vorlage für Squid, die Liste der Ziele und wie Sie beides prüfen. Die Compose-Datei, die alles zusammenstellt, gehört zum Bundle für das Self-Hosting ([Self-Hosting](selfhost.md)).

## Aufbau

- Der Runner hängt nur am Netz `runner-int`, das Docker als `internal` und mit der Gateway-Art `isolated` anlegt, ohne Adresse des Docker-Hosts. In einem internen Netz ohne diese Art erreichen die Container jeden Dienst des Hosts, der auf allen Adressen lauscht. Die Gateway-Art gibt es ab Docker Engine 28.0. Von dort soll er nur den Proxy erreichen, und für ihn ist `ECCLIUM_EGRESS_PROXY=http://egress:3128` gesetzt. Was davon geprüft ist, steht unter [Prüfen](#prüfen) und [Grenzen](#grenzen) ([Runner](runner.md#ausgehender-weg)).
- Der Container `egress` mit Squid hängt an `runner-int` und an einem zweiten Netz nach aussen. Er veröffentlicht keinen Port.
- Squid liest die Vorlage [`deploy/selfhost/egress/squid.conf`](../../deploy/selfhost/egress/squid.conf) als `/etc/squid/squid.conf` und die Liste der Ziele als `/etc/squid/ecclium-targets.conf`, beide nur lesbar.
- Das Image steht in der Kopfzeile der Vorlage, `ubuntu/squid` mit Tag und Digest. Mit genau diesem Image ist die Vorlage geprüft. Renovate schlägt einen neuen Digest vor, übernommen wird er von Hand.
- Das Image läuft ohne root, als Benutzer `_daemon_`. Es startet Squid über pebble, das die Ausgabe von Squid nicht ins Log des Containers gibt. Starten Sie Squid deshalb direkt, mit dem Entrypoint `/usr/sbin/squid-gnutls` und den Argumenten `-f /etc/squid/squid.conf -N`. Der Tag des Images heisst `7.2`, im Image steckt Squid 7.7.

## Was die Vorlage zulässt

Alle Regeln `http_access` stehen in der Vorlage. In dieser Reihenfolge:

1. Nur `CONNECT`, also nur ein Tunnel. Jede andere Anfrage weist Squid ab. TLS läuft durch den Tunnel bis zum Ziel, Squid bricht es nicht auf.
2. Nur mit einer vollständigen Liste. Ihre letzte Zeile markiert sie als vollständig. Fehlt sie, etwa weil die Liste bei voller Platte abbrach, lässt Squid nichts durch.
3. Ein Ziel im lokalen Netz aus `ECCLIUM_EGRESS_ALLOW_LAN` geht auf seinem eigenen Port, auch an einer privaten Adresse, ausser sein Name löst auf Loopback, Link-Local, unspezifiziert, Multicast oder einen reservierten Bereich auf.
4. Jedes andere Ziel muss auf der Liste stehen, mit genau seinem Namen und Port. Eine Subdomain, etwa mit `www.` davor, oder die IP-Adresse des Namens passt nicht.
5. Ausserhalb des lokalen Netzes nur Port 443.
6. Keine private oder besondere Adresse, für IPv4 und IPv6: die Bereiche aus RFC 1918, CGNAT, Loopback, Link-Local, ULA, Dokumentation, NAT64, 6to4, Teredo, Multicast, reserviert und weitere besondere Bereiche. Squid prüft das nach der Auflösung des Namens, also auch für einen öffentlichen Namen, der auf eine interne Adresse zeigt.
7. Alles andere weist Squid ab.

Für einen Namen, der auf keiner der beiden Listen steht, prüft Squid bis zur vierten Regel nur Methode, Vollständigkeit der Liste, Name und Port und fragt nie DNS. So trägt Squid über DNS keine Daten nach draussen. Den Resolver des Runners selbst deckt das nicht ab, siehe [Grenzen](#grenzen).

Squid hält nichts im Cache. Das Zugriffslog geht auf stdout und nennt je Verbindung Zeit, Dauer, Client, Ergebnis, Bytes, Methode, Host, Port und die Adresse des Ziels, nie einen Pfad oder eine Query.

## Liste der Ziele erzeugen

`ecclium init egress` schreibt die Liste aus der Konfiguration des Runners auf stdout. Der Befehl ändert keine Datei und fragt nichts über das Netz, auch nicht den Proxy. Leiten Sie die Ausgabe in eine neue Datei und ersetzen Sie die alte erst, wenn der Befehl mit 0 endet:

```sh
ecclium init egress > ecclium-targets.conf.neu && mv ecclium-targets.conf.neu ecclium-targets.conf
```

- Auf der Liste stehen ChurchTools, jeder Anbieter aus `ECCLIUM_PROVIDERS_FILE` und der Host der Ping-URL, jeder mit genau seinem Namen und Port. Der Pfad der Ping-URL steht nie darin.
- Die Liste enthält nur Kommentare und Zeilen `acl`. Sie hängt Paare aus Name und Port an die zwei Listen an, die die Vorlage anlegt, und endet mit der Zeile, die sie als vollständig markiert. Eine Regel kann die Liste nicht hinzufügen: Squid liest sie erst nach der letzten Regel. Eine leere Liste lässt nichts durch.
- Erzeugen Sie die Liste nach jeder Änderung der Adresse von ChurchTools, der Anbieter, der Ping-URL oder von `ECCLIUM_EGRESS_ALLOW_LAN` neu und starten Sie danach den Container `egress` neu.
- Mit 78 endet der Befehl bei einer ungültigen Konfiguration des Runners und bei einem Ziel mit einem anderen Port als 443, das nicht in `ECCLIUM_EGRESS_ALLOW_LAN` steht, weil die Vorlage es nie durchliesse. Dann schreibt er nichts auf stdout. Mit 74 endet er, wenn die Liste nicht ganz auf stdout ging; ein Teil kann dann geschrieben sein. Ihm fehlt die letzte Zeile, so dass Squid mit ihm allein nichts durchlässt. Ersetzen Sie die alte Liste nur nach 0, und hängen Sie nie eine Liste an eine bestehende Datei an: Ein abgebrochenes Stück vor einer ganzen Liste in derselben Datei öffnet den Proxy.

## Ziele im lokalen Netz

Ein Modell oder eine selbst betriebene ChurchTools-Instanz im eigenen Netz nennen Sie in `ECCLIUM_EGRESS_ALLOW_LAN`, etwa `modell.example.org:8443`, höchstens 16 Ziele. Jedes Ziel muss Name und Port der Adresse von ChurchTools oder des Endpunkts eines Anbieters sein, mit ausgeschriebenem Port, auch 443. Wie jede Adresse der Konfiguration ist es ein Name mit Punkt, keine IP-Adresse und nicht `localhost`. Ein solches Ziel darf einen anderen Port als 443 haben und an einer privaten Adresse liegen. Der Host der Ping-URL gehört nicht dazu: Er braucht Port 443 und eine öffentliche Adresse. Die Variable wirkt nur über die Liste: Ein Runner mit `ECCLIUM_EGRESS=off` warnt, wenn sie gesetzt ist.

## Prüfen

- `ecclium config check --runner` prüft die Konfiguration, ohne etwas anzufragen.
- `ecclium doctor --runner` prüft im Netz `runner-int` den ganzen Weg: einen Tunnel mit TLS zu jedem Ziel der Liste, 403 für einen Namen ausserhalb, für einen Namen unter dem von ChurchTools und für ChurchTools auf einem anderen Port und keinen direkten Weg zu ChurchTools ([Prüfen mit `ecclium doctor`](doctor.md)).
- Der Runner bittet bei jedem Start um einen Tunnel zu ChurchTools, ohne eine Anfrage zu senden, und endet mit 69, wenn der Proxy ihn nicht gibt. Das Zugriffslog von Squid zeigt dann `TCP_DENIED/403` mit Host und Port.
- Der Job `e2e` in CI startet Squid mit dieser Vorlage und einer Liste aus `ecclium init egress` bei jedem Pull Request und führt den Runner durch den Proxy ([Runner der Routinen](runner.md#container)). Aus dem Netz des Runners prüft er dabei: Das Lockziel ist weder über seinen Namen noch über seine Adresse erreichbar, ein öffentlicher Name ausserhalb von Docker löst nicht auf, und der Docker-Host antwortet an der Adresse des Gateways von `runner-int` nicht, auch nicht mit einer abgewiesenen Verbindung. Ohne die Gateway-Art `isolated` stand dort in CI eine Verbindung zu Port 22.
- Von Hand prüfen Sie aus einem Container im Netz `runner-int`, dass ein Tunnel zu ChurchTools geht, einer zu einem anderen Host nicht und eine Verbindung ohne Proxy scheitert, etwa mit `curl -sS -o /dev/null -w '%{http_connect}\n' -x http://egress:3128 https://example.church.tools/`. Erwartet sind 200 für ChurchTools und 403 für einen Host, der nicht auf der Liste steht.

## Grenzen

- Squid löst die Namen auf der Liste selbst auf. Zeigt der Name eines Ziels später auf eine andere öffentliche Adresse, geht der Tunnel dorthin. Squid prüft die Adresse vor dem Aufbau der Verbindung. Ob jemand, der das DNS eines Ziels der Liste kontrolliert, die Antwort zwischen Prüfung und Verbindung auf eine private Adresse ändern kann, ist nicht geprüft.
- Squid sieht den Namen im TLS des Tunnels nicht. Liegt ein Ziel der Liste bei einem CDN, das viele Kunden teilen, kann ein Tunnel dorthin TLS für einen anderen Kunden desselben CDN tragen.
- Squid sieht Host und Port jedes Ziels, Zeitpunkte und Grössen, nie Inhalte oder ein Token.
- Der Proxy verlangt keine Anmeldung und nimmt Verbindungen auf jeder Schnittstelle des Containers an. Er veröffentlicht keinen Port, und das Netz nach aussen darf ausser ihm keinen Container enthalten.
- Canonical baut das Image unregelmässig neu. Prüfen Sie bei einem Hinweis auf eine Lücke in Squid, ob ein neuer Digest bereitsteht.
- Was der Job `e2e` für den Resolver und den Docker-Host zeigt, gilt für die Version von Docker in CI. Docker leitet in einem Netz mit `internal: true` erst seit Docker 26.0 (CVE-2024-29018) keine Anfrage an DNS nach aussen weiter. Andere Versionen, eigene Resolver im Netz des Runners und ein Netz `runner-int` ohne die Gateway-Art `isolated`, etwa in einer eigenen Compose-Datei, prüft `ecclium doctor --runner` dort, wo der Runner läuft, nur über den direkten Weg zu ChurchTools; den Docker-Host prüft er nicht.
- Der Server hat keine Grenze im Netz. Für ihn gilt die Positivliste im Code ([ADR 0009](../adr/0009-positivliste-ausgehend.md)).
