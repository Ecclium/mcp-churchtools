/**
 * The clients of the measurement under load (ADR 0073), in a worker thread
 * of their own, so that the histogram of the main thread sees only the
 * event loop of the server. Each client has its own bearer token, and so
 * its own principal and actor, and calls `ct_persons_get` in the form of
 * the 2026 era, as Claude Code sends it, over loopback.
 *
 * The worker reports `bereit`, waits for `los`, runs its phase and reports
 * each call with its duration and a fixed word: `ok`, `fehler` for a result
 * of a tool with an error, `protokoll` for an answer without a result,
 * `http_<status>` for another answer, `verbindung`
 * when the connection failed and `frist` after 30 seconds. It never reports
 * a token, an answer or an address.
 *
 * @packageDocumentation
 */
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';

import type { Phase } from './stats.mts';

/** What the main thread gives the worker. */
export interface ClientsData {
  /** The port of the server on 127.0.0.1. */
  readonly port: number;
  /** One token per client. */
  readonly tokens: readonly string[];
  /** The phase to run, never `ruhe`. */
  readonly phase: Exclude<Phase, { readonly kind: 'idle' }>;
}

/** What the worker reports for each call. */
export interface CallRecord {
  readonly ms: number;
  readonly art: string;
}

/** A message of the worker. */
export type ClientsMessage =
  | { readonly type: 'bereit' }
  | { readonly type: 'fertig'; readonly calls: readonly CallRecord[] };

const tool = 'ct_persons_get';
const callTimeoutMs = 30_000;

// The word of an answer with status 200: `protokoll` for one that is no
// JSON or carries no result, such as an error of JSON-RPC.
const wordOf = (text: string): string => {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return 'protokoll';
  }
  const result: unknown =
    typeof body === 'object' && body !== null
      ? (body as { readonly result?: unknown }).result
      : undefined;
  if (typeof result !== 'object' || result === null) return 'protokoll';
  return (result as { readonly isError?: unknown }).isError === true
    ? 'fehler'
    : 'ok';
};

// One call for one person, and the fixed word of its result.
const callOnce = async (
  port: number,
  token: string,
  personId: number,
): Promise<string> => {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: personId,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: { personId },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'ecclium-bench',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
      signal: AbortSignal.timeout(callTimeoutMs),
    });
    const text = await response.text();
    if (response.status !== 200) return `http_${String(response.status)}`;
    return wordOf(text);
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError'
      ? 'frist'
      : 'verbindung';
  }
};

// One client through its phase. A paced client calls on a fixed schedule,
// spread over the interval by its number, and starts a late call at once;
// a closed client calls again as soon as an answer is there.
const runClient = async (
  data: ClientsData,
  index: number,
  start: number,
): Promise<CallRecord[]> => {
  const { phase, port } = data;
  const token = data.tokens[index] ?? '';
  const records: CallRecord[] = [];
  const timed = async (seq: number): Promise<void> => {
    const personId = (index + 1) * 100_000 + seq + 1;
    const begin = performance.now();
    const art = await callOnce(port, token, personId);
    records.push({ ms: performance.now() - begin, art });
  };
  if (phase.kind === 'closed') {
    for (let seq = 0; seq < phase.calls; seq += 1) await timed(seq);
    return records;
  }
  const offset = (phase.intervalMs * index) / data.tokens.length;
  for (let seq = 0; ; seq += 1) {
    const due = start + offset + seq * phase.intervalMs;
    if (due >= start + phase.durationMs) break;
    const wait = due - performance.now();
    if (wait > 0) await sleep(wait);
    await timed(seq);
  }
  return records;
};

const port = parentPort;
if (port !== null) {
  const data = workerData as ClientsData;
  port.once('message', () => {
    const start = performance.now();
    void Promise.all(
      data.tokens.map((_, index) => runClient(data, index, start)),
    ).then((all) => {
      const message: ClientsMessage = { type: 'fertig', calls: all.flat() };
      port.postMessage(message);
    });
  });
  const ready: ClientsMessage = { type: 'bereit' };
  port.postMessage(ready);
}
