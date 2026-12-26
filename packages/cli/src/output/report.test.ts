import {
  type ConfigReport,
  type ConfigResult,
  defaultPolicy,
  loadConfig,
  maxReportedProblems,
  type Policy,
  policyHashOf,
  type SettingReport,
  type StateDirFileSystem,
  type TokenFileSystem,
  tokenVariableName,
} from '@ecclium/mcp-churchtools-core';
import type { IsoDate } from '@ecclium/mcp-churchtools-plugin-api';
import { makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { warningText } from '../messages/index.js';
import { renderConfigReport } from './index.js';

type Environment = Record<string, string>;

const address = 'https://example.church.tools';
const tokenPath = '/path/to/token-file';

/** One good token file in memory, with a new token on every call. */
const goodFile = (): { files: TokenFileSystem; token: string } => {
  const token = makeCanary('token').value;
  const bytes = new TextEncoder().encode(`${token}\n`);
  const state = { position: 0 };
  const files: TokenFileSystem = {
    openSync: () => {
      state.position = 0;
      return 3;
    },
    fstatSync: () => ({
      isFile: () => true,
      uid: 1000,
      mode: 0o100600,
      size: bytes.length,
    }),
    readSync: (_fd, buffer, offset, length) => {
      const chunk = bytes.subarray(state.position, state.position + length);
      buffer.set(chunk, offset);
      state.position += chunk.length;
      return chunk.length;
    },
    closeSync: () => undefined,
    getuid: () => 1000,
    constants: { O_RDONLY: 0, O_NOFOLLOW: 1, O_NONBLOCK: 2, O_NOCTTY: 4 },
  };
  return { files, token };
};

/** A folder of state in memory, of the user with 0700, or with 0755. */
const folder = (mode = 0o40700): StateDirFileSystem => ({
  lstatSync: (path) => {
    if (path.endsWith('/audit')) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return {
      isDirectory: () => true,
      isSymbolicLink: () => false,
      uid: 1000,
      mode,
    };
  },
  getuid: () => 1000,
  constants: { O_NOFOLLOW: 1, O_DIRECTORY: 2, O_NOCTTY: 4 },
});

const load = (environment: Environment, folders = folder()): ConfigResult =>
  loadConfig({
    environment,
    transport: 'stdio',
    tokenFiles: goodFile().files,
    stateDirFiles: folders,
  });

const render = (environment: Environment, showValues = false) => {
  const result = load(environment);
  return renderConfigReport(result.report, { valid: result.ok, showValues });
};

const minimal = (): Environment => ({
  ECCLIUM_CHURCHTOOLS_URL: address,
  ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenPath,
});

// The values start in column 21 after the indent: the longest label,
// «ChurchTools-Adresse», and two spaces.
const row = (label: string, rest: string): string =>
  `  ${label.padEnd(21)}${rest}`;

const valid =
  'Die Konfiguration ist gültig. ChurchTools wurde nicht angefragt. Ob ChurchTools das Token annimmt, zeigt erst ein Aufruf von ‹ct_whoami›.';
const invalid =
  'Mit dieser Konfiguration startet Ecclium nicht. ChurchTools wurde nicht angefragt. Beheben Sie die Probleme und prüfen Sie dann erneut mit ‹ecclium config check›.';
const hostNote =
  'Verborgen ist der Host, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl ihn.';

describe('renderConfigReport', () => {
  // The relaxed check of the official image (ADR 0038): the report says
  // which files went without owner and rights, and keeps «geprüft» for the
  // policy, which stays strict.
  it('says which files went without the check of owner and rights', () => {
    const policyPath = '/path/to/policy.yaml';
    const token = goodFile().files;
    const policy = new TextEncoder().encode('schema: policy.v1\n');
    const files: TokenFileSystem = {
      ...token,
      openSync: (path, flags) =>
        path === policyPath ? 7 : token.openSync(path, flags),
      fstatSync: (fd) =>
        fd === 7
          ? {
              isFile: () => true,
              uid: 1000,
              mode: 0o100600,
              size: policy.length,
            }
          : token.fstatSync(fd),
      readSync: (fd, buffer, offset, length, position) => {
        if (fd !== 7)
          return token.readSync(fd, buffer, offset, length, position);
        // The whole policy with the first read, nothing after it.
        if (offset > 0) return 0;
        buffer.set(policy, offset);
        return policy.length;
      },
    };
    const inImage = (official: boolean) => {
      const result = loadConfig({
        environment: {
          ...minimal(),
          ECCLIUM_POLICY_FILE: policyPath,
          ECCLIUM_SECRET_FILE_CHECK: 'relaxed',
        },
        transport: 'stdio',
        tokenFiles: files,
        stateDirFiles: folder(),
        imageMarkerFiles: {
          lstatSync: () => {
            if (!official) throw new Error('ENOENT');
            return { isFile: () => true, uid: 0, mode: 0o100444 };
          },
        },
      });
      return renderConfigReport(result.report, {
        valid: result.ok,
        showValues: false,
      });
    };
    const lines = inImage(true);
    expect(lines).toContain(
      row(
        'Token',
        'verborgen (aus der Datei in ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›, Eigentümer und Dateirechte nicht geprüft)',
      ),
    );
    expect(lines).toContain(
      row('Geheimnis-Dateien', '‹relaxed› (aus ‹ECCLIUM_SECRET_FILE_CHECK›)'),
    );
    expect(lines).toContain(
      row(
        'Richtlinie',
        '[verborgen] (aus der Datei in ‹ECCLIUM_POLICY_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(lines).toContain(`  - ${warningText('secret_file_check_relaxed')}`);
    expect(lines.at(-1)).toBe(valid);
    const outside = inImage(false);
    expect(outside).toContain(
      row(
        'Token',
        'verborgen (aus der Datei in ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(outside.at(-1)).toBe(invalid);
  });

  it('lists every setting once, in a fixed order, with its origin', () => {
    expect(render(minimal())).toEqual([
      'Prüfung der Konfiguration für den Betrieb über stdio',
      row(
        'ChurchTools-Adresse',
        'https://[verborgen] (aus ‹ECCLIUM_CHURCHTOOLS_URL›)',
      ),
      row(
        'Token',
        'verborgen (aus der Datei in ‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
      row('Geheimnis-Dateien', '‹strict› (Voreinstellung)'),
      row('Anfragen je Minute', '300 (Voreinstellung)'),
      row('Nur lesen', 'ja (Voreinstellung)'),
      row('Maskierung', '‹standard› (Voreinstellung)'),
      row('Namen im Dienstplan', '‹visible-persons› (Voreinstellung)'),
      row('Abwesenheiten', '‹hidden› (Voreinstellung)'),
      row(
        'Pseudonym-Schlüssel',
        'kein Schlüssel (‹ECCLIUM_PSEUDONYM_KEY_FILE› ist nicht gesetzt)',
      ),
      row(
        'Früherer Schlüssel',
        'kein Wechsel (‹ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE› ist nicht gesetzt)',
      ),
      row('Toolsets', 'keine (Voreinstellung)'),
      row(
        'Zustandsordner',
        'keine Audit-Datei (‹ECCLIUM_STATE_DIR› ist nicht gesetzt)',
      ),
      row(
        'Schlüsselordner',
        'keine Tagesschlüssel (‹ECCLIUM_KEYS_DIR› ist nicht gesetzt)',
      ),
      row(
        'Kill-Switches',
        'kein Ordner (‹ECCLIUM_KILL_SWITCH_DIR› ist nicht gesetzt)',
      ),
      row('Snapshots', '‹on› (Voreinstellung)'),
      row('Bestätigung', '‹echo-allowed› (Voreinstellung)'),
      row('Zeitzone der Texte', 'UTC (‹ECCLIUM_TIME_ZONE› ist nicht gesetzt)'),
      row('Frist in Monaten', '12 (Voreinstellung)'),
      row('Richtlinie', 'keine Datei (Voreinstellung)'),
      row(
        'Prüfcode-Schlüssel',
        'kein Schlüssel (‹ECCLIUM_MARKER_KEY_FILE› ist nicht gesetzt)',
      ),
      row(
        'Ordner der Routinen',
        'keine Routinen (‹ECCLIUM_ROUTINES_DIR› ist nicht gesetzt)',
      ),
      row(
        'Modellanbieter',
        'keine Anbieter (‹ECCLIUM_PROVIDERS_FILE› ist nicht gesetzt)',
      ),
      row(
        'Token des Runners',
        'kein Ordner (‹ECCLIUM_RUNNER_TOKENS_DIR› ist nicht gesetzt)',
      ),
      row(
        'Ordner der Entwürfe',
        'keine Entwürfe als Datei (‹ECCLIUM_DRAFTS_DIR› ist nicht gesetzt)',
      ),
      row(
        'Datei der Meldungen',
        'keine Meldungen als Datei (‹ECCLIUM_NOTIFY_FILE› ist nicht gesetzt)',
      ),
      row(
        'Metrikdatei',
        'keine Metrikdatei (‹ECCLIUM_RUNNER_METRICS_FILE› ist nicht gesetzt)',
      ),
      row(
        'Ping-URL',
        'kein Ping (‹ECCLIUM_RUNNER_PING_URL_FILE› ist nicht gesetzt)',
      ),
      row(
        'Proxy nach aussen',
        'kein Proxy (‹ECCLIUM_EGRESS_PROXY› ist nicht gesetzt)',
      ),
      row(
        'Grenze im Netz',
        'nicht abgeschaltet (‹ECCLIUM_EGRESS› ist nicht gesetzt)',
      ),
      row(
        'Lokale Ziele',
        'keine (‹ECCLIUM_EGRESS_ALLOW_LAN› ist nicht gesetzt)',
      ),
      row(
        'Bearer-Tokens',
        'keine Datei (‹ECCLIUM_HTTP_TOKENS_FILE› ist nicht gesetzt)',
      ),
      row('Adresse über HTTP', '‹127.0.0.1› (Voreinstellung)'),
      row('Port über HTTP', "8'765 (Voreinstellung)"),
      row(
        'Erlaubte Hosts',
        'nur Loopback (‹ECCLIUM_ALLOWED_HOSTS› ist nicht gesetzt)',
      ),
      row(
        'Vertraute Proxys',
        'keine, nur die Adresse der Verbindung (‹ECCLIUM_TRUSTED_PROXIES› ist nicht gesetzt)',
      ),
      row('Anfragen je Token', '120 (Voreinstellung)'),
      row('Fehlversuche je IP', '10 (Voreinstellung)'),
      row(
        'Metriken: Port',
        'kein Port (‹ECCLIUM_HTTP_METRICS_PORT› ist nicht gesetzt)',
      ),
      row('Metriken: Adresse', '‹127.0.0.1› (Voreinstellung)'),
      row(
        'Metriken: Hosts',
        'nur Loopback (‹ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS› ist nicht gesetzt)',
      ),
      row(
        'OAuth-Aussteller',
        'kein OAuth-Modus (‹ECCLIUM_OAUTH_ISSUER› ist nicht gesetzt)',
      ),
      row(
        'OAuth-Adresse',
        'keine (‹ECCLIUM_OAUTH_RESOURCE› ist nicht gesetzt)',
      ),
      row('OAuth-Algorithmen', '‹ES256›, ‹EdDSA› (Voreinstellung)'),
      row('OAuth-Typ JWT', 'nein (Voreinstellung)'),
      row('Scope zum Lesen', '‹ecclium:read› (Voreinstellung)'),
      row('Scope zum Schreiben', '‹ecclium:write› (Voreinstellung)'),
      row(
        'OAuth-Schlüssel',
        'der des Ausstellers (‹ECCLIUM_OAUTH_KEYS_ORIGIN› ist nicht gesetzt)',
      ),
      row('Subjekt über stdio', '‹local-stdio› (Voreinstellung)'),
      row('Stufe des Logs', '‹info› (Voreinstellung)'),
      hostNote,
      valid,
    ]);
  });

  // The issuer can name the parish with its host and the name of its
  // realm, the address of the server with its host, so both are masked;
  // a name of loopback names no machine (ADR 0074).
  it('masks the issuer and the address of the OAuth mode, and shows them on request', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_OAUTH_ISSUER: 'https://login.example.org/realms/gemeinde',
      ECCLIUM_OAUTH_RESOURCE: 'https://mcp.example.org:8443/mcp',
      ECCLIUM_OAUTH_ALGORITHMS: 'RS256',
      ECCLIUM_OAUTH_ALLOW_JWT_TYP: 'true',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('OAuth-Aussteller', '[verborgen] (aus ‹ECCLIUM_OAUTH_ISSUER›)'),
    );
    expect(masked).toContain(
      row(
        'OAuth-Adresse',
        'https://[verborgen]:8443/mcp (aus ‹ECCLIUM_OAUTH_RESOURCE›)',
      ),
    );
    expect(masked).toContain(
      row('OAuth-Algorithmen', '‹RS256› (aus ‹ECCLIUM_OAUTH_ALGORITHMS›)'),
    );
    expect(masked).toContain(
      row('OAuth-Typ JWT', 'ja (aus ‹ECCLIUM_OAUTH_ALLOW_JWT_TYP›)'),
    );
    expect(masked).toContain(
      'Verborgen sind der Host und der Aussteller des OAuth-Modus, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    const text = masked.join('\n');
    expect(text).not.toContain('example.org');
    expect(text).not.toContain('gemeinde');
    const shown = render(environment, true);
    expect(shown).toContain(
      row(
        'OAuth-Aussteller',
        '‹https://login.example.org/realms/gemeinde› (aus ‹ECCLIUM_OAUTH_ISSUER›)',
      ),
    );
    expect(shown).toContain(
      row(
        'OAuth-Adresse',
        '‹https://mcp.example.org:8443/mcp› (aus ‹ECCLIUM_OAUTH_RESOURCE›)',
      ),
    );
    // An address of loopback stays visible.
    expect(
      render({
        ...minimal(),
        ECCLIUM_OAUTH_RESOURCE: 'http://127.0.0.1:8765/mcp',
      }),
    ).toContain(
      row(
        'OAuth-Adresse',
        '‹http://127.0.0.1:8765/mcp› (aus ‹ECCLIUM_OAUTH_RESOURCE›)',
      ),
    );
  });

  it('masks the folder of state unless asked to show it', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_STATE_DIR: '/path/to/state',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('Zustandsordner', '[verborgen] (aus ‹ECCLIUM_STATE_DIR›)'),
    );
    expect(masked).toContain(
      'Verborgen sind der Host und der Zustandsordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(masked.join('\n')).not.toContain('/path/to/state');
    expect(render(environment, true)).toContain(
      row('Zustandsordner', '‹/path/to/state› (aus ‹ECCLIUM_STATE_DIR›)'),
    );
  });

  // The folder of the day keys can hold the name of a user as well
  // (ADR 0031).
  it('masks the folder of keys unless asked to show it, and names it in the note', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_STATE_DIR: '/path/to/state',
      ECCLIUM_KEYS_DIR: '/path/to/keys',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('Schlüsselordner', '[verborgen] (aus ‹ECCLIUM_KEYS_DIR›)'),
    );
    expect(masked).toContain(
      'Verborgen sind der Host, der Zustandsordner und der Schlüsselordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl alle.',
    );
    expect(masked.join('\n')).not.toContain('/path/to/keys');
    expect(render(environment, true)).toContain(
      row('Schlüsselordner', '‹/path/to/keys› (aus ‹ECCLIUM_KEYS_DIR›)'),
    );
  });

  // The folder of the kill switches (ADR 0029): the folder stop by default
  // lies in the folder of state, whose own line masks it; a folder of the
  // variable can hold the name of a user and is masked like the others.
  it('names the folder stop by default and masks the folder of the variable', () => {
    const stateOnly = render({
      ...minimal(),
      ECCLIUM_STATE_DIR: '/path/to/state',
    });
    expect(stateOnly).toContain(
      row('Kill-Switches', '‹stop› im Zustandsordner (Voreinstellung)'),
    );
    expect(stateOnly).toContain(
      'Verborgen sind der Host und der Zustandsordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    const environment = {
      ...minimal(),
      ECCLIUM_STATE_DIR: '/path/to/state',
      ECCLIUM_KILL_SWITCH_DIR: '/path/to/kill-switches',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('Kill-Switches', '[verborgen] (aus ‹ECCLIUM_KILL_SWITCH_DIR›)'),
    );
    expect(masked).toContain(
      'Verborgen sind der Host, der Zustandsordner und der Ordner der Kill-Switches, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl alle.',
    );
    expect(masked.join('\n')).not.toContain('/path/to/kill-switches');
    expect(render(environment, true)).toContain(
      row(
        'Kill-Switches',
        '‹/path/to/kill-switches› (aus ‹ECCLIUM_KILL_SWITCH_DIR›)',
      ),
    );
  });

  it('names the folder of keys alone when only it is masked', () => {
    const result = load({ ...minimal(), ECCLIUM_KEYS_DIR: '/path/to/keys' });
    const report: ConfigReport = {
      ...result.report,
      settings: result.report.settings.filter(
        (setting) => setting.key !== 'churchtoolsOrigin',
      ),
    };
    expect(
      renderConfigReport(report, { valid: true, showValues: false }),
    ).toContain(
      'Verborgen ist der Schlüsselordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl ihn.',
    );
  });

  it('shows the folder of keys as missing when the server writes without it', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_READ_ONLY: 'false',
      ECCLIUM_STATE_DIR: '/path/to/state',
    });
    expect(lines).toContain(
      row('Schlüsselordner', 'fehlt (‹ECCLIUM_KEYS_DIR› ist nicht gesetzt)'),
    );
    expect(lines).toContain('Die Konfiguration hat 1 Problem:');
    expect(lines.at(-1)).toBe(invalid);
  });

  it('names host, subject and folder of state when all three are masked', () => {
    expect(
      render({
        ...minimal(),
        ECCLIUM_STDIO_SUBJECT: 'team-a',
        ECCLIUM_STATE_DIR: '/path/to/state',
      }),
    ).toContain(
      'Verborgen sind der Host, das Subjekt und der Zustandsordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl alle.',
    );
  });

  it('names the folder of state alone when only it is masked', () => {
    const result = load({ ...minimal(), ECCLIUM_STATE_DIR: '/path/to/state' });
    const report: ConfigReport = {
      ...result.report,
      settings: result.report.settings.filter(
        (setting) => setting.key !== 'churchtoolsOrigin',
      ),
    };
    expect(
      renderConfigReport(report, { valid: true, showValues: false }),
    ).toContain(
      'Verborgen ist der Zustandsordner, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl ihn.',
    );
  });

  it('says only «gesetzt» for a folder of state outside printable ASCII', () => {
    const lines = render(
      { ...minimal(), ECCLIUM_STATE_DIR: '/pfad/zum/ordner-ä' },
      true,
    );
    expect(lines).toContain(
      row('Zustandsordner', 'gesetzt (aus ‹ECCLIUM_STATE_DIR›)'),
    );
    expect(lines.join('\n')).not.toContain('ordner-');
  });

  it('shows a refused folder of state as invalid, with its problem', () => {
    const lines = renderConfigReport(
      load(
        { ...minimal(), ECCLIUM_STATE_DIR: '/path/to/state' },
        folder(0o40755),
      ).report,
      { valid: false, showValues: true },
    );
    expect(lines).toContain(
      row(
        'Zustandsordner',
        'ungültig (aus ‹ECCLIUM_STATE_DIR›, siehe die Probleme unten)',
      ),
    );
    expect(lines.join('\n')).toContain('«chmod 700»');
    expect(lines.join('\n')).not.toContain('/path/to/state');
  });

  it('shows the requests per minute from the environment, and never a refused one', () => {
    expect(
      render({ ...minimal(), ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE: '120' }),
    ).toContain(
      row(
        'Anfragen je Minute',
        '120 (aus ‹ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE›)',
      ),
    );
    const lines = render({
      ...minimal(),
      ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE: '987',
    });
    expect(lines).toContain(
      row(
        'Anfragen je Minute',
        'ungültig (aus ‹ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE›, siehe die Probleme unten)',
      ),
    );
    expect(lines.join('\n')).not.toContain('987');
  });

  it('reports a value equal to the default as set', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_READ_ONLY: 'true',
      ECCLIUM_REDACTION: 'standard',
      ECCLIUM_STDIO_SUBJECT: 'local-stdio',
    });
    expect(lines).toContain(row('Nur lesen', 'ja (aus ‹ECCLIUM_READ_ONLY›)'));
    expect(lines).toContain(
      row('Maskierung', '‹standard› (aus ‹ECCLIUM_REDACTION›)'),
    );
    expect(lines).toContain(
      row('Subjekt über stdio', '‹local-stdio› (aus ‹ECCLIUM_STDIO_SUBJECT›)'),
    );
  });

  it('shows the values of the table as they are', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_READ_ONLY: 'false',
      ECCLIUM_STATE_DIR: '/path/to/state',
      ECCLIUM_KEYS_DIR: '/path/to/keys',
      ECCLIUM_TOOLSETS: 'songs,calendars',
      ECCLIUM_LOG_LEVEL: 'debug',
    });
    expect(lines.at(-1)).toBe(valid);
    expect(lines).toContain(row('Nur lesen', 'nein (aus ‹ECCLIUM_READ_ONLY›)'));
    expect(lines).toContain(
      row('Toolsets', '‹calendars›, ‹songs› (aus ‹ECCLIUM_TOOLSETS›)'),
    );
    expect(lines).toContain(
      row('Stufe des Logs', '‹debug› (aus ‹ECCLIUM_LOG_LEVEL›)'),
    );
  });

  // Turned off, no write can be taken back, which the notices of the start
  // say (ADR 0031).
  it('shows snapshots that are off, with the warning of the start', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_READ_ONLY: 'false',
      ECCLIUM_STATE_DIR: '/path/to/state',
      ECCLIUM_KEYS_DIR: '/path/to/keys',
      ECCLIUM_SNAPSHOTS: 'off',
    });
    expect(lines).toContain(
      row('Snapshots', '‹off› (aus ‹ECCLIUM_SNAPSHOTS›)'),
    );
    expect(lines.slice(-4)).toEqual([
      'Beim Start meldet Ecclium:',
      `  - ${warningText('writes_enabled')}`,
      `  - ${warningText('snapshots_off')}`,
      valid,
    ]);
  });

  // Over HTTP the default never takes the echo, and the echo set on
  // purpose comes with the warning of the start (ADR 0029).
  it('shows the confirmation over http, with the warning for the echo', () => {
    // The server over HTTP needs the folder of state and the file of its
    // tokens.
    const overHttp = (environment: Environment) => {
      const result = loadConfig({
        environment: {
          ECCLIUM_STATE_DIR: '/path/to/state',
          ECCLIUM_HTTP_TOKENS_FILE: '/path/to/http-tokens.yaml',
          ...environment,
        },
        transport: 'http',
        tokenFiles: goodFile().files,
        stateDirFiles: folder(),
      });
      return renderConfigReport(result.report, {
        valid: result.ok,
        showValues: false,
      });
    };
    const byDefault = overHttp(minimal());
    expect(byDefault[0]).toBe(
      'Prüfung der Konfiguration für den Betrieb über HTTP',
    );
    expect(byDefault).toContain(
      row('Bestätigung', '‹elicitation-or-queue› (Voreinstellung)'),
    );
    expect(byDefault).not.toContain('Beim Start meldet Ecclium:');
    expect(byDefault.at(-1)).toBe(valid);
    const echo = overHttp({
      ...minimal(),
      ECCLIUM_WRITE_CONFIRMATION: 'echo-allowed',
    });
    expect(echo).toContain(
      row('Bestätigung', '‹echo-allowed› (aus ‹ECCLIUM_WRITE_CONFIRMATION›)'),
    );
    expect(echo.slice(-3)).toEqual([
      'Beim Start meldet Ecclium:',
      `  - ${warningText('echo_over_http')}`,
      valid,
    ]);
  });

  // The runner has a heading of its own and names each setting it needs
  // and lacks, its own account among them (ADR 0033, ADR 0034).
  it('renders the report of the runner with its heading and what it lacks', () => {
    const result = loadConfig({
      environment: { ECCLIUM_CHURCHTOOLS_URL: address },
      transport: 'runner',
      tokenFiles: goodFile().files,
      stateDirFiles: folder(),
    });
    const lines = renderConfigReport(result.report, {
      valid: result.ok,
      showValues: false,
    });
    expect(lines[0]).toBe(
      'Prüfung der Konfiguration für den Betrieb des Runners',
    );
    expect(lines).toContain(
      row('Zustandsordner', 'fehlt (‹ECCLIUM_STATE_DIR› ist nicht gesetzt)'),
    );
    expect(lines).toContain(
      row('Token', 'fehlt (‹ECCLIUM_RUNNER_TOKENS_DIR› ist nicht gesetzt)'),
    );
    // The six settings it needs, and a proxy or ECCLIUM_EGRESS=off
    // (ADR 0035).
    expect(lines).toContain(
      row(
        'Kill-Switches',
        'fehlt (‹ECCLIUM_KILL_SWITCH_DIR› ist nicht gesetzt)',
      ),
    );
    expect(lines).toContain('Die Konfiguration hat 7 Probleme:');
    expect(lines.at(-1)).toBe(invalid);
  });

  // A zone names no person and no instance, so it is shown without
  // --show-values; a refused one is never shown.
  it('shows the zone of the texts, and never a refused one', () => {
    expect(
      render({ ...minimal(), ECCLIUM_TIME_ZONE: 'Europe/Zurich' }),
    ).toContain(
      row('Zeitzone der Texte', '‹Europe/Zurich› (aus ‹ECCLIUM_TIME_ZONE›)'),
    );
    const refused = render({ ...minimal(), ECCLIUM_TIME_ZONE: 'Mars/Base' });
    expect(refused).toContain(
      row(
        'Zeitzone der Texte',
        'ungültig (aus ‹ECCLIUM_TIME_ZONE›, siehe die Probleme unten)',
      ),
    );
    expect(refused.join('\n')).not.toContain('Mars/Base');
  });

  it('reports the token from the environment with its warning', () => {
    const token = makeCanary('token').value;
    const lines = render({
      ECCLIUM_CHURCHTOOLS_URL: address,
      [tokenVariableName]: token,
    });
    expect(lines).toContain(
      row('Token', 'verborgen (aus ‹ECCLIUM_CHURCHTOOLS_TOKEN›)'),
    );
    expect(lines.slice(-3)).toEqual([
      'Beim Start meldet Ecclium:',
      expect.stringMatching(
        /^ {2}- Das Token steht in der Variable ‹ECCLIUM_CHURCHTOOLS_TOKEN›\. /,
      ),
      valid,
    ]);
    expect(lines.join('\n')).not.toContain(token);
  });

  it('lists every notice of the start', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_REDACTION: 'off',
      ECCLIUM_TOOLSETS: 'persons',
    });
    const start = lines.indexOf('Beim Start meldet Ecclium:');
    expect(lines.slice(start + 1, -1)).toEqual([
      expect.stringMatching(/^ {2}- Die Maskierung ist ausgeschaltet\. /),
      expect.stringMatching(
        /^ {2}- Das Toolset ‹persons› ist eingeschaltet\. /,
      ),
    ]);
  });

  it('gives the same lines for two hosts and names neither', () => {
    const one = `one-${makeCanary('token').cores[0] ?? ''}`.toLowerCase();
    const two = `two-${makeCanary('token').cores[0] ?? ''}`.toLowerCase();
    const first = render({
      ...minimal(),
      ECCLIUM_CHURCHTOOLS_URL: `https://${one}.example.org`,
    });
    const second = render({
      ...minimal(),
      ECCLIUM_CHURCHTOOLS_URL: `https://${two}.example.org`,
    });
    expect(first).toEqual(second);
    expect(first.join('\n')).not.toContain(one);
    expect(first).toContain(hostNote);
  });

  it('keeps a port other than 443 visible behind the masked host', () => {
    expect(
      render({ ...minimal(), ECCLIUM_CHURCHTOOLS_URL: `${address}:8443` }),
    ).toContain(
      row(
        'ChurchTools-Adresse',
        'https://[verborgen]:8443 (aus ‹ECCLIUM_CHURCHTOOLS_URL›)',
      ),
    );
  });

  it('shows the checked origin and no note when asked to', () => {
    const lines = render(
      { ...minimal(), ECCLIUM_CHURCHTOOLS_URL: `${address}/` },
      true,
    );
    expect(lines).toContain(
      row(
        'ChurchTools-Adresse',
        'https://example.church.tools (aus ‹ECCLIUM_CHURCHTOOLS_URL›)',
      ),
    );
    expect(lines.join('\n')).not.toContain('Verborgen');
  });

  it('masks a subject other than the default unless asked to show it', () => {
    const environment = { ...minimal(), ECCLIUM_STDIO_SUBJECT: 'team-a' };
    const masked = render(environment);
    expect(masked).toContain(
      row('Subjekt über stdio', '[verborgen] (aus ‹ECCLIUM_STDIO_SUBJECT›)'),
    );
    expect(masked).toContain(
      'Verborgen sind der Host und das Subjekt, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(masked.join('\n')).not.toContain('team-a');
    const shown = render(environment, true);
    expect(shown).toContain(
      row('Subjekt über stdio', '‹team-a› (aus ‹ECCLIUM_STDIO_SUBJECT›)'),
    );
  });

  it('names the subject alone when only the subject is masked', () => {
    const result = load({ ...minimal(), ECCLIUM_STDIO_SUBJECT: 'team-a' });
    const report: ConfigReport = {
      ...result.report,
      settings: result.report.settings.filter(
        (setting) => setting.key !== 'churchtoolsOrigin',
      ),
    };
    expect(
      renderConfigReport(report, { valid: false, showValues: false }),
    ).toContain(
      'Verborgen ist das Subjekt, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl es.',
    );
  });

  it('shows what is missing or invalid, all problems and no value', () => {
    const lines = render({
      ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenPath,
      ECCLIUM_READ_ONLY: 'yes',
      ECCLIUM_REDONLY: 'true',
    });
    expect(lines).toContain(
      row(
        'ChurchTools-Adresse',
        'fehlt (‹ECCLIUM_CHURCHTOOLS_URL› ist nicht gesetzt)',
      ),
    );
    expect(lines).toContain(
      row(
        'Nur lesen',
        'ungültig (aus ‹ECCLIUM_READ_ONLY›, siehe die Probleme unten)',
      ),
    );
    const start = lines.indexOf('Die Konfiguration hat 3 Probleme:');
    expect(start).toBeGreaterThan(0);
    expect(lines.slice(start + 1)).toEqual([
      expect.stringMatching(/^ {2}- .*‹ECCLIUM_CHURCHTOOLS_URL›/),
      expect.stringMatching(/^ {2}- .*‹ECCLIUM_READ_ONLY›/),
      expect.stringMatching(/^ {2}- .*‹ECCLIUM_REDONLY›/),
      invalid,
    ]);
    expect(lines.join('\n')).not.toMatch(/yes|gültig\. /);
  });

  it('reports a missing token under the variable of the file', () => {
    expect(render({ ECCLIUM_CHURCHTOOLS_URL: address })).toContain(
      row(
        'Token',
        'fehlt (‹ECCLIUM_CHURCHTOOLS_TOKEN_FILE› ist nicht gesetzt)',
      ),
    );
  });

  it('says 1 Problem for one problem', () => {
    expect(render({ ECCLIUM_CHURCHTOOLS_URL: address })).toContain(
      'Die Konfiguration hat 1 Problem:',
    );
  });

  it.each([
    [maxReportedProblems + 1, '33 Probleme:', '  und 1 weiteres'],
    [40, '40 Probleme:', '  und 8 weitere'],
    [1033, "1'033 Probleme:", "  und 1'001 weitere"],
  ])('counts %i problems and names the first ones', (count, heading, rest) => {
    const environment = minimal();
    for (let index = 0; index < count; index += 1) {
      environment[`ECCLIUM_UNKNOWN_${String(index).padStart(4, '0')}`] = 'x';
    }
    const lines = render(environment);
    const start = lines.indexOf(`Die Konfiguration hat ${heading}`);
    expect(start).toBeGreaterThan(0);
    expect(lines.slice(start + 1, -2)).toHaveLength(maxReportedProblems);
    expect(lines.at(-2)).toBe(rest);
    expect(lines.at(-1)).toBe(invalid);
  });

  it('never holds the token or the placeholder of a secret', () => {
    const { files, token } = goodFile();
    const result = loadConfig({
      environment: minimal(),
      transport: 'stdio',
      tokenFiles: files,
    });
    const text = renderConfigReport(result.report, {
      valid: result.ok,
      showValues: true,
    }).join('\n');
    expect(result.ok).toBe(true);
    expect(text).not.toContain(token);
    expect(text).not.toContain('REDACTED');
    expect(text).not.toContain(tokenPath);
  });

  it('gives frozen lines', () => {
    expect(Object.isFrozen(render(minimal()))).toBe(true);
  });

  it('shows a key file for pseudonyms as hidden, with its variable', () => {
    const report = load(minimal()).report;
    const lines = renderConfigReport(
      {
        ...report,
        settings: report.settings.map((setting) =>
          setting.key === 'pseudonymKey' ||
          setting.key === 'pseudonymKeyPrevious'
            ? { ...setting, origin: 'file', shown: { kind: 'hidden' } }
            : setting,
        ),
      },
      { valid: true, showValues: true },
    );
    expect(lines).toContain(
      row(
        'Pseudonym-Schlüssel',
        'verborgen (aus der Datei in ‹ECCLIUM_PSEUDONYM_KEY_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(lines).toContain(
      row(
        'Früherer Schlüssel',
        'verborgen (aus der Datei in ‹ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
  });

  const broken = (change: (setting: SettingReport) => SettingReport) => {
    const report = load(minimal()).report;
    return {
      ...report,
      settings: report.settings.map((setting, index) =>
        index === 2 ? change(setting) : setting,
      ),
    } as ConfigReport;
  };

  it.each([
    [
      'an unknown setting',
      broken((setting) => ({ ...setting, key: 'toString' as 'readOnly' })),
    ],
    [
      'an unknown variable',
      broken((setting) => ({
        ...setting,
        variable: 'ECCLIUM_OTHER' as 'ECCLIUM_READ_ONLY',
      })),
    ],
    [
      'a value that shows nothing',
      broken((setting) => ({ ...setting, shown: { kind: 'none' } })),
    ],
    [
      'a setting other than the folder of state that is unset',
      broken((setting) => ({ ...setting, origin: 'unset' })),
    ],
    [
      'an unknown transport',
      {
        ...load(minimal()).report,
        transport: 'carrier',
      } as unknown as ConfigReport,
    ],
  ])('refuses a report with %s', (_, report) => {
    expect(() =>
      renderConfigReport(report, { valid: true, showValues: false }),
    ).toThrow(
      new TypeError('The report of the configuration is inconsistent.'),
    );
  });
});

describe('renderConfigReport and the policy', () => {
  const report = load(minimal()).report;
  const summary = (policy: Policy): readonly string[] =>
    renderConfigReport(report, { valid: true, showValues: false, policy });
  const entry = {
    target: { kind: 'wiki_category', id: 12, name: 'Berichte' },
    tools: ['ct_wiki_page_create'],
    maxPerDay: 4,
  } as const;
  const routine = {
    routine: 'dienstplan-report',
    credential: 'bericht',
    modelRedaction: 'strict',
    target: entry.target,
    tools: ['ct_wiki_page_append_section'],
    maxPerRun: 2,
    maxPerDay: 4,
  } as const;
  const withBudget = (
    readBudgetPerDay: number,
    targets: Policy['interactive']['targets'] = [entry],
  ): Policy => ({
    ...defaultPolicy,
    interactive: { readBudgetPerDay, targets },
  });

  it('summarises the default policy with its hash and the finding of an empty interactive part', () => {
    const lines = summary(defaultPolicy);
    const start = lines.indexOf(
      `Richtlinie im Format ‹policy.v1›, Hash ${policyHashOf(defaultPolicy)}:`,
    );
    expect(start).toBe(lines.indexOf(hostNote) + 1);
    expect(lines.slice(start + 1)).toEqual([
      row('Interaktiv', 'keine Einträge'),
      row(
        'Für Routinen',
        'keine Einträge, sie gelten nur für Läufe des Runners',
      ),
      row('Lesebudget', '200 Aufrufe je Akteur und UTC-Tag'),
      '  Befund: Der interaktive Teil hat keine Einträge. Bestätigte Schreibvorgänge dürfen dann auf jedes Ziel, das das Dienstkonto schreiben darf, ausser bei Gruppen und Diensten. Empfohlen sind Einträge für die Ziele, auf die Ecclium schreiben soll.',
      valid,
    ]);
  });

  it('counts the entries of both parts and names no target', () => {
    const lines = summary({
      ...withBudget(150),
      unattended: [routine, { ...routine, routine: 'wiki-hygiene' }],
    });
    expect(lines).toContain(row('Interaktiv', '1 Eintrag'));
    expect(lines).toContain(
      row('Für Routinen', '2 Einträge, sie gelten nur für Läufe des Runners'),
    );
    expect(lines).toContain(
      row('Lesebudget', '150 Aufrufe je Akteur und UTC-Tag'),
    );
    expect(lines.filter((line) => line.includes('Befund'))).toEqual([]);
    expect(lines.join('\n')).not.toMatch(/Berichte|dienstplan|wiki-hygiene/u);
    expect(summary(withBudget(200, [entry, entry, entry]))).toContain(
      row('Interaktiv', '3 Einträge'),
    );
  });

  // Each with its last day, no target and by default no name of a person
  // or a token (ADR 0085).
  it('names each standing approval with its last day', () => {
    const policy = withBudget(200, [
      entry,
      {
        target: { kind: 'calendar', id: 8, name: 'Redaktion' },
        tools: ['ct_appointments_create'],
        maxPerDay: 2,
        standing: [
          { identity: 'stdio:local-stdio', until: '2027-01-09' as IsoDate },
          { identity: 'oauth:person-1', until: '2027-01-10' as IsoDate },
        ],
      },
    ]);
    const lines = (showValues: boolean) =>
      renderConfigReport(report, {
        valid: true,
        showValues,
        policy,
        today: '2027-01-10',
      });
    const ended = row(
      'Dauerfreigabe',
      'Eintrag 2 für ‹stdio:local-stdio›, abgelaufen am Ende des UTC-Tags 2027-01-09',
    );
    const masked = lines(false);
    expect(masked).toContain(ended);
    expect(masked).toContain(
      row(
        'Dauerfreigabe',
        'Eintrag 2 für oauth:[verborgen], bis und mit UTC-Tag 2027-01-10',
      ),
    );
    expect(masked.join('\n')).not.toMatch(/person-1|Redaktion|Befund/u);
    expect(masked.join('\n')).toContain(
      'Verborgen sind der Host und das Subjekt',
    );
    const shown = lines(true);
    expect(shown).toContain(ended);
    expect(shown).toContain(
      row(
        'Dauerfreigabe',
        'Eintrag 2 für ‹oauth:person-1›, bis und mit UTC-Tag 2027-01-10',
      ),
    );
    expect(shown.join('\n')).not.toContain('Verborgen');
  });

  it('reports a read budget of 0 and one above the default as findings', () => {
    expect(summary(withBudget(0))).toContain(
      '  Befund: Das Lesebudget ist 0. Tools mit besonders schützenswerten Daten und Tools, die Personen nennen, laufen dann nicht.',
    );
    expect(summary(withBudget(1000))).toContain(
      '  Befund: Das Lesebudget liegt über der Voreinstellung von 200 Aufrufen. Der KI-Assistent kann dann mehr Personendaten lesen, bevor die Grenze greift.',
    );
    expect(summary(withBudget(1000))).toContain(
      row('Lesebudget', "1'000 Aufrufe je Akteur und UTC-Tag"),
    );
  });

  it('masks the path of the file of the policy unless asked to show it', () => {
    const withFile: ConfigReport = {
      ...report,
      settings: report.settings.map((setting) =>
        setting.key === 'policy'
          ? {
              ...setting,
              origin: 'file',
              shown: { kind: 'path', value: '/path/to/policy.yaml' },
            }
          : setting,
      ),
    };
    const masked = renderConfigReport(withFile, {
      valid: true,
      showValues: false,
    });
    expect(masked).toContain(
      row(
        'Richtlinie',
        '[verborgen] (aus der Datei in ‹ECCLIUM_POLICY_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(masked).toContain(
      'Verborgen sind der Host und der Pfad der Richtlinie, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(
      renderConfigReport(withFile, { valid: true, showValues: true }),
    ).toContain(
      row(
        'Richtlinie',
        '‹/path/to/policy.yaml› (aus der Datei in ‹ECCLIUM_POLICY_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
  });

  it('masks the folder of the routines unless asked to show it', () => {
    const withFolder: ConfigReport = {
      ...report,
      settings: report.settings.map((setting) =>
        setting.key === 'routinesDir'
          ? {
              ...setting,
              origin: 'environment',
              shown: { kind: 'path', value: '/path/to/routines' },
            }
          : setting,
      ),
    };
    const masked = renderConfigReport(withFolder, {
      valid: true,
      showValues: false,
    });
    expect(masked).toContain(
      row('Ordner der Routinen', '[verborgen] (aus ‹ECCLIUM_ROUTINES_DIR›)'),
    );
    expect(masked.find((line) => line.startsWith('Verborgen'))).toBe(
      'Verborgen sind der Host und der Ordner der Routinen, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(
      renderConfigReport(withFolder, { valid: true, showValues: true }),
    ).toContain(
      row(
        'Ordner der Routinen',
        '‹/path/to/routines› (aus ‹ECCLIUM_ROUTINES_DIR›)',
      ),
    );
  });
  it('masks the folder of the tokens of the runner unless asked to show it', () => {
    const withFolder: ConfigReport = {
      ...report,
      settings: report.settings.map((setting) =>
        setting.key === 'runnerTokensDir'
          ? {
              ...setting,
              origin: 'environment',
              shown: { kind: 'path', value: '/path/to/tokens' },
            }
          : setting,
      ),
    };
    const masked = renderConfigReport(withFolder, {
      valid: true,
      showValues: false,
    });
    expect(masked).toContain(
      row('Token des Runners', '[verborgen] (aus ‹ECCLIUM_RUNNER_TOKENS_DIR›)'),
    );
    expect(masked.find((line) => line.startsWith('Verborgen'))).toBe(
      'Verborgen sind der Host und der Ordner der Token des Runners, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(
      renderConfigReport(withFolder, { valid: true, showValues: true }),
    ).toContain(
      row(
        'Token des Runners',
        '‹/path/to/tokens› (aus ‹ECCLIUM_RUNNER_TOKENS_DIR›)',
      ),
    );
  });

  // These paths can hold the name of a user, like the other paths (ADR 0033).
  it.each([
    [
      'draftsDir',
      'ECCLIUM_DRAFTS_DIR',
      'Ordner der Entwürfe',
      '/path/to/drafts',
      'der Ordner der Entwürfe',
    ],
    [
      'notifyFile',
      'ECCLIUM_NOTIFY_FILE',
      'Datei der Meldungen',
      '/path/to/notify.jsonl',
      'der Pfad der Datei der Meldungen',
    ],
    [
      'metricsFile',
      'ECCLIUM_RUNNER_METRICS_FILE',
      'Metrikdatei',
      '/path/to/metrics/runner.prom',
      'der Pfad der Metrikdatei',
    ],
  ] as const)(
    'masks %s unless asked to show it',
    (key, variable, label, path, hidden) => {
      const withPath: ConfigReport = {
        ...report,
        settings: report.settings.map((setting) =>
          setting.key === key
            ? {
                ...setting,
                origin: 'environment',
                shown: { kind: 'path', value: path },
              }
            : setting,
        ),
      };
      const masked = renderConfigReport(withPath, {
        valid: true,
        showValues: false,
      });
      expect(masked).toContain(row(label, `[verborgen] (aus ‹${variable}›)`));
      expect(masked.find((line) => line.startsWith('Verborgen'))).toBe(
        `Verborgen sind der Host und ${hidden}, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.`,
      );
      expect(masked.join('\n')).not.toContain(path);
      expect(
        renderConfigReport(withPath, { valid: true, showValues: true }),
      ).toContain(row(label, `‹${path}› (aus ‹${variable}›)`));
    },
  );

  // The ping of the runner shows host and port of its address, never its
  // path, which works like a secret (ADR 0009); the host only on request.
  it('masks the host of the ping and shows a port other than 443', () => {
    const withPing: ConfigReport = {
      ...report,
      transport: 'runner',
      settings: report.settings.map((setting) =>
        setting.key === 'runnerPingUrl'
          ? {
              ...setting,
              origin: 'file',
              shown: { kind: 'origin', host: 'ping.example', port: '8443' },
            }
          : setting,
      ),
    };
    const masked = renderConfigReport(withPing, {
      valid: true,
      showValues: false,
      withoutEnding: true,
    });
    expect(masked).toContain(
      row(
        'Ping-URL',
        'https://[verborgen]:8443 (aus der Datei in ‹ECCLIUM_RUNNER_PING_URL_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(masked.find((line) => line.startsWith('Verborgen'))).toBe(
      'Verborgen sind der Host und der Host der Ping-URL, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(masked.join('\n')).not.toContain('ping.example');
    expect(
      renderConfigReport(withPing, {
        valid: true,
        showValues: true,
        withoutEnding: true,
      }),
    ).toContain(
      row(
        'Ping-URL',
        'https://ping.example:8443 (aus der Datei in ‹ECCLIUM_RUNNER_PING_URL_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
  });

  it('masks the path of the file of the providers and lists each provider, the host only on request', () => {
    const withFile: ConfigReport = {
      ...report,
      settings: report.settings.map((setting) =>
        setting.key === 'providers'
          ? {
              ...setting,
              origin: 'file',
              shown: { kind: 'path', value: '/path/to/providers.yaml' },
            }
          : setting,
      ),
    };
    const providers = [
      {
        alias: 'default',
        info: {
          vendor: 'example',
          model: 'example-maker/example-model-1',
          hostingCountry: 'CH',
          endpointHost: 'model.example.org',
        },
        endpoint: 'https://model.example.org/v1/chat/completions',
        structuredOutput: true,
        apiKeyFile: '/path/to/model-key',
      },
      {
        alias: 'extern',
        info: {
          vendor: 'example',
          model: 'example-model-2',
          hostingCountry: 'US',
          endpointHost: 'model.example.com',
          transferBasis: 'standard_contractual_clauses',
        },
        endpoint: 'https://model.example.com/v1/chat/completions',
        structuredOutput: false,
        apiKeyFile: '/path/to/other-key',
      },
    ];
    const masked = renderConfigReport(withFile, {
      valid: true,
      showValues: false,
      providers,
    });
    expect(masked).toContain(
      row(
        'Modellanbieter',
        '[verborgen] (aus der Datei in ‹ECCLIUM_PROVIDERS_FILE›, Eigentümer und Dateirechte geprüft)',
      ),
    );
    expect(masked.find((line) => line.startsWith('Verborgen'))).toBe(
      'Verborgen sind der Host und der Pfad der Datei der Anbieter, damit Sie die Ausgabe ohne Bearbeitung weitergeben können. Mit ‹--show-values› zeigt der Befehl beide.',
    );
    expect(masked).toContain(
      'Anbieter von Sprachmodellen im Format ‹providers.v1›:',
    );
    expect(masked).toContain(
      row(
        'default',
        'example, Modell ‹example-maker/example-model-1›, Land CH',
      ),
    );
    expect(masked).toContain(
      row(
        'extern',
        'example, Modell ‹example-model-2›, Land US, Grundlage ‹standard_contractual_clauses›',
      ),
    );
    expect(masked.join('\n')).not.toContain('model.example');
    expect(masked.join('\n')).not.toContain('/path/to/model-key');
    const shown = renderConfigReport(withFile, {
      valid: true,
      showValues: true,
      providers,
    });
    expect(shown).toContain(
      row(
        'default',
        'example, Modell ‹example-maker/example-model-1›, Land CH, Endpunkt ‹model.example.org›',
      ),
    );
    expect(shown.join('\n')).not.toContain('/path/to/model-key');
  });
});

// The proxy names a machine of the network by its host, which stays
// hidden like the host of the instance; its port names none (ADR 0035).
describe('the proxy in the report', () => {
  it('masks the host of the proxy unless asked to show it', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_EGRESS_PROXY: 'http://egress:3128',
    };
    expect(render(environment)).toContain(
      row(
        'Proxy nach aussen',
        'http://[verborgen]:3128 (aus ‹ECCLIUM_EGRESS_PROXY›)',
      ),
    );
    const shown = loadConfig({
      environment,
      transport: 'stdio',
      tokenFiles: goodFile().files,
      stateDirFiles: folder(),
    });
    expect(
      renderConfigReport(shown.report, { valid: shown.ok, showValues: true }),
    ).toContain(
      row(
        'Proxy nach aussen',
        'http://egress:3128 (aus ‹ECCLIUM_EGRESS_PROXY›)',
      ),
    );
  });

  it('shows a runner without its proxy', () => {
    expect(render({ ...minimal(), ECCLIUM_EGRESS: 'off' })).toContain(
      row('Grenze im Netz', '‹off› (aus ‹ECCLIUM_EGRESS›)'),
    );
  });

  // A name of a target can name an instance, its port names none
  // (ADR 0035).
  it('masks the names of the targets in the local network unless asked to show them', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_EGRESS_ALLOW_LAN: 'example.church.tools:443',
    };
    const lines = render(environment);
    expect(lines).toContain(
      row('Lokale Ziele', '[verborgen]:443 (aus ‹ECCLIUM_EGRESS_ALLOW_LAN›)'),
    );
    expect(lines.join('\n')).not.toContain('example.church.tools:443');
    const shown = loadConfig({
      environment,
      transport: 'stdio',
      tokenFiles: goodFile().files,
      stateDirFiles: folder(),
    });
    expect(
      renderConfigReport(shown.report, { valid: shown.ok, showValues: true }),
    ).toContain(
      row(
        'Lokale Ziele',
        '‹example.church.tools:443› (aus ‹ECCLIUM_EGRESS_ALLOW_LAN›)',
      ),
    );
  });
});

// The address and the hosts of the server over HTTP can name a machine of
// the network or the installation, so they are masked like the host of
// ChurchTools; loopback and the unspecified addresses name none (ADR 0073).
describe('the settings of the server over HTTP in the report', () => {
  it('masks an address and the hosts that name a machine, and shows them on request', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_HTTP_ADDRESS: '10.0.0.1',
      ECCLIUM_HTTP_PORT: '8443',
      ECCLIUM_ALLOWED_HOSTS: 'mcp.example.org:8443, localhost:8443, [::1]',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('Adresse über HTTP', '[verborgen] (aus ‹ECCLIUM_HTTP_ADDRESS›)'),
    );
    expect(masked).toContain(
      row('Port über HTTP', "8'443 (aus ‹ECCLIUM_HTTP_PORT›)"),
    );
    expect(masked).toContain(
      row(
        'Erlaubte Hosts',
        '‹[verborgen]:8443›, ‹localhost:8443›, ‹[::1]› (aus ‹ECCLIUM_ALLOWED_HOSTS›)',
      ),
    );
    expect(masked.join('\n')).not.toContain('10.0.0.1');
    expect(masked.join('\n')).not.toContain('mcp.example.org');
    expect(masked).toContain(hostNote);
    const shown = render(environment, true);
    expect(shown).toContain(
      row('Adresse über HTTP', '‹10.0.0.1› (aus ‹ECCLIUM_HTTP_ADDRESS›)'),
    );
    expect(shown).toContain(
      row(
        'Erlaubte Hosts',
        '‹mcp.example.org:8443›, ‹localhost:8443›, ‹[::1]› (aus ‹ECCLIUM_ALLOWED_HOSTS›)',
      ),
    );
  });

  it('names the former name of a renamed variable beside its setting', () => {
    const result = loadConfig({
      environment: { ...minimal(), ECCLIUM_LOGLEVEL: 'debug' },
      transport: 'stdio',
      tokenFiles: goodFile().files,
      stateDirFiles: folder(),
      renamedVariables: [
        { old: 'ECCLIUM_LOGLEVEL', current: 'ECCLIUM_LOG_LEVEL', until: '0.1' },
      ],
    });
    const lines = renderConfigReport(result.report, {
      valid: result.ok,
      showValues: false,
    });
    expect(lines).toContain(
      row(
        'Stufe des Logs',
        '‹debug› (aus ‹ECCLIUM_LOGLEVEL›, alter Name von ‹ECCLIUM_LOG_LEVEL›)',
      ),
    );
    // Counter-check: a variable under its current name names nothing more.
    expect(render({ ...minimal(), ECCLIUM_LOG_LEVEL: 'debug' })).toContain(
      row('Stufe des Logs', '‹debug› (aus ‹ECCLIUM_LOG_LEVEL›)'),
    );
  });

  it('masks the ranges of trusted proxies but their prefix and loopback, and shows them on request', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_TRUSTED_PROXIES: '10.0.0.0/8, 127.0.0.1, fd00::/8',
      ECCLIUM_HTTP_REQUESTS_PER_MINUTE: '600',
      ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE: '5',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row(
        'Vertraute Proxys',
        '‹[verborgen]/8›, ‹127.0.0.1/32›, ‹[verborgen]/8› (aus ‹ECCLIUM_TRUSTED_PROXIES›)',
      ),
    );
    expect(masked.join('\n')).not.toContain('10.0.0.0');
    expect(masked.join('\n')).not.toContain('fd00');
    expect(masked).toContain(hostNote);
    expect(masked).toContain(
      row('Anfragen je Token', '600 (aus ‹ECCLIUM_HTTP_REQUESTS_PER_MINUTE›)'),
    );
    expect(masked).toContain(
      row(
        'Fehlversuche je IP',
        '5 (aus ‹ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE›)',
      ),
    );
    expect(render(environment, true)).toContain(
      row(
        'Vertraute Proxys',
        '‹10.0.0.0/8›, ‹127.0.0.1/32›, ‹fd00::/8› (aus ‹ECCLIUM_TRUSTED_PROXIES›)',
      ),
    );
    // Ranges of loopback name no machine and stay visible.
    const loopback = render({
      ...minimal(),
      ECCLIUM_TRUSTED_PROXIES: '127.0.0.0/8, ::1',
    });
    expect(loopback).toContain(
      row(
        'Vertraute Proxys',
        '‹127.0.0.0/8›, ‹::1/128› (aus ‹ECCLIUM_TRUSTED_PROXIES›)',
      ),
    );
  });

  it.each(['0.0.0.0', '::', '::1'])(
    'shows the address %s, which names no machine',
    (address) => {
      expect(render({ ...minimal(), ECCLIUM_HTTP_ADDRESS: address })).toContain(
        row('Adresse über HTTP', `‹${address}› (aus ‹ECCLIUM_HTTP_ADDRESS›)`),
      );
    },
  );

  it('shows hosts of loopback as they are', () => {
    const lines = render({
      ...minimal(),
      ECCLIUM_ALLOWED_HOSTS: 'localhost:8765',
    });
    expect(lines).toContain(
      row('Erlaubte Hosts', '‹localhost:8765› (aus ‹ECCLIUM_ALLOWED_HOSTS›)'),
    );
  });

  // The port of the metrics names no machine; its address and hosts are
  // masked like those of the server (ADR 0073).
  it('masks the address and the hosts of the metrics that name a machine, and shows them on request', () => {
    const environment = {
      ...minimal(),
      ECCLIUM_HTTP_METRICS_PORT: '9464',
      ECCLIUM_HTTP_METRICS_ADDRESS: '10.0.0.2',
      ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS: 'ecclium:9464, localhost:9464',
    };
    const masked = render(environment);
    expect(masked).toContain(
      row('Metriken: Port', "9'464 (aus ‹ECCLIUM_HTTP_METRICS_PORT›)"),
    );
    expect(masked).toContain(
      row(
        'Metriken: Adresse',
        '[verborgen] (aus ‹ECCLIUM_HTTP_METRICS_ADDRESS›)',
      ),
    );
    expect(masked).toContain(
      row(
        'Metriken: Hosts',
        '‹[verborgen]:9464›, ‹localhost:9464› (aus ‹ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS›)',
      ),
    );
    expect(masked.join('\n')).not.toContain('10.0.0.2');
    expect(masked.join('\n')).not.toContain('ecclium:9464');
    expect(masked).toContain(hostNote);
    const shown = render(environment, true);
    expect(shown).toContain(
      row(
        'Metriken: Adresse',
        '‹10.0.0.2› (aus ‹ECCLIUM_HTTP_METRICS_ADDRESS›)',
      ),
    );
    expect(shown).toContain(
      row(
        'Metriken: Hosts',
        '‹ecclium:9464›, ‹localhost:9464› (aus ‹ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS›)',
      ),
    );
  });
});
