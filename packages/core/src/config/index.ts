/**
 * The configuration of the server (ADR 0055): the table of variables, the
 * codes and the loader. This entry passes on no zod schema, no pattern and
 * not the reader of the token file, and so no entry of core does: a schema
 * can be widened after it is made, and a pattern recompiled in place.
 * Inside core, the identity over stdio reads the pattern of the subject
 * from `variables.ts` directly.
 *
 * @packageDocumentation
 */
export {
  configProblemCodes,
  type ConfigProblemCode,
  configWarningCodes,
  type ConfigWarningCode,
} from './codes.js';
export {
  type ConfigProblem,
  type ConfigReport,
  type ConfigResult,
  type ConfigSources,
  type EccliumConfig,
  type HealthConfigResult,
  type HealthConfigSources,
  type HealthKind,
  type HttpHealthConfig,
  loadConfig,
  loadHealthConfig,
  loadTokenCommandConfig,
  maxReportedProblems,
  type OAuthSettings,
  type RunnerHealthConfig,
  type SettingKey,
  type SettingReport,
  type ShownValue,
  type TokenCommandConfig,
  type TokenCommandConfigResult,
  type TokenCommandConfigSources,
  type Transport,
  type ValueOrigin,
} from './load.js';
export {
  type AllowedHost,
  type AllowedHostsResult,
  isAllowedHost,
  isHttpBindAddress,
  loopbackBindAddresses,
  maxAllowedHostsLength,
  parseAllowedHost,
  parseAllowedHosts,
} from './allowed-hosts.js';
export {
  addressKeyOf,
  formatIpAddress,
  type IpAddress,
  type IpRange,
  isIpRange,
  maxIpAddressLength,
  maxTrustedProxies,
  maxTrustedProxiesLength,
  parseIpAddress,
  parseIpRange,
  parseTrustedProxies,
  rangeContains,
  type TrustedProxiesResult,
  widestIpv4Prefix,
  widestIpv6Prefix,
} from './trusted-proxies.js';
export {
  checkRunnerTokensDir,
  type KeysDirCode,
  keysDirCodes,
  type RunnerTokensDirCode,
  runnerTokensDirCodes,
  type RunnerTokensDirResult,
  type StateDirCode,
  stateDirCodes,
  type StateDirFileSystem,
  type StateDirStats,
} from './state-dir.js';
export {
  type ImageMarkerFileSystem,
  type ImageMarkerStats,
  isOfficialImage,
  isSecretFileCheck,
  officialImageMarker,
  type SecretFileCheck,
  secretFileChecks,
} from './secret-files.js';
export {
  type ConfigDirectoryResult,
  type ConfigDirectoryStats,
  type ConfigDirectorySystem,
  type ConfigFileReason,
  configFileReasons,
  type ConfigFileSystem,
  type ConfigTextFileReason,
  type ConfigTextFileResult,
  checkConfigFolder,
  listConfigDirectory,
  maxConfigDirectoryEntries,
  readConfigTextFile,
} from './text-file.js';
export {
  type PingUrl,
  type PingUrlFileCode,
  pingUrlFileCodes,
  type PingUrlFileResult,
  readPingUrlFile,
} from './ping-url-file.js';
export {
  readRunnerToken,
  type RunnerTokenCode,
  runnerTokenCodes,
  runnerOwnAlias,
  runnerTokenPrefix,
} from './runner-token.js';
export {
  type TokenFileCode,
  tokenFileCodes,
  type TokenFileStats,
  type TokenFileSystem,
} from './token-file.js';
export {
  type AbsenceDetails,
  absenceDetailsValues,
  type AssignmentNames,
  assignmentNamesValues,
  defaultFailedSignInsPerMinute,
  defaultHttpRequestsPerMinute,
  defaultStdioSubject,
  environmentProxyVariableNames,
  failedSignInsPerMinuteRange,
  httpPortRange,
  httpRequestsPerMinuteRange,
  recommendedRetentionMonths,
  type RenamedVariable,
  renamedVariableHolds,
  renamedVariables,
  requestsPerMinuteRange,
  retentionMonthsRange,
  searchToolsVariableName,
  tlsVariableName,
  tokenVariableName,
  type Variable,
  type VariableKind,
  type VariableName,
  variableNames,
  variablePrefix,
  variables,
  type WriteConfirmation,
  writeConfirmations,
  yamlDebugVariableNames,
} from './variables.js';
export {
  type ConfigYamlCode,
  configYamlCodes,
  type ConfigYamlResult,
  readConfigYaml,
} from './yaml.js';
