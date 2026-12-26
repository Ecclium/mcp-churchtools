/**
 * Loads the configuration from the environment, the token file and the
 * key files for pseudonyms (ADR 0055, ADR 0069), and checks the folders of
 * state and of the day keys (ADR 0028, ADR 0031). The core never reads
 * `process.env` itself: the command line passes the environment in. The
 * loader reports every problem at once, by code and variable, and never a
 * value it was given.
 *
 * @packageDocumentation
 */
import {
  isBoxedPrimitive,
  isMap,
  isProxy,
  isSet as isSetObject,
} from 'node:util/types';

import type { RedactionLevel } from '@ecclium/mcp-churchtools-plugin-api';

import { systemClock } from '../clock.js';
import {
  parseChurchToolsOrigin,
  parseEgressProxy,
  parseModelEndpoint,
  parseOAuthIssuer,
  sameSecret,
  Secret,
} from '../http/index.js';
import type { KeyMaterial } from '../keys/index.js';
import type { LogLevel } from '../logger/index.js';
import {
  defaultOAuthAlgorithms,
  type OAuthAlgorithm,
  type OAuthScopeNames,
} from '../oauth/index.js';
import { defaultPolicy } from '../policy/check.js';
import { type PolicyFileSystem, readPolicyFile } from '../policy/file.js';
import type { Policy } from '../policy/schema.js';
import {
  type ProviderSettings,
  readProvidersFile,
} from '../providers/index.js';
import { isoDateOf } from '../quota/budget.js';
import type { ToolsetName } from '../registry/toolsets.js';
import {
  type AllowedHost,
  loopbackBindAddresses,
  parseAllowedHosts,
} from './allowed-hosts.js';
import type { ConfigProblemCode, ConfigWarningCode } from './codes.js';
import { readMarkerKeyFile } from './marker-key-file.js';
import {
  oauthResourceHostAllowed,
  parseOAuthResource,
  readOAuthAlgorithmList,
} from './oauth.js';
import { readPingUrlFile } from './ping-url-file.js';
import { readPseudonymKeyFile } from './pseudonym-key-file.js';
import {
  readRunnerToken,
  runnerOwnAlias,
  runnerTokenCodeOf,
} from './runner-token.js';
import {
  type ImageMarkerFileSystem,
  isOfficialImage,
  type SecretFileCheck,
} from './secret-files.js';
import {
  checkKeysDir,
  checkKillSwitchDir,
  checkRunnerTokensDir,
  checkStateDir,
  isNormalizedAbsolutePath,
  resolvedPath,
  type StateDirFileSystem,
  stateFolders,
} from './state-dir.js';
import { readTokenFile, type TokenFileSystem } from './token-file.js';
import {
  formatIpAddress,
  type IpRange,
  parseTrustedProxies,
} from './trusted-proxies.js';
import {
  type AbsenceDetails,
  type AssignmentNames,
  debugVariableName,
  defaultHttpWriteConfirmation,
  environmentProxyOption,
  environmentProxyVariableNames,
  fitsVariable,
  nodeOptionsVariableName,
  type PlainVariableName,
  readAllowLanList,
  type RenamedVariable,
  renamedVariables,
  readToolsetList,
  recommendedRetentionMonths,
  reservedStdioSubjects,
  searchToolsVariableName,
  debuggerOptions,
  preloadOptions,
  tlsKeylogOption,
  tlsTraceOption,
  tlsVariableName,
  tokenVariableName,
  trustStoreOptions,
  trustStoreVariableNames,
  type Variable,
  type VariableName,
  variableNames,
  variablePrefix,
  variables,
  type WriteConfirmation,
  yamlDebugVariableNames,
} from './variables.js';

/**
 * How Ecclium runs: the server over stdio or over HTTP, or the runner of
 * routines (ADR 0033). Over http and for the runner, the rules for stdio
 * refuse. The runner has its own account and its own required settings.
 */
export type Transport = 'stdio' | 'http' | 'runner';

/** The checked configuration, deeply frozen. */
export interface EccliumConfig {
  readonly transport: Transport;
  /** The canonical https origin, without a slash at the end. */
  readonly churchtoolsOrigin: string;
  readonly churchtoolsToken: Secret;
  readonly tokenSource: 'file' | 'environment';
  /**
   * How owner and rights of every file with a secret are checked:
   * `relaxed` only in the official image (ADR 0038). Each later read, for
   * a run or for a request, takes it from here.
   */
  readonly secretFileCheck: SecretFileCheck;
  /** Requests per minute to ChurchTools, for the throttle (ADR 0057). */
  readonly churchtoolsRequestsPerMinute: number;
  readonly readOnly: boolean;
  /**
   * The level of redaction. `off` only over stdio; `strict` only with
   * {@link EccliumConfig.pseudonymKey} and without the toolset `api`
   * (ADR 0069).
   */
  readonly redaction: RedactionLevel;
  /**
   * Which persons the assignments to services name (ADR 0083): with
   * `visible-persons`, the default, only those the account may see; `all`
   * warns at every start.
   */
  readonly assignmentNames: AssignmentNames;
  /**
   * Whether the escape hatch shows the absences of persons with reason and
   * comment (ADR 0067); `shown` warns at every start.
   */
  readonly absenceDetails: AbsenceDetails;
  /**
   * The secret for the pseudonyms of the level `strict`, or undefined when
   * the variable is not set (ADR 0069).
   */
  readonly pseudonymKey: KeyMaterial | undefined;
  /**
   * The previous secret while the operator changes it, or undefined. It
   * never comes without {@link EccliumConfig.pseudonymKey} and never holds
   * the same bytes.
   */
  readonly pseudonymKeyPrevious: KeyMaterial | undefined;
  /**
   * The toolsets the operator turned on, frozen, in the order of the
   * names of the toolsets; empty for none (ADR 0062).
   */
  readonly toolsets: readonly ToolsetName[];
  /**
   * The checked folder of state, or undefined when the variable is not
   * set. With it, the start over stdio writes the audit file into its
   * folder `audit` (ADR 0028).
   */
  readonly stateDir: string | undefined;
  /**
   * The checked folder of the day keys, or undefined when the variable is
   * not set (ADR 0031). It is set whenever the server writes, and never
   * the folder of state or a folder in it.
   */
  readonly keysDir: string | undefined;
  /**
   * The folder of the kill switches (ADR 0029), an absolute normalised
   * path: the one of `ECCLIUM_KILL_SWITCH_DIR`, else for a server the
   * folder `stop` of the folder of state, else undefined. The runner requires the
   * variable (ADR 0036). Every part that looks for a switch takes it from
   * here and builds no path of its own, so that no part looks into another
   * folder than the operator named. The disk is checked at the start only
   * while Ecclium writes.
   */
  readonly killSwitchDir: string | undefined;
  /**
   * Whether a write keeps a snapshot of what it changes, true unless
   * `ECCLIUM_SNAPSHOTS` is `off` (ADR 0031). Without them every write is
   * sealed as not reversible, and a start that writes warns.
   */
  readonly snapshots: boolean;
  /**
   * How a write gets confirmed (ADR 0029). With `echo-allowed` the core
   * asks the client when it declares elicitation, else takes the echo
   * where the plan allows it, else puts the write into the queue of the
   * operator; with `elicitation-or-queue` it never takes the echo; with
   * `queue` every write goes into the queue. Without the variable,
   * `echo-allowed` over stdio and `elicitation-or-queue` over HTTP.
   */
  readonly writeConfirmation: WriteConfirmation;
  /**
   * The zone in which the texts of a confirmation, the queue and `ecclium
   * undo` show the times of appointments and bookings, a name of the time
   * zone database such as `Europe/Zurich` or `UTC`, or undefined when the
   * variable is not set: then they show UTC. The tools take UTC either way.
   */
  readonly timeZone: string | undefined;
  /**
   * How many months the audit files stay before the start or a new UTC day
   * deletes them, 1 to 120 (ADR 0028). Without a folder of state there are
   * no files, and the value does nothing.
   */
  readonly auditRetentionMonths: number;
  /**
   * The checked policy from `ECCLIUM_POLICY_FILE`, or the default policy
   * when the variable is not set (ADR 0032). Read at the start, also when
   * the server only reads, because the read budget comes from it.
   */
  readonly policy: Policy;
  /**
   * The secret behind the check codes of the marking, or undefined when the
   * variable is not set (ADR 0032). It is backed up, never destroyed, and
   * never the key of the pseudonyms.
   */
  readonly markerKey: KeyMaterial | undefined;
  /**
   * The folder of the routines, an absolute normalised path, or undefined
   * when the variable is not set (ADR 0033). The runner and `ecclium
   * policy init --routine` load the routines in it; the start checks the
   * form of the path alone.
   */
  readonly routinesDir: string | undefined;
  /**
   * The checked providers of language models from `ECCLIUM_PROVIDERS_FILE`,
   * in the order of the file, or undefined when the variable is not set
   * (ADR 0033). The files of the keys are not read here: the composition
   * root reads the file of a key when it builds the transport of its
   * provider, so the server over stdio never holds one.
   */
  readonly providers: readonly ProviderSettings[] | undefined;
  /**
   * The folder of the token files of the accounts of the runner, an
   * absolute normalised path, or undefined when the variable is not set
   * (ADR 0033). It holds one file `ct_token_<alias>` per alias of the
   * policy, which the composition root reads anew for each run and for
   * the approval of an entry of a run; the start checks the form of the
   * path alone.
   */
  readonly runnerTokensDir: string | undefined;
  /**
   * The folder of the drafts of the channel `file`, an absolute normalised
   * path, or undefined when the variable is not set (ADR 0033). The runner
   * writes one private file `<routine>-<period>.md` per routine and period
   * into it and prepares the folder itself; the start checks the form of
   * the path alone. How long a draft stays is the operator's matter
   * (ADR 0031).
   */
  readonly draftsDir: string | undefined;
  /**
   * The file of the notices of the channel `file`, an absolute normalised
   * path, or undefined when the variable is not set (ADR 0033). The runner
   * appends one line per run to it, never content, and creates it itself;
   * the start checks the form of the path alone.
   */
  readonly notifyFile: string | undefined;
  /**
   * The metrics file of the runner, an absolute normalised path, or
   * undefined when the variable is not set (ADR 0033). The runner replaces
   * it whole after each pass, in a private folder it prepares itself; the
   * start checks the form of the path alone.
   */
  readonly metricsFile: string | undefined;
  /**
   * The address of the ping of the runner, in the format of Healthchecks,
   * or undefined when the variable is not set or the transport is no
   * runner (ADR 0009). The start of the runner reads it from the file of
   * `ECCLIUM_RUNNER_PING_URL_FILE` with the checks of the token file and
   * keeps it as a secret, because whoever knows its path can report to
   * the check; a new address takes effect with a restart. A server checks
   * the form of the path alone and never reads the file.
   */
  readonly runnerPingUrl: Secret | undefined;
  /**
   * The origin of the address of the ping, `https://host` or
   * `https://host:port`, set exactly when {@link EccliumConfig.runnerPingUrl}
   * is. No secret: `ecclium init egress` names it in the list of the proxy
   * (ADR 0035), never the path of the address.
   */
  readonly runnerPingOrigin: string | undefined;
  /**
   * The proxy of every transport of the process, `http://host:port` as
   * checked, or undefined to connect directly (ADR 0035).
   */
  readonly egressProxy: string | undefined;
  /**
   * Whether `ECCLIUM_EGRESS` is `off`: the runner then starts without a
   * proxy, warns and notes it on every line of a run in the audit
   * (ADR 0035). Never true together with a proxy.
   */
  readonly egressOff: boolean;
  /**
   * The targets in the local network from `ECCLIUM_EGRESS_ALLOW_LAN`, as
   * https origins with the port left out for 443, frozen, in the order
   * given; empty when the variable is not set (ADR 0035). Each is the
   * origin of ChurchTools or of the endpoint of a provider. Only the list
   * of the proxy uses them: there a target may have any port and a
   * private address.
   */
  readonly egressAllowLan: readonly string[];
  /**
   * The file of the bearer tokens of the server over HTTP, an absolute
   * normalised path, or undefined when the variable is not set (ADR 0074).
   * The start checks the form of the path alone; the server over HTTP and
   * `ecclium token` read the file.
   */
  readonly httpTokensFile: string | undefined;
  /**
   * The address the server over HTTP binds to, an IP address written out,
   * `127.0.0.1` when the variable is not set (ADR 0073). Over HTTP an
   * address beyond loopback comes only with {@link EccliumConfig.allowedHosts}.
   */
  readonly httpAddress: string;
  /** The port of the server over HTTP, 1 to 65535, 8765 by default. */
  readonly httpPort: number;
  /**
   * The hosts a request over HTTP may name in `Host` and `Origin`, in the
   * order given without repeats, or undefined when the variable is not
   * set: then only the names of loopback with the port of the server
   * (ADR 0073).
   */
  readonly allowedHosts: readonly AllowedHost[] | undefined;
  /**
   * The ranges of the proxies whose `X-Forwarded-For` the rate limit of the
   * server over HTTP reads, in the order given without repeats, empty when
   * the variable is not set: then only the address of the socket counts
   * (ADR 0073).
   */
  readonly trustedProxies: readonly IpRange[];
  /**
   * The requests per minute and principal of the server over HTTP, 1 to
   * 10'000, 120 by default (ADR 0073).
   */
  readonly httpRequestsPerMinute: number;
  /**
   * The failed sign-ins per minute and address of a client of the server
   * over HTTP, 1 to 1'000, 10 by default (ADR 0073).
   */
  readonly httpFailedSignInsPerMinute: number;
  /**
   * The second port of the server over HTTP, where it answers `/metrics`
   * in the text format of Prometheus without a sign-in, 1 to 65535 and
   * over HTTP never {@link EccliumConfig.httpPort}, or undefined when the
   * variable is not set: then there is no such port (ADR 0073).
   */
  readonly httpMetricsPort: number | undefined;
  /**
   * The address the port of the metrics binds to, an IP address written
   * out, `127.0.0.1` when the variable is not set. Over HTTP an address
   * beyond loopback comes only with {@link EccliumConfig.metricsAllowedHosts}
   * (ADR 0073). Without a port of the metrics it is unused.
   */
  readonly httpMetricsAddress: string;
  /**
   * The hosts a request to the port of the metrics may name in `Host`, in
   * the order given without repeats, or undefined when the variable is not
   * set: then only the names of loopback with the port of the metrics
   * (ADR 0073). Without a port of the metrics it is unused.
   */
  readonly metricsAllowedHosts: readonly AllowedHost[] | undefined;
  /**
   * The OAuth mode of the server over HTTP, or undefined when it is off
   * (ADR 0074). Only a start over HTTP sets it, and only with the issuer
   * and the address of the server; every other start checks the form of
   * its variables alone.
   */
  readonly oauth: OAuthSettings | undefined;
  readonly stdioSubject: string;
  readonly logLevel: LogLevel;
}

/** The OAuth mode of the server over HTTP, as the loader checked it. */
export interface OAuthSettings {
  /**
   * The issuer from `ECCLIUM_OAUTH_ISSUER`, as written, which `iss` and the
   * `issuer` of the metadata must equal byte by byte.
   */
  readonly issuer: string;
  /** The origin of the issuer, where the metadata are read. */
  readonly issuerOrigin: string;
  /**
   * The address of the server from `ECCLIUM_OAUTH_RESOURCE`, which `aud`
   * of every token must name exactly.
   */
  readonly resource: string;
  /** The algorithms a token may be signed with, in the order given. */
  readonly algorithms: readonly OAuthAlgorithm[];
  /** Whether a token with the type `JWT` passes besides `at+jwt`. */
  readonly allowJwtType: boolean;
  /** The names of the scopes of the sign-in service for read and write. */
  readonly scopes: OAuthScopeNames;
  /**
   * The one origin the keys may lie on, from `ECCLIUM_OAUTH_KEYS_ORIGIN`;
   * undefined for the origin of the issuer.
   */
  readonly keysOrigin: string | undefined;
}

/** A setting of the configuration, as the report lists it. */
export type SettingKey =
  | 'churchtoolsOrigin'
  | 'churchtoolsToken'
  | 'secretFileCheck'
  | 'churchtoolsRequestsPerMinute'
  | 'readOnly'
  | 'redaction'
  | 'assignmentNames'
  | 'absenceDetails'
  | 'pseudonymKey'
  | 'pseudonymKeyPrevious'
  | 'toolsets'
  | 'stateDir'
  | 'keysDir'
  | 'killSwitchDir'
  | 'snapshots'
  | 'writeConfirmation'
  | 'timeZone'
  | 'auditRetentionMonths'
  | 'policy'
  | 'markerKey'
  | 'routinesDir'
  | 'providers'
  | 'runnerTokensDir'
  | 'draftsDir'
  | 'notifyFile'
  | 'metricsFile'
  | 'runnerPingUrl'
  | 'egressProxy'
  | 'egress'
  | 'egressAllowLan'
  | 'httpTokensFile'
  | 'httpAddress'
  | 'httpPort'
  | 'allowedHosts'
  | 'trustedProxies'
  | 'httpRequestsPerMinute'
  | 'httpFailedSignInsPerMinute'
  | 'httpMetricsPort'
  | 'httpMetricsAddress'
  | 'metricsAllowedHosts'
  | 'oauthIssuer'
  | 'oauthResource'
  | 'oauthAlgorithms'
  | 'oauthAllowJwtType'
  | 'oauthScopeRead'
  | 'oauthScopeWrite'
  | 'oauthKeysOrigin'
  | 'stdioSubject'
  | 'logLevel';

/** Where a value comes from. Phase 1 knows no other source. */
export type ValueOrigin = 'environment' | 'file' | 'default';

/**
 * What the report may show of a value: an entry of the table, or a value
 * that passed its check, such as the subject, the host of the address or
 * the folders of state and of keys. Never a refused value, and never anything of the
 * token, not even the path of its file.
 */
export type ShownValue =
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'choice'; readonly value: string }
  | { readonly kind: 'list'; readonly values: readonly string[] }
  | { readonly kind: 'integer'; readonly value: number }
  | { readonly kind: 'origin'; readonly host: string; readonly port: string }
  | { readonly kind: 'proxy'; readonly host: string; readonly port: string }
  | {
      readonly kind: 'targets';
      readonly values: readonly {
        readonly host: string;
        /** Always written out, also 443. */
        readonly port: string;
      }[];
    }
  | { readonly kind: 'path'; readonly value: string }
  /** An address the server over HTTP binds to, as checked. */
  | { readonly kind: 'address'; readonly value: string }
  | {
      readonly kind: 'hosts';
      readonly values: readonly {
        /** The name in lower case, an IPv6 address in brackets. */
        readonly name: string;
        /** The port, or empty for an entry without one. */
        readonly port: string;
      }[];
    }
  /**
   * The ranges of the trusted proxies, each as `address/prefix` in the
   * canonical form of the grammar.
   */
  | { readonly kind: 'ranges'; readonly values: readonly string[] }
  /** The issuer of the OAuth mode, as checked, with its path. */
  | { readonly kind: 'issuer'; readonly value: string }
  /**
   * The address of the server in the OAuth mode, whose path is always
   * `/mcp`: its scheme, its host in lower case, an IPv6 address in
   * brackets, and its port, or empty for none.
   */
  | {
      readonly kind: 'resource';
      readonly scheme: 'https' | 'http';
      readonly host: string;
      readonly port: string;
    }
  | { readonly kind: 'hidden' }
  | { readonly kind: 'none' };

/** One setting in the report. */
export interface SettingReport {
  readonly key: SettingKey;
  /** The variable that set the value, or would set it. */
  readonly variable: VariableName;
  /**
   * Where the value comes from. `unset` is a setting without a default
   * that may stay unset, such as the folder of state; `missing` is one the
   * configuration needs.
   */
  readonly origin: ValueOrigin | 'unset' | 'missing' | 'invalid';
  readonly shown: ShownValue;
  /**
   * The former name under which the value was set, when the variable was
   * renamed and the old name still holds (ADR 0055).
   */
  readonly renamedFrom?: string;
}

/** One problem in the report. */
export interface ConfigProblem {
  readonly code: ConfigProblemCode;
  /**
   * The variable: a known name, the right name for one in the wrong case,
   * the variable of TLS, `NODE_DEBUG`, `LOG_TOKENS` or `LOG_STREAM`,
   * `NODE_OPTIONS` for an option of TLS in it, or an unknown name in
   * capitals, digits and underscores of at most 64 characters after the
   * prefix. Absent for any other name and for an option Node.js was started
   * with.
   */
  readonly variable?: string;
  /**
   * For a problem of the file of the policy: the path of the field, such as
   * `interactive.targets[2].maxPerDay`, made of names of the schema and
   * positions only, never of a value or an unknown name (ADR 0032).
   */
  readonly field?: string;
  /** For a problem of the YAML of the file of the policy: its line, from 1. */
  readonly line?: number;
}

/**
 * What the loader found, deeply frozen. It never holds the token, the path
 * of the token file or a value it refused. It does hold the checked host,
 * port, folders of state and of keys and subject, which the command line
 * masks unless asked to show them.
 */
export interface ConfigReport {
  readonly transport: Transport;
  /** One entry per setting, in a fixed order. */
  readonly settings: readonly SettingReport[];
  /** The first {@link maxReportedProblems} problems, in a fixed order. */
  readonly problems: readonly ConfigProblem[];
  /** How many problems did not fit into the list. */
  readonly omittedProblems: number;
  /** Also reported when the load fails. */
  readonly warnings: readonly ConfigWarningCode[];
}

/** The configuration with its report, or the report alone. */
export type ConfigResult =
  | {
      readonly ok: true;
      readonly config: EccliumConfig;
      readonly report: ConfigReport;
    }
  | { readonly ok: false; readonly report: ConfigReport };

/** What the loader reads. */
export interface ConfigSources {
  /** The environment, such as `process.env`, which the loader never changes. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly transport: Transport;
  /**
   * The options Node.js was started with, such as `process.execArgv`,
   * which the loader never changes. It reads them, like `NODE_OPTIONS`,
   * only for the options of TLS. None when absent.
   */
  readonly execArgv?: readonly string[];
  /**
   * The file functions for the token file, the key files for pseudonyms
   * and the file of the policy, only for tests.
   */
  readonly tokenFiles?: TokenFileSystem;
  /**
   * The file functions for the folders of state and of keys, only for
   * tests.
   */
  readonly stateDirFiles?: StateDirFileSystem;
  /**
   * The file functions for the mark of the official image, only for tests.
   * The loader looks for the mark only when the checks of the files with a
   * secret are to be relaxed (ADR 0038).
   */
  readonly imageMarkerFiles?: ImageMarkerFileSystem;
  /**
   * The table of renamed variables, only for tests; the one of the core,
   * {@link renamedVariables}, when absent.
   */
  readonly renamedVariables?: readonly RenamedVariable[];
}

/** The most problems a report lists. */
export const maxReportedProblems = 32;

const invalidSources = 'The configuration sources are invalid.';

// An unknown name is shown only in this form. Anchored and bounded, so it
// costs nothing on a huge name.
const reportableNamePattern = /^ECCLIUM_[A-Z0-9_]{1,64}$/;

// The proxy first: Array.isArray throws on a revoked proxy.
const isRecord = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  !isProxy(value) &&
  !Array.isArray(value) &&
  !isMap(value) &&
  !isSetObject(value) &&
  !isBoxedPrimitive(value);

// An own data property. A getter would run code of the caller and could
// give another value on every read, so an accessor is refused unread.
const ownData = (object: object, key: string): unknown => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor === undefined) return undefined;
  if (!('value' in descriptor)) throw new TypeError(invalidSources);
  return descriptor.value as unknown;
};

// Capitals in ASCII only. toUpperCase would turn a dotless i or a long s
// into I or S and so make a lookalike name a known one.
const asciiUpper = (text: string): string => {
  let upper = '';
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    upper += String.fromCharCode(
      code >= 0x61 && code <= 0x7a ? code - 0x20 : code,
    );
  }
  return upper;
};

// NODE_DEBUG holds patterns separated by commas, and Node.js switches on
// every section a pattern names, with * for any run of characters. Any
// pattern with more than blanks counts, whichever section it names.
const switchesOnDebugOutput = (value: string): boolean =>
  value.split(',').some((pattern) => pattern.trim() !== '');

// The variables without the prefix that the loader reads, in capitals.
const nodeVariableNames: readonly string[] = Object.freeze([
  tlsVariableName,
  debugVariableName,
  ...yamlDebugVariableNames,
  nodeOptionsVariableName,
  ...environmentProxyVariableNames,
  ...trustStoreVariableNames,
]);

// Windows looks up the names of the environment without regard to case,
// so there Node.js also reads node_tls_reject_unauthorized. Every spelling
// counts, on every platform. The length first, so that a huge name costs
// nothing.
const nodeVariableOf = (key: string): string | undefined =>
  nodeVariableNames.find(
    (name) => key.length === name.length && asciiUpper(key) === name,
  );

// The options in NODE_OPTIONS, split as Node.js splits them: a space ends
// an option outside double quotes, a double quote opens or closes a quoted
// part anywhere in an option, and inside one a backslash takes the next
// character as it is. A tab or a single quote is a plain character. Node.js
// refuses an unclosed quote; the options read until then still count.
const nodeOptionsOf = (value: string): string[] => {
  const options: string[] = [];
  let option: string | undefined;
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    let character = value.charAt(index);
    if (quoted && character === '\\') {
      index += 1;
      if (index === value.length) break;
      character = value.charAt(index);
    } else if (!quoted && character === ' ') {
      if (option !== undefined) options.push(option);
      option = undefined;
      continue;
    } else if (character === '"') {
      quoted = !quoted;
      continue;
    }
    option = (option ?? '') + character;
  }
  if (option !== undefined) options.push(option);
  return options;
};

// The name of an option as Node.js compares it: the part before an equals
// sign, with every underscore as a hyphen, so that --use_system_ca counts
// as --use-system-ca. Capitals stay, because Node.js refuses them.
const optionName = (option: string): string => {
  const equals = option.indexOf('=');
  return (equals < 0 ? option : option.slice(0, equals)).replaceAll('_', '-');
};

// The options Node.js was started with, as a plain array of strings read
// index by index as own data properties: a getter is refused unread, and
// a hole counts as no string. The proxy first, as Array.isArray throws on
// a revoked one.
const optionList = (value: unknown): readonly string[] => {
  if (
    typeof value !== 'object' ||
    value === null ||
    isProxy(value) ||
    !Array.isArray(value)
  ) {
    throw new TypeError(invalidSources);
  }
  const options: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const option = ownData(value, String(index));
    if (typeof option !== 'string') throw new TypeError(invalidSources);
    options.push(option);
  }
  return options;
};

const record = <T extends object>(fields: T): T =>
  Object.freeze({ __proto__: null, ...fields });

const row = (name: VariableName): Variable => {
  const found = variables.find((variable) => variable.name === name);
  if (found === undefined) throw new TypeError('Unknown variable.');
  return found;
};

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value !== '';

interface Ranked {
  readonly rank: number;
  readonly name: string;
  readonly problem: ConfigProblem;
}

// The order of the problems: the variables in table order, then the
// variables of TLS and of debug output, also of the library for YAML, then
// the options that log TLS, then those of the inspector, then the name of the replaced switch for the
// search tools, then unknown names by code unit, then those too odd to
// name.
const tlsRank = variableNames.length;
const debugRank = tlsRank + 1;
const yamlDebugRank = debugRank + 1;
const keylogRank = yamlDebugRank + 1;
const traceRank = keylogRank + 1;
const debuggerRank = traceRank + 1;
const replacedRank = debuggerRank + 1;
const unknownRank = replacedRank + 1;

/** What a name with the prefix is: a known variable or a problem. */
type SortedName =
  | { readonly kind: 'known'; readonly name: VariableName }
  | { readonly kind: 'renamed'; readonly row: RenamedVariable }
  | {
      readonly kind: 'problem';
      readonly code: ConfigProblemCode;
      readonly rank: number;
      readonly variable?: string;
    };

// Names are sorted out before any value is looked at, so a name that is
// wrong never has its value checked. Shared by both loaders, so that the
// commands for the audit refuse the same names as the start.
const sortName = (
  key: string,
  renamed: readonly RenamedVariable[] = renamedVariables,
): SortedName => {
  const upper = asciiUpper(key);
  const known = (variableNames as readonly string[]).indexOf(upper);
  const problem = (
    code: ConfigProblemCode,
    rank: number,
    variable?: string,
  ): SortedName =>
    variable === undefined
      ? { kind: 'problem', code, rank }
      : { kind: 'problem', code, rank, variable };
  if (upper === searchToolsVariableName) {
    return problem(
      'search_tools_replaced',
      replacedRank,
      searchToolsVariableName,
    );
  }
  if (known >= 0 && key !== upper) {
    return problem('miscased_variable', known, upper);
  }
  if (known >= 0) return { kind: 'known', name: upper as VariableName };
  // A former name counts for the current one while it holds (ADR 0055),
  // in the same spelling rules as a known name.
  const row = renamed.find((entry) => entry.old === upper);
  if (row !== undefined) {
    return key === upper
      ? { kind: 'renamed', row }
      : problem('miscased_variable', variableNames.indexOf(row.current), upper);
  }
  return reportableNamePattern.test(key)
    ? problem('unknown_variable', unknownRank, key)
    : problem('unknown_variable', unknownRank + 1);
};

/**
 * A value set under a former name, by the current name, and whether a
 * second former name of the same variable was set as well.
 */
type FromOld = Map<
  VariableName,
  { readonly old: string; readonly value: string; readonly twice: boolean }
>;

// Notes a value under a former name. Two former names of one variable
// count as a conflict, like a former and the current name.
const noteOld = (
  fromOld: FromOld,
  row: RenamedVariable,
  value: string,
): void => {
  fromOld.set(row.current, {
    old: row.old,
    value,
    twice: fromOld.has(row.current),
  });
};

// The variables set under a former name (ADR 0055): each counts for its
// current name, unless that or a second former name is set as well, which
// is a problem, so that no value wins silently. Gives the former name of
// each one taken.
const takeRenamed = (
  given: Map<VariableName, string>,
  fromOld: FromOld,
  conflict: (name: VariableName) => void,
): ReadonlyMap<VariableName, string> => {
  const taken = new Map<VariableName, string>();
  for (const [current, { old, value, twice }] of fromOld) {
    if (twice || given.has(current)) {
      conflict(current);
      continue;
    }
    given.set(current, value);
    taken.set(current, old);
  }
  return taken;
};

// Whether a value is a table of renamed variables a test may hand the
// loader: each row a former name in the form of a reported name, a
// current name and a version.
const isRenamedTable = (value: unknown): value is readonly RenamedVariable[] =>
  Array.isArray(value) &&
  value.every((row: unknown) => {
    if (!isRecord(row)) return false;
    const { old, current, until } = row as Readonly<Record<string, unknown>>;
    return (
      typeof old === 'string' &&
      reportableNamePattern.test(old) &&
      (variableNames as readonly unknown[]).includes(current) &&
      typeof until === 'string'
    );
  });

// The toolsets with tools that give results only with their line in the
// audit file, because they hold special data or name persons: persons, and
// events for the assignments to services (ADR 0028, ADR 0060, ADR 0064).
// The loader sees no tool, so it keeps this list to name the problem
// before a start; the start itself checks every tool of its catalog as the
// second guard.
const toolsetsWithAuditFile: readonly ToolsetName[] = Object.freeze([
  'persons',
  'events',
  'api',
]);

type Read =
  | { readonly state: 'unset' }
  | { readonly state: 'invalid' }
  | { readonly state: 'set'; readonly value: string };

interface Chosen {
  readonly value: string;
  readonly origin: ValueOrigin;
}

const unset: Read = Object.freeze({ state: 'unset' });
const invalid: Read = Object.freeze({ state: 'invalid' });

const shownNone: ShownValue = record({ kind: 'none' });
const shownHidden: ShownValue = record({ kind: 'hidden' });

// Whether a normalised absolute path is a folder or lies in it, by its
// parts: /srv/state-keys does not lie in /srv/state.
const liesWithin = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder === '/' ? '/' : `${folder}/`);

/**
 * Loads the configuration. Each variable is read from an own data property
 * of the environment, never inherited and never through a getter. A
 * variable is recognised by its prefix in any case; only an exact known
 * name gives a value. Every value is checked against the table, and the
 * token goes only into a `Secret`. The variables of Node.js that weaken
 * TLS count in any spelling of their names, its options also with
 * underscores: `--tls-keylog` and `--trace-tls` stop the start, a wider
 * trust store gives a warning.
 *
 * @param sources - The environment, the transport, the options Node.js
 *   was started with and, for tests, the file functions for the token
 *   file and the folders of state and of keys.
 * @returns The configuration with its report when nothing is wrong, else
 *   the report alone.
 * @throws {TypeError} When the sources or the environment are no plain
 *   record, the options no plain array of strings, a variable that the
 *   loader reads is no string or has a getter, or the transport is
 *   unknown. Never for a wrong value.
 * @example
 * ```ts
 * const result = loadConfig({
 *   environment,
 *   transport: 'stdio',
 *   execArgv: process.execArgv,
 * });
 * if (!result.ok) report(result.report.problems);
 * ```
 */
export function loadConfig(sources: ConfigSources): ConfigResult {
  if (!isRecord(sources)) throw new TypeError(invalidSources);
  const environment = ownData(sources, 'environment');
  const transport = ownData(sources, 'transport');
  const execArgv = ownData(sources, 'execArgv');
  const tokenFiles = ownData(sources, 'tokenFiles');
  const stateDirFiles = ownData(sources, 'stateDirFiles');
  const imageMarkerFiles = ownData(sources, 'imageMarkerFiles');
  const renamedTable = ownData(sources, 'renamedVariables') ?? renamedVariables;
  if (!isRecord(environment)) throw new TypeError(invalidSources);
  if (!isRenamedTable(renamedTable)) throw new TypeError(invalidSources);
  if (tokenFiles !== undefined && !isRecord(tokenFiles)) {
    throw new TypeError(invalidSources);
  }
  if (stateDirFiles !== undefined && !isRecord(stateDirFiles)) {
    throw new TypeError(invalidSources);
  }
  if (imageMarkerFiles !== undefined && !isRecord(imageMarkerFiles)) {
    throw new TypeError(invalidSources);
  }
  const startOptions = execArgv === undefined ? [] : optionList(execArgv);
  if (transport !== 'stdio' && transport !== 'http' && transport !== 'runner') {
    throw new TypeError('The transport is unknown.');
  }
  // The runner of routines (ADR 0033, ADR 0034).
  const runner = transport === 'runner';

  const ranked: Ranked[] = [];
  const add = (
    code: ConfigProblemCode,
    rank: number,
    variable?: string,
    where: { readonly field?: string; readonly line?: number } = {},
  ): void => {
    ranked.push({
      rank,
      name: variable ?? '',
      problem: record({
        code,
        ...(variable === undefined ? {} : { variable }),
        ...(where.field === undefined ? {} : { field: where.field }),
        ...(where.line === undefined ? {} : { line: where.line }),
      }),
    });
  };
  const report = (code: ConfigProblemCode, name: VariableName): void => {
    add(code, variableNames.indexOf(name), name);
  };

  // The snapshot. Only names with the prefix and the variables of Node.js
  // listed above are read at all; the values of others are never touched.
  const given = new Map<VariableName, string>();
  const fromOld: FromOld = new Map();
  const inNodeOptions = new Set<string>();
  // The variables of debug output of the library for YAML that are set,
  // each in capitals, for the file of the policy below.
  const yamlDebug = new Set<string>();
  let trustStoreExtended = false;
  // Whether an option loads code before Ecclium (ADR 0056).
  let preloaded = false;
  // Whether a proxy of the shell, of Node.js or of undici is set, which
  // Ecclium does not use (ADR 0035).
  let environmentProxy = false;
  for (const key of Object.keys(environment)) {
    const prefixed =
      asciiUpper(key.slice(0, variablePrefix.length)) === variablePrefix;
    const node = prefixed ? undefined : nodeVariableOf(key);
    if (!prefixed && node === undefined) continue;
    const value = ownData(environment, key);
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new TypeError(invalidSources);
    if (node === tlsVariableName) {
      if (value === '0') add('tls_check_disabled', tlsRank, tlsVariableName);
      continue;
    }
    if (node === debugVariableName) {
      if (switchesOnDebugOutput(value)) {
        add('debug_output_enabled', debugRank, debugVariableName);
      }
      continue;
    }
    // The library reads them as true for any value but an empty one.
    if ((yamlDebugVariableNames as readonly string[]).includes(node ?? '')) {
      if (isSet(value)) yamlDebug.add(node as string);
      continue;
    }
    if (node === nodeOptionsVariableName) {
      for (const option of nodeOptionsOf(value)) {
        inNodeOptions.add(optionName(option));
      }
      continue;
    }
    if (
      (environmentProxyVariableNames as readonly string[]).includes(node ?? '')
    ) {
      if (isSet(value)) environmentProxy = true;
      continue;
    }
    if (node !== undefined) {
      // A variable of the trust store. Node.js documents only the value 1
      // for NODE_USE_SYSTEM_CA; any value counts, so that a release that
      // takes more is still caught. An empty one does nothing.
      if (isSet(value)) trustStoreExtended = true;
      continue;
    }
    const sorted = sortName(key, renamedTable);
    if (sorted.kind === 'known') given.set(sorted.name, value);
    else if (sorted.kind === 'renamed') noteOld(fromOld, sorted.row, value);
    else add(sorted.code, sorted.rank, sorted.variable);
  }

  // The options of TLS, in NODE_OPTIONS and among those Node.js was started
  // with, compared by name only. Nothing of an option, such as the path
  // after --tls-keylog, reaches the report.
  const startedWith = new Set(startOptions.map(optionName));
  for (const [names, variable] of [
    [inNodeOptions, nodeOptionsVariableName],
    [startedWith, undefined],
  ] as const) {
    if (names.has(tlsKeylogOption)) {
      add('tls_keylog_enabled', keylogRank, variable);
    }
    if (names.has(tlsTraceOption)) {
      add('tls_trace_enabled', traceRank, variable);
    }
    if (debuggerOptions.some((option) => names.has(option))) {
      add('debugger_enabled', debuggerRank, variable);
    }
    if (preloadOptions.some((option) => names.has(option))) preloaded = true;
    if (trustStoreOptions.some((option) => names.has(option))) {
      trustStoreExtended = true;
    }
    if (names.has(environmentProxyOption)) environmentProxy = true;
  }

  const read = (variable: Variable): Read => {
    const value = given.get(variable.name);
    if (value === undefined) return unset;
    // The runner has a rule of its own per variable: it may set the
    // folders and the retention a start over stdio may set, but not what
    // belongs to the local start only (ADR 0033).
    if (
      runner ? !variable.runner : variable.stdioOnly && transport !== 'stdio'
    ) {
      // The token file of the server has a code of its own for the runner,
      // whose text points to the account of the runner (ADR 0023).
      report(
        !runner
          ? 'stdio_only'
          : variable.name === 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE'
            ? 'runner_server_token'
            : 'runner_stdio_only',
        variable.name,
      );
      return invalid;
    }
    if (value === '') {
      report('empty_value', variable.name);
      return invalid;
    }
    if (value.length > variable.maxLength) {
      report('value_too_long', variable.name);
      return invalid;
    }
    return Object.freeze({ state: 'set', value });
  };

  const warnings = new Set<ConfigWarningCode>();
  const settings: SettingReport[] = [];
  // A variable under a former name counts for its current one, with a
  // warning and the former name beside its setting (ADR 0055).
  const renamedFrom = takeRenamed(given, fromOld, (name) => {
    report('renamed_variable_conflict', name);
  });
  if (renamedFrom.size > 0) warnings.add('variable_renamed');
  const setting = (
    key: SettingKey,
    variable: VariableName,
    origin: SettingReport['origin'],
    shown: ShownValue,
  ): void => {
    const old = renamedFrom.get(variable);
    settings.push(
      record({
        key,
        variable,
        origin,
        shown,
        ...(old === undefined ? {} : { renamedFrom: old }),
      }),
    );
  };

  // A boolean or a choice. The value kept is the entry of the table, not
  // the input, and zod is only asked whether the input fits.
  const choose = (name: PlainVariableName): Chosen | undefined => {
    const variable = row(name);
    const result = read(variable);
    if (result.state === 'unset') {
      return variable.defaultValue === undefined
        ? undefined
        : { value: variable.defaultValue, origin: 'default' };
    }
    if (result.state === 'invalid') return undefined;
    const entry = variable.choices.find((choice) => choice === result.value);
    if (entry === undefined || !fitsVariable(name, result.value)) {
      report('invalid_choice', name);
      return undefined;
    }
    return { value: entry, origin: 'environment' };
  };

  const show = (
    key: SettingKey,
    name: VariableName,
    chosen: Chosen | undefined,
    kind: 'boolean' | 'choice',
  ): void => {
    if (chosen === undefined) {
      setting(key, name, 'invalid', shownNone);
    } else if (kind === 'boolean') {
      setting(
        key,
        name,
        chosen.origin,
        record({ kind, value: chosen.value === 'true' }),
      );
    } else {
      setting(key, name, chosen.origin, record({ kind, value: chosen.value }));
    }
  };

  // How owner and rights of the files with a secret are checked, decided
  // before the first of them is read (ADR 0038). relaxed holds only in the
  // official image, recognised by its mark; anywhere else it stops the
  // start, so that a host never relaxes the checks by mistake. The report
  // and the warning follow the token, in the order of the table.
  const secretCheckName = 'ECCLIUM_SECRET_FILE_CHECK';
  const secretCheckChosen = choose(secretCheckName);
  const secretCheckAsked = secretCheckChosen?.value === 'relaxed';
  const secretCheckInImage =
    secretCheckAsked &&
    isOfficialImage(imageMarkerFiles as ImageMarkerFileSystem | undefined);
  const secretFileCheck: SecretFileCheck = secretCheckInImage
    ? 'relaxed'
    : 'strict';

  // The address of the instance.
  const urlName = 'ECCLIUM_CHURCHTOOLS_URL';
  const url = read(row(urlName));
  let origin: string | undefined;
  if (url.state === 'unset') {
    report('url_missing', urlName);
    setting('churchtoolsOrigin', urlName, 'missing', shownNone);
  } else if (url.state === 'invalid') {
    setting('churchtoolsOrigin', urlName, 'invalid', shownNone);
  } else {
    const parsed = parseChurchToolsOrigin(url.value);
    if (parsed.ok) {
      origin = parsed.origin;
      // The origin holds no user, path or IPv6 address, so the only colon
      // after the scheme starts the port.
      const [host = '', port = ''] = origin.slice('https://'.length).split(':');
      setting(
        'churchtoolsOrigin',
        urlName,
        'environment',
        record({ kind: 'origin', host, port }),
      );
    } else {
      report(parsed.code, urlName);
      setting('churchtoolsOrigin', urlName, 'invalid', shownNone);
    }
  }

  // The token, from the file or, over stdio only, from the environment.
  // An empty value is reported as such and counts for nothing else. The
  // runner never holds the token of the server (ADR 0023): its own account
  // comes from the folder of its token files further down, and a file of
  // the server set for it stops its start, so that its container does not
  // keep the token of the server by mistake.
  const fileName = 'ECCLIUM_CHURCHTOOLS_TOKEN_FILE';
  const fileGiven = isSet(given.get(fileName));
  const environmentGiven = isSet(given.get(tokenVariableName));
  const file = read(row(fileName));
  const fromEnvironment = read(row(tokenVariableName));
  if (transport === 'stdio' && environmentGiven) {
    warnings.add('token_from_environment');
  }
  let token: Secret | undefined;
  let tokenVariable: VariableName =
    environmentGiven && !fileGiven ? tokenVariableName : fileName;
  if (runner) {
    // Both are refused by read above, and the file is not opened.
  } else if (fileGiven && environmentGiven) {
    // Neither source wins silently, and the file is not opened.
    report('token_conflict', tokenVariableName);
  } else if (file.state === 'set') {
    const fromFile = readTokenFile(
      file.value,
      (value) => new Secret(value),
      tokenFiles as TokenFileSystem | undefined,
      secretFileCheck,
    );
    if (fromFile.ok) token = fromFile.value;
    else report(fromFile.code, fileName);
  } else if (fromEnvironment.state === 'set') {
    try {
      token = new Secret(fromEnvironment.value);
    } catch {
      // A RangeError with a fixed message; the code is all that counts.
      report('token_invalid', tokenVariableName);
    }
  } else if (file.state === 'unset' && fromEnvironment.state === 'unset') {
    report('token_missing', fileName);
  }
  const tokenSource: 'file' | 'environment' =
    tokenVariable === tokenVariableName && !runner ? 'environment' : 'file';
  if (runner) {
    // Reported with the folder of the token files, further down.
  } else if (token !== undefined) {
    setting('churchtoolsToken', tokenVariable, tokenSource, shownHidden);
  } else {
    if (!fileGiven && !environmentGiven) tokenVariable = fileName;
    const missing =
      given.get(fileName) === undefined &&
      given.get(tokenVariableName) === undefined;
    setting(
      'churchtoolsToken',
      tokenVariable,
      missing ? 'missing' : 'invalid',
      shownNone,
    );
  }

  // Every start that relaxes the check warns; outside the image the start
  // ends (ADR 0038).
  if (secretCheckInImage) warnings.add('secret_file_check_relaxed');
  else if (secretCheckAsked) {
    report('secret_file_check_outside_image', secretCheckName);
  }
  show(
    'secretFileCheck',
    secretCheckName,
    secretCheckAsked && !secretCheckInImage ? undefined : secretCheckChosen,
    'choice',
  );

  // The requests per minute: digits only, checked sign by sign. The value
  // kept is the number, and a refused value never reaches the report.
  const rateName = 'ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE';
  const rateVariable = row(rateName);
  const rateRead = read(rateVariable);
  let rate:
    { readonly value: number; readonly origin: ValueOrigin } | undefined;
  if (rateRead.state === 'unset') {
    rate = { value: Number(rateVariable.defaultValue), origin: 'default' };
  } else if (rateRead.state === 'set') {
    if (fitsVariable(rateName, rateRead.value)) {
      rate = { value: Number(rateRead.value), origin: 'environment' };
    } else {
      report('invalid_integer', rateName);
    }
  }
  setting(
    'churchtoolsRequestsPerMinute',
    rateName,
    rate === undefined ? 'invalid' : rate.origin,
    rate === undefined
      ? shownNone
      : record({ kind: 'integer', value: rate.value }),
  );

  const readOnly = choose('ECCLIUM_READ_ONLY');
  show('readOnly', 'ECCLIUM_READ_ONLY', readOnly, 'boolean');
  // Every start that may write says so (ADR 0029): false is the one switch
  // that lets the write tools in and lets undo and an approval of the
  // queue write. It does not wait for a toolset with write tools, so that
  // the operator hears of the switch before any tool uses it. The runner
  // has no tools and writes with its routines, so it says that instead.
  if (readOnly?.value === 'false') {
    warnings.add(runner ? 'runner_writes_enabled' : 'writes_enabled');
  }

  // off is allowed over stdio only, with a warning on every start. strict
  // needs the key file and refuses the toolset api, both checked below
  // (ADR 0069).
  let redaction = choose('ECCLIUM_REDACTION');
  const strict = redaction?.value === 'strict';
  if (redaction?.value === 'off' && transport !== 'stdio') {
    report(runner ? 'runner_stdio_only' : 'stdio_only', 'ECCLIUM_REDACTION');
    redaction = undefined;
  } else if (redaction?.value === 'off') {
    warnings.add('redaction_off');
  }
  show('redaction', 'ECCLIUM_REDACTION', redaction, 'choice');

  // Persons the account may not see stay out of the assignments to
  // services unless the operator lets them in, which every start says
  // (ADR 0083).
  const names = choose('ECCLIUM_ASSIGNMENT_NAMES');
  show('assignmentNames', 'ECCLIUM_ASSIGNMENT_NAMES', names, 'choice');
  if (names?.value === 'all') warnings.add('assignment_names_all');

  // Absences name reasons such as illness. They stay hidden unless the
  // operator shows them, which every start says (ADR 0067).
  const absences = choose('ECCLIUM_ABSENCE_DETAILS');
  show('absenceDetails', 'ECCLIUM_ABSENCE_DETAILS', absences, 'choice');
  if (absences?.value === 'shown') warnings.add('absence_details_shown');

  // The secret for pseudonyms and, while the operator changes it, the
  // previous one (ADR 0069). Both may stay unset, unless the level is
  // strict, which needs the first. The files get the checks of the token file, and no
  // report holds their paths. The previous one alone, or the same bytes
  // twice, is an error rather than a key change that changes nothing.
  const readKey = (
    name: 'ECCLIUM_PSEUDONYM_KEY_FILE' | 'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE',
  ): {
    readonly given: boolean;
    readonly read: Read;
    readonly key: KeyMaterial | undefined;
  } => {
    const keyRead = read(row(name));
    // A value that passed the checks of every variable, whatever its file
    // holds. An empty or too long value has its own problem.
    const given = keyRead.state === 'set';
    if (keyRead.state !== 'set')
      return { given, read: keyRead, key: undefined };
    const fromFile = readPseudonymKeyFile(
      keyRead.value,
      tokenFiles as TokenFileSystem | undefined,
      secretFileCheck,
    );
    if (fromFile.ok) return { given, read: keyRead, key: fromFile.value };
    report(fromFile.code, name);
    return { given, read: invalid, key: undefined };
  };
  const keyName = 'ECCLIUM_PSEUDONYM_KEY_FILE';
  const previousName = 'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE';
  const current = readKey(keyName);
  const previous = readKey(previousName);
  // strict turns IDs of persons into pseudonyms with this key, so it does
  // not start without one. A file that is set but refused has its own
  // problem (ADR 0069).
  if (strict && current.read.state === 'unset') {
    report('pseudonym_key_missing', keyName);
  }
  // Reported also when the previous file has a problem of its own, so that
  // the operator sees both at once.
  let previousValid = previous.read.state !== 'invalid';
  if (previous.given && !current.given) {
    report('pseudonym_key_previous_without_current', previousName);
    previousValid = false;
  } else if (
    previous.key !== undefined &&
    current.key !== undefined &&
    current.key.sameAs(previous.key)
  ) {
    report('pseudonym_key_same', previousName);
    previousValid = false;
  } else if (previous.key !== undefined && current.key !== undefined) {
    warnings.add('pseudonym_key_change');
  }
  const keyValid = current.read.state !== 'invalid';
  setting(
    'pseudonymKey',
    keyName,
    current.key !== undefined ? 'file' : keyValid ? 'unset' : 'invalid',
    current.key !== undefined ? shownHidden : shownNone,
  );
  setting(
    'pseudonymKeyPrevious',
    previousName,
    previous.key !== undefined && previousValid
      ? 'file'
      : previousValid
        ? 'unset'
        : 'invalid',
    previous.key !== undefined && previousValid ? shownHidden : shownNone,
  );

  // The toolsets. Unlike any other variable, an empty value is valid and
  // means none, as when the variable is not set (ADR 0062). The toolset
  // persons lets the AI assistant see names of persons and groups, which
  // every start says (ADR 0060).
  const toolsetsName = 'ECCLIUM_TOOLSETS';
  const toolsetsRead: Read =
    given.get(toolsetsName) === ''
      ? Object.freeze({ state: 'set', value: '' })
      : read(row(toolsetsName));
  let toolsets:
    | { readonly value: readonly ToolsetName[]; readonly origin: ValueOrigin }
    | undefined;
  if (toolsetsRead.state === 'unset') {
    toolsets = { value: Object.freeze([]), origin: 'default' };
  } else if (toolsetsRead.state === 'set') {
    const list = readToolsetList(toolsetsRead.value);
    if (list === undefined || !fitsVariable(toolsetsName, toolsetsRead.value)) {
      report('invalid_toolsets', toolsetsName);
    } else {
      toolsets = { value: list, origin: 'environment' };
    }
  }
  if (toolsets?.value.includes('persons') === true) {
    warnings.add('persons_toolset_enabled');
  }
  // The assignments to services name persons as well (ADR 0064).
  if (toolsets?.value.includes('events') === true) {
    warnings.add('events_toolset_enabled');
  }
  // The escape hatch passes on whole answers, not fixed fields (ADR 0067).
  // Their schema is unknown, so strict could not keep its promise for
  // them and refuses the toolset (ADR 0069).
  if (toolsets?.value.includes('api') === true) {
    warnings.add('api_toolset_enabled');
    if (strict) report('redaction_strict_with_api', toolsetsName);
  }
  setting(
    'toolsets',
    toolsetsName,
    toolsets === undefined ? 'invalid' : toolsets.origin,
    toolsets === undefined
      ? shownNone
      : record({ kind: 'list', values: toolsets.value }),
  );

  // The folder of state may stay unset: then there is no audit file. A set
  // one is only looked at, never created, and the start checks its folder
  // audit and the file again before it writes (ADR 0028).
  const stateDirName = 'ECCLIUM_STATE_DIR';
  const stateDirRead = read(row(stateDirName));
  let stateDir: string | undefined;
  let stateDirValid = true;
  if (stateDirRead.state === 'unset') {
    // The server over HTTP needs it like the runner: its audit file, its
    // counters and the last use of its tokens live there (ADR 0028,
    // ADR 0074).
    if (transport === 'http') {
      report('http_state_dir_required', stateDirName);
      stateDirValid = false;
    }
    setting(
      'stateDir',
      stateDirName,
      runner || transport === 'http' ? 'missing' : 'unset',
      shownNone,
    );
  } else if (stateDirRead.state === 'invalid') {
    stateDirValid = false;
    setting('stateDir', stateDirName, 'invalid', shownNone);
  } else {
    const checked = checkStateDir(
      stateDirRead.value,
      stateDirFiles as StateDirFileSystem | undefined,
    );
    if (checked.ok) {
      stateDir = stateDirRead.value;
      setting(
        'stateDir',
        stateDirName,
        'environment',
        record({ kind: 'path', value: stateDir }),
      );
    } else {
      report(checked.code, stateDirName);
      stateDirValid = false;
      setting('stateDir', stateDirName, 'invalid', shownNone);
    }
  }

  // Over stdio, the tools of these toolsets need the folder of the audit
  // file (ADR 0028, ADR 0060). Reported here already, so that `ecclium
  // config check` names it before a start. A folder that is set but
  // refused has its own problem.
  if (
    transport === 'stdio' &&
    toolsets?.value.some((name) => toolsetsWithAuditFile.includes(name)) ===
      true &&
    stateDirRead.state === 'unset'
  ) {
    report('toolsets_without_state_dir', stateDirName);
  }

  // Writing needs the folder of state (ADR 0029): the audit file, the
  // snapshots, the queue and the counters of the policy live there.
  // Without it a write would end with policy_denied each time, so the start
  // refuses up front and offers no write tool that could never write. The
  // folder of the kill switches is checked further below, once the folders
  // it must not overlap are read. The runner and the server over HTTP write
  // with the same folders as a server over stdio (ADR 0073).
  const writing = readOnly?.value === 'false';
  // The runner and the server over HTTP need the folder in any case and
  // report it so above and below.
  if (writing && transport === 'stdio' && stateDirRead.state === 'unset') {
    report('writes_without_state_dir', stateDirName);
  }

  // The folder of the day keys (ADR 0031). Every write keeps a snapshot of
  // what it changes, encrypted with a day key from this folder, so the
  // server writes only with it. Reading needs none, but a folder that is
  // set is checked all the same: the start then destroys the day keys past
  // their retention. Like the folder of state it is only looked at here.
  // It must not be the folder of state or lie in it, because a backup of
  // that folder would then hold the keys that open its snapshots, also
  // those that were destroyed. Nor may the folder of state lie in it:
  // then the folder of a purpose could be the folder of state itself, and
  // keeping the folder of keys out of a backup would keep the audit out as
  // well. Compared as text: both paths passed as absolute and normalised,
  // and the folders above them are trusted.
  const keysDirName = 'ECCLIUM_KEYS_DIR';
  const keysDirRead = read(row(keysDirName));
  let keysDir: string | undefined;
  let keysDirValid = true;
  if (keysDirRead.state === 'unset') {
    if (writing) {
      report('keys_dir_required', keysDirName);
      keysDirValid = false;
      setting('keysDir', keysDirName, 'missing', shownNone);
    } else {
      setting('keysDir', keysDirName, 'unset', shownNone);
    }
  } else if (keysDirRead.state === 'invalid') {
    keysDirValid = false;
    setting('keysDir', keysDirName, 'invalid', shownNone);
  } else {
    const value = keysDirRead.value;
    const stateDirValue =
      stateDirRead.state === 'set' ? stateDirRead.value : undefined;
    const files = stateDirFiles as StateDirFileSystem | undefined;
    const both =
      isNormalizedAbsolutePath(value) &&
      stateDirValue !== undefined &&
      isNormalizedAbsolutePath(stateDirValue)
        ? { keys: value, state: stateDirValue }
        : undefined;
    // As written first, without looking at the disk; then with the links
    // resolved, as a link above one folder may lead into the other.
    type Folders = { readonly keys: string; readonly state: string };
    const codeOf = (paths: Folders | undefined) =>
      paths === undefined
        ? undefined
        : liesWithin(paths.keys, paths.state)
          ? ('keys_dir_in_state_dir' as const)
          : liesWithin(paths.state, paths.keys)
            ? ('state_dir_in_keys_dir' as const)
            : undefined;
    const resolved = (): Folders | undefined => {
      if (both === undefined) return undefined;
      const keys = resolvedPath(both.keys, files);
      const state = resolvedPath(both.state, files);
      return keys === undefined || state === undefined
        ? undefined
        : { keys, state };
    };
    const code = codeOf(both) ?? codeOf(resolved());
    const checked =
      code === undefined
        ? checkKeysDir(value, files)
        : ({ ok: false, code } as const);
    if (checked.ok) {
      keysDir = value;
      setting(
        'keysDir',
        keysDirName,
        'environment',
        record({ kind: 'path', value: keysDir }),
      );
    } else {
      report(checked.code, keysDirName);
      keysDirValid = false;
      setting('keysDir', keysDirName, 'invalid', shownNone);
    }
  }

  // The folder of the kill switches (ADR 0029). Over stdio it is the
  // folder stop of the folder of state unless the variable names another;
  // the runner requires the variable, and so does the server over HTTP when
  // it writes, so that a container without it never looks into a folder
  // stop that someone made in its volume and misses the switches the
  // operator made on the host (ADR 0036, ADR 0073). A server over HTTP
  // that only reads needs no kill switch and gets no folder. A variable that is
  // set but refused never falls back to the folder stop. The folder may lie
  // in the folder of state, as stop does, or elsewhere, such as /config/stop
  // in the container, but it is neither the folder of state nor holds it,
  // and it neither lies in a folder Ecclium fills there nor overlaps the
  // folders of keys and of the token files. Compared as text, like the
  // folder of keys. The disk is looked at only while Ecclium writes; a
  // folder that goes away later stops writing at the next look.
  const killSwitchName = 'ECCLIUM_KILL_SWITCH_DIR';
  const killSwitchRead = read(row(killSwitchName));
  const killSwitchGiven =
    killSwitchRead.state === 'set' &&
    fitsVariable(killSwitchName, killSwitchRead.value)
      ? killSwitchRead.value
      : undefined;
  const filledFolders = Object.values(stateFolders).filter(
    (part) => part !== stateFolders.stop,
  );
  const killSwitchOverlaps = (value: string): boolean => {
    const state =
      stateDirRead.state === 'set' &&
      isNormalizedAbsolutePath(stateDirRead.value)
        ? stateDirRead.value
        : undefined;
    // The folder of the token files as given: it is read further below.
    const separate = [
      keysDirRead.state === 'set' ? keysDirRead.value : undefined,
      given.get('ECCLIUM_RUNNER_TOKENS_DIR'),
    ].filter(
      (folder): folder is string =>
        folder !== undefined && isNormalizedAbsolutePath(folder),
    );
    return (
      (state !== undefined &&
        (liesWithin(state, value) ||
          filledFolders.some((part) =>
            liesWithin(value, `${state === '/' ? '' : state}/${part}`),
          ))) ||
      separate.some(
        (folder) => liesWithin(value, folder) || liesWithin(folder, value),
      )
    );
  };
  let killSwitchDir: string | undefined;
  let killSwitchDirValid = killSwitchRead.state !== 'invalid';
  let killSwitchOrigin: ValueOrigin = 'environment';
  if (killSwitchRead.state === 'set') {
    if (killSwitchGiven === undefined) {
      report('kill_switch_dir_invalid', killSwitchName);
      killSwitchDirValid = false;
    } else if (killSwitchOverlaps(killSwitchGiven)) {
      report('kill_switch_dir_overlap', killSwitchName);
      killSwitchDirValid = false;
    } else {
      killSwitchDir = killSwitchGiven;
    }
  } else if (killSwitchRead.state === 'unset') {
    if (runner) {
      report('kill_switch_dir_required', killSwitchName);
      killSwitchDirValid = false;
    } else if (transport === 'http') {
      if (writing) {
        report('http_kill_switch_dir_required', killSwitchName);
        killSwitchDirValid = false;
      }
    } else if (stateDir !== undefined) {
      killSwitchDir = `${stateDir === '/' ? '' : stateDir}/${stateFolders.stop}`;
      killSwitchOrigin = 'default';
    }
  }
  if (writing && killSwitchDir !== undefined) {
    // Named by the variable the folder comes from.
    const name = killSwitchOrigin === 'default' ? stateDirName : killSwitchName;
    const checked = checkKillSwitchDir(
      killSwitchDir,
      stateDirFiles as StateDirFileSystem | undefined,
    );
    if (checked === 'missing') report('writes_without_stop_dir', name);
    if (checked === 'writable') report('kill_switch_dir_writable', name);
  }
  setting(
    'killSwitchDir',
    killSwitchName,
    killSwitchDir !== undefined
      ? killSwitchOrigin
      : !killSwitchDirValid
        ? killSwitchRead.state === 'unset'
          ? 'missing'
          : 'invalid'
        : 'unset',
    killSwitchDir !== undefined
      ? record({ kind: 'path', value: killSwitchDir })
      : shownNone,
  );

  // The snapshots of writes (ADR 0031), on by default. Turned off, no
  // write can be taken back, which every start that writes says. A server
  // that only reads keeps none either way, so it says nothing.
  const snapshots = choose('ECCLIUM_SNAPSHOTS');
  show('snapshots', 'ECCLIUM_SNAPSHOTS', snapshots, 'choice');
  if (snapshots?.value === 'off' && readOnly?.value === 'false') {
    warnings.add('snapshots_off');
  }

  // How a write gets confirmed (ADR 0029). The table holds the default
  // over stdio; over HTTP the echo holds only when the operator sets it,
  // so there the default is elicitation-or-queue, and echo-allowed set on
  // purpose warns on every start. The warning does not wait for a start
  // that writes, so that the operator learns of the choice before a
  // server writes with it.
  const confirmationName = 'ECCLIUM_WRITE_CONFIRMATION';
  let confirmation = choose(confirmationName);
  if (confirmation?.origin === 'default' && transport === 'http') {
    confirmation = { value: defaultHttpWriteConfirmation, origin: 'default' };
  }
  show('writeConfirmation', confirmationName, confirmation, 'choice');
  if (
    confirmation?.origin === 'environment' &&
    confirmation.value === 'echo-allowed' &&
    transport === 'http'
  ) {
    warnings.add('echo_over_http');
  }

  // The zone of the texts of times (ADR 0029, ADR 0055). It may stay unset,
  // then the texts show UTC. The value kept is the one given, and zod is
  // only asked whether it fits.
  const timeZoneName = 'ECCLIUM_TIME_ZONE';
  const timeZoneRead = read(row(timeZoneName));
  let timeZone: string | undefined;
  let timeZoneValid = timeZoneRead.state !== 'invalid';
  if (timeZoneRead.state === 'set') {
    if (fitsVariable(timeZoneName, timeZoneRead.value)) {
      timeZone = timeZoneRead.value;
    } else {
      report('time_zone_invalid', timeZoneName);
      timeZoneValid = false;
    }
  }
  setting(
    'timeZone',
    timeZoneName,
    timeZone !== undefined
      ? 'environment'
      : !timeZoneValid
        ? 'invalid'
        : runner
          ? 'missing'
          : 'unset',
    timeZone !== undefined
      ? record({ kind: 'choice', value: timeZone })
      : shownNone,
  );

  // The retention of the audit files: digits only, checked sign by sign.
  // Below a year every start warns, and without the folder of state there
  // is nothing to delete, which every start says (ADR 0028).
  const retentionName = 'ECCLIUM_AUDIT_RETENTION_MONTHS';
  const retentionVariable = row(retentionName);
  const retentionRead = read(retentionVariable);
  let retention:
    { readonly value: number; readonly origin: ValueOrigin } | undefined;
  if (retentionRead.state === 'unset') {
    retention = {
      value: Number(retentionVariable.defaultValue),
      origin: 'default',
    };
  } else if (retentionRead.state === 'set') {
    if (fitsVariable(retentionName, retentionRead.value)) {
      retention = { value: Number(retentionRead.value), origin: 'environment' };
    } else {
      report('invalid_retention', retentionName);
    }
  }
  if (retention?.origin === 'environment' && stateDirRead.state === 'unset') {
    warnings.add('audit_retention_without_state_dir');
  } else if (
    retention !== undefined &&
    retention.value < recommendedRetentionMonths
  ) {
    warnings.add('audit_retention_short');
  }
  setting(
    'auditRetentionMonths',
    retentionName,
    retention === undefined ? 'invalid' : retention.origin,
    retention === undefined
      ? shownNone
      : record({ kind: 'integer', value: retention.value }),
  );

  // The policy (ADR 0032). It is read also when the server only reads,
  // because the read budget comes from it, and without the variable the
  // default policy applies. The file gets checks like the token file, and
  // a problem names the field or the line, never a value. While the
  // library for YAML would write the file to stdout, it is not read.
  const policyName = 'ECCLIUM_POLICY_FILE';
  const policyRead = read(row(policyName));
  // The policy, the folder of the routines and the file of the providers
  // all name files in YAML; each variable of debug output is reported once
  // for all of them.
  let yamlDebugReported = false;
  const reportYamlDebug = (): void => {
    if (yamlDebugReported) return;
    yamlDebugReported = true;
    for (const name of yamlDebugVariableNames) {
      if (yamlDebug.has(name)) {
        add('yaml_debug_output_enabled', yamlDebugRank, name);
      }
    }
  };
  let policy: Policy | undefined;
  if (policyRead.state === 'unset') {
    policy = defaultPolicy;
    setting('policy', policyName, runner ? 'missing' : 'default', shownNone);
  } else if (policyRead.state === 'invalid') {
    setting('policy', policyName, 'invalid', shownNone);
  } else if (yamlDebug.size > 0) {
    reportYamlDebug();
    setting('policy', policyName, 'invalid', shownNone);
  } else {
    const fromFile = readPolicyFile(
      policyRead.value,
      tokenFiles as PolicyFileSystem | undefined,
      isoDateOf(systemClock.now()),
    );
    if (fromFile.ok) {
      policy = fromFile.policy;
      setting(
        'policy',
        policyName,
        'file',
        record({ kind: 'path', value: policyRead.value }),
      );
    } else {
      add(fromFile.code, variableNames.indexOf(policyName), policyName, {
        ...(fromFile.field === undefined ? {} : { field: fromFile.field }),
        ...(fromFile.line === undefined ? {} : { line: fromFile.line }),
      });
      setting('policy', policyName, 'invalid', shownNone);
    }
  }

  // Every start that may write names the standing approvals that still run
  // (ADR 0085). The runner has none, its routines bring their own proof.
  const approvals = (policy?.interactive.targets ?? []).flatMap(
    (entry) => entry.standing ?? [],
  );
  const today = approvals.length > 0 ? isoDateOf(systemClock.now()) : undefined;
  const standing = approvals.filter(
    ({ until }) => today !== undefined && until >= today,
  );
  if (!runner && readOnly?.value === 'false' && standing.length > 0) {
    if (confirmation?.value === 'queue' || snapshots?.value === 'off') {
      warnings.add('standing_approval_resting');
    } else {
      warnings.add('standing_approval');
      if (
        transport === 'http' &&
        standing.some(({ identity }) => identity.startsWith('oauth:'))
      ) {
        warnings.add('standing_approval_oauth');
      }
    }
  }

  // The secret behind the check codes of the marking (ADR 0032). It may
  // stay unset; the file gets the checks of the token file, and no report
  // holds its path. The key of the pseudonyms in its place would tie two
  // secrets with other lives together, so the same bytes stop the start.
  const markerKeyName = 'ECCLIUM_MARKER_KEY_FILE';
  const markerKeyRead = read(row(markerKeyName));
  let markerKey: KeyMaterial | undefined;
  let markerKeyValid = markerKeyRead.state !== 'invalid';
  if (markerKeyRead.state === 'set') {
    const fromFile = readMarkerKeyFile(
      markerKeyRead.value,
      tokenFiles as TokenFileSystem | undefined,
      secretFileCheck,
    );
    if (!fromFile.ok) {
      report(fromFile.code, markerKeyName);
      markerKeyValid = false;
    } else if (
      [current.key, previous.key].some(
        (other) => other !== undefined && fromFile.value.sameAs(other),
      )
    ) {
      report('marker_key_same', markerKeyName);
      markerKeyValid = false;
    } else {
      markerKey = fromFile.value;
    }
  }
  // A server that writes to the wiki marks every page and section it adds,
  // with this key and whom to ask from the policy, so it does not start
  // without either (ADR 0032). A file that is set but refused has its own
  // problem.
  // A runner that may write writes its sections into the wiki, whatever
  // its toolsets: they choose the tools of a server, not the routines.
  const writesToWiki =
    readOnly?.value === 'false' &&
    (runner || toolsets?.value.includes('wiki') === true);
  if (writesToWiki && markerKeyRead.state === 'unset') {
    report('marker_key_missing', markerKeyName);
    markerKeyValid = false;
  }
  // A runner without the file of the policy hears of the file itself,
  // further down.
  if (
    writesToWiki &&
    policy !== undefined &&
    policy.interactive.inquiriesTo === undefined &&
    !(runner && policyRead.state === 'unset')
  ) {
    report('inquiries_missing', policyName);
  }
  setting(
    'markerKey',
    markerKeyName,
    markerKey !== undefined
      ? 'file'
      : markerKeyValid
        ? 'unset'
        : markerKeyRead.state === 'unset'
          ? 'missing'
          : 'invalid',
    markerKey !== undefined ? shownHidden : shownNone,
  );

  // The folder of the routines (ADR 0033). Only the runner reads it, so
  // the start checks the form of the path and nothing on disk. While the
  // library for YAML would write each routine to stdout, the start stops,
  // as for the policy.
  const routinesName = 'ECCLIUM_ROUTINES_DIR';
  const routinesRead = read(row(routinesName));
  let routinesDir: string | undefined;
  let routinesDirValid = routinesRead.state !== 'invalid';
  if (routinesRead.state === 'set') {
    if (!fitsVariable(routinesName, routinesRead.value)) {
      report('routines_dir_invalid', routinesName);
      routinesDirValid = false;
    } else if (yamlDebug.size > 0) {
      reportYamlDebug();
      routinesDirValid = false;
    } else {
      routinesDir = routinesRead.value;
    }
  }
  setting(
    'routinesDir',
    routinesName,
    routinesDir !== undefined
      ? 'environment'
      : !routinesDirValid
        ? 'invalid'
        : runner
          ? 'missing'
          : 'unset',
    routinesDir !== undefined
      ? record({ kind: 'path', value: routinesDir })
      : shownNone,
  );

  // The providers of language models (ADR 0033). The file is read and
  // checked at the start like the policy, so that a provider outside
  // Switzerland and the EEA without a basis of transfer stops every start
  // and `ecclium config check` shows each problem with its field. The
  // files of the keys are not read here.
  const providersName = 'ECCLIUM_PROVIDERS_FILE';
  const providersRead = read(row(providersName));
  let providers: readonly ProviderSettings[] | undefined;
  let providersValid = providersRead.state !== 'invalid';
  if (providersRead.state === 'set') {
    if (yamlDebug.size > 0) {
      reportYamlDebug();
      providersValid = false;
    } else {
      const fromFile = readProvidersFile(
        providersRead.value,
        tokenFiles as PolicyFileSystem | undefined,
      );
      if (fromFile.ok) {
        providers = fromFile.providers;
      } else {
        add(
          fromFile.code,
          variableNames.indexOf(providersName),
          providersName,
          {
            ...(fromFile.field === undefined ? {} : { field: fromFile.field }),
            ...(fromFile.line === undefined ? {} : { line: fromFile.line }),
          },
        );
        providersValid = false;
      }
    }
  }
  setting(
    'providers',
    providersName,
    providers !== undefined ? 'file' : providersValid ? 'unset' : 'invalid',
    providers !== undefined && providersRead.state === 'set'
      ? record({ kind: 'path', value: providersRead.value })
      : shownNone,
  );

  // The folder of the token files of the runner (ADR 0033). The runner
  // reads a file in it for each run, and the approval of an entry of a run
  // reads one as well. A set folder is only looked at, like the folder of
  // state: nobody but the user may write in it, because whoever can could
  // put the file of a wider account in place of a narrow one. The runner
  // needs it, for its own account if for nothing else.
  const runnerTokensName = 'ECCLIUM_RUNNER_TOKENS_DIR';
  const runnerTokensRead = read(row(runnerTokensName));
  let runnerTokensDir: string | undefined;
  let runnerTokensDirValid = runnerTokensRead.state !== 'invalid';
  if (runnerTokensRead.state === 'set') {
    if (!fitsVariable(runnerTokensName, runnerTokensRead.value)) {
      report('runner_tokens_dir_invalid', runnerTokensName);
      runnerTokensDirValid = false;
    } else {
      const value = runnerTokensRead.value;
      const stateDirValue =
        stateDirRead.state === 'set' ? stateDirRead.value : undefined;
      // In the folder of state, the login tokens would go into every backup
      // of it, as the day keys would (ADR 0031). Compared as text, like the
      // folder of keys.
      const checked =
        stateDirValue !== undefined &&
        isNormalizedAbsolutePath(stateDirValue) &&
        liesWithin(value, stateDirValue)
          ? ({ ok: false, code: 'runner_tokens_dir_in_state_dir' } as const)
          : checkRunnerTokensDir(
              value,
              stateDirFiles as StateDirFileSystem | undefined,
              secretFileCheck,
            );
      if (checked.ok) {
        runnerTokensDir = value;
      } else {
        report(checked.code, runnerTokensName);
        runnerTokensDirValid = false;
      }
    }
  } else if (runner && runnerTokensRead.state === 'unset') {
    report('runner_tokens_dir_required', runnerTokensName);
    runnerTokensDirValid = false;
  }
  setting(
    'runnerTokensDir',
    runnerTokensName,
    runnerTokensDir !== undefined
      ? 'environment'
      : runnerTokensDirValid
        ? 'unset'
        : runnerTokensRead.state === 'unset'
          ? 'missing'
          : 'invalid',
    runnerTokensDir !== undefined
      ? record({ kind: 'path', value: runnerTokensDir })
      : shownNone,
  );

  // The token of the runner is that of its own account, `ct_token_runner`
  // (ADR 0023). Before the first run, the start checks the file of every
  // other account the policy names, so that a run never meets a file it
  // refuses only then. The token of such a file is dropped once the start
  // has compared it with the others: each run reads it anew (ADR 0033). A
  // problem names the field of the first entry with the alias, never the
  // path or the alias itself.
  if (runner) {
    if (runnerTokensDir !== undefined) {
      const own = readRunnerToken(
        runnerTokensDir,
        runnerOwnAlias,
        tokenFiles as TokenFileSystem | undefined,
        secretFileCheck,
      );
      // Two aliases with one token are one account: the rights of the one
      // reach the routines of the other, and `ecclium doctor` judges them
      // twice as if apart (ADR 0033). Compared in constant time.
      const read: Secret[] = [];
      if (own.ok) {
        token = own.value;
        read.push(own.value);
      } else report(runnerTokenCodeOf(own.code), runnerTokensName);
      const checked = new Set<string>([runnerOwnAlias]);
      for (const [index, entry] of (policy?.unattended ?? []).entries()) {
        if (checked.has(entry.credential)) continue;
        checked.add(entry.credential);
        const other = readRunnerToken(
          runnerTokensDir,
          entry.credential,
          tokenFiles as TokenFileSystem | undefined,
          secretFileCheck,
        );
        if (!other.ok) {
          add(
            runnerTokenCodeOf(other.code),
            variableNames.indexOf(runnerTokensName),
            runnerTokensName,
            { field: `unattended[${String(index)}].credential` },
          );
        } else if (read.some((seen) => sameSecret(seen, other.value))) {
          warnings.add('runner_tokens_same');
        } else read.push(other.value);
      }
    }
    setting(
      'churchtoolsToken',
      runnerTokensName,
      token !== undefined
        ? 'file'
        : runnerTokensRead.state === 'unset'
          ? 'missing'
          : 'invalid',
      token !== undefined ? shownHidden : shownNone,
    );
  }

  // The folder of the drafts of the channel file and the file of the
  // notices after a run (ADR 0033). Only the runner writes them, and it
  // prepares the folder and the file itself, so the start checks the form
  // of the path and nothing on disk, as for the routines. Neither is
  // required, also not for the runner: only a routine with the channel
  // file needs one. Neither names YAML, so the variables of debug output
  // of the library for YAML play no part.
  // Neither may lie in or hold a folder of Ecclium whose files a draft or
  // a line of a notice would spoil or that holds a secret: the folders of
  // state that hold the audit, the counters, the snapshots, the queue, the
  // locks and the kill switches, the folder of state itself, the folder of
  // keys, the folder of the token files and the folder of the kill switches
  // the variable names. A line appended to an audit file would break its
  // chain, one appended to a token file the account.
  // A folder of drafts beside these in the folder of state, such as
  // /data/output, stays allowed. Compared as text, like the folder of keys.
  const guardedFolders = (): {
    readonly state: string | undefined;
    readonly folders: readonly string[];
  } => {
    const given = (value: string | undefined): string | undefined =>
      value !== undefined && isNormalizedAbsolutePath(value)
        ? value
        : undefined;
    const state = given(
      stateDirRead.state === 'set' ? stateDirRead.value : undefined,
    );
    const others = [
      given(keysDirRead.state === 'set' ? keysDirRead.value : undefined),
      given(
        runnerTokensRead.state === 'set' ? runnerTokensRead.value : undefined,
      ),
      killSwitchGiven,
    ].filter((value): value is string => value !== undefined);
    return {
      state,
      folders: [
        ...others,
        ...(state === undefined
          ? []
          : Object.values(stateFolders).map(
              (part) => `${state === '/' ? '' : state}/${part}`,
            )),
      ],
    };
  };
  const overlaps = (value: string): boolean => {
    const { state, folders } = guardedFolders();
    return (
      (state !== undefined && liesWithin(state, value)) ||
      folders.some(
        (folder) => liesWithin(value, folder) || liesWithin(folder, value),
      )
    );
  };
  const formOnlyPath = (
    key: 'draftsDir' | 'notifyFile' | 'metricsFile',
    name:
      | 'ECCLIUM_DRAFTS_DIR'
      | 'ECCLIUM_NOTIFY_FILE'
      | 'ECCLIUM_RUNNER_METRICS_FILE',
    code: 'drafts_dir_invalid' | 'notify_file_invalid' | 'metrics_file_invalid',
    overlapCode:
      'drafts_dir_overlap' | 'notify_file_overlap' | 'metrics_file_overlap',
    taken: readonly (string | undefined)[] = [],
    within: readonly (string | undefined)[] = [],
  ): { readonly value: string | undefined; readonly valid: boolean } => {
    const pathRead = read(row(name));
    if (pathRead.state === 'unset') {
      setting(key, name, 'unset', shownNone);
      return { value: undefined, valid: true };
    }
    if (
      pathRead.state === 'set' &&
      fitsVariable(name, pathRead.value) &&
      (overlaps(pathRead.value) ||
        taken.includes(pathRead.value) ||
        within.some(
          (folder) =>
            folder !== undefined && liesWithin(pathRead.value, folder),
        ))
    ) {
      report(overlapCode, name);
      setting(key, name, 'invalid', shownNone);
      return { value: undefined, valid: false };
    }
    if (pathRead.state === 'set' && fitsVariable(name, pathRead.value)) {
      setting(
        key,
        name,
        'environment',
        record({ kind: 'path', value: pathRead.value }),
      );
      return { value: pathRead.value, valid: true };
    }
    if (pathRead.state === 'set') report(code, name);
    setting(key, name, 'invalid', shownNone);
    return { value: undefined, valid: false };
  };
  const drafts = formOnlyPath(
    'draftsDir',
    'ECCLIUM_DRAFTS_DIR',
    'drafts_dir_invalid',
    'drafts_dir_overlap',
  );
  // A line appended to the file of the ping would break its address.
  const notify = formOnlyPath(
    'notifyFile',
    'ECCLIUM_NOTIFY_FILE',
    'notify_file_invalid',
    'notify_file_overlap',
    [given.get('ECCLIUM_RUNNER_PING_URL_FILE')],
  );
  // The metrics file is replaced whole after each pass, so it may also not
  // be the file of the notices, whose lines it would wipe out, the folder
  // of the drafts, a file of the policy, the providers, a key or the token
  // of the server, nor lie in the folder of the routines (ADR 0033).
  const metrics = formOnlyPath(
    'metricsFile',
    'ECCLIUM_RUNNER_METRICS_FILE',
    'metrics_file_invalid',
    'metrics_file_overlap',
    [
      notify.value,
      drafts.value,
      given.get('ECCLIUM_POLICY_FILE'),
      given.get('ECCLIUM_PROVIDERS_FILE'),
      given.get('ECCLIUM_PSEUDONYM_KEY_FILE'),
      given.get('ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE'),
      given.get('ECCLIUM_MARKER_KEY_FILE'),
      given.get('ECCLIUM_CHURCHTOOLS_TOKEN_FILE'),
      given.get('ECCLIUM_RUNNER_PING_URL_FILE'),
    ],
    [given.get('ECCLIUM_ROUTINES_DIR')],
  );

  // The address of the ping of the runner (ADR 0009). Its path works like
  // a secret, so it comes from a file with the checks of the token file,
  // and the report shows its host and port, never its path or that of the
  // file. Only the runner reads the file, at its start; a server never
  // pings and checks the form of the path alone, like the metrics file.
  const pingName = 'ECCLIUM_RUNNER_PING_URL_FILE';
  const pingRead = read(row(pingName));
  let runnerPingUrl: Secret | undefined;
  let runnerPingOrigin: string | undefined;
  let pingValid = pingRead.state !== 'invalid';
  if (pingRead.state === 'unset') {
    setting('runnerPingUrl', pingName, 'unset', shownNone);
  } else if (pingRead.state === 'invalid') {
    setting('runnerPingUrl', pingName, 'invalid', shownNone);
  } else if (!runner) {
    if (fitsVariable(pingName, pingRead.value)) {
      setting('runnerPingUrl', pingName, 'environment', shownHidden);
    } else {
      pingValid = false;
      report('ping_url_file_relative', pingName);
      setting('runnerPingUrl', pingName, 'invalid', shownNone);
    }
  } else {
    const fromFile = readPingUrlFile(
      pingRead.value,
      tokenFiles as TokenFileSystem | undefined,
      secretFileCheck,
    );
    if (fromFile.ok) {
      runnerPingUrl = fromFile.value.url;
      runnerPingOrigin = fromFile.value.origin;
      setting(
        'runnerPingUrl',
        pingName,
        'file',
        record({
          kind: 'origin',
          host: fromFile.value.host,
          port: fromFile.value.port,
        }),
      );
    } else {
      pingValid = false;
      report(fromFile.code, pingName);
      setting('runnerPingUrl', pingName, 'invalid', shownNone);
    }
  }

  // What the runner needs besides the server (ADR 0033, ADR 0034): the
  // zone its schedules reckon in, a file of the policy, the folder of its
  // routines and the folder of state, where the memory of its runs, its
  // locks and its audit file live. Each is reported where it is missing,
  // so that `ecclium config check` names all of them at once.
  if (runner) {
    if (timeZoneRead.state === 'unset') {
      report('runner_time_zone_required', timeZoneName);
    }
    if (policyRead.state === 'unset') {
      report('runner_policy_required', policyName);
    }
    if (routinesRead.state === 'unset') {
      report('runner_routines_dir_required', routinesName);
    }
    if (stateDirRead.state === 'unset') {
      report('runner_state_dir_required', stateDirName);
    }
  }

  // A wider trust store stays allowed for an instance with a certificate
  // of its own authority, with a warning on every start (ADR 0056).
  if (trustStoreExtended) warnings.add('trust_store_extended');
  if (preloaded) warnings.add('preload_option_set');

  // The proxy of every transport of the process and the switch for a
  // runner without one (ADR 0035). The runner starts only with one of
  // them, so that a runner without a boundary in the network is always a
  // choice that shows; the server and the commands need neither.
  const proxyName = 'ECCLIUM_EGRESS_PROXY';
  const proxyRead = read(row(proxyName));
  let egressProxy: string | undefined;
  let proxyValid = proxyRead.state !== 'invalid';
  if (proxyRead.state === 'unset') {
    setting('egressProxy', proxyName, 'unset', shownNone);
  } else if (proxyRead.state === 'invalid') {
    setting('egressProxy', proxyName, 'invalid', shownNone);
  } else {
    const parsed = parseEgressProxy(proxyRead.value);
    if (parsed.ok && fitsVariable(proxyName, proxyRead.value)) {
      egressProxy = parsed.proxy;
      setting(
        'egressProxy',
        proxyName,
        'environment',
        record({ kind: 'proxy', host: parsed.host, port: parsed.port }),
      );
    } else {
      proxyValid = false;
      report('egress_proxy_invalid', proxyName);
      setting('egressProxy', proxyName, 'invalid', shownNone);
    }
  }
  const egressName = 'ECCLIUM_EGRESS';
  const egressRead = read(row(egressName));
  let egressOff = false;
  let egressValid = egressRead.state !== 'invalid';
  if (egressRead.state === 'unset') {
    setting('egress', egressName, 'unset', shownNone);
  } else if (egressRead.state === 'invalid') {
    setting('egress', egressName, 'invalid', shownNone);
  } else if (
    egressRead.value === 'off' &&
    fitsVariable(egressName, egressRead.value)
  ) {
    egressOff = true;
    setting(
      'egress',
      egressName,
      'environment',
      record({ kind: 'choice', value: 'off' }),
    );
  } else {
    egressValid = false;
    report('invalid_choice', egressName);
    setting('egress', egressName, 'invalid', shownNone);
  }
  if (egressOff && egressProxy !== undefined) {
    report('egress_off_with_proxy', egressName);
  }
  if (runner && proxyRead.state === 'unset' && egressRead.state === 'unset') {
    report('runner_egress_required', proxyName);
  }
  if (runner && egressOff && egressProxy === undefined) {
    warnings.add('egress_off');
  }
  if (environmentProxy) warnings.add('environment_proxy_ignored');

  // The targets in the local network (ADR 0035). Each must be the origin
  // of ChurchTools or of the endpoint of a provider, so that the list of
  // the proxy never names a target the configuration does not reach. A
  // refused address or file of the providers has its own problem, so the
  // targets are compared only with origins that passed.
  const lanName = 'ECCLIUM_EGRESS_ALLOW_LAN';
  const lanRead = read(row(lanName));
  let egressAllowLan: readonly string[] = Object.freeze([]);
  let lanValid = lanRead.state !== 'invalid';
  if (lanRead.state === 'unset') {
    setting('egressAllowLan', lanName, 'unset', shownNone);
  } else if (lanRead.state === 'invalid') {
    setting('egressAllowLan', lanName, 'invalid', shownNone);
  } else {
    const targets = fitsVariable(lanName, lanRead.value)
      ? readAllowLanList(lanRead.value)
      : undefined;
    if (targets === undefined) {
      lanValid = false;
      report('egress_allow_lan_invalid', lanName);
    } else if (origin !== undefined && providersValid) {
      const known = new Set<string>([origin]);
      for (const provider of providers ?? []) {
        const endpoint = parseModelEndpoint(provider.endpoint);
        if (endpoint.ok) known.add(endpoint.origin);
      }
      if (targets.some((target) => !known.has(target))) {
        lanValid = false;
        report('egress_allow_lan_unknown', lanName);
      }
    }
    if (lanValid && targets !== undefined) {
      egressAllowLan = targets;
      setting(
        'egressAllowLan',
        lanName,
        'environment',
        record({
          kind: 'targets',
          values: Object.freeze(
            targets.map((target) => {
              const [host = '', port = '443'] = target
                .slice('https://'.length)
                .split(':');
              return record({ host, port });
            }),
          ),
        }),
      );
    } else {
      setting('egressAllowLan', lanName, 'invalid', shownNone);
    }
  }
  // Without a proxy the list does nothing for the runner. The server says
  // nothing: it has no boundary in the network either way and shares the
  // file of the environment with the runner.
  if (runner && egressOff && egressAllowLan.length > 0) {
    warnings.add('egress_allow_lan_unused');
  }

  // The file of the bearer tokens (ADR 0074): only the form of its path
  // here. The runner refuses the variable through its row. Over HTTP the
  // issuer of the OAuth mode is the other way to sign in, so with it the
  // file may stay unset.
  const httpTokensName = 'ECCLIUM_HTTP_TOKENS_FILE';
  const httpTokensRead = read(row(httpTokensName));
  const oauthIssuerGiven = given.has('ECCLIUM_OAUTH_ISSUER');
  let httpTokensFile: string | undefined;
  let httpTokensValid = true;
  if (httpTokensRead.state === 'unset') {
    setting(
      'httpTokensFile',
      httpTokensName,
      transport === 'http' && !oauthIssuerGiven ? 'missing' : 'unset',
      shownNone,
    );
  } else if (
    httpTokensRead.state === 'set' &&
    fitsVariable(httpTokensName, httpTokensRead.value)
  ) {
    httpTokensFile = httpTokensRead.value;
    setting(
      'httpTokensFile',
      httpTokensName,
      'environment',
      record({ kind: 'path', value: httpTokensRead.value }),
    );
  } else {
    if (httpTokensRead.state === 'set') {
      report('http_tokens_file_invalid', httpTokensName);
    }
    httpTokensValid = false;
    setting('httpTokensFile', httpTokensName, 'invalid', shownNone);
  }

  // The server over HTTP needs the file of its tokens or the OAuth mode:
  // there is no way in without a sign-in (ADR 0037, ADR 0074). An issuer
  // that is set but refused reports its own problem.
  if (
    transport === 'http' &&
    httpTokensRead.state === 'unset' &&
    !oauthIssuerGiven
  ) {
    report('http_sign_in_required', httpTokensName);
    httpTokensValid = false;
  }

  // The address and port of the server over HTTP and the hosts a request
  // may name (ADR 0073). Every start checks their form, and only the start
  // over HTTP whether they fit together: an address beyond loopback
  // without a list would answer for the names of loopback on a port others
  // can reach. The runner refuses them through their rows.
  const addressName = 'ECCLIUM_HTTP_ADDRESS';
  const addressVariable = row(addressName);
  const addressRead = read(addressVariable);
  let httpAddress: Chosen | undefined;
  if (addressRead.state === 'unset') {
    httpAddress =
      addressVariable.defaultValue === undefined
        ? undefined
        : { value: addressVariable.defaultValue, origin: 'default' };
  } else if (addressRead.state === 'set') {
    if (fitsVariable(addressName, addressRead.value)) {
      httpAddress = { value: addressRead.value, origin: 'environment' };
    } else {
      report('http_address_invalid', addressName);
    }
  }
  setting(
    'httpAddress',
    addressName,
    httpAddress === undefined ? 'invalid' : httpAddress.origin,
    httpAddress === undefined
      ? shownNone
      : record({ kind: 'address', value: httpAddress.value }),
  );

  const portName = 'ECCLIUM_HTTP_PORT';
  const portVariable = row(portName);
  const portRead = read(portVariable);
  let httpPort:
    { readonly value: number; readonly origin: ValueOrigin } | undefined;
  if (portRead.state === 'unset') {
    httpPort = { value: Number(portVariable.defaultValue), origin: 'default' };
  } else if (portRead.state === 'set') {
    if (fitsVariable(portName, portRead.value)) {
      httpPort = { value: Number(portRead.value), origin: 'environment' };
    } else {
      report('http_port_invalid', portName);
    }
  }
  setting(
    'httpPort',
    portName,
    httpPort === undefined ? 'invalid' : httpPort.origin,
    httpPort === undefined
      ? shownNone
      : record({ kind: 'integer', value: httpPort.value }),
  );

  const hostsName = 'ECCLIUM_ALLOWED_HOSTS';
  const hostsRead = read(row(hostsName));
  let allowedHosts: readonly AllowedHost[] | undefined;
  let hostsValid = hostsRead.state !== 'invalid';
  if (hostsRead.state === 'unset') {
    setting('allowedHosts', hostsName, 'unset', shownNone);
  } else if (hostsRead.state === 'invalid') {
    setting('allowedHosts', hostsName, 'invalid', shownNone);
  } else {
    // The schema asks the same grammar; the result is read here only for
    // the entries. A problem names no entry, only that the list is wrong.
    const parsed = fitsVariable(hostsName, hostsRead.value)
      ? parseAllowedHosts(hostsRead.value)
      : undefined;
    if (parsed?.ok === true) {
      allowedHosts = parsed.hosts;
      setting(
        'allowedHosts',
        hostsName,
        'environment',
        record({
          kind: 'hosts',
          values: Object.freeze(
            parsed.hosts.map((host) =>
              record({
                name: host.name,
                port: host.port === undefined ? '' : String(host.port),
              }),
            ),
          ),
        }),
      );
    } else {
      hostsValid = false;
      report('allowed_hosts_invalid', hostsName);
      setting('allowedHosts', hostsName, 'invalid', shownNone);
    }
  }
  if (
    transport === 'http' &&
    httpAddress !== undefined &&
    !loopbackBindAddresses.includes(httpAddress.value) &&
    hostsRead.state === 'unset'
  ) {
    report('http_address_needs_allowed_hosts', addressName);
  }

  // The rate limit of the server over HTTP (ADR 0073): the proxies whose
  // X-Forwarded-For counts and the two limits. Every start checks their
  // form, only the start over HTTP uses them, and the runner refuses them
  // through their rows. A refused list names the place of its entry in no
  // report, only that the list is wrong.
  const proxiesName = 'ECCLIUM_TRUSTED_PROXIES';
  const proxiesRead = read(row(proxiesName));
  let trustedProxies: readonly IpRange[] = Object.freeze([]);
  let proxiesValid = proxiesRead.state !== 'invalid';
  if (proxiesRead.state === 'unset') {
    setting('trustedProxies', proxiesName, 'unset', shownNone);
  } else if (proxiesRead.state === 'invalid') {
    setting('trustedProxies', proxiesName, 'invalid', shownNone);
  } else {
    const parsed = fitsVariable(proxiesName, proxiesRead.value)
      ? parseTrustedProxies(proxiesRead.value)
      : undefined;
    if (parsed?.ok === true) {
      trustedProxies = parsed.ranges;
      setting(
        'trustedProxies',
        proxiesName,
        'environment',
        record({
          kind: 'ranges',
          values: Object.freeze(
            parsed.ranges.map(
              (range) =>
                `${formatIpAddress(range.address)}/${String(range.prefix)}`,
            ),
          ),
        }),
      );
    } else {
      proxiesValid = false;
      report('trusted_proxies_invalid', proxiesName);
      setting('trustedProxies', proxiesName, 'invalid', shownNone);
    }
  }
  // Behind a reverse proxy without this list, every client counts as the
  // address of the proxy. A server beyond loopback is usually behind one,
  // so the start says so, without stopping: a server reached directly
  // needs no list.
  if (
    transport === 'http' &&
    httpAddress !== undefined &&
    !loopbackBindAddresses.includes(httpAddress.value) &&
    proxiesRead.state === 'unset'
  ) {
    warnings.add('http_no_trusted_proxies');
  }

  // The limits: digits only, checked sign by sign, no value turns them
  // off. The value kept is the number.
  const limitOf = (
    name:
      | 'ECCLIUM_HTTP_REQUESTS_PER_MINUTE'
      | 'ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE',
    key: 'httpRequestsPerMinute' | 'httpFailedSignInsPerMinute',
  ): { readonly value: number; readonly origin: ValueOrigin } | undefined => {
    const variable = row(name);
    const limitRead = read(variable);
    let limit:
      { readonly value: number; readonly origin: ValueOrigin } | undefined;
    if (limitRead.state === 'unset') {
      limit = { value: Number(variable.defaultValue), origin: 'default' };
    } else if (limitRead.state === 'set') {
      if (fitsVariable(name, limitRead.value)) {
        limit = { value: Number(limitRead.value), origin: 'environment' };
      } else {
        report('invalid_integer', name);
      }
    }
    setting(
      key,
      name,
      limit === undefined ? 'invalid' : limit.origin,
      limit === undefined
        ? shownNone
        : record({ kind: 'integer', value: limit.value }),
    );
    return limit;
  };
  const httpRequests = limitOf(
    'ECCLIUM_HTTP_REQUESTS_PER_MINUTE',
    'httpRequestsPerMinute',
  );
  const httpFailedSignIns = limitOf(
    'ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE',
    'httpFailedSignInsPerMinute',
  );

  // The second port of the server over HTTP, for /metrics without a
  // sign-in, its address and the hosts a request to it may name
  // (ADR 0073). Every start checks their form, like those of the server,
  // and only the start over HTTP with a port of the metrics whether they
  // fit: the port the server takes already cannot serve both, and an
  // address beyond loopback without a list would answer for the names of
  // loopback on a port others can reach. Without a port the address and
  // the hosts are unused. The runner refuses them through their rows.
  const metricsPortName = 'ECCLIUM_HTTP_METRICS_PORT';
  const metricsPortRead = read(row(metricsPortName));
  // Undefined is no port, not a refused one, so validity has a flag.
  let httpMetricsPort: number | undefined;
  let metricsPortValid = metricsPortRead.state !== 'invalid';
  if (metricsPortRead.state === 'unset') {
    setting('httpMetricsPort', metricsPortName, 'unset', shownNone);
  } else if (
    metricsPortRead.state === 'set' &&
    fitsVariable(metricsPortName, metricsPortRead.value)
  ) {
    httpMetricsPort = Number(metricsPortRead.value);
    setting(
      'httpMetricsPort',
      metricsPortName,
      'environment',
      record({ kind: 'integer', value: httpMetricsPort }),
    );
  } else {
    if (metricsPortRead.state === 'set') {
      report('http_metrics_port_invalid', metricsPortName);
    }
    metricsPortValid = false;
    setting('httpMetricsPort', metricsPortName, 'invalid', shownNone);
  }

  const metricsAddressName = 'ECCLIUM_HTTP_METRICS_ADDRESS';
  const metricsAddressVariable = row(metricsAddressName);
  const metricsAddressRead = read(metricsAddressVariable);
  let httpMetricsAddress: Chosen | undefined;
  if (metricsAddressRead.state === 'unset') {
    httpMetricsAddress =
      metricsAddressVariable.defaultValue === undefined
        ? undefined
        : { value: metricsAddressVariable.defaultValue, origin: 'default' };
  } else if (metricsAddressRead.state === 'set') {
    if (fitsVariable(metricsAddressName, metricsAddressRead.value)) {
      httpMetricsAddress = {
        value: metricsAddressRead.value,
        origin: 'environment',
      };
    } else {
      report('http_metrics_address_invalid', metricsAddressName);
    }
  }
  setting(
    'httpMetricsAddress',
    metricsAddressName,
    httpMetricsAddress === undefined ? 'invalid' : httpMetricsAddress.origin,
    httpMetricsAddress === undefined
      ? shownNone
      : record({ kind: 'address', value: httpMetricsAddress.value }),
  );

  const metricsHostsName = 'ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS';
  const metricsHostsRead = read(row(metricsHostsName));
  let metricsAllowedHosts: readonly AllowedHost[] | undefined;
  let metricsHostsValid = metricsHostsRead.state !== 'invalid';
  if (metricsHostsRead.state === 'unset') {
    setting('metricsAllowedHosts', metricsHostsName, 'unset', shownNone);
  } else if (metricsHostsRead.state === 'invalid') {
    setting('metricsAllowedHosts', metricsHostsName, 'invalid', shownNone);
  } else {
    // As for the hosts of the server: a problem names no entry, only that
    // the list is wrong.
    const parsed = fitsVariable(metricsHostsName, metricsHostsRead.value)
      ? parseAllowedHosts(metricsHostsRead.value)
      : undefined;
    if (parsed?.ok === true) {
      metricsAllowedHosts = parsed.hosts;
      setting(
        'metricsAllowedHosts',
        metricsHostsName,
        'environment',
        record({
          kind: 'hosts',
          values: Object.freeze(
            parsed.hosts.map((host) =>
              record({
                name: host.name,
                port: host.port === undefined ? '' : String(host.port),
              }),
            ),
          ),
        }),
      );
    } else {
      metricsHostsValid = false;
      report('metrics_allowed_hosts_invalid', metricsHostsName);
      setting('metricsAllowedHosts', metricsHostsName, 'invalid', shownNone);
    }
  }
  if (transport === 'http' && httpMetricsPort !== undefined) {
    if (httpPort !== undefined && httpMetricsPort === httpPort.value) {
      report('http_metrics_port_taken', metricsPortName);
    }
    if (
      httpMetricsAddress !== undefined &&
      !loopbackBindAddresses.includes(httpMetricsAddress.value) &&
      metricsHostsRead.state === 'unset'
    ) {
      report('http_metrics_address_needs_allowed_hosts', metricsAddressName);
    }
  }

  // The OAuth mode of the server over HTTP (ADR 0074). Every start checks
  // the form of its values; only the start over HTTP uses them and checks
  // whether they fit together: the issuer and the address of the server
  // only as a pair, no other value of the mode without the issuer, so that
  // none stays without effect unnoticed, two different scopes, and an
  // address whose host and port the server takes in Host, so that a typo
  // ends the start and not the first sign-in with 403. The runner refuses
  // them through their rows.
  const issuerName = 'ECCLIUM_OAUTH_ISSUER';
  const issuerRead = read(row(issuerName));
  const parsedIssuer =
    issuerRead.state === 'set' && fitsVariable(issuerName, issuerRead.value)
      ? parseOAuthIssuer(issuerRead.value)
      : undefined;
  let issuer: { readonly value: string; readonly origin: string } | undefined;
  if (issuerRead.state === 'unset') {
    setting('oauthIssuer', issuerName, 'unset', shownNone);
  } else if (parsedIssuer?.ok === true) {
    issuer = { value: parsedIssuer.issuer, origin: parsedIssuer.origin };
    setting(
      'oauthIssuer',
      issuerName,
      'environment',
      record({ kind: 'issuer', value: parsedIssuer.issuer }),
    );
  } else {
    if (issuerRead.state === 'set') {
      report('oauth_issuer_invalid', issuerName);
    }
    setting('oauthIssuer', issuerName, 'invalid', shownNone);
  }

  const resourceName = 'ECCLIUM_OAUTH_RESOURCE';
  const resourceRead = read(row(resourceName));
  const resource =
    resourceRead.state === 'set' &&
    fitsVariable(resourceName, resourceRead.value)
      ? parseOAuthResource(resourceRead.value)
      : undefined;
  if (resourceRead.state === 'unset') {
    setting(
      'oauthResource',
      resourceName,
      transport === 'http' && issuerRead.state !== 'unset'
        ? 'missing'
        : 'unset',
      shownNone,
    );
  } else if (resource !== undefined) {
    setting(
      'oauthResource',
      resourceName,
      'environment',
      record({
        kind: 'resource',
        scheme: resource.scheme,
        host: resource.host.name,
        port:
          resource.host.port === undefined ? '' : String(resource.host.port),
      }),
    );
  } else {
    if (resourceRead.state === 'set') {
      report('oauth_resource_invalid', resourceName);
    }
    setting('oauthResource', resourceName, 'invalid', shownNone);
  }

  const algorithmsName = 'ECCLIUM_OAUTH_ALGORITHMS';
  const algorithmsRead = read(row(algorithmsName));
  let algorithms:
    | {
        readonly value: readonly OAuthAlgorithm[];
        readonly origin: ValueOrigin;
      }
    | undefined;
  if (algorithmsRead.state === 'unset') {
    algorithms = { value: defaultOAuthAlgorithms, origin: 'default' };
  } else if (algorithmsRead.state === 'set') {
    // The schema asks the same reading; it runs here only for the list.
    const list = fitsVariable(algorithmsName, algorithmsRead.value)
      ? readOAuthAlgorithmList(algorithmsRead.value)
      : undefined;
    if (list === undefined) {
      report('oauth_algorithms_invalid', algorithmsName);
    } else {
      algorithms = { value: list, origin: 'environment' };
    }
  }
  setting(
    'oauthAlgorithms',
    algorithmsName,
    algorithms === undefined ? 'invalid' : algorithms.origin,
    algorithms === undefined
      ? shownNone
      : record({ kind: 'list', values: algorithms.value }),
  );

  const allowJwtTypeName = 'ECCLIUM_OAUTH_ALLOW_JWT_TYP';
  const allowJwtType = choose(allowJwtTypeName);
  show('oauthAllowJwtType', allowJwtTypeName, allowJwtType, 'boolean');

  // A name of a scope is shown as it is: it names a right of the sign-in
  // service, never a person or an installation.
  const scopeOf = (
    name: 'ECCLIUM_OAUTH_SCOPE_READ' | 'ECCLIUM_OAUTH_SCOPE_WRITE',
    key: 'oauthScopeRead' | 'oauthScopeWrite',
  ): Chosen | undefined => {
    const variable = row(name);
    const result = read(variable);
    let chosen: Chosen | undefined;
    if (result.state === 'unset') {
      chosen =
        variable.defaultValue === undefined
          ? undefined
          : { value: variable.defaultValue, origin: 'default' };
    } else if (result.state === 'set') {
      if (fitsVariable(name, result.value)) {
        chosen = { value: result.value, origin: 'environment' };
      } else {
        report('oauth_scope_invalid', name);
      }
    }
    show(key, name, chosen, 'choice');
    return chosen;
  };
  const scopeRead = scopeOf('ECCLIUM_OAUTH_SCOPE_READ', 'oauthScopeRead');
  const scopeWrite = scopeOf('ECCLIUM_OAUTH_SCOPE_WRITE', 'oauthScopeWrite');

  // The one other origin of the keys, for a sign-in service whose keys do
  // not lie on the origin of its issuer (ADR 0074).
  const keysOriginName = 'ECCLIUM_OAUTH_KEYS_ORIGIN';
  const keysOriginRead = read(row(keysOriginName));
  const parsedKeysOrigin =
    keysOriginRead.state === 'set' &&
    fitsVariable(keysOriginName, keysOriginRead.value)
      ? parseChurchToolsOrigin(keysOriginRead.value)
      : undefined;
  let keysOrigin: string | undefined;
  let keysOriginValid = true;
  if (keysOriginRead.state === 'unset') {
    setting('oauthKeysOrigin', keysOriginName, 'unset', shownNone);
  } else if (parsedKeysOrigin?.ok === true) {
    keysOrigin = parsedKeysOrigin.origin;
    // The origin holds no user, path or IPv6 address, so the only colon
    // after the scheme starts the port.
    const [host = '', port = ''] = keysOrigin
      .slice('https://'.length)
      .split(':');
    setting(
      'oauthKeysOrigin',
      keysOriginName,
      'environment',
      record({ kind: 'origin', host, port }),
    );
  } else {
    keysOriginValid = false;
    if (keysOriginRead.state === 'set') {
      report('oauth_keys_origin_invalid', keysOriginName);
    }
    setting('oauthKeysOrigin', keysOriginName, 'invalid', shownNone);
  }

  let oauth: OAuthSettings | undefined;
  if (transport === 'http') {
    if (issuerRead.state === 'unset') {
      for (const name of [
        resourceName,
        algorithmsName,
        allowJwtTypeName,
        'ECCLIUM_OAUTH_SCOPE_READ',
        'ECCLIUM_OAUTH_SCOPE_WRITE',
        keysOriginName,
      ] as const) {
        if (given.has(name)) report('oauth_issuer_required', name);
      }
    } else if (resourceRead.state === 'unset') {
      report('oauth_resource_required', resourceName);
    }
    // The check of a JWT could not tell the two scopes apart.
    if (
      scopeRead !== undefined &&
      scopeWrite !== undefined &&
      scopeRead.value === scopeWrite.value
    ) {
      report('oauth_scopes_same', 'ECCLIUM_OAUTH_SCOPE_WRITE');
    }
    // A refused list of hosts or port reports its own problem.
    if (
      resource !== undefined &&
      httpPort !== undefined &&
      hostsValid &&
      !oauthResourceHostAllowed(resource.host, allowedHosts, httpPort.value)
    ) {
      report('oauth_resource_host_not_allowed', resourceName);
    }
    if (
      issuer !== undefined &&
      resource !== undefined &&
      algorithms !== undefined &&
      allowJwtType !== undefined &&
      scopeRead !== undefined &&
      scopeWrite !== undefined &&
      keysOriginValid
    ) {
      oauth = record({
        issuer: issuer.value,
        issuerOrigin: issuer.origin,
        resource: resource.resource,
        algorithms: algorithms.value,
        allowJwtType: allowJwtType.value === 'true',
        scopes: record({ read: scopeRead.value, write: scopeWrite.value }),
        keysOrigin,
      });
    }
  }

  // The subject must fit the pattern, and the placeholder of the audit is
  // refused although it fits.
  const subjectName = 'ECCLIUM_STDIO_SUBJECT';
  const subjectVariable = row(subjectName);
  const subjectRead = read(subjectVariable);
  let subject: Chosen | undefined;
  if (subjectRead.state === 'unset') {
    subject =
      subjectVariable.defaultValue === undefined
        ? undefined
        : { value: subjectVariable.defaultValue, origin: 'default' };
  } else if (subjectRead.state === 'set') {
    if (!fitsVariable(subjectName, subjectRead.value)) {
      report('subject_invalid', subjectName);
    } else if (
      (reservedStdioSubjects as readonly string[]).includes(subjectRead.value)
    ) {
      report('subject_reserved', subjectName);
    } else {
      subject = { value: subjectRead.value, origin: 'environment' };
    }
  }
  show('stdioSubject', subjectName, subject, 'choice');

  const logLevel = choose('ECCLIUM_LOG_LEVEL');
  show('logLevel', 'ECCLIUM_LOG_LEVEL', logLevel, 'choice');

  // A stable sort: by rank, then by name in code units.
  const sorted = ranked.sort(
    (left, right) =>
      left.rank - right.rank ||
      (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
  );
  const problems = Object.freeze(
    sorted.slice(0, maxReportedProblems).map((entry) => entry.problem),
  );
  const configReport: ConfigReport = record({
    transport,
    settings: Object.freeze(settings),
    problems,
    omittedProblems: sorted.length - problems.length,
    warnings: Object.freeze([...warnings]),
  });

  if (
    sorted.length > 0 ||
    origin === undefined ||
    token === undefined ||
    rate === undefined ||
    readOnly === undefined ||
    redaction === undefined ||
    names === undefined ||
    absences === undefined ||
    !keyValid ||
    !previousValid ||
    toolsets === undefined ||
    !stateDirValid ||
    !keysDirValid ||
    !killSwitchDirValid ||
    snapshots === undefined ||
    confirmation === undefined ||
    !timeZoneValid ||
    retention === undefined ||
    policy === undefined ||
    !markerKeyValid ||
    !routinesDirValid ||
    !providersValid ||
    !runnerTokensDirValid ||
    !drafts.valid ||
    !notify.valid ||
    !metrics.valid ||
    !pingValid ||
    !proxyValid ||
    !egressValid ||
    !lanValid ||
    !httpTokensValid ||
    httpAddress === undefined ||
    httpPort === undefined ||
    !hostsValid ||
    !proxiesValid ||
    httpRequests === undefined ||
    httpFailedSignIns === undefined ||
    !metricsPortValid ||
    httpMetricsAddress === undefined ||
    !metricsHostsValid ||
    subject === undefined ||
    logLevel === undefined
  ) {
    return record({ ok: false as const, report: configReport });
  }
  return record({
    ok: true as const,
    config: record({
      transport,
      churchtoolsOrigin: origin,
      churchtoolsToken: token,
      tokenSource,
      secretFileCheck,
      churchtoolsRequestsPerMinute: rate.value,
      readOnly: readOnly.value === 'true',
      redaction: redaction.value as RedactionLevel,
      assignmentNames: names.value as AssignmentNames,
      absenceDetails: absences.value as AbsenceDetails,
      pseudonymKey: current.key,
      pseudonymKeyPrevious: previous.key,
      toolsets: toolsets.value,
      stateDir,
      keysDir,
      killSwitchDir,
      snapshots: snapshots.value === 'on',
      writeConfirmation: confirmation.value as WriteConfirmation,
      timeZone,
      auditRetentionMonths: retention.value,
      policy,
      markerKey,
      routinesDir,
      providers,
      runnerTokensDir,
      draftsDir: drafts.value,
      notifyFile: notify.value,
      metricsFile: metrics.value,
      runnerPingUrl,
      runnerPingOrigin,
      egressProxy,
      egressOff,
      egressAllowLan,
      httpTokensFile,
      httpAddress: httpAddress.value,
      httpPort: httpPort.value,
      allowedHosts,
      trustedProxies,
      httpRequestsPerMinute: httpRequests.value,
      httpFailedSignInsPerMinute: httpFailedSignIns.value,
      httpMetricsPort,
      httpMetricsAddress: httpMetricsAddress.value,
      metricsAllowedHosts,
      oauth,
      stdioSubject: subject.value,
      logLevel: logLevel.value as LogLevel,
    }),
    report: configReport,
  });
}

/**
 * The configuration of `ecclium audit verify` and `ecclium audit show`
 * (ADR 0028): the folder of state and the retention, nothing more.
 */
export interface AuditConfig {
  /** The checked folder of state, an absolute normalised path. */
  readonly stateDir: string;
  /** The retention of the audit files in whole months, 1 to 120. */
  readonly auditRetentionMonths: number;
}

/** The configuration of the audit commands, or the problems that stop them. */
export type AuditConfigResult =
  | { readonly ok: true; readonly config: AuditConfig }
  | {
      readonly ok: false;
      /** The first {@link maxReportedProblems} problems. */
      readonly problems: readonly ConfigProblem[];
      /** The problems beyond them. */
      readonly omittedProblems: number;
    };

/** What the loader of the audit commands reads. */
export interface AuditConfigSources {
  /** The environment, which the loader never changes. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The file functions for the folder of state, only for tests. */
  readonly stateDirFiles?: StateDirFileSystem;
  /**
   * The table of renamed variables, only for tests; the one of the core
   * when absent.
   */
  readonly renamedVariables?: readonly RenamedVariable[];
}

/**
 * Loads the configuration of the commands that read the audit files. It
 * sorts every name with the prefix as the start does, so that an unknown,
 * miscased or later name stops them as well, but it reads the value of
 * `ECCLIUM_STATE_DIR` and `ECCLIUM_AUDIT_RETENTION_MONTHS` alone. It needs
 * neither the address of ChurchTools nor the token and never opens the
 * token file; the variables of Node.js play no part. The folder of state
 * must be set and passes the same checks as at the start.
 *
 * @param sources - The environment and, for tests, the file functions for
 *   the folder of state.
 * @returns The folder and the retention, or the problems.
 * @throws {TypeError} When the sources or the environment are no plain
 *   record, or a variable with the prefix is no string or has a getter.
 *   Never for a wrong value.
 * @example
 * ```ts
 * const loaded = loadAuditConfig({ environment });
 * if (loaded.ok) openAuditFolder({ stateDir: loaded.config.stateDir });
 * ```
 */
export function loadAuditConfig(
  sources: AuditConfigSources,
): AuditConfigResult {
  if (!isRecord(sources)) throw new TypeError(invalidSources);
  const environment = ownData(sources, 'environment');
  const stateDirFiles = ownData(sources, 'stateDirFiles');
  const renamedTable = ownData(sources, 'renamedVariables') ?? renamedVariables;
  if (!isRecord(environment)) throw new TypeError(invalidSources);
  if (stateDirFiles !== undefined && !isRecord(stateDirFiles)) {
    throw new TypeError(invalidSources);
  }
  if (!isRenamedTable(renamedTable)) throw new TypeError(invalidSources);

  const ranked: Ranked[] = [];
  const add = (
    code: ConfigProblemCode,
    rank: number,
    variable?: string,
  ): void => {
    ranked.push({
      rank,
      name: variable ?? '',
      problem: record(variable === undefined ? { code } : { code, variable }),
    });
  };
  const report = (code: ConfigProblemCode, name: VariableName): void => {
    add(code, variableNames.indexOf(name), name);
  };

  const given = new Map<VariableName, string>();
  const fromOld: FromOld = new Map();
  for (const key of Object.keys(environment)) {
    if (asciiUpper(key.slice(0, variablePrefix.length)) !== variablePrefix) {
      continue;
    }
    const value = ownData(environment, key);
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new TypeError(invalidSources);
    const sorted = sortName(key, renamedTable);
    if (sorted.kind === 'known') given.set(sorted.name, value);
    else if (sorted.kind === 'renamed') noteOld(fromOld, sorted.row, value);
    else add(sorted.code, sorted.rank, sorted.variable);
  }
  takeRenamed(given, fromOld, (name) => {
    report('renamed_variable_conflict', name);
  });

  const read = (variable: Variable): Read => {
    const value = given.get(variable.name);
    if (value === undefined) return unset;
    if (value === '') {
      report('empty_value', variable.name);
      return invalid;
    }
    if (value.length > variable.maxLength) {
      report('value_too_long', variable.name);
      return invalid;
    }
    return Object.freeze({ state: 'set', value });
  };

  // The folder must be set: without it there are no audit files to read.
  const stateDirName = 'ECCLIUM_STATE_DIR';
  const stateDirRead = read(row(stateDirName));
  let stateDir: string | undefined;
  if (stateDirRead.state === 'unset') {
    report('state_dir_required', stateDirName);
  } else if (stateDirRead.state === 'set') {
    const checked = checkStateDir(
      stateDirRead.value,
      stateDirFiles as StateDirFileSystem | undefined,
    );
    if (checked.ok) stateDir = stateDirRead.value;
    else report(checked.code, stateDirName);
  }

  const retentionName = 'ECCLIUM_AUDIT_RETENTION_MONTHS';
  const retentionVariable = row(retentionName);
  const retentionRead = read(retentionVariable);
  let retention: number | undefined;
  if (retentionRead.state === 'unset') {
    retention = Number(retentionVariable.defaultValue);
  } else if (retentionRead.state === 'set') {
    if (fitsVariable(retentionName, retentionRead.value)) {
      retention = Number(retentionRead.value);
    } else {
      report('invalid_retention', retentionName);
    }
  }

  if (ranked.length > 0 || stateDir === undefined || retention === undefined) {
    const sorted = ranked.sort(
      (left, right) =>
        left.rank - right.rank ||
        (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
    );
    const problems = Object.freeze(
      sorted.slice(0, maxReportedProblems).map((entry) => entry.problem),
    );
    return record({
      ok: false as const,
      problems,
      omittedProblems: sorted.length - problems.length,
    });
  }
  return record({
    ok: true as const,
    config: record({ stateDir, auditRetentionMonths: retention }),
  });
}

/**
 * The configuration of `ecclium token` (ADR 0074): the file of the bearer
 * tokens and, when set, the folder of state, in which the server keeps the
 * day each token was last used.
 */
export interface TokenCommandConfig {
  /** The file of the tokens, an absolute normalised path. */
  readonly httpTokensFile: string;
  /**
   * The checked folder of state, an absolute normalised path, when
   * `ECCLIUM_STATE_DIR` is set. Without it `list` cannot name a last use.
   */
  readonly stateDir?: string;
}

/** The configuration of `ecclium token`, or the problems that stop it. */
export type TokenCommandConfigResult =
  | { readonly ok: true; readonly config: TokenCommandConfig }
  | {
      readonly ok: false;
      /** The first {@link maxReportedProblems} problems. */
      readonly problems: readonly ConfigProblem[];
      /** The problems beyond them. */
      readonly omittedProblems: number;
    };

/** What the loader of `ecclium token` reads. */
export interface TokenCommandConfigSources {
  /** The environment, which the loader never changes. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The file functions for the folder of state, only for tests. */
  readonly stateDirFiles?: StateDirFileSystem;
  /**
   * The table of renamed variables, only for tests; the one of the core
   * when absent.
   */
  readonly renamedVariables?: readonly RenamedVariable[];
}

/**
 * Loads the configuration of the commands for the bearer tokens. It sorts
 * every name with the prefix as the start does, so that an unknown,
 * miscased or later name stops them as well, but it reads the value of
 * `ECCLIUM_HTTP_TOKENS_FILE` alone, which must be set, and the one of
 * `ECCLIUM_STATE_DIR`, which may be set and then passes the same checks as
 * at the start. It needs neither the address of ChurchTools nor the token
 * and never opens a file; the variables of Node.js play no part.
 *
 * @param sources - The environment and, for tests, the file functions for
 *   the folder of state.
 * @returns The path of the file and the folder of state, or the problems.
 * @throws {TypeError} When the sources or the environment are no plain
 *   record, or a variable with the prefix is no string or has a getter.
 *   Never for a wrong value.
 * @example
 * ```ts
 * const loaded = loadTokenCommandConfig({ environment });
 * if (loaded.ok) readBearerTokensFile(loaded.config.httpTokensFile);
 * ```
 */
export function loadTokenCommandConfig(
  sources: TokenCommandConfigSources,
): TokenCommandConfigResult {
  if (!isRecord(sources)) throw new TypeError(invalidSources);
  const environment = ownData(sources, 'environment');
  const stateDirFiles = ownData(sources, 'stateDirFiles');
  const renamedTable = ownData(sources, 'renamedVariables') ?? renamedVariables;
  if (!isRecord(environment)) throw new TypeError(invalidSources);
  if (stateDirFiles !== undefined && !isRecord(stateDirFiles)) {
    throw new TypeError(invalidSources);
  }
  if (!isRenamedTable(renamedTable)) throw new TypeError(invalidSources);

  const ranked: Ranked[] = [];
  const add = (
    code: ConfigProblemCode,
    rank: number,
    variable?: string,
  ): void => {
    ranked.push({
      rank,
      name: variable ?? '',
      problem: record(variable === undefined ? { code } : { code, variable }),
    });
  };
  const report = (code: ConfigProblemCode, name: VariableName): void => {
    add(code, variableNames.indexOf(name), name);
  };

  const given = new Map<VariableName, string>();
  const fromOld: FromOld = new Map();
  for (const key of Object.keys(environment)) {
    if (asciiUpper(key.slice(0, variablePrefix.length)) !== variablePrefix) {
      continue;
    }
    const value = ownData(environment, key);
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new TypeError(invalidSources);
    const sorted = sortName(key, renamedTable);
    if (sorted.kind === 'known') given.set(sorted.name, value);
    else if (sorted.kind === 'renamed') noteOld(fromOld, sorted.row, value);
    else add(sorted.code, sorted.rank, sorted.variable);
  }
  takeRenamed(given, fromOld, (name) => {
    report('renamed_variable_conflict', name);
  });

  // The folder of state is optional: with it `list` names the last use of
  // each token, which the server keeps there (ADR 0074).
  const stateDirName = 'ECCLIUM_STATE_DIR';
  const stateDirValue = given.get(stateDirName);
  let stateDir: string | undefined;
  if (stateDirValue === '') {
    report('empty_value', stateDirName);
  } else if (
    stateDirValue !== undefined &&
    stateDirValue.length > row(stateDirName).maxLength
  ) {
    report('value_too_long', stateDirName);
  } else if (stateDirValue !== undefined) {
    const checked = checkStateDir(
      stateDirValue,
      stateDirFiles as StateDirFileSystem | undefined,
    );
    if (checked.ok) stateDir = stateDirValue;
    else report(checked.code, stateDirName);
  }

  const name = 'ECCLIUM_HTTP_TOKENS_FILE';
  const value = given.get(name);
  let file: string | undefined;
  if (value === undefined) {
    report('http_tokens_file_required', name);
  } else if (value === '') {
    report('empty_value', name);
  } else if (value.length > row(name).maxLength) {
    report('value_too_long', name);
  } else if (fitsVariable(name, value)) {
    file = value;
  } else {
    report('http_tokens_file_invalid', name);
  }

  if (ranked.length > 0 || file === undefined) {
    const sorted = ranked.sort(
      (left, right) =>
        left.rank - right.rank ||
        (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
    );
    const problems = Object.freeze(
      sorted.slice(0, maxReportedProblems).map((entry) => entry.problem),
    );
    return record({
      ok: false as const,
      problems,
      omittedProblems: sorted.length - problems.length,
    });
  }
  return record({
    ok: true as const,
    config: record(
      stateDir === undefined
        ? { httpTokensFile: file }
        : { httpTokensFile: file, stateDir },
    ),
  });
}

/** What `ecclium health` checks: the server over HTTP or the runner. */
export type HealthKind = 'http' | 'runner';

/** What the check of the server over HTTP asks (ADR 0038). */
export interface HttpHealthConfig {
  readonly kind: 'http';
  /**
   * The address to connect to: the one the server binds, or `127.0.0.1`
   * for `0.0.0.0` and `::`, which bind every address. A socket on `::`
   * takes IPv4 as well, and `127.0.0.1` answers also in a container
   * without IPv6 on loopback.
   */
  readonly address: string;
  /** The port of the server. */
  readonly port: number;
  /**
   * The value of `Host`: the first entry of `ECCLIUM_ALLOWED_HOSTS` as it
   * stands, or without a list `127.0.0.1` with the port, which the server
   * takes then (ADR 0073).
   */
  readonly host: string;
}

/** What the check of the runner reads (ADR 0038). */
export interface RunnerHealthConfig {
  readonly kind: 'runner';
  /** The metrics file, or undefined when it is not set. */
  readonly metricsFile: string | undefined;
}

/** The configuration of `ecclium health`, or the problems that stop it. */
export type HealthConfigResult =
  | {
      readonly ok: true;
      readonly config: HttpHealthConfig | RunnerHealthConfig;
    }
  | {
      readonly ok: false;
      /** The first {@link maxReportedProblems} problems. */
      readonly problems: readonly ConfigProblem[];
      /** The problems beyond them. */
      readonly omittedProblems: number;
    };

/** What the loader of `ecclium health` reads. */
export interface HealthConfigSources {
  /** The environment, which the loader never changes. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** Which process to check. */
  readonly kind: HealthKind;
  /**
   * The table of renamed variables, only for tests; the one of the core
   * when absent.
   */
  readonly renamedVariables?: readonly RenamedVariable[];
}

// The addresses that bind every address, and the one the check asks
// instead.
const wildcardAddresses: readonly string[] = Object.freeze(['0.0.0.0', '::']);

/**
 * Loads the configuration of the check behind the healthcheck of a
 * container (ADR 0038). It sorts every name with the prefix as the start
 * does, so that an unknown, miscased or later name stops it as well, but
 * reads only what the check needs: for the server over HTTP its address,
 * port and list of hosts, for the runner the path of its metrics file. It
 * needs neither ChurchTools nor a token and never opens a file.
 *
 * @param sources - The environment and the kind of check.
 * @returns Where to ask the server or which file to read, or the problems.
 * @throws {TypeError} When the sources or the environment are no plain
 *   record, the kind is unknown, or a variable with the prefix is no
 *   string or has a getter. Never for a wrong value.
 * @example
 * ```ts
 * const loaded = loadHealthConfig({ environment, kind: 'http' });
 * if (loaded.ok && loaded.config.kind === 'http') ask(loaded.config.host);
 * ```
 */
export function loadHealthConfig(
  sources: HealthConfigSources,
): HealthConfigResult {
  if (!isRecord(sources)) throw new TypeError(invalidSources);
  const environment = ownData(sources, 'environment');
  const kind = ownData(sources, 'kind');
  const renamedTable = ownData(sources, 'renamedVariables') ?? renamedVariables;
  if (!isRecord(environment)) throw new TypeError(invalidSources);
  if (kind !== 'http' && kind !== 'runner') {
    throw new TypeError(invalidSources);
  }
  if (!isRenamedTable(renamedTable)) throw new TypeError(invalidSources);

  const ranked: Ranked[] = [];
  const add = (
    code: ConfigProblemCode,
    rank: number,
    variable?: string,
  ): void => {
    ranked.push({
      rank,
      name: variable ?? '',
      problem: record(variable === undefined ? { code } : { code, variable }),
    });
  };
  const report = (code: ConfigProblemCode, name: VariableName): void => {
    add(code, variableNames.indexOf(name), name);
  };

  const given = new Map<VariableName, string>();
  const fromOld: FromOld = new Map();
  for (const key of Object.keys(environment)) {
    if (asciiUpper(key.slice(0, variablePrefix.length)) !== variablePrefix) {
      continue;
    }
    const value = ownData(environment, key);
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new TypeError(invalidSources);
    const sorted = sortName(key, renamedTable);
    if (sorted.kind === 'known') given.set(sorted.name, value);
    else if (sorted.kind === 'renamed') noteOld(fromOld, sorted.row, value);
    else add(sorted.code, sorted.rank, sorted.variable);
  }
  takeRenamed(given, fromOld, (name) => {
    report('renamed_variable_conflict', name);
  });

  // A value as the start reads it: empty, too long and a wrong form are
  // problems, an unset one takes the default of its row. null marks a
  // problem, undefined a value that is unset and has no default.
  const pick = (
    name: PlainVariableName,
    code: ConfigProblemCode,
  ): string | null | undefined => {
    const value = given.get(name);
    if (value === undefined) return row(name).defaultValue;
    if (value === '') {
      report('empty_value', name);
      return null;
    }
    if (value.length > row(name).maxLength) {
      report('value_too_long', name);
      return null;
    }
    if (!fitsVariable(name, value)) {
      report(code, name);
      return null;
    }
    return value;
  };

  let config: HttpHealthConfig | RunnerHealthConfig | undefined;
  if (kind === 'http') {
    const address = pick('ECCLIUM_HTTP_ADDRESS', 'http_address_invalid');
    const port = pick('ECCLIUM_HTTP_PORT', 'http_port_invalid');
    const hosts = pick('ECCLIUM_ALLOWED_HOSTS', 'allowed_hosts_invalid');
    // The schema of the list asks the same grammar, so a list that passed
    // it parses; the result is read for its first entry only.
    const first =
      typeof hosts === 'string' ? parseAllowedHosts(hosts) : undefined;
    if (
      typeof address === 'string' &&
      typeof port === 'string' &&
      hosts !== null &&
      first?.ok !== false
    ) {
      const portNumber = Number(port);
      const entry = first?.hosts[0];
      config = record({
        kind: 'http' as const,
        address: wildcardAddresses.includes(address) ? '127.0.0.1' : address,
        port: portNumber,
        host:
          entry === undefined
            ? `127.0.0.1:${String(portNumber)}`
            : entry.port === undefined
              ? entry.name
              : `${entry.name}:${String(entry.port)}`,
      });
    }
  } else {
    const file = pick('ECCLIUM_RUNNER_METRICS_FILE', 'metrics_file_invalid');
    if (file !== null) {
      config = record({ kind: 'runner' as const, metricsFile: file });
    }
  }

  if (ranked.length > 0 || config === undefined) {
    const sorted = ranked.sort(
      (left, right) =>
        left.rank - right.rank ||
        (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
    );
    const problems = Object.freeze(
      sorted.slice(0, maxReportedProblems).map((entry) => entry.problem),
    );
    return record({
      ok: false as const,
      problems,
      omittedProblems: sorted.length - problems.length,
    });
  }
  return record({ ok: true as const, config });
}
