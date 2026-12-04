/**
 * Renders `docs/configuration.md`, the reference of the configuration, from
 * the table of the variables in the core (ADR 0055) and their German
 * descriptions in the command line. A test compares the page with the
 * file, so a changed variable without a new page turns CI red.
 *
 * @packageDocumentation
 */
import { variableDescriptions } from '@ecclium/mcp-churchtools';
import {
  failedSignInsPerMinuteRange,
  httpPortRange,
  httpRequestsPerMinuteRange,
  oauthAlgorithms,
  type RenamedVariable,
  renamedVariables,
  requestsPerMinuteRange,
  retentionMonthsRange,
  searchToolsVariableName,
  type Variable,
  variablePrefix,
  variables,
} from '@ecclium/mcp-churchtools-core';

const code = (text: string): string => `\`${text}\``;

const yesNo = (value: boolean): string => (value ? 'ja' : 'nein');

// A whole number as the brand writes it, from 1000 up with an apostrophe
// between thousands, such as 65'535.
const swiss = (value: number): string => {
  const digits = String(value);
  let text = '';
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) text += "'";
    text += digits.charAt(index);
  }
  return text;
};

// What a value of each kind looks like. The table keeps no range of a
// number, so each whole number needs its own range here: the renderer
// refuses another one instead of guessing.
const valuesOf = (variable: Variable): string => {
  switch (variable.kind) {
    case 'origin':
      return 'Adresse mit `https`';
    case 'proxy':
      return `Adresse wie ${code('http://egress:3128')}`;
    case 'targets':
      return `Liste aus Name und Port wie ${code('modell.example.org:8443')}, mit Komma getrennt`;
    case 'path':
      return 'absoluter Pfad';
    case 'token':
      return 'Login-Token';
    case 'subject':
      return `Bezeichnung mit höchstens ${String(variable.maxLength)} Zeichen`;
    case 'zone':
      return `${code('UTC')} oder Name einer Zeitzone wie ${code('Europe/Zurich')}`;
    case 'address':
      return `IP-Adresse wie ${code('127.0.0.1')} oder ${code('::1')}`;
    case 'hosts':
      return `Liste aus Hosts mit oder ohne Port wie ${code('mcp.example.org:8443')}, mit Komma getrennt`;
    case 'ranges':
      return `Liste aus IP-Adressen und Bereichen wie ${code('10.0.0.0/8')}, mit Komma getrennt`;
    case 'issuer':
      return `Adresse mit ${code('https')} wie ${code('https://login.example.org/realms/ecclium')}`;
    case 'resource':
      return `Adresse wie ${code('https://mcp.example.org/mcp')}`;
    case 'algorithms':
      return `Liste aus ${oauthAlgorithms.map(code).join(', ')}, mit Komma getrennt`;
    case 'scope':
      return `Name eines Scopes mit höchstens ${String(variable.maxLength)} Zeichen`;
    case 'boolean':
    case 'choice':
      return variable.choices.map(code).join(', ');
    case 'list': {
      // The last word stands alone, like `all`. The only list is the one of
      // the toolsets, where all leaves out api (ADR 0067).
      const words = variable.choices.map(code);
      const alone = words.pop() ?? '';
      return `Liste aus ${words.join(', ')}, mit Komma getrennt, oder ${alone} für alle ausser ${code('api')}, oder ${code('all,api')}`;
    }
    case 'integer': {
      const range =
        variable.name === 'ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE'
          ? requestsPerMinuteRange
          : variable.name === 'ECCLIUM_AUDIT_RETENTION_MONTHS'
            ? retentionMonthsRange
            : variable.name === 'ECCLIUM_HTTP_PORT' ||
                variable.name === 'ECCLIUM_HTTP_METRICS_PORT'
              ? httpPortRange
              : variable.name === 'ECCLIUM_HTTP_REQUESTS_PER_MINUTE'
                ? httpRequestsPerMinuteRange
                : variable.name === 'ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE'
                  ? failedSignInsPerMinuteRange
                  : undefined;
      if (range === undefined) {
        throw new TypeError(`no range known for ${variable.name}`);
      }
      return `ganze Zahl von ${swiss(range.min)} bis ${swiss(range.max)}`;
    }
  }
};

/**
 * Renders the reference of the configuration: a table of every variable
 * in the order of the table of the core, a section with the description of
 * each, the renamed variables, and the names that are no longer valid.
 *
 * @param renamed - The renamed variables; the table of the core if left
 *   out, another one only for tests.
 * @returns The Markdown of `docs/configuration.md`, ending with a line
 *   break.
 * @throws {TypeError} When a whole number other than the requests per
 *   minute and the months of the retention appears, whose range the
 *   renderer does not know.
 * @example
 * ```ts
 * renderConfigurationReference().startsWith('# Konfiguration\n'); // true
 * ```
 */
export function renderConfigurationReference(
  renamed: readonly RenamedVariable[] = renamedVariables,
): string {
  const lines = [
    '# Konfiguration',
    '',
    '<!-- Erzeugt mit `pnpm docs:generate` aus der Tabelle der Variablen. Nicht von Hand ändern. -->',
    '',
    'Diese Seite entsteht mit `pnpm docs:generate` aus der Tabelle der Variablen im Kern ([ADR 0055](adr/0055-konfiguration-identitaet.md)). Ein Test vergleicht sie mit dem Code. Ändern Sie sie deshalb nicht von Hand.',
    '',
    `Ecclium liest seine Konfiguration aus Variablen der Umgebung. Jede trägt das Präfix ${code(variablePrefix)}. Eine unbekannte oder falsch geschriebene Variable mit diesem Präfix bricht den Start ab. \`ecclium config check\` zeigt jede Einstellung mit ihrer Herkunft und prüft die Konfiguration, ohne ChurchTools anzufragen.`,
    '',
    'Die Spalte «Server nur über stdio» sagt, ob der Server die Variable nur im Betrieb über stdio nimmt und nicht über HTTP. Die Spalte «Runner» sagt, ob der Runner der Routinen sie nimmt. Er hat ein eigenes Konto und liest nie mit dem Token des Servers.',
    '',
    '| Variable | Werte | Voreinstellung | Geheimnis | Server nur über stdio | Runner |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const variable of variables) {
    // A secret has no default, and the page would never show one.
    if (variable.secret && variable.defaultValue !== undefined) {
      throw new TypeError(`a secret with a default: ${variable.name}`);
    }
    const defaultValue =
      variable.defaultValue === undefined
        ? 'keine'
        : variable.defaultValue === ''
          ? 'leer'
          : code(variable.defaultValue);
    lines.push(
      `| ${code(variable.name)} | ${valuesOf(variable)} | ${defaultValue} | ${yesNo(variable.secret)} | ${yesNo(variable.stdioOnly)} | ${yesNo(variable.runner)} |`,
    );
  }
  for (const variable of variables) {
    lines.push(
      '',
      `## ${code(variable.name)}`,
      '',
      variableDescriptions[variable.name],
    );
  }
  // An old name holds for one minor version with a warning (ADR 0055).
  lines.push(
    '',
    '## Umbenannte Variablen',
    '',
    'Bekommt eine Variable einen neuen Namen, gilt der alte noch eine Minor-Version lang. Ecclium übernimmt seinen Wert dann für den neuen Namen und warnt bei jedem Start. Sind beide Namen gesetzt, bricht der Start ab. `ecclium config check` nennt den alten Namen neben der Einstellung.',
    '',
    ...(renamed.length === 0
      ? ['Bisher wurde keine Variable umbenannt.']
      : renamed.map(
          (entry) =>
            `- ${code(entry.old)} heisst jetzt ${code(entry.current)}. Der alte Name gilt bis zur Version ${entry.until}.`,
        )),
  );
  lines.push(
    '',
    '## Nicht mehr gültig',
    '',
    'Diese Namen gibt es nicht mehr. Ist einer gesetzt, bricht der Start mit einem Hinweis auf die Variable ab, die ihn ersetzt.',
    '',
    `- ${code(searchToolsVariableName)}: Statt ${code(`${searchToolsVariableName}=true`)} gilt ${code('ECCLIUM_TOOLSETS=persons')}.`,
  );
  return `${lines.join('\n')}\n`;
}
