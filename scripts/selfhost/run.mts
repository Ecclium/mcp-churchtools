// The check of the bundle for self-hosting behind its proxy (ADR 0078), in
// the jobs image-smoke-amd64 and image-smoke-arm64 of ci.yml and on any
// Linux host with Docker and Docker Compose:
//
//   pnpm run selfhost:check     (after pnpm run image:build)
//
// It walks through docs/betrieb/selfhost.md in a work folder outside the
// repository, as an operator would: unpacks the bundle as
// scripts/selfhost/pack.mts packs it, copies the context of the images from
// dist/image/, compares the copy with
// SHA256SUMS, builds both images with Docker Compose, sets the bundle up
// with the service init as the user of the job, its answers piped in,
// adds a routine and a target in the local network, hands config/ and
// secrets/ over with fix-perms, makes a token with the service cli,
// writes the list of egress with runner-cli and starts the bundle with
// the profile tls. A second Compose file adds
// only what an installation has outside the bundle: stand-ins for
// ChurchTools and a model (scripts/e2e/mock.mts) in the network
// egress-ext, ChurchTools also in frontend, where the server reaches it
// as it would on the internet; the runner and the services cli and init
// trust their certificates; and egress-ext internal, so that nothing
// leaves the job.
//
// The proofs, each of which fails the run:
//
// 1. The context: the copy fits SHA256SUMS, and Compose builds both images
//    from it, equal to those of image:build but for the label of the
//    version.
// 2. The setup: Compose builds and runs init without server.env and
//    runner.env; init reads both accounts with ct_whoami, ends with 0,
//    writes every file of the bundle and shows no token or key; a second
//    run ends with 73 before its first question and changes nothing.
// 3. The strict check: before fix-perms `config check` ends with 78 at an
//    owner; fix-perms ends with 0 twice, the second time saying it
//    changed nothing, and hands config/ and the folders
//    of secrets/ to 65532, while secrets/ and config/stop stay the
//    operator's; then `config check` and `config check --runner` end with
//    0, and `init egress` lists ChurchTools and the model.
// 4. The start: egress, server and runner become healthy and Caddy runs;
//    only the server and Caddy publish a port, each on 127.0.0.1.
// 5. Through Caddy, trusting only its own authority: /healthz and the
//    metadata of the OAuth mode reach the server; /readyz, /metrics, / and
//    any other path end at Caddy with 404; initialize without a token or
//    with a wrong one gets 401 with WWW-Authenticate, with the token 200,
//    and tools/list lists tools.
// 6. The networks: the metrics answer in frontend, never on the host; from
//    edge, the network of Caddy towards the outside, the server cannot be
//    reached; on the host the server answers on its published port; from
//    proxy nothing answers on port 22 at the gateway, where a Docker host
//    would.
// 7. Forged X-Forwarded-For: refused sign-ins from the host, each with
//    another forged address, end with 429; a client in edge still gets 401.
// 8. The runner: the daemon becomes healthy; a run by hand with runner-cli
//    reads the wiki, asks the model and leaves a draft, through Squid.
// 9. The audit: lines before `docker compose up -d --force-recreate`, as
//    many after, and one more after a further refused sign-in.
// 10. doctor: `cli doctor --http` and `runner-cli doctor --runner` end with
//    0 and no finding; the server reads its rights with one line in its
//    audit, the clock is measured, the token shows its last use, and both
//    give the age of the image by the day of the context.
// 11. update.sh: with both images by digest from a registry on loopback and
//    stand-ins for gh and curl, --check ends with 0 and with 10; without an
//    attestation, and without a terminal for the changed files of the
//    bundle, nothing changes. With a yes in a terminal, a version with
//    another Compose file and squid.conf whose server never gets healthy
//    ends with 20: the version before runs again with its state and its
//    files, and the state of the failed one lies beside the backup. The next
//    version ends with 0 and runs with the changed files, and --rollback
//    --restore-state goes back to the ones before.
//
// The project of Compose has a name of its own, and everything is removed
// at the end: containers, networks, volumes, the work folder, the images of
// the proof of update.sh, and the tags
// :local of the images unless they were there before. The images of
// image:build stay. Only under Linux: macOS does not show the owners of
// mounted files as Linux does, and the strict check is the point.
import {
  execFileSync,
  spawnSync,
  type SpawnSyncReturns,
} from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { type MockConfig, type MockReport, readyLine } from '../e2e/mock.mts';
import { makeCertificates, nodeImageOf, squidImageOf } from '../e2e/run.mts';
import { imageNames, versionOf } from '../image/context.mts';
import { ask, type ClientAnswer, type ClientRequest } from './client.mts';
import { type BundleImages, packBundle } from './pack.mts';
import {
  auditLinesOf,
  type Bindings,
  bindingsOf,
  judgeAudit,
  judgeBuiltImage,
  judgeContext,
  judgeDoctor,
  judgeForgedFlood,
  judgeHandOverRepeat,
  judgePorts,
  judgeProxyAnswers,
  judgeReach,
  judgeRunner,
  tunnelsOf,
} from './verdict.mts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const examples = join(repo, 'deploy/selfhost');
const builtContext = join(repo, 'dist/image');
const composeExample = readFileSync(
  join(examples, 'docker-compose.example.yml'),
  'utf8',
);
const nodeImage = nodeImageOf(
  readFileSync(join(repo, 'deploy/images/Dockerfile'), 'utf8'),
);
const squidImage = squidImageOf(
  readFileSync(join(examples, 'egress/squid.conf'), 'utf8'),
);
const caddyImage = /^ {4}image: (caddy:\S+@sha256:[0-9a-f]{64})$/mu.exec(
  composeExample,
)?.[1];
const version = versionOf(
  readFileSync(join(repo, 'packages/cli/src/version.ts'), 'utf8'),
);

// A mark of this run in the name of the project, so that its containers,
// networks and volumes never meet those of an installation on the host.
const project = `ecclium-selfhost-${randomBytes(3).toString('hex')}`;
const localImages = {
  server: imageNames.server.replace(/:dev$/u, ':local'),
  runner: imageNames.runner.replace(/:dev$/u, ':local'),
} as const;
// A name below localhost, for which Caddy issues a certificate of its own
// authority instead of asking Let's Encrypt.
const mcpHost = 'mcp.localhost';
const httpPort = 8765;
const caddyRoot = '/data/caddy/pki/authorities/local/root.crt';
const routineId = 'selfhost-entwurf';
const category = { id: 7, name: 'Berichte' } as const;
const targets = ['churchtools.e2e.test:443', 'model.e2e.test:443'];
const tokenName = 'selfhost-check';

interface Proof {
  readonly name: string;
  readonly failures: string[];
}
const proofs: Proof[] = [];

// The work folder and the bundle in it, set once the run has them.
const paths = { work: '', bundle: '', override: '' };
// The token of the client, from `ecclium token create`, only in memory.
const client = { token: '' };
// The tokens of both accounts and the key of the model, canaries that init
// gets as answers and that no output may show.
const secret = (): string => randomBytes(32).toString('hex');
const canaries = {
  server: `canary-server-${secret()}`,
  runner: `canary-runner-${secret()}`,
  model: `canary-model-${secret()}`,
} as const;
// The registry and the images of the proof of update.sh.
const registryProject = `${project}-registry`;
const registryFile = join(repo, 'scripts/selfhost/compose.yaml');
const updateImages = new Set<string>();
// The image behind each tag :local before the run, if any.
const previousLocal = new Map<string, string | undefined>();

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

/** Ends the run after a proof that later ones build on. */
class Stop extends Error {}

const proof = async (
  name: string,
  body: (failures: string[]) => Promise<void> | void,
): Promise<boolean> => {
  const failures: string[] = [];
  try {
    await body(failures);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  proofs.push({ name, failures });
  say(`${failures.length === 0 ? 'OK    ' : 'FEHLER'} ${name}`);
  for (const failure of failures) say(`       ${failure}`);
  return failures.length === 0;
};

// --- Processes ----------------------------------------------------------------

// Without the variables that Compose would take before .env of the bundle.
const dropped = new Set([
  'MCP_HOST',
  'HTTP_PORT',
  'PUBLIC_ADDRESS',
  'SERVER_DIGEST',
  'RUNNER_DIGEST',
  'COMPOSE_FILE',
  'COMPOSE_PROFILES',
  'COMPOSE_PROJECT_NAME',
  'COMPOSE_ENV_FILES',
]);
const environment: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !dropped.has(name)),
);

const docker = (
  args: readonly string[],
  input = '',
): SpawnSyncReturns<string> =>
  spawnSync('docker', args, {
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    env: environment,
  });

const compose = (
  args: readonly string[],
  profiles: readonly string[] = ['tls'],
  input = '',
): SpawnSyncReturns<string> =>
  docker(
    [
      'compose',
      '--project-name',
      project,
      '--project-directory',
      paths.bundle,
      '--file',
      join(paths.bundle, 'docker-compose.yml'),
      '--file',
      paths.override,
      ...profiles.flatMap((profile) => ['--profile', profile]),
      ...args,
    ],
    input,
  );

const tail = (result: SpawnSyncReturns<string>): string =>
  `${result.stderr}${result.stdout}`.trim().split('\n').slice(-3).join(' | ');

const must = (
  result: SpawnSyncReturns<string>,
  what: string,
): SpawnSyncReturns<string> => {
  if (result.status !== 0) {
    throw new Error(
      `${what} endete mit ${String(result.status)}: ${tail(result)}`,
    );
  }
  return result;
};

const pull = async (image: string): Promise<void> => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (docker(['pull', '-q', image]).status === 0) return;
    if (attempt < 3) await sleep(attempt * 10_000);
  }
  throw new Error(`Das Image ${image} liess sich nicht laden.`);
};

const imageId = (name: string): string | undefined => {
  const result = docker(['image', 'inspect', '-f', '{{.Id}}', name]);
  return result.status === 0 ? result.stdout.trim() : undefined;
};

const inspectImage = (name: string): unknown => {
  const result = docker(['image', 'inspect', name]);
  if (result.status !== 0) return undefined;
  return (JSON.parse(result.stdout) as unknown[])[0];
};

// --- The bundle -------------------------------------------------------------------

// Sets a variable of an example file, as an operator edits it: the line
// `NAME=…`, or the commented one `# NAME=…`, must be there once.
const setting = (text: string, name: string, value: string): string => {
  const line = new RegExp(`^(?:# )?${name}=.*$`, 'mu');
  if (text.split('\n').filter((item) => line.test(item)).length !== 1) {
    throw new Error(`Das Beispiel nennt ${name} nicht genau einmal.`);
  }
  return text.replace(line, `${name}=${value}`);
};

// Unpacks the bundle of a version into a folder, as an operator does.
const unpackBundle = (images: BundleImages, folder: string): void => {
  execFileSync('tar', ['-xzf', '-', '-C', folder], {
    input: packBundle(images),
  });
};

// A draft from the pages of one category, which the policy of the example
// allows without an entry for routines. Its schedule is never due during
// the run; the run by hand starts it.
const routineYaml = `schema: routine.v1
id: ${routineId}
schedule: '0 6 1 1 *'
inputs:
  - name: seiten
    tool: ct_wiki_pages_list
    params: { categoryId: ${String(category.id)} }
    maxItems: 25
generate:
  prompt: prompts/${routineId}.md
  model: default
  output:
    blocks:
      punkte:
        maxItems: 3
        fields:
          text: { type: text, maxLength: 80 }
template: templates/${routineId}.md
output:
  target: draft
  channel: file
  idempotencyKey: '${routineId}:{isoWeek}'
notify:
  - channel: stdout
`;

// The stand-ins and what the runner needs to trust them. Paths are
// absolute, so that they do not depend on the folder of the bundle.
const overrideYaml = (): string => {
  const quoted = (value: string): string => JSON.stringify(value);
  const standIns = join(paths.work, 'standins');
  const standIn = (role: string, networks: readonly string[]): string => `
  ${role}:
    image: ${nodeImage}
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ['no-new-privileges:true']
    user: '1000:1000'
    init: true
    command: [node, /app/scripts/e2e/mock.mts, ${role}]
    volumes:
      - ${quoted(`${join(repo, 'scripts/e2e')}:/app/scripts/e2e:ro`)}
      - ${quoted(`${join(standIns, 'tls')}:/e2e/tls:ro`)}
      - ${quoted(`${join(standIns, 'mock.json')}:/e2e/mock.json:ro`)}
    networks:${networks
      .map(
        (network) => `
      ${network}:
        aliases: [${role}.e2e.test]`,
      )
      .join('')}`;
  const trusting = (service: string): string => `
  ${service}:
    environment:
      NODE_EXTRA_CA_CERTS: /standins/ca.pem
    volumes:
      - ${quoted(`${join(standIns, 'tls', 'ca.pem')}:/standins/ca.pem:ro`)}`;
  return `# Written by scripts/selfhost/run.mts for one run; not part of the bundle.
services:${standIn('churchtools', ['egress-ext', 'frontend'])}${standIn('model', ['egress-ext'])}${trusting('runner')}${trusting('runner-cli')}${trusting('cli')}${trusting('init')}
networks:
  egress-ext:
    internal: true
`;
};

// Unpacks the bundle as docs/betrieb/selfhost.md says, as the user of the
// job, and lays out the stand-ins beside it. The rest init writes.
const layOut = (): void => {
  const bundle = join(paths.work, 'bundle');
  paths.bundle = bundle;
  mkdirSync(bundle, { mode: 0o700 });
  unpackBundle({ version, serverDigest: '', runnerDigest: '' }, bundle);
  writeFileSync(
    join(bundle, '.env'),
    setting(
      readFileSync(join(bundle, '.env.example'), 'utf8'),
      'MCP_HOST',
      mcpHost,
    ),
    { mode: 0o644 },
  );
  cpSync(builtContext, join(bundle, 'image'), { recursive: true });

  const standIns = join(paths.work, 'standins');
  mkdirSync(join(standIns, 'tls'), { recursive: true, mode: 0o755 });
  makeCertificates(join(standIns, 'tls'), ['churchtools', 'model']);
  const mock: MockConfig = {
    churchtools: {
      accounts: [
        // The account of the server. With ECCLIUM_TOOLSETS empty, as in
        // the example, it offers only ct_whoami, which needs no right.
        { token: canaries.server, id: 102, rights: {} },
        // The account of the runner: the routine has no account of its
        // own and reads the wiki with this one.
        {
          token: canaries.runner,
          id: 101,
          rights: {
            churchwiki: { view: true, 'view category': [category.id] },
          },
        },
      ],
      category,
      page: {
        guid: randomUUID(),
        title: 'Wochenbericht',
        text: 'Berichte der Gemeinde.',
      },
    },
    model: { key: canaries.model, block: 'punkte', field: 'text' },
  };
  writeFileSync(join(standIns, 'mock.json'), JSON.stringify(mock), {
    mode: 0o644,
  });
  paths.override = join(paths.work, 'selfhost-check.override.yml');
  writeFileSync(paths.override, overrideYaml(), { mode: 0o644 });
};

// --- Containers -------------------------------------------------------------------

const containerOf = (service: string): string =>
  compose(['ps', '--all', '--quiet', service]).stdout.trim().split('\n')[0] ??
  '';

const stateOf = (service: string): string => {
  const id = containerOf(service);
  if (id === '') return 'fehlt';
  const result = docker([
    'inspect',
    '-f',
    '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}',
    id,
  ]);
  return result.stdout.trim();
};

// Waits until each service is healthy, Caddy and the stand-ins running.
const waitForBundle = async (seconds: number): Promise<string[]> => {
  const wanted: Readonly<Record<string, string>> = {
    egress: 'running healthy',
    server: 'running healthy',
    runner: 'running healthy',
    caddy: 'running',
    churchtools: 'running',
    model: 'running',
  };
  let states: Record<string, string> = {};
  for (let second = 0; second < seconds; second += 1) {
    states = Object.fromEntries(
      Object.keys(wanted).map((service) => [service, stateOf(service)]),
    );
    if (Object.entries(wanted).every(([name, state]) => states[name] === state))
      return [];
    await sleep(1000);
  }
  return Object.entries(wanted)
    .filter(([name, state]) => states[name] !== state)
    .map(
      ([name, state]) =>
        `${name} ist nach ${String(seconds)} s «${states[name] ?? ''}» statt «${state}».`,
    );
};

const reportOf = (role: string): MockReport | undefined => {
  const result = compose([
    'exec',
    '-T',
    role,
    'node',
    '-e',
    "fetch('http://127.0.0.1:8081/').then((r) => r.text()).then((t) => process.stdout.write(t))",
  ]);
  if (result.status !== 0) return undefined;
  try {
    return JSON.parse(result.stdout) as MockReport;
  } catch {
    return undefined;
  }
};

let clients = 0;

// Runs the client in a container of the image of the server, in one of
// the networks of the bundle, as another machine there would.
const inNetwork = (network: string, call: ClientRequest): ClientAnswer => {
  clients += 1;
  const result = docker([
    'run',
    '--rm',
    '--name',
    `${project}-client-${String(clients)}`,
    '--network',
    `${project}_${network}`,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--user',
    '1000:1000',
    '--volume',
    `${join(repo, 'scripts/selfhost')}:/check:ro`,
    '--entrypoint',
    '/nodejs/bin/node',
    localImages.server,
    '/check/client.mts',
    JSON.stringify(call),
  ]);
  try {
    return JSON.parse(result.stdout) as ClientAnswer;
  } catch {
    return {
      status: -1,
      error: `Client endete mit ${String(result.status)}: ${tail(result)}`,
      tools: -1,
    };
  }
};

// --- Through Caddy ----------------------------------------------------------------

const authority = { pem: '' };

const viaCaddy = (
  path: string,
  extra: Partial<ClientRequest> = {},
): Promise<ClientAnswer> =>
  ask({
    url: `https://127.0.0.1:443${path}`,
    host: mcpHost,
    ca: authority.pem,
    ...extra,
  });

const rpc = (id: number, method: string, params: object): string =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params });

const initialize = rpc(1, 'initialize', {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'selfhost-check', version: '0' },
});

const mcpHeaders = (
  token: string | undefined,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> => ({
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
  ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  ...extra,
});

const mcp = (
  body: string,
  token?: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<ClientAnswer> =>
  viaCaddy('/mcp', {
    method: 'POST',
    headers: mcpHeaders(token, extra),
    body,
  });

// Caddy makes its authority at the start and the certificate for the name
// right after; both survive in the volume caddy-data.
const waitForCaddy = async (): Promise<void> => {
  for (let second = 0; second < 60; second += 1) {
    const root = compose(['exec', '-T', 'caddy', 'cat', caddyRoot]);
    if (root.status === 0 && root.stdout.includes('BEGIN CERTIFICATE')) {
      authority.pem = root.stdout;
      if ((await viaCaddy('/healthz')).status === 200) return;
    }
    await sleep(1000);
  }
  throw new Error('Caddy antwortete nach 60 s nicht mit 200 auf /healthz.');
};

// --- Proofs -----------------------------------------------------------------------

const proveContext = (): Promise<boolean> =>
  proof(
    'Kontext: Die Kopie passt zu SHA256SUMS, Compose baut beide Images wie image:build',
    (failures) => {
      const copy = join(paths.bundle, 'image');
      const actual = new Map<string, string>();
      for (const name of readdirSync(copy).sort()) {
        if (name === 'SHA256SUMS') continue;
        actual.set(
          name,
          createHash('sha256')
            .update(readFileSync(join(copy, name)))
            .digest('hex'),
        );
      }
      const context = judgeContext(
        readFileSync(join(copy, 'SHA256SUMS'), 'utf8'),
        actual,
      );
      failures.push(...context);
      if (context.length > 0) return;
      const build = compose(['build']);
      if (build.status !== 0) {
        failures.push(
          `docker compose build endete mit ${String(build.status)}: ${tail(build)}`,
        );
        return;
      }
      for (const role of ['server', 'runner'] as const) {
        failures.push(
          ...judgeBuiltImage(
            localImages[role],
            inspectImage(imageNames[role]),
            inspectImage(localImages[role]),
          ),
        );
      }
    },
  );

// The answers to the questions of init, in their order: ChurchTools, the
// time zone and the toolsets as the examples have them, both tokens, whom
// to ask, then the model with its key, no OAuth.
const initAnswers = (): string =>
  `${[
    'https://churchtools.e2e.test',
    '',
    '',
    canaries.server,
    canaries.runner,
    'Sekretariat der Gemeinde',
    'https://model.e2e.test/v1/chat/completions',
    'example-model-1',
    'example',
    'CH',
    'j',
    canaries.model,
    '',
  ].join('\n')}\n`;

const runInit = (answers: string): SpawnSyncReturns<string> =>
  compose(
    [
      'run',
      '--rm',
      '-T',
      '--user',
      `${String(process.getuid?.() ?? 0)}:${String(process.getgid?.() ?? 0)}`,
      'init',
    ],
    ['setup'],
    answers,
  );

// ChurchTools is on the internet for an operator; here its stand-in has
// to listen before init reads the accounts. Its log comes from Docker:
// Compose before 2.39.3 refuses `logs` while server.env is missing.
const startChurchTools = async (): Promise<void> => {
  must(compose(['up', '--detach', 'churchtools']), 'Der Start von ChurchTools');
  const id = docker([
    'ps',
    '--quiet',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--filter',
    'label=com.docker.compose.service=churchtools',
  ]).stdout.trim();
  for (let waited = 0; waited < 60; waited += 1) {
    if (docker(['logs', id]).stdout.includes(readyLine)) return;
    await sleep(1000);
  }
  throw new Error('Der Stellvertreter von ChurchTools wurde nicht bereit.');
};

const proveInit = (): Promise<boolean> =>
  proof(
    'Einrichtung: init schreibt das Bundle ohne Geheimnis in der Ausgabe, ein zweiter Lauf endet mit 73',
    async (failures) => {
      await startChurchTools();
      const first = runInit(initAnswers());
      const shown = `${first.stdout}${first.stderr}`;
      if (Object.values(canaries).some((canary) => shown.includes(canary))) {
        failures.push(
          'Die Ausgabe von init zeigt ein Token oder einen Schlüssel.',
        );
      }
      if (first.status !== 0) {
        failures.push(
          `init endete mit ${String(first.status)}: ${tail(first)}`,
        );
        return;
      }
      const written = [
        'server.env',
        'runner.env',
        'config/policy.yaml',
        'config/providers.yaml',
        'egress/targets.conf',
        'secrets/server/ct_token_server',
        'secrets/server/http-tokens.yaml',
        'secrets/runner/ct_token_runner',
        'secrets/runner/model_api_key',
        'init-state',
      ];
      for (const path of written) {
        try {
          statSync(join(paths.bundle, path));
        } catch {
          failures.push(`init hat ${path} nicht geschrieben.`);
        }
      }
      const tree = (): string =>
        readdirSync(paths.bundle, { recursive: true }).sort().join('\n');
      const before = tree();
      const second = runInit('');
      if (second.status !== 73 || tree() !== before) {
        failures.push(
          `Ein zweiter Lauf von init endete mit ${String(second.status)} statt 73 oder änderte den Ordner.`,
        );
      }

      // What the operator adds after init: the stand-ins have private
      // addresses in the network of Docker, like a model in the network of
      // a congregation, and a routine that writes a draft.
      const runnerEnv = join(paths.bundle, 'runner.env');
      writeFileSync(
        runnerEnv,
        setting(
          readFileSync(runnerEnv, 'utf8'),
          'ECCLIUM_EGRESS_ALLOW_LAN',
          targets.join(','),
        ),
      );
      const routines = join(paths.bundle, 'config', 'routines');
      mkdirSync(join(routines, 'prompts'), { mode: 0o755 });
      mkdirSync(join(routines, 'templates'), { mode: 0o755 });
      writeFileSync(join(routines, `${routineId}.yaml`), routineYaml, {
        mode: 0o644,
      });
      writeFileSync(
        join(routines, 'prompts', `${routineId}.md`),
        'Fasse die Seiten in kurzen Punkten zusammen.\n',
        { mode: 0o644 },
      );
      writeFileSync(
        join(routines, 'templates', `${routineId}.md`),
        '{{#punkte}}\n- {{text}}\n{{/punkte}}\n',
        { mode: 0o644 },
      );
    },
  );

const ownerOf = (path: string): string => {
  const stats = statSync(path);
  return `${String(stats.uid)} ${(stats.mode & 0o777).toString(8)}`;
};

const proveHandOver = (): Promise<boolean> =>
  proof(
    'Strenge Prüfung: vor fix-perms 78, fix-perms zweimal 0 und beim zweiten Mal ohne Änderung, danach config check 0 für Server und Runner',
    (failures) => {
      const before = compose(['run', '--rm', '-T', 'cli', 'config', 'check']);
      if (
        before.status !== 78 ||
        !`${before.stdout}${before.stderr}`.includes(
          'gehört einem anderen Benutzer',
        )
      ) {
        failures.push(
          `Vor fix-perms endete config check nicht mit 78 an einem Besitzer, sondern mit ${String(before.status)}.`,
        );
      }
      for (const round of [1, 2]) {
        const fixed = compose(['run', '--rm', '-T', 'fix-perms'], ['setup']);
        if (fixed.status !== 0) {
          failures.push(
            `fix-perms endete im ${String(round)}. Lauf mit ${String(fixed.status)}: ${tail(fixed)}`,
          );
        }
        if (round === 2) failures.push(...judgeHandOverRepeat(fixed.stdout));
      }
      const operator = String(process.getuid?.() ?? -1);
      const expected: Readonly<Record<string, string>> = {
        config: '65532 755',
        'config/policy.yaml': '65532 644',
        'config/routines': '65532 755',
        'config/stop': `${operator} 755`,
        secrets: `${operator} 700`,
        'secrets/server': '65532 700',
        'secrets/runner': '65532 700',
      };
      for (const [path, owner] of Object.entries(expected)) {
        const own = ownerOf(join(paths.bundle, path));
        if (own !== owner) {
          failures.push(
            `${path} hat Besitzer und Rechte «${own}» statt «${owner}».`,
          );
        }
      }
      const created = compose([
        'run',
        '--rm',
        '-T',
        'cli',
        'token',
        'create',
        tokenName,
      ]);
      client.token = created.stdout.trim();
      if (created.status !== 0 || !/^\S{20,}$/u.test(client.token)) {
        failures.push(
          `token create endete mit ${String(created.status)} und ohne Token.`,
        );
      }
      for (const args of [
        ['cli', 'config', 'check'],
        ['runner-cli', 'config', 'check', '--runner'],
      ]) {
        const checked = compose(['run', '--rm', '-T', ...args]);
        if (checked.status !== 0) {
          failures.push(
            `${args.join(' ')} endete mit ${String(checked.status)}: ${tail(checked)}`,
          );
        }
      }
      const listed = compose([
        'run',
        '--rm',
        '-T',
        'runner-cli',
        'init',
        'egress',
      ]);
      if (listed.status !== 0) {
        failures.push(
          `init egress endete mit ${String(listed.status)}: ${tail(listed)}`,
        );
        return;
      }
      for (const target of ['churchtools.e2e.test', 'model.e2e.test']) {
        if (!listed.stdout.includes(target)) {
          failures.push(`Die Liste von init egress nennt ${target} nicht.`);
        }
      }
      writeFileSync(
        join(paths.bundle, 'egress', 'targets.conf'),
        listed.stdout,
      );
    },
  );

const portsOfBundle = (): Record<string, Bindings> => {
  const ports: Record<string, Bindings> = {};
  for (const id of compose(['ps', '--quiet']).stdout.trim().split('\n')) {
    if (id === '') continue;
    const inspect = (
      JSON.parse(must(docker(['inspect', id]), 'docker inspect').stdout) as {
        Config?: { Labels?: Record<string, string> };
      }[]
    )[0];
    const service = inspect?.Config?.Labels?.['com.docker.compose.service'];
    if (service !== undefined) ports[service] = bindingsOf(inspect);
  }
  return ports;
};

const proveStart = (): Promise<boolean> =>
  proof(
    'Start: egress, Server und Runner gesund, Caddy läuft, Ports nur von Server und Caddy an 127.0.0.1',
    async (failures) => {
      const up = compose(['up', '--detach']);
      if (up.status !== 0) {
        failures.push(
          `docker compose up endete mit ${String(up.status)}: ${tail(up)}`,
        );
        return;
      }
      failures.push(...(await waitForBundle(180)));
      failures.push(
        ...judgePorts(portsOfBundle(), {
          server: { '8765/tcp': [`127.0.0.1:${String(httpPort)}`] },
          caddy: { '443/tcp': ['127.0.0.1:443'] },
          egress: {},
          runner: {},
          churchtools: {},
          model: {},
        }),
      );
      for (const role of ['churchtools', 'model']) {
        if (reportOf(role) === undefined) {
          failures.push(`Der Stellvertreter ${role} gibt keinen Bericht.`);
        }
      }
    },
  );

const proveProxy = (): Promise<boolean> =>
  proof(
    'Über Caddy: /healthz, MCP und Metadaten zum Server, /readyz, /metrics und alles andere 404 von Caddy',
    async (failures) => {
      await waitForCaddy();
      const inside: Record<string, ClientAnswer> = {};
      for (const path of ['/readyz', '/metrics', '/', '/nirgends']) {
        inside[path] = await viaCaddy(path);
      }
      const metadata: Record<string, ClientAnswer> = {};
      for (const path of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
      ]) {
        metadata[path] = await viaCaddy(path);
      }
      failures.push(
        ...judgeProxyAnswers({
          healthz: await viaCaddy('/healthz'),
          inside,
          metadata,
          withoutToken: await mcp(initialize),
          wrongToken: await mcp(initialize, `ecclium_${secret()}`),
          initialize: await mcp(initialize, client.token),
          toolsList: await mcp(rpc(2, 'tools/list', {}), client.token),
        }),
      );
    },
  );

// The gateway Compose gives the network, the one of the example when
// Docker names none.
const gatewayOf = (network: string): string =>
  docker([
    'network',
    'inspect',
    '-f',
    '{{range .IPAM.Config}}{{.Gateway}}{{end}}',
    `${project}_${network}`,
  ]).stdout.trim() || '192.0.2.1';

const proveReach = (): Promise<boolean> =>
  proof(
    'Netze: Metriken nur in frontend, aus edge kein Weg zum Server, auf dem Rechner nur sein Port, aus proxy kein Docker-Host am Gateway',
    async (failures) => {
      failures.push(
        ...judgeReach({
          metricsFromFrontend: inNetwork('frontend', {
            url: 'http://server:9464/metrics',
            host: 'server:9464',
          }),
          fromEdge: Object.fromEntries(
            ['http://server:8765/healthz', 'http://server:9464/metrics'].map(
              (url) => [url, inNetwork('edge', { url })],
            ),
          ),
          metricsFromHost: await ask({ url: 'http://127.0.0.1:9464/metrics' }),
          healthzFromHost: await ask({
            url: `http://127.0.0.1:${String(httpPort)}/healthz`,
            host: `127.0.0.1:${String(httpPort)}`,
          }),
          gatewayFromProxy: inNetwork('proxy', {
            url: `http://${gatewayOf('proxy')}:22/`,
          }),
        }),
      );
    },
  );

const proveForgedAddresses = (): Promise<boolean> =>
  proof(
    'Gefälschtes X-Forwarded-For: Fehlversuche des Rechners enden mit 429, ein anderer Client bekommt 401',
    async (failures) => {
      // More than twice the limit of 10 a minute, so that a window that
      // ends during the flood still leaves one over the limit.
      const flood: number[] = [];
      for (let n = 1; n <= 24; n += 1) {
        const answer = await mcp(initialize, `ecclium_${secret()}`, {
          'x-forwarded-for': `203.0.113.${String(n)}`,
        });
        flood.push(answer.status);
      }
      const other = inNetwork('edge', {
        url: 'https://caddy:443/mcp',
        host: mcpHost,
        ca: authority.pem,
        method: 'POST',
        headers: mcpHeaders(`ecclium_${secret()}`),
        body: initialize,
      });
      failures.push(...judgeForgedFlood(flood, other.status));
    },
  );

const draftsScript = [
  "const fs = require('node:fs');",
  "let n = 0; try { n = fs.readdirSync('/data/output', { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length; } catch {}",
  "process.stdout.write(String(n) + '\\n');",
].join('\n');

const proveRunner = (): Promise<boolean> =>
  proof(
    'Runner: Daemon gesund, ein Lauf von Hand liest das Wiki, fragt das Modell und legt einen Entwurf ab, über Squid',
    async (failures) => {
      const runOnce: (number | null)[] = [];
      let last = '';
      // The daemon may hold the lock of the routine for a moment.
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const run = compose([
          'run',
          '--rm',
          '-T',
          'runner-cli',
          'run-once',
          routineId,
        ]);
        runOnce.push(run.status);
        last = tail(run);
        if (run.status === 0) break;
        await sleep(5000);
      }
      const drafts = compose([
        'run',
        '--rm',
        '-T',
        '--entrypoint',
        '/nodejs/bin/node',
        'runner-cli',
        '-e',
        draftsScript,
      ]);
      const churchtools = reportOf('churchtools');
      const model = reportOf('model');
      const found = judgeRunner({
        healthy: stateOf('runner') === 'running healthy',
        runOnce,
        pageLists:
          churchtools?.calls.filter(
            (call) => call.method === 'GET' && call.path === '/api/wiki/pages',
          ).length ?? 0,
        modelCalls:
          model?.calls.filter((call) => call.method === 'POST').length ?? 0,
        drafts: Number(drafts.stdout.trim()) || 0,
        tunnels: tunnelsOf(compose(['logs', '--no-color', 'egress']).stdout),
        targets,
      });
      failures.push(...found);
      if (found.length > 0 && runOnce.at(-1) !== 0) {
        failures.push(`Letzte Zeilen des Laufs: ${last}`);
      }
    },
  );

const auditLines = (failures: string[]): number | undefined => {
  const verified = compose(['run', '--rm', '-T', 'cli', 'audit', 'verify']);
  if (verified.status !== 0) {
    failures.push(
      `audit verify endete mit ${String(verified.status)}: ${tail(verified)}`,
    );
  }
  return auditLinesOf(`${verified.stdout}${verified.stderr}`);
};

const proveAudit = (): Promise<boolean> =>
  proof(
    'Audit: Zeilen vor docker compose up --force-recreate, ebenso viele danach, eine mehr nach einem Fehlversuch',
    async (failures) => {
      const before = auditLines(failures);
      const recreated = compose(['up', '--detach', '--force-recreate']);
      if (recreated.status !== 0) {
        failures.push(
          `docker compose up --force-recreate endete mit ${String(recreated.status)}: ${tail(recreated)}`,
        );
        return;
      }
      failures.push(...(await waitForBundle(180)));
      await waitForCaddy();
      const kept = auditLines(failures);
      const refused = await mcp(initialize, `ecclium_${secret()}`);
      if (refused.status !== 401) {
        failures.push(
          `Ein Fehlversuch nach dem Neuaufbau bekam ${String(refused.status)} statt 401.`,
        );
      }
      // The line of the refusal may follow the answer by a moment.
      await sleep(1000);
      const after = auditLines(failures);
      say(
        `       Zeilen des Audits: ${String(before)}, nach dem Neuaufbau ${String(kept)}, danach ${String(after)}`,
      );
      failures.push(...judgeAudit(before, kept, after));
    },
  );

const proveDoctor = (): Promise<boolean> =>
  proof(
    'doctor: Server über HTTP und Runner ohne Befund, mit Rechten, Uhr, Token und Alter des Images',
    (failures) => {
      const auditBefore = auditLines(failures);
      const server = compose([
        'run',
        '--rm',
        '-T',
        'cli',
        'doctor',
        '--http',
        '--show-values',
      ]);
      const auditAfter = auditLines(failures);
      const runner = compose([
        'run',
        '--rm',
        '-T',
        'runner-cli',
        'doctor',
        '--runner',
      ]);
      failures.push(
        ...judgeDoctor({
          server,
          runner,
          imageDay: readFileSync(
            join(paths.bundle, 'image', 'ecclium-image-date'),
            'utf8',
          ).trim(),
          tokenName,
          auditBefore,
          auditAfter,
        }),
      );
    },
  );

// --- update.sh --------------------------------------------------------------------

type Role = 'server' | 'runner';
type Release = Readonly<Record<Role, string>>;

const registryCompose = (args: readonly string[]): SpawnSyncReturns<string> =>
  docker([
    'compose',
    '--project-name',
    registryProject,
    '--file',
    registryFile,
    ...args,
  ]);

// The mark a version that never gets healthy leaves in its state.
const failedMark = 'selfhost-check-failed';
const neverHealthy = `HEALTHCHECK --interval=1s --timeout=5s --retries=2 CMD ["/nodejs/bin/node", "-e", "require('node:fs').writeFileSync('/data/${failedMark}', ''); process.exit(1)"]\n`;

// Builds both images of a version from the ones of this run, with another
// label only, pushes them and gives their digests.
const release = (registry: string, name: string, extra = ''): Release => {
  const digestOf = (role: Role): string => {
    const repository = `${registry}/mcp-churchtools-${role}`;
    const image = `${repository}:${name}`;
    must(
      docker(
        ['build', '--quiet', '--tag', image, '-'],
        `FROM ${localImages[role]}\nLABEL org.opencontainers.image.version=${name}\n${role === 'server' ? extra : ''}`,
      ),
      `Der Bau von ${image}`,
    );
    updateImages.add(imageId(image) ?? image);
    must(docker(['push', '--quiet', image]), `Der Push von ${image}`);
    const digests = must(
      docker(['image', 'inspect', '-f', '{{json .RepoDigests}}', image]),
      'docker image inspect',
    );
    const digest = (JSON.parse(digests.stdout) as string[])
      .find((item) => item.startsWith(`${repository}@`))
      ?.split('@')[1];
    if (digest === undefined) throw new Error(`${image} hat keinen Digest.`);
    return digest;
  };
  return { server: digestOf('server'), runner: digestOf('runner') };
};

// What the later versions change in the bundle, seen in the containers.
const pidsOfCaddy = { before: '64', after: '65' } as const;
const squidMark = '# selfhost-check';

const proveUpdate = (): Promise<boolean> =>
  proof(
    'update.sh: --check, kein Wechsel ohne Herkunft oder Terminal, Rückfall, Wechsel und --rollback mit geänderten Dateien',
    async (failures) => {
      must(
        registryCompose(['up', '--detach', '--wait']),
        'Der Start der Registry',
      );
      const port = registryCompose(['port', 'registry', '5000'])
        .stdout.trim()
        .split(':')
        .at(-1);
      const registry = `localhost:${String(port)}/ecclium`;
      // Only the name of the registry differs from the files of the bundle.
      const withRegistry = (folder: string): void => {
        for (const file of ['docker-compose.yml', 'update.sh']) {
          const path = join(folder, file);
          writeFileSync(
            path,
            readFileSync(path, 'utf8').replaceAll('ghcr.io/ecclium', registry),
          );
        }
      };
      withRegistry(paths.bundle);
      // The release of a version, with another Compose file and squid.conf.
      const releases = join(paths.work, 'releases');
      const publish = (name: string, digests: Release): void => {
        const folder = join(releases, name);
        mkdirSync(folder, { recursive: true });
        unpackBundle(
          {
            version: name,
            serverDigest: digests.server,
            runnerDigest: digests.runner,
          },
          folder,
        );
        withRegistry(folder);
        const file = join(folder, 'docker-compose.yml');
        writeFileSync(
          file,
          readFileSync(file, 'utf8').replace(
            `pids_limit: ${pidsOfCaddy.before}`,
            `pids_limit: ${pidsOfCaddy.after}`,
          ),
        );
        appendFileSync(join(folder, 'egress/squid.conf'), `${squidMark}\n`);
        const bundle = join(releases, `ecclium-selfhost-${name}`);
        execFileSync('tar', ['-czf', `${bundle}.tar.gz`, '-C', folder, '.']);
        writeFileSync(`${bundle}.attestation.json`, '{}');
      };
      const channel = (name: string): void => {
        for (const role of ['server', 'runner']) {
          const repository = `${registry}/mcp-churchtools-${role}`;
          docker(['tag', `${repository}:${name}`, `${repository}:0.1`]);
          must(
            docker(['push', '--quiet', `${repository}:0.1`]),
            'Der Push des Kanals',
          );
        }
      };

      const tools = join(paths.work, 'tools');
      mkdirSync(tools);
      const attested = (yes: boolean): void => {
        writeFileSync(
          join(tools, 'gh'),
          `#!/bin/sh\nexit ${yes ? '0' : '1'}\n`,
          { mode: 0o755 },
        );
      };
      writeFileSync(
        join(tools, 'curl'),
        `#!/bin/sh
while [ $# -gt 1 ]; do
  if [ "$1" = --output ]; then out=$2; fi
  shift
done
cp "${releases}/\${1##*/}" "$out"
`,
        { mode: 0o755 },
      );
      // With an answer in a terminal, which script of util-linux gives.
      const update = (
        what: string,
        args: readonly string[],
        status: number,
        running: Release,
        {
          answer,
          changed = false,
        }: { answer?: string; changed?: boolean } = {},
      ): void => {
        const call = ['bash', join(paths.bundle, 'update.sh'), ...args];
        const result = spawnSync(
          answer === undefined ? 'bash' : 'script',
          answer === undefined
            ? call.slice(1)
            : ['-qec', call.join(' '), '/dev/null'],
          {
            input: answer ?? '',
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            env: {
              ...environment,
              PATH: `${tools}:${environment['PATH'] ?? ''}`,
              COMPOSE_PROJECT_NAME: project,
              COMPOSE_FILE: `${join(paths.bundle, 'docker-compose.yml')}:${paths.override}`,
            },
          },
        );
        if (result.status !== status) {
          failures.push(
            `${what}: update.sh endete mit ${String(result.status)} statt ${String(status)}: ${tail(result)}`,
          );
        }
        for (const role of ['server', 'runner'] as const) {
          const image = docker([
            'inspect',
            '-f',
            '{{.Config.Image}}',
            containerOf(role),
          ]).stdout.trim();
          if (
            image !== `${registry}/mcp-churchtools-${role}@${running[role]}` ||
            stateOf(role) !== 'running healthy'
          ) {
            failures.push(
              `${what}: ${role} läuft mit ${image} und ist «${stateOf(role)}».`,
            );
          }
        }
        const pids = docker([
          'inspect',
          '-f',
          '{{.HostConfig.PidsLimit}}',
          containerOf('caddy'),
        ]).stdout.trim();
        const squid = compose([
          'exec',
          '-T',
          'egress',
          'perl',
          '-pe',
          '1',
          '/etc/squid/squid.conf',
        ]).stdout;
        if (
          pids !== (changed ? pidsOfCaddy.after : pidsOfCaddy.before) ||
          !squid.includes('http_port') ||
          squid.includes(squidMark) !== changed
        ) {
          failures.push(
            `${what}: Caddy oder Squid läuft nicht mit den ${changed ? 'neuen' : 'bisherigen'} Dateien.`,
          );
        }
      };

      const first = release(registry, '0.1.0');
      channel('0.1.0');
      const envFile = join(paths.bundle, '.env');
      let env = readFileSync(envFile, 'utf8');
      env = setting(env, 'SERVER_DIGEST', first.server);
      env = setting(env, 'RUNNER_DIGEST', first.runner);
      writeFileSync(envFile, env);
      must(
        compose(['up', '--detach', '--no-build']),
        'Der Start mit Images per Digest',
      );
      failures.push(...(await waitForBundle(180)));
      update('Ohne neuere Fassung', ['--check'], 0, first);

      publish('0.1.1', release(registry, '0.1.1', neverHealthy));
      channel('0.1.1');
      update('Mit neuerer Fassung', ['--check'], 10, first);
      attested(false);
      update('Ohne Herkunft', [], 1, first);
      if (readFileSync(envFile, 'utf8') !== env) {
        failures.push('Ohne Herkunft änderte update.sh .env.');
      }
      attested(true);
      update('Ohne Terminal', [], 1, first);
      if (readFileSync(envFile, 'utf8') !== env) {
        failures.push('Ohne Terminal änderte update.sh .env.');
      }
      update('Rückfall', [], 20, first, { answer: 'j\n' });
      if (readFileSync(envFile, 'utf8') !== env) {
        failures.push('Nach dem Rückfall ist .env nicht wie vorher.');
      }
      const backups = join(paths.bundle, 'backup');
      const failed = join(
        backups,
        readdirSync(backups).sort().at(-1) ?? '',
        'gescheitert/server-state.tar',
      );
      const kept = spawnSync('tar', ['-tf', failed], { encoding: 'utf8' });
      if (!kept.stdout.includes(failedMark)) {
        failures.push('Der Zustand der gescheiterten Fassung fehlt.');
      }
      const left = compose([
        'run',
        '--rm',
        '-T',
        '--entrypoint',
        '/nodejs/bin/node',
        'cli',
        '-e',
        `process.exit(require('node:fs').existsSync('/data/${failedMark}') ? 3 : 0)`,
      ]);
      if (left.status !== 0) {
        failures.push(
          `Der Zustand kam nicht aus der Sicherung zurück (${String(left.status)}).`,
        );
      }
      const before = auditLines(failures);

      const next = release(registry, '0.1.2');
      publish('0.1.2', next);
      channel('0.1.2');
      update('Wechsel', [], 0, next, { answer: 'j\n', changed: true });
      update('Zurück', ['--rollback', '--restore-state'], 0, first, {
        answer: 'j\n',
      });
      // doctor at the end of a change reads the rights with one line.
      const after = auditLines(failures);
      if (before === undefined || after !== before + 1) {
        failures.push(
          `Nach dem Weg zurück hat das Audit ${String(after)} Zeilen, vorher ${String(before)}.`,
        );
      }
    },
  );

// --- Run ------------------------------------------------------------------------

const cleanup = (): void => {
  if (paths.override !== '') {
    // Compose before 2.39.3 refuses `down` while an env_file is missing,
    // as after a run that stopped before init wrote them.
    for (const file of ['server.env', 'runner.env']) {
      try {
        writeFileSync(join(paths.bundle, file), '', { flag: 'wx' });
      } catch {
        // There already, as init wrote it; the teardown goes on either way.
      }
    }
    compose(
      ['down', '--volumes', '--remove-orphans', '--timeout', '30'],
      ['tls', 'cli', 'setup'],
    );
  }
  if (paths.work !== '') {
    // Back to the user of the job, so that it can remove the folder.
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
      '--volume',
      `${paths.work}:/v`,
      nodeImage,
      'chown',
      '-R',
      `${String(process.getuid?.() ?? 0)}:${String(process.getgid?.() ?? 0)}`,
      '/v',
    ]);
    rmSync(paths.work, { recursive: true, force: true });
  }
  registryCompose(['down', '--volumes', '--timeout', '5']);
  for (const id of updateImages) docker(['image', 'rm', '--force', id]);
  for (const [name, id] of previousLocal) {
    if (id === undefined) docker(['image', 'rm', name]);
    else docker(['tag', id, name]);
  }
  const left = [
    docker(['ps', '--all', '--quiet', '--filter', `name=${project}`]).stdout,
    docker(['volume', 'ls', '--quiet', '--filter', `name=${project}`]).stdout,
    docker(['network', 'ls', '--quiet', '--filter', `name=${project}`]).stdout,
  ]
    .join('')
    .trim();
  const failures: string[] = [];
  if (left !== '') {
    failures.push('Container, Volumes oder Netze des Laufs sind geblieben.');
  }
  for (const [name, id] of previousLocal) {
    if (imageId(name) !== id) {
      failures.push(`${name} ist nicht wie vor dem Lauf.`);
    }
  }
  if (failures.length > 0) proofs.push({ name: 'Abbau', failures });
};

const main = async (): Promise<number> => {
  if (process.platform !== 'linux') {
    say(
      'selfhost:check prüft Besitzer und Rechte eingebundener Dateien, wie nur Linux sie zeigt. Führen Sie es unter Linux aus, etwa in einer virtuellen Maschine.',
    );
    return 1;
  }
  for (const image of Object.values(imageNames)) {
    if (imageId(image) === undefined) {
      say(`${image} fehlt. Führen Sie zuerst «pnpm run image:build» aus.`);
      return 1;
    }
  }
  try {
    readFileSync(join(builtContext, 'SHA256SUMS'));
  } catch {
    say(
      'dist/image/SHA256SUMS fehlt. Führen Sie zuerst «pnpm run image:build» aus.',
    );
    return 1;
  }
  if (caddyImage === undefined) {
    say('Die Compose-Datei des Bundles nennt kein Image von Caddy mit Digest.');
    return 1;
  }
  say(
    `Docker ${docker(['version', '--format', '{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}']).stdout.trim()}, Compose ${docker(['compose', 'version', '--short']).stdout.trim()}`,
  );
  for (const name of Object.values(localImages)) {
    previousLocal.set(name, imageId(name));
  }
  const started = Date.now();
  paths.work = mkdtempSync(
    join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'ecclium-selfhost-'),
  );
  try {
    for (const image of [nodeImage, squidImage, caddyImage]) await pull(image);
    layOut();
    // Each of these builds on the one before.
    for (const step of [proveContext, proveInit, proveHandOver, proveStart]) {
      if (!(await step())) throw new Stop();
    }
    await proveProxy();
    await proveReach();
    await proveForgedAddresses();
    await proveRunner();
    await proveAudit();
    // After the audit, whose lines it would change, and after the run of
    // the runner, whose tunnels it would add to.
    await proveDoctor();
    // Last, because it changes the images of the bundle.
    await proveUpdate();
  } catch (error) {
    if (!(error instanceof Stop)) {
      const message = error instanceof Error ? error.message : String(error);
      proofs.push({ name: 'Ablauf', failures: [message] });
      say(`FEHLER ${message}`);
    }
  } finally {
    cleanup();
  }
  const failed = proofs.filter((item) => item.failures.length > 0);
  say(
    failed.length === 0
      ? `Das Bundle von Ecclium ${version} besteht alle ${String(proofs.length)} Proben hinter dem Proxy, in ${String(Math.round((Date.now() - started) / 1000))} s.`
      : `${String(failed.length)} von ${String(proofs.length)} Proben des Bundles scheiterten.`,
  );
  for (const item of failed) {
    if (item.name === 'Abbau') say(`FEHLER Abbau: ${item.failures.join(' ')}`);
  }
  return failed.length === 0 ? 0 : 1;
};

if (import.meta.main) process.exitCode = await main();
