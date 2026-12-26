import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { Secret } from '../http/index.js';
import { logLevels, redactionLevels } from '../logger/index.js';
import { toolsetNames } from '../registry/toolsets.js';
import {
  allToolsets,
  defaultFailedSignInsPerMinute,
  defaultHttpAddress,
  defaultHttpPort,
  defaultHttpRequestsPerMinute,
  defaultHttpWriteConfirmation,
  defaultStdioSubject,
  environmentProxyOption,
  environmentProxyVariableNames,
  environmentSchema,
  fitsVariable,
  isHttpPort,
  isTimeZone,
  maxTimeZoneLength,
  nodeOptionsVariableName,
  type PlainVariableName,
  plainVariableNames,
  readToolsetList,
  type RenamedVariable,
  renamedVariableHolds,
  renamedVariables,
  reservedStdioSubjects,
  searchToolsVariableName,
  stdioSubjectPattern,
  tlsKeylogOption,
  tlsTraceOption,
  tlsVariableName,
  tokenVariableName,
  trustStoreOptions,
  trustStoreVariableNames,
  type Variable,
  variableNames,
  variablePrefix,
  variables,
  variableSchemas,
  writeConfirmations,
} from './variables.js';

const row = (name: string): Variable => {
  const found = variables.find((variable) => variable.name === name);
  if (found === undefined) throw new Error(`no row ${name}`);
  return found;
};

describe('the table of variables', () => {
  it('has one frozen row per name, in the order of the names', () => {
    expect(variables.map((variable) => variable.name)).toEqual([
      ...variableNames,
    ]);
    expect(Object.isFrozen(variables)).toBe(true);
    expect(Object.isFrozen(variableNames)).toBe(true);
    for (const variable of variables) {
      expect(Object.isFrozen(variable), variable.name).toBe(true);
      expect(Object.isFrozen(variable.choices), variable.name).toBe(true);
    }
  });

  it('gives every name the prefix, in capitals, and each name once', () => {
    const names = [...variableNames, searchToolsVariableName];
    for (const name of names) {
      expect(name.startsWith(variablePrefix), name).toBe(true);
      expect(name).toMatch(/^ECCLIUM_[A-Z0-9_]+$/);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  it('names the variable that turns off the check of certificates', () => {
    expect(tlsVariableName).toBe('NODE_TLS_REJECT_UNAUTHORIZED');
  });

  // Node.js reads these names without the prefix, and they weaken TLS.
  it('names the settings of Node.js for TLS that the loader reads', () => {
    expect(nodeOptionsVariableName).toBe('NODE_OPTIONS');
    expect(trustStoreVariableNames).toEqual([
      'NODE_EXTRA_CA_CERTS',
      'NODE_USE_SYSTEM_CA',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR',
    ]);
    expect(trustStoreOptions).toEqual(['--use-system-ca', '--use-openssl-ca']);
    expect(Object.isFrozen(trustStoreVariableNames)).toBe(true);
    expect(Object.isFrozen(trustStoreOptions)).toBe(true);
    expect([tlsKeylogOption, tlsTraceOption]).toEqual([
      '--tls-keylog',
      '--trace-tls',
    ]);
    for (const name of [nodeOptionsVariableName, ...trustStoreVariableNames]) {
      expect(name.startsWith(variablePrefix), name).toBe(false);
      expect(name).toMatch(/^[A-Z_]+$/);
    }
  });

  // The rows as the table in ADR 0055 lists them.
  it('holds the defaults, secrets and stdio rules of ADR 0055', () => {
    expect(
      variables.map(({ name, defaultValue, secret, stdioOnly, runner }) => [
        name,
        defaultValue,
        secret,
        stdioOnly,
        runner,
      ]),
    ).toEqual([
      ['ECCLIUM_CHURCHTOOLS_URL', undefined, false, false, true],
      ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', undefined, false, false, false],
      ['ECCLIUM_CHURCHTOOLS_TOKEN', undefined, true, true, false],
      ['ECCLIUM_SECRET_FILE_CHECK', 'strict', false, false, true],
      ['ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE', '300', false, false, true],
      ['ECCLIUM_READ_ONLY', 'true', false, false, true],
      ['ECCLIUM_REDACTION', 'standard', false, false, true],
      ['ECCLIUM_ASSIGNMENT_NAMES', 'visible-persons', false, false, true],
      ['ECCLIUM_ABSENCE_DETAILS', 'hidden', false, false, false],
      ['ECCLIUM_PSEUDONYM_KEY_FILE', undefined, false, false, true],
      ['ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE', undefined, false, false, true],
      ['ECCLIUM_TOOLSETS', '', false, false, false],
      ['ECCLIUM_STATE_DIR', undefined, false, false, true],
      ['ECCLIUM_KEYS_DIR', undefined, false, false, true],
      ['ECCLIUM_KILL_SWITCH_DIR', undefined, false, false, true],
      ['ECCLIUM_SNAPSHOTS', 'on', false, false, true],
      ['ECCLIUM_WRITE_CONFIRMATION', 'echo-allowed', false, false, true],
      ['ECCLIUM_TIME_ZONE', undefined, false, false, true],
      ['ECCLIUM_AUDIT_RETENTION_MONTHS', '12', false, false, true],
      ['ECCLIUM_POLICY_FILE', undefined, false, false, true],
      ['ECCLIUM_MARKER_KEY_FILE', undefined, false, false, true],
      ['ECCLIUM_ROUTINES_DIR', undefined, false, false, true],
      ['ECCLIUM_PROVIDERS_FILE', undefined, false, false, true],
      ['ECCLIUM_RUNNER_TOKENS_DIR', undefined, false, false, true],
      ['ECCLIUM_DRAFTS_DIR', undefined, false, false, true],
      ['ECCLIUM_NOTIFY_FILE', undefined, false, false, true],
      ['ECCLIUM_RUNNER_METRICS_FILE', undefined, false, false, true],
      ['ECCLIUM_RUNNER_PING_URL_FILE', undefined, false, false, true],
      ['ECCLIUM_EGRESS_PROXY', undefined, false, false, true],
      ['ECCLIUM_EGRESS', undefined, false, false, true],
      ['ECCLIUM_EGRESS_ALLOW_LAN', undefined, false, false, true],
      ['ECCLIUM_HTTP_TOKENS_FILE', undefined, false, false, false],
      ['ECCLIUM_HTTP_ADDRESS', '127.0.0.1', false, false, false],
      ['ECCLIUM_HTTP_PORT', '8765', false, false, false],
      ['ECCLIUM_ALLOWED_HOSTS', undefined, false, false, false],
      ['ECCLIUM_TRUSTED_PROXIES', undefined, false, false, false],
      ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '120', false, false, false],
      ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '10', false, false, false],
      ['ECCLIUM_HTTP_METRICS_PORT', undefined, false, false, false],
      ['ECCLIUM_HTTP_METRICS_ADDRESS', '127.0.0.1', false, false, false],
      ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', undefined, false, false, false],
      ['ECCLIUM_OAUTH_ISSUER', undefined, false, false, false],
      ['ECCLIUM_OAUTH_RESOURCE', undefined, false, false, false],
      ['ECCLIUM_OAUTH_ALGORITHMS', 'ES256,EdDSA', false, false, false],
      ['ECCLIUM_OAUTH_ALLOW_JWT_TYP', 'false', false, false, false],
      ['ECCLIUM_OAUTH_SCOPE_READ', 'ecclium:read', false, false, false],
      ['ECCLIUM_OAUTH_SCOPE_WRITE', 'ecclium:write', false, false, false],
      ['ECCLIUM_OAUTH_KEYS_ORIGIN', undefined, false, false, false],
      ['ECCLIUM_STDIO_SUBJECT', 'local-stdio', false, true, false],
      ['ECCLIUM_LOG_LEVEL', 'info', false, false, true],
    ]);
    expect(row('ECCLIUM_STDIO_SUBJECT').defaultValue).toBe(defaultStdioSubject);
    expect(row('ECCLIUM_HTTP_ADDRESS').defaultValue).toBe(defaultHttpAddress);
    expect(row('ECCLIUM_HTTP_PORT').defaultValue).toBe(String(defaultHttpPort));
    expect(row('ECCLIUM_HTTP_REQUESTS_PER_MINUTE').defaultValue).toBe(
      String(defaultHttpRequestsPerMinute),
    );
    expect(row('ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE').defaultValue).toBe(
      String(defaultFailedSignInsPerMinute),
    );
    // The port of the metrics takes the bound and the kind of the port of
    // the server, its address and hosts those of the server (ADR 0073).
    expect(row('ECCLIUM_HTTP_METRICS_ADDRESS').defaultValue).toBe(
      defaultHttpAddress,
    );
    for (const [metrics, server] of [
      ['ECCLIUM_HTTP_METRICS_PORT', 'ECCLIUM_HTTP_PORT'],
      ['ECCLIUM_HTTP_METRICS_ADDRESS', 'ECCLIUM_HTTP_ADDRESS'],
      ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', 'ECCLIUM_ALLOWED_HOSTS'],
    ] as const) {
      expect(
        { kind: row(metrics).kind, maxLength: row(metrics).maxLength },
        metrics,
      ).toEqual({ kind: row(server).kind, maxLength: row(server).maxLength });
    }
  });

  it('marks only the token as a secret and keeps it from every schema', () => {
    expect(
      variables
        .filter((variable) => variable.secret)
        .map((variable) => variable.name),
    ).toEqual([tokenVariableName]);
    expect(row(tokenVariableName).kind).toBe('token');
    expect(plainVariableNames).toEqual(
      variableNames.filter((name) => name !== tokenVariableName),
    );
    expect(Object.isFrozen(plainVariableNames)).toBe(true);
    expect(Object.keys(variableSchemas)).toEqual([...plainVariableNames]);
    expect(Object.keys(environmentSchema.shape)).toEqual([
      ...plainVariableNames,
    ]);
  });

  it('lists the choices exactly, and only for booleans and choices', () => {
    expect(row('ECCLIUM_READ_ONLY').choices).toEqual(['true', 'false']);
    expect(row('ECCLIUM_TOOLSETS').choices).toEqual([
      'persons',
      'events',
      'calendars',
      'wiki',
      'songs',
      'docs',
      'api',
      'all',
    ]);
    expect(new Set(row('ECCLIUM_REDACTION').choices)).toEqual(
      new Set(redactionLevels),
    );
    expect(row('ECCLIUM_LOG_LEVEL').choices).toEqual([...logLevels]);
    expect(row('ECCLIUM_SNAPSHOTS').choices).toEqual(['on', 'off']);
    expect(row('ECCLIUM_WRITE_CONFIRMATION').choices).toEqual([
      ...writeConfirmations,
    ]);
    for (const variable of variables) {
      expect(variable.choices.length > 0, variable.name).toBe(
        variable.kind === 'boolean' ||
          variable.kind === 'choice' ||
          variable.kind === 'list',
      );
    }
  });

  it('lets every default and every choice fit its bound and its schema', () => {
    for (const variable of variables) {
      const values = [
        ...variable.choices,
        ...(variable.defaultValue === undefined ? [] : [variable.defaultValue]),
      ];
      for (const value of values) {
        expect(value.length).toBeLessThanOrEqual(variable.maxLength);
        expect(
          fitsVariable(variable.name as PlainVariableName, value),
          `${variable.name} ${value}`,
        ).toBe(true);
      }
    }
  });

  // The check of the address refuses its own codes up to this bound, so a
  // bound of the table above it keeps every code of the check reachable.
  it('bounds the address above the longest canonical address', () => {
    const longest = 'https://'.length + 253 + ':65535'.length + '/'.length;
    expect(row('ECCLIUM_CHURCHTOOLS_URL').maxLength).toBeGreaterThan(longest);
  });

  it('bounds the token at the longest value a Secret takes', () => {
    const { maxLength } = row(tokenVariableName);
    expect(() => new Secret('a'.repeat(maxLength))).not.toThrow();
    expect(() => new Secret('a'.repeat(maxLength + 1))).toThrow(RangeError);
  });
});

describe('the subject over stdio', () => {
  it('has a pattern without flags that its default fits', () => {
    expect(stdioSubjectPattern.flags).toBe('');
    expect(stdioSubjectPattern.test(defaultStdioSubject)).toBe(true);
  });

  // A reserved subject fits the pattern, so the loader must refuse it on
  // its own.
  it('reserves the placeholder of the audit, which fits the pattern', () => {
    expect(reservedStdioSubjects).toEqual(['invalid']);
    expect(Object.isFrozen(reservedStdioSubjects)).toBe(true);
    for (const subject of reservedStdioSubjects) {
      expect(fitsVariable('ECCLIUM_STDIO_SUBJECT', subject)).toBe(true);
    }
  });
});

// The ways of ADR 0029, in its order. The table holds the default over
// stdio, the loader the one over HTTP, which never takes the echo.
describe('the confirmation of writes', () => {
  it('lists the three ways, frozen, and bounds them at the longest', () => {
    expect(writeConfirmations).toEqual([
      'echo-allowed',
      'elicitation-or-queue',
      'queue',
    ]);
    expect(Object.isFrozen(writeConfirmations)).toBe(true);
    expect(row('ECCLIUM_WRITE_CONFIRMATION').maxLength).toBe(
      Math.max(...writeConfirmations.map((value) => value.length)),
    );
  });

  it('defaults to echo-allowed in the table and to elicitation-or-queue over http', () => {
    expect(row('ECCLIUM_WRITE_CONFIRMATION').defaultValue).toBe('echo-allowed');
    expect(defaultHttpWriteConfirmation).toBe('elicitation-or-queue');
    expect(
      fitsVariable('ECCLIUM_WRITE_CONFIRMATION', defaultHttpWriteConfirmation),
    ).toBe(true);
  });
});

describe('fitsVariable', () => {
  it.each([
    ['ECCLIUM_CHURCHTOOLS_URL', 'https://example.church.tools'],
    ['ECCLIUM_CHURCHTOOLS_URL', 'https://example.church.tools/'],
    ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', '/path/to/token-file'],
    ['ECCLIUM_READ_ONLY', 'false'],
    ['ECCLIUM_REDACTION', 'off'],
    ['ECCLIUM_PSEUDONYM_KEY_FILE', '/path/to/pseudonym-key'],
    ['ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE', '/path/to/pseudonym-key-previous'],
    ['ECCLIUM_TOOLSETS', ''],
    ['ECCLIUM_TOOLSETS', 'persons'],
    ['ECCLIUM_TOOLSETS', 'all'],
    ['ECCLIUM_TOOLSETS', 'songs,wiki,calendars,events,persons'],
    ['ECCLIUM_STATE_DIR', '/path/to/state'],
    ['ECCLIUM_STATE_DIR', '/'],
    ['ECCLIUM_STATE_DIR', `/${'a'.repeat(959)}`],
    ['ECCLIUM_KEYS_DIR', '/path/to/keys'],
    ['ECCLIUM_KEYS_DIR', `/${'a'.repeat(895)}`],
    ['ECCLIUM_SNAPSHOTS', 'on'],
    ['ECCLIUM_SNAPSHOTS', 'off'],
    ['ECCLIUM_ASSIGNMENT_NAMES', 'visible-persons'],
    ['ECCLIUM_ASSIGNMENT_NAMES', 'all'],
    ['ECCLIUM_ABSENCE_DETAILS', 'hidden'],
    ['ECCLIUM_ABSENCE_DETAILS', 'shown'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'echo-allowed'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'elicitation-or-queue'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'queue'],
    ['ECCLIUM_TIME_ZONE', 'Europe/Zurich'],
    ['ECCLIUM_TIME_ZONE', 'Europe/Berlin'],
    ['ECCLIUM_TIME_ZONE', 'America/Argentina/Buenos_Aires'],
    ['ECCLIUM_TIME_ZONE', 'Asia/Kolkata'],
    ['ECCLIUM_TIME_ZONE', 'Etc/UTC'],
    ['ECCLIUM_TIME_ZONE', 'UTC'],
    ['ECCLIUM_HTTP_ADDRESS', '127.0.0.1'],
    ['ECCLIUM_HTTP_ADDRESS', '0.0.0.0'],
    ['ECCLIUM_HTTP_ADDRESS', '::1'],
    ['ECCLIUM_HTTP_PORT', '1'],
    ['ECCLIUM_HTTP_PORT', '8765'],
    ['ECCLIUM_HTTP_PORT', '65535'],
    ['ECCLIUM_ALLOWED_HOSTS', 'mcp.example.org'],
    ['ECCLIUM_ALLOWED_HOSTS', 'mcp.example.org:8443, localhost:8765'],
    ['ECCLIUM_TRUSTED_PROXIES', '10.0.0.0/8'],
    ['ECCLIUM_TRUSTED_PROXIES', '192.0.2.10, fd00::/8, 127.0.0.1'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '1'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '120'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '10000'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '1'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '10'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '1000'],
    ['ECCLIUM_HTTP_METRICS_PORT', '1'],
    ['ECCLIUM_HTTP_METRICS_PORT', '9464'],
    ['ECCLIUM_HTTP_METRICS_PORT', '65535'],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', '127.0.0.1'],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', '0.0.0.0'],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', '::'],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', 'ecclium:9464'],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', 'metrics.example.org, [::1]:9464'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://login.example.org/realms/ecclium'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://login.example.org/realms/ecclium/'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://login.example.org'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://login.example.org:8443/auth'],
    ['ECCLIUM_OAUTH_RESOURCE', 'https://mcp.example.org/mcp'],
    ['ECCLIUM_OAUTH_RESOURCE', 'http://127.0.0.1:8765/mcp'],
    ['ECCLIUM_OAUTH_ALGORITHMS', 'ES256'],
    ['ECCLIUM_OAUTH_ALGORITHMS', 'RS256,PS256,Ed25519'],
    ['ECCLIUM_OAUTH_ALLOW_JWT_TYP', 'true'],
    ['ECCLIUM_OAUTH_SCOPE_READ', 'ecclium:read'],
    ['ECCLIUM_OAUTH_SCOPE_WRITE', 'https://mcp.example.org/write'],
    ['ECCLIUM_OAUTH_KEYS_ORIGIN', 'https://keys.example.org'],
    ['ECCLIUM_OAUTH_KEYS_ORIGIN', 'https://keys.example.org:8443/'],
    ['ECCLIUM_STDIO_SUBJECT', 'a'],
    ['ECCLIUM_STDIO_SUBJECT', 'a'.repeat(32)],
    ['ECCLIUM_STDIO_SUBJECT', 'local-operator-2'],
    ['ECCLIUM_LOG_LEVEL', 'debug'],
  ] as const)('accept %s=%s', (name, value) => {
    expect(fitsVariable(name, value)).toBe(true);
  });

  it.each([
    ['ECCLIUM_CHURCHTOOLS_URL', ''],
    ['ECCLIUM_CHURCHTOOLS_URL', 'http://example.church.tools'],
    ['ECCLIUM_CHURCHTOOLS_URL', 'https://DEMO.example'],
    ['ECCLIUM_CHURCHTOOLS_URL', `https://${'a'.repeat(2048)}.example`],
    ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', ''],
    ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', 'token-file'],
    ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', './token-file'],
    ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', `/${'a'.repeat(4096)}`],
    ['ECCLIUM_READ_ONLY', ''],
    ['ECCLIUM_READ_ONLY', 'TRUE'],
    ['ECCLIUM_READ_ONLY', 'True'],
    ['ECCLIUM_READ_ONLY', ' true'],
    ['ECCLIUM_READ_ONLY', 'true '],
    ['ECCLIUM_READ_ONLY', '1'],
    ['ECCLIUM_READ_ONLY', 'yes'],
    ['ECCLIUM_TOOLSETS', 'Persons'],
    ['ECCLIUM_TOOLSETS', ' persons'],
    ['ECCLIUM_TOOLSETS', 'persons '],
    ['ECCLIUM_TOOLSETS', 'persons, wiki'],
    ['ECCLIUM_TOOLSETS', 'persons,'],
    ['ECCLIUM_TOOLSETS', ',persons'],
    ['ECCLIUM_TOOLSETS', 'persons,,wiki'],
    ['ECCLIUM_TOOLSETS', 'persons,persons'],
    ['ECCLIUM_TOOLSETS', 'all,wiki'],
    ['ECCLIUM_TOOLSETS', 'wiki,all'],
    ['ECCLIUM_TOOLSETS', 'all,all'],
    ['ECCLIUM_TOOLSETS', 'all,api,wiki'],
    ['ECCLIUM_TOOLSETS', 'all,api,api'],
    ['ECCLIUM_TOOLSETS', 'all,docs'],
    ['ECCLIUM_TOOLSETS', 'groups'],
    ['ECCLIUM_TOOLSETS', 'base'],
    ['ECCLIUM_TOOLSETS', 'true'],
    ['ECCLIUM_REDACTION', 'Standard'],
    ['ECCLIUM_REDACTION', 'none'],
    ['ECCLIUM_PSEUDONYM_KEY_FILE', 'pseudonym-key'],
    ['ECCLIUM_PSEUDONYM_KEY_FILE', ''],
    ['ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE', '~/pseudonym-key'],
    ['ECCLIUM_STATE_DIR', ''],
    ['ECCLIUM_STATE_DIR', 'state'],
    ['ECCLIUM_STATE_DIR', '~/state'],
    ['ECCLIUM_STATE_DIR', '/path/to/state/'],
    ['ECCLIUM_STATE_DIR', '/path//to/state'],
    ['ECCLIUM_STATE_DIR', '/path/./state'],
    ['ECCLIUM_STATE_DIR', '/path/../state'],
    ['ECCLIUM_STATE_DIR', `/${'a'.repeat(960)}`],
    ['ECCLIUM_KEYS_DIR', ''],
    ['ECCLIUM_KEYS_DIR', 'keys'],
    ['ECCLIUM_KEYS_DIR', '/path/to/keys/'],
    ['ECCLIUM_KEYS_DIR', '/path/../keys'],
    ['ECCLIUM_KEYS_DIR', `/${'a'.repeat(896)}`],
    ['ECCLIUM_SNAPSHOTS', ''],
    ['ECCLIUM_SNAPSHOTS', 'ON'],
    ['ECCLIUM_SNAPSHOTS', 'true'],
    ['ECCLIUM_SNAPSHOTS', 'no'],
    ['ECCLIUM_ASSIGNMENT_NAMES', ''],
    ['ECCLIUM_ASSIGNMENT_NAMES', 'ALL'],
    ['ECCLIUM_ASSIGNMENT_NAMES', 'visible_persons'],
    ['ECCLIUM_ABSENCE_DETAILS', ''],
    ['ECCLIUM_ABSENCE_DETAILS', 'SHOWN'],
    ['ECCLIUM_WRITE_CONFIRMATION', ''],
    ['ECCLIUM_WRITE_CONFIRMATION', 'QUEUE'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'Echo-allowed'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'echo_allowed'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'elicitation'],
    ['ECCLIUM_WRITE_CONFIRMATION', 'queue '],
    ['ECCLIUM_TIME_ZONE', ''],
    ['ECCLIUM_TIME_ZONE', 'Mars/Base'],
    ['ECCLIUM_TIME_ZONE', '+01:00'],
    ['ECCLIUM_TIME_ZONE', 'europe/zurich'],
    ['ECCLIUM_TIME_ZONE', 'CET'],
    ['ECCLIUM_TIME_ZONE', 'Etc/GMT+1'],
    ['ECCLIUM_TIME_ZONE', 'utc'],
    ['ECCLIUM_TIME_ZONE', ' Europe/Zurich'],
    ['ECCLIUM_TIME_ZONE', 'Europe/Zurich/'],
    ['ECCLIUM_TIME_ZONE', 'Europe/../Zurich'],
    ['ECCLIUM_TIME_ZONE', `Europe/${'A'.repeat(58)}`],
    ['ECCLIUM_STDIO_SUBJECT', ''],
    ['ECCLIUM_STDIO_SUBJECT', 'a'.repeat(33)],
    ['ECCLIUM_STDIO_SUBJECT', 'Local'],
    ['ECCLIUM_STDIO_SUBJECT', 'max.mustermann'],
    ['ECCLIUM_STDIO_SUBJECT', 'max.mustermann@example.org'],
    ['ECCLIUM_STDIO_SUBJECT', 'local stdio'],
    ['ECCLIUM_STDIO_SUBJECT', 'local_stdio'],
    ['ECCLIUM_STDIO_SUBJECT', '-local'],
    ['ECCLIUM_STDIO_SUBJECT', '1local'],
    ['ECCLIUM_STDIO_SUBJECT', 'local\n'],
    ['ECCLIUM_HTTP_ADDRESS', 'localhost'],
    ['ECCLIUM_HTTP_ADDRESS', '[::1]'],
    ['ECCLIUM_HTTP_ADDRESS', '127.1'],
    ['ECCLIUM_HTTP_ADDRESS', '127.0.0.1:8765'],
    ['ECCLIUM_HTTP_PORT', '0'],
    ['ECCLIUM_HTTP_PORT', '08765'],
    ['ECCLIUM_HTTP_PORT', '65536'],
    ['ECCLIUM_HTTP_PORT', '8765 '],
    ['ECCLIUM_HTTP_PORT', '-1'],
    ['ECCLIUM_ALLOWED_HOSTS', ''],
    ['ECCLIUM_ALLOWED_HOSTS', 'mcp.example.org,,localhost'],
    ['ECCLIUM_ALLOWED_HOSTS', 'https://mcp.example.org'],
    ['ECCLIUM_ALLOWED_HOSTS', '127.1'],
    ['ECCLIUM_TRUSTED_PROXIES', ''],
    ['ECCLIUM_TRUSTED_PROXIES', '0.0.0.0/0'],
    ['ECCLIUM_TRUSTED_PROXIES', '10.0.0.1/8'],
    ['ECCLIUM_TRUSTED_PROXIES', 'proxy'],
    ['ECCLIUM_TRUSTED_PROXIES', '[fd00::]/8'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '0'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '10001'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '0120'],
    ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '1e3'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '0'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '1001'],
    ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', ' 10'],
    ['ECCLIUM_HTTP_METRICS_PORT', '0'],
    ['ECCLIUM_HTTP_METRICS_PORT', '09464'],
    ['ECCLIUM_HTTP_METRICS_PORT', '65536'],
    ['ECCLIUM_HTTP_METRICS_PORT', '9464 '],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', 'localhost'],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', '[::1]'],
    ['ECCLIUM_HTTP_METRICS_ADDRESS', '127.0.0.1:9464'],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', ''],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', 'ecclium:9464,,localhost'],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', 'http://ecclium:9464'],
    ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', '127.1'],
    ['ECCLIUM_OAUTH_ISSUER', 'http://login.example.org'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://Login.example.org'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://login.example.org/realms/ecclium?x'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://localhost/realms/ecclium'],
    ['ECCLIUM_OAUTH_ISSUER', 'https://192.0.2.1/realms/ecclium'],
    ['ECCLIUM_OAUTH_RESOURCE', 'https://mcp.example.org/mcp/'],
    ['ECCLIUM_OAUTH_RESOURCE', 'http://mcp.example.org/mcp'],
    ['ECCLIUM_OAUTH_RESOURCE', 'https://mcp.example.org:443/mcp'],
    ['ECCLIUM_OAUTH_ALGORITHMS', 'HS256'],
    ['ECCLIUM_OAUTH_ALGORITHMS', 'none'],
    ['ECCLIUM_OAUTH_ALGORITHMS', 'ES256, EdDSA'],
    ['ECCLIUM_OAUTH_ALLOW_JWT_TYP', 'yes'],
    ['ECCLIUM_OAUTH_SCOPE_READ', 'ecclium read'],
    ['ECCLIUM_OAUTH_SCOPE_READ', ''],
    ['ECCLIUM_OAUTH_SCOPE_WRITE', 'ecclium\\write'],
    ['ECCLIUM_OAUTH_KEYS_ORIGIN', 'http://keys.example.org'],
    ['ECCLIUM_OAUTH_KEYS_ORIGIN', 'https://keys.example.org/jwks'],
    ['ECCLIUM_LOG_LEVEL', 'warning'],
    ['ECCLIUM_LOG_LEVEL', 'INFO'],
  ] as const)('refuse %s=%j', (name, value) => {
    expect(fitsVariable(name, value)).toBe(false);
  });

  // zod reads the length of any value it gets, also of one that is no
  // string, and so runs a getter or a trap of a proxy.
  // The error map of zod gets the input once anyone reads the error, so
  // fitsVariable never does.
  it('asks zod only whether a value fits, never for its error', () => {
    const spy = vi.fn(() => 'custom');
    try {
      z.config({ customError: spy });
      // The positive control: the spy fires once an error is read.
      expect(
        variableSchemas.ECCLIUM_READ_ONLY.safeParse('TRUE').error?.issues,
      ).toBeDefined();
      expect(spy).toHaveBeenCalled();
      spy.mockClear();
      const failing: [PlainVariableName, string][] = [
        ['ECCLIUM_CHURCHTOOLS_URL', 'http://demo.example'],
        ['ECCLIUM_CHURCHTOOLS_TOKEN_FILE', 'token-file'],
        ['ECCLIUM_SECRET_FILE_CHECK', 'RELAXED'],
        ['ECCLIUM_CHURCHTOOLS_REQUESTS_PER_MINUTE', '0'],
        ['ECCLIUM_READ_ONLY', 'TRUE'],
        ['ECCLIUM_REDACTION', 'none'],
        ['ECCLIUM_ASSIGNMENT_NAMES', 'none'],
        ['ECCLIUM_ABSENCE_DETAILS', 'none'],
        ['ECCLIUM_PSEUDONYM_KEY_FILE', 'pseudonym-key'],
        ['ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE', 'pseudonym-key'],
        ['ECCLIUM_TOOLSETS', 'yes'],
        ['ECCLIUM_STATE_DIR', 'state'],
        ['ECCLIUM_KEYS_DIR', 'keys'],
        ['ECCLIUM_KILL_SWITCH_DIR', '/path/to/stop/'],
        ['ECCLIUM_SNAPSHOTS', 'OFF'],
        ['ECCLIUM_WRITE_CONFIRMATION', 'Queue'],
        ['ECCLIUM_TIME_ZONE', 'Mars/Base'],
        ['ECCLIUM_AUDIT_RETENTION_MONTHS', '0'],
        ['ECCLIUM_POLICY_FILE', 'policy.yaml'],
        ['ECCLIUM_MARKER_KEY_FILE', 'marker-key'],
        ['ECCLIUM_ROUTINES_DIR', '/path/to/routines/'],
        ['ECCLIUM_PROVIDERS_FILE', 'providers.yaml'],
        ['ECCLIUM_RUNNER_TOKENS_DIR', '/path/to/tokens/'],
        ['ECCLIUM_DRAFTS_DIR', '/path/to/drafts/'],
        ['ECCLIUM_NOTIFY_FILE', 'notify.jsonl'],
        ['ECCLIUM_RUNNER_METRICS_FILE', '/path/to/runner.prom/'],
        ['ECCLIUM_RUNNER_PING_URL_FILE', 'ping-url'],
        ['ECCLIUM_EGRESS_PROXY', 'http://egress'],
        ['ECCLIUM_EGRESS', 'OFF'],
        ['ECCLIUM_EGRESS_ALLOW_LAN', '192.0.2.5:8443'],
        ['ECCLIUM_HTTP_TOKENS_FILE', 'http-tokens.yaml'],
        ['ECCLIUM_HTTP_ADDRESS', 'localhost'],
        ['ECCLIUM_HTTP_PORT', '0'],
        ['ECCLIUM_ALLOWED_HOSTS', '127.1'],
        ['ECCLIUM_TRUSTED_PROXIES', '0.0.0.0/0'],
        ['ECCLIUM_HTTP_REQUESTS_PER_MINUTE', '0'],
        ['ECCLIUM_HTTP_FAILED_SIGN_INS_PER_MINUTE', '0'],
        ['ECCLIUM_HTTP_METRICS_PORT', '0'],
        ['ECCLIUM_HTTP_METRICS_ADDRESS', 'localhost'],
        ['ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS', '127.1'],
        ['ECCLIUM_OAUTH_ISSUER', 'http://login.example.org'],
        ['ECCLIUM_OAUTH_RESOURCE', 'https://mcp.example.org/mcp/'],
        ['ECCLIUM_OAUTH_ALGORITHMS', 'HS256'],
        ['ECCLIUM_OAUTH_ALLOW_JWT_TYP', 'yes'],
        ['ECCLIUM_OAUTH_SCOPE_READ', 'ecclium read'],
        ['ECCLIUM_OAUTH_SCOPE_WRITE', 'ecclium read'],
        ['ECCLIUM_OAUTH_KEYS_ORIGIN', 'https://localhost'],
        ['ECCLIUM_STDIO_SUBJECT', 'Max'],
        ['ECCLIUM_LOG_LEVEL', 'INFO'],
      ];
      expect(failing.map(([name]) => name)).toEqual([...plainVariableNames]);
      for (const [name, value] of failing) {
        expect(fitsVariable(name, value), name).toBe(false);
      }
      expect(spy).not.toHaveBeenCalled();
    } finally {
      z.config({ customError: undefined });
    }
  });

  it('refuse a value that is no string without asking zod', () => {
    const read: string[] = [];
    const value = Object.defineProperty({}, 'length', {
      get: () => {
        read.push('length');
        return 3;
      },
    }) as unknown as string;
    expect(fitsVariable('ECCLIUM_STDIO_SUBJECT', value)).toBe(false);
    expect(fitsVariable('ECCLIUM_CHURCHTOOLS_TOKEN_FILE', value)).toBe(false);
    expect(read).toEqual([]);
  });

  it.each([tokenVariableName, 'toString', searchToolsVariableName])(
    'throw for %s, which has no schema',
    (name) => {
      expect(() => fitsVariable(name as PlainVariableName, 'value')).toThrow(
        'Only a variable without a secret has a schema.',
      );
    },
  );
});

describe('isHttpPort', () => {
  it.each([
    ['1', true],
    ['8765', true],
    ['65535', true],
    ['0', false],
    ['65536', false],
    ['99999', false],
    ['123456', false],
    ['08765', false],
    ['', false],
    ['8e3', false],
    [' 8765', false],
  ] as const)('reads %j as %s', (value, expected) => {
    expect(isHttpPort(value)).toBe(expected);
  });

  it('refuses a value that is no string', () => {
    expect(isHttpPort(8765 as unknown as string)).toBe(false);
  });
});

describe('environmentSchema', () => {
  it('accepts no variable and every default', () => {
    expect(environmentSchema.safeParse({}).success).toBe(true);
    const defaults = Object.fromEntries(
      variables.flatMap((variable) =>
        variable.defaultValue === undefined
          ? []
          : [[variable.name, variable.defaultValue]],
      ),
    );
    expect(environmentSchema.safeParse(defaults).success).toBe(true);
  });

  it('refuses the token and any other unknown key', () => {
    expect(
      environmentSchema.safeParse({ [tokenVariableName]: 'value' }).success,
    ).toBe(false);
    expect(
      environmentSchema.safeParse({ [searchToolsVariableName]: 'true' })
        .success,
    ).toBe(false);
  });

  it('refuses a value that fails the schema of its variable', () => {
    expect(
      environmentSchema.safeParse({ ECCLIUM_READ_ONLY: 'TRUE' }).success,
    ).toBe(false);
  });
});

describe('readToolsetList', () => {
  it('gives the toolsets once each, frozen, in the order of the names', () => {
    const list = readToolsetList('wiki,persons');
    expect(list).toEqual(['persons', 'wiki']);
    expect(Object.isFrozen(list)).toBe(true);
  });

  it('gives no toolset for an empty value and every one but api for all', () => {
    expect(readToolsetList('')).toEqual([]);
    expect(Object.isFrozen(readToolsetList(''))).toBe(true);
    expect(allToolsets).toBe('all');
    expect(readToolsetList(allToolsets)).toEqual(
      toolsetNames.filter((name) => name !== 'api'),
    );
    expect(Object.isFrozen(readToolsetList(allToolsets))).toBe(true);
  });

  // all leaves out api, so all with api is the one way to name every
  // toolset without listing them (ADR 0067).
  it.each(['all,api', 'api,all'])('gives every toolset for %s', (value) => {
    expect(readToolsetList(value)).toEqual([...toolsetNames]);
    expect(Object.isFrozen(readToolsetList(value))).toBe(true);
  });

  it.each(['all,wiki', 'all,api,wiki', 'api,all,api', 'all,all', 'all,'])(
    'refuses all with anything but api once: %s',
    (value) => {
      expect(readToolsetList(value)).toBeUndefined();
    },
  );

  it('refuses a value longer than every toolset once', () => {
    const longest = toolsetNames.join(',');
    expect(readToolsetList(longest)).toHaveLength(toolsetNames.length);
    expect(row('ECCLIUM_TOOLSETS').maxLength).toBe(longest.length);
    expect(readToolsetList(`${longest},`)).toBeUndefined();
  });

  it('refuses a value that is no string', () => {
    expect(readToolsetList(['persons'] as unknown as string)).toBeUndefined();
  });

  it('names the replaced switch for the search tools', () => {
    expect(searchToolsVariableName).toBe('ECCLIUM_SEARCH_TOOLS');
    expect(variableNames).not.toContain(searchToolsVariableName);
    expect(variableNames).toContain('ECCLIUM_TOOLSETS');
  });
});

describe('isTimeZone', () => {
  // A zone is read with its name as given; Intl may resolve it to an older
  // name of the same zone, which still counts.
  it('takes a name Intl resolves to a zone it lists, and UTC', () => {
    expect(isTimeZone('Europe/Zurich')).toBe(true);
    expect(isTimeZone('Europe/Kyiv')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(row('ECCLIUM_TIME_ZONE')).toMatchObject({
      kind: 'zone',
      maxLength: maxTimeZoneLength,
      choices: [],
    });
  });

  it('refuses a value that is no string before it reads it', () => {
    expect(isTimeZone(7 as unknown as string)).toBe(false);
    expect(isTimeZone(`Europe/${'A'.repeat(maxTimeZoneLength)}`)).toBe(false);
  });
});

describe('the proxy of outbound connections (ADR 0035)', () => {
  it('takes only http://host:port, exactly as the parser gives it back', () => {
    for (const value of [
      'http://egress:3128',
      'http://127.0.0.1:3128',
      'http://[::1]:3128',
      'http://proxy.example.org:80',
    ]) {
      expect(fitsVariable('ECCLIUM_EGRESS_PROXY', value), value).toBe(true);
    }
    for (const value of [
      'http://egress',
      'http://egress:3128/',
      'https://egress:3128',
      'socks5://egress:1080',
      'http://user:secret@egress:3128',
      'http://Egress:3128',
      'http://egress:3128?x=1',
      'http://egress:3128#x',
      'http://egress:0',
      'http://127.1:3128',
      'egress:3128',
    ]) {
      expect(fitsVariable('ECCLIUM_EGRESS_PROXY', value), value).toBe(false);
    }
  });

  it('switches the boundary off only with off', () => {
    expect(row('ECCLIUM_EGRESS').choices).toEqual(['off']);
    expect(fitsVariable('ECCLIUM_EGRESS', 'off')).toBe(true);
    for (const value of ['on', 'OFF', 'false', '0']) {
      expect(fitsVariable('ECCLIUM_EGRESS', value), value).toBe(false);
    }
  });

  it('names the proxies of the shell and of Node.js that Ecclium leaves alone', () => {
    expect(environmentProxyVariableNames).toEqual([
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'NODE_USE_ENV_PROXY',
    ]);
    expect(Object.isFrozen(environmentProxyVariableNames)).toBe(true);
    expect(environmentProxyOption).toBe('--use-env-proxy');
    for (const name of environmentProxyVariableNames) {
      expect(name.startsWith(variablePrefix), name).toBe(false);
    }
  });
});

// The renamed variables (ADR 0055): an old name holds for one minor
// version with a warning, and a row may not outlive it.
describe('the table of renamed variables', () => {
  // The version of the package, which the release raises.
  const { version } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { readonly version: string };

  it('holds rows of the right form, each name once', () => {
    expect(Object.isFrozen(renamedVariables)).toBe(true);
    const olds = renamedVariables.map((entry) => entry.old);
    const currents = renamedVariables.map((entry) => entry.current);
    expect(new Set(olds).size).toBe(olds.length);
    expect(new Set(currents).size).toBe(currents.length);
    for (const entry of renamedVariables) {
      expect(entry.old).toMatch(/^ECCLIUM_[A-Z0-9_]{1,64}$/);
      expect(variableNames).not.toContain(entry.old);
      expect(entry.old).not.toBe(searchToolsVariableName);
      expect(variableNames).toContain(entry.current);
      expect(entry.until).toMatch(
        /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/,
      );
    }
  });

  it('keeps no row past its minor version', () => {
    for (const entry of renamedVariables) {
      expect(renamedVariableHolds(entry, version), entry.old).toBe(true);
    }
  });

  const sample: RenamedVariable = {
    old: 'ECCLIUM_LOGLEVEL',
    current: 'ECCLIUM_LOG_LEVEL',
    until: '0.3',
  };

  it.each([
    ['0.3.0', true],
    ['0.3.9', true],
    ['0.3', true],
    ['0.2.5', true],
    ['0.3.1-rc.1', true],
    ['0.4.0', false],
    ['1.0.0', false],
    ['1.2.0', false],
    ['', false],
    ['x.y.z', false],
    ['0', false],
  ])('lets a row until 0.3 hold in %s: %s', (given, holds) => {
    expect(renamedVariableHolds(sample, given)).toBe(holds);
  });

  it('lets a row with a version that cannot be read hold nowhere', () => {
    expect(renamedVariableHolds({ ...sample, until: 'soon' }, '0.0.0')).toBe(
      false,
    );
    expect(renamedVariableHolds({ ...sample, until: '1.0' }, '0.9.0')).toBe(
      true,
    );
  });

  it('fails for a row once the version of the package lies past it', () => {
    // Counter-check of the test above: a row until the minor version of
    // the package holds now and no longer in the next minor version.
    const [major = '', minor = ''] = version.split('.');
    const now: RenamedVariable = { ...sample, until: `${major}.${minor}` };
    expect(renamedVariableHolds(now, version)).toBe(true);
    expect(
      renamedVariableHolds(now, `${major}.${String(Number(minor) + 1)}.0`),
    ).toBe(false);
  });
});
