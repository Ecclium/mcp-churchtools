// The client of the smoke test of the images (ADR 0038): asks the server
// container over plain HTTP, from a container of Node.js in the same
// network, and prints what it got as one line of JSON. Only built-ins of
// Node.js, so the container needs nothing but the image.
//
//   node client.mts <host:port> <foreign host:port> <token file>
//
// node:http rather than fetch, since fetch never sends a Host of its own.
// The output names status codes, the protocol version and the number of
// tools, never the token or a body.
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import process from 'node:process';

import type { ServerAnswers } from './verdict.mts';

const [target, foreign, tokenFile] = process.argv.slice(2);
if (target === undefined || foreign === undefined || tokenFile === undefined) {
  process.stderr.write(
    'Aufruf: node client.mts <host:port> <fremder host:port> <Token-Datei>\n',
  );
  process.exit(64);
}
const token = readFileSync(tokenFile, 'utf8').trim();
const [hostname = '', port = ''] = target.split(':');

interface Answer {
  readonly status: number;
  readonly body: string;
}

const send = (
  path: string,
  host: string,
  options: { readonly body?: string; readonly bearer?: boolean } = {},
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host };
    if (options.bearer === true) headers['authorization'] = `Bearer ${token}`;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      headers['accept'] = 'application/json, text/event-stream';
      headers['mcp-protocol-version'] = '2025-11-25';
    }
    const sent = request(
      {
        hostname,
        port: Number(port),
        path,
        method: options.body === undefined ? 'GET' : 'POST',
        headers,
        timeout: 10_000,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, body });
        });
      },
    );
    sent.on('timeout', () => sent.destroy(new Error('timeout')));
    sent.on('error', reject);
    sent.end(options.body);
  });

// The result of a JSON-RPC answer, as plain JSON or as the one event of a
// stream.
const resultOf = (body: string): Record<string, unknown> | undefined => {
  const data = body.trimStart().startsWith('{')
    ? body
    : body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
  try {
    const parsed = JSON.parse(data) as { result?: Record<string, unknown> };
    return parsed.result;
  } catch {
    return undefined;
  }
};

const rpc = (id: number, method: string, params: object): string =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params });

const healthz = await send('/healthz', target);
const foreignHost = await send('/healthz', foreign);
const initialize = await send('/mcp', target, {
  bearer: true,
  body: rpc(1, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'image-smoke', version: '0' },
  }),
});
const withoutToken = await send('/mcp', target, {
  body: rpc(2, 'tools/list', {}),
});
const tools = await send('/mcp', target, {
  bearer: true,
  body: rpc(3, 'tools/list', {}),
});
const listed = resultOf(tools.body)?.['tools'];
const protocolVersion = resultOf(initialize.body)?.['protocolVersion'];
const answers: ServerAnswers = {
  healthz: healthz.status,
  foreignHost: foreignHost.status,
  initialize: initialize.status,
  protocolVersion: typeof protocolVersion === 'string' ? protocolVersion : '',
  withoutToken: withoutToken.status,
  toolsList: tools.status,
  tools: Array.isArray(listed) ? listed.length : -1,
};
process.stdout.write(`${JSON.stringify(answers)}\n`);
