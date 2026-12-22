/**
 * update.sh of the bundle for self-hosting (ADR 0082) against stand-ins for
 * docker, gh and flock. The stand-in of docker keeps the volumes as files
 * and lets a digest named in `unhealthy` fail to start. What Docker,
 * Compose and a registry really do, scripts/selfhost/run.mts shows in CI.
 *
 * PATH holds only the stand-ins and the tools named here, so a further
 * dependency of the script fails these tests.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = join(root, 'deploy/selfhost/update.sh');
const workflow = readFileSync(join(root, 'docs/adr/0040-release.md'), 'utf8');

const tools = 'awk bash cat cp dirname grep mkdir mv rm sed sort touch'.split(
  ' ',
);

const dockerStandIn = `#!/usr/bin/env bash
set -eu
S=$STAND_IN
echo "docker $*" >>"$S/log"
# As in Compose, the environment goes before .env.
digest() { eval "set=\\\${$1:-}"; if [ -n "$set" ]; then echo "$set"; else sed -n "s/^$1=//p" .env; fi; }
role_of() { case $1 in *server*) echo server ;; *) echo runner ;; esac }
case "$1 $2" in
  'buildx imagetools')
    case $6 in
      *Manifest*) cat "$S/registry/$(role_of "$4")-\${4##*:}" ;;
      *) echo "{\\"config\\":{\\"Labels\\":{\\"org.opencontainers.image.version\\":\\"$(cat "$S/version/\${4##*:}")\\"}}}" ;;
    esac ;;
  'image inspect')
    if [ "$3" = --format ]; then cat "$S/version/\${5##*:}"
    else shift 2; for i; do [ -e "$S/local/\${i##*:}" ]; done; fi ;;
  'pull --quiet') touch "$S/local/\${3##*:}" ;;
  'compose config')
    case $4 in
      caddy) echo caddy:1@sha256:0 ;;
      *) [ -e "$S/old-compose" ] || {
        echo "ghcr.io/ecclium/mcp-churchtools-server@\${SERVER_DIGEST}"
        echo "ghcr.io/ecclium/mcp-churchtools-runner@\${RUNNER_DIGEST}"; } ;;
    esac ;;
  'compose ps') [ -e "$S/never-started" ] || echo "container-$5" ;;
  'inspect --format') echo "volume-\${4#container-}" ;;
  'compose stop') ;;
  'compose up')
    for role in server runner; do
      name=$(echo $role | sed 'y/abcdefghijklmnopqrstuvwxyz/ABCDEFGHIJKLMNOPQRSTUVWXYZ/')
      running=$(digest "\${name}_DIGEST")
      echo "audit of $running" >>"$S/volume-$role"
      if grep -q "$running" "$S/unhealthy"; then exit 1; fi
    done ;;
  'compose run')
    case "$*" in
      *doctor*) exit 65 ;;
      *'config check'*) if [ -e "$S/bad-config" ]; then rm "$S/bad-config"; exit 78; fi ;;
    esac ;;
  'run --rm')
    volume='' what=''
    while [ $# -gt 0 ]; do
      case $1 in --volume) volume=\${2%%:/v*} ;; --entrypoint) what=$2 ;; esac
      shift
    done
    case $volume in
      */config) echo config ;;
      *) if [ "$what" = tar ]; then
           if [ -e "$S/full" ]; then exit 1; fi
           cat "$S/$volume"
         else cat >"$S/$volume"; fi ;;
    esac ;;
  *) echo "unexpected: $*" >&2; exit 99 ;;
esac
`;

const digest = (letter: string): string => `sha256:${letter.repeat(64)}`;
// The versions by their server and runner.
const v010 = [digest('a'), digest('b')] as const;
const v011 = [digest('c'), digest('d')] as const;
const v020 = [digest('e'), digest('f')] as const;

let work = '';
let bundle = '';
let standIn = '';
let bin = '';

const env = (
  [server, runner]: readonly [string, string],
  previous?: readonly [string, string],
): string =>
  `# own comment
MCP_HOST=mcp.example.org
SERVER_DIGEST=${server}
RUNNER_DIGEST=${runner}
PUBLIC_ADDRESS=127.0.0.1
${previous === undefined ? '' : `SERVER_DIGEST_PREVIOUS=${previous[0]}\nRUNNER_DIGEST_PREVIOUS=${previous[1]}\n`}`;

const put = (path: string, text: string, mode = 0o644): void => {
  writeFileSync(path, text, { mode });
};
const publish = (tag: string, images: readonly [string, string]): void => {
  put(join(standIn, 'registry', `server-${tag}`), `${images[0]}\n`);
  put(join(standIn, 'registry', `runner-${tag}`), `${images[1]}\n`);
};
const mark = (name: string, text = ''): void => {
  put(join(standIn, name), text);
};
const envNow = (): string => readFileSync(join(bundle, '.env'), 'utf8');
const volume = (role: string): string =>
  readFileSync(join(standIn, `volume-${role}`), 'utf8');
const log = (): string[] =>
  existsSync(join(standIn, 'log'))
    ? readFileSync(join(standIn, 'log'), 'utf8').trim().split('\n')
    : [];
const backups = (): string[] =>
  existsSync(join(bundle, 'backup'))
    ? readdirSync(join(bundle, 'backup')).sort()
    : [];

const update = (
  args: readonly string[] = [],
  extra: Readonly<Record<string, string>> = {},
): { status: number | null; stdout: string; stderr: string } =>
  spawnSync(join(bin, 'bash'), [join(bundle, 'update.sh'), ...args], {
    encoding: 'utf8',
    env: { PATH: bin, STAND_IN: standIn, ...extra },
  });

/** Nothing stopped, started or written. */
const expectUntouched = (before: string): void => {
  expect(envNow()).toBe(before);
  expect(backups()).toEqual([]);
  expect(log().join('\n')).not.toMatch(/docker (compose (stop|up|run)|run) /);
};

beforeEach(() => {
  work = mkdtempSync(join(realpathSync(tmpdir()), 'ecclium-update-'));
  bundle = join(work, 'bundle');
  standIn = join(work, 'stand-in');
  bin = join(work, 'bin');
  for (const folder of [
    bundle,
    bin,
    join(bundle, 'config'),
    join(standIn, 'registry'),
    join(standIn, 'version'),
    join(standIn, 'local'),
  ]) {
    mkdirSync(folder, { recursive: true });
  }
  for (const tool of tools) {
    const found = ['/bin', '/usr/bin']
      .map((folder) => join(folder, tool))
      .find((path) => existsSync(path));
    symlinkSync(found ?? `missing-${tool}`, join(bin, tool));
  }
  put(join(bin, 'docker'), dockerStandIn, 0o755);
  put(
    join(bin, 'gh'),
    '#!/usr/bin/env bash\necho "gh $*" >>"$STAND_IN/log"\n[ ! -e "$STAND_IN/unattested" ]\n',
    0o755,
  );
  put(
    join(bin, 'flock'),
    '#!/usr/bin/env bash\n[ ! -e "$STAND_IN/locked" ]\n',
    0o755,
  );
  // Each call a second later, so that two runs of a test never meet.
  put(
    join(bin, 'date'),
    '#!/usr/bin/env bash\necho tick >>"$STAND_IN/clock"\nprintf "2026-12-22T0000%02dZ\\n" "$(grep -c tick "$STAND_IN/clock")"\n',
    0o755,
  );
  copyFileSync(script, join(bundle, 'update.sh'));
  put(join(bundle, 'docker-compose.yml'), '');
  put(join(bundle, '.env'), env(v010), 0o600);
  for (const [images, version] of [
    [v010, '0.1.0'],
    [v011, '0.1.1'],
    [v020, '0.2.0'],
  ] as const) {
    for (const image of images) {
      put(
        join(standIn, 'version', image.slice('sha256:'.length)),
        `${version}\n`,
      );
    }
  }
  for (const image of [...v010, 'sha256:0'])
    mark(join('local', image.slice(7)));
  mark('unhealthy');
  mark('volume-server', 'state of 0.1.0\n');
  mark('volume-runner', 'state of 0.1.0\n');
  publish('0.1', v011);
  publish('0.2', v020);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('update.sh --check', () => {
  it('ends with 10 when the channel has a newer patch, and changes nothing', () => {
    const before = envNow();
    const result = update(['--check']);
    expect(result.status, result.stderr).toBe(10);
    expect(result.stdout).toContain('0.1.0');
    expect(result.stdout).toContain('0.1.1');
    expectUntouched(before);
    expect(log().join('\n')).not.toContain('docker pull');
  });

  it('ends with 0 when the installed version is the newest', () => {
    publish('0.1', v010);
    expect(update(['--check']).status).toBe(0);
  });

  it('ends with 1 when the registry gives no answer', () => {
    rmSync(join(standIn, 'registry'), { recursive: true });
    expect(update(['--check']).status).toBe(1);
  });
});

describe('update.sh', () => {
  it('changes to the newest patch, keeps the digests before and the rest of .env', () => {
    const result = update();
    expect(result.status, result.stderr).toBe(0);
    expect(envNow()).toBe(env(v011, v010));
    expect(statSync(join(bundle, '.env')).mode & 0o777).toBe(0o600);
    expect(result.stdout).toContain('Es läuft 0.1.1.');
  });

  it('verifies both images as ADR 0040 says, before it pulls one or stops a service', () => {
    update();
    const lines = log();
    const verified = lines.filter((line) => line.startsWith('gh '));
    expect(verified).toEqual(
      [`server@${v011[0]}`, `runner@${v011[1]}`].map(
        (image) =>
          `gh attestation verify oci://ghcr.io/ecclium/mcp-churchtools-${image} --bundle-from-oci --repo Ecclium/mcp-churchtools --signer-workflow Ecclium/mcp-churchtools/.github/workflows/release.yml --source-ref refs/heads/main`,
      ),
    );
    for (const option of verified[0]?.match(/--(?!bundle)\S+ \S+/g) ?? []) {
      expect(workflow).toContain(option);
    }
    const first = (start: string): number =>
      lines.findIndex((line) => line.startsWith(start));
    expect(lines.lastIndexOf(verified[1] ?? '')).toBeLessThan(
      first('docker pull'),
    );
    expect(first('docker pull')).toBeLessThan(first('docker compose stop'));
  });

  it('stops the runner before the server and saves the state before the start', () => {
    update();
    const steps = log().filter((line) =>
      /^docker (compose (stop|up)|run) /.test(line),
    );
    expect(steps[0]).toBe('docker compose stop runner');
    expect(steps[1]).toBe('docker compose stop server');
    expect(steps.slice(2, 5).every((step) => step.includes(' tar '))).toBe(
      true,
    );
    expect(steps[5]).toMatch(/^docker compose up .*--no-build --pull never/);
    const [name = ''] = backups();
    const folder = join(bundle, 'backup', name);
    expect(readdirSync(folder).sort()).toEqual([
      'config.tar',
      'env',
      'runner-state.tar',
      'server-state.tar',
    ]);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(folder, 'env'), 'utf8')).toBe(env(v010));
    expect(readFileSync(join(folder, 'server-state.tar'), 'utf8')).toBe(
      'state of 0.1.0\n',
    );
    expect(log().join('\n')).not.toContain('keys');
  });

  it('fetches the image with tar before it stops a service, when Caddy does not run', () => {
    rmSync(join(standIn, 'local', '0'));
    expect(update().status).toBe(0);
    const lines = log();
    const fetched = lines.indexOf('docker pull --quiet caddy:1@sha256:0');
    expect(fetched).toBeGreaterThan(-1);
    expect(fetched).toBeLessThan(lines.indexOf('docker compose stop runner'));
  });

  it('takes the digests from .env, not from the environment', () => {
    const result = update([], { SERVER_DIGEST: v020[0] });
    expect(result.status, result.stderr).toBe(0);
    expect(volume('server')).toBe(`state of 0.1.0\naudit of ${v011[0]}\n`);
    expect(envNow()).toBe(env(v011, v010));
  });

  it('stays in the minor unless --minor names a newer one', () => {
    expect(update().status).toBe(0);
    expect(update().status).toBe(0);
    expect(envNow()).toBe(env(v011, v010));
    const result = update(['--minor', '0.2']);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Handlungsbedarf für Betreiber');
    expect(envNow()).toBe(env(v020, v011));
    // Never back this way.
    expect(update(['--minor', '0.1']).status).toBe(0);
    expect(envNow()).toBe(env(v020, v011));
  });

  it.each<[string, () => void]>([
    [
      'an image has no attestation',
      () => {
        mark('unattested');
      },
    ],
    [
      'gh is missing',
      () => {
        rmSync(join(bin, 'gh'));
      },
    ],
    [
      'server and runner have different versions',
      () => {
        publish('0.1', [v011[0], v010[1]]);
      },
    ],
    [
      'the tag leads to another minor',
      () => {
        publish('0.1', v020);
      },
    ],
    [
      'the Compose file does not take the digests',
      () => {
        mark('old-compose');
      },
    ],
    [
      'the bundle was never started',
      () => {
        mark('never-started');
      },
    ],
    [
      'another run holds the lock',
      () => {
        mark('locked');
      },
    ],
    [
      'the images are built locally',
      () => {
        put(join(bundle, '.env'), env(['', '']));
      },
    ],
    [
      'a tag stands in the place of a digest',
      () => {
        put(join(bundle, '.env'), env(['0.1', v010[1]]));
      },
    ],
  ])('changes nothing and ends with 1 when %s', (_, arrange) => {
    arrange();
    const before = envNow();
    const result = update();
    expect(result.status, result.stdout).toBe(1);
    expect(result.stderr).toMatch(/^Fehler: /m);
    expectUntouched(before);
  });

  it.each<[string, () => void]>([
    [
      'does not get healthy',
      () => {
        mark('unhealthy', v011[1]);
      },
    ],
    [
      'does not load the configuration',
      () => {
        mark('bad-config');
      },
    ],
  ])('goes back when the new version %s, with its audit kept', (_, arrange) => {
    arrange();
    const result = update();
    expect(result.status, result.stderr).toBe(20);
    expect(envNow()).toBe(env(v010));
    const [name = ''] = backups();
    expect(
      readFileSync(
        join(bundle, 'backup', name, 'gescheitert', 'server-state.tar'),
        'utf8',
      ),
    ).toBe(`state of 0.1.0\naudit of ${v011[0]}\n`);
    expect(volume('server')).toBe(`state of 0.1.0\naudit of ${v010[0]}\n`);
    expect(result.stdout).toContain('Die vorige Fassung läuft wieder.');
  });

  it('starts the old version again when the backup fails, without touching the state', () => {
    mark('full');
    const result = update();
    expect(result.status, result.stderr).toBe(20);
    expect(envNow()).toBe(env(v010));
    expect(volume('server')).toBe(`state of 0.1.0\naudit of ${v010[0]}\n`);
  });

  it('ends with 21 when the version before does not start either', () => {
    mark('unhealthy', `${v010[0]}\n${v011[0]}\n`);
    const result = update();
    expect(result.status).toBe(21);
    expect(result.stderr).toContain('Die Sicherung liegt in backup/');
  });
});

describe('update.sh --rollback', () => {
  it('goes back with the state as it is, and forth again', () => {
    expect(update().status).toBe(0);
    const result = update(['--rollback']);
    expect(result.status, result.stderr).toBe(0);
    expect(envNow()).toBe(env(v010, v011));
    expect(volume('server')).toContain(`audit of ${v011[0]}`);
  });

  it('puts the state of the backup back only with --restore-state', () => {
    expect(update().status).toBe(0);
    const result = update(['--rollback', '--restore-state']);
    expect(result.status, result.stderr).toBe(0);
    expect(volume('server')).toBe(`state of 0.1.0\naudit of ${v010[0]}\n`);
    // What the newer version wrote stays in the backup of this call.
    const last = backups().at(-1) ?? '';
    expect(
      readFileSync(join(bundle, 'backup', last, 'server-state.tar'), 'utf8'),
    ).toContain(`audit of ${v011[0]}`);
  });

  it('verifies an image it has to fetch again', () => {
    expect(update().status).toBe(0);
    rmSync(join(standIn, 'local', v010[0].slice(7)));
    mark('unattested');
    const before = envNow();
    expect(update(['--rollback']).status).toBe(1);
    expect(envNow()).toBe(before);
  });

  it('ends with 1 without a version before', () => {
    expect(update(['--rollback']).status).toBe(1);
  });
});

describe('the call of update.sh', () => {
  it.each([
    [['--force']],
    [['--minor']],
    [['--minor', '0.1.1']],
    [['--minor', '0.2', '--rollback']],
    [['--check', '--rollback']],
    [['--restore-state']],
    [['--skip-verify']],
  ])('refuses %j with 64', (args) => {
    const before = envNow();
    const result = update(args);
    expect(result.status).toBe(64);
    expect(result.stderr).toContain('Aufruf:');
    expectUntouched(before);
  });

  it('passes shellcheck and is executable', () => {
    const result = spawnSync('mise', ['exec', '--', 'shellcheck', script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(statSync(script).mode & 0o111).not.toBe(0);
  });
});
