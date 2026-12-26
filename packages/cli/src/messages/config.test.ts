import {
  type ConfigProblem,
  type ConfigProblemCode,
  configProblemCodes,
  type ConfigWarningCode,
  configWarningCodes,
  loadConfig,
  runnerTokenCodes,
  tlsVariableName,
  tokenVariableName,
  variableNames,
  variables,
} from '@ecclium/mcp-churchtools-core';
import { assertNoCanary, makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import {
  formatNumber,
  type Message,
  type MessageText,
  problemMessage,
  problemText,
  warningMessage,
  warningText,
} from './index.js';

// The three parts as the catalog joins them.
const textOf = (message: Message): string =>
  `${message.what} ${message.why} ${message.action}`;

// The variable each problem code is reported with by the loader, so every
// message is checked in the form an operator sees it.
const variableOf = (code: ConfigProblemCode): string => {
  if (code.startsWith('url_')) return 'ECCLIUM_CHURCHTOOLS_URL';
  if (code.startsWith('token_file_') || code === 'token_missing') {
    return 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE';
  }
  if (code.includes('keys_dir')) return 'ECCLIUM_KEYS_DIR';
  // The folder of the tokens of the runner and the token files in it.
  if (code.startsWith('runner_token')) return 'ECCLIUM_RUNNER_TOKENS_DIR';
  switch (code) {
    case 'runner_server_token':
      return 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE';
    case 'runner_time_zone_required':
      return 'ECCLIUM_TIME_ZONE';
    case 'runner_policy_required':
      return 'ECCLIUM_POLICY_FILE';
    case 'runner_routines_dir_required':
      return 'ECCLIUM_ROUTINES_DIR';
    case 'runner_state_dir_required':
      return 'ECCLIUM_STATE_DIR';
    case 'token_conflict':
    case 'token_invalid':
      return 'ECCLIUM_CHURCHTOOLS_TOKEN';
    case 'egress_proxy_invalid':
    case 'runner_egress_required':
      return 'ECCLIUM_EGRESS_PROXY';
    case 'egress_off_with_proxy':
      return 'ECCLIUM_EGRESS';
    case 'tls_check_disabled':
      return 'NODE_TLS_REJECT_UNAUTHORIZED';
    case 'debug_output_enabled':
      return 'NODE_DEBUG';
    case 'tls_keylog_enabled':
    case 'tls_trace_enabled':
      return 'NODE_OPTIONS';
    case 'stdio_only':
    case 'runner_stdio_only':
      return 'ECCLIUM_REDACTION';
    case 'redaction_strict_with_api':
      return 'ECCLIUM_TOOLSETS';
    case 'subject_invalid':
    case 'subject_reserved':
      return 'ECCLIUM_STDIO_SUBJECT';
    case 'time_zone_invalid':
      return 'ECCLIUM_TIME_ZONE';
    case 'unknown_variable':
      return 'ECCLIUM_REDONLY';
    default:
      return 'ECCLIUM_READ_ONLY';
  }
};

// Every name the loader can report with a problem: the known variables,
// the variable of TLS, the variable with the options of Node.js and the
// longest unknown name it shows.
const reportedNames: readonly string[] = [
  ...variableNames,
  tlsVariableName,
  'NODE_OPTIONS',
  `ECCLIUM_${'A'.repeat(64)}`,
];

/** Every message of the catalog, with a label for the report. */
const everyMessage: [string, Message][] = [
  ...configProblemCodes.flatMap((code) =>
    reportedNames.map((name): [string, Message] => [
      `${code} with ${name.slice(0, 40)}`,
      problemMessage({ code, variable: name }),
    ]),
  ),
  ...configProblemCodes.map((code): [string, Message] => [
    `${code} without a name`,
    problemMessage({ code }),
  ]),
  ...configWarningCodes.map((code): [string, Message] => [
    code,
    warningMessage(code),
  ]),
];

const hasControlCharacter = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
};

describe('the catalog of messages', () => {
  it.each(everyMessage)(
    'says what, why and what to do for %s',
    (_, message) => {
      expect(Object.keys(message)).toEqual(['what', 'why', 'action']);
      expect(Object.isFrozen(message)).toBe(true);
      for (const part of [message.what, message.why, message.action]) {
        expect(part.length).toBeGreaterThan(10);
        expect(part).toMatch(/^[A-ZÄÖÜ‹«]/);
        expect(part).toMatch(/\.$/);
        expect(part).not.toMatch(/\s{2}|^\s|\s$/);
      }
    },
  );

  // Chapter 9 of brand/README.md: «Sie», ss, quotes «so», no em dash, no
  // exclamation mark, numbers from 1000 up as 4'096, none of the words it
  // lists. A port in an address, such as that of a proxy or a target as
  // name and port, is no number of that kind.
  it.each(everyMessage)(
    'follows the rules of the brand in %s',
    (_, message) => {
      const text = textOf(message);
      expect(text.replace(/(?<=\d)'(?=\d{3})/g, '')).not.toMatch(
        /[ß—–!"„“”'‚‘’\u00a0]/,
      );
      expect(
        text
          .replace(/https?:\/\/[^\s›]+/g, '')
          .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d+\b/g, ''),
      ).not.toMatch(/\d{4}/);
      expect(hasControlCharacter(text)).toBe(false);
      expect(text.split('«').length).toBe(text.split('»').length);
      expect(text.split('‹').length).toBe(text.split('›').length);
      expect(text).not.toMatch(/\b(du|dein|deine|dich|dir)\b/i);
      expect(text).not.toMatch(
        /revolutionär|nahtlos|einzigartig|smart|magisch|mühelos|einfach|100 % sicher/i,
      );
    },
  );

  it('asks for a new key in the key file and for the one in use so far in the file of the previous key', () => {
    for (const code of [
      'pseudonym_key_invalid',
      'pseudonym_key_file_empty',
    ] as const) {
      const current = problemText({
        code,
        variable: 'ECCLIUM_PSEUDONYM_KEY_FILE',
      });
      const previous = problemText({
        code,
        variable: 'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE',
      });
      expect(current).toContain('‹ECCLIUM_PSEUDONYM_KEY_FILE›');
      expect(current).toContain('‹openssl rand -hex 32›');
      expect(current).not.toContain('bisherigen');
      expect(previous).toContain('‹ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE›');
      expect(previous).toContain('den bisherigen Schlüssel unverändert');
      expect(previous).not.toContain('openssl');
    }
  });

  // A new key of the check codes makes every marking written so far
  // invalid (ADR 0032), so the texts send the operator to the backup first.
  it('asks for the backup of the key of the check codes before a new one', () => {
    for (const code of [
      'marker_key_invalid',
      'marker_key_file_empty',
    ] as const) {
      const text = problemText({ code, variable: 'ECCLIUM_MARKER_KEY_FILE' });
      expect(text).toContain('‹ECCLIUM_MARKER_KEY_FILE›');
      expect(text).toContain('aus der Sicherung wieder her');
      expect(text).toContain('jeden bisherigen Prüfcode ungültig');
    }
    const same = problemText({
      code: 'marker_key_same',
      variable: 'ECCLIUM_MARKER_KEY_FILE',
    });
    expect(same).toContain('wechseln Sie den Schlüssel der Pseudonyme');
    expect(
      problemText({
        code: 'marker_key_file_mode',
        variable: 'ECCLIUM_MARKER_KEY_FILE',
      }),
    ).toContain('als eigene von Ecclium ausgeben');
    expect(
      problemText({
        code: 'pseudonym_key_file_mode',
        variable: 'ECCLIUM_PSEUDONYM_KEY_FILE',
      }),
    ).toContain('jedes Pseudonym in die Kennung einer Person');
  });

  it('names the variable it was given, in ‹›', () => {
    expect(
      problemText({ code: 'empty_value', variable: 'ECCLIUM_READ_ONLY' }),
    ).toContain('‹ECCLIUM_READ_ONLY›');
    expect(
      problemText({ code: 'unknown_variable', variable: 'ECCLIUM_REDONLY' }),
    ).toContain('‹ECCLIUM_REDONLY›');
  });

  it.each([
    ['a name in small letters', 'ECCLIUM_read_only'],
    ['a name with a value', 'ECCLIUM_READ_ONLY=false'],
    ['a name with a space', 'ECCLIUM_READ ONLY'],
    ['a name of 65 characters after the prefix', `ECCLIUM_${'A'.repeat(65)}`],
    ['a variable of Node.js reported only by a warning', 'NODE_EXTRA_CA_CERTS'],
    ['a name with something before the prefix', 'x_ECCLIUM_READ_ONLY'],
    [
      'the variable of TLS with more after it',
      'NODE_TLS_REJECT_UNAUTHORIZED_X',
    ],
    ['the variable of TLS with a value', 'NODE_TLS_REJECT_UNAUTHORIZED=0'],
    ['the debug variable with a value', 'NODE_DEBUG=stream'],
    ['the debug variable in small letters', 'node_debug'],
    [
      'the variable of TLS with something before it',
      'x_NODE_TLS_REJECT_UNAUTHORIZED',
    ],
  ])('leaves out %s', (_, variable) => {
    for (const code of configProblemCodes) {
      expect(problemText({ code, variable })).not.toContain(variable);
    }
  });

  it('never shows a canary given as the name of a variable', () => {
    const canary = makeCanary('token').value;
    for (const code of configProblemCodes) {
      expect(
        problemText({ code, variable: `ECCLIUM_${canary}` }),
      ).not.toContain(canary);
    }
  });

  // The listed values follow the loader: a value of the table that this
  // version refuses, such as strict, is never offered. The loader sees the
  // marker of the official image, where it takes relaxed (ADR 0038).
  it.each(variables.filter((variable) => variable.choices.length > 0))(
    'lists the values the loader takes for $name',
    (variable) => {
      const text = problemText({
        code: 'invalid_choice',
        variable: variable.name,
      });
      for (const choice of variable.choices) {
        const result = loadConfig({
          environment: {
            ECCLIUM_CHURCHTOOLS_URL: 'https://example.church.tools',
            [tokenVariableName]: makeCanary('token').value,
            [variable.name]: choice,
          },
          transport: 'stdio',
          imageMarkerFiles: {
            lstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100444 }),
          },
        });
        const refused = result.report.problems.some(
          (problem) => problem.variable === variable.name,
        );
        expect(text.includes(`‹${choice}›`), choice).toBe(!refused);
      }
    },
  );

  it('says that off is only for stdio, as the loader refuses it over HTTP', () => {
    const result = loadConfig({
      environment: { ECCLIUM_REDACTION: 'off' },
      transport: 'http',
    });
    expect(result.report.problems).toContainEqual({
      code: 'stdio_only',
      variable: 'ECCLIUM_REDACTION',
    });
    expect(
      problemText({ code: 'invalid_choice', variable: 'ECCLIUM_REDACTION' }),
    ).toContain('‹off› nur im Betrieb über stdio');
  });

  it.each(variableNames)('names the longest value of %s', (name) => {
    const longest = variables.find(
      (variable) => variable.name === name,
    )?.maxLength;
    // An address passes only as a canonical origin of at most 268
    // characters, far below the bound of the table.
    expect(problemText({ code: 'value_too_long', variable: name })).toContain(
      name === 'ECCLIUM_CHURCHTOOLS_URL'
        ? 'höchstens 268 Zeichen'
        : `höchstens ${formatNumber(longest ?? -1)} Zeichen`,
    );
  });

  // Only ECCLIUM_REDACTION is refused for one value over HTTP; the others
  // are refused with any value, and the token must leave the environment.
  it.each([
    ['ECCLIUM_REDACTION', 'mit diesem Wert', 'auf ihre Voreinstellung'],
    [
      'ECCLIUM_CHURCHTOOLS_TOKEN',
      'ist nur im Betrieb über stdio erlaubt.',
      'Entfernen Sie ‹ECCLIUM_CHURCHTOOLS_TOKEN› und nennen Sie in ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›',
    ],
    [
      'ECCLIUM_STDIO_SUBJECT',
      'gilt nur im Betrieb über stdio.',
      'Entfernen Sie die Variable für den Betrieb über HTTP.',
    ],
  ])(
    'gives %s a fitting text when it is only for stdio',
    (name, what, action) => {
      const message = problemMessage({ code: 'stdio_only', variable: name });
      expect(message.what).toContain(`‹${name}›`);
      expect(message.what).toContain(what);
      expect(message.action).toContain(action);
      if (name !== 'ECCLIUM_REDACTION') {
        expect(textOf(message)).not.toMatch(/mit diesem Wert|Voreinstellung/);
      }
    },
  );

  // The runner refuses what belongs to the local start over stdio with a
  // code of its own, so that its text speaks of the runner, never of HTTP,
  // and never sends the operator to the token file of the server, which
  // the runner refuses as well (ADR 0033).
  it.each([
    ['ECCLIUM_REDACTION', '‹off›', '‹standard› oder ‹strict›'],
    [
      'ECCLIUM_CHURCHTOOLS_TOKEN',
      'nicht für den Runner',
      '‹ct_token_runner› in den Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR›',
    ],
    [
      'ECCLIUM_STDIO_SUBJECT',
      'nicht für den Runner',
      'aus der Umgebung des Runners',
    ],
    ['ECCLIUM_LOG_LEVEL', 'nicht für den Runner', 'des Runners'],
  ])('gives %s a text of the runner', (name, what, action) => {
    const message = problemMessage({
      code: 'runner_stdio_only',
      variable: name,
    });
    expect(message.what).toContain(`‹${name}›`);
    expect(message.what).toContain(what);
    expect(message.action).toContain(action);
    expect(textOf(message)).not.toMatch(/HTTP|TOKEN_FILE/);
  });

  it('says that the toolsets are no bound for the runner', () => {
    const message = problemMessage({
      code: 'runner_stdio_only',
      variable: 'ECCLIUM_TOOLSETS',
    });
    expect(message.what).toBe(
      '‹ECCLIUM_TOOLSETS› gilt für den Server, nicht für den Runner.',
    );
    expect(textOf(message)).toContain('Rechte ihres Kontos');
    expect(textOf(message)).not.toContain('stdio');
  });

  it('names the server over HTTP when the runner gets the file of the bearer tokens', () => {
    const message = problemMessage({
      code: 'runner_stdio_only',
      variable: 'ECCLIUM_HTTP_TOKENS_FILE',
    });
    expect(message.what).toBe(
      '‹ECCLIUM_HTTP_TOKENS_FILE› gilt für den Server über HTTP und für ‹ecclium token›, nicht für den Runner.',
    );
    expect(textOf(message)).not.toContain('stdio');
  });

  it('gives a text of the runner for a name it does not show', () => {
    expect(
      problemMessage({ code: 'runner_stdio_only', variable: 'not a name' })
        .what,
    ).toBe(
      'Eine Variable gilt nur für den Start über stdio, nicht für den Runner.',
    );
  });

  // A name with letters beyond ASCII never reaches url_host: the parser
  // turns it into Punycode, so the address is not in its canonical form.
  it.each([
    ['umlauts', 'https://b\u00fccher.example'],
    ['an accent', 'https://\u00e9glise.example'],
  ])(
    'tells how to write a name with %s, as the loader reports it',
    (_, url) => {
      const result = loadConfig({
        environment: { ECCLIUM_CHURCHTOOLS_URL: url },
        transport: 'stdio',
      });
      const problem = result.report.problems.find(
        (entry) => entry.variable === 'ECCLIUM_CHURCHTOOLS_URL',
      );
      expect(problem?.code).toBe('url_not_canonical');
      const text = problemText(problem ?? { code: 'url_missing' });
      expect(text).toContain('ausserhalb von ASCII');
      expect(text).toContain('internationalen Namen als Punycode');
    },
  );

  it('warns that other programs of the user can read the token', () => {
    const text = warningText('token_from_environment');
    expect(text).toContain('andere Programme Ihres Benutzers');
    expect(text).not.toMatch(/Kindprozess|startet, sähe/);
  });

  // The notice on every start with the toolset persons names what the AI
  // assistant then sees (ADR 0060).
  it('names the toolset persons and what the AI assistant sees with it', () => {
    const message = warningMessage('persons_toolset_enabled');
    expect(message.what).toContain('‹persons›');
    expect(message.why).toContain('Kennung und Name jedes Treffers');
    expect(message.why).toContain('Namen ihrer Mitglieder');
    expect(message.why).toContain('Kontaktdaten liest er nicht');
    expect(message.why).toContain('Audit-Datei');
    expect(message.action).toContain('‹ECCLIUM_TOOLSETS›');
    expect(textOf(message)).not.toMatch(/späteren Version|wirkt .*nicht/);
  });

  // The notice on every start with the toolset events names the persons in
  // the assignments to services (ADR 0064).
  it('names the toolset events and the persons assigned to services', () => {
    const message = warningMessage('events_toolset_enabled');
    expect(message.what).toContain('‹events›');
    expect(message.why).toContain('eingeteilt');
    expect(message.why).toContain('Namen verbergen');
    expect(message.why).toContain('Kontaktdaten liest er nicht');
    expect(message.why).toContain('Audit-Datei');
    expect(message.action).toContain('‹ECCLIUM_TOOLSETS›');
  });

  // The escape hatch passes on whole answers; the warning says what stays
  // unmasked (ADR 0067).
  it('names the toolset api and what its answers keep unmasked', () => {
    const message = warningMessage('api_toolset_enabled');
    expect(message.what).toBe('Das Toolset ‹api› ist eingeschaltet.');
    expect(message.why).toContain('ganze Antwort');
    expect(message.why).toContain('Adressen, Notizen und andere Angaben nicht');
    expect(message.why).toContain('Audit-Datei');
    expect(message.why).toContain('Lesebudget');
    expect(message.action).toContain('‹api› aus ‹ECCLIUM_TOOLSETS›');
  });

  it('asks for the folder of the audit file when persons, events or api is on', () => {
    const message = problemMessage({
      code: 'toolsets_without_state_dir',
      variable: 'ECCLIUM_STATE_DIR',
    });
    expect(message.what).toContain('‹persons›, ‹events› oder ‹api›');
    expect(message.why).toContain('ganze Antworten');
    expect(message.action).toContain('‹persons›, ‹events› und ‹api›');
    expect(message.what).toContain('‹ECCLIUM_TOOLSETS›');
    expect(message.what).toContain('‹ECCLIUM_STATE_DIR› ist nicht gesetzt');
    expect(message.why).toContain('Unter Windows');
    expect(message.action).toContain('Rechten 700');
  });

  // The folder of the day keys (ADR 0031): needed to write, never in the
  // folder of state, and over stdio only.
  it('asks for the folder of the day keys when the server writes, or for reading only', () => {
    const message = problemMessage({
      code: 'keys_dir_required',
      variable: 'ECCLIUM_KEYS_DIR',
    });
    expect(message.what).toBe(
      '‹ECCLIUM_READ_ONLY› ist ‹false›, aber ‹ECCLIUM_KEYS_DIR› ist nicht gesetzt.',
    );
    expect(message.why).toContain('Snapshot');
    expect(message.why).toContain('30 Tagen');
    expect(message.action).toContain('Rechten 700');
    expect(message.action).toContain('ausserhalb jeder Sicherung');
    expect(message.action).toContain('‹ECCLIUM_READ_ONLY› auf ‹true›');
  });

  // Every start that may write says so and names the kill switch
  // (ADR 0029).
  it('warns that Ecclium may write and names the kill switch', () => {
    const message = warningMessage('writes_enabled');
    expect(message.what).toBe(
      '‹ECCLIUM_READ_ONLY› steht auf ‹false›, Ecclium darf in ChurchTools schreiben.',
    );
    // Each toolset only when it is on, as the server may have one alone.
    expect(message.why).toContain('Ist das Toolset ‹wiki› eingeschaltet');
    expect(message.why).toContain('mit ‹calendars› Tools');
    expect(message.why).not.toContain('Routine');
    expect(message.why).toContain('erst nach einer Bestätigung');
    expect(message.why).toContain('Audit-Datei');
    // Both folders the switch can lie in (ADR 0029).
    expect(message.action).toContain(
      '‹writes-off› im Ordner der Kill-Switches, ‹stop› im Zustandsordner oder dem Ordner aus ‹ECCLIUM_KILL_SWITCH_DIR›',
    );
    expect(message.action).toContain('ohne Neustart');
    expect(message.action).toContain('‹ECCLIUM_READ_ONLY› auf ‹true›');
    expect(warningText('writes_enabled')).toBe(textOf(message));
  });

  // The runner has no toolsets: its text speaks of its routines
  // (ADR 0029, ADR 0033).
  it('warns that the runner may write with its routines', () => {
    const message = warningMessage('runner_writes_enabled');
    expect(message.what).toBe(
      '‹ECCLIUM_READ_ONLY› steht auf ‹false›, der Runner darf in ChurchTools schreiben.',
    );
    expect(message.why).toContain('die ins Wiki schreibt');
    expect(message.why).toContain('ohne Rückfrage');
    expect(message.why).not.toContain('Toolset');
    expect(message.action).toContain(
      '‹writes-off› im Ordner der Kill-Switches',
    );
    expect(message.action).toContain('startet der Runner nicht');
    expect(warningText('runner_writes_enabled')).toBe(textOf(message));
  });

  // Without snapshots no write can be taken back, which every start that
  // writes says (ADR 0031).
  it('warns that no write can be taken back while snapshots are off', () => {
    const message = warningMessage('snapshots_off');
    expect(message.what).toBe(
      'Die Snapshots der Schreibvorgänge sind mit ‹ECCLIUM_SNAPSHOTS› ausgeschaltet.',
    );
    expect(message.why).toContain(
      'kein Schreibvorgang lässt sich zurücknehmen',
    );
    expect(message.why).toContain('Echo');
    expect(message.action).toContain('‹ECCLIUM_SNAPSHOTS› auf ‹on›');
    expect(warningText('snapshots_off')).toBe(textOf(message));
  });

  it('lists both values of the switch of the snapshots', () => {
    const message = problemMessage({
      code: 'invalid_choice',
      variable: 'ECCLIUM_SNAPSHOTS',
    });
    expect(message.what).toBe(
      'Der Wert von ‹ECCLIUM_SNAPSHOTS› ist nicht erlaubt.',
    );
    expect(message.why).toBe(
      'Erlaubt sind genau ‹on› oder ‹off›, in dieser Schreibweise.',
    );
  });

  // Over HTTP the echo holds only when the operator sets it, which every
  // start says (ADR 0029).
  it('warns that the echo confirms over http only because it is set', () => {
    const message = warningMessage('echo_over_http');
    expect(message.what).toBe(
      '‹ECCLIUM_WRITE_CONFIRMATION› steht über HTTP auf ‹echo-allowed›.',
    );
    expect(message.why).toContain('‹ct_write_confirm›');
    expect(message.why).toContain('weil Sie es so eingestellt haben');
    expect(message.action).toContain(
      '‹ECCLIUM_WRITE_CONFIRMATION› auf ‹elicitation-or-queue›',
    );
    expect(warningText('echo_over_http')).toBe(textOf(message));
  });

  // While a standing approval runs, every start says so and how to stop it
  // (ADR 0085).
  it('warns of standing approvals, of those for a person and of resting ones', () => {
    const running = warningMessage('standing_approval');
    expect(running.why).toContain('vorher sieht');
    expect(running.action).toContain('‹ecclium config check›');
    expect(running.action).toContain('‹writes-off-standing›');
    expect(warningMessage('standing_approval_oauth').why).toContain(
      'auch im gewöhnlichen Gespräch',
    );
    const resting = warningMessage('standing_approval_resting').why;
    expect(resting).toContain('‹ECCLIUM_WRITE_CONFIRMATION› auf ‹queue›');
    expect(resting).toContain('‹ECCLIUM_SNAPSHOTS› auf ‹off›');
  });

  it('lists the three ways to confirm a write', () => {
    const message = problemMessage({
      code: 'invalid_choice',
      variable: 'ECCLIUM_WRITE_CONFIRMATION',
    });
    expect(message.what).toBe(
      'Der Wert von ‹ECCLIUM_WRITE_CONFIRMATION› ist nicht erlaubt.',
    );
    expect(message.why).toBe(
      'Erlaubt sind genau ‹echo-allowed›, ‹elicitation-or-queue› oder ‹queue›, in dieser Schreibweise.',
    );
  });

  it('names the folder of state for a folder of keys in it', () => {
    const message = problemMessage({
      code: 'keys_dir_in_state_dir',
      variable: 'ECCLIUM_KEYS_DIR',
    });
    expect(message.what).toContain('‹ECCLIUM_STATE_DIR›');
    expect(message.why).toContain('Sicherung');
    expect(message.action).toContain('ausserhalb des Zustandsordners');
  });

  // The folder of the kill switches comes from the folder of state or from
  // its own variable (ADR 0029); the text names the one it comes from.
  it('names the folder the kill switches come from', () => {
    const ofState = problemMessage({
      code: 'writes_without_stop_dir',
      variable: 'ECCLIUM_STATE_DIR',
    });
    expect(ofState.what).toContain('fehlt der Ordner ‹stop›');
    expect(ofState.action).toContain('im Ordner aus ‹ECCLIUM_STATE_DIR›');
    const ofVariable = problemMessage({
      code: 'writes_without_stop_dir',
      variable: 'ECCLIUM_KILL_SWITCH_DIR',
    });
    expect(ofVariable.what).toContain(
      'den Ordner aus ‹ECCLIUM_KILL_SWITCH_DIR›',
    );
    expect(ofVariable.what).not.toContain('‹stop›');
    expect(ofVariable.action).toContain('‹config/stop›');
    const writable = problemMessage({
      code: 'kill_switch_dir_writable',
      variable: 'ECCLIUM_STATE_DIR',
    });
    expect(writable.what).toContain('Im Ordner ‹stop› des Ordners aus');
    expect(writable.why).toContain('entfernen');
    expect(
      problemMessage({
        code: 'kill_switch_dir_writable',
        variable: 'ECCLIUM_KILL_SWITCH_DIR',
      }).what,
    ).toContain('Im Ordner aus ‹ECCLIUM_KILL_SWITCH_DIR›');
  });

  it('names both folders for a folder of state in the folder of keys', () => {
    const message = problemMessage({
      code: 'state_dir_in_keys_dir',
      variable: 'ECCLIUM_KEYS_DIR',
    });
    expect(message.what).toContain('‹ECCLIUM_STATE_DIR›');
    expect(message.what).toContain('‹ECCLIUM_KEYS_DIR›');
    expect(message.why).toContain('Audit-Dateien');
    expect(message.action).toContain('nebeneinander');
  });

  it('names the folder of each purpose in the folder of keys', () => {
    for (const [purpose, folder] of [
      ['snapshot', '‹snapshot›'],
      ['queue', '‹queue›'],
    ] as const) {
      for (const check of [
        'symlink',
        'not_directory',
        'owner',
        'mode',
        'unsafe',
      ] as const) {
        const text = problemText({
          code: `${purpose}_keys_dir_${check}`,
          variable: 'ECCLIUM_KEYS_DIR',
        });
        expect(text).toContain(folder);
        expect(text).toContain('‹ECCLIUM_KEYS_DIR›');
      }
    }
  });

  // A server over HTTP that writes takes its kill switches only from the
  // folder the operator names, as in its container (ADR 0073).
  it('asks a server over HTTP that writes for the folder of the kill switches', () => {
    const message = problemMessage({
      code: 'http_kill_switch_dir_required',
      variable: 'ECCLIUM_KILL_SWITCH_DIR',
    });
    expect(message.what).toBe(
      '‹ECCLIUM_READ_ONLY› ist ‹false›, aber ‹ECCLIUM_KILL_SWITCH_DIR› ist für den Server über HTTP nicht gesetzt.',
    );
    expect(message.action).toContain('‹/config/stop›');
    expect(message.action).toContain('‹ECCLIUM_READ_ONLY› auf ‹true›');
    // No text says any more that a server over HTTP does not write.
    for (const code of configProblemCodes) {
      expect(
        textOf(problemMessage({ code, variable: variableOf(code) })),
      ).not.toMatch(/über HTTP schreibt|schreibt Ecclium in dieser Version/);
    }
  });

  it('points from the replaced switch to the toolset persons', () => {
    const message = problemMessage({
      code: 'search_tools_replaced',
      variable: 'ECCLIUM_SEARCH_TOOLS',
    });
    expect(message.what).toContain('‹ECCLIUM_SEARCH_TOOLS› gibt es nicht mehr');
    expect(message.why).toContain('‹ECCLIUM_TOOLSETS›');
    expect(message.action).toContain('‹ECCLIUM_TOOLSETS=persons›');
  });

  it('names every toolset and all for a list that is not allowed', () => {
    const message = problemMessage({
      code: 'invalid_toolsets',
      variable: 'ECCLIUM_TOOLSETS',
    });
    expect(message.why).toContain(
      '‹persons›, ‹events›, ‹calendars›, ‹wiki›, ‹songs›, ‹docs› und ‹api›',
    );
    expect(message.why).toContain('‹all› allein für alle ausser ‹api›');
    expect(message.why).toContain('‹all,api› für alle');
    expect(message.why).toContain('ohne Leerzeichen');
  });

  // One warning stands for every setting that extends the trust store, as
  // the report of the loader names none of them.
  it('names every setting that extends the trust store in its warning', () => {
    const text = warningText('trust_store_extended');
    for (const name of [
      'NODE_EXTRA_CA_CERTS',
      'NODE_USE_SYSTEM_CA',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR',
      '--use-system-ca',
      '--use-openssl-ca',
    ]) {
      expect(text).toContain(`‹${name}›`);
    }
    expect(text).toContain('das Token oder den Schlüssel mitlesen');
    expect(text).toContain('Anbieter eines Modells');
    expect(text).toContain('des Runners');
  });

  it.each([
    ['tls_keylog_enabled', '--tls-keylog'],
    ['tls_trace_enabled', '--trace-tls'],
  ] as const)('tells for %s where the option was found', (code, option) => {
    const inVariable = problemMessage({ code, variable: 'NODE_OPTIONS' });
    expect(inVariable.what).toBe(
      `Die Option ‹${option}› steht in ‹NODE_OPTIONS›.`,
    );
    expect(inVariable.action).toContain('aus ‹NODE_OPTIONS›');
    const started = problemMessage({ code });
    expect(started.what).toBe(`Node.js läuft mit der Option ‹${option}›.`);
    expect(started.action).toContain('aus dem Befehl');
    expect(textOf(started)).not.toContain('NODE_OPTIONS');
  });

  // The loader reads the paths of certificates and of a key log, but its
  // report, and so every text, holds only codes and names.
  it('never shows the path of a certificate or of a key log', () => {
    const canary = makeCanary('token');
    const path = `/path/${canary.value}`;
    const result = loadConfig({
      environment: {
        ECCLIUM_CHURCHTOOLS_URL: 'https://example.church.tools',
        [tokenVariableName]: makeCanary('token').value,
        NODE_EXTRA_CA_CERTS: `${path}/ca.pem`,
        SSL_CERT_FILE: `${path}/cert.pem`,
        SSL_CERT_DIR: path,
        NODE_OPTIONS: `--tls-keylog=${path}/keys`,
      },
      transport: 'stdio',
      execArgv: ['--tls-keylog', `${path}/keys`, '--trace-tls'],
    });
    const texts = [
      ...result.report.problems.map((problem) => problemText(problem)),
      ...result.report.warnings.map((code) => warningText(code)),
    ];
    expect(texts).toEqual([
      problemText({ code: 'tls_keylog_enabled' }),
      problemText({ code: 'tls_keylog_enabled', variable: 'NODE_OPTIONS' }),
      problemText({ code: 'tls_trace_enabled' }),
      warningText('token_from_environment'),
      warningText('trust_store_extended'),
    ]);
    assertNoCanary(texts, [canary], 'texts');
  });

  it('tells the token in the environment from the one in the file', () => {
    const fromEnvironment = problemMessage({
      code: 'token_invalid',
      variable: 'ECCLIUM_CHURCHTOOLS_TOKEN',
    });
    const fromFile = problemMessage({
      code: 'token_invalid',
      variable: 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE',
    });
    expect(fromEnvironment.what).toContain('‹ECCLIUM_CHURCHTOOLS_TOKEN›');
    expect(fromFile.what).toContain('Token-Datei');
  });

  it('joins the three parts with one space each', () => {
    for (const code of configProblemCodes) {
      const problem = { code, variable: variableOf(code) };
      expect(problemText(problem)).toBe(textOf(problemMessage(problem)));
    }
    for (const code of configWarningCodes) {
      expect(warningText(code)).toBe(textOf(warningMessage(code)));
    }
  });

  // The start notices take only texts of the catalog. A function that made
  // one from any three strings would open them to free text.
  it('exports no function that makes a text from free text', async () => {
    const exported = [
      'formatNumber',
      'problemMessage',
      'problemText',
      'warningMessage',
      'warningText',
    ];
    expect(Object.keys(await import('./config.js')).sort()).toEqual(exported);
    // The texts of the start over stdio come from their own module, which
    // its test checks the same way.
    expect(Object.keys(await import('./index.js')).sort()).toEqual(
      [
        ...exported,
        'auditAnchorText',
        'auditFileMessage',
        'auditFileText',
        'dayKeyFolderMessage',
        'dayKeyFolderText',
        'egressProxyText',
        'emptyToolsetMessage',
        'emptyToolsetText',
        'queueFolderMessage',
        'queueFolderText',
        'quotaFolderMessage',
        'quotaFolderText',
        'refusalMessage',
        'refusalText',
        'snapshotFolderMessage',
        'snapshotFolderText',
        'startMessage',
        'startText',
        'toolsetsMessage',
        'toolsetsText',
      ].sort(),
    );
    // @ts-expect-error A plain string is no text of the catalog.
    const forged: MessageText = 'Freier Text.';
    expect(forged).toBe('Freier Text.');
  });

  it('refuses a code that is none of the catalog, such as toString', () => {
    const problem: ConfigProblem = { code: 'toString' as ConfigProblemCode };
    expect(() => problemMessage(problem)).toThrow(
      'The problem code is unknown.',
    );
  });

  it('refuses a warning that is none of the catalog, such as toString', () => {
    expect(() => warningText('toString' as ConfigWarningCode)).toThrow(
      new TypeError('The warning code is unknown.'),
    );
  });

  // A getter could give a checked name on the first read and free text on
  // the next, so the fields are read once, as own data properties.
  it('runs no getter of a problem and shows no text it would give', () => {
    const reads: string[] = [];
    const problem = {
      code: 'unknown_variable',
      get variable(): string {
        reads.push('variable');
        return reads.length < 3 ? 'ECCLIUM_X' : 'Freier Text';
      },
    } as ConfigProblem;
    const text = problemText(problem);
    expect(reads).toEqual([]);
    expect(text).not.toContain('Freier Text');
    expect(text).not.toContain('ECCLIUM_X');
  });

  it.each([
    [
      'a code behind a getter',
      Object.defineProperty({}, 'code', { get: () => 'url_missing' }),
    ],
    ['a proxy', new Proxy({ code: 'url_missing' }, {})],
    ['no object', 'url_missing'],
  ])('refuses %s as a problem', (_, problem) => {
    expect(() => problemText(problem as unknown as ConfigProblem)).toThrow(
      new TypeError('The problem code is unknown.'),
    );
  });
});

describe('the place of a problem of the policy', () => {
  const policy = (
    code: ConfigProblemCode,
    where: Record<string, unknown>,
  ): string =>
    problemText({
      code,
      variable: 'ECCLIUM_POLICY_FILE',
      ...where,
    });

  it('names the field of the schema or the line of the YAML', () => {
    expect(
      policy('policy_invalid', { field: 'interactive.targets[2].maxPerDay' }),
    ).toContain(
      'Ein Feld der Richtlinie in ‹ECCLIUM_POLICY_FILE› ist nicht gültig im Feld ‹interactive.targets[2].maxPerDay›.',
    );
    expect(
      policy('policy_contradiction', {
        field: 'unattended[0].target.event.name',
      }),
    ).toContain('widerspricht sich im Feld ‹unattended[0].target.event.name›.');
    expect(policy('policy_yaml_syntax', { line: 1234 })).toContain(
      "ist kein gültiges YAML in Zeile 1'234.",
    );
    expect(policy('policy_yaml_unsupported', { line: 1 })).toContain(
      'das Ecclium nicht annimmt in Zeile 1.',
    );
  });

  it('names no place when the problem has none', () => {
    expect(policy('policy_invalid', {})).toContain(
      'Ein Feld der Richtlinie in ‹ECCLIUM_POLICY_FILE› ist nicht gültig.',
    );
  });

  it.each([
    ['a field with a value', { field: 'interactive.Berichte im Archiv' }],
    ['a field with signs of YAML', { field: 'a: &x' }],
    ['a field that starts with a position', { field: '[0].name' }],
    ['a field that is too long', { field: `a${'.b'.repeat(100)}` }],
    ['a field that is no text', { field: 12 }],
    ['the line 0', { line: 0 }],
    ['a line that is no whole number', { line: 1.5 }],
    ['a line beyond the bound', { line: 1_000_001 }],
    ['a line as text', { line: '3' }],
  ])('shows nothing of %s', (_name, where) => {
    const text = policy('policy_invalid', where);
    expect(text).toContain(
      'Ein Feld der Richtlinie in ‹ECCLIUM_POLICY_FILE› ist nicht gültig.',
    );
    expect(text).not.toMatch(/Berichte|&x|im Feld|in Zeile/u);
  });

  it('names LOG_TOKENS and LOG_STREAM as the variables of the library for YAML', () => {
    for (const name of ['LOG_TOKENS', 'LOG_STREAM']) {
      expect(
        problemText({ code: 'yaml_debug_output_enabled', variable: name }),
      ).toContain(`Die Variable ‹${name}› ist gesetzt`);
    }
  });
});

// The loader reports the file of the account of the runner itself without
// a field, and the file of another account with the field of the first
// entry of the policy that names it, never with the alias (ADR 0033).
describe('the token files of the accounts of the runner', () => {
  const what = (code: ConfigProblemCode, field?: string): string =>
    problemMessage({
      code,
      variable: 'ECCLIUM_RUNNER_TOKENS_DIR',
      ...(field === undefined ? {} : { field }),
    }).what;

  it.each(runnerTokenCodes)(
    'names its own file without a field and the entry with one: %s',
    (code) => {
      const own = what(code);
      expect(own).toMatch(
        /^Die Token-Datei ‹ct_token_runner› des Kontos des Runners im Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR› /u,
      );
      expect(own).not.toContain('im Feld');
      const other = what(code, 'unattended[2].credential');
      expect(other).toMatch(
        /^Die Token-Datei des Kontos, das die Richtlinie im Feld ‹unattended\[2\]\.credential› nennt, im Ordner aus ‹ECCLIUM_RUNNER_TOKENS_DIR› /u,
      );
      expect(other).not.toContain('ct_token_runner');
    },
  );

  it('shows nothing of a field in another form than the loader builds', () => {
    const text = problemText({
      code: 'runner_token_file_missing',
      variable: 'ECCLIUM_RUNNER_TOKENS_DIR',
      field: 'unattended[0].credential: bericht',
    });
    expect(text).not.toMatch(/bericht|im Feld/u);
  });

  // A file in the checked folder is never relative, and on a platform
  // without the checks the folder is refused first.
  it('has no message for the two codes the loader cannot give for a file', () => {
    for (const code of [
      'runner_token_file_relative',
      'runner_token_file_platform',
    ]) {
      expect(() => problemText({ code } as unknown as ConfigProblem)).toThrow(
        new TypeError('The problem code is unknown.'),
      );
    }
  });
});

describe('formatNumber', () => {
  it.each([
    [0, '0'],
    [7, '7'],
    [268, '268'],
    [999, '999'],
    [1000, "1'000"],
    [4096, "4'096"],
    [65536, "65'536"],
    [1234567, "1'234'567"],
  ])('writes %i as %s', (value, text) => {
    expect(formatNumber(value)).toBe(text);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    'refuses %s',
    (value) => {
      expect(() => formatNumber(value)).toThrow(
        new TypeError('The number cannot be formatted.'),
      );
    },
  );
});
