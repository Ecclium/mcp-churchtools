/**
 * The files `ecclium init` writes into the folder of the bundle
 * (ADR 0078, ADR 0080): what each holds, with which rights, and how they
 * are written. Init never overwrites: before the first question it looks
 * for each file and stops if one is there, and it writes each file
 * exclusively. If a write fails, it removes what it wrote in this run, so
 * that a second run finds no half setup.
 *
 * The text of the files of variables follows the examples of the bundle,
 * `server.env.example` and `runner.env.example`; a test compares their
 * variables. The server only reads: whoever wants it to write switches it
 * on later, with targets in the policy (docs/policy.md).
 *
 * @packageDocumentation
 */
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmdirSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

/** What the answers give for the files. */
export interface BundleValues {
  /** The address of ChurchTools, as the operator gave it. */
  readonly churchtoolsUrl: string;
  readonly timeZone: string;
  /** The toolsets of the server, possibly empty. */
  readonly toolsets: string;
  /** The issuer of the sign-in service, or undefined without OAuth. */
  readonly oauthIssuer: string | undefined;
  /** The resource of the OAuth mode, with the issuer. */
  readonly oauthResource: string | undefined;
  /** `interactive.inquiriesTo` of the policy. */
  readonly inquiriesTo: string;
  readonly provider: {
    readonly vendor: string;
    readonly model: string;
    readonly hostingCountry: string;
    readonly endpoint: string;
    readonly structuredOutput: boolean;
    readonly transferBasis: string | undefined;
  };
}

/** The secrets and generated files. */
export interface BundleSecrets {
  readonly serverToken: string;
  readonly runnerToken: string;
  readonly modelKey: string;
  readonly serverMacKey: string;
  readonly runnerMacKey: string;
  readonly pseudonymKey: string;
  /** The file of the bearer tokens, as `serializeBearerTokens` made it. */
  readonly httpTokens: string;
  /** The list of targets of Squid, as `renderEgressAcl` made it. */
  readonly egressAcl: string;
}

/** One file of the bundle. */
export interface BundleFile {
  /** The path in the folder of the bundle, with `/`. */
  readonly path: string;
  readonly text: string;
  readonly mode: number;
}

/** The folders init makes when they are missing, parents first. */
export const bundleFolders: readonly {
  readonly path: string;
  readonly mode: number;
}[] = Object.freeze(
  [
    { path: 'config', mode: 0o755 },
    { path: 'config/routines', mode: 0o755 },
    { path: 'config/stop', mode: 0o755 },
    { path: 'egress', mode: 0o755 },
    { path: 'secrets', mode: 0o700 },
    { path: 'secrets/server', mode: 0o700 },
    { path: 'secrets/runner', mode: 0o700 },
  ].map((folder) => Object.freeze(folder)),
);

/** The files init writes, by path, as the check for existing ones needs. */
export const bundleFilePaths: readonly string[] = Object.freeze([
  'server.env',
  'runner.env',
  'config/policy.yaml',
  'config/providers.yaml',
  'egress/targets.conf',
  'secrets/server/ct_token_server',
  'secrets/server/server_mac_key',
  'secrets/server/http-tokens.yaml',
  'secrets/runner/ct_token_runner',
  'secrets/runner/pseudonym_key',
  'secrets/runner/runner_mac_key',
  'secrets/runner/model_api_key',
]);

// A value in YAML as a JSON string, which YAML 1.2 reads as a string
// whatever it holds.
const yamlString = (value: string): string => JSON.stringify(value);

/**
 * The text of `server.env`.
 *
 * @param values - The answers.
 * @returns The text, ending with a line break.
 * @example
 * ```ts
 * serverEnvText(values).startsWith('#'); // true
 * ```
 */
export function serverEnvText(values: BundleValues): string {
  const lines = [
    '# Einstellungen des Servers, geschrieben von ecclium init. Docker Compose',
    '# gibt jede Zeile dem Server und dem Dienst cli weiter. Jede Variable',
    '# beschreibt docs/configuration.md. Tokens und Schlüssel liegen als Dateien',
    '# in secrets/server/, nie in dieser Datei.',
    '',
    `ECCLIUM_CHURCHTOOLS_URL=${values.churchtoolsUrl}`,
    `ECCLIUM_TIME_ZONE=${values.timeZone}`,
    `ECCLIUM_TOOLSETS=${values.toolsets}`,
    '',
    '# Der Server liest nur. Schreiben schalten Sie bewusst ein, mit Zielen in',
    '# config/policy.yaml (docs/policy.md).',
    'ECCLIUM_READ_ONLY=true',
    'ECCLIUM_REDACTION=standard',
    '',
    '# Der Dienstplan nennt nur Personen, die das Dienstkonto sehen darf. Mit',
    '# all nennt er alle Eingeteilten (docs/configuration.md).',
    'ECCLIUM_ASSIGNMENT_NAMES=visible-persons',
    '',
    '# Das Toolset api blendet Abwesenheiten von Personen aus. Mit shown zeigt',
    '# es sie mit Grund und Kommentar (docs/configuration.md).',
    'ECCLIUM_ABSENCE_DETAILS=hidden',
  ];
  if (values.oauthIssuer !== undefined && values.oauthResource !== undefined) {
    lines.push(
      '',
      '# Der OAuth-Modus mit dem Anmeldedienst (docs/betrieb/oauth.md).',
      `ECCLIUM_OAUTH_ISSUER=${values.oauthIssuer}`,
      `ECCLIUM_OAUTH_RESOURCE=${values.oauthResource}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The text of `runner.env`.
 *
 * @param values - The answers.
 * @returns The text, ending with a line break.
 * @example
 * ```ts
 * runnerEnvText(values).includes('ECCLIUM_READ_ONLY=false'); // true
 * ```
 */
export function runnerEnvText(values: BundleValues): string {
  return `${[
    '# Einstellungen des Runners, geschrieben von ecclium init. Docker Compose',
    '# gibt jede Zeile dem Runner und dem Dienst runner-cli weiter. Jede',
    '# Variable beschreibt docs/configuration.md, den Runner',
    '# docs/betrieb/runner.md. Tokens und Schlüssel liegen als Dateien in',
    '# secrets/runner/, nie in dieser Datei.',
    '',
    `ECCLIUM_CHURCHTOOLS_URL=${values.churchtoolsUrl}`,
    `ECCLIUM_TIME_ZONE=${values.timeZone}`,
    '',
    '# Routinen schreiben nur auf die Ziele aus dem Teil unattended von',
    '# config/policy.yaml.',
    'ECCLIUM_READ_ONLY=false',
    '',
    '# Ziele im lokalen Netz für den Proxy egress, etwa ein Modell in Ihrem',
    '# Netz, als Name:Port mit Komma. Nach jeder Änderung erzeugen Sie die Liste',
    '# egress/targets.conf neu (docs/betrieb/selfhost.md).',
    '# ECCLIUM_EGRESS_ALLOW_LAN=modell.example.org:8443',
  ].join('\n')}\n`;
}

/**
 * The text of `config/policy.yaml`: whom to ask, no target to write.
 *
 * @param values - The answers.
 * @returns The text, ending with a line break.
 * @example
 * ```ts
 * policyText(values).includes('schema: policy.v1'); // true
 * ```
 */
export function policyText(values: Pick<BundleValues, 'inquiriesTo'>): string {
  return `${[
    '# Richtlinie, geschrieben von ecclium init (docs/policy.md). Ziele für',
    '# bestätigte Schreibvorgänge fehlen, solange der Server nur liest, und',
    '# Routinen schreiben erst mit Zielen unter unattended.',
    'schema: policy.v1',
    'interactive:',
    `  inquiriesTo: ${yamlString(values.inquiriesTo)}`,
    'unattended: []',
  ].join('\n')}\n`;
}

/** Where the runner finds the key of the model, in its container. */
export const modelKeyPath = '/run/secrets/model_api_key';

/**
 * The text of `config/providers.yaml`, with one provider `default`.
 *
 * @param values - The answers.
 * @returns The text, ending with a line break.
 * @example
 * ```ts
 * providersText(values).includes('alias: default'); // true
 * ```
 */
export function providersText(values: Pick<BundleValues, 'provider'>): string {
  const { provider } = values;
  const lines = [
    '# Anbieter von Sprachmodellen, geschrieben von ecclium init',
    '# (docs/providers.md). Der Schlüssel liegt in secrets/runner/model_api_key.',
    'schema: providers.v1',
    'providers:',
    '  - alias: default',
    `    vendor: ${yamlString(provider.vendor)}`,
    `    model: ${yamlString(provider.model)}`,
    `    hostingCountry: ${yamlString(provider.hostingCountry)}`,
    `    endpoint: ${yamlString(provider.endpoint)}`,
    `    structuredOutput: ${String(provider.structuredOutput)}`,
    `    apiKeyFile: ${modelKeyPath}`,
  ];
  if (provider.transferBasis !== undefined) {
    lines.push(`    transferBasis: ${yamlString(provider.transferBasis)}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * All files of the bundle with their texts and rights.
 *
 * @param values - The answers.
 * @param secrets - Tokens, keys and the generated files.
 * @returns The files, in the order of {@link bundleFilePaths}.
 * @example
 * ```ts
 * bundleFilesOf(values, secrets).length === bundleFilePaths.length; // true
 * ```
 */
export function bundleFilesOf(
  values: BundleValues,
  secrets: BundleSecrets,
): readonly BundleFile[] {
  const secret = (value: string): string => `${value}\n`;
  const texts: Readonly<Record<string, readonly [string, number]>> = {
    'server.env': [serverEnvText(values), 0o644],
    'runner.env': [runnerEnvText(values), 0o644],
    'config/policy.yaml': [policyText(values), 0o644],
    'config/providers.yaml': [providersText(values), 0o644],
    'egress/targets.conf': [secrets.egressAcl, 0o644],
    'secrets/server/ct_token_server': [secret(secrets.serverToken), 0o600],
    'secrets/server/server_mac_key': [secret(secrets.serverMacKey), 0o600],
    'secrets/server/http-tokens.yaml': [secrets.httpTokens, 0o600],
    'secrets/runner/ct_token_runner': [secret(secrets.runnerToken), 0o600],
    'secrets/runner/pseudonym_key': [secret(secrets.pseudonymKey), 0o600],
    'secrets/runner/runner_mac_key': [secret(secrets.runnerMacKey), 0o600],
    'secrets/runner/model_api_key': [secret(secrets.modelKey), 0o600],
  };
  return Object.freeze(
    bundleFilePaths.map((path) => {
      const entry = texts[path];
      if (entry === undefined) throw new TypeError('A file has no text.');
      return Object.freeze({ path, text: entry[0], mode: entry[1] });
    }),
  );
}

/** The file functions init uses, replaceable for tests. */
export interface BundleFileSystem {
  readonly lstat: (path: string) => unknown;
  readonly mkdir: (path: string, mode: number) => void;
  readonly rmdir: (path: string) => void;
  /** Creates the file exclusively, writes it whole and syncs it. */
  readonly create: (path: string, text: string, mode: number) => void;
  readonly unlink: (path: string) => void;
}

const nodeFiles: BundleFileSystem = Object.freeze({
  lstat: (path: string) => lstatSync(path),
  mkdir: (path: string, mode: number) => {
    mkdirSync(path, { mode });
  },
  rmdir: (path: string) => {
    rmdirSync(path);
  },
  create: (path: string, text: string, mode: number) => {
    // wx: never over a file or a link that appeared after the check.
    const fd = openSync(path, 'wx', mode);
    try {
      const bytes = Buffer.from(text, 'utf8');
      let written = 0;
      while (written < bytes.length) {
        written += writeSync(fd, bytes, written, bytes.length - written);
      }
      fsyncSync(fd);
    } catch (error) {
      // The file is this run's from the open on: a half file goes too,
      // even when closing fails.
      try {
        closeSync(fd);
      } finally {
        unlinkSync(path);
      }
      throw error;
    }
    closeSync(fd);
  },
  unlink: (path: string) => {
    unlinkSync(path);
  },
});

const exists = (files: BundleFileSystem, path: string): boolean => {
  try {
    files.lstat(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * The files of the bundle that are there already.
 *
 * @param folder - The folder of the bundle.
 * @param files - Replaces the file functions, for tests.
 * @returns Their paths in the folder, in the order of
 *   {@link bundleFilePaths}.
 * @example
 * ```ts
 * if (existingFilesOf(process.cwd()).length > 0) stop(73);
 * ```
 */
export function existingFilesOf(
  folder: string,
  files: BundleFileSystem = nodeFiles,
): readonly string[] {
  return Object.freeze(
    bundleFilePaths.filter((path) => exists(files, join(folder, path))),
  );
}

/** How writing the bundle came out. */
export type WriteResult =
  | { readonly ok: true }
  /** A file appeared after the check; nothing of this run is left. */
  | { readonly ok: false; readonly code: 'exists' }
  /** Writing failed otherwise; nothing of this run is left. */
  | { readonly ok: false; readonly code: 'failed' }
  /** Writing failed, and removing what was written failed too. */
  | { readonly ok: false; readonly code: 'left' };

const codeOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && Object.hasOwn(error, 'code')
    ? (error as { readonly code: unknown }).code
    : undefined;

/**
 * Writes the folders that are missing and every file, exclusively. If
 * anything fails, it removes the files and folders of this run, newest
 * first.
 *
 * @param folder - The folder of the bundle.
 * @param bundle - The files, from {@link bundleFilesOf}.
 * @param files - Replaces the file functions, for tests.
 * @returns Whether all is written, else why not and whether something is
 *   left.
 * @example
 * ```ts
 * const written = writeBundle(process.cwd(), bundleFilesOf(values, secrets));
 * ```
 */
export function writeBundle(
  folder: string,
  bundle: readonly BundleFile[],
  files: BundleFileSystem = nodeFiles,
): WriteResult {
  const made: { readonly path: string; readonly folder: boolean }[] = [];
  try {
    for (const { path, mode } of bundleFolders) {
      const full = join(folder, path);
      if (exists(files, full)) continue;
      files.mkdir(full, mode);
      made.push({ path: full, folder: true });
    }
    for (const { path, text, mode } of bundle) {
      const full = join(folder, path);
      files.create(full, text, mode);
      made.push({ path: full, folder: false });
    }
    return { ok: true };
  } catch (error) {
    let left = false;
    for (const entry of made.reverse()) {
      try {
        if (entry.folder) files.rmdir(entry.path);
        else files.unlink(entry.path);
      } catch {
        left = true;
      }
    }
    if (left) return { ok: false, code: 'left' };
    return {
      ok: false,
      code: codeOf(error) === 'EEXIST' ? 'exists' : 'failed',
    };
  }
}
