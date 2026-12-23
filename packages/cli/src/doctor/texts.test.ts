import { describe, expect, it } from 'vitest';

import type { AccountCheck } from './accounts.js';
import type { EgressCheck } from './egress.js';
import {
  accountsSection,
  clockSection,
  egressSection,
  providerUseText,
  resultText,
  routinesCountText,
} from './texts.js';

// The texts of ecclium doctor for cases its test over real folders does
// not reach. All data are made up.

const target = (roles: readonly string[], host = 'demo.example') => ({
  host,
  port: '443',
  lan: false,
  roles,
});

const account = (rights: AccountCheck['rights']): AccountCheck => ({
  credential: 'berichte',
  routines: ['wochen-bericht'],
  refused: [],
  rights,
});

describe('the texts of ecclium doctor', () => {
  it('report a target with several roles, a refusal with a status and a failed handshake', () => {
    const check: EgressCheck = {
      kind: 'checked',
      targets: [
        {
          target: target(['ChurchTools', 'Anbieter ‹default›']),
          probe: { ok: false, reason: 'refused', status: 502 },
        },
        {
          target: target(['Ping des Runners'], 'ping.example'),
          probe: { ok: false, reason: 'tls' },
        },
        {
          target: target(['Anbieter ‹reserve›'], 'reserve.example'),
          probe: { ok: false, reason: 'refused', status: 403 },
        },
      ],
      outside: { ok: false, reason: 'no_answer' },
      wider: [
        { kind: 'subdomain', probe: { ok: true } },
        { kind: 'port', probe: { ok: false, reason: 'refused', status: 403 } },
      ],
      direct: { connected: false, reason: 'resolved' },
    };
    const { lines, findings } = egressSection(check, false);
    expect(lines).toContain(
      '  Befund: ChurchTools und Anbieter ‹default›: Der Proxy gibt keinen Tunnel, Status 502. Bei 502 oder 503 erreicht er das Ziel nicht, etwa weil sein Name nicht auflöst.',
    );
    expect(lines).toContain(
      '  Befund: Ping des Runners: Der Proxy gibt den Tunnel, aber TLS mit dem Ziel scheitert. Das Zertifikat ist nicht vertraut oder lautet auf einen anderen Namen, das Ziel spricht kein TLS, oder etwas auf dem Weg bricht TLS auf.',
    );
    // Only some targets refused with 403: the list is one of another
    // configuration.
    expect(lines).toContain(
      '  Die Ziele mit 403 fehlen in der Liste des Proxys, sie stammt wohl aus einer anderen Konfiguration. Erzeugen Sie sie mit ‹ecclium init egress› aus dieser Konfiguration neu und ersetzen Sie die Datei.',
    );
    expect(lines).toContain(
      '  Befund: Auf den Tunnel zu ‹ecclium-doctor.invalid›, einem Namen ausserhalb jeder Liste, antwortet der Proxy nicht mit 403.',
    );
    // A list by suffix lets the name under that of ChurchTools through.
    expect(lines).toContain(
      '  Befund: Ein Name unter dem von ChurchTools: Der Proxy gibt einen Tunnel. Seine Liste ist weiter als die aus ‹ecclium init egress›, die jedes Ziel nur mit genau seinem Namen und Port nennt, und lässt etwa alle Namen unter einem Ziel oder jeden Port durch. Nehmen Sie die Vorlage für Squid unverändert, mit der Liste aus ‹ecclium init egress›.',
    );
    expect(lines).toContain(
      '  ChurchTools auf einem anderen Port: weist der Proxy mit 403 ab, wie es sein soll.',
    );
    // The name of ChurchTools resolved directly: a resolver that asks
    // outside the internal network.
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^ {2}Befund: Direkt, ohne den Proxy, löst der Name von ChurchTools auf, aber keine Verbindung kommt zustande\./u,
      ),
    );
    expect(findings).toBe(6);
  });

  it('report a proxy that answers no tunnel', () => {
    const { lines } = egressSection(
      {
        kind: 'checked',
        targets: [
          {
            target: target(['ChurchTools']),
            probe: { ok: false, reason: 'no_answer' },
          },
        ],
        outside: undefined,
        wider: [
          { kind: 'subdomain', probe: undefined },
          { kind: 'port', probe: undefined },
        ],
        direct: { connected: false, reason: 'timeout' },
      },
      false,
    );
    expect(lines).toContain(
      '  Direkt, ohne den Proxy, kommt in 10 Sekunden keine Verbindung zu ChurchTools zustande, so wenig wie für den Runner mit derselben Frist. Ob schon der Name nicht auflöste, zeigt das nicht.',
    );
    expect(lines).toContain(
      '  Befund: ChurchTools: Der Proxy nimmt die Verbindung an, gibt aber in der Frist keine Antwort auf den Tunnel. Er erreicht das Ziel womöglich nicht, oder er antwortet selbst nicht.',
    );
  });

  it.each([
    [
      ['Anbieter ‹lokal›'],
      '  Befund: Anbieter ‹lokal› hat einen anderen Port als 443 und steht nicht in ‹ECCLIUM_EGRESS_ALLOW_LAN›. Die Vorlage für Squid liesse es nie durch, darum prüft ‹ecclium doctor› den Weg nicht. Liegt das Ziel im lokalen Netz, nehmen Sie Name und Port in ‹ECCLIUM_EGRESS_ALLOW_LAN› auf.',
    ],
    [
      ['ChurchTools', 'Anbieter ‹lokal›'],
      '  Befund: ChurchTools, Anbieter ‹lokal› haben einen anderen Port als 443 und stehen nicht in ‹ECCLIUM_EGRESS_ALLOW_LAN›. Die Vorlage für Squid liesse sie nie durch, darum prüft ‹ecclium doctor› den Weg nicht. Liegt das Ziel im lokalen Netz, nehmen Sie Name und Port in ‹ECCLIUM_EGRESS_ALLOW_LAN› auf.',
    ],
  ])('report targets the template never lets through: %j', (roles, line) => {
    expect(egressSection({ kind: 'ports', roles }, false)).toEqual({
      lines: ['Ausgehender Weg:', line],
      findings: 1,
    });
  });

  it('report an account whose token file or rights could not be used', () => {
    expect(
      accountsSection([account({ kind: 'account', code: 'token_file_mode' })])
        .lines,
    ).toContain(
      '    Befund: Das Token des Kontos lässt sich nicht verwenden, Code ‹token_file_mode›. Prüfen Sie die Datei ‹ct_token_<Alias>› im Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR›: Sie muss vorhanden sein, Ihrem Benutzer gehören und die Rechte 600 haben.',
    );
    expect(
      accountsSection([account({ kind: 'failed', code: 'upstream' })]).lines,
    ).toContain(
      '    Befund: Die Rechte liessen sich nicht lesen, Fehler ‹upstream›. Diesen Fehler gibt es auch, wenn das Konto mehr als 150 gesetzte Rechte hat. Ein Konto des Runners braucht nur die Rechte seiner Routinen.',
    );
    expect(
      accountsSection([account({ kind: 'failed', code: 'network' })]).lines,
    ).toContain(
      '    Befund: Die Rechte liessen sich nicht lesen, Fehler ‹network›. Ecclium erreichte ChurchTools nicht, mit einem Proxy auch nicht durch ihn.',
    );
    expect(
      accountsSection([account({ kind: 'failed', code: 'internal' })]).lines,
    ).toContain(
      '    Befund: Die Rechte liessen sich nicht lesen, Fehler ‹internal›.',
    );
  });

  it('report two accounts of one person as one finding', () => {
    const fine: AccountCheck['rights'] = {
      kind: 'judged',
      rights: { beyond: [], missing: [], exceptions: [] },
      cut: false,
    };
    const { lines, findings } = accountsSection([
      { ...account(fine), credential: 'runner', personId: 7 },
      { ...account(fine), credential: 'archiv', personId: 8 },
      { ...account(fine), credential: 'berichte', personId: 7 },
    ]);
    expect(findings).toBe(1);
    expect(lines.filter((line) => line.includes('derselben Person'))).toEqual([
      '  Befund: Die Konten ‹runner›, ‹berichte› gehören derselben Person in ChurchTools. Ihre Routinen lesen und schreiben mit denselben Rechten, und die Trennung der Konten in der Richtlinie gilt nicht. Geben Sie jedem Konto ein eigenes Dienstkonto.',
    ]);
    expect(
      accountsSection([
        { ...account(fine), credential: 'runner', personId: 7 },
        { ...account(fine), credential: 'berichte' },
      ]).findings,
    ).toBe(0);
  });

  it('report a list of categories ct_whoami cut short as not judged whole, and its exception without advice to remove it', () => {
    const { lines, findings } = accountsSection([
      account({
        kind: 'judged',
        rights: {
          beyond: [],
          missing: [],
          exceptions: [
            {
              routine: 'wochen-bericht',
              until: '2026-11-19' as never,
              holds: true,
            },
          ],
        },
        cut: true,
      }),
    ]);
    expect(lines).toContain(
      '    Befund: Das Konto darf in mehr als 10 Kategorien des Wikis oder in mehr als 10 Kalendern schreiben. ‹ct_whoami› nennt nur die ersten 10, darum prüft ‹ecclium doctor› das Recht ‹edit category› nicht ganz.',
    );
    expect(lines).toContain(
      '    Die Ausnahme ‹acceptRightsDrift› der Routine ‹wochen-bericht› gilt bis 19.11.2026: Ihre Läufe schreiben trotz zu weiter Rechte.',
    );
    expect(findings).toBe(1);
  });

  it('report rights the routines need and the account lacks', () => {
    const { lines, findings } = accountsSection([
      account({
        kind: 'judged',
        rights: {
          beyond: [],
          missing: [{ module: 'churchservice', right: 'view' }],
          exceptions: [],
        },
        cut: false,
      }),
    ]);
    expect(lines).toContain(
      '    Befund: Rechte, die seine Routinen brauchen und die ‹ct_whoami› nicht zeigt: ‹churchservice› ‹view›. Ein Schreibvorgang scheitert dann am Recht, und ein Lesen liefert womöglich weniger oder nichts. Rechte aus einer Gruppe zeigt ‹ct_whoami› womöglich nicht.',
    );
    expect(findings).toBe(1);
  });

  it('count routines, findings and providers in words', () => {
    expect(routinesCountText(1, 0)).toBe(
      'Routinen: 1 startet, 0 starten nicht.',
    );
    expect(routinesCountText(1_200, 2)).toBe(
      "Routinen: 1'200 starten, 2 starten nicht.",
    );
    const count = { findings: 0, policyFindings: 0, policyCounted: false };
    expect(resultText({ ...count, target: 'runner', findings: 1 })).toBe(
      'Ergebnis: 1 Befund zum Runner.',
    );
    expect(resultText({ ...count, target: 'runner' })).toBe(
      'Ergebnis: kein Befund zum Runner.',
    );
    expect(resultText({ ...count, target: 'http', findings: 2 })).toBe(
      'Ergebnis: 2 Befunde zum Server.',
    );
    expect(resultText({ ...count, target: 'stdio', policyFindings: 1 })).toBe(
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
    expect(
      resultText({
        target: 'stdio',
        findings: 1,
        policyFindings: 1,
        policyCounted: true,
      }),
    ).toBe(
      'Ergebnis: 1 Befund zum Server. Die übrigen Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
    expect(providerUseText('default', ['a', 'b'])).toBe(
      '‹default›: genutzt von ‹a›, ‹b›.',
    );
  });

  it('names the offset of the clock in whole seconds only with --show-values', () => {
    const measured = (offsetMs: number, uncertaintyMs: number) =>
      ({ kind: 'measured', offsetMs, uncertaintyMs }) as const;
    expect(clockSection(measured(-400, 600), true)).toEqual({
      lines: [
        'Uhr: Die lokale Uhr stimmt mit der Uhr von ChurchTools überein, auf etwa 1 Sekunde genau.',
      ],
      findings: 0,
    });
    expect(clockSection(measured(30_000, 1500), true).lines).toEqual([
      'Uhr: Die lokale Uhr geht gegenüber ChurchTools etwa 30 Sekunden vor, auf etwa 2 Sekunden genau.',
    ]);
    expect(clockSection(measured(30_000, 1500), false).lines).toEqual([
      'Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
    ]);
    // A wait of two minutes leaves an offset of 61 seconds open.
    expect(clockSection(measured(61_000, 60_500), false).findings).toBe(0);
    expect(clockSection(measured(1_000, 500), true).lines).toEqual([
      'Uhr: Die lokale Uhr geht gegenüber ChurchTools etwa 1 Sekunde vor, auf etwa 1 Sekunde genau.',
    ]);
  });
});
