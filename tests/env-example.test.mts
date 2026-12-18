import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import {
  loadConfig,
  type StateDirFileSystem,
  type TokenFileSystem,
  tokenVariableName,
  variableNames,
  variables,
} from '@ecclium/mcp-churchtools-core';
import { makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import { environmentSchema } from '../packages/core/src/config/variables.ts';

// .env.example documents every variable of the configuration that holds no
// secret (ADR 0055). This test keeps it in step with the table of
// variables in core: every name once, in table order, with its default.
// The key files for pseudonyms stand only in comments, like the token: a
// placeholder path there would stop every start that copies the file, and
// the keys do something only with the level strict (ADR 0069). So does the
// folder of the day keys, which only a server that writes needs
// (ADR 0031), and the folder of the kill switches, which only replaces
// the folder stop of the folder of state (ADR 0029), and the key file of
// the check codes, which only a server that adds pages and sections to the
// wiki needs (ADR 0032), and the
// folders of the routines and of the drafts and the files of the providers
// and of the notices and the metrics file, which only the runner needs, and
// the folder of its tokens (ADR 0033), and the proxy, the switch for a
// runner without it and the targets in the local network, which have no
// default (ADR 0035), and the file of the bearer tokens, which only the
// server over HTTP and `ecclium token` read (ADR 0074), and the list of
// allowed hosts and the trusted proxies, whose entries name the
// installation (ADR 0073), and the port of the metrics, which has no
// default because without one there are no metrics, and its list of
// hosts, whose entries name the installation too (ADR 0073). The zone
// of the texts has no default either: a copied zone that is not the one of
// the installation would refuse the wrong times as whole days. The
// variables of the OAuth mode stand only in comments as well, although
// four of them have defaults: without the issuer, which names the
// sign-in service of the installation, each of them stops a start over
// HTTP (ADR 0074). So does the confirmation of writes: its default
// depends on the transport, and a copied echo-allowed would weaken a
// server over HTTP (ADR 0073).

const commentedOnly: readonly string[] = [
  tokenVariableName,
  'ECCLIUM_PSEUDONYM_KEY_FILE',
  'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE',
  'ECCLIUM_KEYS_DIR',
  'ECCLIUM_KILL_SWITCH_DIR',
  'ECCLIUM_TIME_ZONE',
  'ECCLIUM_WRITE_CONFIRMATION',
  'ECCLIUM_MARKER_KEY_FILE',
  'ECCLIUM_POLICY_FILE',
  'ECCLIUM_ROUTINES_DIR',
  'ECCLIUM_PROVIDERS_FILE',
  'ECCLIUM_RUNNER_TOKENS_DIR',
  'ECCLIUM_DRAFTS_DIR',
  'ECCLIUM_NOTIFY_FILE',
  'ECCLIUM_RUNNER_METRICS_FILE',
  'ECCLIUM_RUNNER_PING_URL_FILE',
  'ECCLIUM_EGRESS_PROXY',
  'ECCLIUM_EGRESS',
  'ECCLIUM_EGRESS_ALLOW_LAN',
  'ECCLIUM_HTTP_TOKENS_FILE',
  'ECCLIUM_ALLOWED_HOSTS',
  'ECCLIUM_TRUSTED_PROXIES',
  'ECCLIUM_HTTP_METRICS_PORT',
  'ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS',
  'ECCLIUM_OAUTH_ISSUER',
  'ECCLIUM_OAUTH_RESOURCE',
  'ECCLIUM_OAUTH_ALGORITHMS',
  'ECCLIUM_OAUTH_ALLOW_JWT_TYP',
  'ECCLIUM_OAUTH_SCOPE_READ',
  'ECCLIUM_OAUTH_SCOPE_WRITE',
  'ECCLIUM_OAUTH_KEYS_ORIGIN',
];

const text = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const lines = text.split('\n').slice(0, -1);

// A value may be empty: ECCLIUM_TOOLSETS takes that as no toolset.
const assignment = /^(ECCLIUM_[A-Z0-9_]+)=([^\s#"'`=]*)$/;
const comment = /^#( [^\s].*)?$/;

const assignments = lines.flatMap((line) => {
  const match = assignment.exec(line);
  return match ? [[match[1] ?? '', match[2] ?? ''] as const] : [];
});
const values = Object.fromEntries(assignments);
const comments = lines.filter((line) => line.startsWith('#'));

/** One good token file in memory: the path in the file is a placeholder. */
const goodFile = (): TokenFileSystem => {
  const bytes = new TextEncoder().encode(`${makeCanary('token').value}\n`);
  const state = { position: 0 };
  return {
    openSync: () => {
      state.position = 0;
      return 3;
    },
    fstatSync: () => ({
      isFile: () => true,
      uid: 1000,
      mode: 0o100600,
      size: bytes.length,
    }),
    readSync: (_fd, buffer, offset, length) => {
      const chunk = bytes.subarray(state.position, state.position + length);
      buffer.set(chunk, offset);
      state.position += chunk.length;
      return chunk.length;
    },
    closeSync: () => undefined,
    getuid: () => 1000,
    constants: { O_RDONLY: 0, O_NOFOLLOW: 1, O_NONBLOCK: 2, O_NOCTTY: 4 },
  };
};

/**
 * One good folder of state in memory: the path in the file is a
 * placeholder, a folder of the user with 0700 and no folder audit yet.
 */
const goodFolder = (): StateDirFileSystem => ({
  lstatSync: (path) => {
    if (path.endsWith('/audit')) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return {
      isDirectory: () => true,
      isSymbolicLink: () => false,
      uid: 1000,
      mode: 0o40700,
    };
  },
  getuid: () => 1000,
  constants: { O_NOFOLLOW: 1, O_DIRECTORY: 2, O_NOCTTY: 4 },
});

describe('.env.example', () => {
  it('has only comments, empty lines and plain assignments', () => {
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toMatch(/\r|\t| \n/);
    for (const line of lines) {
      expect(
        line === '' || comment.test(line) || assignment.test(line),
        line,
      ).toBe(true);
    }
  });

  it('sets every other variable once, in the order of the table', () => {
    expect(assignments.map(([name]) => name)).toEqual(
      variableNames.filter((name) => !commentedOnly.includes(name)),
    );
  });

  it('reads the same with the parser of Node.js', () => {
    expect({ ...parseEnv(text) }).toEqual(values);
  });

  it('gives the defaults of the table and the placeholder address', () => {
    for (const variable of variables) {
      if (
        variable.defaultValue !== undefined &&
        !commentedOnly.includes(variable.name)
      ) {
        expect(values[variable.name], variable.name).toBe(
          variable.defaultValue,
        );
      }
    }
    expect(values.ECCLIUM_CHURCHTOOLS_URL).toBe('https://example.church.tools');
  });

  it('passes the schema of the table and loads without a problem', () => {
    expect(environmentSchema.safeParse(values).success).toBe(true);
    const result = loadConfig({
      environment: values,
      transport: 'stdio',
      tokenFiles: goodFile(),
      stateDirFiles: goodFolder(),
    });
    expect(result.report.problems).toEqual([]);
    expect(result.report.warnings).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each(commentedOnly)('names %s only in comments', (name) => {
    const named = lines.filter((line) =>
      line.split(/[^A-Z0-9_]/).includes(name),
    );
    expect(named.length).toBeGreaterThan(0);
    for (const line of named) expect(line.startsWith('#'), line).toBe(true);
  });

  it('never gives the token a value, not even in a comment', () => {
    expect(text).not.toContain(`${tokenVariableName}=`);
  });

  it('names no variable that the table does not know', () => {
    for (const name of text.match(/ECCLIUM_[A-Z0-9_]*[A-Z0-9]/g) ?? []) {
      expect(variableNames, name).toContain(name);
    }
  });

  // Chapter 9 of brand/README.md: «Sie», ss, quotes «so», no em dash, no
  // exclamation mark, none of the words it lists.
  it('follows the rules of the brand in its comments', () => {
    const prose = comments.join('\n');
    expect(prose).not.toMatch(/[ß—–!"„“”'‚‘’]/);
    expect(prose.split('«').length).toBe(prose.split('»').length);
    expect(prose).not.toMatch(/\b(du|dein|deine|dich|dir)\b/i);
    expect(prose).not.toMatch(
      /revolutionär|nahtlos|einzigartig|smart|magisch|mühelos|einfach|100 % sicher/i,
    );
  });
});
