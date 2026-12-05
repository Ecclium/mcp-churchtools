import type { AddressInfo, Socket } from 'node:net';
import { createServer } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import {
  type HealthProbeLimits,
  healthProbeLimits,
  probeHealth,
} from './health-probe.js';

// The check behind the healthcheck of the server over HTTP (ADR 0038),
// against a server on the loopback address that this test plays itself
// (ADR 0052). It answers as a case needs and keeps the head of each
// request.

/** A server on the loopback address, as a case plays it. */
interface FakeServer {
  readonly port: number;
  /** The head of each request, without the blank line. */
  readonly heads: string[];
  close(): Promise<void>;
}

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.close()));
});

const startServer = async (
  answer: (socket: Socket) => void,
): Promise<FakeServer> => {
  const heads: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    let head = '';
    let answered = false;
    socket.on('data', (chunk: Buffer) => {
      if (answered) return;
      head += chunk.toString('latin1');
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) return;
      answered = true;
      heads.push(head.slice(0, end));
      answer(socket);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  const fake: FakeServer = {
    port,
    heads,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
  open.push(fake);
  return fake;
};

// A port nobody listens on: one a server had a moment ago.
const closedPort = async (): Promise<number> => {
  const server = await startServer(() => undefined);
  await server.close();
  return server.port;
};

const answerWith =
  (status: string) =>
  (socket: Socket): void => {
    socket.end(
      `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: 3\r\nConnection: close\r\n\r\nok\n`,
    );
  };

const fast: HealthProbeLimits = Object.freeze({
  connectMs: 200,
  answerMs: 100,
});

describe('probeHealth', () => {
  it('is healthy for 200 and asks /healthz with the given Host', async () => {
    const server = await startServer(answerWith('200 OK'));
    const host = `mcp.example.org:${String(server.port)}`;
    await expect(
      probeHealth({ address: '127.0.0.1', port: server.port, host }),
    ).resolves.toEqual({ healthy: true });
    expect(server.heads).toHaveLength(1);
    const lines = (server.heads[0] ?? '').split('\r\n');
    expect(lines[0]).toBe('GET /healthz HTTP/1.1');
    // Exactly one Host, the given one, and no token of any kind.
    expect(lines.filter((line) => /^host:/i.test(line))).toEqual([
      `host: ${host}`,
    ]);
    expect(lines.some((line) => /^(authorization|cookie):/i.test(line))).toBe(
      false,
    );
  });

  it('reports the status of any other answer', async () => {
    const server = await startServer(answerWith('403 Forbidden'));
    await expect(
      probeHealth({
        address: '127.0.0.1',
        port: server.port,
        host: 'outside.example',
      }),
    ).resolves.toEqual({ healthy: false, reason: 'status', status: 403 });
  });

  it('counts 204 and 503 as not healthy as well', async () => {
    for (const status of ['204 No Content', '503 Service Unavailable']) {
      const server = await startServer((socket) => {
        socket.end(
          `HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
        );
      });
      const probe = await probeHealth({
        address: '127.0.0.1',
        port: server.port,
        host: '127.0.0.1',
      });
      expect(probe).toEqual({
        healthy: false,
        reason: 'status',
        status: Number(status.slice(0, 3)),
      });
    }
  });

  it('reports no connection when nobody listens', async () => {
    const port = await closedPort();
    await expect(
      probeHealth({ address: '127.0.0.1', port, host: '127.0.0.1' }, fast),
    ).resolves.toEqual({ healthy: false, reason: 'no_connection' });
  });

  it('writes an IPv6 address in brackets', async () => {
    // Nobody listens there either; the address only has to be taken.
    const port = await closedPort();
    await expect(
      probeHealth({ address: '::1', port, host: '[::1]' }, fast),
    ).resolves.toEqual({ healthy: false, reason: 'no_connection' });
  });

  it('reports no answer for a server that stays silent', async () => {
    const server = await startServer(() => undefined);
    await expect(
      probeHealth(
        { address: '127.0.0.1', port: server.port, host: '127.0.0.1' },
        fast,
      ),
    ).resolves.toEqual({ healthy: false, reason: 'no_answer' });
    expect(server.heads).toHaveLength(1);
  });

  it('reports no answer for a server that hangs up', async () => {
    const server = await startServer((socket) => {
      socket.destroy();
    });
    await expect(
      probeHealth(
        { address: '127.0.0.1', port: server.port, host: '127.0.0.1' },
        fast,
      ),
    ).resolves.toEqual({ healthy: false, reason: 'no_answer' });
  });

  it('reports no answer for a head of 200 whose body stalls', async () => {
    // A server that wrote the head and then hung is not healthy.
    const server = await startServer((socket) => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\n');
    });
    await expect(
      probeHealth(
        { address: '127.0.0.1', port: server.port, host: '127.0.0.1' },
        fast,
      ),
    ).resolves.toEqual({ healthy: false, reason: 'no_answer' });
  });

  it('judges by the status alone, also with a long body', async () => {
    const server = await startServer((socket) => {
      socket.end(
        `HTTP/1.1 200 OK\r\nContent-Length: 4096\r\nConnection: close\r\n\r\n${'x'.repeat(4096)}`,
      );
    });
    await expect(
      probeHealth(
        { address: '127.0.0.1', port: server.port, host: '127.0.0.1' },
        fast,
      ),
    ).resolves.toEqual({ healthy: true });
  });

  it('refuses a target that is not checked, before a socket opens', async () => {
    const server = await startServer(answerWith('200 OK'));
    const good = { address: '127.0.0.1', port: server.port, host: '127.0.0.1' };
    for (const wrong of [
      { ...good, address: 'localhost' },
      { ...good, address: '127.1' },
      { ...good, address: 1 as unknown as string },
      { ...good, port: 0 },
      { ...good, port: 65_536 },
      { ...good, port: 1.5 },
      { ...good, port: '8765' as unknown as number },
      { ...good, host: '' },
      { ...good, host: 'two words' },
      { ...good, host: 'line\r\nbreak' },
      { ...good, host: 'x'.repeat(261) },
      { ...good, host: undefined as unknown as string },
    ]) {
      await expect(probeHealth(wrong)).rejects.toThrow(TypeError);
    }
    expect(server.heads).toHaveLength(0);
  });

  it('keeps its limits below the timeout of the healthcheck', () => {
    // The image gives the check 5 seconds (ADR 0038).
    expect(
      healthProbeLimits.connectMs + 2 * healthProbeLimits.answerMs,
    ).toBeLessThan(5000);
    expect(Object.isFrozen(healthProbeLimits)).toBe(true);
  });
});
