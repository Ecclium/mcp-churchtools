import { describe, expect, it } from 'vitest';

import { loadHealthConfig } from './load.js';

// The configuration of `ecclium health` (ADR 0038): where the check of the
// server over HTTP asks, and which file the check of the runner reads.

const problemsOf = (result: ReturnType<typeof loadHealthConfig>): string[][] =>
  result.ok
    ? []
    : result.problems.map(({ code, variable }) =>
        variable === undefined ? [code] : [code, variable],
      );

const metricsPath = '/data/metrics/runner.prom';

describe('loadHealthConfig for the server over HTTP', () => {
  it('asks loopback on the default port without a list or a token', () => {
    expect(loadHealthConfig({ environment: {}, kind: 'http' })).toEqual({
      ok: true,
      config: {
        kind: 'http',
        address: '127.0.0.1',
        port: 8765,
        host: '127.0.0.1:8765',
      },
    });
  });

  it('takes the first entry of the list as Host, as it stands', () => {
    const cases: readonly [string, string][] = [
      ['mcp.example.org', 'mcp.example.org'],
      ['mcp.example.org:8443,other.example.org', 'mcp.example.org:8443'],
      ['[::1]:9000', '[::1]:9000'],
      ['MCP.Example.ORG', 'mcp.example.org'],
    ];
    for (const [list, host] of cases) {
      const result = loadHealthConfig({
        environment: {
          ECCLIUM_HTTP_ADDRESS: '0.0.0.0',
          ECCLIUM_HTTP_PORT: '9000',
          ECCLIUM_ALLOWED_HOSTS: list,
        },
        kind: 'http',
      });
      expect(result).toEqual({
        ok: true,
        config: { kind: 'http', address: '127.0.0.1', port: 9000, host },
      });
    }
  });

  it('connects to 127.0.0.1 for both wildcard addresses and to any other as given', () => {
    const cases: readonly [string, string][] = [
      ['0.0.0.0', '127.0.0.1'],
      ['::', '127.0.0.1'],
      ['::1', '::1'],
      ['127.0.0.1', '127.0.0.1'],
      ['192.0.2.10', '192.0.2.10'],
    ];
    for (const [bound, asked] of cases) {
      const result = loadHealthConfig({
        environment: {
          ECCLIUM_HTTP_ADDRESS: bound,
          ECCLIUM_ALLOWED_HOSTS: 'mcp.example.org',
        },
        kind: 'http',
      });
      expect(result.ok && result.config).toMatchObject({ address: asked });
    }
  });

  it('reads no value the check does not need, also not a wrong one', () => {
    const result = loadHealthConfig({
      environment: {
        ECCLIUM_CHURCHTOOLS_URL: 'not an address',
        ECCLIUM_READ_ONLY: 'perhaps',
        ECCLIUM_RUNNER_METRICS_FILE: 'relative.prom',
        PATH: '/usr/bin',
      },
      kind: 'http',
    });
    expect(result.ok).toBe(true);
  });

  it('refuses a wrong address, port or list, as the start does', () => {
    const cases: readonly [Record<string, string>, string[][]][] = [
      [
        { ECCLIUM_HTTP_ADDRESS: 'localhost' },
        [['http_address_invalid', 'ECCLIUM_HTTP_ADDRESS']],
      ],
      [
        { ECCLIUM_HTTP_PORT: '0' },
        [['http_port_invalid', 'ECCLIUM_HTTP_PORT']],
      ],
      [
        { ECCLIUM_ALLOWED_HOSTS: 'https://mcp.example.org' },
        [['allowed_hosts_invalid', 'ECCLIUM_ALLOWED_HOSTS']],
      ],
      [
        { ECCLIUM_ALLOWED_HOSTS: '' },
        [['empty_value', 'ECCLIUM_ALLOWED_HOSTS']],
      ],
      [
        { ECCLIUM_HTTP_PORT: '123456' },
        [['value_too_long', 'ECCLIUM_HTTP_PORT']],
      ],
      [
        { ECCLIUM_HTTP_ADDRESS: '', ECCLIUM_HTTP_PORT: 'x' },
        [
          ['empty_value', 'ECCLIUM_HTTP_ADDRESS'],
          ['http_port_invalid', 'ECCLIUM_HTTP_PORT'],
        ],
      ],
    ];
    for (const [environment, problems] of cases) {
      const result = loadHealthConfig({ environment, kind: 'http' });
      expect(problemsOf(result)).toEqual(problems);
    }
  });
});

describe('loadHealthConfig for the runner', () => {
  it('takes the path of the metrics file', () => {
    expect(
      loadHealthConfig({
        environment: { ECCLIUM_RUNNER_METRICS_FILE: metricsPath },
        kind: 'runner',
      }),
    ).toEqual({
      ok: true,
      config: { kind: 'runner', metricsFile: metricsPath },
    });
  });

  it('gives no file when the variable is unset, and leaves the verdict to the command', () => {
    expect(loadHealthConfig({ environment: {}, kind: 'runner' })).toEqual({
      ok: true,
      config: { kind: 'runner', metricsFile: undefined },
    });
  });

  it('refuses a path of another form and reads nothing of the server', () => {
    const cases: readonly [string, string][] = [
      ['', 'empty_value'],
      ['runner.prom', 'metrics_file_invalid'],
      ['/data/metrics/../runner.prom', 'metrics_file_invalid'],
      [`/${'a'.repeat(4096)}`, 'value_too_long'],
    ];
    for (const [value, code] of cases) {
      const result = loadHealthConfig({
        environment: {
          ECCLIUM_RUNNER_METRICS_FILE: value,
          ECCLIUM_HTTP_PORT: 'not read',
        },
        kind: 'runner',
      });
      expect(problemsOf(result)).toEqual([
        [code, 'ECCLIUM_RUNNER_METRICS_FILE'],
      ]);
    }
  });
});

describe('loadHealthConfig for every kind', () => {
  it('stops for an unknown or miscased name, as the start does', () => {
    for (const kind of ['http', 'runner'] as const) {
      const result = loadHealthConfig({
        environment: {
          ECCLIUM_HTTP_PORTS: '8765',
          ecclium_http_port: '8765',
        },
        kind,
      });
      expect(problemsOf(result)).toEqual([
        ['miscased_variable', 'ECCLIUM_HTTP_PORT'],
        ['unknown_variable', 'ECCLIUM_HTTP_PORTS'],
      ]);
    }
  });

  it('takes a value under its former name and refuses both names together', () => {
    const table = [
      {
        old: 'ECCLIUM_SERVE_PORT',
        current: 'ECCLIUM_HTTP_PORT',
        until: '0.1',
      },
    ] as const;
    const taken = loadHealthConfig({
      environment: { ECCLIUM_SERVE_PORT: '9100' },
      kind: 'http',
      renamedVariables: table,
    });
    expect(taken.ok && taken.config).toMatchObject({
      port: 9100,
      host: '127.0.0.1:9100',
    });
    const both = loadHealthConfig({
      environment: { ECCLIUM_SERVE_PORT: '9100', ECCLIUM_HTTP_PORT: '9100' },
      kind: 'http',
      renamedVariables: table,
    });
    expect(problemsOf(both)).toEqual([
      ['renamed_variable_conflict', 'ECCLIUM_HTTP_PORT'],
    ]);
  });

  it('refuses sources that are no plain record or an unknown kind', () => {
    const getter = {
      environment: {},
      get kind(): string {
        return 'http';
      },
    };
    for (const sources of [
      undefined,
      null,
      [],
      { environment: [], kind: 'http' },
      { environment: {}, kind: 'stdio' },
      { environment: {} },
      { environment: { ECCLIUM_HTTP_PORT: 8765 }, kind: 'http' },
      { environment: {}, kind: 'http', renamedVariables: [{ old: 1 }] },
      getter,
    ]) {
      expect(() =>
        loadHealthConfig(
          sources as unknown as Parameters<typeof loadHealthConfig>[0],
        ),
      ).toThrow(TypeError);
    }
  });

  it('cuts the list of problems at the limit and counts the rest', () => {
    const environment: Record<string, string> = {};
    for (let index = 0; index < 40; index += 1) {
      environment[`ECCLIUM_UNKNOWN_${String(index).padStart(2, '0')}`] = 'x';
    }
    const result = loadHealthConfig({ environment, kind: 'runner' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toHaveLength(32);
      expect(result.omittedProblems).toBe(8);
    }
  });

  it('returns frozen results', () => {
    const good = loadHealthConfig({ environment: {}, kind: 'http' });
    const bad = loadHealthConfig({
      environment: { ECCLIUM_HTTP_PORT: 'x' },
      kind: 'http',
    });
    expect(Object.isFrozen(good)).toBe(true);
    expect(good.ok && Object.isFrozen(good.config)).toBe(true);
    expect(Object.isFrozen(bad)).toBe(true);
  });
});
