import { loadConfig } from '@ecclium/mcp-churchtools-core';
import type { TenantAssignment } from '@ecclium/mcp-churchtools-plugin-api';
import {
  createChurchToolsDouble,
  createMemoryQuotaStore,
  doubleOrigin,
  examplePlugin,
  makeCanary,
} from '@ecclium/mcp-churchtools-testkit';
import { afterEach, describe, expect, it } from 'vitest';

import { createAuditSink } from '../audit/index.js';
import { defaultPolicy } from '../policy/check.js';
import { createToolCatalog } from '../registry/index.js';
import {
  createToolPipeline,
  readinessAssignment,
  type ToolRequest,
} from './pipeline.js';

// The probe of the readiness of the server over HTTP (ADR 0073): the
// account through the one client of the pipeline and its throttle, no
// audit line, and false for every failure. Requests go through the real
// transport on the ChurchTools double, which connects nowhere.

const loaded = loadConfig({
  environment: {
    ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
    ECCLIUM_CHURCHTOOLS_TOKEN: makeCanary('token').value,
  },
  transport: 'stdio',
});
if (!loaded.ok) throw new Error('the configuration of the test is invalid');
const token = loaded.config.churchtoolsToken;

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.close()));
});

const whoamiPath = '/api/whoami?only_allow_authenticated=true';
const json = { headers: { 'content-type': 'application/json' } };
// A name of the account the probe reads, which must never reach a line.
const firstName = makeCanary('name').value;

const account = (guid = '00000000-0000-0000-0000-000000000007'): string =>
  JSON.stringify({
    data: { id: 7, guid, firstName, lastName: 'Mustermann', email: '' },
  });

// The server itself as the actor of the probe, as the composition root
// names it.
const server = readinessAssignment;

const probe = (extra: Partial<ToolRequest> = {}): ToolRequest => ({
  assignment: server,
  mode: 'interactive',
  redaction: 'standard',
  readOnly: true,
  features: [],
  signal: new AbortController().signal,
  ...extra,
});

const setup = (requestsPerMinute = 300) => {
  const double = createChurchToolsDouble({ token });
  open.push(double);
  const catalog = createToolCatalog({
    core: examplePlugin,
    plugins: [],
    readOnly: true,
    toolsets: new Set(['wiki'] as const),
  });
  const auditLines: string[] = [];
  const logLines: string[] = [];
  let now = 0;
  const clock = Object.freeze({
    now: Object.freeze((): number => {
      now += 5;
      return now;
    }),
  });
  const audit = createAuditSink({
    writer: {
      write: (line: string) => {
        auditLines.push(line);
        return true;
      },
    },
    file: { write: () => true, ready: () => true, sync: () => true },
    clock,
    isKnownTool: catalog.has,
  });
  const pipeline = createToolPipeline({
    policy: defaultPolicy,
    catalog,
    audit,
    quota: createMemoryQuotaStore(),
    transport: double.transport,
    origin: doubleOrigin,
    requestsPerMinute,
    clock,
    logging: {
      writer: Object.freeze({
        write: (line: string) => {
          logLines.push(line);
          return true;
        },
      }),
      minLevel: 'debug',
    },
  });
  const logs = () =>
    logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { double, pipeline, auditLines, logLines, logs };
};

describe('the probe of the readiness', () => {
  it('is ready when ChurchTools gives the account, without an audit line', async () => {
    const { double, pipeline, auditLines, logLines, logs } = setup();
    double
      .intercept({ path: whoamiPath, method: 'GET' })
      .reply(200, account(), json);
    expect(await pipeline.ready(probe())).toBe(true);
    // The interceptor matched the query; the list of calls names the path.
    expect(double.calls().map((call) => `${call.method} ${call.path}`)).toEqual(
      ['GET /api/whoami'],
    );
    expect(auditLines).toEqual([]);
    // The lines of the request name the tenant, never the account.
    expect(logs().every((line) => line['tenantId'] === 'default')).toBe(true);
    expect(logLines.join('\n')).not.toContain(firstName);
  });

  it.each([401, 403, 404, 429, 500])(
    'is not ready when ChurchTools answers %i',
    async (status) => {
      const { double, pipeline, auditLines, logs } = setup();
      double
        .intercept({ path: whoamiPath, method: 'GET' })
        .reply(status, '{}', json);
      expect(await pipeline.ready(probe())).toBe(false);
      expect(auditLines).toEqual([]);
      expect(logs().map((line) => line['event'])).toContain(
        'churchtools_whoami_status',
      );
    },
  );

  it('is not ready for an anonymous answer', async () => {
    const { double, pipeline, logs } = setup();
    double
      .intercept({ path: whoamiPath, method: 'GET' })
      .reply(200, account(''), json);
    expect(await pipeline.ready(probe())).toBe(false);
    expect(logs().map((line) => line['event'])).toContain(
      'churchtools_whoami_anonymous',
    );
  });

  it('is not ready when the network fails', async () => {
    const { pipeline, auditLines } = setup();
    expect(await pipeline.ready(probe())).toBe(false);
    expect(auditLines).toEqual([]);
  });

  it('counts against the throttle of the calls and is not ready when it is full', async () => {
    const { double, pipeline, logs } = setup(6);
    double
      .intercept({ path: whoamiPath, method: 'GET' })
      .reply(200, account(), json);
    expect(await pipeline.ready(probe())).toBe(true);
    expect(await pipeline.ready(probe())).toBe(false);
    expect(logs().map((line) => line['event'])).toContain(
      'churchtools_throttled',
    );
    expect(double.calls()).toHaveLength(1);
  });

  it('sends nothing with a signal that is already aborted', async () => {
    const { double, pipeline } = setup();
    expect(await pipeline.ready(probe({ signal: AbortSignal.abort() }))).toBe(
      false,
    );
    expect(double.calls()).toEqual([]);
  });

  it('takes no place of the throttle with a signal that is already aborted', async () => {
    // A throttle of 6 per minute holds one place.
    const { double, pipeline } = setup(6);
    double
      .intercept({ path: whoamiPath, method: 'GET' })
      .reply(200, account(), json);
    expect(await pipeline.ready(probe({ signal: AbortSignal.abort() }))).toBe(
      false,
    );
    expect(await pipeline.ready(probe())).toBe(true);
  });

  it.each([
    ['no assignment', undefined],
    ['an assignment without an actor', { tenantId: 'default' }],
    [
      'an actor the context refuses',
      { tenantId: 'default', actor: { kind: 'user', id: 'unauthenticated' } },
    ],
    ['an assignment behind a proxy', new Proxy(server, {})],
  ])('is not ready and sends nothing for %s', async (_name, assignment) => {
    const { double, pipeline, auditLines } = setup();
    expect(
      await pipeline.ready(
        probe({ assignment: assignment as unknown as TenantAssignment }),
      ),
    ).toBe(false);
    expect(double.calls()).toEqual([]);
    expect(auditLines).toEqual([]);
  });
});

describe('the tenant and actor of the probe', () => {
  it('are the tenant default and the server itself, frozen', () => {
    expect(readinessAssignment).toEqual({
      tenantId: 'default',
      actor: { kind: 'service', id: 'service:readiness' },
    });
    expect(Object.isFrozen(readinessAssignment)).toBe(true);
    expect(Object.isFrozen(readinessAssignment.actor)).toBe(true);
  });
});
