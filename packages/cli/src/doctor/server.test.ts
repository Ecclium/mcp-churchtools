import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '@ecclium/mcp-churchtools-core';
import {
  assertNoCanary,
  doubleOrigin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, describe, expect, it } from 'vitest';

import { exitCodes } from '../exit-codes.js';
import { run } from '../main.js';
import { warningText } from '../messages/index.js';
import { type DoctorTarget, runDoctor } from './doctor.js';
import { secretFileCheckRelaxedText } from './texts.js';

// `ecclium doctor` and `ecclium doctor --http` over real temporary
// folders and the loader of the server. A canary in every folder and in
// the token, so that a path or a secret in the report would show. All
// data are made up.

const day = Date.parse('2026-12-06T10:00:00Z');

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const privateDir = (path: string): string => {
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
};

const privateFile = (path: string, text: string): string => {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
};

/** What a test sets up differently. */
interface SetupOptions {
  /** Variables to set or, with undefined, to leave out. */
  readonly extra?: Readonly<Record<string, string | undefined>>;
}

const setup = (options: SetupOptions = {}) => {
  const pathCanary = makeCanary('token');
  const base = mkdtempSync(
    join(tmpdir(), `ecclium-doctor-server-${pathCanary.cores[0] ?? ''}-`),
  );
  cleanup.push(base);
  const stateDir = privateDir(join(base, 'state'));
  const configDir = privateDir(join(base, 'config'));
  const token = makeCanary('token');
  const tokenFile = privateFile(
    join(configDir, 'ct-token'),
    `${token.value}\n`,
  );
  const tokensFile = join(configDir, 'http-tokens.yaml');
  const environment: Record<string, string | undefined> = {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenFile,
    ECCLIUM_STATE_DIR: stateDir,
    ECCLIUM_HTTP_TOKENS_FILE: tokensFile,
  };
  for (const [name, value] of Object.entries(options.extra ?? {})) {
    if (value === undefined) Reflect.deleteProperty(environment, name);
    else environment[name] = value;
  }

  const doctor = async (
    call: {
      readonly target?: Exclude<DoctorTarget, 'runner'>;
      readonly showValues?: boolean;
      readonly load?: typeof loadConfig;
    } = {},
  ) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runDoctor({
      environment,
      execArgv: [],
      target: call.target ?? 'stdio',
      showValues: call.showValues ?? false,
      output: {
        stdout: (line) => stdout.push(line) > 0,
        stderr: (line) => stderr.push(line) > 0,
      },
      load: call.load ?? loadConfig,
      now: () => day,
    });
    assertNoCanary(
      [stdout, stderr],
      [pathCanary, token],
      'the report of ecclium doctor',
    );
    return { code, stdout, stderr };
  };

  return { doctor, environment };
};

const findings = (lines: readonly string[]): readonly string[] =>
  lines.filter((line) => line.trimStart().startsWith('Befund: '));

describe('ecclium doctor for a server', () => {
  it('checks the server over stdio without an option', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_HTTP_TOKENS_FILE: undefined },
    });
    const { code, stdout, stderr } = await doctor();
    expect(stderr).toEqual([]);
    expect(code).toBe(exitCodes.ok);
    expect(stdout[0]).toBe(
      'Prüfung durch ‹ecclium doctor›: der Server über stdio, mit der Konfiguration, mit der ‹ecclium stdio› startet. Den Server über HTTP prüft ‹ecclium doctor --http›, den Runner ‹ecclium doctor --runner›.',
    );
    expect(stdout[1]).toBe(
      'Die Konfiguration des Servers über stdio ist gültig. Einzelheiten zeigt ‹ecclium config check›.',
    );
    // The policy as config check shows it; its finding does not count.
    expect(findings(stdout)).toEqual([
      expect.stringContaining(
        'Befund: Der interaktive Teil hat keine Einträge.',
      ) as string,
    ]);
    expect(stdout).toContain(
      'Ergebnis: kein Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('checks the server over HTTP with --http', async () => {
    const { doctor } = setup();
    const { code, stdout } = await doctor({ target: 'http' });
    expect(code).toBe(exitCodes.ok);
    expect(stdout[0]).toBe(
      'Prüfung durch ‹ecclium doctor --http›: der Server über HTTP, mit der Konfiguration, mit der ‹ecclium serve-http› startet.',
    );
    expect(stdout[1]).toBe(
      'Die Konfiguration des Servers über HTTP ist gültig.',
    );
  });

  it('checks nothing with an invalid configuration and points to --runner in the environment of the runner', async () => {
    const { doctor } = setup({
      extra: {
        ECCLIUM_CHURCHTOOLS_TOKEN_FILE: undefined,
        ECCLIUM_RUNNER_TOKENS_DIR: '/var/lib/ecclium/tokens',
      },
    });
    const { code, stdout } = await doctor({ showValues: true });
    expect(code).toBe(exitCodes.invalidConfig);
    expect(stdout.slice(-2)).toEqual([
      'Mit dieser Konfiguration startet der Server über stdio nicht, darum prüft ‹ecclium doctor› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor› erneut auf.',
      'Die Umgebung setzt Variablen, die nur der Runner liest. Den Runner prüft ‹ecclium doctor --runner›.',
    ]);
    // Without a variable of the runner, no hint.
    const plain = setup({
      extra: { ECCLIUM_CHURCHTOOLS_TOKEN_FILE: undefined },
    });
    const second = await plain.doctor({ target: 'http' });
    expect(second.code).toBe(exitCodes.invalidConfig);
    expect(second.stdout.at(-1)).toBe(
      'Mit dieser Konfiguration startet der Server über HTTP nicht, darum prüft ‹ecclium doctor --http› nichts weiter und fragt nichts an. Beheben Sie die Probleme und rufen Sie ‹ecclium doctor --http› erneut auf.',
    );
  });

  it('counts the relaxed check of the secret files as a finding', async () => {
    const { doctor } = setup({
      extra: { ECCLIUM_SECRET_FILE_CHECK: 'relaxed' },
    });
    const inImage: typeof loadConfig = (sources) =>
      loadConfig({
        ...sources,
        imageMarkerFiles: {
          lstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100444 }),
        },
      });
    const { code, stdout } = await doctor({ load: inImage });
    expect(code).toBe(exitCodes.dataError);
    expect(stdout).toContain('Beim Start meldet der Server:');
    expect(stdout).toContain(`  - ${warningText('secret_file_check_relaxed')}`);
    expect(findings(stdout)).toContain(`Befund: ${secretFileCheckRelaxedText}`);
    expect(stdout).toContain(
      'Ergebnis: 1 Befund zum Server. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
    );
  });

  it('runs from the command line over stdio and with --http', async () => {
    const { environment } = setup();
    const lines = (args: readonly string[]) => {
      const stdout: string[] = [];
      const decoder = new TextDecoder();
      const code = run(args, { ...environment }, [], {
        writeSync: (fd, buffer, offset, length) => {
          if (fd === 1) {
            stdout.push(
              decoder.decode(buffer.subarray(offset, offset + length)),
            );
          }
          return length;
        },
        doctor: { load: loadConfig, now: () => day },
      });
      return { code, stdout };
    };
    const stdio = lines(['doctor']);
    expect(await stdio.code).toBe(exitCodes.ok);
    expect(stdio.stdout.join('')).toContain('der Server über stdio');
    const http = lines(['doctor', '--http']);
    expect(await http.code).toBe(exitCodes.ok);
    expect(http.stdout.join('')).toContain('der Server über HTTP');
  });
});
