/**
 * `ecclium doctor` (ADR 0080, ADR 0035, ADR 0032): checks what a server
 * or the runner relies on and writes a report to stdout that fits into a
 * public issue as it is. Like the other commands it has three kinds: the
 * server over stdio without an option, the server over HTTP with
 * `--http`, and the runner with `--runner`. The checks of a server live in
 * `server.ts`; this module holds the entry and the checks of the runner.
 *
 * The runner: it loads the configuration of the kind `runner` and then
 * checks, in this order: the outbound path through the proxy and past it,
 * the providers of the models with the keys of the models the routines
 * use, the policy as `ecclium config check` shows it, the routines, the
 * rights of each account of the runner, and the clock from the answers of
 * those reads.
 *
 * It only reads. It asks ChurchTools with `ct_whoami` for each account,
 * which leaves a line in the audit, never a model, and the proxy only for
 * tunnels it closes after the TLS handshake.
 *
 * Exit codes: 0 without a finding that counts; 65 with at least one, also
 * with `ECCLIUM_EGRESS=off` and for every check that failed or did not
 * come about whole. A check that does not apply, such as the age of the
 * image outside the official image, says so and does not count. The
 * findings of the policy show but do not count, because they are often
 * meant, such as an empty interactive part for a runner alone. 78 when
 * the configuration is invalid; then nothing else is checked or asked. 64
 * and 70 as for every command.
 *
 * @packageDocumentation
 */
import {
  type EccliumConfig,
  loadConfig,
  readProviderKey,
} from '@ecclium/mcp-churchtools-core';
import { systemClock } from '@ecclium/mcp-churchtools-core/composition';
import { isIsoDate } from '@ecclium/mcp-churchtools-plugin-api';

import { type ExitCode, exitCodes } from '../exit-codes.js';
import { warningText } from '../messages/index.js';
import {
  policyLines,
  providerLines,
  renderConfigReport,
} from '../output/index.js';
import { withReading } from '../policy/names.js';
import { runnerStartWarnings, startRunner } from '../runner/start.js';
import {
  modelKeyText,
  refusedText,
  routinesProblemText,
  runnerStartTexts,
} from '../runner/texts.js';
import { checkAccounts } from './accounts.js';
import { watchClock } from './clock.js';
import { checkEgress, egressProbes } from './egress.js';
import { checkImageAge } from './image.js';
import type { DoctorOptions } from './options.js';
import { runServerDoctor } from './server.js';
import {
  accountsNoAuditText,
  accountsSection,
  accountsSkippedText,
  clockSection,
  configInvalidTexts,
  configValidTexts,
  countFindings,
  egressSection,
  entryExpiredText,
  findingPrefix,
  headingTexts,
  imageAgeSection,
  noProvidersText,
  providerUseText,
  resultText,
  routinesCountText,
  secretFileCheckRelaxedText,
  warningsHeadingTexts,
} from './texts.js';

// The section of the providers: the summary of `config check`, which
// routines use each, and the key of every model a routine that starts
// uses, read and dropped at once.
const providersSection = (
  config: EccliumConfig,
  used: ReadonlyMap<string, readonly string[]>,
  options: DoctorOptions,
): { readonly lines: readonly string[]; readonly findings: number } => {
  const providers = config.providers;
  if (providers === undefined || providers.length === 0) {
    return { lines: [noProvidersText], findings: 0 };
  }
  const lines = [...providerLines(providers, options.showValues)];
  const readKey = options.readModelKey ?? readProviderKey;
  let findings = 0;
  for (const provider of providers) {
    const routines = used.get(provider.alias) ?? [];
    lines.push(`  ${providerUseText(provider.alias, routines)}`);
    if (routines.length === 0) continue;
    const key = readKey(provider.apiKeyFile, undefined, config.secretFileCheck);
    if (!key.ok) {
      findings += 1;
      lines.push(`  ${findingPrefix}${modelKeyText(provider.alias, key.code)}`);
    }
  }
  return { lines, findings };
};

// The check of the runner.
async function runRunnerDoctor(options: DoctorOptions): Promise<ExitCode> {
  const { output, showValues } = options;
  const target = 'runner';
  const write = (lines: readonly string[]): void => {
    for (const line of lines) output.stdout(line);
  };
  write([headingTexts[target]]);
  const loaded = (options.load ?? loadConfig)({
    environment: options.environment,
    transport: 'runner',
    execArgv: options.execArgv,
  });
  if (!loaded.ok) {
    write(
      // Without values even with --show-values, which names hosts only:
      // the report of the configuration would show paths as well.
      renderConfigReport(loaded.report, {
        valid: false,
        showValues: false,
        withoutEnding: true,
      }),
    );
    write([configInvalidTexts[target]]);
    return exitCodes.invalidConfig;
  }
  const { config } = loaded;
  write([configValidTexts[target]]);
  const warnings = loaded.report.warnings.filter((code) =>
    runnerStartWarnings.includes(code),
  );
  if (warnings.length > 0) {
    write([
      warningsHeadingTexts[target],
      ...warnings.map((code) => `  - ${warningText(code)}`),
    ]);
  }
  let findings = 0;
  // A start may go on with the relaxed check of the secret files, but
  // doctor counts it, so that it never passes unseen (ADR 0038).
  if (config.secretFileCheck === 'relaxed') {
    findings += 1;
    write([`${findingPrefix}${secretFileCheckRelaxedText}`]);
  }

  const egress = egressSection(
    await checkEgress(config, options.probes ?? egressProbes),
    showValues,
  );
  write(egress.lines);
  findings += egress.findings;

  const started = startRunner({
    environment: options.environment,
    execArgv: options.execArgv,
    mode: { kind: 'due' },
    // The configuration is loaded already; the start takes the same.
    load: () => loaded,
    ...(options.routineFiles === undefined
      ? {}
      : { routineFiles: options.routineFiles }),
    ...(options.createCatalog === undefined
      ? {}
      : { createCatalog: options.createCatalog }),
  });

  const used = new Map<string, string[]>();
  for (const run of started.ok ? started.routines : []) {
    if (run.model === undefined) continue;
    const list = used.get(run.model) ?? [];
    list.push(run.loaded.routine.id);
    used.set(run.model, list);
  }
  const providers = providersSection(config, used, options);
  write(providers.lines);
  findings += providers.findings;

  const now = options.now ?? (() => systemClock.now());
  const policy = policyLines(config.policy, {
    showValues,
    today: new Date(now()).toISOString().slice(0, 10),
  });
  write(policy);
  const policyFindings = countFindings(policy);
  const result = (): string =>
    resultText({ target, findings, policyFindings, policyCounted: false });
  // The clock from the answers of the reads of the accounts (ADR 0080).
  const clock = watchClock(now, options.createTransport);
  // The clock, the age of the image and the result, at the end of each
  // report.
  const ending = (): readonly string[] => {
    const lines: string[] = [];
    for (const section of [
      clockSection(clock.check(), showValues),
      imageAgeSection(checkImageAge(now(), options.imageFiles)),
    ]) {
      lines.push(...section.lines);
      findings += section.findings;
    }
    return [...lines, result()];
  };

  if (!started.ok) {
    const { problem } = started;
    findings += 1;
    switch (problem.kind) {
      case 'routines':
        write([`${findingPrefix}${routinesProblemText(problem.problem)}`]);
        break;
      case 'credential_mixed':
        write([
          `${findingPrefix}${runnerStartTexts.credential_mixed(problem.routineId)}`,
        ]);
        break;
      case 'read_only_writes':
        write([
          `${findingPrefix}${runnerStartTexts.read_only_writes(problem.routineId)}`,
        ]);
        break;
      case 'snapshots_off_writes':
        write([
          `${findingPrefix}${runnerStartTexts.snapshots_off_writes(problem.routineId)}`,
        ]);
        break;
      // The configuration passed above, and no routine is named.
      case 'config':
      case 'routine_unknown':
        break;
    }
    write([accountsSkippedText, ...ending()]);
    return exitCodes.dataError;
  }

  const { routines, refused, catalog } = started;
  write([routinesCountText(routines.length, refused.length)]);
  for (const item of refused) {
    findings += 1;
    write([`  ${findingPrefix}${refusedText(item)}`]);
  }

  const day = new Date(now()).toISOString().slice(0, 10);
  if (!isIsoDate(day) || config.stateDir === undefined) {
    throw new TypeError('The runner has no day or no folder of state.');
  }
  // As the policy engine compares them: the last day still counts.
  for (const { routine, until } of config.policy.unattended) {
    if (until === undefined || day <= until) continue;
    findings += 1;
    write([entryExpiredText(routine, until)]);
  }
  const read = await withReading(
    config,
    config.stateDir,
    options,
    async (reading) => ({
      ok: true as const,
      value: await checkAccounts({
        config,
        catalog,
        routines,
        refused,
        reading,
        day,
        createTransport: clock.createTransport,
      }),
    }),
  );
  if (!read.ok) {
    // The audit file or the folder of the counters could not be used; the
    // text is on stderr.
    findings += 1;
    write([`${findingPrefix}${accountsNoAuditText}`, ...ending()]);
    return exitCodes.dataError;
  }
  const accounts = accountsSection(read.value);
  write(accounts.lines);
  findings += accounts.findings;

  write(ending());
  return findings === 0 ? exitCodes.ok : exitCodes.dataError;
}

/**
 * Runs `ecclium doctor` of the kind the options name.
 *
 * @param options - Environment, options of Node.js, the kind, whether to
 *   show values, output, and replacements for tests.
 * @returns 0 without a finding that counts, 65 with one, 78 for an
 *   invalid configuration.
 * @throws {TypeError} Only for an internal error, which the command line
 *   turns into 70.
 * @example
 * ```ts
 * const code = await runDoctor({ environment, execArgv, target: 'stdio', showValues: false, output });
 * ```
 */
export function runDoctor(options: DoctorOptions): Promise<ExitCode> {
  const { target } = options;
  return target === 'runner'
    ? runRunnerDoctor(options)
    : runServerDoctor({ ...options, target });
}
