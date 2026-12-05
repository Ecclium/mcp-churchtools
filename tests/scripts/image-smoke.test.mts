import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { afterEach, describe, expect, it } from 'vitest';

import { peakOf } from '../../scripts/e2e/verdict.mts';
import {
  type AppTree,
  appTreeScript,
  dockerfileCommands,
  type ImageConfig,
  imageConfigOf,
  judgeAppTree,
  judgeImages,
  judgeServerAnswers,
  judgeShellProbe,
  nodeWarningLines,
  peakScript,
  type ServerAnswers,
} from '../../scripts/image-smoke/verdict.mts';

// The verdicts of the smoke test of the images (ADR 0038), each with a
// case that must fail. The smoke test itself needs Docker and runs in its
// own CI jobs.

const dockerfile = dockerfileCommands(
  readFileSync(
    new URL('../../deploy/images/Dockerfile', import.meta.url),
    'utf8',
  ),
);

const image = (
  check: 'http' | 'runner',
  over: Partial<ImageConfig> = {},
): ImageConfig => ({
  user: '65532:65532',
  entrypoint: dockerfile.entrypoint,
  cmd: [check === 'http' ? 'serve-http' : 'runner'],
  healthcheck: ['CMD', ...dockerfile.entrypoint, 'health', check],
  env: [
    'PATH=/usr/local/bin:/usr/bin:/bin',
    'SSL_CERT_FILE=',
    ...(check === 'runner'
      ? ['ECCLIUM_RUNNER_METRICS_FILE=/data/metrics/runner.prom']
      : []),
  ],
  layers: ['sha256:a', 'sha256:b'],
  ...over,
});

describe('the parts of an image', () => {
  it('reads what docker image inspect gives and leaves a missing part empty', () => {
    expect(
      imageConfigOf({
        Config: {
          User: '65532:65532',
          Entrypoint: ['/nodejs/bin/node', 'bin.js'],
          Cmd: ['runner'],
          Healthcheck: { Test: ['CMD', 'x'] },
          Env: ['A=1'],
        },
        RootFS: { Layers: ['sha256:a'] },
      }),
    ).toEqual({
      user: '65532:65532',
      entrypoint: ['/nodejs/bin/node', 'bin.js'],
      cmd: ['runner'],
      healthcheck: ['CMD', 'x'],
      env: ['A=1'],
      layers: ['sha256:a'],
    });
    expect(imageConfigOf(null)).toEqual({
      user: '',
      entrypoint: [],
      cmd: [],
      healthcheck: undefined,
      env: [],
      layers: [],
    });
  });

  it('reads the entrypoint and the healthchecks of the Dockerfile', () => {
    expect(dockerfile.entrypoint[0]).toBe('/nodejs/bin/node');
    expect(dockerfile.healthchecks).toEqual([
      [...dockerfile.entrypoint, 'health', 'http'],
      [...dockerfile.entrypoint, 'health', 'runner'],
    ]);
    expect(dockerfileCommands('FROM x\nCMD ["a"]\n')).toEqual({
      entrypoint: [],
      healthchecks: [],
    });
    expect(
      dockerfileCommands('ENTRYPOINT not json\nHEALTHCHECK NONE\n'),
    ).toEqual({ entrypoint: [], healthchecks: [[]] });
  });
});

describe('the verdict on the images', () => {
  const server = image('http');
  const runner = image('runner');

  it('passes two images built as the Dockerfile says', () => {
    expect(judgeImages({ server, runner }, dockerfile)).toEqual([]);
  });

  it('fails images with other layers, root, another start or no healthcheck', () => {
    const cases: [Parameters<typeof judgeImages>[0], RegExp][] = [
      [
        { server, runner: image('runner', { layers: ['sha256:c'] }) },
        /dieselben Schichten/,
      ],
      [{ server: image('http', { user: '' }), runner }, /läuft als root/],
      [
        { server, runner: image('runner', { entrypoint: ['/bin/sh'] }) },
        /anderen Entrypoint/,
      ],
      [
        { server: image('http', { cmd: ['runner'] }), runner },
        /startet nicht serve-http/,
      ],
      [
        { server, runner: image('runner', { healthcheck: undefined }) },
        /Healthcheck von runner/,
      ],
      [
        {
          server: image('http', {
            healthcheck: ['CMD', ...dockerfile.entrypoint, 'health', 'runner'],
          }),
          runner,
        },
        /Healthcheck von server/,
      ],
      [
        {
          server: image('http', {
            env: ['SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt'],
          }),
          runner,
        },
        /SSL_CERT_FILE nicht leer/,
      ],
      [
        { server, runner: image('runner', { env: ['SSL_CERT_FILE='] }) },
        /Metrikdatei/,
      ],
      [
        {
          server: image('http', {
            env: ['SSL_CERT_FILE=', 'ECCLIUM_TIME_ZONE=Europe/Zurich'],
          }),
          runner,
        },
        /Variable von Ecclium/,
      ],
      [
        {
          server: image('http', { layers: [] }),
          runner: image('runner', { layers: [] }),
        },
        /keine Schichten/,
      ],
    ];
    for (const [images, failure] of cases) {
      expect(judgeImages(images, dockerfile)).toEqual([
        expect.stringMatching(failure),
      ]);
    }
    expect(
      judgeImages({ server, runner }, { entrypoint: [], healthchecks: [] }),
    ).toContain('Das Dockerfile nennt keinen Entrypoint.');
  });
});

describe('the walk through /app', () => {
  let root: string | undefined;
  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  // The script as the image runs it, here on a folder of the test with
  // its owner, since only root owns /app. The group is the one of the
  // folder: under macOS, a new file takes the group of its folder.
  const walk = (folder: string): AppTree =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '-e',
          appTreeScript,
          folder,
          String(process.getuid?.() ?? 0),
          String(lstatSync(folder).gid),
        ],
        { encoding: 'utf8' },
      ),
    ) as AppTree;

  const tree = (): string => {
    const folder = mkdtempSync(join(tmpdir(), 'image-tree-'));
    const zod = join(folder, 'node_modules', 'zod');
    mkdirSync(zod, { recursive: true });
    writeFileSync(join(zod, 'package.json'), '{"version":"4.6.7"}');
    chmodSync(join(zod, 'package.json'), 0o644);
    for (const path of [folder, join(folder, 'node_modules'), zod]) {
      chmodSync(path, 0o755);
    }
    return folder;
  };

  it('finds nothing to object to in files only the owner may write, nor in a link', () => {
    root = tree();
    const bin = join(root, 'node_modules', '.bin');
    mkdirSync(bin);
    chmodSync(bin, 0o755);
    // Under Linux a link has the mode 0777, which says nothing about its
    // target; macOS applies the umask, so the link is made without one.
    const link = join(bin, 'zod');
    execFileSync(process.execPath, [
      '-e',
      "process.umask(0); require('node:fs').symlinkSync(process.argv[1], process.argv[2]);",
      '../zod/package.json',
      link,
    ]);
    expect(lstatSync(link).mode & 0o777).toBe(0o777);
    const found = walk(root);
    expect(found).toMatchObject({
      bad: [],
      zod: '4.6.7',
      node: process.version,
    });
    expect(found.entries).toBe(6);
  });

  it('names a file that group or others may write', () => {
    root = tree();
    const open = join(root, 'node_modules', 'zod', 'package.json');
    chmodSync(open, 0o664);
    expect(walk(root).bad).toEqual([open]);
    chmodSync(open, 0o646);
    expect(walk(root).bad).toEqual([open]);
  });

  // The marker of the official image (ADR 0038): a file of the owner of
  // the walk that group and others may not write. A link, a folder or a
  // file others may write is no marker, and neither is a missing one.
  it('finds the marker of the image only as a file without write bits for others', () => {
    root = tree();
    const marker = join(root, 'ecclium-image');
    expect(walk(root).marker).toBe(false);
    writeFileSync(marker, 'Official image\n');
    chmodSync(marker, 0o444);
    expect(walk(root).marker).toBe(true);
    chmodSync(marker, 0o464);
    expect(walk(root).marker).toBe(false);
    chmodSync(marker, 0o644);
    expect(walk(root).marker).toBe(true);
    rmSync(marker);
    mkdirSync(marker, { mode: 0o755 });
    expect(walk(root).marker).toBe(false);
    rmSync(marker, { recursive: true });
    execFileSync(process.execPath, [
      '-e',
      "require('node:fs').symlinkSync(process.argv[1], process.argv[2]);",
      'node_modules/zod/package.json',
      marker,
    ]);
    expect(walk(root).marker).toBe(false);
  });

  it('names whatever another user owns', () => {
    root = tree();
    const found = JSON.parse(
      execFileSync(
        process.execPath,
        ['-e', appTreeScript, root, '4242', String(lstatSync(root).gid)],
        { encoding: 'utf8' },
      ),
    ) as AppTree;
    expect(found.bad).toHaveLength(found.entries);
  });

  it('judges the walk: enough files, no fault, Node.js 26, the zod of the core and the marker', () => {
    const good: AppTree = {
      entries: 40,
      bad: [],
      node: 'v26.14.0',
      zod: '4.6.7',
      marker: true,
    };
    expect(judgeAppTree(good, '4.6.7')).toEqual([]);
    expect(judgeAppTree({ ...good, marker: false }, '4.6.7')).toEqual([
      'Im Image fehlt die Marke /app/ecclium-image als Datei von root ohne Schreibrecht für andere.',
    ]);
    expect(judgeAppTree({ ...good, entries: 3 }, '4.6.7')).toEqual([
      'Unter /app liegt fast nichts.',
    ]);
    expect(judgeAppTree({ ...good, bad: ['/app/x'] }, '4.6.7')).toEqual([
      expect.stringContaining('/app/x'),
    ]);
    expect(judgeAppTree({ ...good, node: 'v24.15.0' }, '4.6.7')).toEqual([
      'Im Image läuft Node.js v24.15.0, nicht 26.',
    ]);
    expect(judgeAppTree(good, '4.6.8')).toEqual([
      'Im Image liegt zod 4.6.7, der Kern pinnt 4.6.8.',
    ]);
  });
});

describe('the verdict on the probe for a shell', () => {
  it('passes only the code of Docker for a command it did not find', () => {
    expect(judgeShellProbe(127)).toEqual([]);
  });

  it('fails a shell that ran and every other end of docker run', () => {
    expect(judgeShellProbe(0)).toEqual(['Das Image hat eine Shell.']);
    for (const status of [125, 126, 1, null]) {
      expect(judgeShellProbe(status)).toEqual([
        `Die Probe auf eine Shell endete mit ${String(status)} statt 127.`,
      ]);
    }
  });
});

describe('the verdict on the answers of the server', () => {
  const good: ServerAnswers = {
    healthz: 200,
    foreignHost: 403,
    initialize: 200,
    protocolVersion: '2025-11-25',
    withoutToken: 401,
    toolsList: 200,
    tools: 1,
  };

  it('passes the answers of a server that guards its doors', () => {
    expect(judgeServerAnswers(good)).toEqual([]);
  });

  it('fails each answer that is not the expected one', () => {
    for (const [over, failure] of [
      [{ healthz: 503 }, '/healthz: 503 statt 200.'],
      [{ foreignHost: 200 }, '/healthz mit fremdem Host: 200 statt 403.'],
      [{ initialize: 401 }, 'initialize: 401 statt 200.'],
      [{ withoutToken: 200 }, 'tools/list ohne Token: 200 statt 401.'],
      [{ toolsList: 500 }, 'tools/list: 500 statt 200.'],
      [{ protocolVersion: '' }, 'initialize nennt die Version keine.'],
      [{ tools: -1 }, 'tools/list nennt kein Tool.'],
    ] as const) {
      expect(judgeServerAnswers({ ...good, ...over })).toEqual([failure]);
    }
  });
});

describe('the warnings of Node.js', () => {
  it('finds the lines of a warning among JSON and the sentences of Ecclium', () => {
    const warning =
      '(node:7) ExperimentalWarning: Some feature is an experimental feature and might change at any time';
    const log = [
      '{"level":"info","event":"started"}',
      'Ecclium läuft.',
      warning + ' '.repeat(100),
      '(Use `node --trace-warnings ...` to show where the warning was created)',
    ].join('\n');
    expect(nodeWarningLines(log)).toEqual([
      (warning + ' '.repeat(100)).slice(0, 120),
      '(Use `node --trace-warnings ...` to show where the warning was created)',
    ]);
    expect(nodeWarningLines('{"a":1}\nnode:7 no warning\n')).toEqual([]);
    expect(nodeWarningLines(`${warning}\n`.repeat(5))).toHaveLength(3);
  });
});

describe('the peaks of a container', () => {
  it('prints a line the e2e job reads, with - where the kernel gives nothing', () => {
    // Outside a cgroup v2 container the files are missing and both values
    // are -; inside one, as in CI, they are numbers.
    const output = execFileSync(process.execPath, ['-e', peakScript], {
      encoding: 'utf8',
    });
    const [, memory = '', pids = ''] =
      /^e2e-peak (\S+) (\S+)\n$/.exec(output) ?? [];
    for (const value of [memory, pids]) expect(value).toMatch(/^(?:-|\d+)$/);
    const number = (value: string): number | undefined =>
      value === '-' ? undefined : Number(value);
    expect(peakOf(output)).toEqual({
      ...(number(memory) === undefined ? {} : { memory: number(memory) }),
      ...(number(pids) === undefined ? {} : { pids: number(pids) }),
    });
  });
});
