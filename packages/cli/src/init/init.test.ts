import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type ConfigSources, loadConfig } from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';
import {
  assertNoCanary,
  createChurchToolsDouble,
  doubleOrigin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, describe, expect, it } from 'vitest';

import { exitCodes } from '../exit-codes.js';
import { auditAnchorText } from '../messages/index.js';
import { run } from '../main.js';
import type { RunnerHost } from '../runner/host.js';
import { bundleFilePaths } from './files.js';
import { type InitOptions, runInit } from './init.js';
import type { PromptStream } from './input.js';
import {
  answerTexts,
  questionTexts,
  runnerTokenTexts,
  stopTexts,
} from './texts.js';

// `ecclium init` over a real temporary folder, the loader of the
// configuration and the double of ChurchTools for ct_whoami with each
// token. Both tokens and the key are canaries, so that one on stdout,
// stderr or in a log line would show. All data are made up.

const cleanup: string[] = [];
const open: { readonly close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(
    open.splice(0).map((double) => double.close().catch(() => undefined)),
  );
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const json = { headers: { 'content-type': 'application/json' } };

// stdin of the test: each resume gives the next chunk; after the last the
// input ends, unless it holds like a terminal nobody types into.
const inputOf = (
  chunks: readonly string[],
  options: { readonly terminal?: boolean; readonly hold?: boolean } = {},
) => {
  const queue = [...chunks];
  const rawModes: boolean[] = [];
  let onData: ((chunk: string) => void) | undefined;
  let onEnd: (() => void) | undefined;
  const on = (event: string, listener: (chunk: string) => void): void => {
    if (event === 'data') onData = listener;
    else onEnd = listener as () => void;
  };
  const stream: PromptStream = {
    isTTY: options.terminal === true,
    setRawMode:
      options.terminal === true
        ? (mode: boolean) => {
            rawModes.push(mode);
          }
        : undefined,
    setEncoding: () => undefined,
    on,
    off: () => {
      onData = undefined;
      onEnd = undefined;
    },
    resume: () => {
      setImmediate(() => {
        const next = queue.shift();
        if (next !== undefined) onData?.(next);
        else if (options.hold !== true) onEnd?.();
      });
    },
    pause: () => undefined,
  };
  return {
    stream,
    rawModes,
    end: () => {
      onEnd?.();
    },
  };
};

// The process for its signals.
const hostOf = () => {
  const listeners = new Map<string, () => void>();
  const exits: number[] = [];
  const host: RunnerHost = {
    onSignal: (signal, listener) => {
      listeners.set(signal, listener);
      return () => {
        listeners.delete(signal);
      };
    },
    onFault: () => () => undefined,
    exit: (code) => {
      exits.push(code);
    },
    wait: () => Promise.resolve(),
  };
  return { host, listeners, exits };
};

/** What a test sets up differently. */
interface SetupOptions {
  /** The person IDs of the two tokens, 7 and 8 by default. */
  readonly persons?: readonly [number, number];
  /** The status of whoami for the token of the server, 200 by default. */
  readonly serverStatus?: number;
  /** Whether ChurchTools does not answer at all. */
  readonly down?: boolean;
}

const setup = (options: SetupOptions = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'ecclium-init-test-'));
  cleanup.push(folder);
  const serverToken = makeCanary('token');
  const runnerToken = makeCanary('token');
  const modelKey = makeCanary('token');
  const [serverPerson, runnerPerson] = options.persons ?? [7, 8];
  const reads: string[] = [];
  const createTransport = (given: HttpTransportOptions): HttpTransport => {
    const double = createChurchToolsDouble({
      token: given.token,
      origin: given.origin,
      logger: given.logger,
    });
    open.push(double);
    for (const [token, person, status] of [
      [serverToken.value, serverPerson, options.serverStatus ?? 200],
      [runnerToken.value, runnerPerson, 200],
    ] as const) {
      const headers = { authorization: `Login ${token}` };
      const whoami = double.intercept({
        path: '/api/whoami?only_allow_authenticated=true',
        method: 'GET',
        headers,
      });
      if (options.down === true) {
        whoami.replyWithError(new Error('down')).persist();
        continue;
      }
      whoami
        .reply(() => {
          reads.push(token === serverToken.value ? 'server' : 'runner');
          return {
            statusCode: status,
            data: JSON.stringify({
              data: {
                id: person,
                guid: `00000000-0000-0000-0000-00000000000${String(person)}`,
                firstName: 'Max',
                lastName: 'Mustermann',
                email: 'max.mustermann@example.org',
              },
            }),
            responseOptions: json,
          };
        })
        .persist();
      double
        .intercept({ path: '/api/permissions/global', method: 'GET', headers })
        .reply(() => ({
          statusCode: 200,
          // The server offers only ct_whoami and needs no right; the
          // runner may read the wiki.
          data: JSON.stringify({
            data:
              token === serverToken.value ? {} : { churchwiki: { view: true } },
          }),
          responseOptions: json,
        }))
        .persist();
    }
    return double.transport;
  };

  // The answers in the order of the questions.
  const answers = (changes: Readonly<Record<string, string>> = {}) => {
    const all: Record<string, string> = {
      churchtoolsUrl: doubleOrigin,
      timeZone: '',
      toolsets: '',
      serverToken: serverToken.value,
      runnerToken: runnerToken.value,
      inquiriesTo: 'Sekretariat der Gemeinde',
      endpoint: 'https://api.example.org/v1/chat/completions',
      model: 'example-model-1',
      vendor: '',
      hostingCountry: 'ch',
      structuredOutput: '',
      modelKey: modelKey.value,
      oauthIssuer: '',
      ...changes,
    };
    return Object.values(all);
  };

  const init = async (
    chunks: readonly string[],
    call: Partial<InitOptions> & { readonly terminal?: boolean } = {},
  ) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const logs: string[] = [];
    const decoder = new TextDecoder();
    const input = inputOf(chunks, { terminal: call.terminal === true });
    const { host } = hostOf();
    const code = await runInit({
      environment: {},
      execArgv: [],
      output: {
        stdout: (line) => stdout.push(line) > 0,
        stderr: (line) => stderr.push(line) > 0,
      },
      publicName: 'mcp.example.org',
      httpPort: '8765',
      folder,
      input: input.stream,
      host,
      createTransport,
      writeSync: (_fd, buffer, offset, length) => {
        logs.push(decoder.decode(buffer.subarray(offset, offset + length)));
        return length;
      },
      ...call,
    });
    assertNoCanary(
      [stdout, stderr, logs],
      [serverToken, runnerToken, modelKey],
      'the output of ecclium init',
    );
    return { code, stdout, stderr, logs, rawModes: input.rawModes };
  };

  const file = (path: string): string =>
    readFileSync(join(folder, path), 'utf8');
  const written = (): readonly string[] =>
    bundleFilePaths.filter((path) => {
      try {
        lstatSync(join(folder, path));
        return true;
      } catch {
        return false;
      }
    });

  return {
    folder,
    init,
    answers,
    file,
    written,
    reads,
    serverToken,
    runnerToken,
    modelKey,
  };
};

// Every temporary folder of a run of init, by name.
const tempFolders = (): readonly string[] =>
  readdirSync(tmpdir()).filter(
    (name) => name.startsWith('ecclium-init-') && !name.includes('test'),
  );

describe('ecclium init', () => {
  it('writes the bundle from piped answers and keeps every secret off the output', async () => {
    const before = tempFolders();
    const { init, answers, file, written, reads, serverToken, runnerToken } =
      setup();
    const result = await init([`${answers().join('\n')}\n`]);
    expect(result.stderr.filter((line) => line.includes('Befund'))).toEqual([]);
    expect(result.stderr).toContain(
      '  Rechte: keine, die seine Tools nicht brauchen.',
    );
    expect(result.stderr).toContain(
      '  Rechte: ‹churchwiki› ‹view›. Welche davon seine Routinen brauchen, prüft ‹ecclium doctor --runner›.',
    );
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stdout).toEqual([]);
    // The copies of the audit lines stay in the audit file; its closing
    // lines come after the last text of the dialog.
    expect(result.stderr.at(-1)).toBe(auditAnchorText);
    expect(
      result.logs.map(
        (line) => (JSON.parse(line) as Record<string, unknown>)['event'],
      ),
    ).toEqual(['audit_file_closed', 'audit_chain_anchor']);
    expect(written()).toEqual(bundleFilePaths);
    expect(reads).toEqual(['server', 'runner']);

    expect(file('server.env')).toContain(
      `ECCLIUM_CHURCHTOOLS_URL=${doubleOrigin}\n`,
    );
    expect(file('server.env')).toContain('ECCLIUM_TIME_ZONE=Europe/Zurich\n');
    expect(file('server.env')).toContain('ECCLIUM_READ_ONLY=true\n');
    expect(file('server.env')).not.toContain('OAUTH');
    expect(file('secrets/server/ct_token_server')).toBe(
      `${serverToken.value}\n`,
    );
    expect(file('secrets/runner/ct_token_runner')).toBe(
      `${runnerToken.value}\n`,
    );
    expect(file('config/providers.yaml')).toContain('vendor: "example"');
    expect(file('config/providers.yaml')).toContain('hostingCountry: "CH"');
    expect(file('config/providers.yaml')).not.toContain('transferBasis');
    expect(file('secrets/server/http-tokens.yaml')).toContain('tokens: []');
    expect(file('egress/targets.conf')).toContain(
      'dstdomain -n example.church.tools',
    );
    expect(file('egress/targets.conf')).toContain(
      'dstdomain -n api.example.org',
    );
    for (const key of [
      'secrets/server/server_mac_key',
      'secrets/runner/runner_mac_key',
      'secrets/runner/pseudonym_key',
    ]) {
      expect(file(key)).toMatch(/^[0-9a-f]{64}\n$/);
    }
    expect(tempFolders()).toEqual(before);
  });

  it('writes secrets with 600 and the folder secrets with 700', async () => {
    const { init, answers, folder } = setup();
    expect((await init([`${answers().join('\n')}\n`])).code).toBe(exitCodes.ok);
    expect(lstatSync(join(folder, 'secrets')).mode & 0o777).toBe(0o700);
    expect(
      lstatSync(join(folder, 'secrets/runner/model_api_key')).mode & 0o777,
    ).toBe(0o600);
    expect(lstatSync(join(folder, 'server.env')).mode & 0o777).toBe(0o644);
    expect(lstatSync(join(folder, 'init-state')).mode & 0o777).toBe(0o700);
  });

  it('notes both reads in its own audit under init-state', async () => {
    const { init, answers, folder } = setup();
    expect((await init([`${answers().join('\n')}\n`])).code).toBe(exitCodes.ok);
    const audit = join(folder, 'init-state', 'audit');
    const lines = readdirSync(audit)
      .filter((name) => name.endsWith('.jsonl'))
      .flatMap((name) =>
        readFileSync(join(audit, name), 'utf8')
          .split('\n')
          .filter((line) => line !== ''),
      );
    expect(lines).toHaveLength(2);
  });

  it('stops with 73 before the first question when a file of the bundle exists', async () => {
    const { init, folder } = setup();
    writeFileSync(join(folder, 'server.env'), '# mine\n');
    const result = await init([]);
    expect(result.code).toBe(exitCodes.cantCreate);
    expect(result.stderr).toEqual([stopTexts.exists(['server.env'])]);
    expect(readFileSync(join(folder, 'server.env'), 'utf8')).toBe('# mine\n');
  });

  it('stops with 64 for a name that is not one and never repeats it', async () => {
    const { init } = setup();
    const result = await init([], { publicName: 'not a name' });
    expect(result.code).toBe(exitCodes.usage);
    expect(result.stderr).toEqual([stopTexts.publicName]);
    const port = await init([], { httpPort: '99999' });
    expect(port.code).toBe(exitCodes.usage);
    expect(port.stderr).toEqual([stopTexts.httpPort]);
  });

  it('asks once without a terminal and writes nothing for a wrong answer', async () => {
    const { init, answers, written } = setup();
    const result = await init([
      `${answers({ churchtoolsUrl: 'https://example.church.tools:8443' }).join('\n')}\n`,
    ]);
    expect(result.code).toBe(exitCodes.dataError);
    expect(result.stderr).toContain(answerTexts.port);
    expect(result.stderr.at(-1)).toBe(stopTexts.noTerminal);
    expect(written()).toEqual([]);
  });

  it('asks again on a terminal and reads secrets in raw mode', async () => {
    const { init, answers } = setup();
    const lines = answers();
    const chunks = [
      'https://example.church.tools:8443\n',
      ...lines.map((line, index) =>
        // The secrets end with the Enter of a terminal in raw mode.
        [3, 4, 11].includes(index) ? `${line}\r` : `${line}\n`,
      ),
    ];
    const result = await init(chunks, { terminal: true });
    expect(result.code).toBe(exitCodes.ok);
    expect(
      result.stderr.filter((line) => line === questionTexts.churchtoolsUrl),
    ).toHaveLength(2);
    expect(result.rawModes).toEqual([true, false, true, false, true, false]);
  });

  it('asks again for a token ChurchTools refuses, and stops without a terminal', async () => {
    const { init, answers, written } = setup({ serverStatus: 401 });
    const result = await init([`${answers().join('\n')}\n`]);
    expect(result.code).toBe(exitCodes.dataError);
    expect(result.stderr).toContain(answerTexts.refused);
    expect(written()).toEqual([]);
  });

  it('stops with 69 when ChurchTools does not answer', async () => {
    const { init, answers, written } = setup({ down: true });
    const result = await init([`${answers().join('\n')}\n`]);
    expect(result.code).toBe(exitCodes.unavailable);
    expect(result.stderr.at(-1)).toBe(stopTexts.unreachable);
    expect(written()).toEqual([]);
  });

  it('warns when both tokens belong to one account', async () => {
    const { init, answers } = setup({ persons: [7, 7] });
    const result = await init([`${answers().join('\n')}\n`]);
    expect(result.code).toBe(exitCodes.ok);
    expect(result.stderr).toContain(runnerTokenTexts.samePerson);
  });

  it('asks for the basis of a transfer outside Switzerland and the EEA', async () => {
    const { init, answers, file } = setup();
    const lines = answers({ hostingCountry: 'us' });
    // The basis follows the country.
    lines.splice(10, 0, 'standard_contractual_clauses');
    const result = await init([`${lines.join('\n')}\n`]);
    expect(result.code).toBe(exitCodes.ok);
    expect(file('config/providers.yaml')).toContain(
      'transferBasis: "standard_contractual_clauses"',
    );
  });

  it('writes the OAuth mode with the address of the server as audience', async () => {
    const { init, answers, file } = setup();
    const result = await init([
      `${answers({ oauthIssuer: 'https://auth.example.net/realms/gemeinde' }).join('\n')}\n`,
    ]);
    expect(result.code).toBe(exitCodes.ok);
    expect(file('server.env')).toContain(
      'ECCLIUM_OAUTH_ISSUER=https://auth.example.net/realms/gemeinde\n',
    );
    expect(file('server.env')).toContain(
      'ECCLIUM_OAUTH_RESOURCE=https://mcp.example.org/mcp\n',
    );
  });

  it('takes a wrong address of the sign-in service as a wrong answer', async () => {
    const { init, answers, written } = setup();
    for (const oauthIssuer of [
      'http://auth.example.net/realms/gemeinde',
      'https://auth.example.net/realms/$gemeinde',
    ]) {
      const result = await init([`${answers({ oauthIssuer }).join('\n')}\n`]);
      expect(result.code, oauthIssuer).toBe(exitCodes.dataError);
      expect(result.stderr.at(-1)).toBe(stopTexts.noTerminal);
      expect(written()).toEqual([]);
    }
  });

  it('writes nothing when the configuration of the runner would not start', async () => {
    const { init, answers, written } = setup();
    const result = await init([`${answers().join('\n')}\n`], {
      load: (sources: ConfigSources) =>
        loadConfig(
          sources.transport === 'runner'
            ? {
                ...sources,
                environment: {
                  ...sources.environment,
                  ECCLIUM_PROVIDERS_FILE: 'relative.yaml',
                },
              }
            : sources,
        ),
    });
    expect(result.code).toBe(exitCodes.dataError);
    expect(result.stderr.at(-1)).toBe(stopTexts.gate);
    expect(written()).toEqual([]);
  });

  it('removes its temporary folder on a signal', async () => {
    const before = tempFolders();
    const { folder } = setup();
    const input = inputOf([], { hold: true });
    const { host, listeners, exits } = hostOf();
    const stderr: string[] = [];
    const done = runInit({
      environment: {},
      execArgv: [],
      output: {
        stdout: () => true,
        stderr: (line) => stderr.push(line) > 0,
      },
      publicName: 'mcp.example.org',
      httpPort: undefined,
      folder,
      input: input.stream,
      host,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(tempFolders()).toHaveLength(before.length + 1);
    listeners.get('SIGTERM')?.();
    expect(exits).toEqual([exitCodes.terminated]);
    expect(tempFolders()).toEqual(before);
    input.end();
    expect(await done).toBe(exitCodes.dataError);
  });

  it('is a command of the command line', async () => {
    const stderr: string[] = [];
    const code = await run(['init'], {}, [], {
      writeSync: (fd, buffer, offset, length) => {
        if (fd === 2) {
          stderr.push(
            new TextDecoder().decode(buffer.subarray(offset, offset + length)),
          );
        }
        return length;
      },
    });
    expect(code).toBe(exitCodes.usage);
    expect(stderr.join('')).toContain('--public-name');
  });
});
