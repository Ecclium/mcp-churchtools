/**
 * The check of a server by `ecclium doctor` (ADR 0080): over stdio without
 * an option, over HTTP with `--http`. It loads the configuration of that
 * kind, as the start of the server does, and checks what the server
 * relies on. The report fits into a public issue as it is.
 *
 * The findings of the policy show as `ecclium config check` shows them
 * and do not count for the exit code, because they are often meant. One
 * does: an empty interactive part of a server that offers tools to write,
 * which lets a confirmed write reach every target the account may write
 * to (ADR 0032). A server without such a tool never writes, so there it
 * does not count.
 *
 * It reads the rights of the account of the server with `ct_whoami`, which
 * leaves a line in the audit, and times the answers for the clock. Over
 * HTTP it also reads the file of the bearer tokens and the metadata and
 * keys of the sign-in service, as the start of the server does. Without
 * a folder of state there is no audit file, so it then reads nothing from
 * ChurchTools and says so.
 *
 * @packageDocumentation
 */
import { loadConfig } from '@ecclium/mcp-churchtools-core';
import { systemClock } from '@ecclium/mcp-churchtools-core/composition';

import { type ExitCode, exitCodes } from '../exit-codes.js';
import { warningText } from '../messages/index.js';
import { policyLines, renderConfigReport } from '../output/index.js';
import { withReading } from '../policy/names.js';
import { watchClock } from './clock.js';
import { checkHttpTokens } from './http-tokens.js';
import { checkImageAge } from './image.js';
import type { DoctorOptions } from './options.js';
import { checkServerRights, offersWrites } from './server-rights.js';
import { checkSignIn } from './sign-in.js';
import {
  clockSection,
  configInvalidTexts,
  configValidTexts,
  countFindings,
  findingPrefix,
  headingTexts,
  httpTokensSection,
  imageAgeSection,
  interactiveCountedText,
  resultText,
  runnerHintText,
  secretFileCheckRelaxedText,
  serverRightsNoAuditText,
  serverRightsNoStateText,
  serverRightsSection,
  signInSection,
  warningsHeadingTexts,
} from './texts.js';

/** The two kinds of the check of a server. */
export type ServerTarget = 'stdio' | 'http';

/**
 * Variables only the runner reads, the two it requires. Set for a check
 * of a server, they mean the environment is likely the one of the runner.
 */
const runnerVariables: readonly string[] = Object.freeze([
  'ECCLIUM_RUNNER_TOKENS_DIR',
  'ECCLIUM_ROUTINES_DIR',
]);

/**
 * Runs the check of a server.
 *
 * @param options - What `ecclium doctor` takes, with the kind of a server.
 * @returns 0 without a finding that counts, 65 with one, 78 for an
 *   invalid configuration of the server.
 * @throws {TypeError} Only for an internal error, which the command line
 *   turns into 70.
 * @example
 * ```ts
 * const code = await runServerDoctor({ environment, execArgv, target: 'http', showValues: false, output });
 * ```
 */
export async function runServerDoctor(
  options: DoctorOptions & { readonly target: ServerTarget },
): Promise<ExitCode> {
  const { output, target, environment } = options;
  const write = (lines: readonly string[]): void => {
    for (const line of lines) output.stdout(line);
  };
  write([headingTexts[target]]);
  const hint = runnerVariables.some((name) => {
    const value = environment[name];
    return value !== undefined && value !== '';
  })
    ? [runnerHintText]
    : [];
  const loaded = (options.load ?? loadConfig)({
    environment,
    transport: target,
    execArgv: options.execArgv,
  });
  if (!loaded.ok) {
    write(
      // Without values even with --show-values, as for the runner: the
      // report of the configuration would show paths as well.
      renderConfigReport(loaded.report, {
        valid: false,
        showValues: false,
        withoutEnding: true,
      }),
    );
    write([configInvalidTexts[target], ...hint]);
    return exitCodes.invalidConfig;
  }
  const { config } = loaded;
  write([configValidTexts[target], ...hint]);
  const { warnings } = loaded.report;
  if (warnings.length > 0) {
    write([
      warningsHeadingTexts[target],
      ...warnings.map((code) => `  - ${warningText(code)}`),
    ]);
  }
  let findings = 0;
  // As for the runner: the start goes on with the relaxed check of the
  // secret files, but doctor counts it (ADR 0038).
  if (config.secretFileCheck === 'relaxed') {
    findings += 1;
    write([`${findingPrefix}${secretFileCheckRelaxedText}`]);
  }

  const now = options.now ?? (() => systemClock.now());
  const policy = policyLines(config.policy, {
    showValues: options.showValues,
    today: new Date(now()).toISOString().slice(0, 10),
  });
  write(policy);
  let policyFindings = countFindings(policy);
  const openWrites =
    config.policy.interactive.targets.length === 0 && offersWrites(config);
  if (openWrites) {
    findings += 1;
    policyFindings -= 1;
    write([interactiveCountedText]);
  }

  // The clock from the answers of the reads below (ADR 0080).
  const clock = watchClock(now, options.createTransport);
  const { stateDir } = config;
  if (stateDir === undefined) {
    // Over stdio the folder of state is optional; without it the server
    // writes no audit, and doctor reads nothing without one (ADR 0028).
    write([serverRightsNoStateText]);
  } else {
    const read = await withReading(
      config,
      stateDir,
      options,
      async (reading) => ({
        ok: true as const,
        value: await checkServerRights({
          config,
          reading,
          createTransport: clock.createTransport,
        }),
      }),
    );
    if (read.ok) {
      const rights = serverRightsSection(read.value);
      write(rights.lines);
      findings += rights.findings;
    } else {
      // The audit file or the folder of the counters could not be used;
      // the text is on stderr.
      findings += 1;
      write([`${findingPrefix}${serverRightsNoAuditText}`]);
    }
  }
  // The bearer tokens and the sign-in service, only over HTTP (ADR 0074).
  if (target === 'http') {
    const tokens = httpTokensSection(
      await checkHttpTokens({
        config,
        now,
        store: options.lastUseStore,
      }),
      { showValues: options.showValues, oauth: config.oauth !== undefined },
    );
    write(tokens.lines);
    findings += tokens.findings;
    // The sign-in service, as the start reads it; its answers do not time
    // the clock.
    const signIn = signInSection(
      await checkSignIn({
        config,
        now,
        writeSync: options.writeSync,
        createTransport: options.createOAuthTransport,
      }),
      options.showValues,
    );
    write(signIn.lines);
    findings += signIn.findings;
  }

  for (const section of [
    clockSection(clock.check(), options.showValues),
    imageAgeSection(checkImageAge(now(), options.imageFiles)),
  ]) {
    write(section.lines);
    findings += section.findings;
  }

  write([
    resultText({
      target,
      findings,
      policyFindings,
      policyCounted: openWrites,
    }),
  ]);
  return findings === 0 ? exitCodes.ok : exitCodes.dataError;
}
