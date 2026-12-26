/**
 * `ecclium init` (ADR 0080): sets up the bundle of the self-hosting in its
 * folder (ADR 0078). It asks for the address of ChurchTools, the time
 * zone, the toolsets, the tokens of the server and of the runner, whom to
 * ask about written pages, the model of the routines and an optional
 * sign-in service, checks every answer with the loader of the
 * configuration and reads the rights of both accounts with `ct_whoami`.
 * Then it writes `server.env`, `runner.env`, `config/`, the list of the
 * targets for Squid, the keys and the tokens.
 *
 * What it never does: overwrite a file, write before every answer fits, or
 * show an answer, a token or a key. The tokens and the key wait in a
 * folder of its own in the temporary folder, which it removes at the end,
 * on Ctrl-C and on SIGTERM and SIGHUP. Before writing it loads the
 * configuration of the server over HTTP and of the runner from the files
 * it would write, with the variables of `docker-compose.yml`, so that what
 * it writes lets both start. The server only reads; writing stays a step
 * of its own. The file of the bearer tokens starts empty, so that no token
 * goes to the terminal; `ecclium token create` adds the first one.
 *
 * Its two reads of ChurchTools leave lines in an audit of its own in
 * `init-state/` of the bundle (ADR 0028). It reads `.env` never: the name
 * of the server and the port come as `--public-name` and `--http-port`,
 * which the service `init` of the bundle sets from `.env`.
 *
 * Exit codes: 0 when written; 64 for a missing or invalid name or port;
 * 65 for an answer that does not fit without a terminal to ask again, an
 * input that ended early, or a configuration that would not start; 69
 * when ChurchTools does not answer; 73 when a file of the bundle exists;
 * 74 when writing failed; 77 when `init-state` cannot be created; 78 for
 * an environment of its own the loader refuses; 129, 130 and 143 after a
 * signal or Ctrl-C.
 *
 * @packageDocumentation
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  checkProviders,
  type ConfigResult,
  type ConfigSources,
  type EccliumConfig,
  isSwissOrEeaCountry,
  loadConfig,
  type ProviderSettings,
  readProviderKey,
  serializeBearerTokens,
  type Transport,
} from '@ecclium/mcp-churchtools-core';
import type {
  HttpTransport,
  HttpTransportOptions,
} from '@ecclium/mcp-churchtools-core/http';

import type { RightsRead } from '../doctor/accounts.js';
import {
  judgeServerRights,
  readAccountRights,
} from '../doctor/server-rights.js';
import { serverRightsSection } from '../doctor/texts.js';
import { egressTargetsOf, renderEgressAcl } from '../egress/acl.js';
import { type ExitCode, exitCodes } from '../exit-codes.js';
import { problemText, warningText } from '../messages/index.js';
import type { Output } from '../output/index.js';
import { type Reading, withReading } from '../policy/names.js';
import {
  processRunnerHost,
  type RunnerHost,
  runnerSignals,
} from '../runner/host.js';
import type { WriteSyncFn } from '../send.js';
import {
  type BundleFileSystem,
  bundleFilesOf,
  type BundleValues,
  existingFilesOf,
  modelKeyPath,
  policyText,
  runnerEnvText,
  serverEnvText,
  writeBundle,
} from './files.js';
import { createPrompter, type Prompter, type PromptStream } from './input.js';
import {
  answerTexts,
  introLines,
  questionTexts,
  runnerRightsFailedText,
  runnerRightsLines,
  runnerRightsUnknownText,
  runnerTokenTexts,
  stopTexts,
  summaryLines,
} from './texts.js';

/** What `ecclium init` takes. */
export interface InitOptions {
  /** The environment; its variables `ECCLIUM_*` do not count. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The options Node.js was started with, for the check of TLS. */
  readonly execArgv: readonly string[];
  readonly output: Output;
  /** The name of the server, from `--public-name`. */
  readonly publicName: string | undefined;
  /** The port on the machine, from `--http-port`; 8765 when absent. */
  readonly httpPort: string | undefined;
  /** The folder of the bundle; the working folder when absent. */
  readonly folder?: string | undefined;
  /** Replaces stdin, for tests. */
  readonly input?: PromptStream | undefined;
  /** Replaces the file functions of the bundle, for tests. */
  readonly files?: BundleFileSystem | undefined;
  /** Replaces the loader of the configuration, for tests. */
  readonly load?: ((sources: ConfigSources) => ConfigResult) | undefined;
  /** Replaces the factory of the transport, for tests. */
  readonly createTransport?:
    ((options: HttpTransportOptions) => HttpTransport) | undefined;
  /** Replaces the source of the keys, for tests. */
  readonly random?: ((size: number) => Uint8Array) | undefined;
  /** Replaces the process for its signals, for tests. */
  readonly host?: RunnerHost | undefined;
  /** Replaces `writeSync` of the log lines of the audit, for tests. */
  readonly writeSync?: WriteSyncFn | undefined;
}

/** Where the files of one container are, for {@link serverVariables} and {@link runnerVariables}. */
export interface Mounts {
  /** The folder of its secrets, `/run/secrets` in the container. */
  readonly secrets: string;
  /** The folder `config`, `/config` in the container. */
  readonly config: string;
  /** The folder of state, `/data` in the container. */
  readonly state: string;
  /** The folder of the day keys, `/keys` in the container. */
  readonly keys: string;
}

/** The paths in the containers of the bundle. */
export const containerMounts: Mounts = Object.freeze({
  secrets: '/run/secrets',
  config: '/config',
  state: '/data',
  keys: '/keys',
});

/**
 * The variables `docker-compose.yml` sets for the server, which go before
 * those of `server.env`.
 *
 * @param at - Where the files are.
 * @param publicName - The name of the server.
 * @param httpPort - The port on the machine.
 * @returns The variables.
 * @example
 * ```ts
 * serverVariables(containerMounts, 'mcp.example.org', '8765');
 * ```
 */
export function serverVariables(
  at: Mounts,
  publicName: string,
  httpPort: string,
): Readonly<Record<string, string>> {
  return Object.freeze({
    ECCLIUM_CHURCHTOOLS_TOKEN_FILE: join(at.secrets, 'ct_token_server'),
    ECCLIUM_HTTP_TOKENS_FILE: join(at.secrets, 'http-tokens.yaml'),
    ECCLIUM_MARKER_KEY_FILE: join(at.secrets, 'server_mac_key'),
    ECCLIUM_STATE_DIR: at.state,
    ECCLIUM_KEYS_DIR: at.keys,
    ECCLIUM_KILL_SWITCH_DIR: join(at.config, 'stop'),
    ECCLIUM_POLICY_FILE: join(at.config, 'policy.yaml'),
    ECCLIUM_HTTP_ADDRESS: '0.0.0.0',
    ECCLIUM_HTTP_PORT: '8765',
    ECCLIUM_ALLOWED_HOSTS: `${publicName},127.0.0.1:${httpPort}`,
    ECCLIUM_TRUSTED_PROXIES: '192.0.2.2',
    ECCLIUM_HTTP_METRICS_PORT: '9464',
    ECCLIUM_HTTP_METRICS_ADDRESS: '0.0.0.0',
    ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS: 'server:9464',
  });
}

/**
 * The variables `docker-compose.yml` sets for the runner, which go before
 * those of `runner.env` (ADR 0036).
 *
 * @param at - Where the files are.
 * @returns The variables.
 * @example
 * ```ts
 * runnerVariables(containerMounts);
 * ```
 */
export function runnerVariables(at: Mounts): Readonly<Record<string, string>> {
  return Object.freeze({
    ECCLIUM_STATE_DIR: at.state,
    ECCLIUM_KEYS_DIR: at.keys,
    ECCLIUM_KILL_SWITCH_DIR: join(at.config, 'stop'),
    ECCLIUM_POLICY_FILE: join(at.config, 'policy.yaml'),
    ECCLIUM_PROVIDERS_FILE: join(at.config, 'providers.yaml'),
    ECCLIUM_ROUTINES_DIR: join(at.config, 'routines'),
    ECCLIUM_RUNNER_TOKENS_DIR: at.secrets,
    ECCLIUM_PSEUDONYM_KEY_FILE: join(at.secrets, 'pseudonym_key'),
    ECCLIUM_MARKER_KEY_FILE: join(at.secrets, 'runner_mac_key'),
    ECCLIUM_DRAFTS_DIR: join(at.state, 'output'),
    ECCLIUM_RUNNER_METRICS_FILE: join(at.state, 'metrics', 'runner.prom'),
    ECCLIUM_EGRESS_PROXY: 'http://egress:3128',
  });
}

/**
 * The variables of an env file as Docker Compose reads those of
 * `ecclium init`: one `NAME=value` per line, comments and empty lines
 * aside.
 *
 * @param text - The text of the file.
 * @returns The variables.
 * @example
 * ```ts
 * envFileVariables('# x\nA=1\n'); // { A: '1' }
 * ```
 */
export function envFileVariables(
  text: string,
): Readonly<Record<string, string>> {
  return Object.freeze(
    Object.fromEntries(
      text
        .split('\n')
        .filter((line) => line !== '' && !line.startsWith('#'))
        .map((line) => {
          const at = line.indexOf('=');
          return [line.slice(0, at), line.slice(at + 1)];
        }),
    ),
  );
}

// Every variable init or docker-compose.yml sets. A problem of one that
// is not set yet waits for its question.
const knownVariables: readonly string[] = Object.freeze([
  ...Object.keys(serverVariables(containerMounts, 'a.b', '1')),
  ...Object.keys(runnerVariables(containerMounts)),
  'ECCLIUM_CHURCHTOOLS_URL',
  'ECCLIUM_CHURCHTOOLS_TOKEN',
  'ECCLIUM_TIME_ZONE',
  'ECCLIUM_TOOLSETS',
  'ECCLIUM_READ_ONLY',
  'ECCLIUM_REDACTION',
  'ECCLIUM_ASSIGNMENT_NAMES',
  'ECCLIUM_ABSENCE_DETAILS',
  'ECCLIUM_OAUTH_ISSUER',
  'ECCLIUM_OAUTH_RESOURCE',
]);

// A name as Caddy and ECCLIUM_ALLOWED_HOSTS take it: lower case, labels
// of letters, digits and hyphens, with a dot, and no number at the end.
const namePattern =
  /^(?=.{1,253}$)(?!.*\.[0-9]+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const portPattern = /^[1-9][0-9]{0,4}$/;
const vendorPattern = /^[a-z][a-z0-9-]{0,31}$/;

// A provider that passes the check, so that a field of an answer alone
// decides whether one with it passes.
const sampleProvider = Object.freeze({
  alias: 'default',
  vendor: 'example',
  model: 'example-model',
  hostingCountry: 'CH',
  endpoint: 'https://model.example.org/v1/chat/completions',
  structuredOutput: false,
  apiKeyFile: modelKeyPath,
});

const providersOf = (fields: Readonly<Record<string, unknown>>) =>
  checkProviders({
    schema: 'providers.v1',
    providers: [{ ...sampleProvider, ...fields }],
  });

// Whether an https address uses the port 443, the only one the template
// of Squid lets through outside the local network.
const defaultPort = (address: string): boolean =>
  URL.canParse(address) && new URL(address).port === '';

// The second label from the right of the host of an address, as the
// suggested short name of the vendor.
const vendorOf = (endpoint: string): string | undefined => {
  const labels = new URL(endpoint).hostname.split('.');
  const label = labels.at(-2);
  return label !== undefined && vendorPattern.test(label) ? label : undefined;
};

const codeOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && Object.hasOwn(error, 'code')
    ? (error as { readonly code: unknown }).code
    : undefined;

// Ends the questions with an exit code, after its texts on stderr.
class Stop extends Error {
  readonly code: ExitCode;
  readonly texts: readonly string[];
  constructor(code: ExitCode, texts: readonly string[]) {
    super('ecclium init stopped.');
    this.code = code;
    this.texts = texts;
  }
}

type Verdict<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly texts: readonly string[] };

const fits = <T>(value: T): Verdict<T> => ({ ok: true, value });
const wrong = (...texts: string[]): Verdict<never> => ({ ok: false, texts });

type Read = Exclude<RightsRead, { readonly kind: 'account' }>;

/**
 * Runs `ecclium init`.
 *
 * @param options - Environment, name and port, output and replacements
 *   for tests.
 * @returns The exit code.
 * @throws {TypeError} Only for an internal error, which the command line
 *   turns into 70.
 * @example
 * ```ts
 * const code = await runInit({ environment, execArgv, output, publicName: 'mcp.example.org', httpPort: '8765' });
 * ```
 */
export async function runInit(options: InitOptions): Promise<ExitCode> {
  const { output, publicName } = options;
  // Checked before any text could name them, which none does.
  if (publicName === undefined || !namePattern.test(publicName)) {
    output.stderr(stopTexts.publicName);
    return exitCodes.usage;
  }
  const httpPort = options.httpPort ?? '8765';
  if (!portPattern.test(httpPort) || Number(httpPort) > 65_535) {
    output.stderr(stopTexts.httpPort);
    return exitCodes.usage;
  }
  const folder = options.folder ?? process.cwd();
  const existing = existingFilesOf(folder, options.files);
  if (existing.length > 0) {
    output.stderr(stopTexts.exists(existing));
    return exitCodes.cantCreate;
  }
  const stateDir = join(folder, 'init-state');
  try {
    mkdirSync(stateDir, { mode: 0o700 });
  } catch (error) {
    const code = codeOf(error);
    // A folder from an earlier run stays; the loader checks its owner and
    // rights.
    if (code !== 'EEXIST') {
      const refused = code === 'EACCES' || code === 'EPERM' || code === 'EROFS';
      output.stderr(
        refused ? stopTexts.stateFolder : stopTexts.stateFolderFailed,
      );
      return refused ? exitCodes.noPermission : exitCodes.ioError;
    }
  }

  const temp = mkdtempSync(join(tmpdir(), 'ecclium-init-'));
  const input = options.input ?? process.stdin;
  const host = options.host ?? processRunnerHost();
  const removeTemp = (): void => {
    rmSync(temp, { recursive: true, force: true });
  };
  // The closing lines of the audit of both reads, for audit verify, once
  // after the dialog and before the text of a stop (ADR 0080).
  let held: (() => void) | undefined;
  const holdClosing = (show: () => void): void => {
    held = show;
  };
  const showClosing = (): void => {
    held?.();
    held = undefined;
  };
  // process.exit skips every finally: the handler cleans up itself.
  const removers = runnerSignals.map(({ signal, code }) =>
    host.onSignal(signal, () => {
      input.setRawMode?.(false);
      removeTemp();
      showClosing();
      output.stderr(stopTexts.cancelled);
      host.exit(code);
    }),
  );
  const prompter = createPrompter(input, () => output.stderr(''));
  try {
    return await ask({
      ...options,
      publicName,
      httpPort,
      folder,
      stateDir,
      temp,
      prompter,
      holdClosing,
    });
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    showClosing();
    for (const text of error.texts) output.stderr(text);
    return error.code;
  } finally {
    showClosing();
    prompter.close();
    for (const remove of removers) remove();
    removeTemp();
  }
}

// The questions, the reads, the check and the writing.
async function ask(
  options: InitOptions & {
    readonly publicName: string;
    readonly httpPort: string;
    readonly folder: string;
    readonly stateDir: string;
    readonly temp: string;
    readonly prompter: Prompter;
    readonly holdClosing: (show: () => void) => void;
  },
): Promise<ExitCode> {
  const { output, prompter, temp, publicName, httpPort } = options;
  const load = options.load ?? loadConfig;
  const random = options.random ?? randomBytes;
  // The environment of the process without its own settings, so that the
  // loader still sees NODE_OPTIONS and the variables of TLS.
  const base = Object.fromEntries(
    Object.entries(options.environment).filter(
      ([name]) => !name.startsWith('ECCLIUM_'),
    ),
  );

  const read = async (question: string, secret = false): Promise<string> => {
    output.stderr(question);
    const answer = await prompter.read(secret);
    if (answer.kind === 'cancel') {
      throw new Stop(exitCodes.interrupted, [stopTexts.cancelled]);
    }
    if (answer.kind === 'end') {
      throw new Stop(exitCodes.dataError, [stopTexts.ended]);
    }
    return secret ? answer.text : answer.text.trim();
  };
  // Asks until an answer fits; without a terminal only once.
  const until = async <T>(attempt: () => Promise<Verdict<T>>): Promise<T> => {
    for (;;) {
      const verdict = await attempt();
      if (verdict.ok) return verdict.value;
      for (const text of verdict.texts) output.stderr(text);
      if (!prompter.terminal) {
        throw new Stop(exitCodes.dataError, [stopTexts.noTerminal]);
      }
    }
  };
  // Loads with the variables so far. A problem of the variables the
  // question checks makes the answer wrong; one of a variable not set yet
  // waits; any other stops, such as an option of TLS of the process.
  const check = (
    transport: Transport,
    variables: Readonly<Record<string, string>>,
    checking: readonly string[],
  ): Verdict<ConfigResult> => {
    const loaded = load({
      environment: { ...base, ...variables },
      transport,
      execArgv: options.execArgv,
    });
    const own: string[] = [];
    const other: string[] = [];
    for (const problem of loaded.report.problems) {
      const name = problem.variable;
      if (name !== undefined && checking.includes(name)) {
        own.push(problemText(problem));
      } else if (
        name === undefined ||
        !knownVariables.includes(name) ||
        Object.hasOwn(variables, name)
      ) {
        other.push(problemText(problem));
      }
    }
    if (other.length > 0) {
      throw new Stop(exitCodes.invalidConfig, [
        ...other,
        stopTexts.environment,
      ]);
    }
    return own.length > 0 ? { ok: false, texts: own } : fits(loaded);
  };
  const writeSecret = (path: string, text: string): void => {
    rmSync(path, { force: true });
    writeFileSync(path, `${text}\n`, { mode: 0o600, flag: 'wx' });
  };

  for (const line of introLines) output.stderr(line);
  const stdio: Record<string, string> = {
    ECCLIUM_READ_ONLY: 'true',
    ECCLIUM_REDACTION: 'standard',
    ECCLIUM_STATE_DIR: options.stateDir,
  };

  const churchtoolsUrl = await until(async () => {
    const text = await read(questionTexts.churchtoolsUrl);
    if (text === '') return wrong(answerTexts.empty);
    const name = 'ECCLIUM_CHURCHTOOLS_URL';
    const checked = check('stdio', { ...stdio, [name]: text }, [name]);
    if (!checked.ok) return checked;
    return defaultPort(text) ? fits(text) : wrong(answerTexts.port);
  });
  stdio.ECCLIUM_CHURCHTOOLS_URL = churchtoolsUrl;

  const timeZone = await until(async () => {
    const text = (await read(questionTexts.timeZone)) || 'Europe/Zurich';
    const name = 'ECCLIUM_TIME_ZONE';
    const checked = check('stdio', { ...stdio, [name]: text }, [name]);
    return checked.ok ? fits(text) : checked;
  });
  stdio.ECCLIUM_TIME_ZONE = timeZone;

  const toolsets = await until(async () => {
    const text = await read(questionTexts.toolsets);
    const name = 'ECCLIUM_TOOLSETS';
    const checked = check('stdio', { ...stdio, [name]: text }, [name]);
    if (!checked.ok) return checked;
    // The warnings of toolsets that read persons or open the escape hatch.
    for (const code of checked.value.report.warnings) {
      if (code.endsWith('_toolset_enabled')) output.stderr(warningText(code));
    }
    return fits(text);
  });
  stdio.ECCLIUM_TOOLSETS = toolsets;

  // A token, checked by the loader as a token file, with the configuration
  // over stdio that reads with it.
  const readToken = (question: string, path: string) =>
    until(async () => {
      const token = await read(question, true);
      if (token === '') return wrong(answerTexts.empty);
      writeSecret(path, token);
      const name = 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE';
      const checked = check('stdio', { ...stdio, [name]: path }, [name]);
      if (!checked.ok) return wrong(answerTexts.token);
      if (!checked.value.ok) {
        throw new TypeError('The configuration over stdio is incomplete.');
      }
      return fits({ token, config: checked.value.config });
    });
  // Reads the rights; asks again for a token ChurchTools refuses.
  const readRights = async (
    question: string,
    path: string,
    reading: Reading,
    first?: { readonly token: string; readonly config: EccliumConfig },
  ) => {
    let account = first ?? (await readToken(question, path));
    for (;;) {
      const rights: Read = await readAccountRights({
        config: account.config,
        reading,
        createTransport: options.createTransport,
      });
      if (rights.kind === 'failed' && rights.code === 'network') {
        throw new Stop(exitCodes.unavailable, [stopTexts.unreachable]);
      }
      if (rights.kind !== 'failed' || rights.code !== 'auth') {
        return { ...account, rights };
      }
      output.stderr(answerTexts.refused);
      if (!prompter.terminal) {
        throw new Stop(exitCodes.dataError, [stopTexts.noTerminal]);
      }
      account = await readToken(question, path);
    }
  };

  const serverTokenFile = join(temp, 'ct_token_server');
  const runnerTokenFile = join(temp, 'ct_token_runner');
  const firstServer = await readToken(
    questionTexts.serverToken,
    serverTokenFile,
  );
  // One audit file for both reads, so that its closing lines come once,
  // at the end of the dialog.
  const accounts = await withReading(
    firstServer.config,
    options.stateDir,
    {
      output,
      writeSync: options.writeSync,
      holdClosing: options.holdClosing,
    },
    async (reading) => {
      const server = await readRights(
        questionTexts.serverToken,
        serverTokenFile,
        reading,
        firstServer,
      );
      const judged = serverRightsSection(
        judgeServerRights(server.config, server.rights),
      );
      for (const line of judged.lines) output.stderr(line);

      const runner = await readRights(
        questionTexts.runnerToken,
        runnerTokenFile,
        reading,
      );
      if (runner.token === server.token) {
        output.stderr(runnerTokenTexts.sameToken);
      } else if (
        server.rights.kind === 'read' &&
        runner.rights.kind === 'read' &&
        server.rights.personId !== undefined &&
        server.rights.personId === runner.rights.personId
      ) {
        output.stderr(runnerTokenTexts.samePerson);
      }
      const lines =
        runner.rights.kind === 'read'
          ? runnerRightsLines(runner.rights.granted)
          : runner.rights.kind === 'unknown'
            ? [runnerRightsUnknownText]
            : [runnerRightsFailedText(runner.rights.code)];
      for (const line of lines) output.stderr(line);
      return {
        ok: true as const,
        value: {
          serverToken: server.token,
          runnerToken: runner.token,
          churchtoolsOrigin: server.config.churchtoolsOrigin,
        },
      };
    },
  );
  // The text of an audit file that cannot be used is on stderr.
  if (!accounts.ok) return accounts.code;
  stdio.ECCLIUM_CHURCHTOOLS_TOKEN_FILE = serverTokenFile;

  const policyFile = join(temp, 'policy.yaml');
  const inquiriesTo = await until(async () => {
    const text = await read(questionTexts.inquiriesTo);
    if (text === '') return wrong(answerTexts.empty);
    writeSecret(policyFile, policyText({ inquiriesTo: text }).trimEnd());
    const name = 'ECCLIUM_POLICY_FILE';
    const checked = check('stdio', { ...stdio, [name]: policyFile }, [name]);
    return checked.ok ? fits(text) : wrong(answerTexts.inquiriesTo);
  });

  const provider = await askProvider(read, until);
  const modelKeyFile = join(temp, 'model_api_key');
  const modelKey = await until(async () => {
    const key = await read(questionTexts.modelKey, true);
    if (key === '') return wrong(answerTexts.empty);
    writeSecret(modelKeyFile, key);
    return readProviderKey(modelKeyFile, undefined, 'strict').ok
      ? fits(key)
      : wrong(answerTexts.modelKey);
  });

  // The address of the server the sign-in service names as audience.
  const oauthResource = `https://${publicName}/mcp`;
  const oauthIssuer = await until(async () => {
    const text = await read(questionTexts.oauthIssuer);
    if (text === '') return fits(undefined);
    const checking = ['ECCLIUM_OAUTH_ISSUER', 'ECCLIUM_OAUTH_RESOURCE'];
    const checked = check(
      'http',
      {
        ...stdio,
        ECCLIUM_ALLOWED_HOSTS: `${publicName},127.0.0.1:${httpPort}`,
        ECCLIUM_OAUTH_ISSUER: text,
        ECCLIUM_OAUTH_RESOURCE: oauthResource,
      },
      checking,
    );
    return checked.ok ? fits(text) : checked;
  });

  const values: BundleValues = {
    churchtoolsUrl,
    timeZone,
    toolsets,
    oauthIssuer,
    oauthResource: oauthIssuer === undefined ? undefined : oauthResource,
    inquiriesTo,
    provider: provider.fields,
  };
  const targets = egressTargetsOf({
    churchtoolsOrigin: accounts.value.churchtoolsOrigin,
    providers: [provider.settings],
    runnerPingOrigin: undefined,
    egressAllowLan: [],
  });
  if (!targets.ok) {
    throw new TypeError('A target has a port the questions refused.');
  }
  const hex = (): string => Buffer.from(random(32)).toString('hex');
  const bundle = bundleFilesOf(values, {
    serverToken: accounts.value.serverToken,
    runnerToken: accounts.value.runnerToken,
    modelKey,
    serverMacKey: hex(),
    runnerMacKey: hex(),
    pseudonymKey: hex(),
    httpTokens: serializeBearerTokens([]),
    egressAcl: `${renderEgressAcl(targets.targets).join('\n')}\n`,
  });

  // The check before writing: both start from the files as written, with
  // the variables of docker-compose.yml.
  const stage = join(temp, 'stage');
  mkdirSync(stage, { mode: 0o700 });
  if (!writeBundle(stage, bundle).ok) {
    throw new Stop(exitCodes.ioError, [stopTexts.writeFailed]);
  }
  const mountsOf = (role: 'server' | 'runner'): Mounts => {
    const at: Mounts = {
      secrets: join(stage, 'secrets', role),
      config: join(stage, 'config'),
      state: join(temp, `${role}-state`),
      keys: join(temp, `${role}-keys`),
    };
    for (const path of [
      at.state,
      at.keys,
      join(at.state, 'output'),
      join(at.state, 'metrics'),
    ]) {
      mkdirSync(path, { mode: 0o700 });
    }
    return at;
  };
  const gate: readonly [Transport, Readonly<Record<string, string>>][] = [
    [
      'http',
      {
        ...envFileVariables(serverEnvText(values)),
        ...serverVariables(mountsOf('server'), publicName, httpPort),
      },
    ],
    [
      'runner',
      {
        ...envFileVariables(runnerEnvText(values)),
        ...runnerVariables(mountsOf('runner')),
      },
    ],
  ];
  for (const [transport, variables] of gate) {
    const loaded = load({
      environment: { ...base, ...variables },
      transport,
      execArgv: options.execArgv,
    });
    if (!loaded.ok) {
      throw new Stop(exitCodes.dataError, [
        ...loaded.report.problems.map(problemText),
        stopTexts.gate,
      ]);
    }
  }

  // Exclusive writes; a file that appeared meanwhile stops it.
  const appeared = existingFilesOf(options.folder, options.files);
  if (appeared.length > 0) {
    throw new Stop(exitCodes.cantCreate, [stopTexts.exists(appeared)]);
  }
  const written = writeBundle(options.folder, bundle, options.files);
  if (!written.ok) {
    if (written.code === 'exists') {
      throw new Stop(exitCodes.cantCreate, [
        stopTexts.exists(existingFilesOf(options.folder, options.files)),
      ]);
    }
    throw new Stop(exitCodes.ioError, [
      written.code === 'left' ? stopTexts.writeLeft : stopTexts.writeFailed,
    ]);
  }
  for (const line of summaryLines({
    publicName,
    httpPort,
    oauth: oauthIssuer !== undefined,
  })) {
    output.stderr(line);
  }
  return exitCodes.ok;
}

// The questions about the model of the routines. Each answer is checked
// with the check of the file of the providers.
async function askProvider(
  read: (question: string) => Promise<string>,
  until: <T>(attempt: () => Promise<Verdict<T>>) => Promise<T>,
): Promise<{
  readonly fields: BundleValues['provider'];
  readonly settings: ProviderSettings;
}> {
  const passes = (fields: Readonly<Record<string, unknown>>): boolean =>
    providersOf(fields).ok;
  const endpoint = await until(async () => {
    const text = await read(questionTexts.endpoint);
    if (!passes({ endpoint: text })) return wrong(answerTexts.endpoint);
    return defaultPort(text) ? fits(text) : wrong(answerTexts.port);
  });
  const model = await until(async () => {
    const text = await read(questionTexts.model);
    return passes({ model: text }) ? fits(text) : wrong(answerTexts.model);
  });
  const suggested = vendorOf(endpoint);
  const vendor = await until(async () => {
    const text = (await read(questionTexts.vendor(suggested))) || suggested;
    return text !== undefined && passes({ vendor: text })
      ? fits(text)
      : wrong(answerTexts.vendor);
  });
  const hostingCountry = await until(async () => {
    const text = (await read(questionTexts.hostingCountry)).toUpperCase();
    const inside = isSwissOrEeaCountry(text);
    return passes({
      hostingCountry: text,
      ...(inside ? {} : { transferBasis: 'standard_contractual_clauses' }),
    })
      ? fits(text)
      : wrong(answerTexts.hostingCountry);
  });
  const transferBasis = isSwissOrEeaCountry(hostingCountry)
    ? undefined
    : await until(async () => {
        const text = await read(questionTexts.transferBasis);
        return passes({ hostingCountry, transferBasis: text })
          ? fits(text)
          : wrong(answerTexts.transferBasis);
      });
  const structuredOutput = await until(async () => {
    const text = (await read(questionTexts.structuredOutput)).toLowerCase();
    if (['', 'n', 'nein', 'no'].includes(text)) return fits(false);
    return ['j', 'ja', 'y', 'yes'].includes(text)
      ? fits(true)
      : wrong(answerTexts.yesNo);
  });
  const fields = {
    vendor,
    model,
    hostingCountry,
    endpoint,
    structuredOutput,
    transferBasis,
  };
  const checked = providersOf({
    vendor,
    model,
    hostingCountry,
    endpoint,
    structuredOutput,
    ...(transferBasis === undefined ? {} : { transferBasis }),
  });
  const settings = checked.ok ? checked.providers[0] : undefined;
  if (settings === undefined) {
    throw new TypeError('The answers about the model do not pass together.');
  }
  return { fields, settings };
}
