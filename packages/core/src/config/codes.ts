/**
 * The codes the loader of the configuration reports (ADR 0055). A code
 * names a rule and, in the report, the variable, never a value. The
 * messages of the command line and the log event `config_<code>` are made
 * from it.
 *
 * @packageDocumentation
 */
import { originCodes } from '../http/index.js';
import { policyCodes } from '../policy/file.js';
import { providersCodes } from '../providers/file.js';
import { markerKeyFileCodes } from './marker-key-file.js';
import { pingUrlFileCodes } from './ping-url-file.js';
import { pseudonymKeyFileCodes } from './pseudonym-key-file.js';
import { runnerTokenCodes } from './runner-token.js';
import {
  keysDirCodes,
  runnerTokensDirCodes,
  stateDirCodes,
} from './state-dir.js';
import { tokenFileCodes } from './token-file.js';

/** Why the configuration cannot start the server or the runner, frozen. */
export const configProblemCodes = Object.freeze([
  'unknown_variable',
  'miscased_variable',
  // A variable set under its former name and under its current one
  // (ADR 0055).
  'renamed_variable_conflict',
  'search_tools_replaced',
  'tls_check_disabled',
  'debug_output_enabled',
  'yaml_debug_output_enabled',
  'tls_keylog_enabled',
  'tls_trace_enabled',
  // An option that opens the inspector of Node.js (ADR 0056).
  'debugger_enabled',
  'empty_value',
  'value_too_long',
  'invalid_choice',
  // ECCLIUM_SECRET_FILE_CHECK=relaxed outside the official image, whose
  // mark the loader did not find (ADR 0038).
  'secret_file_check_outside_image',
  'invalid_integer',
  'invalid_retention',
  'invalid_toolsets',
  'time_zone_invalid',
  'routines_dir_invalid',
  'runner_tokens_dir_invalid',
  'drafts_dir_invalid',
  'drafts_dir_overlap',
  'notify_file_invalid',
  'notify_file_overlap',
  'metrics_file_invalid',
  'metrics_file_overlap',
  // The file of the bearer tokens of the server over HTTP (ADR 0074): its
  // path has another form, or `ecclium token` runs without it.
  'http_tokens_file_invalid',
  'http_tokens_file_required',
  // The server over HTTP (ADR 0073, ADR 0074): its address, port and
  // allowed hosts, an address beyond loopback without that list, the
  // folder of state it needs and, when it writes, the folder of the kill
  // switches.
  'http_address_invalid',
  'http_port_invalid',
  'allowed_hosts_invalid',
  // The ranges of the trusted proxies of the rate limit (ADR 0073).
  'trusted_proxies_invalid',
  'http_address_needs_allowed_hosts',
  'http_state_dir_required',
  'http_kill_switch_dir_required',
  // The second port of the server over HTTP, for /metrics (ADR 0073): its
  // port, address and hosts, an address beyond loopback without its list
  // of hosts, and the port the server takes already.
  'http_metrics_port_invalid',
  'http_metrics_address_invalid',
  'metrics_allowed_hosts_invalid',
  'http_metrics_address_needs_allowed_hosts',
  'http_metrics_port_taken',
  // The OAuth mode of the server over HTTP (ADR 0074): the form of each of
  // its values, two equal names of scopes, a value of the mode without the
  // issuer, the issuer without the address of the server, and an address
  // whose host the server does not answer for. Last, a server over HTTP
  // with neither the file of the tokens nor the OAuth mode.
  'oauth_issuer_invalid',
  'oauth_resource_invalid',
  'oauth_algorithms_invalid',
  'oauth_scope_invalid',
  'oauth_scopes_same',
  'oauth_issuer_required',
  'oauth_resource_required',
  'oauth_resource_host_not_allowed',
  'oauth_keys_origin_invalid',
  'http_sign_in_required',
  // The file with the address of the ping of the runner (ADR 0009).
  ...pingUrlFileCodes,
  // The proxy of outbound connections and the switch for the runner
  // without one (ADR 0035).
  'egress_proxy_invalid',
  'egress_off_with_proxy',
  // The targets in the local network (ADR 0035).
  'egress_allow_lan_invalid',
  'egress_allow_lan_unknown',
  'url_missing',
  ...originCodes,
  'token_missing',
  'token_conflict',
  ...tokenFileCodes,
  ...pseudonymKeyFileCodes,
  'pseudonym_key_missing',
  'pseudonym_key_previous_without_current',
  'pseudonym_key_same',
  'stdio_only',
  'subject_invalid',
  'subject_reserved',
  ...stateDirCodes,
  'toolsets_without_state_dir',
  'writes_without_state_dir',
  'writes_without_stop_dir',
  // The folder of the kill switches (ADR 0029, ADR 0036).
  'kill_switch_dir_invalid',
  'kill_switch_dir_overlap',
  'kill_switch_dir_writable',
  'kill_switch_dir_required',
  ...keysDirCodes,
  'keys_dir_required',
  'keys_dir_in_state_dir',
  'state_dir_in_keys_dir',
  'redaction_strict_with_api',
  'state_dir_required',
  // The rules of the runner (ADR 0033, ADR 0034): what it needs besides
  // the server, its own account instead of the token of the server, and
  // the folder of the token files of its accounts.
  'runner_server_token',
  'runner_stdio_only',
  'runner_time_zone_required',
  'runner_policy_required',
  'runner_routines_dir_required',
  'runner_state_dir_required',
  'runner_tokens_dir_required',
  'runner_tokens_dir_in_state_dir',
  'runner_egress_required',
  ...runnerTokensDirCodes,
  ...runnerTokenCodes,
  ...policyCodes,
  ...markerKeyFileCodes,
  'marker_key_same',
  'marker_key_missing',
  'inquiries_missing',
  ...providersCodes,
] as const);

/** Why the configuration cannot start the server or the runner. */
export type ConfigProblemCode = (typeof configProblemCodes)[number];

/** What the start reports although it goes on, frozen. */
export const configWarningCodes = Object.freeze([
  'token_from_environment',
  'redaction_off',
  // The assignments name persons the account may not see (ADR 0083).
  'assignment_names_all',
  // The escape hatch shows absences with reason and comment (ADR 0067).
  'absence_details_shown',
  'pseudonym_key_change',
  'persons_toolset_enabled',
  'events_toolset_enabled',
  'api_toolset_enabled',
  'writes_enabled',
  // The runner writes without a person who confirms (ADR 0029, ADR 0033).
  'runner_writes_enabled',
  'snapshots_off',
  'echo_over_http',
  // An identity writes without a confirmation, for a person of the sign-in
  // service in a conversation as well, or the operator turned off what a
  // standing approval needs (ADR 0085).
  'standing_approval',
  'standing_approval_oauth',
  'standing_approval_resting',
  'trust_store_extended',
  // An option that loads code before Ecclium (ADR 0056).
  'preload_option_set',
  'audit_retention_short',
  'audit_retention_without_state_dir',
  'egress_off',
  'environment_proxy_ignored',
  'egress_allow_lan_unused',
  // Owner and rights of the files with a secret are not checked, which
  // only the official image allows (ADR 0038).
  'secret_file_check_relaxed',
  // Two accounts of the runner with one token (ADR 0033).
  'runner_tokens_same',
  // The server over HTTP binds beyond loopback without a trusted proxy, so
  // that behind a reverse proxy the rate limit counts only its address
  // (ADR 0073).
  'http_no_trusted_proxies',
  // A variable set under its former name, which holds for one minor
  // version more (ADR 0055).
  'variable_renamed',
] as const);

/** What the start reports although it goes on. */
export type ConfigWarningCode = (typeof configWarningCodes)[number];
