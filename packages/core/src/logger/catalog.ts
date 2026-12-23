/**
 * The catalog of every log line that the code of Ecclium writes: the name
 * of its event, its level and the fields a call may set (ADR 0054). The
 * logger writes no other event. A name outside the catalog becomes
 * `invalid_event`, so that no name made from data reaches a line, also not
 * from a plugin. A test of the architecture reads every call of a logger in
 * the code of the packages and fails on a line without an entry, at
 * another level or with a field its entry does not name, and on an entry
 * that no code names.
 *
 * @packageDocumentation
 */

/** The levels, from the least to the most severe. */
export const logLevels = Object.freeze([
  'debug',
  'info',
  'warn',
  'error',
] as const);

/** A level of a log line. */
export type LogLevel = (typeof logLevels)[number];

/**
 * A field that a call of the logger may set. The core binds the other
 * fields of a line, such as `tenantId` and `tool`, to the logger itself.
 */
export type LogCallField =
  | 'prompt'
  | 'code'
  | 'rejection'
  | 'reason'
  | 'durationMs'
  | 'count'
  | 'method'
  | 'purpose'
  | 'status'
  | 'attempt'
  | 'file'
  | 'seq'
  | 'hash';

/** What the catalog says about one event. */
export interface LogEventEntry {
  /** The level its line has. */
  readonly level: LogLevel;
  /** The fields a call may set, in the order of the line; often fewer. */
  readonly fields: readonly LogCallField[];
}

const entry = (
  level: LogLevel,
  ...fields: readonly LogCallField[]
): LogEventEntry => Object.freeze({ level, fields: Object.freeze(fields) });

// Every event of one family gets the same entry. The names stay written
// out, so that each one is found by a search and the types below are
// closed lists.
const family = <const Names extends readonly string[]>(
  names: Names,
  shared: LogEventEntry,
): { readonly [Name in Names[number]]: LogEventEntry } =>
  Object.fromEntries(names.map((name) => [name, shared])) as {
    readonly [Name in Names[number]]: LogEventEntry;
  };

// An answer of ChurchTools with a status other than that of success, 200
// for a read and for a change, 201 for creating and 204 for deleting, per
// operation.
const statusEvents = Object.freeze([
  'churchtools_agenda_status',
  'churchtools_appointment_create_status',
  'churchtools_appointment_delete_status',
  'churchtools_appointment_status',
  'churchtools_appointment_update_status',
  'churchtools_appointments_status',
  'churchtools_booking_create_status',
  'churchtools_booking_delete_status',
  'churchtools_booking_status',
  'churchtools_bookings_status',
  'churchtools_calendars_status',
  'churchtools_event_assignments_status',
  'churchtools_event_status',
  'churchtools_events_status',
  'churchtools_group_members_status',
  'churchtools_group_status',
  'churchtools_groups_status',
  'churchtools_operation_status',
  'churchtools_permissions_status',
  'churchtools_person_groups_status',
  'churchtools_person_status',
  'churchtools_persons_status',
  'churchtools_resource_types_status',
  'churchtools_resources_status',
  'churchtools_search_status',
  'churchtools_service_groups_status',
  'churchtools_services_status',
  'churchtools_song_status',
  'churchtools_songs_status',
  'churchtools_whoami_status',
  'churchtools_wiki_categories_status',
  'churchtools_wiki_page_create_status',
  'churchtools_wiki_page_status',
  'churchtools_wiki_page_update_status',
  'churchtools_wiki_pages_status',
  'churchtools_wiki_search_status',
] as const);

// An answer of success that the client does not take, per operation.
const refusedEvents = Object.freeze([
  'churchtools_agenda_refused',
  'churchtools_appointment_create_refused',
  'churchtools_appointment_refused',
  'churchtools_appointments_refused',
  'churchtools_booking_create_refused',
  'churchtools_booking_refused',
  'churchtools_bookings_refused',
  'churchtools_calendars_refused',
  'churchtools_event_assignments_refused',
  'churchtools_event_refused',
  'churchtools_events_refused',
  'churchtools_group_members_refused',
  'churchtools_group_refused',
  'churchtools_groups_refused',
  'churchtools_operation_answer_refused',
  'churchtools_permissions_refused',
  'churchtools_person_groups_refused',
  'churchtools_person_refused',
  'churchtools_persons_refused',
  'churchtools_resource_types_refused',
  'churchtools_resources_refused',
  'churchtools_search_refused',
  'churchtools_service_groups_refused',
  'churchtools_services_refused',
  'churchtools_song_refused',
  'churchtools_songs_refused',
  'churchtools_whoami_refused',
  'churchtools_wiki_categories_refused',
  'churchtools_wiki_page_create_refused',
  'churchtools_wiki_page_refused',
  'churchtools_wiki_pages_refused',
  'churchtools_wiki_search_refused',
] as const);

// A 404 of an operation that reads or writes one object by its ID.
const missingEvents = Object.freeze([
  'churchtools_agenda_missing',
  'churchtools_appointment_create_missing',
  'churchtools_appointment_delete_missing',
  'churchtools_appointment_missing',
  'churchtools_appointment_update_missing',
  'churchtools_booking_create_missing',
  'churchtools_booking_delete_missing',
  'churchtools_booking_missing',
  'churchtools_event_assignments_missing',
  'churchtools_event_missing',
  'churchtools_group_members_missing',
  'churchtools_group_missing',
  'churchtools_operation_missing',
  'churchtools_person_groups_missing',
  'churchtools_person_missing',
  'churchtools_song_missing',
  'churchtools_wiki_page_create_missing',
  'churchtools_wiki_page_missing',
  'churchtools_wiki_page_update_missing',
] as const);

// A search term that the client refuses before it asks ChurchTools.
const termEvents = Object.freeze([
  'churchtools_groups_term_refused',
  'churchtools_persons_term_refused',
] as const);

// A failure on the outbound path, `http_<category>` (ADR 0056).
const httpFailureEvents = Object.freeze([
  'http_aborted',
  'http_connect',
  'http_encoding',
  'http_failed',
  'http_interrupted',
  'http_proxy',
  'http_redirect',
  'http_refused',
  'http_status',
  'http_timeout',
  'http_tls',
  'http_too_large',
] as const);

// A value of a producer that the sink of the audit does not take, or the
// line it could not build (ADR 0028). The line of the audit then holds a
// placeholder.
const auditSinkEvents = Object.freeze([
  'audit_invalid_actor',
  'audit_invalid_actor_id',
  'audit_invalid_actor_kind',
  'audit_invalid_attempt',
  'audit_invalid_auth_reason',
  'audit_invalid_confirmation',
  'audit_invalid_content_violations',
  'audit_invalid_data_protection_regime',
  'audit_invalid_decision',
  'audit_invalid_duration_ms',
  'audit_invalid_egress_off',
  'audit_invalid_error_code',
  'audit_invalid_event_id',
  'audit_invalid_mode',
  'audit_invalid_object_refs',
  'audit_invalid_object_refs_omitted',
  'audit_invalid_outcome',
  'audit_invalid_period',
  'audit_invalid_plugin_hashes',
  'audit_invalid_policy_hash',
  'audit_invalid_provider',
  'audit_invalid_provider_endpoint_host',
  'audit_invalid_provider_hosting_country',
  'audit_invalid_provider_model',
  'audit_invalid_provider_transfer_basis',
  'audit_invalid_provider_vendor',
  'audit_invalid_queue_id',
  'audit_invalid_rights_drift_accepted',
  'audit_invalid_routine_id',
  'audit_invalid_run_id',
  'audit_invalid_run_result',
  'audit_invalid_run_step',
  'audit_invalid_sent',
  'audit_invalid_tenant_id',
  'audit_invalid_tool',
  'audit_invalid_ts',
  'audit_invalid_type',
  'audit_invalid_undoes',
  'audit_invalid_write_state',
  'audit_missing_auth_reason',
  'audit_missing_decision',
  'audit_missing_error_code',
  'audit_missing_queue_id',
  'audit_missing_run_id',
  'audit_missing_run_result',
  'audit_missing_undoes',
  'audit_reserved_event_id',
  'audit_reserved_prev_hash',
  'audit_reserved_seq',
  'audit_reserved_ts',
  'audit_reserved_v',
  'audit_reserved_withheld_after_read',
  'audit_schema_mismatch',
  'audit_unknown_fields',
  'audit_unreadable',
] as const);

/**
 * Every event with its entry, frozen. The keys are the only events a line
 * may name, apart from `invalid_event`, which the logger writes in place of
 * any other name.
 */
export const logEvents = Object.freeze({
  // The pipeline of the tools (ADR 0024, ADR 0063, ADR 0069).
  tool_call: entry('info', 'code', 'durationMs'),
  tool_output_invalid: entry('warn'),
  tool_pseudonym_failed: entry('warn'),
  tool_boundary_failed: entry('warn'),
  tool_result_too_large: entry('warn'),
  audit_withheld: entry('warn', 'code'),
  pseudonym_keys_unavailable: entry('warn'),
  read_budget_exhausted: entry('warn'),
  read_budget_unavailable: entry('warn'),
  // The engine of a run of a routine (ADR 0033): a read that failed or
  // reached a limit, the answer of the model with its attempts or its
  // failure, an answer or a section the checks refused, and the rendered
  // section.
  run_read_failed: entry('warn', 'code'),
  run_read_limit: entry('warn', 'count'),
  // The data of a run would not fit the request to the model, so it was
  // never sent (ADR 0033).
  run_prompt_too_large: entry('warn'),
  run_model_answered: entry('info', 'attempt', 'durationMs'),
  run_model_failed: entry('warn', 'code', 'rejection', 'durationMs'),
  run_answer_refused: entry('warn', 'count'),
  run_names_hidden: entry('warn', 'count'),
  run_section_refused: entry('warn'),
  run_appointment_refused: entry('warn'),
  run_rendered: entry('info', 'count', 'durationMs'),
  // The write of a run (ADR 0032): written, skipped as written already,
  // queued for the operator, failed, or a conflict before the send that is
  // tried once more.
  run_written: entry('info', 'durationMs'),
  run_write_skipped: entry('info'),
  run_write_queued: entry('info'),
  run_write_failed: entry('warn', 'code'),
  run_write_retried: entry('info', 'code'),
  // The write guard (ADR 0029).
  write_refused: entry('warn', 'code'),
  write_conflict: entry('warn', 'code'),
  write_outcome_unknown: entry('warn', 'code'),
  write_committed: entry('info'),
  // The snapshot of a write could not be kept: before the send the write
  // stops, after the read back of a new page it stays (ADR 0031).
  snapshot_failed: entry('warn', 'code'),
  snapshot_incomplete: entry('warn', 'code'),
  write_audit_failed: entry('error'),
  // The question to the client before a write (ADR 0029).
  write_plans_full: entry('warn', 'code'),
  write_answer_refused: entry('warn', 'code'),
  write_answer_replayed: entry('warn', 'code'),
  write_plan_gone: entry('warn', 'code'),
  write_not_confirmed: entry('info', 'code'),
  write_echo_refused: entry('warn', 'code'),
  // An undo of the operator, at its end (ADR 0031).
  undo_call: entry('info', 'code', 'durationMs'),
  // An adoption of the operator, at its end (ADR 0032).
  adoption_call: entry('info', 'code', 'durationMs'),
  // The queue of approvals (ADR 0031): a write queued, a queue that is
  // full for the tenant or for the actor (ADR 0073) or failed, and a
  // rejection of the operator at its end.
  write_queued: entry('info'),
  write_queue_full: entry('warn', 'code'),
  write_queue_share_full: entry('warn', 'code'),
  write_queue_failed: entry('warn', 'code'),
  queue_reject_call: entry('info', 'code', 'durationMs'),
  queue_approve_call: entry('info', 'code', 'durationMs'),
  // The policy in the write guard (ADR 0032).
  policy_not_interactive: entry('warn'),
  policy_queue_only: entry('warn'),
  policy_no_entry: entry('warn'),
  policy_entry_expired: entry('warn'),
  policy_name_changed: entry('warn'),
  policy_limit_reached: entry('warn'),
  policy_count_unavailable: entry('warn'),
  // The marking in the write guard (ADR 0032): a section that already
  // stands on the page as Ecclium's own, and one a person changed.
  marking_repeated: entry('info'),
  marking_changed: entry('warn'),
  // The rights of the account of a run (ADR 0032): too wide, the write
  // goes to the queue, or too wide under the exception of the policy.
  run_rights_drift: entry('warn', 'count'),
  run_rights_drift_accepted: entry('warn', 'count'),
  // The resource of a request of a run may approve it by itself (ADR 0084).
  run_resource_auto_accept: entry('warn'),
  // The page of a write of a run (ADR 0032): none, or two with its title.
  run_page_missing: entry('warn'),
  run_page_ambiguous: entry('warn'),
  // The content policy in the write guard (ADR 0030), one line per reason.
  content_too_long: entry('warn'),
  content_unparsable: entry('warn'),
  content_html: entry('warn'),
  content_image: entry('warn'),
  content_link: entry('warn'),
  content_mention: entry('warn'),
  content_reference: entry('warn'),
  content_web_address: entry('warn'),
  content_contact: entry('warn'),
  content_masked: entry('warn'),
  content_unsupported: entry('warn'),
  content_too_deep: entry('warn'),
  content_marking: entry('warn'),
  // The escape hatch (ADR 0067).
  read_search_refused: entry('warn', 'code'),
  read_names_refused: entry('warn', 'code'),
  read_operation_refused: entry('warn', 'code'),
  read_operation_collision: entry('warn', 'code'),
  read_operation_too_large: entry('warn', 'code'),
  // The mount and the prompts (ADR 0024, ADR 0065).
  mcp_validator_refused: entry('error'),
  mcp_server_error: entry('error'),
  mcp_call_failed: entry('error'),
  mcp_stdio_error: entry('error'),
  // The place ingress of the server over HTTP (ADR 0073).
  mcp_http_error: entry('error'),
  http_host_refused: entry('warn'),
  http_origin_refused: entry('warn'),
  // A refused sign-in names its reason from the fixed list, never a value
  // of the request (ADR 0074).
  http_auth_refused: entry('warn', 'reason'),
  // The rate limit (ADR 0073): once per key and window of a minute, when
  // a principal or an address goes over its limit, and once per window
  // when the shared counter takes new keys. No address and no name of a
  // token.
  http_requests_limited: entry('warn'),
  http_sign_ins_limited: entry('warn'),
  http_sign_in_addresses_full: entry('warn'),
  http_principals_full: entry('warn'),
  // The budget of the process for lines of requests before their sign-in
  // that no other limit bounds, once per window, without a field.
  http_lines_limited: entry('warn'),
  // The audit of failed sign-ins over HTTP left out lines past 60 in a
  // minute, once per window, without a field (ADR 0074).
  audit_auth_lines_limited: entry('warn'),
  // A write tool called with a sign-in that may only read: 403 after the
  // handler, whose call the audit holds (ADR 0074).
  http_scope_refused: entry('warn'),
  // The store of quotas could not note the last use of a token; the
  // sign-in holds all the same (ADR 0074).
  http_last_use_failed: entry('warn'),
  // A count did not fit its file of quotas and failed closed, without a
  // field (ADR 0063).
  quota_file_full: entry('warn'),
  http_body_not_json: entry('warn'),
  http_body_unreadable: entry('warn'),
  http_body_too_large: entry('warn'),
  http_body_unparsable: entry('warn'),
  http_body_too_deep: entry('warn'),
  http_body_batch: entry('warn'),
  http_listen_refused: entry('warn'),
  http_internal_error: entry('error'),
  http_request_malformed: entry('warn'),
  http_client_error: entry('warn'),
  http_server_error: entry('error'),
  // The readiness that /readyz tells changed, also with its first answer,
  // without a field; why ChurchTools did not answer, the lines of the
  // client say (ADR 0073).
  http_ready: entry('info'),
  http_not_ready: entry('warn'),
  prompt_served: entry('info', 'prompt'),
  prompt_refused: entry('warn', 'prompt', 'code'),
  prompt_unknown: entry('warn'),
  // The client of ChurchTools (ADR 0022, ADR 0064).
  churchtools_context_mismatch: entry('error', 'code'),
  churchtools_throttled: entry('warn', 'code'),
  ...family(statusEvents, entry('warn', 'code', 'status')),
  ...family(refusedEvents, entry('warn', 'code')),
  ...family(missingEvents, entry('warn', 'code', 'status')),
  ...family(termEvents, entry('warn', 'code')),
  churchtools_whoami_anonymous: entry('warn', 'code'),
  churchtools_permissions_unknown: entry('warn'),
  churchtools_read_input_refused: entry('warn', 'code'),
  churchtools_wiki_input_refused: entry('warn', 'code'),
  churchtools_wiki_write_input_refused: entry('warn', 'code'),
  churchtools_event_input_refused: entry('warn', 'code'),
  churchtools_calendar_input_refused: entry('warn', 'code'),
  churchtools_calendar_write_refused: entry('warn', 'code'),
  churchtools_song_input_refused: entry('warn', 'code'),
  churchtools_search_input_refused: entry('warn', 'code'),
  churchtools_search_term_refused: entry('warn', 'code'),
  churchtools_appointments_foreign: entry('warn', 'code'),
  churchtools_appointment_foreign: entry('warn', 'code'),
  churchtools_bookings_foreign: entry('warn', 'code'),
  churchtools_booking_foreign: entry('warn', 'code'),
  churchtools_wiki_search_foreign: entry('warn', 'code'),
  churchtools_search_foreign: entry('warn', 'code'),
  churchtools_operation_unknown: entry('warn', 'code'),
  churchtools_operation_refused: entry('warn', 'code'),
  churchtools_operation_input_refused: entry('warn', 'code'),
  churchtools_operation_too_large: entry('warn', 'code'),
  // The outbound path (ADR 0056), with the method of each request (ADR 0072)
  // and, for a request to a model, the ping of the runner or the sign-in
  // service, its purpose (ADR 0033, ADR 0009, ADR 0074). A failure for a
  // status the purpose does not read names the status.
  http_response: entry('info', 'durationMs', 'method', 'purpose', 'status'),
  ...family(
    httpFailureEvents,
    entry('warn', 'code', 'durationMs', 'method', 'purpose', 'status'),
  ),
  // The sink of the audit and the audit file (ADR 0028).
  ...family(auditSinkEvents, entry('error', 'code', 'count')),
  // The closing anchor of a file, and the anchor of the open file after a
  // write (ADR 0028).
  audit_chain_anchor: entry('info', 'file', 'seq', 'hash'),
  audit_chain_write_anchor: entry('info', 'file', 'seq', 'hash'),
  audit_file_closed: entry('info', 'count'),
  // Lines the audit file lost in the last minute, over HTTP, at most one
  // line a minute (ADR 0028, ADR 0073).
  audit_lines_lost: entry('warn', 'count'),
  audit_files_deleted: entry('info', 'count'),
  audit_files_not_deleted: entry('warn', 'count'),
  // The day keys past their retention, at the start over stdio and on each
  // new UTC day (ADR 0031).
  day_keys_destroyed: entry('info', 'count'),
  day_keys_not_destroyed: entry('warn'),
  // The same with a folder of state: the records of the snapshots past
  // their retention go with the day keys of their days, and the count is
  // one of records (ADR 0031).
  snapshots_deleted: entry('info', 'count'),
  snapshots_not_deleted: entry('warn'),
  // The entries of the queue of approvals past their retention of 14 days
  // and their day keys queue, in the same way (ADR 0031).
  queue_entries_deleted: entry('info', 'count'),
  queue_day_keys_destroyed: entry('info', 'count'),
  queue_not_purged: entry('warn'),
  // The process of `ecclium stdio` (ADR 0053).
  stdio_start_failed: entry('error', 'code'),
  stdio_closed: entry('info', 'count'),
  // The process of `ecclium serve-http` (ADR 0073, ADR 0074): a start that
  // failed after its writer came into being, its end with the count of
  // lost lines, and the days of the last use of tokens past their
  // retention.
  http_start_failed: entry('error', 'code'),
  http_closed: entry('info', 'count'),
  http_last_use_pruned: entry('info', 'count'),
  http_last_use_not_pruned: entry('warn'),
  // The keys of the sign-in service of the OAuth mode (ADR 0074): a fetch
  // with the count of the keys it may use, and a fetch that failed with
  // its code. The lines of the outbound path name the purpose oauth.
  oauth_keys_fetched: entry('info', 'count'),
  oauth_keys_not_fetched: entry('warn', 'code'),
  process_uncaught_exception: entry('error', 'code'),
  process_unhandled_rejection: entry('error', 'code'),
  process_sigterm: entry('info'),
  process_sigint: entry('info'),
  // The runner also heeds SIGHUP, so that a closed terminal never cuts a
  // write (ADR 0033).
  process_sighup: entry('info'),
});

/** The name of an event of the catalog. */
export type LogEventName = keyof typeof logEvents;

/** An answer of ChurchTools with a status other than that of success. */
export type ChurchToolsStatusEvent = (typeof statusEvents)[number];

/** An answer of success that the client does not take. */
export type ChurchToolsRefusedEvent = (typeof refusedEvents)[number];

/** A 404 of an operation that reads or writes one object by its ID. */
export type ChurchToolsMissingEvent = (typeof missingEvents)[number];

/** A search term that the client refuses. */
export type ChurchToolsTermEvent = (typeof termEvents)[number];

/** A failure on the outbound path. */
export type HttpFailureEvent = (typeof httpFailureEvents)[number];

/** A value or a line that the sink of the audit does not take. */
export type AuditSinkEvent = (typeof auditSinkEvents)[number];

/**
 * Tells whether a value is the name of an event of the catalog, compared
 * exactly. Inherited names such as `toString` are none.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 * @example
 * ```ts
 * isLogEvent('tool_call'); // true
 * isLogEvent('person_12'); // false
 * ```
 */
export function isLogEvent(value: unknown): value is LogEventName {
  return typeof value === 'string' && Object.hasOwn(logEvents, value);
}
