/**
 * The verdicts of the smoke test of the images (ADR 0038), pure functions
 * that `scripts/image-smoke/run.mts` applies to what Docker and the
 * containers report. Tested in tests/scripts/image-smoke.test.mts, each
 * with a case that must fail.
 *
 * @packageDocumentation
 */
import { peakPrefix } from '../e2e/verdict.mts';

/** What the client got from the server container (client.mts). */
export interface ServerAnswers {
  readonly healthz: number;
  readonly foreignHost: number;
  readonly initialize: number;
  readonly protocolVersion: string;
  readonly withoutToken: number;
  readonly toolsList: number;
  /** The number of tools, -1 when the answer held no list. */
  readonly tools: number;
}

/** The parts of an image that the verdicts look at. */
export interface ImageConfig {
  readonly user: string;
  readonly entrypoint: readonly string[];
  readonly cmd: readonly string[];
  /** The test of the healthcheck, such as `["CMD", …]`, if any. */
  readonly healthcheck: readonly string[] | undefined;
  readonly env: readonly string[];
  readonly layers: readonly string[];
}

/** What the Dockerfile says about how Node.js starts. */
export interface DockerfileCommands {
  readonly entrypoint: readonly string[];
  /** The command of each healthcheck, in the order of the file. */
  readonly healthchecks: readonly (readonly string[])[];
}

/** What the walk through /app of an image found (appTreeScript). */
export interface AppTree {
  readonly entries: number;
  /**
   * Paths not owned by root, or that group or others may write, at most
   * ten. The write bit of root itself does not count, since root writes
   * any file; nor do the bits of a link, which are always 0777.
   */
  readonly bad: readonly string[];
  /** `process.version` of Node.js in the image. */
  readonly node: string;
  /** The version of zod under /app. */
  readonly zod: string;
  /**
   * Whether /app/ecclium-image, the marker of the official image, is a
   * file of root that group and others may not write (ADR 0038).
   */
  readonly marker: boolean;
}

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value
    : [];

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};

/**
 * The parts of an image from the output of `docker image inspect`.
 *
 * @param inspect - One element of that output, parsed.
 * @returns The parts; a missing one is empty.
 */
export function imageConfigOf(inspect: unknown): ImageConfig {
  const config = record(record(inspect)['Config']);
  const health = record(config['Healthcheck']);
  return {
    user: typeof config['User'] === 'string' ? config['User'] : '',
    entrypoint: strings(config['Entrypoint']),
    cmd: strings(config['Cmd']),
    healthcheck: Array.isArray(health['Test'])
      ? strings(health['Test'])
      : undefined,
    env: strings(config['Env']),
    layers: strings(record(record(inspect)['RootFS'])['Layers']),
  };
}

/**
 * The entrypoint and the commands of the healthchecks of the Dockerfile,
 * each as its JSON array, after joining continued lines.
 *
 * @param text - The text of deploy/images/Dockerfile.
 * @returns The arrays, empty when an instruction is missing.
 */
export function dockerfileCommands(text: string): DockerfileCommands {
  const lines = text.replace(/\\\n\s*/g, ' ').split('\n');
  const arrayAfter = (line: string, marker: string): readonly string[] => {
    const at = line.indexOf(marker);
    if (at === -1) return [];
    try {
      return strings(JSON.parse(line.slice(at + marker.length)));
    } catch {
      return [];
    }
  };
  return {
    entrypoint: arrayAfter(
      lines.find((line) => line.startsWith('ENTRYPOINT ')) ?? '',
      'ENTRYPOINT ',
    ),
    healthchecks: lines
      .filter((line) => line.startsWith('HEALTHCHECK '))
      .map((line) => arrayAfter(line, ' CMD ')),
  };
}

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * Judges the two images against each other and the Dockerfile: the same
 * layers, user 65532, the entrypoint of the file, the command, and a
 * healthcheck that starts Node.js exactly as the entrypoint does.
 *
 * @param images - The parts of both images.
 * @param images.server - The image of the server.
 * @param images.runner - The image of the runner.
 * @param dockerfile - What the Dockerfile says.
 * @returns A sentence for each failure, none when they hold.
 */
export function judgeImages(
  images: { readonly server: ImageConfig; readonly runner: ImageConfig },
  dockerfile: DockerfileCommands,
): string[] {
  const failures: string[] = [];
  if (dockerfile.entrypoint.length === 0) {
    failures.push('Das Dockerfile nennt keinen Entrypoint.');
  }
  if (images.server.layers.length === 0) {
    failures.push('Das Image des Servers hat keine Schichten.');
  }
  if (!same(images.server.layers, images.runner.layers)) {
    failures.push('Die Images haben nicht dieselben Schichten.');
  }
  for (const [kind, command, check] of [
    ['server', 'serve-http', 'http'],
    ['runner', 'runner', 'runner'],
  ] as const) {
    const image = images[kind];
    if (image.user !== '65532:65532') {
      failures.push(`Das Image ${kind} läuft als ${image.user || 'root'}.`);
    }
    if (!same(image.entrypoint, dockerfile.entrypoint)) {
      failures.push(`Das Image ${kind} hat einen anderen Entrypoint.`);
    }
    if (!same(image.cmd, [command])) {
      failures.push(`Das Image ${kind} startet nicht ${command}.`);
    }
    if (
      image.healthcheck === undefined ||
      !same(image.healthcheck, [
        'CMD',
        ...dockerfile.entrypoint,
        'health',
        check,
      ])
    ) {
      failures.push(
        `Der Healthcheck von ${kind} startet Node.js nicht wie der Entrypoint mit health ${check}.`,
      );
    }
    if (!image.env.includes('SSL_CERT_FILE=')) {
      failures.push(`Im Image ${kind} ist SSL_CERT_FILE nicht leer.`);
    }
  }
  const metrics = 'ECCLIUM_RUNNER_METRICS_FILE=/data/metrics/runner.prom';
  if (!images.runner.env.includes(metrics)) {
    failures.push('Der Runner hat die Metrikdatei nicht voreingestellt.');
  }
  if (images.server.env.some((line) => line.startsWith('ECCLIUM_'))) {
    failures.push('Der Server hat eine Variable von Ecclium voreingestellt.');
  }
  return failures;
}

/**
 * A script for `node -e` in an image: walks /app and prints an {@link AppTree}
 * as JSON. CommonJS, since `-e` runs it so. A test passes another folder
 * and its own owner as arguments: `node -e <script> <folder> <uid> <gid>`.
 */
export const appTreeScript = [
  "const fs = require('node:fs'), path = require('node:path');",
  "const [root = '/app', uid = '0', gid = '0'] = process.argv.slice(1);",
  'let entries = 0; const bad = [];',
  'const walk = (p) => { const s = fs.lstatSync(p); entries += 1;',
  '  const writable = !s.isSymbolicLink() && (s.mode & 0o022) !== 0;',
  '  if ((s.uid !== Number(uid) || s.gid !== Number(gid) || writable) && bad.length < 10) bad.push(p);',
  '  if (s.isDirectory()) for (const e of fs.readdirSync(p)) walk(path.join(p, e)); };',
  'walk(root);',
  "const zod = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/zod/package.json'), 'utf8')).version;",
  "let marker = false; try { const m = fs.lstatSync(path.join(root, 'ecclium-image'));",
  '  marker = m.isFile() && m.uid === Number(uid) && (m.mode & 0o022) === 0; } catch {}',
  'process.stdout.write(JSON.stringify({ entries, bad, node: process.version, zod, marker }));',
].join('\n');

/**
 * Judges the walk through /app: everything belongs to root and only root
 * may write it, Node.js 26, zod in the version of the core, and the
 * marker of the official image.
 *
 * @param tree - What the walk found.
 * @param zod - The version of zod the core pins.
 * @returns A sentence for each failure, none when it holds.
 */
export function judgeAppTree(tree: AppTree, zod: string): string[] {
  const failures: string[] = [];
  if (tree.entries < 10) failures.push('Unter /app liegt fast nichts.');
  if (tree.bad.length > 0) {
    failures.push(
      `Unter /app gehört nicht alles root oder ist beschreibbar: ${tree.bad.join(', ')}`,
    );
  }
  if (!tree.node.startsWith('v26.')) {
    failures.push(`Im Image läuft Node.js ${tree.node}, nicht 26.`);
  }
  if (tree.zod !== zod) {
    failures.push(`Im Image liegt zod ${tree.zod}, der Kern pinnt ${zod}.`);
  }
  if (!tree.marker) {
    failures.push(
      'Im Image fehlt die Marke /app/ecclium-image als Datei von root ohne Schreibrecht für andere.',
    );
  }
  return failures;
}

/**
 * Judges the probe for a shell, `docker run --entrypoint /bin/sh` against
 * an image. Only 127, Docker found no /bin/sh to start, proves that the
 * image has none: 0 means a shell ran, and any other code, such as 125 for
 * a fault of Docker itself, proves nothing.
 *
 * @param status - The exit code of `docker run`, null after a signal.
 * @returns A sentence for a failure, none when it holds.
 */
export function judgeShellProbe(status: number | null): string[] {
  if (status === 127) return [];
  if (status === 0) return ['Das Image hat eine Shell.'];
  return [`Die Probe auf eine Shell endete mit ${String(status)} statt 127.`];
}

/**
 * Judges the answers of the server: /healthz with 200, a Host outside the
 * list with 403, initialize and the list of tools with a token, the list
 * without one with 401.
 *
 * @param answers - What the client got.
 * @returns A sentence for each failure, none when they hold.
 */
export function judgeServerAnswers(answers: ServerAnswers): string[] {
  const failures: string[] = [];
  const expect = (what: string, got: number, wanted: number): void => {
    if (got !== wanted) {
      failures.push(`${what}: ${String(got)} statt ${String(wanted)}.`);
    }
  };
  expect('/healthz', answers.healthz, 200);
  expect('/healthz mit fremdem Host', answers.foreignHost, 403);
  expect('initialize', answers.initialize, 200);
  expect('tools/list ohne Token', answers.withoutToken, 401);
  expect('tools/list', answers.toolsList, 200);
  if (answers.protocolVersion !== '2025-11-25') {
    failures.push(
      `initialize nennt die Version ${answers.protocolVersion || 'keine'}.`,
    );
  }
  if (answers.tools < 1) failures.push('tools/list nennt kein Tool.');
  return failures;
}

/**
 * The lines of a warning of Node.js in a log, such as one about an
 * experimental feature, which would break the JSON lines on stderr.
 *
 * @param log - What a container wrote on stderr.
 * @returns The first such lines, cut at 120 characters, at most three.
 */
export function nodeWarningLines(log: string): string[] {
  return log
    .split('\n')
    .filter((line) => /^\(node:\d+\) |^\(Use `node --trace-/.test(line))
    .map((line) => line.slice(0, 120))
    .slice(0, 3);
}

/**
 * A script for `node -e` in a running container: prints the peaks of its
 * cgroup as the e2e job reads them (`e2e-peak <bytes> <processes>`), with
 * `-` for a value the kernel does not give.
 */
export const peakScript = [
  "const fs = require('node:fs');",
  "const read = (name) => { try { return fs.readFileSync('/sys/fs/cgroup/' + name, 'utf8').trim(); } catch { return '-'; } };",
  `process.stdout.write('${peakPrefix} ' + read('memory.peak') + ' ' + read('pids.peak') + '\\n');`,
].join('\n');
