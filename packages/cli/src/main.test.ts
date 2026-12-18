import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  bearerTokenFormProblem,
  hashBearerToken,
  loadConfig,
  readBearerTokensFile,
  tokenVariableName,
  type Transport,
} from '@ecclium/mcp-churchtools-core';
import { makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { exitCodes } from './exit-codes.js';
import { healthTexts } from './health/texts.js';
import { run, type RunOptions } from './main.js';
import { problemText, warningText } from './messages/index.js';
import { policyInitCallTexts } from './policy/texts.js';
import {
  helpLines,
  internalErrorText,
  usageLine,
  type UsageProblem,
  usageProblemTexts,
} from './output/index.js';
import type { WriteSyncFn } from './send.js';
import { version } from './version.js';

type Environment = Record<string, string | undefined>;

interface Captured {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly calls: readonly {
    readonly stream: number;
    readonly count: number;
  }[];
}

const decoder = new TextDecoder();

/**
 * Runs the command line with a fake writeSync that records every call
 * before it answers. `fail` may throw for a descriptor, and `execArgv`
 * stands for the options Node.js was started with, by default none.
 */
const capture = (
  args: readonly string[],
  environment: Environment,
  options: Omit<RunOptions, 'writeSync'> & {
    readonly fail?: (fd: number) => void;
    readonly execArgv?: readonly string[];
  } = {},
): Captured => {
  const calls: { stream: number; count: number }[] = [];
  const taken = new Map<number, number[]>();
  const writeSync: WriteSyncFn = (...given) => {
    const [fd, buffer, offset, length] = given;
    calls.push({ stream: fd, count: given.length });
    options.fail?.(fd);
    const bytes = taken.get(fd) ?? [];
    for (const byte of buffer.subarray(offset, offset + length)) {
      bytes.push(byte);
    }
    taken.set(fd, bytes);
    return length;
  };
  const code = run(args, environment, options.execArgv ?? [], {
    tokenFiles: options.tokenFiles,
    load: options.load,
    writeSync,
  });
  // Every command but policy init answers at once.
  if (typeof code !== 'number') throw new Error('expected an exit code');
  const text = (fd: number): string =>
    decoder.decode(new Uint8Array(taken.get(fd) ?? []));
  return { code, stdout: text(1), stderr: text(2), calls };
};

/** Letters and digits only, so that it fits a name, a host or an option. */
const plain = (): string => makeCanary('token').cores[0] ?? '';

const address = 'https://example.church.tools';
const check = ['config', 'check'];

const valid =
  'Die Konfiguration ist gültig. ChurchTools wurde nicht angefragt. Ob ChurchTools das Token annimmt, zeigt erst ein Aufruf von ‹ct_whoami›.';
const invalid =
  'Mit dieser Konfiguration startet Ecclium nicht. ChurchTools wurde nicht angefragt. Beheben Sie die Probleme und prüfen Sie dann erneut mit ‹ecclium config check›.';

const lastLine = (text: string): string | undefined =>
  text.trimEnd().split('\n').at(-1);

describe('the exit codes', () => {
  // After sysexits.h, and never 1, which Node.js gives a process that ends
  // with an uncaught exception. The codes after a signal are 128 and its
  // number, as a shell reports them.
  it('keep their numbers', () => {
    expect(exitCodes).toEqual({
      ok: 0,
      usage: 64,
      dataError: 65,
      noInput: 66,
      unavailable: 69,
      internal: 70,
      cantCreate: 73,
      ioError: 74,
      tempFail: 75,
      noPermission: 77,
      invalidConfig: 78,
      hungUp: 129,
      interrupted: 130,
      terminated: 143,
    });
    expect(Object.isFrozen(exitCodes)).toBe(true);
  });
});

describe('the command line', () => {
  // The name of the folder holds a canary, so that a path in any output
  // would show.
  const folderCanary = plain();
  let folder = '';
  let token = '';
  let goodPath = '';
  let loosePath = '';

  const tokenFile = (name: string, content: string, mode: number): string => {
    const path = join(folder, name);
    writeFileSync(path, content, { mode });
    chmodSync(path, mode);
    return path;
  };

  const validEnvironment = (): Environment => ({
    ECCLIUM_CHURCHTOOLS_URL: address,
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: goodPath,
  });

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), `ecclium-cli-${folderCanary}-`));
    token = makeCanary('token').value;
    goodPath = tokenFile('token', `${token}\n`, 0o600);
    loosePath = tokenFile('loose', `${makeCanary('token').value}\n`, 0o644);
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('writes the report of a valid configuration to stdout only', () => {
    const result = capture(check, validEnvironment());
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(
      /^Prüfung der Konfiguration für den Betrieb über stdio\n/,
    );
    expect(lastLine(result.stdout)).toBe(valid);
    expect(result.stdout).not.toContain(token);
    for (const call of result.calls) {
      expect(call).toEqual({ stream: 1, count: 4 });
    }
  });

  it('puts the notices of the start into the report, not on stderr', () => {
    const result = capture(check, {
      ECCLIUM_CHURCHTOOLS_URL: address,
      [tokenVariableName]: makeCanary('token').value,
      ECCLIUM_REDACTION: 'off',
    });
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('\nBeim Start meldet Ecclium:\n');
  });

  // The search tools need the folder of the audit file over stdio, and the
  // check says so before any start (ADR 0028, ADR 0060).
  it('refuses the toolset persons without the folder of the audit file', () => {
    const result = capture(check, {
      ECCLIUM_CHURCHTOOLS_URL: address,
      [tokenVariableName]: makeCanary('token').value,
      ECCLIUM_TOOLSETS: 'persons',
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain(
      problemText({
        code: 'toolsets_without_state_dir',
        variable: 'ECCLIUM_STATE_DIR',
      }),
    );
    expect(lastLine(result.stdout)).toBe(invalid);
  });

  // The same notices as the start over stdio, for the variables and for
  // the options Node.js was started with, and never a path.
  it.each<[string, () => Environment, readonly string[]]>([
    [
      'a certificate in the environment',
      () => ({
        ...validEnvironment(),
        NODE_EXTRA_CA_CERTS: join(folder, 'ca.pem'),
      }),
      [],
    ],
    ['an option of Node.js', validEnvironment, ['--use_system_ca']],
  ])(
    'warns in the report about a trust store extended by %s',
    (_, environment, execArgv) => {
      const result = capture(check, environment(), { execArgv });
      expect(result.code).toBe(exitCodes.ok);
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain(
        `  - ${warningText('trust_store_extended')}\n`,
      );
      expect(result.stdout).not.toContain(folderCanary);
    },
  );

  it('refuses a key log among the options of Node.js without its path', () => {
    const result = capture(check, validEnvironment(), {
      execArgv: ['--tls-keylog', join(folder, 'keys')],
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toContain(
      `  - ${problemText({ code: 'tls_keylog_enabled' })}\n`,
    );
    expect(result.stdout + result.stderr).not.toContain(folderCanary);
  });

  it.each([[check], [['--jsn']]])(
    'takes the token out of the environment it was given, for %j',
    (args) => {
      const lower = tokenVariableName.toLowerCase();
      const environment: Environment = {
        ...validEnvironment(),
        [tokenVariableName]: makeCanary('token').value,
        [lower]: makeCanary('token').value,
      };
      capture(args, environment);
      expect(Object.keys(environment)).toEqual([
        'ECCLIUM_CHURCHTOOLS_URL',
        'ECCLIUM_CHURCHTOOLS_TOKEN_FILE',
      ]);
    },
  );

  it.each<[readonly string[], UsageProblem]>([
    [[], 'command'],
    [['config'], 'command'],
    [['check'], 'command'],
    [['check', 'config'], 'command'],
    [['config', 'check', 'extra'], 'command'],
    [['config', 'check', '--', '--show-values'], 'command'],
    [['other', '--help'], 'command'],
    [['config', 'check', 'extra', '-h'], 'command'],
    [['--jsn'], 'option'],
    [['config', 'check', '--jsn'], 'option'],
    [['config', 'check', '-x'], 'option'],
    [['config', 'check', '--no-show-values'], 'option'],
    [['config', 'check', '--help=1'], 'value'],
    [['config', 'check', '--show-values=x'], 'value'],
    [['config', 'check', '-hh'], 'repeated'],
    [['config', 'check', '-h', '--help'], 'repeated'],
    [['config', 'check', '--show-values', '--show-values'], 'repeated'],
    [['audit'], 'command'],
    [['audit', 'check'], 'command'],
    [['audit', 'verify', 'extra'], 'command'],
    [['audit', 'show', 'person:1'], 'command'],
    [['audit', 'verify', '--show-values'], 'option'],
    [['config', 'check', '--log', 'x'], 'option'],
    [['audit', 'show', '--log=x'], 'option'],
    [['audit', 'verify', '--object=person:1'], 'option'],
    [['audit', 'verify', '--log'], 'value'],
    [['audit', 'show', '--object'], 'value'],
    [['audit', 'show', '--since', '--until'], 'value'],
    [['audit', 'show', '--object', 'a', '--object', 'b'], 'repeated'],
    [['undo'], 'command'],
    [['undo', 'a', 'b'], 'command'],
    [['undo', '--overwrite'], 'command'],
    [['undo', 'x', '--overwrite=1'], 'value'],
    [['undo', 'x', '--log', 'y'], 'option'],
    // One write or one run, never both.
    [['undo', 'x', '--run', 'y'], 'option'],
    [['undo', 'x', '--runner', '--server'], 'option'],
    [['undo', '--run', 'y', '--server'], 'option'],
    [['undo', '--run'], 'value'],
    [['undo', '--run', 'a', '--run', 'b'], 'repeated'],
    [['undo', '--run', 'a', 'b', 'c'], 'command'],
    [['config', 'check', '--overwrite'], 'option'],
    [['marker'], 'command'],
    [['marker', 'adopt'], 'command'],
    [['marker', 'adopt', '--confirm', 'abc'], 'command'],
    [['marker', 'adopt', 'x', '--run', 'y'], 'command'],
    [['marker', 'adopt', '--run'], 'value'],
    [['marker', 'adopt', '--run', 'a', '--confirm'], 'value'],
    [['marker', 'adopt', '--run', 'a', '--overwrite'], 'option'],
    [['marker', 'adopt', '--run', 'a', '--run', 'b'], 'repeated'],
    [['undo', 'x', '--confirm', 'y'], 'option'],
    [['queue'], 'command'],
    [['queue', 'list', 'x'], 'command'],
    [['queue', 'show'], 'command'],
    [['queue', 'reject', 'a', 'b'], 'command'],
    [['queue', 'approve'], 'command'],
    [['queue', 'approve', 'a', 'b'], 'command'],
    [['queue', 'approve', 'x', '--overwrite'], 'option'],
    [['queue', 'accept', 'x'], 'command'],
    [['queue', 'reject', 'x', '--overwrite'], 'option'],
    // A run and a routine take the configuration of the runner anyway.
    [['undo', '--run', 'x', '--runner'], 'option'],
    [['marker', 'adopt', '--run', 'x', '--runner'], 'option'],
    [
      ['policy', 'init', '--routine', 'a', '--credential', 'b', '--runner'],
      'option',
    ],
    [['queue', 'list', '--runner', '--runner'], 'repeated'],
    // The version stands alone.
    [['config', 'check', '--version'], 'option'],
    [['--version', 'stdio'], 'option'],
    [['--version', '--help'], 'option'],
    [['-h', '--version'], 'option'],
    [['--version', '--show-values'], 'option'],
    [['--show-values', '--version'], 'option'],
    [['--version=1'], 'value'],
    [['--version', '--version'], 'repeated'],
  ])('refuses %j as %s with a fixed text on stderr', (args, problem) => {
    const result = capture(args, validEnvironment());
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${usageProblemTexts[problem]}\n${usageLine}\n`);
  });

  it.each([
    [['--help']],
    [['-h']],
    [['config', '--help']],
    [['config', 'check', '-h']],
    [['config', 'check', '--show-values', '--help']],
    [['audit', '--help']],
    [['audit', 'verify', '-h']],
    [['audit', 'show', '--object', 'person:1', '--help']],
    [['undo', '--help']],
    [['undo', 'x', '-h']],
    [['queue', '--help']],
    [['queue', 'show', 'x', '-h']],
  ])('writes the help for %j to stdout', (args) => {
    const result = capture(args, {});
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(`${helpLines.join('\n')}\n`);
  });

  it('writes only the version to stdout for --version', () => {
    const result = capture(['--version'], {});
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(`${version}\n`);
  });

  it('names --version in the help', () => {
    expect(
      helpLines.some((line) => line.trimStart().startsWith('--version')),
    ).toBe(true);
    expect(usageLine.endsWith('| ecclium --version')).toBe(true);
  });

  it.each([
    [['audit', 'verify']],
    [['audit', 'verify', '--log', '-', '--log', 'x']],
    [['audit', 'show', '--object', 'person:1', '--since', '2026-10-01']],
  ])('runs %j with the folder of state alone as its configuration', (args) => {
    // Without the folder of state the command stops before it reads a log
    // or a file, and the address and the token play no part.
    const result = capture(args, validEnvironment());
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toBe('');
    expect(result.stderr.split('\n')[0]).toBe(
      'Die Konfiguration hat 1 Problem:',
    );
  });

  it('shows the host only with --show-values', () => {
    expect(capture(check, validEnvironment()).stdout).not.toContain(
      'example.church.tools',
    );
    expect(
      capture([...check, '--show-values'], validEnvironment()).stdout,
    ).toContain(
      '  https://example.church.tools (aus ‹ECCLIUM_CHURCHTOOLS_URL›)',
    );
  });

  it.each([
    ['a missing address', () => ({ ECCLIUM_CHURCHTOOLS_TOKEN_FILE: goodPath })],
    [
      'an unknown variable',
      () => ({ ...validEnvironment(), ECCLIUM_FOO: 'x' }),
    ],
    [
      'a token file that others may read',
      () => ({
        ...validEnvironment(),
        ECCLIUM_CHURCHTOOLS_TOKEN_FILE: loosePath,
      }),
    ],
  ])('reports %s as invalid on stdout', (_, environment) => {
    const result = capture(check, environment());
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stderr).toBe('');
    expect(lastLine(result.stdout)).toBe(invalid);
  });

  describe('after an internal error', () => {
    const canary = plain();
    const traps: string[] = [];
    // A proxy whose handler records every trap that is looked up.
    const recording = (): object =>
      new Proxy(
        {},
        new Proxy(
          {},
          {
            get: (_target, name) => {
              traps.push(String(name));
              return undefined;
            },
          },
        ),
      );

    it.each<[string, () => { environment: Environment; options: RunOptions }]>([
      [
        'an error from the loader',
        () => ({
          environment: validEnvironment(),
          options: {
            load: () => {
              throw new Error(canary);
            },
          },
        }),
      ],
      [
        'a string from the loader',
        () => ({
          environment: validEnvironment(),
          options: {
            load: () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
              throw canary;
            },
          },
        }),
      ],
      [
        'a proxy from the loader',
        () => ({
          environment: validEnvironment(),
          options: {
            load: () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
              throw recording();
            },
          },
        }),
      ],
      [
        'an environment that is a proxy',
        () => ({ environment: recording() as Environment, options: {} }),
      ],
      [
        'a variable behind a getter',
        () => {
          const environment = validEnvironment();
          Object.defineProperty(environment, 'ECCLIUM_READ_ONLY', {
            enumerable: true,
            get: () => canary,
          });
          return { environment, options: {} };
        },
      ],
    ])('after %s writes one fixed line to stderr', (_, made) => {
      traps.length = 0;
      const { environment, options } = made();
      const result = capture(check, environment, options);
      expect(result.code).toBe(exitCodes.internal);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe(`${internalErrorText}\n`);
      expect(result.stderr).not.toContain(canary);
      expect(traps).toEqual([]);
    });

    it('gives 70 when the output cannot be made', () => {
      expect(
        run(check, validEnvironment(), [], {
          writeSync: 'fd' as unknown as WriteSyncFn,
        }),
      ).toBe(exitCodes.internal);
    });
  });

  it.each<[string, (canary: string) => readonly string[]]>([
    ['as the name of an option', (canary) => [...check, `--${canary}`]],
    ['as a short option', (canary) => [...check, `-${canary}`]],
    ['as an option with a value', (canary) => [...check, `--token=${canary}`]],
    ['as a word', (canary) => [...check, canary]],
    ['after a flag', (canary) => [...check, '--show-values', canary]],
    [
      'after the end of the options',
      (canary) => [...check, '--', `--${canary}`],
    ],
    ['as the command', (canary) => [canary]],
    ['before the help', (canary) => [canary, '--help']],
  ])('never shows an argument given %s', (_, args) => {
    const canary = plain();
    const result = capture(args(canary), validEnvironment());
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout + result.stderr).not.toContain(canary);
  });

  it.each([false, true])(
    'never shows a value of the environment, with values shown: %s',
    (showValues) => {
      const canary = plain();
      const result = capture(showValues ? [...check, '--show-values'] : check, {
        ECCLIUM_CHURCHTOOLS_URL: `https://user:${canary}@example.church.tools`,
        ECCLIUM_CHURCHTOOLS_TOKEN_FILE: goodPath,
        ECCLIUM_READ_ONLY: canary,
        ECCLIUM_REDACTION: canary,
        ECCLIUM_TOOLSETS: canary,
        ECCLIUM_STDIO_SUBJECT: `Z${canary}`,
        ECCLIUM_LOG_LEVEL: canary,
        ECCLIUM_FOO: canary,
        [tokenVariableName.toLowerCase()]: canary,
      });
      expect(result.code).toBe(exitCodes.invalidConfig);
      expect(result.stdout).toContain('Die Konfiguration hat 8 Probleme:');
      expect(result.stdout + result.stderr).not.toContain(canary);
    },
  );

  it.each([
    [
      'credentials',
      (canary: string) => `https://user:${canary}@example.church.tools`,
    ],
    ['a path', (canary: string) => `${address}/${canary}`],
    [
      'a dot at the end of the host',
      (canary: string) => `https://${canary.toLowerCase()}.church.tools.`,
    ],
  ])('never shows an address with %s, even with values shown', (_, url) => {
    const canary = plain();
    const result = capture([...check, '--show-values'], {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_URL: url(canary),
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout + result.stderr).not.toContain(canary);
    expect(result.stdout + result.stderr).not.toContain(canary.toLowerCase());
  });

  it('counts names that hold hidden characters and never writes them', () => {
    const names = [
      'ECCLIUM_A\u000aQZ1',
      'ECCLIUM_\u001b[31mQZ2',
      'ECCLIUM_\u202eQZ3',
      'ECCLIUM_\u00dcQZ4',
    ];
    const environment = validEnvironment();
    for (const name of names) environment[name] = 'x';
    const result = capture(check, environment);
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toContain('Die Konfiguration hat 4 Probleme:');
    // Each name is counted under the one text without a name, so none of
    // its characters reaches the report.
    const unnamed = `  - ${problemText({ code: 'unknown_variable' })}`;
    const lines = result.stdout.trimEnd().split('\n');
    const start = lines.indexOf('Die Konfiguration hat 4 Probleme:');
    expect(lines.slice(start + 1, start + 5)).toEqual([
      unnamed,
      unnamed,
      unnamed,
      unnamed,
    ]);
    expect(result.stdout).not.toMatch(/QZ\d/);
  });

  it.each([
    ['a valid file', () => goodPath, exitCodes.ok],
    [
      'a missing file',
      () => join(folder, 'missing', 'token'),
      exitCodes.invalidConfig,
    ],
    ['a file that others may read', () => loosePath, exitCodes.invalidConfig],
  ])('never shows the path of %s', (_, path, code) => {
    const result = capture([...check, '--show-values'], {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_TOKEN_FILE: path(),
    });
    expect(result.code).toBe(code);
    expect(result.stdout + result.stderr).not.toContain(folderCanary);
    expect(result.stdout + result.stderr).not.toContain(folder);
  });

  it('writes the same report for a short and a long token', () => {
    const short = tokenFile('short', 'Q\n', 0o600);
    const long = tokenFile('long', `${'q'.repeat(4096)}\n`, 0o600);
    const first = capture(check, {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_TOKEN_FILE: short,
    });
    const second = capture(check, {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_TOKEN_FILE: long,
    });
    expect(first.code).toBe(exitCodes.ok);
    expect(second.code).toBe(exitCodes.ok);
    expect(second.stdout).toBe(first.stdout);
  });

  it('writes the same report for two hosts', () => {
    const one = plain().toLowerCase();
    const two = plain().toLowerCase();
    const first = capture(check, {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_URL: `https://${one}.example.org:8443`,
    });
    const second = capture(check, {
      ...validEnvironment(),
      ECCLIUM_CHURCHTOOLS_URL: `https://${two}.example.org:8443`,
    });
    expect(second.stdout).toBe(first.stdout);
    expect(first.stdout).not.toContain(one);
  });

  it.each([
    ['valid', validEnvironment, exitCodes.ok],
    ['invalid', () => ({}), exitCodes.invalidConfig],
  ])(
    'keeps the exit code of a %s configuration when stdout is gone',
    (_, environment, code) => {
      const result = capture(check, environment(), {
        fail: (fd) => {
          if (fd === 1)
            throw Object.assign(new Error('EPIPE'), { code: 'EPIPE' });
        },
      });
      expect(result.code).toBe(code);
      expect(result.stderr).toBe('');
      expect(result.calls).toEqual([{ stream: 1, count: 4 }]);
    },
  );
});

describe('ecclium policy init in the command line', () => {
  // The command talks to ChurchTools, so run gives a promise for it; its
  // own tests stand in policy/init.test.ts.
  const runInit = async (args: readonly string[], options: RunOptions = {}) => {
    const taken: number[] = [];
    const writeSync: WriteSyncFn = (_fd, buffer, offset, length) => {
      taken.push(...buffer.subarray(offset, offset + length));
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    return { code, stderr: decoder.decode(new Uint8Array(taken)) };
  };

  it('needs --interactive or --routine with --credential before it loads the command', async () => {
    const loads: number[] = [];
    const load = () => {
      loads.push(1);
      throw new Error(plain());
    };
    for (const [args, problem] of [
      [['policy', 'init'], 'mode_missing'],
      [['policy', 'init', '--credential', 'berichte'], 'mode_missing'],
      [
        ['policy', 'init', '--interactive', '--routine', 'dienstplan'],
        'mode_both',
      ],
      [['policy', 'init', '--routine', 'dienstplan'], 'credential_missing'],
      [
        ['policy', 'init', '--interactive', '--credential', 'berichte'],
        'credential_interactive',
      ],
    ] as const) {
      const result = await runInit(args, { policyInit: { load } });
      expect(result.code).toBe(exitCodes.usage);
      expect(result.stderr).toBe(
        `${policyInitCallTexts[problem]}\n${usageLine}\n`,
      );
    }
    expect(loads).toEqual([]);
  });

  it('refuses a routine or an alias of another form without repeating it', async () => {
    const canary = makeCanary('token');
    for (const [args, problem] of [
      [
        ['policy', 'init', '--routine', canary.value, '--credential', 'b'],
        'routine_invalid',
      ],
      [
        [
          'policy',
          'init',
          '--routine',
          'dienstplan',
          '--credential',
          canary.value,
        ],
        'credential_invalid',
      ],
      // The own account of the runner, which the policy refuses for every
      // entry (ADR 0032).
      [
        ['policy', 'init', '--routine', 'dienstplan', '--credential', 'runner'],
        'credential_runner_invalid',
      ],
    ] as const) {
      const result = await runInit(args);
      expect(result.code).toBe(exitCodes.usage);
      expect(result.stderr).toBe(`${policyInitCallTexts[problem]}\n`);
      expect(result.stderr).not.toContain(canary.value);
    }
  });

  it('needs a value for --routine and --credential', () => {
    for (const args of [
      ['policy', 'init', '--routine'],
      ['policy', 'init', '--routine', 'dienstplan', '--credential'],
    ]) {
      const result = capture(args, {});
      expect(result.code).toBe(exitCodes.usage);
      expect(result.stderr).toBe(`${usageProblemTexts.value}\n${usageLine}\n`);
    }
  });

  it('turns a failure of the command into the internal error', async () => {
    const result = await runInit(['policy', 'init', '--interactive'], {
      policyInit: {
        load: () => {
          throw new Error(plain());
        },
      },
    });
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });

  it('hands --routine and --credential to the command', async () => {
    // A valid call reaches the loader, which only the command calls.
    const result = await runInit(
      ['policy', 'init', '--routine', 'dienstplan', '--credential', 'berichte'],
      {
        policyInit: {
          load: () => {
            throw new Error(plain());
          },
        },
      },
    );
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });

  it('takes --interactive, --routine and --credential only for policy init', () => {
    for (const option of [
      ['--interactive'],
      ['--routine', 'dienstplan'],
      ['--credential', 'berichte'],
    ]) {
      const result = capture(['config', 'check', ...option], {});
      expect(result.code).toBe(exitCodes.usage);
      expect(result.stderr).toBe(`${usageProblemTexts.option}\n${usageLine}\n`);
    }
  });
});

describe('ecclium undo in the command line', () => {
  // The command talks to ChurchTools, so run gives a promise for it; its
  // own tests stand in undo/undo.test.ts.
  const runUndo = async (args: readonly string[], options: RunOptions = {}) => {
    const taken: number[] = [];
    const writeSync: WriteSyncFn = (_fd, buffer, offset, length) => {
      taken.push(...buffer.subarray(offset, offset + length));
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    return { code, stderr: decoder.decode(new Uint8Array(taken)) };
  };

  it('hands the ID to the command, which checks it and never names it', async () => {
    const id = `not-an-id-${plain()}`;
    const result = await runUndo(['undo', id, '--overwrite']);
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toContain('Die Kennung ist keine Kennung');
    expect(result.stderr).not.toContain(id);
  });

  it('hands the ID of a run to the command, which checks it and never names it', async () => {
    const id = `lauf-${plain()}`;
    const result = await runUndo(['undo', '--run', id, '--overwrite']);
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toContain('Die Kennung des Laufs ist keine UUID');
    expect(result.stderr).not.toContain(id);
  });

  it.each([
    [['undo', '11111111-2222-4333-8444-555555555555'], 'stdio'],
    [['undo', '11111111-2222-4333-8444-555555555555', '--server'], 'stdio'],
    [['undo', '11111111-2222-4333-8444-555555555555', '--runner'], 'runner'],
    [['undo', '--runner', '11111111-2222-4333-8444-555555555555'], 'runner'],
    [['undo', '--run', '11111111-2222-4333-8444-555555555555'], 'runner'],
  ])('loads for %j the configuration of the kind %s', async (args, kind) => {
    const kinds: string[] = [];
    await runUndo(args, {
      undo: {
        load: (sources) => {
          kinds.push(sources.transport);
          throw new Error(plain());
        },
      },
    });
    expect(kinds).toEqual([kind]);
  });

  it('turns a failure of the command into the internal error', async () => {
    const result = await runUndo(
      ['undo', '11111111-2222-4333-8444-555555555555'],
      {
        undo: {
          load: () => {
            throw new Error(plain());
          },
        },
      },
    );
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });
});

describe('ecclium marker adopt in the command line', () => {
  // The command builds the pipeline; its own tests stand with the runs of
  // routines in compose/run-write.test.ts.
  const runAdopt = async (
    args: readonly string[],
    options: RunOptions = {},
  ) => {
    const taken: number[] = [];
    const writeSync: WriteSyncFn = (_fd, buffer, offset, length) => {
      taken.push(...buffer.subarray(offset, offset + length));
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    return { code, stderr: decoder.decode(new Uint8Array(taken)) };
  };

  it('hands the ID of a run and the check value to the command, which checks both and names neither', async () => {
    const id = `lauf-${plain()}`;
    const ofRun = await runAdopt(['marker', 'adopt', '--run', id]);
    expect(ofRun.code).toBe(exitCodes.usage);
    expect(ofRun.stderr).toContain('Die Kennung des Laufs ist keine UUID');
    expect(ofRun.stderr).not.toContain(id);
    const value = `wert-${plain()}`;
    const ofValue = await runAdopt([
      'marker',
      'adopt',
      '--run',
      '11111111-2222-4333-8444-555555555555',
      '--confirm',
      value,
    ]);
    expect(ofValue.code).toBe(exitCodes.usage);
    expect(ofValue.stderr).toContain('Der Prüfwert hat nicht die Form');
    expect(ofValue.stderr).not.toContain(value);
  });

  it('turns a failure of the command into the internal error', async () => {
    const result = await runAdopt(
      ['marker', 'adopt', '--run', '11111111-2222-4333-8444-555555555555'],
      {
        marker: {
          load: () => {
            throw new Error(plain());
          },
        },
      },
    );
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });
});

describe('ecclium queue in the command line', () => {
  // The command builds the pipeline, so run gives a promise for it; its
  // own tests stand in queue/queue.test.ts.
  const runQueue = async (
    args: readonly string[],
    options: RunOptions = {},
  ) => {
    const taken: number[] = [];
    const writeSync: WriteSyncFn = (_fd, buffer, offset, length) => {
      taken.push(...buffer.subarray(offset, offset + length));
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    return { code, stderr: decoder.decode(new Uint8Array(taken)) };
  };

  it.each(['show', 'approve', 'reject'])(
    'hands the ID of %s to the command, which checks it and never names it',
    async (action) => {
      const id = `not-an-id-${plain()}`;
      const result = await runQueue(['queue', action, id]);
      expect(result.code).toBe(exitCodes.usage);
      expect(result.stderr).toContain('Die Kennung ist keine Kennung');
      expect(result.stderr).not.toContain(id);
    },
  );

  it.each([
    [['queue', 'list'], 'stdio'],
    [['queue', 'list', '--runner'], 'runner'],
    [['queue', 'show', '11111111-2222-4333-8444-555555555555'], 'stdio'],
    [
      [
        'queue',
        'approve',
        '--runner',
        '11111111-2222-4333-8444-555555555555',
        '--confirm',
        '0123456789abcdef',
      ],
      'runner',
    ],
    [
      ['queue', 'reject', '11111111-2222-4333-8444-555555555555', '--runner'],
      'runner',
    ],
  ])('loads for %j the configuration of the kind %s', async (args, kind) => {
    const kinds: string[] = [];
    await runQueue(args, {
      queue: {
        isTerminal: () => true,
        load: (sources) => {
          kinds.push(sources.transport);
          throw new Error(plain());
        },
      },
    });
    expect(kinds).toEqual([kind]);
  });

  it.each([
    [['queue', 'list']],
    [['queue', 'show', '11111111-2222-4333-8444-555555555555']],
    [
      [
        'queue',
        'approve',
        '11111111-2222-4333-8444-555555555555',
        '--confirm',
        '0123456789abcdef',
      ],
    ],
  ])(
    'turns a failure of the command %j into the internal error',
    async (args) => {
      const result = await runQueue(args, {
        queue: {
          isTerminal: () => true,
          load: () => {
            throw new Error(plain());
          },
        },
      });
      expect(result.code).toBe(exitCodes.internal);
      expect(result.stderr).toBe(`${internalErrorText}\n`);
    },
  );
});

describe('ecclium run-once in the command line', () => {
  // The command builds the pipelines and the models, so run gives a
  // promise for it; its own tests stand in runner/run-once.test.ts.
  const runAsync = async (
    args: readonly string[],
    options: RunOptions = {},
  ) => {
    const taken = new Map<number, number[]>();
    const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
      const bytes = taken.get(fd) ?? [];
      bytes.push(...buffer.subarray(offset, offset + length));
      taken.set(fd, bytes);
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    const text = (fd: number): string =>
      decoder.decode(new Uint8Array(taken.get(fd) ?? []));
    return { code, stdout: text(1), stderr: text(2) };
  };

  it('refuses run-once without --due and without a routine with 64', () => {
    const result = capture(['run-once'], {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${usageProblemTexts.command}\n${usageLine}\n`);
  });

  it('refuses --due before a routine with 64, as an option of the other form', () => {
    const result = capture(['run-once', '--due', 'wochen-bericht'], {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toBe(`${usageProblemTexts.option}\n${usageLine}\n`);
  });

  it('refuses --due after a routine with 64, without naming the routine', () => {
    const routine = `routine-${plain().toLowerCase()}`;
    const result = capture(['run-once', routine, '--due'], {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toBe(`${usageProblemTexts.option}\n${usageLine}\n`);
    expect(result.stderr).not.toContain(routine);
  });

  it('refuses --preview without a routine with 64', () => {
    const result = capture(['run-once', '--preview'], {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toBe(`${usageProblemTexts.option}\n${usageLine}\n`);
  });

  it('hands a pass to the command, which turns a failure into the internal error', async () => {
    const result = await runAsync(['run-once', '--due'], {
      runOnce: {
        load: () => {
          throw new Error(plain());
        },
      },
    });
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });

  it('reaches the check of the runner with config check --runner, which loads the kind runner', async () => {
    const transports: Transport[] = [];
    const result = await runAsync(['config', 'check', '--runner'], {
      load: (sources) => {
        transports.push(sources.transport);
        return loadConfig(sources);
      },
    });
    expect(transports).toEqual(['runner']);
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(lastLine(result.stdout)).toBe(
      'Mit dieser Konfiguration startet der Runner nicht, oder eine Routine startet nicht. ChurchTools wurde nicht angefragt. Beheben Sie die Probleme und prüfen Sie dann erneut mit ‹ecclium config check --runner›.',
    );
    expect(result.stdout).not.toContain('ct_whoami');
  });

  it('loads the kind http with config check --http, and refuses --http with --runner', async () => {
    const transports: Transport[] = [];
    const result = await runAsync(['config', 'check', '--http'], {
      load: (sources) => {
        transports.push(sources.transport);
        return loadConfig(sources);
      },
    });
    expect(transports).toEqual(['http']);
    expect(result.code).toBe(exitCodes.invalidConfig);
    const both = await runAsync(['config', 'check', '--http', '--runner']);
    expect(both.code).toBe(exitCodes.usage);
  });

  it('lists run-once and the check of the runner in the help', () => {
    const result = capture(['--help'], {});
    expect(result.code).toBe(exitCodes.ok);
    const lines = result.stdout.split('\n');
    for (const start of [
      '    --runner ',
      '  run-once --due ',
      '  run-once <Routine> ',
      '    --preview ',
    ]) {
      expect(lines.some((line) => line.startsWith(start))).toBe(true);
    }
    expect(usageLine).toContain(
      'ecclium run-once --due | ecclium run-once <Routine> [--preview]',
    );
    expect(capture(['run-once', '--help'], {}).stdout).toBe(result.stdout);
  });
});

describe('ecclium init egress in the command line', () => {
  // The command reads the configuration of the runner, so run gives a
  // promise for it; its own tests stand in egress/init.test.ts.
  const runAsync = async (
    args: readonly string[],
    options: RunOptions = {},
  ) => {
    const taken = new Map<number, number[]>();
    const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
      const bytes = taken.get(fd) ?? [];
      bytes.push(...buffer.subarray(offset, offset + length));
      taken.set(fd, bytes);
      return length;
    };
    const code = await run(args, {}, [], { ...options, writeSync });
    const text = (fd: number): string =>
      decoder.decode(new Uint8Array(taken.get(fd) ?? []));
    return { code, stdout: text(1), stderr: text(2) };
  };

  // `init` alone is `ecclium init`, which init.test.ts checks.
  it.each([
    [['init', 'egress', 'squid'], 'command'],
    [['init', 'egress', '--runner'], 'option'],
    [['init', 'egress', '--show-values'], 'option'],
  ] as const)('refuses %j with 64', (args, problem) => {
    const result = capture(args, {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${usageProblemTexts[problem]}\n${usageLine}\n`);
  });

  it('loads the configuration of the runner and writes nothing to stdout when it is invalid', async () => {
    const transports: Transport[] = [];
    const result = await runAsync(['init', 'egress'], {
      load: (sources) => {
        transports.push(sources.transport);
        return loadConfig(sources);
      },
    });
    expect(transports).toEqual(['runner']);
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stdout).toBe('');
    expect(lastLine(result.stderr)).toBe(
      'Die Konfiguration des Runners ist ungültig, deshalb hat ‹ecclium init egress› keine Liste geschrieben. Die Liste nennt die Ziele genau dieser Konfiguration. Beheben Sie die Probleme oben und prüfen Sie mit ‹ecclium config check --runner›.',
    );
  });

  it('turns a failure of the command into the internal error', async () => {
    const result = await runAsync(['init', 'egress'], {
      load: () => {
        throw new Error(plain());
      },
    });
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });

  it('lists init egress in the help', () => {
    const result = capture(['--help'], {});
    expect(
      result.stdout
        .split('\n')
        .some((line) => line.startsWith('  init egress ')),
    ).toBe(true);
    expect(usageLine).toContain('| ecclium init egress |');
    expect(capture(['init', 'egress', '--help'], {}).stdout).toBe(
      result.stdout,
    );
  });
});

describe('ecclium token in the command line', () => {
  // The command reads and writes a file, so run gives a promise for it;
  // its own tests stand in token/token.test.ts.
  const runAsync = async (
    args: readonly string[],
    environment: Environment,
    options: RunOptions = {},
  ) => {
    const taken = new Map<number, number[]>();
    const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
      const bytes = taken.get(fd) ?? [];
      bytes.push(...buffer.subarray(offset, offset + length));
      taken.set(fd, bytes);
      return length;
    };
    const code = await run(args, environment, [], { ...options, writeSync });
    const text = (fd: number): string =>
      decoder.decode(new Uint8Array(taken.get(fd) ?? []));
    return { code, stdout: text(1), stderr: text(2) };
  };

  it.each([
    [['token'], 'command'],
    [['token', 'create'], 'command'],
    [['token', 'list', 'buero'], 'command'],
    [['token', 'create', 'a', 'b'], 'command'],
    [['token', 'create', 'buero', '--days'], 'value'],
    [['token', 'create', 'buero', '--write=yes'], 'value'],
    [['token', 'revoke', 'buero', '--write'], 'option'],
    [['token', 'rotate', 'buero', '--write'], 'option'],
    [['token', 'list', '--days', '3'], 'option'],
    [['token', 'create', 'buero', '--days', '3', '--days', '4'], 'repeated'],
    [['config', 'check', '--write'], 'option'],
  ] as const)('refuses %j with 64', (args, problem) => {
    const result = capture(args, {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${usageProblemTexts[problem]}\n${usageLine}\n`);
  });

  it('hands the call to the command, which refuses a name without repeating it', async () => {
    const name = `Token${plain()}`;
    const result = await runAsync(['token', 'create', name], {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).not.toContain(name);
    expect(result.stdout).toBe('');
  });

  it('hands name, --write and --days to the command', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'ecclium-cli-token-'));
    chmodSync(folder, 0o700);
    const path = join(folder, 'http-tokens.yaml');
    try {
      const result = await runAsync(
        ['token', 'create', 'buero', '--write', '--days', '7'],
        { ECCLIUM_HTTP_TOKENS_FILE: path },
        { token: { clock: { now: () => Date.UTC(2026, 10, 26, 12) } } },
      );
      expect(result.code).toBe(exitCodes.ok);
      const token = result.stdout.trimEnd();
      expect(bearerTokenFormProblem(token)).toBeUndefined();
      const read = readBearerTokensFile(path, undefined, 'strict');
      expect(read.ok && read.entries).toEqual([
        {
          name: 'buero',
          sha256: hashBearerToken(token),
          scopes: ['read', 'write'],
          createdAt: '2026-11-26',
          expiresAt: '2026-12-03',
        },
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('loads its own configuration and needs only the file of the tokens', async () => {
    const result = await runAsync(['token', 'list'], {
      ECCLIUM_CHURCHTOOLS_URL: 'not an address',
    });
    expect(result.code).toBe(exitCodes.invalidConfig);
    expect(result.stderr).toContain('‹ECCLIUM_HTTP_TOKENS_FILE›');
    expect(result.stderr).not.toContain('ECCLIUM_CHURCHTOOLS_URL');
  });

  it('turns a failure of the command into the internal error', async () => {
    const result = await runAsync(
      ['token', 'list'],
      { ECCLIUM_HTTP_TOKENS_FILE: '/path/to/http-tokens.yaml' },
      {
        token: {
          clock: {
            now: () => {
              throw new TypeError(plain());
            },
          },
        },
      },
    );
    expect(result.code).toBe(exitCodes.internal);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${internalErrorText}\n`);
  });

  it('lists the token commands in the help', () => {
    const lines = capture(['--help'], {}).stdout.split('\n');
    for (const command of [
      'create <Name>',
      'rotate <Name>',
      'revoke <Name>',
      'list',
    ]) {
      expect(lines.some((line) => line.startsWith(`  token ${command} `))).toBe(
        true,
      );
    }
    expect(usageLine).toContain('| ecclium token list');
    expect(helpLines).toContain(
      '    --write             mit dem Scope ‹write› für Schreib-Tools, sonst nur ‹read›',
    );
  });
});

describe('ecclium health in the command line', () => {
  // The check asks a server or reads a file, so run gives a promise for
  // it; its own tests stand in health/health.test.ts.
  const runAsync = async (
    args: readonly string[],
    environment: Environment,
    options: RunOptions = {},
  ) => {
    const taken = new Map<number, number[]>();
    const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
      const bytes = taken.get(fd) ?? [];
      bytes.push(...buffer.subarray(offset, offset + length));
      taken.set(fd, bytes);
      return length;
    };
    const code = await run(args, environment, [], { ...options, writeSync });
    const text = (fd: number): string =>
      decoder.decode(new Uint8Array(taken.get(fd) ?? []));
    return { code, stdout: text(1), stderr: text(2) };
  };

  it.each([
    [['health'], 'command'],
    [['health', 'stdio'], 'command'],
    [['health', 'http', 'extra'], 'command'],
    [['health', 'runner', '--runner'], 'option'],
    [['health', 'http', '--show-values'], 'option'],
  ] as const)('refuses %j with 64', (args, problem) => {
    const result = capture(args, {});
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${usageProblemTexts[problem]}\n${usageLine}\n`);
  });

  it('hands http to the check of the server, with its own configuration', async () => {
    const asked: unknown[] = [];
    const result = await runAsync(
      ['health', 'http'],
      { ECCLIUM_HTTP_PORT: '9000', ECCLIUM_CHURCHTOOLS_URL: 'not an address' },
      {
        health: {
          probe: (options) => {
            asked.push(options);
            return Promise.resolve({ healthy: true });
          },
        },
      },
    );
    expect(result).toEqual({
      code: exitCodes.ok,
      stdout: `${healthTexts.http_healthy}\n`,
      stderr: '',
    });
    expect(asked).toEqual([
      { address: '127.0.0.1', port: 9000, host: '127.0.0.1:9000' },
    ]);
  });

  it('hands runner to the check of the metrics file', async () => {
    const result = await runAsync(['health', 'runner'], {});
    expect(result).toEqual({
      code: exitCodes.invalidConfig,
      stdout: '',
      stderr: `${healthTexts.runner_unset}\n`,
    });
  });

  it('turns a failure of the check into the internal error', async () => {
    const result = await runAsync(
      ['health', 'http'],
      {},
      {
        health: {
          probe: () => Promise.reject(new TypeError(plain())),
        },
      },
    );
    expect(result).toEqual({
      code: exitCodes.internal,
      stdout: '',
      stderr: `${internalErrorText}\n`,
    });
  });

  it('lists the health commands in the help', () => {
    const lines = capture(['--help'], {}).stdout.split('\n');
    for (const target of ['http', 'runner']) {
      expect(lines.some((line) => line.startsWith(`  health ${target} `))).toBe(
        true,
      );
      expect(usageLine).toContain(`| ecclium health ${target} |`);
    }
  });
});

describe('faults the one-shot commands do not catch', () => {
  // A throw in a timer or a rejection nobody awaits would reach Node.js,
  // which prints message and stack. The long commands have handlers of
  // their own; every other command gets this one (ADR 0054).
  const watch = () => {
    const listeners: ((
      kind: 'exception' | 'rejection',
      value: unknown,
    ) => void)[] = [];
    const exits: number[] = [];
    let removed = 0;
    const faults: NonNullable<RunOptions['faults']> = {
      onFault: (listener) => {
        listeners.push(listener);
        return () => {
          removed += 1;
        };
      },
      exit: (code) => {
        exits.push(code);
      },
    };
    return { faults, listeners, exits, removed: () => removed };
  };

  it('writes one fixed line and ends with 70 while a command runs', async () => {
    const seen = watch();
    const canary = makeCanary('token');
    const taken = new Map<number, number[]>();
    const writeSync: WriteSyncFn = (fd, buffer, offset, length) => {
      const bytes = taken.get(fd) ?? [];
      bytes.push(...buffer.subarray(offset, offset + length));
      taken.set(fd, bytes);
      return length;
    };
    // The probe holds the command open until the fault has come.
    let answer: (value: { healthy: true }) => void = () => undefined;
    let asked: () => void = () => undefined;
    const probing = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const pending = run(['health', 'http'], {}, [], {
      writeSync,
      faults: seen.faults,
      health: {
        probe: () =>
          new Promise((resolve) => {
            answer = resolve;
            asked();
          }),
      },
    });
    await probing;
    expect(seen.listeners).toHaveLength(1);
    seen.listeners[0]?.('exception', new Error(canary.value));
    expect(seen.exits).toEqual([exitCodes.internal]);
    const stderr = decoder.decode(new Uint8Array(taken.get(2) ?? []));
    expect(stderr).toBe(`${internalErrorText}\n`);
    expect(stderr).not.toContain(canary.value);
    expect(seen.removed()).toBe(0);
    answer({ healthy: true });
    await pending;
    expect(seen.removed()).toBe(1);
  });

  it('removes the handler when a command ends at once', () => {
    const seen = watch();
    expect(
      run(['--version'], {}, [], { faults: seen.faults, writeSync: () => 0 }),
    ).toBe(exitCodes.ok);
    expect(seen.listeners).toHaveLength(1);
    expect(seen.removed()).toBe(1);
  });

  // Without a configuration none of them gets far; the choice of the
  // handler goes by the parsed command, so an option before it counts.
  it('leaves the long commands to their own handlers', async () => {
    for (const args of [
      ['run-once', '--due'],
      ['--preview', 'run-once', 'routine-1'],
      ['runner'],
      ['serve-http'],
    ]) {
      const seen = watch();
      const code = run(args, {}, [], {
        faults: seen.faults,
        writeSync: () => 0,
      });
      expect(seen.listeners, args.join(' ')).toEqual([]);
      expect(await code, args.join(' ')).toBe(exitCodes.invalidConfig);
    }
  });

  it('handles a wrong call of a long command like any short one', () => {
    const seen = watch();
    expect(
      run(['run-once'], {}, [], { faults: seen.faults, writeSync: () => 0 }),
    ).toBe(exitCodes.usage);
    expect(seen.listeners).toHaveLength(1);
    expect(seen.removed()).toBe(1);
  });
});
