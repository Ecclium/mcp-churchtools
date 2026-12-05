// The client of the check of the bundle for self-hosting (ADR 0078): one
// request over HTTPS or HTTP and what came back. The driver
// (scripts/selfhost/run.mts) imports it on the host; containers in the
// networks of the bundle run it with Node.js of the image of the server:
//
//   node client.mts '<request as JSON>'
//
// Only built-ins of Node.js, so a container needs nothing but the image.
// node:https rather than fetch, since fetch never sends a Host of its own
// and cannot trust one authority alone. Over HTTPS it trusts only the
// authority it is given, the root of Caddy. It prints the answer as one
// line of JSON: the status, a few headers and the number of tools, never a
// body or a token.
import { request as plainRequest } from 'node:http';
import { request as tlsRequest } from 'node:https';
import process from 'node:process';

/** One request of the check. */
export interface ClientRequest {
  /** Where it goes, such as `https://127.0.0.1:443/mcp`. */
  readonly url: string;
  /** The Host header and, over HTTPS, the name of the server. */
  readonly host?: string;
  /** The one authority trusted over HTTPS, as PEM. */
  readonly ca?: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

/** What came back, without the body. */
export interface ClientAnswer {
  /** The status code, 0 when no answer came. */
  readonly status: number;
  /** The code of the error when no answer came, such as ENOTFOUND. */
  readonly error?: string;
  readonly server?: string;
  readonly via?: string;
  readonly wwwAuthenticate?: string;
  /** The number of tools in the answer to tools/list, -1 for none. */
  readonly tools: number;
}

// The tools of a JSON-RPC answer, as plain JSON or as the one event of a
// stream.
const toolsOf = (body: string): number => {
  const data = body.trimStart().startsWith('{')
    ? body
    : body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
  try {
    const parsed = JSON.parse(data) as { result?: { tools?: unknown } };
    const tools = parsed.result?.tools;
    return Array.isArray(tools) ? tools.length : -1;
  } catch {
    return -1;
  }
};

const header = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value.join(', ') : value;

/**
 * Sends one request and waits at most ten seconds for its answer.
 *
 * @param call - The request.
 * @returns The answer; a connection that failed gives status 0 and the
 *   code of its error, never a rejection.
 */
export const ask = (call: ClientRequest): Promise<ClientAnswer> =>
  new Promise((resolve) => {
    const url = new URL(call.url);
    const secure = url.protocol === 'https:';
    const headers: Record<string, string> = { ...call.headers };
    if (call.host !== undefined) headers['host'] = call.host;
    const options = {
      hostname: url.hostname,
      port: Number(url.port || (secure ? 443 : 80)),
      path: `${url.pathname}${url.search}`,
      method: call.method ?? 'GET',
      headers,
      timeout: 10_000,
      ...(secure
        ? {
            ...(call.ca === undefined ? {} : { ca: call.ca }),
            ...(call.host === undefined ? {} : { servername: call.host }),
          }
        : {}),
    };
    const sent = (secure ? tlsRequest : plainRequest)(options, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        body += chunk;
      });
      response.on('end', () => {
        const server = header(response.headers['server']);
        const via = header(response.headers['via']);
        const wwwAuthenticate = header(response.headers['www-authenticate']);
        resolve({
          status: response.statusCode ?? 0,
          ...(server === undefined ? {} : { server }),
          ...(via === undefined ? {} : { via }),
          ...(wwwAuthenticate === undefined ? {} : { wwwAuthenticate }),
          tools: toolsOf(body),
        });
      });
    });
    sent.on('timeout', () => {
      sent.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' }));
    });
    sent.on('error', (error: NodeJS.ErrnoException) => {
      resolve({ status: 0, error: error.code ?? 'ERROR', tools: -1 });
    });
    sent.end(call.body);
  });

if (import.meta.main) {
  const [argument] = process.argv.slice(2);
  if (argument === undefined) {
    process.stderr.write("Aufruf: node client.mts '<Anfrage als JSON>'\n");
    process.exit(64);
  }
  const answer = await ask(JSON.parse(argument) as ClientRequest);
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}
