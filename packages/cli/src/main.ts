/**
 * The command line `ecclium` (ADR 0055), for every call but
 * `ecclium stdio`, which the executable hands to the start over stdio. It
 * takes over the environment, reads the arguments and runs the command:
 * `ecclium config check`, `ecclium audit verify` and `ecclium audit show`,
 * which read the audit files (ADR 0028), `ecclium policy init`
 * (ADR 0032), `ecclium undo` and `ecclium queue list`, `show`, `approve`
 * and `reject` (ADR 0029, ADR 0031), `ecclium run-once` with `--due`, a
 * routine or a routine and `--preview`, and the daemon `ecclium runner`
 * (ADR 0033, ADR 0034), `ecclium init egress` and `ecclium doctor`
 * (ADR 0035), `ecclium init`, which sets up the bundle of the self-hosting
 * (ADR 0080), `ecclium token create`, `rotate`, `revoke` and `list`
 * for the bearer tokens of the server over HTTP and `ecclium serve-http`,
 * the server over HTTP itself (ADR 0073, ADR 0074), and `ecclium health
 * http` and `ecclium health runner` for the healthcheck of the images
 * (ADR 0038). Wrong calls
 * get fixed German texts on stderr,
 * never an argument, and every exit code comes from `exit-codes.ts`.
 *
 * @packageDocumentation
 */
// parseArgs exists only in node:util, whose ES module makes fd 2
// non-blocking. This file is in the place utilModule, and the start over
// stdio never loads it (ADR 0054).
import { parseArgs } from 'node:util';
import { isProxy } from 'node:util/types';

import {
  type ConfigResult,
  type ConfigSources,
  type TokenFileSystem,
  tokenVariableName,
} from '@ecclium/mcp-churchtools-core';

import { showAudit } from './commands/audit-show.js';
import { verifyAudit } from './commands/audit-verify.js';
import { checkConfig } from './commands/config-check.js';
import { takeEnvironment } from './environment.js';
import { type ExitCode, exitCodes } from './exit-codes.js';
import {
  createOutput,
  helpLines,
  internalErrorText,
  type Output,
  usageLine,
  type UsageProblem,
  usageProblemTexts,
} from './output/index.js';
import type { DoctorOptions, DoctorTarget } from './doctor/options.js';
import type { HealthOptions } from './health/health.js';
import type { InitOptions } from './init/init.js';
import type { AdoptOptions } from './marker/adopt.js';
import type { PolicyInitOptions } from './policy/init.js';
import { policyInitCallProblem } from './policy/call.js';
import { policyInitCallTexts } from './policy/texts.js';
import type { WriteSyncFn } from './send.js';
import type { QueueOptions } from './queue/queue.js';
import type { RunnerDaemonOptions } from './runner/daemon.js';
import type { RunOnceOptions } from './runner/run-once.js';
import type { ServeHttpOptions } from './serve-http/serve.js';
import type { TokenOptions } from './token/token.js';
import type { UndoOptions } from './undo/undo.js';
import { version } from './version.js';

/** Replacements for tests. */
export interface RunOptions {
  /** Replaces `writeSync` from `node:fs`. */
  readonly writeSync?: WriteSyncFn;
  /** Replaces the file functions for the token file. */
  readonly tokenFiles?: TokenFileSystem;
  /** Replaces the loader. */
  readonly load?: (sources: ConfigSources) => ConfigResult;
  /** Replacements for `policy init`, such as the test double of ChurchTools. */
  readonly policyInit?: Pick<
    PolicyInitOptions,
    'load' | 'writeSync' | 'createTransport'
  >;
  /** Replacements for `undo`, such as the test double of ChurchTools. */
  readonly undo?: Pick<UndoOptions, 'load' | 'writeSync' | 'createTransport'>;
  /**
   * Replacements for `marker adopt`, such as the test double of
   * ChurchTools.
   */
  readonly marker?: Pick<
    AdoptOptions,
    'load' | 'writeSync' | 'createTransport' | 'clock'
  >;
  /** Replacements for `queue`, such as the test double of ChurchTools. */
  readonly queue?: Pick<
    QueueOptions,
    'load' | 'writeSync' | 'createTransport' | 'isTerminal'
  >;
  /** Replacements for `run-once`, such as the doubles of ChurchTools and a model. */
  readonly runOnce?: Omit<
    RunOnceOptions,
    'environment' | 'execArgv' | 'mode' | 'output'
  >;
  /** Replacements for `runner`, such as the doubles and the process. */
  readonly runner?: Omit<
    RunnerDaemonOptions,
    'environment' | 'execArgv' | 'output'
  >;
  /** Replacements for `doctor`, such as the checks and the double. */
  readonly doctor?: Omit<
    DoctorOptions,
    'environment' | 'execArgv' | 'output' | 'showValues' | 'target'
  >;
  /** Replacements for `token`, such as the clock and the file functions. */
  readonly token?: Pick<
    TokenOptions,
    'clock' | 'random' | 'readFiles' | 'writeFiles'
  >;
  /**
   * Replacements for `serve-http`, such as the binding, the process and
   * the double of ChurchTools.
   */
  readonly serveHttp?: Omit<
    ServeHttpOptions,
    'environment' | 'execArgv' | 'output'
  >;
  /** Replacements for `health`, such as the check and the files. */
  readonly health?: Pick<HealthOptions, 'probe' | 'files' | 'now'>;
  /** Replacements for `init`, such as stdin, the folder and the double. */
  readonly init?: Omit<
    InitOptions,
    'environment' | 'execArgv' | 'output' | 'publicName' | 'httpPort'
  >;
  /** Replaces the process for the handler of faults nothing caught. */
  readonly faults?: FaultHost;
}

/** The part of the process the handler of faults needs. */
export interface FaultHost {
  /**
   * Adds a listener for an exception or a rejection that nothing caught.
   *
   * @param listener - Gets which of the two it was and the value.
   * @returns A function that removes the listener again.
   */
  readonly onFault: (
    listener: (kind: 'exception' | 'rejection', value: unknown) => void,
  ) => () => void;
  /**
   * Ends the process at once.
   *
   * @param code - The exit code.
   */
  readonly exit: (code: ExitCode) => void;
}

// The process itself. Only properties are used: loading node:process
// would make fd 1 and fd 2 non-blocking (ADR 0054).
const processFaults: FaultHost = Object.freeze({
  onFault: (
    listener: (kind: 'exception' | 'rejection', value: unknown) => void,
  ) => {
    const exception = (error: unknown): void => {
      listener('exception', error);
    };
    const rejection = (reason: unknown): void => {
      listener('rejection', reason);
    };
    process.on('uncaughtException', exception);
    process.on('unhandledRejection', rejection);
    return () => {
      process.off('uncaughtException', exception);
      process.off('unhandledRejection', rejection);
    };
  },
  exit: (code: ExitCode) => {
    process.exit(code);
  },
});

// The kinds of call that install handlers of their own, with an event in
// the log: run-once, the runner and the server over HTTP. stdio never
// comes here (bin.ts).
const ownHandlers: readonly string[] = ['run', 'daemon', 'serve'];

// The kind of a call, from the parsed arguments, so that options before
// the command word count as well. A call that cannot be read has none.
const kindOf = (args: readonly string[]): string | undefined => {
  try {
    return readCall(args).kind;
  } catch {
    return undefined;
  }
};

/**
 * A command: its words, the options it takes besides the help, and
 * whether one argument follows its words, such as the ID of `undo`.
 */
interface Command {
  readonly words: readonly string[];
  readonly options: readonly string[];
  readonly argument: boolean;
}

const commands: readonly Command[] = Object.freeze(
  [
    { words: ['config', 'check'], options: ['show-values', 'runner', 'http'] },
    { words: ['audit', 'verify'], options: ['log', 'allow-unchained'] },
    {
      words: ['audit', 'show'],
      options: ['object', 'run', 'since', 'until'],
    },
    {
      words: ['policy', 'init'],
      options: ['interactive', 'routine', 'credential'],
    },
    // The list of targets for the template of Squid (ADR 0035).
    { words: ['init', 'egress'], options: [] },
    // The bundle of the self-hosting, with the name and port from .env
    // (ADR 0080).
    { words: ['init'], options: ['public-name', 'http-port'] },
    // The checks of the server over stdio, with --http of the server over
    // HTTP, with --runner of the runner and its outbound path (ADR 0080).
    { words: ['doctor'], options: ['show-values', 'http', 'runner'] },
    // With --runner the configuration of the runner, for a write of a run
    // (ADR 0036); with --server a write of the server that no line of the
    // audit names (ADR 0033).
    {
      words: ['undo'],
      options: ['overwrite', 'runner', 'server'],
      argument: true,
    },
    // Without the ID of a write only with --run, for every write of a run;
    // a run always takes the configuration of the runner.
    { words: ['undo'], options: ['run', 'overwrite'] },
    // Only with --run, and with --confirm to write what a preview showed.
    { words: ['marker', 'adopt'], options: ['run', 'confirm'] },
    // With --runner the configuration of the runner, for an entry of a run.
    { words: ['queue', 'list'], options: ['runner'] },
    { words: ['queue', 'show'], options: ['runner'], argument: true },
    // --confirm with the check value that queue show gave (ADR 0029).
    {
      words: ['queue', 'approve'],
      options: ['runner', 'confirm'],
      argument: true,
    },
    { words: ['queue', 'reject'], options: ['runner'], argument: true },
    // Without a routine only with --due, with one by hand or as a preview.
    { words: ['run-once'], options: ['due'] },
    { words: ['run-once'], options: ['preview'], argument: true },
    { words: ['runner'], options: [] },
    // The bearer tokens of the server over HTTP (ADR 0074).
    { words: ['token', 'create'], options: ['write', 'days'], argument: true },
    { words: ['token', 'rotate'], options: ['days'], argument: true },
    { words: ['token', 'revoke'], options: [], argument: true },
    { words: ['token', 'list'], options: [] },
    // The server over HTTP with static bearer tokens (ADR 0073, ADR 0074).
    { words: ['serve-http'], options: [] },
    // The checks behind the healthcheck of the images (ADR 0038).
    { words: ['health', 'http'], options: [] },
    { words: ['health', 'runner'], options: [] },
  ].map((entry) =>
    Object.freeze({
      words: Object.freeze(entry.words),
      options: Object.freeze(entry.options),
      argument: entry.argument === true,
    }),
  ),
);

const options = Object.freeze({
  'show-values': Object.freeze({ type: 'boolean' }),
  help: Object.freeze({ type: 'boolean', short: 'h' }),
  version: Object.freeze({ type: 'boolean' }),
  // Several logs, such as rotated ones (ADR 0028).
  log: Object.freeze({ type: 'string', multiple: true }),
  // Files from a version before the chain (ADR 0028).
  'allow-unchained': Object.freeze({ type: 'boolean' }),
  object: Object.freeze({ type: 'string' }),
  run: Object.freeze({ type: 'string' }),
  since: Object.freeze({ type: 'string' }),
  until: Object.freeze({ type: 'string' }),
  interactive: Object.freeze({ type: 'boolean' }),
  routine: Object.freeze({ type: 'string' }),
  credential: Object.freeze({ type: 'string' }),
  overwrite: Object.freeze({ type: 'boolean' }),
  confirm: Object.freeze({ type: 'string' }),
  runner: Object.freeze({ type: 'boolean' }),
  server: Object.freeze({ type: 'boolean' }),
  http: Object.freeze({ type: 'boolean' }),
  due: Object.freeze({ type: 'boolean' }),
  preview: Object.freeze({ type: 'boolean' }),
  write: Object.freeze({ type: 'boolean' }),
  days: Object.freeze({ type: 'string' }),
  'public-name': Object.freeze({ type: 'string' }),
  'http-port': Object.freeze({ type: 'string' }),
} as const);

// The only option that may stand more than once.
const repeatable: readonly string[] = Object.freeze(['log']);

type Call =
  | { readonly kind: 'wrong'; readonly problem: UsageProblem }
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | {
      readonly kind: 'check';
      readonly showValues: boolean;
      readonly runner: boolean;
      readonly http: boolean;
    }
  | {
      readonly kind: 'verify';
      readonly logs: readonly string[];
      readonly allowUnchained: boolean;
    }
  | {
      readonly kind: 'show';
      readonly object: string | undefined;
      readonly run: string | undefined;
      readonly since: string | undefined;
      readonly until: string | undefined;
    }
  | {
      readonly kind: 'init';
      readonly interactive: boolean;
      readonly routine: string | undefined;
      readonly credential: string | undefined;
    }
  | {
      readonly kind: 'undo';
      /** The ID of one write, or the ID of a run with `--run`. */
      readonly target:
        { readonly eventId: string } | { readonly runId: string };
      readonly overwrite: boolean;
      /** Whether `--runner` was given with the ID of one write. */
      readonly runner: boolean;
      /** Whether `--server` was given with the ID of one write. */
      readonly server: boolean;
    }
  | {
      readonly kind: 'adopt';
      readonly runId: string;
      readonly confirm: string | undefined;
    }
  | {
      readonly kind: 'queue';
      readonly action: 'list' | 'show' | 'approve' | 'reject';
      readonly queueId: string | undefined;
      /** Whether `--runner` was given. */
      readonly runner: boolean;
      /** The check value given with `--confirm`, only for `approve`. */
      readonly confirm?: string | undefined;
    }
  | { readonly kind: 'run'; readonly mode: RunOnceOptions['mode'] }
  | { readonly kind: 'daemon' }
  | { readonly kind: 'serve' }
  | { readonly kind: 'health'; readonly target: HealthOptions['kind'] }
  | { readonly kind: 'egress' }
  | {
      readonly kind: 'setup';
      /** As given; the command checks it before any text could name it. */
      readonly publicName: string | undefined;
      readonly httpPort: string | undefined;
    }
  | {
      readonly kind: 'doctor';
      readonly showValues: boolean;
      readonly target: DoctorTarget;
    }
  | {
      readonly kind: 'token';
      readonly action: TokenOptions['action'];
      /** The name as given; the command checks it and never repeats it. */
      readonly name: string | undefined;
      readonly write: boolean;
      readonly days: string | undefined;
    };

// The kind of a refused call, from the code of the error of parseArgs
// alone: its message repeats the argument, which can hold a token.
const problemOf = (error: unknown): UsageProblem | undefined => {
  if (typeof error !== 'object' || error === null || isProxy(error)) {
    return undefined;
  }
  const code: unknown = Object.getOwnPropertyDescriptor(error, 'code')?.value;
  switch (code) {
    case 'ERR_PARSE_ARGS_UNKNOWN_OPTION':
      return 'option';
    case 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE':
      return 'value';
    case 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL':
      return 'command';
    default:
      return undefined;
  }
};

const readCall = (args: readonly string[]): Call => {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options,
      allowPositionals: true,
      strict: true,
      tokens: true,
    });
  } catch (error) {
    const problem = problemOf(error);
    if (problem === undefined) throw error;
    return { kind: 'wrong', problem };
  }
  // parseArgs takes a repeated option and keeps the last one, so -hh and a
  // doubled flag would pass without this. Only the logs add up.
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name) && !repeatable.includes(token.name)) {
      return { kind: 'wrong', problem: 'repeated' };
    }
    seen.add(token.name);
  }
  const { positionals, values } = parsed;
  // The argument of a command is never compared with its words.
  const leads = (entry: Command): boolean =>
    positionals.length <= entry.words.length + (entry.argument ? 1 : 0) &&
    entry.words.every(
      (word, index) =>
        index >= positionals.length || word === positionals[index],
    );
  // The version stands alone, so that a script that reads it gets one
  // line and nothing else.
  if (values.version === true) {
    return positionals.length === 0 && seen.size === 1
      ? { kind: 'version' }
      : { kind: 'wrong', problem: 'option' };
  }
  if (values.help === true) {
    return commands.some(leads)
      ? { kind: 'help' }
      : { kind: 'wrong', problem: 'command' };
  }
  const chosen = commands.find(
    (entry) =>
      leads(entry) &&
      positionals.length === entry.words.length + (entry.argument ? 1 : 0),
  );
  if (chosen === undefined) return { kind: 'wrong', problem: 'command' };
  // An option of another command is refused like an unknown one.
  for (const name of seen) {
    if (!chosen.options.includes(name)) {
      return { kind: 'wrong', problem: 'option' };
    }
  }
  switch (chosen.words.join(' ')) {
    case 'audit verify':
      return {
        kind: 'verify',
        logs: values.log ?? [],
        allowUnchained: values['allow-unchained'] === true,
      };
    case 'audit show':
      return {
        kind: 'show',
        object: values.object,
        run: values.run,
        since: values.since,
        until: values.until,
      };
    case 'policy init':
      return {
        kind: 'init',
        interactive: values.interactive === true,
        routine: values.routine,
        credential: values.credential,
      };
    case 'undo': {
      const eventId = positionals[1];
      if (eventId !== undefined) {
        // A write of a run or one of the server, never both.
        if (values.runner === true && values.server === true) {
          return { kind: 'wrong', problem: 'option' };
        }
        return {
          kind: 'undo',
          target: { eventId },
          overwrite: values.overwrite === true,
          runner: values.runner === true,
          server: values.server === true,
        };
      }
      // Without the ID of a write, a run must be named.
      return values.run === undefined
        ? { kind: 'wrong', problem: 'command' }
        : {
            kind: 'undo',
            target: { runId: values.run },
            overwrite: values.overwrite === true,
            runner: false,
            server: false,
          };
    }
    case 'marker adopt':
      // The run must be named; the value of a preview is optional.
      return values.run === undefined
        ? { kind: 'wrong', problem: 'command' }
        : { kind: 'adopt', runId: values.run, confirm: values.confirm };
    case 'queue list':
      return {
        kind: 'queue',
        action: 'list',
        queueId: undefined,
        runner: values.runner === true,
      };
    case 'queue show':
      return {
        kind: 'queue',
        action: 'show',
        queueId: positionals[2],
        runner: values.runner === true,
      };
    case 'queue approve':
      return {
        kind: 'queue',
        action: 'approve',
        queueId: positionals[2],
        runner: values.runner === true,
        confirm: values.confirm,
      };
    case 'queue reject':
      return {
        kind: 'queue',
        action: 'reject',
        queueId: positionals[2],
        runner: values.runner === true,
      };
    case 'run-once': {
      const routineId = positionals[1];
      if (routineId !== undefined) {
        return {
          kind: 'run',
          mode: {
            kind: values.preview === true ? 'preview' : 'manual',
            routineId,
          },
        };
      }
      // Without a routine, a pass over the due ones must be asked for.
      return values.due === true
        ? { kind: 'run', mode: { kind: 'due' } }
        : { kind: 'wrong', problem: 'command' };
    }
    case 'runner':
      return { kind: 'daemon' };
    case 'serve-http':
      return { kind: 'serve' };
    case 'health http':
      return { kind: 'health', target: 'http' };
    case 'health runner':
      return { kind: 'health', target: 'runner' };
    case 'init egress':
      return { kind: 'egress' };
    case 'init':
      return {
        kind: 'setup',
        publicName: values['public-name'],
        httpPort: values['http-port'],
      };
    case 'doctor':
      // One kind of check, never two, as undo takes one write or one run.
      if (values.http === true && values.runner === true) {
        return { kind: 'wrong', problem: 'option' };
      }
      return {
        kind: 'doctor',
        showValues: values['show-values'] === true,
        target:
          values.runner === true
            ? 'runner'
            : values.http === true
              ? 'http'
              : 'stdio',
      };
    case 'token create':
    case 'token rotate':
    case 'token revoke':
    case 'token list':
      return {
        kind: 'token',
        action: chosen.words[1] as TokenOptions['action'],
        name: positionals[2],
        write: values.write === true,
        days: values.days,
      };
    default:
      // The configuration of one kind of start, as with doctor.
      if (values.http === true && values.runner === true) {
        return { kind: 'wrong', problem: 'option' };
      }
      return {
        kind: 'check',
        showValues: values['show-values'] === true,
        runner: values.runner === true,
        http: values.http === true,
      };
  }
};

/**
 * Runs the command line. It removes the token from the environment first,
 * so that child processes and other code no longer see it, and catches
 * everything: an internal error gives one fixed line on stderr and the
 * exit code 70, never a stack or a message.
 *
 * @param args - The arguments after the name of the program.
 * @param environment - The environment of the process, which loses the
 *   token.
 * @param execArgv - The options Node.js was started with, which the check
 *   of the configuration reads for the options of TLS.
 * @param runOptions - Replacements for tests.
 * @returns The exit code, or for `policy init`, `undo`, `queue`,
 *   `run-once`, `runner`, `init egress`, `init`, `doctor`, `token`,
 *   `serve-http` and `health`, a promise of it.
 * @example
 * ```ts
 * process.exitCode = await run(process.argv.slice(2), environment, process.execArgv);
 * ```
 */
export function run(
  args: readonly string[],
  environment: Record<string, string | undefined>,
  execArgv: readonly string[],
  runOptions: RunOptions = {},
): ExitCode | Promise<ExitCode> {
  if (ownHandlers.includes(kindOf(args) ?? '')) {
    return runCommand(args, environment, execArgv, runOptions);
  }
  // A throw in a timer or a rejection nobody awaits would reach Node.js,
  // which prints message and stack. As in the catch below, the value is
  // never looked at (ADR 0054).
  const host = runOptions.faults ?? processFaults;
  const remove = host.onFault(() => {
    try {
      createOutput(
        runOptions.writeSync === undefined
          ? {}
          : { writeSync: runOptions.writeSync },
      ).stderr(internalErrorText);
    } finally {
      host.exit(exitCodes.internal);
    }
  });
  // runCommand catches everything it throws itself.
  const result = runCommand(args, environment, execArgv, runOptions);
  if (!(result instanceof Promise)) {
    remove();
    return result;
  }
  return result.finally(remove);
}

// The command itself, see run.
function runCommand(
  args: readonly string[],
  environment: Record<string, string | undefined>,
  execArgv: readonly string[],
  runOptions: RunOptions,
): ExitCode | Promise<ExitCode> {
  let output: Output | undefined;
  try {
    output = createOutput(
      runOptions.writeSync === undefined
        ? {}
        : { writeSync: runOptions.writeSync },
    );
    const taken = takeEnvironment(environment, [tokenVariableName]);
    const call = readCall(args);
    switch (call.kind) {
      case 'wrong':
        output.stderr(usageProblemTexts[call.problem]);
        output.stderr(usageLine);
        return exitCodes.usage;
      case 'help':
        for (const line of helpLines) output.stdout(line);
        return exitCodes.ok;
      case 'version':
        output.stdout(version);
        return exitCodes.ok;
      case 'check': {
        if (call.runner) {
          // Loaded only for this check: it loads and prepares the routines.
          const out = output;
          return import('./runner/check.js')
            .then(({ checkRunnerConfig }) =>
              checkRunnerConfig({
                environment: taken,
                execArgv,
                showValues: call.showValues,
                output: out,
                ...(runOptions.load === undefined
                  ? {}
                  : { load: runOptions.load }),
              }),
            )
            .catch(() => {
              out.stderr(internalErrorText);
              return exitCodes.internal;
            });
        }
        return checkConfig({
          environment: taken,
          execArgv,
          showValues: call.showValues,
          output,
          tokenFiles: runOptions.tokenFiles,
          load: runOptions.load,
          transport: call.http ? 'http' : 'stdio',
        });
      }
      case 'verify':
        return verifyAudit({
          environment: taken,
          logs: call.logs,
          allowUnchained: call.allowUnchained,
          output,
        });
      case 'show':
        return showAudit({
          environment: taken,
          object: call.object,
          run: call.run,
          since: call.since,
          until: call.until,
          output,
        });
      case 'init': {
        // Checked before the import, so that a wrong call loads nothing.
        const problem = policyInitCallProblem(call);
        if (problem !== undefined) {
          output.stderr(policyInitCallTexts[problem]);
          if (!problem.endsWith('_invalid')) output.stderr(usageLine);
          return exitCodes.usage;
        }
        // Loaded only for this command: it builds the transport, whose
        // undici the other commands never need.
        const out = output;
        return import('./policy/init.js')
          .then(({ initPolicy }) =>
            initPolicy({
              environment: taken,
              execArgv,
              interactive: call.interactive,
              routine: call.routine,
              credential: call.credential,
              output: out,
              ...runOptions.policyInit,
            }),
          )
          .catch(() => {
            // As below: the thrown value is never looked at.
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'undo': {
        // Loaded only for this command, like `policy init`: it builds the
        // transport, and it writes.
        const out = output;
        return import('./undo/undo.js')
          .then(({ undoWrite }) =>
            undoWrite({
              environment: taken,
              execArgv,
              ...call.target,
              overwrite: call.overwrite,
              runner: call.runner,
              server: call.server,
              output: out,
              ...runOptions.undo,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'adopt': {
        // Loaded only for this command, like `undo`: it builds the
        // transport, and it writes.
        const out = output;
        return import('./marker/adopt.js')
          .then(({ adoptMarker }) =>
            adoptMarker({
              environment: taken,
              execArgv,
              runId: call.runId,
              confirm: call.confirm,
              output: out,
              ...runOptions.marker,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'queue': {
        // Loaded only for this command, like `undo`: it builds the
        // pipeline over the folders of the server, with --runner over
        // those of the runner.
        const out = output;
        return import('./queue/queue.js')
          .then(({ runQueue }) =>
            runQueue({
              environment: taken,
              execArgv,
              action: call.action,
              ...(call.queueId === undefined ? {} : { queueId: call.queueId }),
              ...(call.confirm === undefined ? {} : { confirm: call.confirm }),
              runner: call.runner,
              output: out,
              ...runOptions.queue,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'run': {
        // Loaded only for this command: it builds the pipelines, the
        // models and the runner.
        const out = output;
        const mode = call.mode;
        return import('./runner/run-once.js')
          .then(({ runOnce }) =>
            runOnce({
              ...runOptions.runOnce,
              environment: taken,
              execArgv,
              mode,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'egress': {
        // Loaded only for this command: it reads the configuration of the
        // runner, whose modules the other commands never need.
        const out = output;
        return import('./egress/init.js')
          .then(({ initEgress }) =>
            initEgress({
              environment: taken,
              execArgv,
              output: out,
              ...(runOptions.load === undefined
                ? {}
                : { load: runOptions.load }),
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'setup': {
        // Loaded only for this command: it asks on stdin and writes the
        // files of the bundle.
        const out = output;
        return import('./init/init.js')
          .then(({ runInit }) =>
            runInit({
              ...runOptions.init,
              environment: taken,
              execArgv,
              output: out,
              publicName: call.publicName,
              httpPort: call.httpPort,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'doctor': {
        // Loaded only for this command: it builds the checks of the
        // outbound path and a pipeline per account.
        const out = output;
        const { showValues, target } = call;
        return import('./doctor/doctor.js')
          .then(({ runDoctor }) =>
            runDoctor({
              ...runOptions.doctor,
              environment: taken,
              execArgv,
              target,
              showValues,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'token': {
        // Loaded only for this command: it reads and writes the file of
        // the bearer tokens.
        const out = output;
        return import('./token/token.js')
          .then(({ runToken }) =>
            runToken({
              ...runOptions.token,
              environment: taken,
              action: call.action,
              name: call.name,
              write: call.write,
              days: call.days,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'serve': {
        // Loaded only for this command: it loads the server over HTTP, its
        // SDK and undici, which no other command needs.
        const out = output;
        return import('./serve-http/serve.js')
          .then(({ runServeHttp }) =>
            runServeHttp({
              ...runOptions.serveHttp,
              environment: taken,
              execArgv,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'health': {
        // Loaded only for this command: Docker runs it every few seconds
        // in the container, so it loads the check and nothing else.
        const out = output;
        const target = call.target;
        return import('./health/health.js')
          .then(({ runHealth }) =>
            runHealth({
              ...runOptions.health,
              environment: taken,
              kind: target,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
      case 'daemon': {
        // Loaded only for this command, like `run-once`.
        const out = output;
        return import('./runner/daemon.js')
          .then(({ runDaemon }) =>
            runDaemon({
              ...runOptions.runner,
              environment: taken,
              execArgv,
              output: out,
            }),
          )
          .catch(() => {
            out.stderr(internalErrorText);
            return exitCodes.internal;
          });
      }
    }
  } catch {
    // The thrown value is never looked at: its message or its properties
    // could hold a value of the configuration, and a proxy would run code.
    output?.stderr(internalErrorText);
    return exitCodes.internal;
  }
}
