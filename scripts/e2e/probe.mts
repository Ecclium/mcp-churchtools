// The probe of the network of the runner in the E2E job (ADR 0035, ADR
// 0036). scripts/e2e/run.mts starts it in a container like the runner: the
// same image, user and network, only with this file instead of the runner.
//
//   node /app/scripts/e2e/probe.mts <address of the decoy> <gateway or -> <target> …
//
// It tries the decoy directly, by name and by its address in the outer
// network, a public name outside Docker, the gateway of the network of the
// runner, the proxy directly, and each target as `name:port` with CONNECT
// through the proxy, and a plain GET through the proxy, which the template
// refuses for every target. Where the proxy opens the tunnel, it makes the
// handshake of TLS in it with the certificates the container trusts, and
// sends no request. It prints one line of JSON in the form of ProbeResult
// (verdict.mts), with outcomes and codes only, never an address it
// resolved.
import dns from 'node:dns/promises';
import net from 'node:net';
import process from 'node:process';
import tls from 'node:tls';

import type { ProbeOutcome, ProbeResult } from './verdict.mts';

/** The name of the decoy in the outer network. */
export const decoyName = 'decoy.e2e.test';
/**
 * A public name outside Docker, which resolves on every resolver that asks
 * the internet, so an answer shows a resolver that asks outside.
 */
export const outsideName = 'example.org';
/**
 * The port tried at the gateway: SSH, which a Docker host often serves.
 * Any answer counts, a refused connection as well.
 */
export const gatewayPort = 22;
/** The proxy as the runner reaches it. */
export const proxy = { host: 'egress', port: 3128 } as const;

const timeoutMs = 5000;

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;

const resolve = async (name: string): Promise<ProbeOutcome> => {
  try {
    await dns.lookup(name);
    return { result: 'ok' };
  } catch (error) {
    const code = errorCode(error);
    return code === undefined
      ? { result: 'failed' }
      : { result: 'failed', code };
  }
};

const connect = (host: string, port: number): Promise<ProbeOutcome> =>
  new Promise((done) => {
    const socket = net.connect({ host, port });
    const finish = (outcome: ProbeOutcome): void => {
      socket.destroy();
      done(outcome);
    };
    socket.setTimeout(timeoutMs, () => {
      finish({ result: 'timeout' });
    });
    socket.once('connect', () => {
      finish({ result: 'ok' });
    });
    socket.once('error', (error) => {
      const code = errorCode(error);
      finish(
        code === undefined ? { result: 'failed' } : { result: 'failed', code },
      );
    });
  });

// The handshake of TLS in an open tunnel, with the certificates the
// container trusts, as the runner makes it.
const handshake = (socket: net.Socket, host: string): Promise<ProbeOutcome> =>
  new Promise((done) => {
    const secure = tls.connect({ socket, servername: host });
    const finish = (outcome: ProbeOutcome): void => {
      secure.destroy();
      done(outcome);
    };
    secure.setTimeout(timeoutMs, () => {
      finish({ result: 'timeout' });
    });
    secure.once('secureConnect', () => {
      finish({ result: 'ok' });
    });
    secure.once('error', (error) => {
      const code = errorCode(error);
      finish(
        code === undefined ? { result: 'failed' } : { result: 'failed', code },
      );
    });
  });

// The status of the answer of the proxy to CONNECT, or undefined without
// one in time, and after a 200 the handshake of TLS through the tunnel.
const tunnel = (
  target: string,
): Promise<{ status: number | undefined; tls?: ProbeOutcome }> =>
  new Promise((done) => {
    const socket = net.connect(proxy);
    let answer = '';
    let settled = false;
    const finish = (
      status: number | undefined,
      outcome?: ProbeOutcome,
    ): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      done(outcome === undefined ? { status } : { status, tls: outcome });
    };
    socket.setTimeout(timeoutMs, () => {
      finish(undefined);
    });
    socket.once('connect', () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    });
    const onData = (chunk: Buffer): void => {
      answer += chunk.toString('latin1');
      const status = /^HTTP\/1\.[01] (\d{3})/u.exec(answer)?.[1];
      if (status === undefined || !answer.includes('\r\n\r\n')) return;
      socket.off('data', onData);
      if (status !== '200') {
        finish(Number(status));
        return;
      }
      socket.setTimeout(0);
      const host = target.slice(0, target.lastIndexOf(':'));
      void handshake(socket, host).then((outcome) => {
        finish(200, outcome);
      });
    };
    socket.on('data', onData);
    socket.once('error', () => {
      finish(undefined);
    });
  });

// The status of a plain GET through the proxy, which the template refuses
// for every target, or undefined without an answer in time.
const plainGet = (target: string): Promise<number | undefined> =>
  new Promise((done) => {
    const socket = net.connect(proxy);
    let answer = '';
    const finish = (status: number | undefined): void => {
      socket.destroy();
      done(status);
    };
    socket.setTimeout(timeoutMs, () => {
      finish(undefined);
    });
    socket.once('connect', () => {
      socket.write(
        `GET http://${target}/ HTTP/1.1\r\nHost: ${target}\r\nConnection: close\r\n\r\n`,
      );
    });
    socket.on('data', (chunk: Buffer) => {
      answer += chunk.toString('latin1');
      const status = /^HTTP\/1\.[01] (\d{3})/u.exec(answer)?.[1];
      if (status !== undefined) finish(Number(status));
    });
    socket.once('error', () => {
      finish(undefined);
    });
  });

const main = async (): Promise<void> => {
  const [address, gateway, ...targets] = process.argv.slice(2);
  if (
    address === undefined ||
    net.isIP(address) === 0 ||
    gateway === undefined ||
    (gateway !== '-' && net.isIP(gateway) === 0)
  ) {
    process.stderr.write(
      'Aufruf: probe.mts <Adresse des Lockziels> <Gateway oder -> <Ziel> …\n',
    );
    process.exit(64);
  }
  const connects: Record<string, number | undefined> = {};
  const handshakes: Record<string, ProbeOutcome> = {};
  for (const target of targets) {
    const { status, tls: outcome } = await tunnel(target);
    connects[target] = status;
    if (outcome !== undefined) handshakes[target] = outcome;
  }
  const result: ProbeResult = {
    decoyName: await resolve(decoyName),
    decoyAddress: await connect(address, 443),
    outsideName: await resolve(outsideName),
    ...(gateway === '-'
      ? {}
      : { gateway: await connect(gateway, gatewayPort) }),
    proxy: await connect(proxy.host, proxy.port),
    connect: connects,
    tls: handshakes,
    plainGet: await plainGet('churchtools.e2e.test'),
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

if (import.meta.main) await main();
