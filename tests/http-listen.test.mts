import { once } from 'node:events';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  connect,
  createServer as createNetServer,
  type Socket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import {
  addDays,
  createBearerToken,
  createToolCatalog,
  hashBearerToken,
  serializeBearerTokens,
  type ToolOutcome,
  type ToolPipeline,
} from '@ecclium/mcp-churchtools-core';
import type {
  Identity,
  LogFields,
  Logger,
  TenantResolver,
} from '@ecclium/mcp-churchtools-plugin-api';
import {
  createHttpMetrics,
  createHttpReadiness,
  type HttpListener,
  parseAllowedHosts,
  type HttpRateLimits,
  listenHttp,
  maxHttpBodyBytes,
  maxHttpHeaderBytes,
  type RateCount,
} from '@ecclium/mcp-churchtools-server/http';
import {
  createChurchToolsDouble,
  doubleOrigin,
  examplePlugin,
  makeCanary,
  redactedOutcome,
} from '@ecclium/mcp-churchtools-testkit';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { exitCodes } from '../packages/cli/src/exit-codes.ts';
import { createOutput } from '../packages/cli/src/output/index.ts';
import { runServeHttp } from '../packages/cli/src/serve-http/serve.ts';

// The one test that binds the server over HTTP to a port (ADR 0073), on
// 127.0.0.1 with a port the system picks, as the network guard of the
// tests allows (ADR 0052). Every other test calls the application in
// process. The client is a raw socket, because fetch can send neither a
// chosen Host, two headers of the same name, the absolute form of a
// target nor headers that arrive slowly. The limits of time are short, so
// that the timeouts of Node.js fire within the test.

const token = makeCanary('token').value;

const identity: Identity = Object.freeze({
  source: 'bearer',
  subject: 'person-id-1',
  scopes: Object.freeze(['read'] as const),
});

const resolver: TenantResolver = Object.freeze({
  resolve: () =>
    Promise.resolve(
      Object.freeze({
        tenantId: 'demo-tenant' as never,
        actor: Object.freeze({
          kind: 'user',
          id: 'bearer:person-id-1',
        }) as never,
      }),
    ),
});

const done: ToolOutcome = redactedOutcome({ email: 'm***@example.org' });

interface Logged {
  readonly level: string;
  readonly event: string;
  readonly fields: LogFields | undefined;
}
const logged: Logged[] = [];
const logger: Logger = Object.freeze({
  debug: (event: string, fields?: LogFields) => {
    logged.push({ level: 'debug', event, fields });
  },
  info: (event: string, fields?: LogFields) => {
    logged.push({ level: 'info', event, fields });
  },
  warn: (event: string, fields?: LogFields) => {
    logged.push({ level: 'warn', event, fields });
  },
  error: (event: string, fields?: LogFields) => {
    logged.push({ level: 'error', event, fields });
  },
});
const events = (): string[] => logged.map((entry) => entry.event);

// A call of a tool can be held until the client goes away, to see that
// the signal of the request aborts.
const held: {
  next: boolean;
  started?: () => void;
  aborted?: () => void;
} = { next: false };

const pipeline: ToolPipeline = {
  undo: () => Promise.resolve({ kind: 'off' }),
  adopt: () => Promise.resolve({ kind: 'off' }),
  reject: () => Promise.resolve({ kind: 'off' }),
  approve: () => Promise.resolve({ kind: 'off' }),
  listQueue: () => Promise.resolve({ kind: 'off' }),
  showQueue: () => Promise.resolve({ kind: 'off' }),
  ready: () => Promise.resolve(false),
  callForRun: () =>
    Promise.resolve({ ok: false, code: 'internal', transient: false }),
  writeForRun: () =>
    Promise.resolve({
      ok: false,
      code: 'internal',
      sent: false,
      transient: false,
    }),
  endRun: () => false,
  call: (_name, _input, request) => {
    if (!held.next) return Promise.resolve(done);
    held.next = false;
    held.started?.();
    return new Promise<ToolOutcome>((resolve) => {
      request.signal.addEventListener('abort', () => {
        held.aborted?.();
        resolve(done);
      });
    });
  },
};

let server: HttpListener;
// The counters of the server, which the port for the metrics shows.
const metrics = createHttpMetrics();
// The keys the rate limit counts, so that a test sees which address of a
// client the bridge handed the application (ADR 0073). It never limits.
const countedAddresses: string[] = [];
const notLimited: RateCount = Object.freeze({
  limited: false,
  retryAfterSeconds: 1,
  firstOver: false,
  sharedOpened: false,
});
const recordingLimits: HttpRateLimits = Object.freeze({
  countRequest: () => notLimited,
  countFailedSignIn: (address: string) => {
    countedAddresses.push(address);
    return notLimited;
  },
  countUnsignedLine: () => notLimited,
});
const stderr = vi.spyOn(process.stderr, 'write');
const consoleCalls = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
  (level) => vi.spyOn(console, level),
);

// The options of a server; the limits of time are short, so that the
// timeouts of Node.js fire within the test.
const optionsOf = (
  limits: Parameters<typeof listenHttp>[0]['limits'] = {},
): Parameters<typeof listenHttp>[0] => ({
  catalog: createToolCatalog({
    core: examplePlugin,
    plugins: [],
    readOnly: true,
    toolsets: new Set(['wiki'] as const),
  }),
  pipeline,
  authenticate: (request) => {
    const header = request.headers.get('authorization');
    return Promise.resolve(
      header === `Bearer ${token}`
        ? { ok: true, identity }
        : { ok: false, reason: header === null ? 'missing' : 'unknown' },
    );
  },
  resolver,
  mode: 'interactive',
  redaction: 'standard',
  readOnly: true,
  logger,
  version: '0.0.0',
  rateLimits: recordingLimits,
  // The lines of failed sign-ins have tests of their own in the place
  // and at the command line (ADR 0074).
  recordSignInRefusal: () => undefined,
  // A probe that says ready, so that /readyz answers over the socket; the
  // cache has tests of its own (ADR 0073).
  readiness: createHttpReadiness({
    probe: () => Promise.resolve(true),
    clock: { now: () => 0 },
    logger,
  }),
  // The counters of the process, read through the port for the metrics.
  metrics,
  metricsPort: 0,
  port: 0,
  limits: {
    headersMs: 300,
    requestMs: 2_000,
    keepAliveMs: 2_000,
    checkEveryMs: 50,
    closeMs: 500,
    ...limits,
  },
});

beforeAll(async () => {
  server = await listenHttp(optionsOf());
  stderr.mockClear();
  for (const spy of consoleCalls) spy.mockClear();
});

afterAll(async () => {
  await server.close();
  stderr.mockRestore();
  for (const spy of consoleCalls) spy.mockRestore();
});

interface Answer {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}

/**
 * A raw client: writes bytes, reads answers one after the other. An answer
 * with Content-Length ends after its body, one without it at the close of
 * the connection, as the answers Node.js writes itself.
 */
const open = async (port = server.port) => {
  const socket: Socket = connect({ host: '127.0.0.1', port });
  await once(socket, 'connect');
  const state = { buffer: Buffer.alloc(0), closed: false };
  const waiting: (() => void)[] = [];
  const wake = (): void => {
    for (const resume of waiting.splice(0)) resume();
  };
  socket.on('data', (chunk: Buffer) => {
    state.buffer = Buffer.concat([state.buffer, chunk]);
    wake();
  });
  socket.on('close', () => {
    state.closed = true;
    wake();
  });
  // A write after the server closed fails; the test reads what came back.
  socket.on('error', () => undefined);

  const parse = (): Answer | undefined => {
    const end = state.buffer.indexOf('\r\n\r\n');
    if (end < 0) return undefined;
    const lines = state.buffer
      .subarray(0, end)
      .toString('latin1')
      .split('\r\n');
    const status = Number(lines[0]?.split(' ')[1]);
    const headers = lines.slice(1).map((line) => {
      const colon = line.indexOf(':');
      return [
        line.slice(0, colon).toLowerCase(),
        line.slice(colon + 1).trim(),
      ] as const;
    });
    const length = headers.find(([name]) => name === 'content-length')?.[1];
    const start = end + 4;
    // An interim answer such as 100 Continue has no body.
    if (status >= 100 && status < 200) {
      state.buffer = state.buffer.subarray(start);
      return { status, headers, body: '' };
    }
    if (length === undefined) {
      if (!state.closed) return undefined;
      const body = state.buffer.subarray(start).toString('utf8');
      state.buffer = Buffer.alloc(0);
      return { status, headers, body };
    }
    const stop = start + Number(length);
    if (state.buffer.length < stop) return undefined;
    const body = state.buffer.subarray(start, stop).toString('utf8');
    state.buffer = state.buffer.subarray(stop);
    return { status, headers, body };
  };

  const answer = async (): Promise<Answer | undefined> => {
    for (;;) {
      const parsed = parse();
      if (parsed !== undefined) return parsed;
      if (state.closed) return undefined;
      await new Promise<void>((resume) => waiting.push(resume));
    }
  };

  const closed = async (): Promise<void> => {
    while (!state.closed) {
      await new Promise<void>((resume) => waiting.push(resume));
    }
  };

  return {
    socket,
    write: (data: string | Uint8Array): void => {
      if (!socket.destroyed) socket.write(data);
    },
    answer,
    closed,
    end: (): void => {
      socket.destroy();
    },
  };
};

const host = (): string => `127.0.0.1:${String(server.port)}`;

const envelope = {
  [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
  [CLIENT_INFO_META_KEY]: { name: 'test-client', version: '1.0.0' },
  [CLIENT_CAPABILITIES_META_KEY]: {},
};

/** A request of the 2026 era as raw text, with headers to replace. */
const post = (
  method: string,
  params: Readonly<Record<string, unknown>> = {},
  replace: Readonly<Record<string, string>> = {},
): string => {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method,
    params: { ...params, _meta: envelope },
  });
  const headers: Record<string, string> = {
    Host: host(),
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${token}`,
    'Mcp-Protocol-Version': '2026-07-28',
    'Mcp-Method': method,
    ...(typeof params['name'] === 'string'
      ? { 'Mcp-Name': params['name'] }
      : {}),
    'Content-Length': String(Buffer.byteLength(body)),
    ...replace,
  };
  const lines = Object.entries(headers).map(
    ([name, value]) => `${name}: ${value}`,
  );
  return `POST /mcp HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n${body}`;
};

const noCors = (answer: Answer | undefined): void => {
  expect(answer).toBeDefined();
  expect(
    answer?.headers.filter(([name]) => name.startsWith('access-control-')),
  ).toEqual([]);
};

describe('the server over HTTP on 127.0.0.1', () => {
  it('answers a list of tools as JSON, in one piece with its length', async () => {
    const client = await open();
    client.write(post('tools/list'));
    const answer = await client.answer();
    client.end();
    expect(answer?.status).toBe(200);
    expect(
      answer?.headers.find(([name]) => name === 'content-type')?.[1],
    ).toMatch(/^application\/json/);
    expect(answer?.headers.some(([name]) => name === 'transfer-encoding')).toBe(
      false,
    );
    expect(JSON.parse(answer?.body ?? '')).toMatchObject({ id: 1 });
    noCors(answer);
  });

  it('refuses a Host with another port and two Host headers with 403', async () => {
    const before = logged.length;
    const client = await open();
    client.write(
      post('tools/list', {}, { Host: `127.0.0.1:${String(server.port + 1)}` }),
    );
    expect((await client.answer())?.status).toBe(403);
    client.write(
      post('tools/list').replace(
        '\r\nContent-Type',
        `\r\nHost: ${host()}\r\nContent-Type`,
      ),
    );
    expect((await client.answer())?.status).toBe(403);
    client.end();
    expect(logged.slice(before).map((entry) => entry.event)).toEqual([
      'http_host_refused',
      'http_host_refused',
    ]);
  });

  it('refuses a target in the absolute form with 400 and a fixed sentence', async () => {
    const before = logged.length;
    const client = await open();
    client.write(
      post('tools/list').replace('POST /mcp ', `POST http://${host()}/mcp `),
    );
    const answer = await client.answer();
    client.end();
    expect(answer?.status).toBe(400);
    expect(answer?.body).toContain(
      'This server takes only requests to a path, with headers it can read.',
    );
    expect(logged.slice(before).map((entry) => entry.event)).toEqual([
      'http_request_malformed',
    ]);
  });

  it('answers 401 without a sign-in before the body has arrived', async () => {
    countedAddresses.length = 0;
    const client = await open();
    client.write(
      `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Type: application/json\r\nContent-Length: 500000\r\n\r\n{`,
    );
    const answer = await client.answer();
    client.end();
    expect(answer?.status).toBe(401);
    // The challenge of the sign-in passes the bridge (ADR 0074).
    // Without a token nothing counts against the address.
    expect(countedAddresses).toEqual([]);
    expect(answer?.headers).toContainEqual([
      'www-authenticate',
      'Bearer realm="ecclium"',
    ]);
  });

  it('hands the application the address of the client of the socket', async () => {
    countedAddresses.length = 0;
    const client = await open();
    client.write(
      `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nAuthorization: Bearer not-a-token\r\nX-Forwarded-For: 198.51.100.7\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`,
    );
    const answer = await client.answer();
    client.end();
    expect(answer?.status).toBe(401);
    // The failed sign-in counts against the address of the socket; the
    // header counts for nothing without a trusted proxy.
    expect(countedAddresses).toEqual(['127.0.0.1']);
  });

  it('answers OPTIONS without a header for CORS, with and without a sign-in', async () => {
    const preflight = (authorization: string): string =>
      `OPTIONS /mcp HTTP/1.1\r\nHost: ${host()}\r\nOrigin: http://${host()}\r\nAccess-Control-Request-Method: POST\r\nAccess-Control-Request-Headers: authorization, content-type\r\n${authorization}Content-Length: 0\r\n\r\n`;
    const client = await open();
    client.write(preflight(''));
    const refused = await client.answer();
    client.write(preflight(`Authorization: Bearer ${token}\r\n`));
    const signedIn = await client.answer();
    client.end();
    expect(refused?.status).toBe(401);
    expect(signedIn?.status).toBe(405);
    noCors(refused);
    noCors(signedIn);
  });

  it('refuses a body in chunks over 1 MiB with 413, reads away the rest and keeps the connection', async () => {
    const before = logged.length;
    const client = await open();
    client.write(
      `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Type: application/json\r\nAuthorization: Bearer ${token}\r\nTransfer-Encoding: chunked\r\n\r\n`,
    );
    // About 640 KiB past the limit: more than Node.js buffers on its own
    // once the body was read in part, less than the bridge reads away.
    const piece = Buffer.alloc(64 * 1024, 'a');
    const pieces = Math.ceil(maxHttpBodyBytes / piece.length) + 10;
    for (let index = 0; index < pieces; index += 1) {
      client.write(`${piece.length.toString(16)}\r\n`);
      client.write(piece);
      client.write('\r\n');
    }
    client.write('0\r\n\r\n');
    const refused = await client.answer();
    expect(refused?.status).toBe(413);
    // The rest of the body was read away, so the connection takes the
    // next request.
    client.write(post('tools/list'));
    expect((await client.answer())?.status).toBe(200);
    client.end();
    expect(logged.slice(before).map((entry) => entry.event)).toEqual([
      'http_body_too_large',
    ]);
  });

  it('ends the connection when the rest of a body runs past 1 MiB more', async () => {
    const client = await open();
    client.write(
      `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Type: application/json\r\nAuthorization: Bearer ${token}\r\nTransfer-Encoding: chunked\r\n\r\n`,
    );
    const piece = Buffer.alloc(64 * 1024, 'a');
    const pieces = Math.ceil((3 * maxHttpBodyBytes) / piece.length);
    for (
      let index = 0;
      index < pieces && !client.socket.destroyed;
      index += 1
    ) {
      client.write(`${piece.length.toString(16)}\r\n`);
      client.write(piece);
      client.write('\r\n');
    }
    await client.closed();
    client.end();
  });

  it.each([
    [
      'headers over 16 KiB',
      () =>
        `GET /mcp HTTP/1.1\r\nHost: ${host()}\r\nX-Pad: ${'a'.repeat(maxHttpHeaderBytes)}\r\n\r\n`,
      431,
    ],
    [
      'Content-Length together with Transfer-Encoding',
      () =>
        `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
      400,
    ],
  ])(
    'answers %s as Node.js does, with a line of its own in the log',
    async (_, text, status) => {
      const before = logged.length;
      const client = await open();
      client.write(text());
      const answer = await client.answer();
      await client.closed();
      expect(answer?.status).toBe(status);
      expect(logged.slice(before).map((entry) => entry.event)).toEqual([
        'http_client_error',
      ]);
    },
  );

  it('leaves HTTP/1.1 without Host to Node.js, which answers 400 and closes', async () => {
    const before = logged.length;
    const client = await open();
    client.write('GET /mcp HTTP/1.1\r\n\r\n');
    const answer = await client.answer();
    await client.closed();
    expect(answer?.status).toBe(400);
    expect(logged.slice(before)).toEqual([]);
  });

  it('answers headers that do not arrive in time with 408 and ends the connection', async () => {
    const before = logged.length;
    const client = await open();
    client.write(`POST /mcp HTTP/1.1\r\nHost: ${host()}\r\n`);
    const answer = await client.answer();
    await client.closed();
    expect(answer?.status).toBe(408);
    expect(logged.slice(before).map((entry) => entry.event)).toEqual([
      'http_client_error',
    ]);
  });

  it('aborts the signal of a call when the client goes away', async () => {
    const started = new Promise<void>((resolve) => {
      held.started = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      held.aborted = resolve;
    });
    held.next = true;
    const client = await open();
    client.write(
      post('tools/call', { name: 'ct_example_echo', arguments: {} }),
    );
    await started;
    client.end();
    await aborted;
  });

  it.each([
    [
      'in the middle of the headers',
      (): string => `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Ty`,
    ],
    [
      'in the middle of the body',
      (): string =>
        `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Type: application/json\r\nAuthorization: Bearer ${token}\r\nContent-Length: 1000\r\n\r\n{"jsonrpc"`,
    ],
  ])(
    'writes no line for the client error when the client ends the connection %s',
    async (_, text) => {
      const before = logged.length;
      const client = await open();
      client.write(text());
      // Give the bridge time to see the request before the end.
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      client.socket.end();
      await client.closed();
      // Let the error of the parser reach the bridge.
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      expect(logged.slice(before).map((entry) => entry.event)).not.toContain(
        'http_client_error',
      );
    },
  );

  it('answers CONNECT with 400 and a line, and opens no tunnel', async () => {
    const before = logged.length;
    const client = await open();
    client.write(
      `CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\n`,
    );
    const answer = await client.answer();
    await client.closed();
    expect(answer?.status).toBe(400);
    expect(logged.slice(before).map((entry) => entry.event)).toEqual([
      'http_request_malformed',
    ]);
  });

  it('asks for the body of Expect: 100-continue only after the sign-in', async () => {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { _meta: envelope },
    });
    const refusedClient = await open();
    refusedClient.write(
      `POST /mcp HTTP/1.1\r\nHost: ${host()}\r\nContent-Type: application/json\r\nExpect: 100-continue\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\n\r\n`,
    );
    const refused = await refusedClient.answer();
    refusedClient.end();
    expect(refused?.status).toBe(401);
    // The same request with Expect, first without its body.
    const [head = ''] = post('tools/list')
      .replace(
        '\r\nContent-Length',
        '\r\nExpect: 100-continue\r\nContent-Length',
      )
      .split('\r\n\r\n');
    const client = await open();
    client.write(`${head}\r\n\r\n`);
    const leave = await client.answer();
    expect(leave?.status).toBe(100);
    client.write(body);
    const answered = await client.answer();
    client.end();
    expect(answered?.status).toBe(200);
  });

  it('writes nothing past the logger and never names the token', () => {
    expect(stderr).not.toHaveBeenCalled();
    for (const spy of consoleCalls) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).not.toContain(token);
    expect(new Set(events())).not.toContain('http_server_error');
  });

  it('answers /healthz and /readyz without a token, HEAD without a body and without a length', async () => {
    const answers: (Answer | undefined)[] = [];
    for (const request of [
      `GET /healthz HTTP/1.1\r\nHost: ${host()}\r\n\r\n`,
      `GET /readyz HTTP/1.1\r\nHost: ${host()}\r\n\r\n`,
      // Without a length the answer ends with the connection.
      `HEAD /healthz HTTP/1.1\r\nHost: ${host()}\r\nConnection: close\r\n\r\n`,
      `GET /healthz HTTP/1.1\r\nHost: evil.example\r\n\r\n`,
    ]) {
      const client = await open();
      client.write(request);
      answers.push(await client.answer());
      client.end();
    }
    expect(answers.map((answer) => answer?.status)).toEqual([
      200, 200, 200, 403,
    ]);
    expect(answers.map((answer) => answer?.body)).toEqual([
      'ok\n',
      'ready\n',
      '',
      expect.stringContaining('does not answer for this host'),
    ]);
    expect(answers[0]?.headers).toContainEqual(['content-length', '3']);
    expect(
      answers[2]?.headers.some(([name]) => name === 'content-length'),
    ).toBe(false);
  });

  it('serves the counters on the port for the metrics, and nothing else there', async () => {
    const port = server.metrics?.port;
    expect(port).toBeTypeOf('number');
    expect(port).not.toBe(server.port);
    const ask = async (request: string): Promise<Answer | undefined> => {
      const client = await open(port);
      client.write(request);
      const answer = await client.answer();
      client.end();
      return answer;
    };
    const own = `127.0.0.1:${String(port)}`;
    // Asked here, so that the test needs no other one before it.
    const readyClient = await open();
    readyClient.write(`GET /readyz HTTP/1.1\r\nHost: ${host()}\r\n\r\n`);
    expect((await readyClient.answer())?.status).toBe(200);
    readyClient.end();
    const metricsAnswer = await ask(
      `GET /metrics HTTP/1.1\r\nHost: ${own}\r\n\r\n`,
    );
    expect(metricsAnswer?.status).toBe(200);
    expect(metricsAnswer?.headers).toContainEqual([
      'content-type',
      'text/plain; version=0.0.4; charset=utf-8',
    ]);
    expect(metricsAnswer?.body).toMatch(
      /^ecclium_http_requests_total\{status="200"\} [1-9]\d*$/m,
    );
    expect(metricsAnswer?.body).toMatch(/^ecclium_http_ready 1$/m);
    expect(metricsAnswer?.body).not.toContain(token);
    const statuses = [
      `GET /metrics HTTP/1.1\r\nHost: evil.example\r\n\r\n`,
      `GET /metrics HTTP/1.1\r\nHost: ${host()}\r\n\r\n`,
      `GET /metrics HTTP/1.1\r\nHost: ${own}\r\nOrigin: http://${own}\r\n\r\n`,
      `POST /metrics HTTP/1.1\r\nHost: ${own}\r\nContent-Length: 0\r\n\r\n`,
      `GET /mcp HTTP/1.1\r\nHost: ${own}\r\n\r\n`,
      `GET /healthz HTTP/1.1\r\nHost: ${own}\r\n\r\n`,
    ];
    const answers = [];
    for (const request of statuses) answers.push((await ask(request))?.status);
    expect(answers).toEqual([403, 403, 403, 404, 404, 404]);
  });

  it('counts the answers the bridge gives itself, and the port for the metrics not at all', async () => {
    const port = server.metrics?.port;
    const counted = async (status: string): Promise<number> => {
      const client = await open(port);
      client.write(
        `GET /metrics HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\n\r\n`,
      );
      const answer = await client.answer();
      client.end();
      const found = new RegExp(
        `^ecclium_http_requests_total\\{status="${status}"\\} (\\d+)$`,
        'm',
      ).exec(answer?.body ?? '')?.[1];
      // A text without the line would give NaN, which equals itself.
      expect(found, status).toMatch(/^\d+$/);
      return Number(found);
    };
    const before = await counted('400');
    const okBefore = await counted('200');
    const client = await open();
    client.write(
      `GET http://example.org/mcp HTTP/1.1\r\nHost: ${host()}\r\n\r\n`,
    );
    expect((await client.answer())?.status).toBe(400);
    client.end();
    expect(await counted('400')).toBe(before + 1);
    // Three requests for the metrics answered 200 meanwhile, none counted.
    expect(await counted('200')).toBe(okBefore);
  });

  it('hands its own list of hosts to the port for the metrics, never the one of MCP', async () => {
    const hosts = (text: string) => {
      const parsed = parseAllowedHosts(text);
      if (!parsed.ok) throw new Error('the list of the test is invalid');
      return parsed.hosts;
    };
    const listed = await listenHttp({
      catalog: createToolCatalog({
        core: examplePlugin,
        plugins: [],
        readOnly: true,
        toolsets: new Set(['wiki'] as const),
      }),
      pipeline,
      authenticate: () => Promise.resolve({ ok: false, reason: 'missing' }),
      resolver,
      mode: 'interactive',
      redaction: 'standard',
      readOnly: true,
      logger,
      version: '0.0.0',
      rateLimits: recordingLimits,
      recordSignInRefusal: () => undefined,
      readiness: createHttpReadiness({
        probe: () => Promise.resolve(true),
        clock: { now: () => 0 },
        logger,
      }),
      metrics: createHttpMetrics(),
      port: 0,
      allowedHosts: hosts('mcp.example.org'),
      metricsPort: 0,
      metricsAllowedHosts: hosts('metrics.example.org'),
    });
    try {
      const statuses = [];
      for (const name of [
        'metrics.example.org',
        'mcp.example.org',
        `127.0.0.1:${String(listed.metrics?.port)}`,
      ]) {
        const client = await open(listed.metrics?.port);
        client.write(`GET /metrics HTTP/1.1\r\nHost: ${name}\r\n\r\n`);
        statuses.push((await client.answer())?.status);
        client.end();
      }
      expect(statuses).toEqual([200, 403, 403]);
    } finally {
      await listed.close();
    }
  });

  it('closes the first port again when the port for the metrics cannot bind', async () => {
    const taken = server.metrics?.port ?? 0;
    // A port the system just gave and took back, for the port for MCP of
    // the start that fails, so that the test can knock on it afterwards.
    const probe = createNetServer();
    probe.listen({ host: '127.0.0.1', port: 0 });
    await once(probe, 'listening');
    const address = probe.address();
    const free =
      typeof address === 'object' && address !== null ? address.port : 0;
    await new Promise<void>((resolve) => {
      probe.close(() => {
        resolve();
      });
    });
    const refused = listenHttp({
      catalog: createToolCatalog({
        core: examplePlugin,
        plugins: [],
        readOnly: true,
        toolsets: new Set(['wiki'] as const),
      }),
      pipeline,
      authenticate: () => Promise.resolve({ ok: false, reason: 'missing' }),
      resolver,
      mode: 'interactive',
      redaction: 'standard',
      readOnly: true,
      logger,
      version: '0.0.0',
      rateLimits: recordingLimits,
      recordSignInRefusal: () => undefined,
      readiness: createHttpReadiness({
        probe: () => Promise.resolve(true),
        clock: { now: () => 0 },
        logger,
      }),
      metrics: createHttpMetrics(),
      port: free,
      metricsPort: taken,
    });
    await expect(refused).rejects.toMatchObject({
      name: 'HttpBindError',
      reason: 'listen',
      code: 'EADDRINUSE',
      target: 'metrics',
    });
    const socket = connect({ host: '127.0.0.1', port: free });
    const [error] = (await once(socket, 'error')) as [NodeJS.ErrnoException];
    expect(error.code).toBe('ECONNREFUSED');
  });

  it('takes no connection after close, on neither port', async () => {
    await server.close();
    for (const port of [server.port, server.metrics?.port ?? 0]) {
      const socket = connect({ host: '127.0.0.1', port });
      const [error] = (await once(socket, 'error')) as [NodeJS.ErrnoException];
      expect(error.code).toBe('ECONNREFUSED');
    }
  });
});

// The command itself on a real socket (ADR 0073, ADR 0074): its start over
// real folders and files, its binding through listenHttp on a port the
// system picks, which no operator can set, and its end after SIGTERM. The
// process is replaced, so that no signal of the test runner counts.
describe('ecclium serve-http on a real socket', () => {
  it('signs a bearer token in, answers the list of tools and closes after SIGTERM', async () => {
    const base = mkdtempSync(join(tmpdir(), 'ecclium-serve-http-socket-'));
    const privateDir = (path: string): string => {
      mkdirSync(path, { mode: 0o700 });
      chmodSync(path, 0o700);
      return path;
    };
    const privateFile = (path: string, text: string): string => {
      writeFileSync(path, text, { mode: 0o600 });
      chmodSync(path, 0o600);
      return path;
    };
    const bearer = createBearerToken();
    const today = new Date().toISOString().slice(0, 10);
    const state = privateDir(join(base, 'state'));
    const tokensFile = privateFile(
      join(base, 'http-tokens.yaml'),
      serializeBearerTokens([
        {
          name: 'socket-client',
          sha256: hashBearerToken(bearer),
          scopes: ['read'],
          // The clock of the command is the real one.
          createdAt: today,
          expiresAt: addDays(today, 30),
        },
      ]),
    );
    const tokenFile = privateFile(join(base, 'ct-token'), `${token}\n`);
    const written: string[] = [];
    const writeSync = (
      _fd: number,
      buffer: Uint8Array,
      offset?: number,
      length?: number,
    ): number => {
      const start = offset ?? 0;
      const end = start + (length ?? buffer.length - start);
      written.push(Buffer.from(buffer).subarray(start, end).toString('utf8'));
      return end - start;
    };
    const signals = new Map<string, () => void>();
    const doubles: { close: () => Promise<void> }[] = [];
    let bound: HttpListener | undefined;
    let ready: () => void = () => undefined;
    const listening = new Promise<void>((resolve) => {
      ready = resolve;
    });
    try {
      const run = runServeHttp({
        environment: {
          ECCLIUM_CHURCHTOOLS_URL: doubleOrigin,
          ECCLIUM_CHURCHTOOLS_TOKEN_FILE: tokenFile,
          ECCLIUM_STATE_DIR: state,
          ECCLIUM_HTTP_TOKENS_FILE: tokensFile,
        },
        execArgv: [],
        output: createOutput({ writeSync }),
        writeSync,
        host: {
          onSignal: (signal, listener) => {
            signals.set(signal, listener);
            return () => {
              signals.delete(signal);
            };
          },
          onFault: () => () => undefined,
          exit: () => undefined,
        },
        createTransport: (settings) => {
          const double = createChurchToolsDouble({
            token: settings.token,
            origin: settings.origin,
          });
          doubles.push(double);
          return double.transport;
        },
        listen: async (settings) => {
          bound = await listenHttp({ ...settings, port: 0 });
          ready();
          return bound;
        },
      });
      await listening;
      const port = bound?.port ?? 0;
      expect(port).toBeGreaterThan(0);
      const body = JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
      });
      const request = (authorization: string | undefined): string =>
        [
          'POST /mcp HTTP/1.1',
          `Host: 127.0.0.1:${String(port)}`,
          'Content-Type: application/json',
          'Accept: application/json, text/event-stream',
          'Mcp-Protocol-Version: 2025-11-25',
          ...(authorization === undefined
            ? []
            : [`Authorization: ${authorization}`]),
          `Content-Length: ${String(Buffer.byteLength(body))}`,
          '',
          body,
        ].join('\r\n');
      const client = await open(port);
      client.write(request(`Bearer ${bearer}`));
      const answer = await client.answer();
      client.write(request(undefined));
      const refused = await client.answer();
      client.end();
      expect(answer?.status).toBe(200);
      expect(JSON.parse(answer?.body ?? '')).toMatchObject({ id: 3 });
      expect(refused?.status).toBe(401);

      signals.get('SIGTERM')?.();
      await expect(run).resolves.toBe(exitCodes.terminated);
      const socket = connect({ host: '127.0.0.1', port });
      const [error] = (await once(socket, 'error')) as [NodeJS.ErrnoException];
      expect(error.code).toBe('ECONNREFUSED');
      const text = written.join('');
      expect(text).toContain(`http://127.0.0.1:${String(port)}/mcp`);
      expect(text).not.toContain(bearer);
      expect(text).not.toContain(token);
    } finally {
      await Promise.all(
        doubles.map((double) => double.close().catch(() => undefined)),
      );
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('the limits of the bridge', () => {
  // A server of its own with tighter limits, so that the other tests keep
  // theirs; the client names its port in Host.
  const withServer = async (
    limits: Parameters<typeof listenHttp>[0]['limits'],
    test: (own: HttpListener, hostOf: string) => Promise<void>,
  ): Promise<void> => {
    const own = await listenHttp(optionsOf(limits));
    try {
      await test(own, `127.0.0.1:${String(own.port)}`);
    } finally {
      await own.close();
    }
  };

  it('answers 503 with Retry-After past the requests that run at once, and still answers /healthz', async () => {
    await withServer({ maxRunning: 1 }, async (own, hostOf) => {
      const started = new Promise<void>((resolve) => {
        held.started = resolve;
      });
      const aborted = new Promise<void>((resolve) => {
        held.aborted = resolve;
      });
      held.next = true;
      const running = await open(own.port);
      running.write(
        post(
          'tools/call',
          { name: 'ct_example_echo', arguments: {} },
          { Host: hostOf },
        ),
      );
      await started;

      const busy = await open(own.port);
      busy.write(post('tools/list', {}, { Host: hostOf }));
      const refused = await busy.answer();
      busy.end();
      expect(refused?.status).toBe(503);
      expect(refused?.headers).toContainEqual(['retry-after', '1']);

      const probe = await open(own.port);
      probe.write(`GET /healthz HTTP/1.1\r\nHost: ${hostOf}\r\n\r\n`);
      expect((await probe.answer())?.status).toBe(200);
      probe.end();

      running.end();
      await aborted;
      const after = await open(own.port);
      after.write(post('tools/list', {}, { Host: hostOf }));
      expect((await after.answer())?.status).toBe(200);
      after.end();
    });
  });

  it('closes a connection after its most requests', async () => {
    await withServer({ maxRequestsPerSocket: 2 }, async (own, hostOf) => {
      const client = await open(own.port);
      client.write(`GET /healthz HTTP/1.1\r\nHost: ${hostOf}\r\n\r\n`);
      const first = await client.answer();
      client.write(`GET /healthz HTTP/1.1\r\nHost: ${hostOf}\r\n\r\n`);
      const second = await client.answer();
      expect(first?.status).toBe(200);
      expect(second?.status).toBe(200);
      expect(second?.headers).toContainEqual(['connection', 'close']);
      await client.closed();
    });
  });

  it('takes no connection past its most connections', async () => {
    await withServer({ maxConnections: 1 }, async (own, hostOf) => {
      const first = await open(own.port);
      first.write(`GET /healthz HTTP/1.1\r\nHost: ${hostOf}\r\n\r\n`);
      expect((await first.answer())?.status).toBe(200);
      const second = await open(own.port);
      second.write(`GET /healthz HTTP/1.1\r\nHost: ${hostOf}\r\n\r\n`);
      expect(await second.answer()).toBeUndefined();
      first.end();
    });
  });

  it('reads the rest of a body after a refused sign-in only for a while', async () => {
    await withServer({ drainMs: 200 }, async (own, hostOf) => {
      const client = await open(own.port);
      client.write(
        `POST /mcp HTTP/1.1\r\nHost: ${hostOf}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"jsonrpc"`,
      );
      const refused = await client.answer();
      const since = Date.now();
      await client.closed();
      expect(refused?.status).toBe(401);
      // Well before the 2 s of requestMs.
      expect(Date.now() - since).toBeLessThan(1_500);
    });
  });
});
