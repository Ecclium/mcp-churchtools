/**
 * The texts of `ecclium doctor` in German (ADR 0055). They name a target
 * by its role, routines and accounts by their IDs and aliases and a right
 * by module and name; the host of a target only with `--show-values`. No
 * path, no ID of ChurchTools and no name of a person, so that the output
 * fits into a public issue as it is.
 *
 * Each section gives its lines and how many of them are findings. A line
 * that starts with «Befund» is one; the others say what was found to be
 * as it should, or what was not checked, or give a hint («Hinweis»).
 *
 * @packageDocumentation
 */
import type { OAuthClientDocuments } from '@ecclium/mcp-churchtools-core';
import type {
  DirectProbe,
  EgressTargetProbe,
} from '@ecclium/mcp-churchtools-core/http';
import type {
  ErrorCode,
  IsoDate,
  RightRef,
} from '@ecclium/mcp-churchtools-plugin-api';

import { formatNumber } from '../messages/index.js';
import { tokensFileText } from '../token/texts.js';
import type { AccountCheck } from './accounts.js';
import { type ClockCheck, clockIsOff } from './clock.js';
import type { CheckedTarget, EgressCheck, WiderProbe } from './egress.js';
import { outsideTarget } from './egress.js';
import {
  expiringWithinDays,
  type HttpTokensCheck,
  type TokenJudgement,
  unusedAfterDays,
} from './http-tokens.js';
import {
  type ImageAgeCheck,
  imageAgeHintDays,
  maxImageAgeDays,
} from './image.js';
import type { DoctorTarget } from './options.js';
import type { ServerRightsCheck } from './server-rights.js';
import type { SignInCheck } from './sign-in.js';

/** Lines of a section and how many of them are findings. */
export interface Section {
  readonly lines: readonly string[];
  readonly findings: number;
}

const quote = (text: string): string => `‹${text}›`;

/** The start of a line that is a finding. */
export const findingPrefix = 'Befund: ';

/**
 * How many lines are findings: they start like every finding, after the
 * indent.
 *
 * @param lines - The lines of a section, such as those of the policy.
 * @returns How many of them are findings.
 * @example
 * ```ts
 * countFindings(policyLines(config.policy, { showValues: false }));
 * ```
 */
export const countFindings = (lines: readonly string[]): number =>
  lines.filter((line) => line.trimStart().startsWith(findingPrefix)).length;

// A date of the policy, as people in Switzerland write it.
const dayText = (day: IsoDate): string => {
  const [year = '', month = '', date = ''] = day.split('-');
  return `${date}.${month}.${year}`;
};

/** The heading of the report, for each kind of the check (ADR 0080). */
export const headingTexts: Readonly<Record<DoctorTarget, string>> =
  Object.freeze({
    stdio:
      'Prüfung durch ‹ecclium doctor›: der Server über stdio, mit der Konfiguration, mit der ‹ecclium stdio› startet. Den Server über HTTP prüft ‹ecclium doctor --http›, den Runner ‹ecclium doctor --runner›.',
    http: 'Prüfung durch ‹ecclium doctor --http›: der Server über HTTP, mit der Konfiguration, mit der ‹ecclium serve-http› startet.',
    runner:
      'Prüfung durch ‹ecclium doctor --runner›: der Runner, mit der Konfiguration, mit der ‹ecclium runner› startet.',
  });

/** The line for a valid configuration. */
export const configValidTexts: Readonly<Record<DoctorTarget, string>> =
  Object.freeze({
    stdio:
      'Die Konfiguration des Servers über stdio ist gültig. Einzelheiten zeigt ‹ecclium config check›.',
    http: 'Die Konfiguration des Servers über HTTP ist gültig.',
    runner:
      'Die Konfiguration des Runners ist gültig. Einzelheiten zeigt ‹ecclium config check --runner›.',
  });

/** The line after the report of an invalid configuration. */
export const configInvalidTexts: Readonly<Record<DoctorTarget, string>> =
  Object.freeze({
    stdio:
      'Mit dieser Konfiguration startet der Server über stdio nicht, darum prüft ‹ecclium doctor› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor› erneut auf.',
    http: 'Mit dieser Konfiguration startet der Server über HTTP nicht, darum prüft ‹ecclium doctor --http› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor --http› erneut auf.',
    runner:
      'Mit dieser Konfiguration startet der Runner nicht, darum prüft ‹ecclium doctor --runner› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor --runner› erneut auf.',
  });

/**
 * The line when a check of a server finds variables only the runner
 * reads: the environment is likely the one of the runner.
 */
export const runnerHintText =
  'Die Umgebung setzt Variablen, die nur der Runner liest. Den Runner prüft ‹ecclium doctor --runner›.';

/** The line before the warnings of the start. */
export const warningsHeadingTexts: Readonly<Record<DoctorTarget, string>> =
  Object.freeze({
    stdio: 'Beim Start meldet der Server:',
    http: 'Beim Start meldet der Server:',
    runner: 'Beim Start meldet der Runner:',
  });

/**
 * The finding for the relaxed check of the secret files in the official
 * image (ADR 0038), after the warning of the start says why.
 */
export const secretFileCheckRelaxedText =
  'Eigentümer und Rechte der Dateien mit Geheimnissen prüft Ecclium nicht, weil ‹ECCLIUM_SECRET_FILE_CHECK› auf ‹relaxed› steht. Legen Sie die Dateien dem Benutzer des Images mit den Rechten 400 oder 600 ab, sobald Ihre Plattform es erlaubt, und entfernen Sie die Variable.';

/**
 * Under the findings of the policy of a server that offers tools to
 * write: the empty interactive part counts, unlike the other findings of
 * the policy.
 */
export const interactiveCountedText =
  '  Der Befund zum leeren interaktiven Teil zählt für den Exit-Code, weil der Server Tools zum Schreiben anbietet. Ohne solche Tools, etwa mit ‹ECCLIUM_READ_ONLY›, zählt er nicht.';

const plural = (count: number, one: string, many: string): string =>
  count === 1 ? `1 ${one}` : `${formatNumber(count)} ${many}`;

/** What the last line of the report counts. */
export interface ResultCount {
  /** The kind of the check. */
  readonly target: DoctorTarget;
  /** The findings that count for the exit code. */
  readonly findings: number;
  /** The findings of the policy that do not count. */
  readonly policyFindings: number;
  /**
   * Whether a finding of the policy counts among the findings, the empty
   * interactive part of a server that writes.
   */
  readonly policyCounted: boolean;
}

/**
 * The last line: how many findings count for the exit code, and whether
 * the findings of the policy above do not.
 *
 * @param count - The kind of the check and what it counts.
 * @returns One text.
 * @example
 * ```ts
 * resultText({ target: 'runner', findings: 0, policyFindings: 1, policyCounted: false });
 * ```
 */
export function resultText(count: ResultCount): string {
  const { target, findings, policyFindings, policyCounted } = count;
  const about = target === 'runner' ? 'zum Runner' : 'zum Server';
  const counted =
    findings === 0
      ? `Ergebnis: kein Befund ${about}.`
      : `Ergebnis: ${plural(findings, 'Befund', 'Befunde')} ${about}.`;
  if (policyFindings === 0) return counted;
  return `${counted} Die ${policyCounted ? 'übrigen ' : ''}Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.`;
}

// The roles of a target, such as «ChurchTools und Anbieter ‹default›»,
// with its name and port only on request.
const targetLabel = (target: CheckedTarget, showValues: boolean): string => {
  const roles = target.target.roles.join(' und ');
  return showValues
    ? `${roles} (${quote(`${target.target.host}:${target.target.port}`)})`
    : roles;
};

const targetTexts = (
  label: string,
  probe: EgressTargetProbe | undefined,
): { readonly text: string; readonly finding: boolean } => {
  if (probe === undefined) {
    return { text: `${label}: nicht geprüft.`, finding: false };
  }
  if (probe.ok) {
    return {
      text: `${label}: Tunnel über den Proxy und TLS in Ordnung.`,
      finding: false,
    };
  }
  switch (probe.reason) {
    case 'refused':
      return {
        text:
          probe.status === 403
            ? `${findingPrefix}${label}: Der Proxy weist den Tunnel mit 403 ab. Das Ziel steht nicht in seiner Liste, oder die Liste ist unvollständig.`
            : `${findingPrefix}${label}: Der Proxy gibt keinen Tunnel, Status ${String(probe.status)}. Bei 502 oder 503 erreicht er das Ziel nicht, etwa weil sein Name nicht auflöst.`,
        finding: true,
      };
    case 'unreachable':
      return {
        text: `${findingPrefix}${label}: Der Proxy aus ‹ECCLIUM_EGRESS_PROXY› ist nicht erreichbar. Prüfen Sie, ob er läuft und ob Name und Port stimmen. Die übrigen Ziele prüft ‹ecclium doctor› darum nicht.`,
        finding: true,
      };
    case 'no_answer':
      return {
        text: `${findingPrefix}${label}: Der Proxy nimmt die Verbindung an, gibt aber in der Frist keine Antwort auf den Tunnel. Er erreicht das Ziel womöglich nicht, oder er antwortet selbst nicht.`,
        finding: true,
      };
    case 'tls':
      return {
        text: `${findingPrefix}${label}: Der Proxy gibt den Tunnel, aber TLS mit dem Ziel scheitert. Das Zertifikat ist nicht vertraut oder lautet auf einen anderen Namen, das Ziel spricht kein TLS, oder etwas auf dem Weg bricht TLS auf.`,
        finding: true,
      };
  }
};

const outsideName = quote(outsideTarget.host);

const outsideTexts = (
  probe: EgressTargetProbe | undefined,
): { readonly text: string; readonly finding: boolean } => {
  if (probe === undefined) {
    return {
      text: `Ein Ziel ausserhalb der Liste (${outsideName}): nicht geprüft.`,
      finding: false,
    };
  }
  if (probe.ok) {
    return {
      text: `${findingPrefix}Der Proxy gibt einen Tunnel zu ${outsideName}, einem Namen ausserhalb jeder Liste. Er lässt also Ziele durch, die die Konfiguration nicht nennt. Nehmen Sie die Vorlage für Squid unverändert, mit der Liste aus ‹ecclium init egress›.`,
      finding: true,
    };
  }
  if (probe.reason === 'refused' && probe.status === 403) {
    return {
      text: `Ein Ziel ausserhalb der Liste (${outsideName}) weist der Proxy mit 403 ab, wie es sein soll.`,
      finding: false,
    };
  }
  if (probe.reason === 'refused') {
    return {
      text: `${findingPrefix}Für ${outsideName}, einen Namen ausserhalb jeder Liste, antwortet der Proxy mit Status ${String(probe.status)} statt 403. Er hat den Namen also aufzulösen oder zu erreichen versucht, statt ihn an der Liste abzuweisen, und kann über DNS nach aussen sprechen. Nehmen Sie die Vorlage für Squid unverändert.`,
      finding: true,
    };
  }
  return {
    text: `${findingPrefix}Auf den Tunnel zu ${outsideName}, einem Namen ausserhalb jeder Liste, antwortet der Proxy nicht mit 403.`,
    finding: true,
  };
};

// Never with the name of ChurchTools, also not with `--show-values`.
const widerLabels: Readonly<Record<WiderProbe['kind'], string>> = {
  subdomain: 'Ein Name unter dem von ChurchTools',
  port: 'ChurchTools auf einem anderen Port',
};

const widerTexts = (
  wider: WiderProbe,
): { readonly text: string; readonly finding: boolean } => {
  const label = widerLabels[wider.kind];
  const { probe } = wider;
  if (probe === undefined) {
    return { text: `${label}: nicht geprüft.`, finding: false };
  }
  if (!probe.ok && probe.reason === 'refused' && probe.status === 403) {
    return {
      text: `${label}: weist der Proxy mit 403 ab, wie es sein soll.`,
      finding: false,
    };
  }
  if (probe.ok) {
    return {
      text: `${findingPrefix}${label}: Der Proxy gibt einen Tunnel. Seine Liste ist weiter als die aus ‹ecclium init egress›, die jedes Ziel nur mit genau seinem Namen und Port nennt, und lässt etwa alle Namen unter einem Ziel oder jeden Port durch. Nehmen Sie die Vorlage für Squid unverändert, mit der Liste aus ‹ecclium init egress›.`,
      finding: true,
    };
  }
  return {
    text: `${findingPrefix}${label}: Der Proxy antwortet nicht mit 403. Er hat das Ziel also aufzulösen oder zu erreichen versucht, statt es an der Liste abzuweisen. Nehmen Sie die Vorlage für Squid unverändert.`,
    finding: true,
  };
};

const directTexts = (
  direct: DirectProbe,
): { readonly text: string; readonly finding: boolean } => {
  if (direct.connected) {
    return {
      text: `${findingPrefix}Direkt, ohne den Proxy, steht eine Verbindung zu ChurchTools. Der Runner kommt so am Proxy vorbei nach aussen. Geben Sie ihm nur ein internes Netz, in dem der Proxy der einzige Weg nach aussen ist, und rufen Sie ‹ecclium doctor› dort auf, wo der Runner läuft.`,
      finding: true,
    };
  }
  switch (direct.reason) {
    case 'dns':
      return {
        text: 'Direkt, ohne den Proxy, löst der Name von ChurchTools nicht auf, und keine Verbindung kommt zustande. Ob eine Verbindung zu einer IP-Adresse durchkäme, zeigt das nicht.',
        finding: false,
      };
    case 'timeout':
      return {
        text: 'Direkt, ohne den Proxy, kommt in 10 Sekunden keine Verbindung zu ChurchTools zustande, so wenig wie für den Runner mit derselben Frist. Ob schon der Name nicht auflöste, zeigt das nicht.',
        finding: false,
      };
    // The name resolved, so the resolver of the runner answers for a name
    // outside its internal network, and queries of DNS could carry data
    // out past the proxy (ADR 0035).
    case 'resolved':
      return {
        text: `${findingPrefix}Direkt, ohne den Proxy, löst der Name von ChurchTools auf, aber keine Verbindung kommt zustande. Der Runner fragt also einen Resolver, der Namen ausserhalb seines internen Netzes auflöst, und über Anfragen an DNS können Daten am Proxy vorbei nach aussen gehen. Docker leitet in einem Netz mit ‹internal: true› seit Docker 26.0 (CVE-2024-29018) keine Anfrage nach aussen weiter. Geben Sie dem Runner nur ein solches Netz. Steht der Name in ‹/etc/hosts› des Containers, etwa über ‹extra_hosts›, nehmen Sie ihn dort heraus, damit die Prüfung etwas aussagt.`,
        finding: true,
      };
    case 'no_connection':
      return {
        text: 'Direkt, ohne den Proxy, kommt keine Verbindung zu ChurchTools zustande. Ob der Name auflöste, zeigt der Fehler nicht.',
        finding: false,
      };
  }
};

/**
 * The section of the outbound path.
 *
 * @param check - What the check found.
 * @param showValues - Whether to name host and port of each target.
 * @returns The lines and the number of findings.
 * @example
 * ```ts
 * egressSection(await checkEgress(config, egressProbes), false);
 * ```
 */
export function egressSection(
  check: EgressCheck,
  showValues: boolean,
): Section {
  const lines = ['Ausgehender Weg:'];
  if (check.kind === 'off') {
    lines.push(
      `  ${findingPrefix}Mit ‹ECCLIUM_EGRESS=off› geht der Runner ohne Grenze im Netz nach aussen, an jedes Ziel. ‹ecclium doctor› prüft den Weg dann nicht. Geben Sie dem Runner einen Proxy mit ‹ECCLIUM_EGRESS_PROXY› und der Vorlage für Squid.`,
    );
    return { lines, findings: 1 };
  }
  if (check.kind === 'ports') {
    const { roles } = check;
    lines.push(
      `  ${findingPrefix}${roles.join(', ')} ${roles.length === 1 ? 'hat' : 'haben'} einen anderen Port als 443 und ${roles.length === 1 ? 'steht' : 'stehen'} nicht in ‹ECCLIUM_EGRESS_ALLOW_LAN›. Die Vorlage für Squid liesse ${roles.length === 1 ? 'es' : 'sie'} nie durch, darum prüft ‹ecclium doctor› den Weg nicht. Liegt das Ziel im lokalen Netz, nehmen Sie Name und Port in ‹ECCLIUM_EGRESS_ALLOW_LAN› auf.`,
    );
    return { lines, findings: 1 };
  }
  let findings = 0;
  for (const target of check.targets) {
    const found = targetTexts(targetLabel(target, showValues), target.probe);
    lines.push(`  ${found.text}`);
    if (found.finding) findings += 1;
  }
  const probed = check.targets.flatMap(({ probe }) =>
    probe === undefined ? [] : [probe],
  );
  const refused = probed.filter(
    (probe) => !probe.ok && probe.reason === 'refused' && probe.status === 403,
  );
  if (refused.length > 0 && refused.length === probed.length) {
    lines.push(
      '  Weil der Proxy jedes Ziel mit 403 abweist, ist die Liste der Ziele wohl unvollständig, etwa ohne ihre letzte Zeile, oder sie stammt aus einer anderen Konfiguration. Erzeugen Sie sie mit ‹ecclium init egress› neu und ersetzen Sie die Datei; hängen Sie nie an eine Liste an.',
    );
  } else if (refused.length > 0) {
    lines.push(
      '  Die Ziele mit 403 fehlen in der Liste des Proxys, sie stammt wohl aus einer anderen Konfiguration. Erzeugen Sie sie mit ‹ecclium init egress› aus dieser Konfiguration neu und ersetzen Sie die Datei.',
    );
  }
  for (const found of [
    outsideTexts(check.outside),
    ...check.wider.map(widerTexts),
    directTexts(check.direct),
  ]) {
    lines.push(`  ${found.text}`);
    if (found.finding) findings += 1;
  }
  lines.push(
    '  Nicht geprüft: die Sperre privater und besonderer Adressen im Proxy. Ein Name ausserhalb der Liste endet schon vorher mit 403, und die Sperre selbst bräuchte einen Namen der Liste, der auf eine private Adresse zeigt. Sie belegt nur ein Lauf der Vorlage für Squid mit Docker.',
  );
  return { lines, findings };
}

/**
 * The line of a provider: which routines that start use its model.
 *
 * @param alias - The alias of the provider.
 * @param routines - The IDs of the routines that start with its model.
 * @returns One text.
 * @example
 * ```ts
 * providerUseText('default', ['dienstplan-report']);
 * ```
 */
export function providerUseText(
  alias: string,
  routines: readonly string[],
): string {
  return routines.length === 0
    ? `${quote(alias)}: Keine Routine, die startet, nutzt ihn. Die Liste aus ‹ecclium init egress› nennt den Anbieter trotzdem.`
    : `${quote(alias)}: genutzt von ${routines.map(quote).join(', ')}.`;
}

/** The line without a file of the providers. */
export const noProvidersText =
  'Anbieter von Sprachmodellen: keine Datei der Anbieter, also auch keine Routine mit Modell.';

const rightsText = (rights: readonly RightRef[]): string =>
  rights
    .map(({ module, right }) => `${quote(module)} ${quote(right)}`)
    .join(', ');

const networkHint =
  ' Ecclium erreichte ChurchTools nicht, mit einem Proxy auch nicht durch ihn.';

// What a code of the pipeline says about an account of the runner, after
// the code.
const failureHints: Partial<Readonly<Record<ErrorCode, string>>> =
  Object.freeze({
    auth: ' ChurchTools nimmt das Token des Kontos nicht an. Erneuern Sie das Token in der Datei des Kontos.',
    upstream:
      ' Diesen Fehler gibt es auch, wenn das Konto mehr als 150 gesetzte Rechte hat. Ein Konto des Runners braucht nur die Rechte seiner Routinen.',
    network: networkHint,
  });

// The same for the account of the server.
const serverFailureHints: Partial<Readonly<Record<ErrorCode, string>>> =
  Object.freeze({
    auth: ' ChurchTools nimmt das Token des Servers nicht an. Erneuern Sie das Token in der Datei aus ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›.',
    upstream:
      ' Diesen Fehler gibt es auch, wenn das Konto mehr als 150 gesetzte Rechte hat. Das Konto des Servers braucht nur die Rechte seiner Tools.',
    network: networkHint,
  });

const unknownRightsText = `${findingPrefix}ChurchTools gab die Rechte in einer Form, die Ecclium nicht kennt. ‹ecclium doctor› prüft sie darum nicht.`;

const cutText = `${findingPrefix}Das Konto darf in mehr als 10 Kategorien des Wikis oder in mehr als 10 Kalendern schreiben. ‹ct_whoami› nennt nur die ersten 10, darum prüft ‹ecclium doctor› das Recht ‹edit category› nicht ganz.`;

const accountLines = (account: AccountCheck): Section => {
  const name =
    account.credential === 'runner'
      ? `Konto ${quote('runner')}, das eigene Konto des Runners`
      : `Konto ${quote(account.credential)}`;
  const routines =
    account.routines.length === 0
      ? 'keine Routine, die startet'
      : `Routinen, die starten: ${account.routines.map(quote).join(', ')}`;
  const refused =
    account.refused.length === 0
      ? ''
      : `; nicht starten: ${account.refused.map(({ routineId }) => quote(routineId)).join(', ')}`;
  const lines = [`  ${name}: ${routines}${refused}.`];
  const { rights } = account;
  switch (rights.kind) {
    case 'account':
      lines.push(
        `    ${findingPrefix}Das Token des Kontos lässt sich nicht verwenden, Code ${quote(rights.code)}. Prüfen Sie die Datei ‹ct_token_<Alias>› im Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR›: Sie muss vorhanden sein, Ihrem Benutzer gehören und die Rechte 600 haben.`,
      );
      return { lines, findings: 1 };
    case 'unknown':
      lines.push(`    ${unknownRightsText}`);
      return { lines, findings: 1 };
    case 'failed':
      lines.push(
        `    ${findingPrefix}Die Rechte liessen sich nicht lesen, Fehler ${quote(rights.code)}.${failureHints[rights.code] ?? ''}`,
      );
      return { lines, findings: 1 };
    case 'judged':
      break;
  }
  let findings = 0;
  const { beyond, missing, exceptions } = rights.rights;
  if (beyond.length === 0) {
    lines.push('    Rechte: keine, die seine Routinen nicht brauchen.');
  } else {
    findings += 1;
    lines.push(
      `    ${findingPrefix}Rechte, die seine Routinen nicht brauchen: ${rightsText(beyond)}.`,
    );
  }
  if (missing.length > 0) {
    findings += 1;
    lines.push(
      `    ${findingPrefix}Rechte, die seine Routinen brauchen und die ‹ct_whoami› nicht zeigt: ${rightsText(missing)}. Ein Schreibvorgang scheitert dann am Recht, und ein Lesen liefert womöglich weniger oder nichts. Rechte aus einer Gruppe zeigt ‹ct_whoami› womöglich nicht.`,
    );
  }
  if (rights.cut) {
    findings += 1;
    lines.push(`    ${cutText}`);
  }
  for (const { routine, until, holds } of exceptions) {
    const exception = `Die Ausnahme ‹acceptRightsDrift› der Routine ${quote(routine)}`;
    if (!holds) {
      lines.push(
        `    ${exception} gilt heute nicht, sie endet am ${dayText(until)} oder beginnt später.`,
      );
    } else if (beyond.length > 0 || rights.cut) {
      lines.push(
        `    ${exception} gilt bis ${dayText(until)}: Ihre Läufe schreiben trotz zu weiter Rechte.`,
      );
    } else {
      findings += 1;
      lines.push(
        `    ${findingPrefix}${exception} gilt bis ${dayText(until)}, obwohl die Rechte passen. Entfernen Sie sie, damit sie keine spätere Drift verdeckt.`,
      );
    }
  }
  return { lines, findings };
};

/**
 * The section of the accounts of the runner.
 *
 * @param accounts - What the check found for each account.
 * @returns The lines and the number of findings.
 * @example
 * ```ts
 * accountsSection(await checkAccounts(options));
 * ```
 */
export function accountsSection(accounts: readonly AccountCheck[]): Section {
  const lines = [
    'Konten des Runners, Rechte gelesen mit ‹ct_whoami› mit dem Token des Kontos und vermerkt im Audit:',
  ];
  let findings = 0;
  for (const account of accounts) {
    const section = accountLines(account);
    lines.push(...section.lines);
    findings += section.findings;
  }
  // Two aliases of one person are one account with the rights of both,
  // whatever their tokens (ADR 0033). The start compares only the tokens.
  const byPerson = new Map<number, string[]>();
  for (const { credential, personId } of accounts) {
    if (personId === undefined) continue;
    byPerson.set(personId, [...(byPerson.get(personId) ?? []), credential]);
  }
  for (const aliases of byPerson.values()) {
    if (aliases.length < 2) continue;
    lines.push(
      `  ${findingPrefix}Die Konten ${aliases.map(quote).join(', ')} gehören derselben Person in ChurchTools. Ihre Routinen lesen und schreiben mit denselben Rechten, und die Trennung der Konten in der Richtlinie gilt nicht. Geben Sie jedem Konto ein eigenes Dienstkonto.`,
    );
    findings += 1;
  }
  lines.push(
    '  Rechte zählen nur für Routinen, die starten. Was nur eine Routine braucht, die nicht startet, etwa ohne ihren Anbieter, gilt als zu weit. So bewertet auch der Write-Guard vor dem Schreiben eines Laufs: Die Schreibvorgänge des Kontos kämen in die Freigabe-Warteschlange, ausser eine Ausnahme ‹acceptRightsDrift› gilt.',
  );
  return { lines, findings };
}

/** The finding when the audit file of the reads cannot be used. */
export const accountsNoAuditText =
  'Konten des Runners: nicht geprüft, weil sich die Audit-Datei oder der Ordner der Zähler im Zustandsordner nicht verwenden lässt; den Grund nennt die Zeile auf stderr. Ohne Audit liest ‹ecclium doctor› nichts aus ChurchTools.';

const keyOf = ({ module, right }: RightRef): string =>
  `${module}\u0000${right}`;

/**
 * The section of the account of the server.
 *
 * @param check - How the rights of the account came out.
 * @returns The lines and the number of findings.
 * @example
 * ```ts
 * serverRightsSection(await checkServerRights(options));
 * ```
 */
export function serverRightsSection(check: ServerRightsCheck): Section {
  const lines = [
    'Konto des Servers, Rechte gelesen mit ‹ct_whoami› mit dem Token des Servers und vermerkt im Audit:',
  ];
  switch (check.kind) {
    case 'unknown':
      lines.push(`  ${unknownRightsText}`);
      return { lines, findings: 1 };
    case 'failed':
      lines.push(
        `  ${findingPrefix}Die Rechte liessen sich nicht lesen, Fehler ${quote(check.code)}.${serverFailureHints[check.code] ?? ''}`,
      );
      return { lines, findings: 1 };
    case 'judged':
      break;
  }
  const { beyond, missing, writing } = check.rights;
  const writes = new Set(writing.map(keyOf));
  // With the toolset api the server reads whatever the account may read,
  // so only a right to write is too wide; a server that only reads names
  // its rights to write on a line of their own.
  const wide = beyond.filter((ref) =>
    writes.has(keyOf(ref)) ? !check.readOnly : !check.escapeHatch,
  );
  const written = check.readOnly ? writing : [];
  let findings = 0;
  if (wide.length === 0 && written.length === 0) {
    lines.push('  Rechte: keine, die seine Tools nicht brauchen.');
  }
  if (wide.length > 0) {
    findings += 1;
    lines.push(
      `  ${findingPrefix}Rechte, die seine Tools nicht brauchen: ${rightsText(wide)}.`,
    );
  }
  if (written.length > 0) {
    findings += 1;
    lines.push(
      `  ${findingPrefix}Rechte zum Schreiben, obwohl der Server mit ‹ECCLIUM_READ_ONLY› nur liest: ${rightsText(written)}. Entziehen Sie sie dem Konto, der Server braucht sie nicht.`,
    );
  }
  if (check.escapeHatch) {
    lines.push(
      '  Mit dem Toolset ‹api› liest der Server, was das Konto lesen darf. Ein Recht zum Lesen zählt darum nie als zu weit.',
    );
  }
  if (missing.length > 0) {
    findings += 1;
    lines.push(
      `  ${findingPrefix}Rechte, die seine Tools brauchen und die ‹ct_whoami› nicht zeigt: ${rightsText(missing)}. Ein Tool liefert dann womöglich weniger oder nichts, und ein Schreibvorgang scheitert am Recht. Schalten Sie Toolsets ab, die der Server nicht braucht. Rechte aus einer Gruppe zeigt ‹ct_whoami› womöglich nicht.`,
    );
  }
  if (check.cut) {
    findings += 1;
    lines.push(`  ${cutText}`);
  }
  return { lines, findings };
}

/**
 * The line when the server runs without a folder of state: then no audit
 * file exists, and doctor reads nothing from ChurchTools.
 */
export const serverRightsNoStateText =
  'Konto des Servers: nicht geprüft, weil ‹ECCLIUM_STATE_DIR› nicht gesetzt ist. Ohne Audit liest ‹ecclium doctor› nichts aus ChurchTools.';

/** The finding when the audit file of the read cannot be used. */
export const serverRightsNoAuditText =
  'Konto des Servers: nicht geprüft, weil sich die Audit-Datei oder der Ordner der Zähler im Zustandsordner nicht verwenden lässt; den Grund nennt die Zeile auf stderr. Ohne Audit liest ‹ecclium doctor› nichts aus ChurchTools.';

/**
 * The line of the clock. Without `--show-values` it says only whether the
 * clock is off by more than 60 seconds, not by how much.
 *
 * @param check - How the clock came out.
 * @param showValues - Whether to name the offset in seconds.
 * @returns The line and whether it is a finding.
 * @example
 * ```ts
 * clockSection(clock.check(), false);
 * ```
 */
export function clockSection(check: ClockCheck, showValues: boolean): Section {
  switch (check.kind) {
    case 'none':
      return {
        lines: [
          'Uhr: nicht geprüft, weil keine Antwort von ChurchTools vorliegt.',
        ],
        findings: 0,
      };
    case 'no_date':
      return {
        lines: [
          'Uhr: nicht geprüft, weil ChurchTools keine lesbare Uhrzeit mitschickte.',
        ],
        findings: 0,
      };
    case 'measured':
      break;
  }
  const seconds = Math.round(Math.abs(check.offsetMs) / 1000);
  const margin = Math.max(1, Math.ceil(check.uncertaintyMs / 1000));
  const exact = `Die lokale Uhr ${
    seconds === 0
      ? 'stimmt mit der Uhr von ChurchTools überein'
      : `geht gegenüber ChurchTools etwa ${plural(seconds, 'Sekunde', 'Sekunden')} ${check.offsetMs > 0 ? 'vor' : 'nach'}`
  }, auf etwa ${plural(margin, 'Sekunde', 'Sekunden')} genau.`;
  if (!clockIsOff(check)) {
    return {
      lines: [
        `Uhr: ${showValues ? exact : 'Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.'}`,
      ],
      findings: 0,
    };
  }
  return {
    lines: [
      `${findingPrefix}${showValues ? exact : 'Die lokale Uhr weicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.'} Zeitstempel im Audit und in den Logs stimmen dann nicht, und was von der Zeit abhängt, etwa Anmeldungen über OAuth oder die Zeitpläne des Runners, kann scheitern oder zur falschen Zeit laufen. Lassen Sie die Uhr über NTP stellen; in einem Container gilt die Uhr des Hosts.`,
    ],
    findings: 1,
  };
}

/**
 * The line of the age of the image. The day of the context of the build
 * is no secret and shows also without `--show-values`.
 *
 * @param check - How the age of the image came out.
 * @returns The line and whether it is a finding.
 * @example
 * ```ts
 * imageAgeSection(checkImageAge(Date.now()));
 * ```
 */
export function imageAgeSection(check: ImageAgeCheck): Section {
  switch (check.kind) {
    case 'outside':
      return {
        lines: [
          'Alter des Images: nicht geprüft, weil ‹ecclium doctor› nicht im offiziellen Image läuft.',
        ],
        findings: 0,
      };
    case 'unreadable':
      return {
        lines: [
          'Alter des Images: nicht geprüft, weil die Datei mit dem Tag des Images fehlt, nicht dem Benutzer root gehört, von anderen beschrieben werden darf oder keinen Tag enthält.',
        ],
        findings: 0,
      };
    case 'future':
      return {
        lines: [
          `Alter des Images: nicht geprüft, weil der Tag des Images, der ${dayText(check.day)}, nach dem heutigen liegt. Prüfen Sie die Uhr.`,
        ],
        findings: 0,
      };
    case 'dated':
      break;
  }
  const age = `${plural(check.days, 'Tag', 'Tage')}, Kontext vom ${dayText(check.day)}`;
  if (check.days < imageAgeHintDays) {
    return { lines: [`Alter des Images: ${age}.`], findings: 0 };
  }
  if (check.days <= maxImageAgeDays) {
    return {
      lines: [
        `Hinweis: Das Image ist ${String(check.days)} Tage alt, Kontext vom ${dayText(check.day)}. Prüfen Sie, ob es eine neuere Fassung von Ecclium gibt, beim Self-Hosting mit «./update.sh --check». Ab ${String(maxImageAgeDays + 1)} Tagen ist das Alter ein Befund.`,
      ],
      findings: 0,
    };
  }
  return {
    lines: [
      `${findingPrefix}Das Image ist älter als ${String(maxImageAgeDays)} Tage: ${age}. Seine Basis-Images von Node.js und Debian sind per Digest fest, darum macht ein neues Bauen aus demselben Kontext nichts jünger. Aktualisieren Sie Ecclium auf eine neuere Fassung.`,
    ],
    findings: 1,
  };
}

const tokensVariable = '‹ECCLIUM_HTTP_TOKENS_FILE›';
const useNotRead =
  'letzter Gebrauch nicht geprüft, weil er sich im Ordner der Zähler im Zustandsordner nicht lesen liess';

// The days of a name, only with --show-values.
const tokenDetails = (
  judged: Extract<TokenJudgement, { kind: 'judged' }>,
): string => {
  const holds = `gilt bis und mit ${dayText(judged.expiresAt)}`;
  if (judged.daysLeft < 0) return holds;
  if (judged.lastUse === undefined)
    return `${holds}, letzter Gebrauch unbekannt`;
  if (judged.lastUse === null) {
    return `${holds}, nie benutzt, erstellt am ${dayText(judged.createdAt)}`;
  }
  return `${holds}, zuletzt benutzt am ${dayText(judged.lastUse)}`;
};

// The lines of one name: its findings, or that it has none.
const tokenLines = (
  judged: TokenJudgement,
  label: string,
  showValues: boolean,
): Section => {
  if (judged.kind === 'ahead') {
    return {
      lines: [
        `  ${label}: nicht geprüft, weil es erst ab einem späteren Tag gilt. Prüfen Sie die Uhr.`,
      ],
      findings: 0,
    };
  }
  const details = showValues ? ` (${tokenDetails(judged)})` : '';
  const lines: string[] = [];
  if (judged.daysLeft < 0) {
    lines.push(
      `  ${findingPrefix}${label} gilt nicht mehr${details}. Ein Client mit diesem Token kann sich nicht mehr anmelden. Ersetzen Sie es mit ‹ecclium token rotate› oder entfernen Sie es mit ‹ecclium token revoke›.`,
    );
  } else if (judged.daysLeft <= expiringWithinDays) {
    lines.push(
      `  ${findingPrefix}${label} läuft in höchstens ${String(expiringWithinDays)} Tagen ab${details}. Danach kann sich ein Client mit diesem Token nicht mehr anmelden. Ersetzen Sie es rechtzeitig mit ‹ecclium token rotate›; sieben Tage lang gelten dann beide Tokens.`,
    );
  }
  if (judged.daysUnused !== undefined && judged.daysUnused > unusedAfterDays) {
    lines.push(
      `  ${findingPrefix}${label} ist seit über ${String(unusedAfterDays)} Tagen nicht benutzt${details}. Ein Token, das kein Client braucht, kann nur noch in falsche Hände geraten. Entfernen Sie es mit ‹ecclium token revoke›, wenn kein Client es mehr braucht.`,
    );
  }
  const findings = lines.length;
  const unread = judged.daysLeft >= 0 && judged.lastUse === undefined;
  if (findings === 0) {
    lines.push(
      unread
        ? `  ${label}: kein Befund zum Ablauf${details}; ${useNotRead}.`
        : `  ${label}: kein Befund${details}.`,
    );
  } else if (unread) {
    lines.push(`  ${label}: ${useNotRead}.`);
  }
  return { lines, findings };
};

/**
 * The lines of the bearer tokens of the server over HTTP. Without
 * `--show-values` a name shows only as its number in the order of
 * `ecclium token list`, and no day shows: a name can name a person.
 *
 * @param check - How the bearer tokens came out.
 * @param options - Whether to show names and days, and whether OAuth
 *   signs clients in as well.
 * @param options.showValues - Whether names and days show.
 * @param options.oauth - Whether `ECCLIUM_OAUTH_ISSUER` is set.
 * @returns The lines and how many findings they hold.
 * @example
 * ```ts
 * httpTokensSection(await checkHttpTokens({ config, now }), { showValues: false, oauth: false });
 * ```
 */
export function httpTokensSection(
  check: HttpTokensCheck,
  options: { readonly showValues: boolean; readonly oauth: boolean },
): Section {
  switch (check.kind) {
    case 'unset':
      return {
        lines: [
          `Bearer-Tokens: keine, weil ${tokensVariable} nicht gesetzt ist. Clients melden sich nur über OAuth an.`,
        ],
        findings: 0,
      };
    case 'refused':
      return {
        lines: [
          `${findingPrefix}Bearer-Tokens: ${tokensFileText(check.code, check.field, check.line)} So startet der Server über HTTP nicht.`,
        ],
        findings: 1,
      };
    case 'read':
      break;
  }
  if (check.names.length === 0) {
    return options.oauth
      ? {
          lines: [
            `Bearer-Tokens: Die Datei aus ${tokensVariable} hält kein Token. Clients melden sich über OAuth an.`,
          ],
          findings: 0,
        }
      : {
          lines: [
            `${findingPrefix}Die Datei aus ${tokensVariable} hält kein Token, und ohne OAuth kann sich so kein Client anmelden. Legen Sie mit ‹ecclium token create› ein Token an.`,
          ],
          findings: 1,
        };
  }
  const lines = [
    options.showValues
      ? `Bearer-Tokens aus der Datei von ${tokensVariable}, je Name:`
      : `Bearer-Tokens aus der Datei von ${tokensVariable}, je Name, gezählt in der Reihenfolge von ‹ecclium token list›. Die Namen und Tage zeigt ‹--show-values›.`,
  ];
  let findings = 0;
  check.names.forEach((judged, index) => {
    const label = options.showValues
      ? `Token ‹${judged.name}›`
      : `Token ${String(index + 1)}`;
    const section = tokenLines(judged, label, options.showValues);
    lines.push(...section.lines);
    findings += section.findings;
  });
  return { lines, findings };
}

// What the metadata of the sign-in service say about Client ID Metadata
// Documents. Never a finding: with clients registered before, the promised
// way, the server works whatever they say (ADR 0074).
const clientDocumentsLine = (documents: OAuthClientDocuments): string => {
  if (!documents.announced) {
    return 'Client ID Metadata Documents: Der Anmeldedienst kündigt sie nicht an. claude.ai und ChatGPT brauchen dort je einen vorab registrierten Client.';
  }
  const missing = [
    ...(documents.publicClients
      ? []
      : ['‹none› in ‹token_endpoint_auth_methods_supported›']),
    ...(documents.s256 ? [] : ['‹S256› in ‹code_challenge_methods_supported›']),
  ];
  return missing.length === 0
    ? 'Client ID Metadata Documents: Der Anmeldedienst kündigt sie an, mit den Angaben, die claude.ai und ChatGPT in den Metadaten suchen. Seine Positivliste und PKCE prüft ‹ecclium doctor› nicht.'
    : `Hinweis: Der Anmeldedienst kündigt Client ID Metadata Documents an, in seinen Metadaten fehlt aber ${missing.join(' und ')}. claude.ai oder ChatGPT melden sich so womöglich nicht auf diesem Weg an.`;
};

/**
 * The lines of the sign-in service of the server over HTTP. Its issuer
 * names a host of the parish, so it shows only with `--show-values`.
 *
 * @param check - How the sign-in service came out.
 * @param showValues - Whether the issuer shows.
 * @returns The lines and whether one is a finding.
 * @example
 * ```ts
 * signInSection(await checkSignIn({ config, now }), false);
 * ```
 */
export function signInSection(
  check: SignInCheck,
  showValues: boolean,
): Section {
  switch (check.kind) {
    case 'unset':
      return {
        lines: [
          'Anmeldedienst: keiner, weil ‹ECCLIUM_OAUTH_ISSUER› nicht gesetzt ist. Clients melden sich nur mit Bearer-Tokens an.',
        ],
        findings: 0,
      };
    case 'ready': {
      const service = showValues
        ? `Der Anmeldedienst ‹${check.issuer}›`
        : 'Der Anmeldedienst aus ‹ECCLIUM_OAUTH_ISSUER›';
      const held =
        check.keys === 1
          ? 'einen Schlüssel, mit dem der Server ein JWT prüfen kann'
          : `${formatNumber(check.keys)} Schlüssel, mit denen der Server ein JWT prüfen kann`;
      return {
        lines: [
          `Anmeldedienst: Metadaten und Schlüssel sind lesbar. ${service} nennt ${held}.`,
          clientDocumentsLine(check.clientDocuments),
        ],
        findings: 0,
      };
    }
    case 'failed': {
      const service = showValues ? ` ‹${check.issuer}›` : '';
      return {
        lines: [
          `${findingPrefix}Anmeldedienst${service}: ${check.text} So startet der Server über HTTP nicht.`,
        ],
        findings: 1,
      };
    }
  }
}

/**
 * The finding for an entry of the policy past its last day (ADR 0084): the
 * routine still runs, so nothing else would say that its writes wait.
 *
 * @param routine - The routine of the entry.
 * @param until - The last UTC day of the entry.
 * @returns One text.
 * @example
 * ```ts
 * entryExpiredText('redaktionsschluss-gemeindebrief', '2026-11-05');
 * ```
 */
export function entryExpiredText(routine: string, until: IsoDate): string {
  return `  ${findingPrefix}Eine Freigabe der Routine ${quote(routine)} endete am ${dayText(until)}. Was sie dort schreibt, geht seither in die Freigabe-Warteschlange. Setzen Sie ‹until› im Eintrag der Richtlinie neu, oder nehmen Sie die Routine aus dem Ordner.`;
}

/** The line when the routines do not load and no account is judged. */
export const accountsSkippedText =
  'Konten des Runners: nicht geprüft, weil die Routinen nicht laden.';

/**
 * The line that counts the routines.
 *
 * @param started - How many start.
 * @param refused - How many do not.
 * @returns One text.
 * @example
 * ```ts
 * routinesCountText(2, 1);
 * ```
 */
export function routinesCountText(started: number, refused: number): string {
  return `Routinen: ${plural(started, 'startet', 'starten')}, ${plural(refused, 'startet nicht', 'starten nicht')}.`;
}
