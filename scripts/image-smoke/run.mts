// The smoke test of the images (ADR 0004, ADR 0038), locally and in the
// jobs image-smoke-amd64 and image-smoke-arm64 of ci.yml:
//
//   pnpm run image:smoke     (after pnpm run image:build)
//
// The proofs, each of which fails the run:
//
// 1. The images: the same layers, user 65532, the entrypoint of the
//    Dockerfile, a healthcheck that starts Node.js exactly as the
//    entrypoint does, no shell, /app owned by root without write bits,
//    Node.js 26, zod in the version of the core, the marker of the
//    official image, and no warning of Node.js on stderr.
// 2. The server, hardened as the runner container contract asks for the
//    runner (ADR 0036): it becomes healthy, /healthz answers 200, a Host
//    outside the list 403, initialize and tools/list with a token 200,
//    tools/list without one 401; docker stop ends it with 143. Once bound
//    to 0.0.0.0, once to ::, which the healthcheck asks on 127.0.0.1.
//    With the secrets as a platform mounts them, files of root that all
//    may read, and ECCLIUM_SECRET_FILE_CHECK=relaxed, it starts, warns
//    and answers a client with its token (ADR 0038).
// 3. The check of the secret files: with the secrets of a platform the
//    configuration passes only relaxed; strict, through a link, or with
//    the marker of the image covered it ends with 78.
// 4. The healthcheck fails with its own exit code: a container of either
//    image without its process becomes unhealthy, and Docker saw 69.
// 5. The runner against the stand-ins of the e2e job: a preview that
//    writes nothing, a run by hand that writes once, the preview with the
//    secrets of a platform, relaxed and strict, and the daemon, which
//    becomes healthy and ends with 143 on docker stop, also with an empty
//    folder of routines, where it waits without work.
// 6. The peaks of memory and processes of the server and the daemon,
//    their healthchecks included, stay below the limits of the runner
//    container contract.
//
// The runner goes to the stand-ins directly, with ECCLIUM_EGRESS=off: the
// boundary in the network is a proof of the e2e job, which runs the same
// code. Nothing here reaches the internet; the network of the containers
// is internal. Everything is removed at the end: containers, the network,
// the volumes and the work folder. The images stay; they are only local.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import type { MockReport } from '../e2e/mock.mts';
import { limitsOf, nodeImageOf, prepare } from '../e2e/run.mts';
import {
  highestPeak,
  judgePeaks,
  type Peak,
  peakOf,
  routineId,
} from '../e2e/verdict.mts';
import { imageNames, versionOf } from '../image/context.mts';
import {
  type AppTree,
  appTreeScript,
  dockerfileCommands,
  imageConfigOf,
  judgeAppTree,
  judgeImages,
  judgeServerAnswers,
  judgeShellProbe,
  nodeWarningLines,
  peakScript,
  type ServerAnswers,
} from './verdict.mts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const composeText = readFileSync(
  join(repo, 'scripts/e2e/compose.yaml'),
  'utf8',
);
const nodeImage = nodeImageOf(
  readFileSync(join(repo, 'deploy/images/Dockerfile'), 'utf8'),
);
const limits = limitsOf(composeText);
const version = versionOf(
  readFileSync(join(repo, 'packages/cli/src/version.ts'), 'utf8'),
);
const coreZod =
  (
    JSON.parse(
      readFileSync(join(repo, 'packages/core/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> }
  ).dependencies?.['zod'] ?? '';

// A mark of this run in every name, so that what an aborted run left is
// never taken for new.
const prefix = `ecclium-image-smoke-${randomBytes(3).toString('hex')}`;
const network = `${prefix}-net`;
const serverHost = 'mcp.e2e.test';
const httpPort = 8765;
const timeZone = 'Europe/Zurich';

const containers: string[] = [];
const volumes: string[] = [];
let networkMade = false;
const peaks: (Peak | undefined)[] = [];

interface Proof {
  readonly name: string;
  readonly failures: string[];
}
const proofs: Proof[] = [];

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const docker = (args: readonly string[]): SpawnSyncReturns<string> =>
  spawnSync('docker', args, {
    encoding: 'utf8',
    input: '',
    maxBuffer: 64 * 1024 * 1024,
  });

const must = (
  result: SpawnSyncReturns<string>,
  what: string,
): SpawnSyncReturns<string> => {
  if (result.status !== 0) {
    throw new Error(
      `${what} scheiterte mit ${String(result.status)}: ${(result.stderr || result.stdout).trim().split('\n').slice(-5).join(' | ')}`,
    );
  }
  return result;
};

const proof = async (
  name: string,
  body: (failures: string[]) => Promise<void> | void,
): Promise<void> => {
  const failures: string[] = [];
  try {
    await body(failures);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  proofs.push({ name, failures });
  say(`${failures.length === 0 ? 'OK    ' : 'FEHLER'} ${name}`);
  for (const failure of failures) say(`       ${failure}`);
};

// --- Containers -------------------------------------------------------------

// What every container of the images gets: the hardening of the runner
// container contract (ADR 0036) with its limits.
const hardened = [
  '--read-only',
  '--tmpfs',
  '/tmp',
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges:true',
  '--init',
  '--pids-limit',
  String(limits.pids),
  '--memory',
  String(limits.memory),
];

const environment = (variables: Readonly<Record<string, string>>): string[] =>
  Object.entries(variables).flatMap(([name, value]) => [
    '-e',
    `${name}=${value}`,
  ]);

const volume = (label: string): string => {
  const name = `${prefix}-${label}`;
  must(docker(['volume', 'create', name]), `Das Volume ${label}`);
  volumes.push(name);
  return name;
};

// A fresh volume belongs to root; the images run as 65532.
const handOver = (names: readonly string[]): void => {
  must(
    docker([
      'run',
      '--rm',
      '--network',
      'none',
      '--cap-drop',
      'ALL',
      '--cap-add',
      'CHOWN',
      '--cap-add',
      'FOWNER',
      ...names.flatMap((name, index) => ['-v', `${name}:/v/${String(index)}`]),
      nodeImage,
      'sh',
      '-c',
      'chmod 700 /v/* && chown 65532:65532 /v/*',
    ]),
    'Die Übergabe der Volumes',
  );
};

const start = (name: string, args: readonly string[]): string => {
  containers.push(name);
  must(docker(['run', '-d', '--name', name, ...args]), `Der Start von ${name}`);
  return name;
};

interface Health {
  readonly Status?: string;
  readonly Log?: readonly { readonly ExitCode?: number }[];
}

const healthOf = (name: string): Health => {
  const result = docker(['inspect', '-f', '{{json .State.Health}}', name]);
  try {
    return (JSON.parse(result.stdout) as Health | null) ?? {};
  } catch {
    return {};
  }
};

const waitForHealth = async (
  name: string,
  status: 'healthy' | 'unhealthy',
  seconds: number,
): Promise<boolean> => {
  for (let second = 0; second < seconds; second += 1) {
    const health = healthOf(name);
    if (health.Status === status) return true;
    // A container that ended will never change its health.
    const running = docker(['inspect', '-f', '{{.State.Running}}', name]);
    if (running.stdout.trim() !== 'true') return false;
    await sleep(1000);
  }
  return false;
};

const peakIn = (name: string): Peak | undefined =>
  peakOf(docker(['exec', name, '/nodejs/bin/node', '-e', peakScript]).stdout);

// Stops a container as Docker does and returns its exit code.
const stop = (name: string, seconds: number): number => {
  docker(['stop', '-t', String(seconds), name]);
  return Number(
    docker(['inspect', '-f', '{{.State.ExitCode}}', name]).stdout.trim(),
  );
};

const logsOf = (name: string): { stdout: string; stderr: string } => {
  const result = docker(['logs', name]);
  return { stdout: result.stdout, stderr: result.stderr };
};

const reportOf = (
  role: string,
  method = 'GET',
  path = '/',
): MockReport | undefined => {
  const result = docker([
    'exec',
    `${prefix}-${role}`,
    'node',
    '-e',
    `fetch('http://127.0.0.1:8081${path}', { method: '${method}' }).then((r) => r.text()).then((t) => process.stdout.write(t))`,
  ]);
  if (result.status !== 0) return undefined;
  try {
    return JSON.parse(result.stdout) as MockReport;
  } catch {
    return undefined;
  }
};

const callsOf = (report: MockReport | undefined, method: string): number =>
  report?.calls.filter((call) => call.method === method).length ?? -1;

// The first line of the warning of the relaxed check (ADR 0038).
const relaxedWarning = 'Die Prüfung der Dateien mit Geheimnissen ist gelockert';

// How the strict check refuses a secret of a platform: under Linux at its
// owner. Under macOS a file that root owns in one container belongs to
// the user who looks in the next, so there its rights refuse it; which of
// the two depends on how the virtual machine of Docker maps owners.
const strictRefusals: readonly string[] =
  process.platform === 'darwin'
    ? ['gehört einem anderen Benutzer.', 'für andere Benutzer zugänglich.']
    : ['gehört einem anderen Benutzer.'];

// The secrets as Docker or Kubernetes mount them: copies that belong to
// root and that everybody in the container may read, the file of the
// tokens for HTTP among them. Next to them a folder whose token file is a
// link to such a copy. Made as root without network, with only the
// capabilities to read the files of 65532 and to hand the copies to root.
const platformSecrets = (work: string, config: string): void => {
  for (const folder of ['platform', 'linked']) {
    mkdirSync(join(work, folder));
    chmodSync(join(work, folder), 0o777);
  }
  must(
    docker([
      'run',
      '--rm',
      '--network',
      'none',
      '--cap-drop',
      'ALL',
      '--cap-add',
      'CHOWN',
      '--cap-add',
      'FOWNER',
      '--cap-add',
      'DAC_READ_SEARCH',
      '-v',
      `${join(work, 'secrets')}:/v/secrets:ro`,
      '-v',
      `${config}:/v/config:ro`,
      '-v',
      `${join(work, 'platform')}:/v/platform`,
      '-v',
      `${join(work, 'linked')}:/v/linked`,
      nodeImage,
      'sh',
      '-c',
      [
        'cp /v/secrets/* /v/config/http-tokens.yaml /v/platform/',
        'cp /v/secrets/ct_token_berichte /v/linked/',
        'ln -s ct_token_berichte /v/linked/link',
        'chown -hR 0:0 /v/platform /v/linked',
        'chmod 444 /v/platform/* /v/linked/ct_token_berichte',
        'chmod 755 /v/platform /v/linked',
      ].join(' && '),
    ]),
    'Die Geheimnisse einer Plattform',
  );
};

// Asks the server as a client in a container of its own: /healthz, a Host
// outside the list, initialize and tools/list with and without the token.
const askServer = (
  client: string,
  failures: string[],
): ServerAnswers | undefined => {
  const asked = docker([
    'run',
    '--rm',
    '--network',
    network,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--user',
    '1000:1000',
    '-v',
    `${join(repo, 'scripts/image-smoke')}:/smoke:ro`,
    '-v',
    `${client}:/client:ro`,
    nodeImage,
    'node',
    '/smoke/client.mts',
    `${serverHost}:${String(httpPort)}`,
    `other.e2e.test:${String(httpPort)}`,
    '/client/token',
  ]);
  try {
    return JSON.parse(asked.stdout) as ServerAnswers;
  } catch {
    failures.push(
      `Der Client gab kein Ergebnis (Exit ${String(asked.status)}): ${asked.stderr.trim().split('\n').slice(-2).join(' | ')}`,
    );
    return undefined;
  }
};

// --- Proofs -----------------------------------------------------------------

const proveImages = async (): Promise<void> => {
  await proof(
    'Images: dieselben Schichten, Benutzer 65532, Entrypoint und Healthcheck wie im Dockerfile',
    (failures) => {
      const inspect = (image: string): unknown =>
        (
          JSON.parse(
            must(docker(['image', 'inspect', image]), `inspect ${image}`)
              .stdout,
          ) as unknown[]
        )[0];
      failures.push(
        ...judgeImages(
          {
            server: imageConfigOf(inspect(imageNames.server)),
            runner: imageConfigOf(inspect(imageNames.runner)),
          },
          dockerfileCommands(
            readFileSync(join(repo, 'deploy/images/Dockerfile'), 'utf8'),
          ),
        ),
      );
    },
  );
  await proof(
    'Images: keine Shell, /app gehört root ohne Schreibrecht, Node.js 26, zod des Kerns, Marke des Images, keine Warnung',
    (failures) => {
      const shell = docker([
        'run',
        '--rm',
        '--network',
        'none',
        '--entrypoint',
        '/bin/sh',
        imageNames.server,
        '-c',
        'true',
      ]);
      failures.push(...judgeShellProbe(shell.status));
      const walk = must(
        docker([
          'run',
          '--rm',
          '--network',
          'none',
          '--entrypoint',
          '/nodejs/bin/node',
          imageNames.server,
          '-e',
          appTreeScript,
        ]),
        'Der Gang durch /app',
      );
      failures.push(
        ...judgeAppTree(JSON.parse(walk.stdout) as AppTree, coreZod),
      );
      for (const image of [imageNames.server, imageNames.runner]) {
        const shown = docker([
          'run',
          '--rm',
          '--network',
          'none',
          ...hardened,
          image,
          '--version',
        ]);
        if (shown.status !== 0 || shown.stdout.trim() !== version) {
          failures.push(
            `${image} --version gab ${String(shown.status)} und nicht ${version}.`,
          );
        }
        const warnings = nodeWarningLines(shown.stderr);
        if (warnings.length > 0) {
          failures.push(`${image} warnt auf stderr: ${warnings.join(' | ')}`);
        }
      }
    },
  );
};

const proveServer = async (work: string): Promise<void> => {
  const data = volume('server-data');
  const config = volume('server-config');
  handOver([data, config]);
  // The token of the client, made with the image itself, so that its file
  // belongs to the user of the server.
  const created = must(
    docker([
      'run',
      '--rm',
      '--network',
      'none',
      ...hardened,
      '-v',
      `${config}:/data`,
      '-e',
      'ECCLIUM_HTTP_TOKENS_FILE=/data/http-tokens.yaml',
      imageNames.server,
      'token',
      'create',
      'image-smoke',
    ]),
    'ecclium token create',
  );
  const client = join(work, 'client');
  mkdirSync(client, { mode: 0o755 });
  writeFileSync(join(client, 'token'), created.stdout.trim(), { mode: 0o644 });

  for (const address of ['0.0.0.0', '::']) {
    await proof(
      `Server auf ${address}: gesund, /healthz, fremder Host, initialize und tools/list, Ende mit 143`,
      async (failures) => {
        const name = start(
          `${prefix}-server-${address === '::' ? 'v6' : 'v4'}`,
          [
            ...hardened,
            '--network',
            network,
            '--network-alias',
            serverHost,
            '-v',
            `${join(work, 'secrets')}:/run/secrets:ro`,
            '-v',
            `${config}:/config:ro`,
            '-v',
            `${data}:/data`,
            '-v',
            `${join(work, 'tls', 'ca.pem')}:/e2e/ca.pem:ro`,
            ...environment({
              ECCLIUM_CHURCHTOOLS_URL: 'https://churchtools.e2e.test',
              ECCLIUM_CHURCHTOOLS_TOKEN_FILE: '/run/secrets/ct_token_berichte',
              ECCLIUM_TIME_ZONE: timeZone,
              ECCLIUM_STATE_DIR: '/data',
              ECCLIUM_HTTP_TOKENS_FILE: '/config/http-tokens.yaml',
              ECCLIUM_HTTP_ADDRESS: address,
              ECCLIUM_HTTP_PORT: String(httpPort),
              ECCLIUM_ALLOWED_HOSTS: `${serverHost}:${String(httpPort)}`,
              NODE_EXTRA_CA_CERTS: '/e2e/ca.pem',
            }),
            imageNames.server,
          ],
        );
        if (!(await waitForHealth(name, 'healthy', 60))) {
          failures.push(
            `Der Server wurde nicht gesund: ${logsOf(name).stderr.trim().split('\n').slice(-3).join(' | ')}`,
          );
          return;
        }
        const answers = askServer(client, failures);
        if (answers !== undefined) {
          failures.push(...judgeServerAnswers(answers));
          // Without ECCLIUM_TOOLSETS only the toolset base is on, with
          // ct_whoami alone (ADR 0062, ADR 0068): one tool is what a
          // fresh server lists.
          say(`       ${String(answers.tools)} Tools`);
        }
        peaks.push(peakIn(name));
        const code = stop(name, 10);
        if (code !== 143) {
          failures.push(`docker stop beendete den Server mit ${String(code)}.`);
        }
        const warnings = nodeWarningLines(logsOf(name).stderr);
        if (warnings.length > 0) {
          failures.push(`Der Server warnt: ${warnings.join(' | ')}`);
        }
      },
    );
  }

  platformSecrets(work, config);
  await proof(
    'Server mit Geheimnissen einer Plattform: gelockert gesund, Warnung beim Start, tools/list mit Token, Ende mit 143',
    async (failures) => {
      const name = start(`${prefix}-server-relaxed`, [
        ...hardened,
        '--network',
        network,
        '--network-alias',
        serverHost,
        '-v',
        `${join(work, 'platform')}:/run/secrets:ro`,
        '-v',
        `${data}:/data`,
        '-v',
        `${join(work, 'tls', 'ca.pem')}:/e2e/ca.pem:ro`,
        ...environment({
          ECCLIUM_CHURCHTOOLS_URL: 'https://churchtools.e2e.test',
          ECCLIUM_CHURCHTOOLS_TOKEN_FILE: '/run/secrets/ct_token_berichte',
          ECCLIUM_TIME_ZONE: timeZone,
          ECCLIUM_STATE_DIR: '/data',
          ECCLIUM_HTTP_TOKENS_FILE: '/run/secrets/http-tokens.yaml',
          ECCLIUM_HTTP_ADDRESS: '0.0.0.0',
          ECCLIUM_HTTP_PORT: String(httpPort),
          ECCLIUM_ALLOWED_HOSTS: `${serverHost}:${String(httpPort)}`,
          ECCLIUM_SECRET_FILE_CHECK: 'relaxed',
          NODE_EXTRA_CA_CERTS: '/e2e/ca.pem',
        }),
        imageNames.server,
      ]);
      if (!(await waitForHealth(name, 'healthy', 60))) {
        failures.push(
          `Der Server wurde nicht gesund: ${logsOf(name).stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
        return;
      }
      const answers = askServer(client, failures);
      if (answers !== undefined) failures.push(...judgeServerAnswers(answers));
      const code = stop(name, 10);
      if (code !== 143) {
        failures.push(`docker stop beendete den Server mit ${String(code)}.`);
      }
      const { stderr } = logsOf(name);
      if (!stderr.includes(relaxedWarning)) {
        failures.push('Der Server warnte beim Start nicht vor der Lockerung.');
      }
      const warnings = nodeWarningLines(stderr);
      if (warnings.length > 0) {
        failures.push(`Der Server warnt: ${warnings.join(' | ')}`);
      }
    },
  );
};

// ecclium config check in the image of the server, without network: the
// secrets of a platform pass only with the relaxed check, and only where
// the marker of the image stands; a link stays refused (ADR 0038).
const proveSecretFiles = async (work: string): Promise<void> => {
  const check = (
    secrets: string,
    variables: Readonly<Record<string, string>>,
    extra: readonly string[] = [],
  ): SpawnSyncReturns<string> =>
    docker([
      'run',
      '--rm',
      '--network',
      'none',
      ...hardened,
      ...extra,
      '-v',
      `${join(work, secrets)}:/run/secrets:ro`,
      ...environment({
        ECCLIUM_CHURCHTOOLS_URL: 'https://churchtools.e2e.test',
        ECCLIUM_CHURCHTOOLS_TOKEN_FILE: '/run/secrets/ct_token_berichte',
        ECCLIUM_TIME_ZONE: timeZone,
        ...variables,
      }),
      imageNames.server,
      'config',
      'check',
    ]);
  const judge = (
    failures: string[],
    what: string,
    result: SpawnSyncReturns<string>,
    status: number,
    texts: string | readonly string[],
  ): void => {
    const named = (typeof texts === 'string' ? [texts] : texts).some((text) =>
      result.stdout.includes(text),
    );
    const text = typeof texts === 'string' ? texts : texts.join('» oder «');
    if (result.status !== status || !named) {
      // The problems of the report name codes and fixed paths, no value.
      const problems = result.stdout
        .split('\n')
        .filter((line) => line.startsWith('  - '))
        .slice(0, 2)
        .map((line) => line.trim());
      failures.push(
        `${what}: Exit ${String(result.status)} statt ${String(status)}, «${text}» ${named ? 'genannt' : 'fehlt'}. ${problems.join(' | ')}`.trim(),
      );
    }
  };
  await proof(
    'Geheimnis-Dateien: die einer Plattform nur gelockert, streng, als Link und ohne Marke mit 78',
    (failures) => {
      const relaxed = { ECCLIUM_SECRET_FILE_CHECK: 'relaxed' };
      const passed = check('platform', relaxed);
      judge(failures, 'Gelockert', passed, 0, relaxedWarning);
      judge(failures, 'Gelockert', passed, 0, '‹relaxed› (aus');
      judge(
        failures,
        'Streng',
        check('platform', {}),
        78,
        strictRefusals.map((refusal) =>
          refusal.startsWith('gehört')
            ? `Die Token-Datei ${refusal}`
            : `Die Token-Datei ist auch für die Gruppe oder ${refusal}`,
        ),
      );
      judge(
        failures,
        'Als Link',
        check('linked', {
          ...relaxed,
          ECCLIUM_CHURCHTOOLS_TOKEN_FILE: '/run/secrets/link',
        }),
        78,
        'endet in einem symbolischen Link',
      );
      judge(
        failures,
        'Ohne Marke',
        check('platform', relaxed, ['-v', '/dev/null:/app/ecclium-image:ro']),
        78,
        'läuft nicht im offiziellen Image',
      );
      const warnings = nodeWarningLines(passed.stderr);
      if (warnings.length > 0) {
        failures.push(`Die Prüfung warnt: ${warnings.join(' | ')}`);
      }
    },
  );
};

const proveUnhealthy = async (): Promise<void> => {
  await proof(
    'Healthcheck: ohne Prozess werden beide Images ungesund, mit Exit 69',
    async (failures) => {
      // The healthcheck of the image, only faster; the entrypoint waits
      // instead of starting the server or the daemon.
      const names = [imageNames.server, imageNames.runner].map((image, index) =>
        start(`${prefix}-idle-${String(index)}`, [
          '--network',
          'none',
          ...hardened,
          '--health-interval',
          '1s',
          '--health-retries',
          '2',
          '--health-start-period',
          '0s',
          '--entrypoint',
          '/nodejs/bin/node',
          image,
          '-e',
          'setTimeout(() => {}, 300000)',
        ]),
      );
      for (const name of names) {
        if (!(await waitForHealth(name, 'unhealthy', 60))) {
          failures.push(`${name} wurde nicht ungesund.`);
          continue;
        }
        const codes = (healthOf(name).Log ?? []).map((entry) => entry.ExitCode);
        if (codes.length === 0 || codes.some((code) => code !== 69)) {
          failures.push(
            `${name}: Der Healthcheck endete mit ${codes.map(String).join(', ')} statt 69.`,
          );
        }
        docker(['rm', '-f', name]);
      }
    },
  );
};

const proveRunner = async (work: string): Promise<void> => {
  const data = volume('runner-data');
  const keys = volume('runner-keys');
  handOver([data, keys]);
  // The variables of the runner of the e2e job (scripts/e2e/compose.yaml),
  // without the proxy and without the metrics file, which the image sets.
  const runnerWith = (
    secrets: string,
    variables: Readonly<Record<string, string>> = {},
  ): string[] => [
    ...hardened,
    '--network',
    network,
    '-v',
    `${join(work, 'config')}:/config:ro`,
    '-v',
    `${join(work, secrets)}:/run/secrets:ro`,
    '-v',
    `${join(work, 'tls', 'ca.pem')}:/e2e/ca.pem:ro`,
    '-v',
    `${data}:/data`,
    '-v',
    `${keys}:/keys`,
    ...environment({
      ECCLIUM_CHURCHTOOLS_URL: 'https://churchtools.e2e.test',
      ECCLIUM_TIME_ZONE: timeZone,
      ECCLIUM_READ_ONLY: 'false',
      ECCLIUM_STATE_DIR: '/data',
      ECCLIUM_KEYS_DIR: '/keys',
      ECCLIUM_KILL_SWITCH_DIR: '/config/stop',
      ECCLIUM_POLICY_FILE: '/config/policy.yaml',
      ECCLIUM_PROVIDERS_FILE: '/config/providers.yaml',
      ECCLIUM_ROUTINES_DIR: '/config/routines',
      ECCLIUM_RUNNER_TOKENS_DIR: '/run/secrets',
      ECCLIUM_PSEUDONYM_KEY_FILE: '/run/secrets/pseudonym_key',
      ECCLIUM_MARKER_KEY_FILE: '/run/secrets/runner_mac_key',
      ECCLIUM_EGRESS: 'off',
      NODE_EXTRA_CA_CERTS: '/e2e/ca.pem',
      ...variables,
    }),
  ];
  const runner = runnerWith('secrets');
  await proof(
    'Runner: Vorschau ohne Schreiben, Lauf von Hand schreibt einmal',
    (failures) => {
      const preview = docker([
        'run',
        '--rm',
        ...runner,
        imageNames.runner,
        'run-once',
        routineId,
        '--preview',
      ]);
      if (preview.status !== 0) {
        failures.push(
          `Die Vorschau endete mit ${String(preview.status)}: ${preview.stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
      }
      if (callsOf(reportOf('model'), 'POST') !== 1) {
        failures.push('Die Vorschau fragte das Modell nicht genau einmal.');
      }
      if (callsOf(reportOf('churchtools'), 'PATCH') !== 0) {
        failures.push('Die Vorschau schrieb in ChurchTools.');
      }
      const written = docker([
        'run',
        '--rm',
        ...runner,
        imageNames.runner,
        'run-once',
        routineId,
      ]);
      if (written.status !== 0) {
        failures.push(
          `Der Lauf von Hand endete mit ${String(written.status)}: ${written.stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
      }
      const patches = callsOf(reportOf('churchtools'), 'PATCH');
      if (patches !== 1) {
        failures.push(`Der Lauf von Hand schrieb ${String(patches)}-mal.`);
      }
      for (const result of [preview, written]) {
        const warnings = nodeWarningLines(result.stderr);
        if (warnings.length > 0) {
          failures.push(`Der Runner warnt: ${warnings.join(' | ')}`);
        }
      }
    },
  );
  await proof(
    'Runner mit Geheimnissen einer Plattform: gelockerte Vorschau fragt das Modell, streng 78',
    (failures) => {
      const asked = callsOf(reportOf('model'), 'POST');
      const patched = callsOf(reportOf('churchtools'), 'PATCH');
      const strict = docker([
        'run',
        '--rm',
        ...runnerWith('platform'),
        imageNames.runner,
        'run-once',
        routineId,
        '--preview',
      ]);
      // 78 alone could be any problem of the configuration; the strict
      // check of a secret file must be the reason.
      if (
        strict.status !== 78 ||
        !strictRefusals.some((refusal) => strict.stderr.includes(refusal))
      ) {
        failures.push(
          `Streng endete die Vorschau nicht mit 78 an der Prüfung einer Datei mit Geheimnis, sondern mit ${String(strict.status)}: ${strict.stderr.trim().split('\n').slice(0, 2).join(' | ')}`,
        );
      }
      const relaxed = docker([
        'run',
        '--rm',
        ...runnerWith('platform', { ECCLIUM_SECRET_FILE_CHECK: 'relaxed' }),
        imageNames.runner,
        'run-once',
        routineId,
        '--preview',
      ]);
      if (relaxed.status !== 0) {
        failures.push(
          `Gelockert endete die Vorschau mit ${String(relaxed.status)}: ${relaxed.stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
      }
      if (!relaxed.stderr.includes(relaxedWarning)) {
        failures.push('Der Runner warnte beim Start nicht vor der Lockerung.');
      }
      if (callsOf(reportOf('model'), 'POST') !== asked + 1) {
        failures.push(
          'Die gelockerte Vorschau fragte das Modell nicht genau einmal.',
        );
      }
      if (callsOf(reportOf('churchtools'), 'PATCH') !== patched) {
        failures.push('Die Vorschau schrieb in ChurchTools.');
      }
      const warnings = nodeWarningLines(relaxed.stderr);
      if (warnings.length > 0) {
        failures.push(`Der Runner warnt: ${warnings.join(' | ')}`);
      }
    },
  );
  await proof(
    'Runner: der Daemon wird gesund und endet mit 143',
    async (failures) => {
      const name = start(`${prefix}-runner`, [...runner, imageNames.runner]);
      if (!(await waitForHealth(name, 'healthy', 90))) {
        failures.push(
          `Der Daemon wurde nicht gesund: ${logsOf(name).stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
        return;
      }
      peaks.push(peakIn(name));
      const code = stop(name, 30);
      if (code !== 143) {
        failures.push(`docker stop beendete den Daemon mit ${String(code)}.`);
      }
    },
  );
  // A fresh bundle starts the daemon before any routine exists; ending
  // with 78 there would restart it without end (ADR 0078).
  await proof(
    'Runner: der Daemon ohne Routine wird gesund und wartet',
    async (failures) => {
      const empty = volume('runner-routines-empty');
      const emptyData = volume('runner-data-empty');
      handOver([empty, emptyData]);
      const name = start(`${prefix}-runner-idle`, [
        ...runner.map((arg) =>
          arg === `${data}:/data` ? `${emptyData}:/data` : arg,
        ),
        '-v',
        `${empty}:/config/routines:ro`,
        imageNames.runner,
      ]);
      if (!(await waitForHealth(name, 'healthy', 90))) {
        failures.push(
          `Der Daemon ohne Routine wurde nicht gesund: ${logsOf(name).stderr.trim().split('\n').slice(-3).join(' | ')}`,
        );
        return;
      }
      if (!logsOf(name).stderr.includes('wartet ohne Arbeit')) {
        failures.push('Der Daemon ohne Routine meldete nicht, dass er wartet.');
      }
      const code = stop(name, 30);
      if (code !== 143) {
        failures.push(
          `docker stop beendete den Daemon ohne Routine mit ${String(code)}.`,
        );
      }
    },
  );
};

const startStandIns = async (work: string): Promise<void> => {
  for (const role of ['churchtools', 'model'] as const) {
    start(`${prefix}-${role}`, [
      '--network',
      network,
      '--network-alias',
      `${role}.e2e.test`,
      '--read-only',
      '--tmpfs',
      '/tmp',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--user',
      '1000:1000',
      '--init',
      '-v',
      `${join(repo, 'scripts/e2e')}:/app/scripts/e2e:ro`,
      '-v',
      `${join(work, 'tls')}:/e2e/tls:ro`,
      '-v',
      `${join(work, 'mock.json')}:/e2e/mock.json:ro`,
      nodeImage,
      'node',
      '/app/scripts/e2e/mock.mts',
      role,
    ]);
  }
  for (const role of ['churchtools', 'model']) {
    let ready = false;
    for (let second = 0; second < 60 && !ready; second += 1) {
      ready = reportOf(role) !== undefined;
      if (!ready) await sleep(1000);
    }
    if (!ready)
      throw new Error(`Der Stellvertreter ${role} wurde nicht bereit.`);
  }
};

// --- Run --------------------------------------------------------------------

const cleanup = (work: string): void => {
  for (const name of containers) docker(['rm', '-f', name]);
  if (networkMade) docker(['network', 'rm', network]);
  for (const name of volumes) docker(['volume', 'rm', '-f', name]);
  // Back to the user of the job, so that it can remove the folder.
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  docker([
    'run',
    '--rm',
    '--network',
    'none',
    '--cap-drop',
    'ALL',
    '--cap-add',
    'CHOWN',
    '--cap-add',
    'DAC_READ_SEARCH',
    '-v',
    `${work}:/v`,
    nodeImage,
    'chown',
    '-R',
    `${String(uid)}:${String(gid)}`,
    '/v',
  ]);
  rmSync(work, { recursive: true, force: true });
  const left = [
    docker(['ps', '-aq', '--filter', `name=${prefix}`]).stdout,
    docker(['volume', 'ls', '-q', '--filter', `name=${prefix}`]).stdout,
    docker(['network', 'ls', '-q', '--filter', `name=${prefix}`]).stdout,
  ]
    .join('')
    .trim();
  if (left !== '') {
    proofs.push({
      name: 'Abbau',
      failures: ['Container, Volumes oder Netze des Laufs sind geblieben.'],
    });
  }
};

const main = async (): Promise<number> => {
  for (const image of Object.values(imageNames)) {
    if (docker(['image', 'inspect', image]).status !== 0) {
      say(`${image} fehlt. Führen Sie zuerst «pnpm run image:build» aus.`);
      return 1;
    }
  }
  say(
    `Docker ${docker(['version', '--format', '{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}']).stdout.trim()}`,
  );
  if (process.platform === 'darwin') {
    say(
      'Hinweis: Unter macOS bilden eingebundene Ordner Besitzer anders ab als Linux. Massgebend ist der Lauf unter Linux.',
    );
  }
  const work = mkdtempSync(
    join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'ecclium-image-smoke-'),
  );
  try {
    for (let attempt = 1; ; attempt += 1) {
      if (docker(['pull', '-q', nodeImage]).status === 0) break;
      if (attempt === 3)
        throw new Error(`${nodeImage} liess sich nicht laden.`);
      await sleep(attempt * 10_000);
    }
    await proveImages();
    prepare(work, nodeImage);
    must(
      docker(['network', 'create', '--internal', network]),
      'Das Netz des Laufs',
    );
    networkMade = true;
    await startStandIns(work);
    await proveServer(work);
    await proveSecretFiles(work);
    await proveUnhealthy();
    await proveRunner(work);
    await proof(
      'Grenzen: Speicher und Prozesse von Server und Daemon samt Healthcheck',
      (failures) => {
        failures.push(...judgePeaks(peaks, limits));
        const highest = highestPeak(peaks);
        say(
          `       höchstens ${(highest.memory / 1024 / 1024).toFixed(1)} MiB und ${String(highest.pids)} Prozesse, Grenzen ${String(limits.memory / 1024 / 1024)} MiB und ${String(limits.pids)}`,
        );
      },
    );
  } catch (error) {
    proofs.push({
      name: 'Ablauf',
      failures: [error instanceof Error ? error.message : String(error)],
    });
    say(`FEHLER ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    cleanup(work);
  }
  const failed = proofs.filter((item) => item.failures.length > 0);
  say(
    failed.length === 0
      ? `Die Images von Ecclium ${version} bestehen alle ${String(proofs.length)} Proben.`
      : `${String(failed.length)} von ${String(proofs.length)} Proben der Images scheiterten.`,
  );
  return failed.length === 0 ? 0 : 1;
};

if (import.meta.main) process.exitCode = await main();
