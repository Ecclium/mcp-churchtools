import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

import {
  loadConfig,
  variableNames,
  variables,
} from '@ecclium/mcp-churchtools-core';
import { makeCanary } from '@ecclium/mcp-churchtools-testkit';
import { afterAll, describe, expect, it } from 'vitest';

import {
  type BundleValues,
  runnerEnvText,
  serverEnvText,
} from '../packages/cli/src/init/files.ts';
import {
  containerMounts,
  runnerVariables,
  serverVariables,
} from '../packages/cli/src/init/init.ts';
import { summaryLines } from '../packages/cli/src/init/texts.ts';
import { readPolicyFile } from '../packages/core/src/policy/file.ts';
import {
  healthPath,
  mcpPath,
  readyPath,
} from '../packages/server/src/http/app.ts';
import { resourceMetadataPath } from '../packages/server/src/http/resource-metadata.ts';
import { imageNames } from '../scripts/image/context.mts';

// The bundle for self-hosting (ADR 0078): the Compose file, the Caddyfile,
// the examples of the settings and fix-perms, as an operator copies them.
// These checks read the files as text and hold them to the hardening of
// every container, ports only on loopback, the separation of server and
// runner, the runner container contract (ADR 0036) and the paths the
// server answers. The environments the bundle gives load as
// configurations of the server over HTTP and of the runner, with every
// path moved below a folder of the test. How Docker, Caddy and Squid run
// the bundle shows only a run in Docker.

const read = (path: string): string =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const bundle = (file: string): string => read(`deploy/selfhost/${file}`);

const compose = bundle('docker-compose.example.yml');

/** A key of a map: the text after it and the lines below it. */
interface Field {
  readonly inline: string;
  readonly lines: readonly string[];
}

const noField: Field = Object.freeze({ inline: '', lines: [] });

const isComment = (line: string): boolean => /^\s*#/.test(line);

/**
 * The keys of a map whose keys stand at one indentation. The reader knows
 * only what the bundle uses: a value after the key or deeper lines below
 * it, no key twice, comments on lines of their own.
 */
const fieldsOf = (
  lines: readonly string[],
  indent: number,
): ReadonlyMap<string, Field> => {
  const fields = new Map<string, { inline: string; lines: string[] }>();
  const key = new RegExp(`^ {${String(indent)}}([^\\s#:-][^:]*):(?: (.*))?$`);
  let current: { inline: string; lines: string[] } | undefined;
  for (const line of lines) {
    if (line.trim() === '' || isComment(line)) continue;
    const found = key.exec(line);
    if (found === null) {
      expect(line.startsWith(' '.repeat(indent + 1)), line).toBe(true);
      expect(current, line).toBeDefined();
      current?.lines.push(line);
      continue;
    }
    const [, name = '', inline = ''] = found;
    expect(fields.has(name), `${name} twice`).toBe(false);
    current = { inline, lines: [] };
    fields.set(name, current);
  }
  return fields;
};

const fieldOf = (fields: ReadonlyMap<string, Field>, name: string): Field => {
  const found = fields.get(name);
  expect(found, name).toBeDefined();
  return found ?? noField;
};

const unquoted = (value: string): string =>
  value.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');

/** A list in brackets after its key or with a dash on each line below. */
const listOf = (field: Field | undefined): string[] => {
  if (field === undefined) return [];
  if (field.inline !== '') {
    expect(field.inline).toMatch(/^\[.*\]$/);
    return field.inline.slice(1, -1).split(', ').map(unquoted);
  }
  return field.lines.map((line) => {
    const item = /^\s+- (.*)$/.exec(line);
    expect(item, line).not.toBeNull();
    return unquoted(item?.[1] ?? '');
  });
};

const top = fieldsOf(compose.split('\n'), 0);
const services = fieldsOf(fieldOf(top, 'services').lines, 2);
const serviceOf = (name: string): ReadonlyMap<string, Field> =>
  fieldsOf(fieldOf(services, name).lines, 4);

// The anchors of the file, by their name.
const anchors = new Map(
  [...top]
    .filter(([key]) => key.startsWith('x-'))
    .map(([, field]) => [field.inline.replace(/^&/, ''), field]),
);

/** A map of names and values, with the merge of an anchor. */
const mapOf = (lines: readonly string[]): ReadonlyMap<string, string> => {
  const indent = /^ */.exec(lines[0] ?? '')?.[0].length ?? 0;
  const merged = new Map<string, string>();
  const own = new Map<string, string>();
  for (const [key, field] of fieldsOf(lines, indent)) {
    expect(field.lines, key).toEqual([]);
    if (key === '<<') {
      for (const entry of aliasOf(field.inline)) merged.set(...entry);
    } else {
      own.set(key, unquoted(field.inline));
    }
  }
  return new Map([...merged, ...own]);
};

const aliasOf = (alias: string): ReadonlyMap<string, string> => {
  expect(alias).toMatch(/^\*[a-z-]+$/);
  const anchor = anchors.get(alias.slice(1));
  expect(anchor, alias).toBeDefined();
  return mapOf(anchor?.lines ?? []);
};

/** The variables Compose gives a service in its file. */
const environmentOf = (name: string): ReadonlyMap<string, string> => {
  const field = serviceOf(name).get('environment');
  if (field === undefined) return new Map();
  return field.inline === '' ? mapOf(field.lines) : aliasOf(field.inline);
};

/** The networks of a service, as a list or as a map. */
const networksOf = (name: string): string[] => {
  const field = serviceOf(name).get('networks');
  if (field === undefined) return [];
  return field.inline === ''
    ? [...fieldsOf(field.lines, 6).keys()]
    : listOf(field);
};

/** The assignments of a file for env_file or .env, in order. */
const assignmentsOf = (text: string): [string, string][] => {
  expect(text.endsWith('\n')).toBe(true);
  expect(text).not.toMatch(/\r|\t| \n/);
  const lines = text.split('\n').slice(0, -1);
  const found: [string, string][] = [];
  for (const line of lines) {
    if (line === '' || /^#( .*)?$/.test(line)) continue;
    const assignment = /^([A-Z][A-Z0-9_]*)=([^\s#"'`=]*)$/.exec(line);
    expect(assignment, line).not.toBeNull();
    found.push([assignment?.[1] ?? '', assignment?.[2] ?? '']);
  }
  expect({ ...parseEnv(text) }).toEqual(Object.fromEntries(found));
  return found;
};

const serverSettings = new Map(assignmentsOf(bundle('server.env.example')));
const runnerSettings = new Map(assignmentsOf(bundle('runner.env.example')));
const composeSettings = new Map(assignmentsOf(bundle('.env.example')));

/** A value of the Compose file with the values of .env in it. */
const interpolated = (
  value: string,
  settings: ReadonlyMap<string, string> = composeSettings,
): string =>
  value.replace(
    /\$\{([A-Z][A-Z0-9_]*)(?::([?+-])([^}]*))?\}/g,
    (_, name: string, kind: string | undefined, fallback: string) => {
      const set = settings.get(name) ?? '';
      if (kind === '+') return set === '' ? '' : fallback;
      if (set !== '') return set;
      expect(kind, name).toBe('-');
      return fallback;
    },
  );

const ecclium = ['server', 'runner', 'cli', 'runner-cli', 'init', 'fix-perms'];

const runnerPage = read('docs/betrieb/runner.md');

/** The text of a section, from its heading to the next of level 1 to 3. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  expect(start, heading).toBeGreaterThan(0);
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(/^#{1,3} /m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('the services of the bundle', () => {
  it('are the eight of the guide, each in its profile', () => {
    expect([...services.keys()]).toEqual([
      'server',
      'runner',
      'egress',
      'caddy',
      'cli',
      'runner-cli',
      'init',
      'fix-perms',
    ]);
    const profiles = Object.fromEntries(
      [...services.keys()].map((name) => [
        name,
        listOf(serviceOf(name).get('profiles')),
      ]),
    );
    expect(profiles).toEqual({
      server: [],
      runner: [],
      egress: [],
      caddy: ['tls'],
      cli: ['cli'],
      'runner-cli': ['cli'],
      init: ['setup'],
      'fix-perms': ['setup'],
    });
  });

  it('each start with the hardening of the anchor and never weaken it', () => {
    const hardened = fieldOf(top, 'x-hardened');
    expect(hardened.inline).toBe('&hardened');
    expect(hardened.lines).toEqual([
      '  read_only: true',
      '  tmpfs: [/tmp]',
      '  cap_drop: [ALL]',
      '  security_opt: [no-new-privileges:true]',
      '  logging:',
      '    driver: json-file',
      '    options:',
      '      max-size: 10m',
      "      max-file: '3'",
    ]);
    for (const name of services.keys()) {
      const lines = fieldOf(services, name).lines.filter(
        (line) => !isComment(line),
      );
      expect(lines[0], name).toBe('    <<: *hardened');
      const service = serviceOf(name);
      for (const key of ['read_only', 'cap_drop', 'security_opt', 'logging']) {
        expect(service.has(key), `${name} ${key}`).toBe(false);
      }
      // A tmpfs of its own replaces the one of the anchor.
      const tmpfs = service.get('tmpfs');
      if (tmpfs !== undefined) expect(listOf(tmpfs), name).toContain('/tmp');
    }
  });

  it('use only the keys the bundle needs, each of the rare ones where it must', () => {
    const allowed = new Set([
      '<<',
      'image',
      'build',
      'pull_policy',
      'init',
      'restart',
      'pids_limit',
      'mem_limit',
      'stop_grace_period',
      'env_file',
      'environment',
      'ports',
      'volumes',
      'networks',
      'depends_on',
      'entrypoint',
      'tmpfs',
      'healthcheck',
      'profiles',
      'sysctls',
      'user',
      'cap_add',
      'network_mode',
      'working_dir',
      'command',
    ]);
    const where = (key: string): string[] =>
      [...services.keys()].filter((name) => serviceOf(name).has(key));
    for (const name of services.keys()) {
      for (const key of serviceOf(name).keys()) {
        expect(allowed.has(key), `${name} ${key}`).toBe(true);
      }
    }
    // Only fix-perms runs as root, with two capabilities and no network.
    expect(where('user')).toEqual(['fix-perms']);
    expect(where('cap_add')).toEqual(['fix-perms']);
    expect(where('network_mode')).toEqual(['fix-perms']);
    const fixPerms = serviceOf('fix-perms');
    expect(fixPerms.get('user')?.inline).toBe("'0:0'");
    expect(listOf(fixPerms.get('cap_add'))).toEqual(['CHOWN', 'FOWNER']);
    expect(fixPerms.get('network_mode')?.inline).toBe('none');
    // Only init, in the folder of the bundle it writes.
    expect(where('working_dir')).toEqual(['init']);
    expect(where('command')).toEqual(['init']);
    // Only Caddy, for port 443 in its own network namespace.
    expect(where('sysctls')).toEqual(['caddy']);
    expect(fieldOf(serviceOf('caddy'), 'sysctls').lines).toEqual([
      '      net.ipv4.ip_unprivileged_port_start: 0',
    ]);
    expect(compose).not.toMatch(/^\s+privileged:/m);
    expect(compose).not.toContain('docker.sock');
    expect(compose).not.toContain('SYS_ADMIN');
  });

  it('run with the limits of the runner container contract and every other with limits too', () => {
    const contract = [
      ...section(runnerPage, '### Grenzen').matchAll(
        /^\| [^|]+\| [^|]+\| `([a-z_]+): ([0-9a-z]+)` +\|$/gm,
      ),
    ].map(([, key = '', value = '']) => [key, value]);
    expect(Object.fromEntries(contract)).toEqual({
      pids_limit: '32',
      mem_limit: '256m',
    });
    for (const name of services.keys()) {
      const service = serviceOf(name);
      expect(service.get('pids_limit')?.inline, name).toMatch(/^\d+$/);
      expect(service.get('mem_limit')?.inline, name).toMatch(/^\d+m$/);
    }
    for (const name of ['server', 'runner', 'cli', 'runner-cli']) {
      for (const [key = '', value] of contract) {
        expect(serviceOf(name).get(key)?.inline, `${name} ${key}`).toBe(value);
      }
    }
  });

  it('start Node.js with an init, restart the daemons and give the runner time to end a write', () => {
    for (const name of ['server', 'runner', 'cli', 'runner-cli', 'init']) {
      expect(serviceOf(name).get('init')?.inline, name).toBe('true');
    }
    const restarting = [...services.keys()].filter((name) =>
      serviceOf(name).has('restart'),
    );
    expect(restarting).toEqual(['server', 'runner', 'egress', 'caddy']);
    for (const name of restarting) {
      expect(serviceOf(name).get('restart')?.inline).toBe('unless-stopped');
    }
    expect(runnerPage).toContain('`stop_grace_period: 5m`');
    expect(serviceOf('runner').get('stop_grace_period')?.inline).toBe('5m');
    expect(fieldOf(serviceOf('runner'), 'depends_on').lines).toEqual([
      '      egress:',
      '        condition: service_healthy',
    ]);
  });
});

describe('the command that starts the bundle', () => {
  // Compose does not see a change inside a mounted file: without the option
  // the containers keep running with the old policy (ADR 0078).
  it.each([
    ['the guide', read('docs/betrieb/selfhost.md')],
    [
      'ecclium init',
      summaryLines({
        publicName: 'mcp.example.org',
        httpPort: '8765',
        oauth: false,
      }).join('\n'),
    ],
  ])('recreates the containers wherever %s names it', (_, text) => {
    const starts = text.match(/docker compose [^\n`]*\bup --detach[^\n`]*/g);
    expect(starts).not.toBeNull();
    for (const start of starts ?? []) {
      expect(start).toBe(
        'docker compose --profile tls up --detach --force-recreate',
      );
    }
  });
});

describe('the images of the bundle', () => {
  const local = (image: string): string => image.replace(/:dev$/, ':local');

  it('are without a digest the two images of Ecclium under the tag local, never pulled', () => {
    expect(imageNames.server).toMatch(/:dev$/);
    expect(imageNames.runner).toMatch(/:dev$/);
    const images = Object.fromEntries(
      ecclium.map((name) => [
        name,
        interpolated(serviceOf(name).get('image')?.inline ?? ''),
      ]),
    );
    expect(images).toEqual({
      server: local(imageNames.server),
      runner: local(imageNames.runner),
      cli: local(imageNames.server),
      'runner-cli': local(imageNames.runner),
      init: local(imageNames.server),
      'fix-perms': local(imageNames.runner),
    });
    for (const name of ecclium) {
      expect(serviceOf(name).get('pull_policy')?.inline, name).toBe('never');
    }
  });

  it('are with a digest in .env the published ones, never by a tag alone', () => {
    const digests = {
      server: `sha256:${'a'.repeat(64)}`,
      runner: `sha256:${'b'.repeat(64)}`,
    };
    const settings = new Map([
      ['SERVER_DIGEST', digests.server],
      ['RUNNER_DIGEST', digests.runner],
    ]);
    const published = (role: 'server' | 'runner'): string =>
      `ghcr.io/ecclium/mcp-churchtools-${role}@${digests[role]}`;
    expect(
      Object.fromEntries(
        ecclium.map((name) => [
          name,
          interpolated(serviceOf(name).get('image')?.inline ?? '', settings),
        ]),
      ),
    ).toEqual({
      server: published('server'),
      runner: published('runner'),
      cli: published('server'),
      'runner-cli': published('runner'),
      init: published('server'),
      'fix-perms': published('runner'),
    });
  });

  it('are built only by server and runner, from the context in image/ with the stages of the Dockerfile', () => {
    const dockerfile = read('deploy/images/Dockerfile');
    for (const name of ['server', 'runner']) {
      expect(fieldOf(serviceOf(name), 'build').lines).toEqual([
        '      context: ./image',
        `      target: ${name}`,
      ]);
      expect(dockerfile).toMatch(new RegExp(`^FROM \\S+ AS ${name}$`, 'm'));
    }
    const building = [...services.keys()].filter((name) =>
      serviceOf(name).has('build'),
    );
    expect(building).toEqual(['server', 'runner']);
  });

  it('pin Squid as the template of egress names it and Caddy by the digest of its index', () => {
    const header = /^# Image: (\S+)$/m.exec(bundle('egress/squid.conf'))?.[1];
    expect(header).toBeDefined();
    expect(serviceOf('egress').get('image')?.inline).toBe(header);
    expect(serviceOf('caddy').get('image')?.inline).toMatch(
      /^caddy:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    );
  });

  it('start fix-perms with the Node.js of the images, the script from the bundle', () => {
    expect(read('deploy/images/Dockerfile')).toMatch(
      /^ENTRYPOINT \["\/nodejs\/bin\/node", /m,
    );
    expect(serviceOf('fix-perms').get('entrypoint')?.inline).toBe(
      '[/nodejs/bin/node, /fix-perms/fix-perms.mjs]',
    );
  });
});

/** An address of IPv4 as a number. */
const ipv4 = (address: string): number => {
  expect(address).toMatch(/^\d{1,3}(\.\d{1,3}){3}$/);
  return address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
};

/** The first and the last address of a range in CIDR notation. */
const rangeOf = (cidr: string): { first: number; last: number } => {
  const [address = '', prefix = ''] = cidr.split('/');
  const size = 2 ** (32 - Number(prefix));
  const first = ipv4(address);
  expect(first % size, cidr).toBe(0);
  return { first, last: first + size - 1 };
};

describe('the ports and networks of the bundle', () => {
  const networks = fieldsOf(fieldOf(top, 'networks').lines, 2);

  it('publish only the server on loopback and Caddy on the address of .env', () => {
    const published = Object.fromEntries(
      [...services.keys()]
        .filter((name) => serviceOf(name).has('ports'))
        .map((name) => [name, listOf(serviceOf(name).get('ports'))]),
    );
    expect(published).toEqual({
      server: ['127.0.0.1:${HTTP_PORT:-8765}:8765'],
      caddy: ['${PUBLIC_ADDRESS:-127.0.0.1}:443:443'],
    });
    expect(environmentOf('server').get('ECCLIUM_HTTP_PORT')).toBe('8765');
    expect(compose).not.toMatch(/^\s+expose:/m);
  });

  it('keep each service in its networks, the server never with the runner', () => {
    const membership = Object.fromEntries(
      [...services.keys()].map((name) => [name, networksOf(name)]),
    );
    expect(membership).toEqual({
      server: ['frontend', 'proxy'],
      runner: ['runner-int'],
      egress: ['runner-int', 'egress-ext'],
      caddy: ['edge', 'proxy'],
      cli: ['frontend'],
      'runner-cli': ['runner-int'],
      init: ['frontend'],
      'fix-perms': [],
    });
    expect([...networks.keys()].sort()).toEqual(
      [...new Set(Object.values(membership).flat())].sort(),
    );
  });

  it('give no way out to the network of the proxy and to the one of the runner', () => {
    const internal = [...networks]
      .filter(
        ([, field]) =>
          fieldsOf(field.lines, 4).get('internal')?.inline === 'true',
      )
      .map(([name]) => name);
    expect(internal.sort()).toEqual(['proxy', 'runner-int']);
    for (const [name, field] of networks) {
      if (!internal.includes(name)) expect(field.inline, name).toBe('{}');
    }
  });

  // An internal network still gives the Docker host an address on the
  // bridge, where the runner, the server or Caddy would reach every
  // service of the host; mode `isolated` leaves it out (ADR 0035).
  it.each(['runner-int', 'proxy'])(
    'give the network %s no address of the Docker host',
    (name) => {
      const network = fieldsOf(fieldOf(networks, name).lines, 4);
      expect(fieldOf(network, 'driver_opts').lines.join('\n')).toMatch(
        /^ {6}com\.docker\.network\.bridge\.gateway_mode_ipv4: isolated$/m,
      );
    },
  );

  it('trust only the fixed address of Caddy, which the range of the other containers leaves out', () => {
    const proxy = fieldsOf(fieldOf(networks, 'proxy').lines, 4);
    const ipam = fieldOf(proxy, 'ipam').lines.join('\n');
    const subnet = /^ {8}- subnet: (\S+)$/m.exec(ipam)?.[1] ?? '';
    const pool = /^ {10}ip_range: (\S+)$/m.exec(ipam)?.[1] ?? '';
    const gateway = /^ {10}gateway: (\S+)$/m.exec(ipam)?.[1] ?? '';
    const caddy = fieldsOf(
      fieldOf(
        fieldsOf(fieldOf(serviceOf('caddy'), 'networks').lines, 6),
        'proxy',
      ).lines,
      8,
    );
    const address = caddy.get('ipv4_address')?.inline ?? '';
    expect(environmentOf('server').get('ECCLIUM_TRUSTED_PROXIES')).toBe(
      address,
    );
    const net = rangeOf(subnet);
    const others = rangeOf(pool);
    const at = ipv4(address);
    // A range of the documentation (RFC 5737), in no routed network.
    const documentation = rangeOf('192.0.2.0/24');
    expect(net.first).toBeGreaterThanOrEqual(documentation.first);
    expect(net.last).toBeLessThanOrEqual(documentation.last);
    expect(others.first).toBeGreaterThanOrEqual(net.first);
    expect(others.last).toBeLessThanOrEqual(net.last);
    // Not the address of the net, not the gateway, not the
    // broadcast, and outside the range of the other containers.
    expect(at).toBeGreaterThan(net.first + 1);
    expect(at).toBeLessThan(net.last);
    expect(at < others.first || at > others.last).toBe(true);
    // A fixed gateway, the first address, so that Docker does not take
    // one out of the range of the server.
    expect(ipv4(gateway)).toBe(net.first + 1);
    expect(at).not.toBe(ipv4(gateway));
  });

  it('check the health of egress on the port of Squid that the runner uses', () => {
    const port = /^http_port (\d+)$/m.exec(bundle('egress/squid.conf'))?.[1];
    expect(port).toBeDefined();
    expect(environmentOf('runner').get('ECCLIUM_EGRESS_PROXY')).toBe(
      `http://egress:${port ?? ''}`,
    );
    const healthcheck = fieldsOf(
      fieldOf(serviceOf('egress'), 'healthcheck').lines,
      6,
    );
    expect(listOf(healthcheck.get('test')).join(' ')).toContain(
      `'127.0.0.1:${port ?? ''}'`,
    );
  });
});

describe('the mounts of the bundle', () => {
  const mountsOf = (name: string): string[] =>
    listOf(serviceOf(name).get('volumes'));

  it('give server and cli only the secrets and volumes of the server, runner and runner-cli only those of the runner', () => {
    const server = [
      './config:/config:ro',
      './secrets/server:/run/secrets:ro',
      'server-state:/data',
      'server-keys:/keys',
    ];
    const runner = [
      './config:/config:ro',
      './secrets/runner:/run/secrets:ro',
      'runner-state:/data',
      'runner-keys:/keys',
    ];
    expect(mountsOf('server')).toEqual(server);
    expect(mountsOf('runner')).toEqual(runner);
    expect(mountsOf('runner-cli')).toEqual(runner);
    // Writable only for ecclium token, which replaces the file of the
    // bearer tokens in the folder.
    expect(mountsOf('cli')).toEqual(
      server.map((mount) =>
        mount.replace(/^(\.\/secrets\/server:.*):ro$/, '$1'),
      ),
    );
    for (const name of services.keys()) {
      const mounts = mountsOf(name).join('\n');
      if (!['server', 'cli', 'fix-perms'].includes(name)) {
        expect(mounts, name).not.toMatch(/secrets\/server|server-(state|keys)/);
      }
      if (!['runner', 'runner-cli', 'fix-perms'].includes(name)) {
        expect(mounts, name).not.toMatch(/secrets\/runner|runner-(state|keys)/);
      }
    }
  });

  it('bind files of the host read-only, except for ecclium token and fix-perms', () => {
    for (const name of services.keys()) {
      for (const mount of mountsOf(name)) {
        if (!mount.startsWith('./')) continue;
        if (
          name === 'fix-perms' ||
          name === 'init' ||
          mount.startsWith('./secrets/server:/run/')
        ) {
          continue;
        }
        expect(mount, name).toMatch(/:ro$/);
      }
    }
    // ecclium init writes the files of the bundle into its folder.
    expect(mountsOf('init')).toEqual(['.:/bundle']);
    expect(serviceOf('init').get('working_dir')?.inline).toBe('/bundle');
    expect(mountsOf('egress')).toEqual([
      './egress/squid.conf:/etc/squid/squid.conf:ro',
      './egress/targets.conf:/etc/squid/ecclium-targets.conf:ro',
    ]);
    expect(mountsOf('caddy')).toEqual([
      './Caddyfile:/etc/caddy/Caddyfile:ro',
      'caddy-data:/data',
    ]);
  });

  it('hand to fix-perms the folders and volumes its script names, and nothing else', () => {
    const script = bundle('fix-perms.mjs');
    const constant = (name: string): string =>
      new RegExp(`^const ${name} = (.*);$`, 'm').exec(script)?.[1] ?? '';
    const volumes = [...constant('volumes').matchAll(/'([a-z-]+)'/g)].map(
      ([, name = '']) => name,
    );
    const secretFolders = [
      ...constant('secretFolders').matchAll(/'([a-z]+)'/g),
    ].map(([, name = '']) => name);
    expect(constant('user')).toBe('65532');
    expect(read('deploy/images/Dockerfile')).toMatch(/^USER 65532:65532$/m);
    expect(constant('mounts')).toBe("'/v'");
    expect([...fieldsOf(fieldOf(top, 'volumes').lines, 2).keys()]).toEqual([
      ...volumes,
      'caddy-data',
    ]);
    expect(secretFolders).toEqual(['server', 'runner']);
    expect(mountsOf('fix-perms')).toEqual([
      './fix-perms.mjs:/fix-perms/fix-perms.mjs:ro',
      './config:/v/config',
      './secrets:/v/secrets',
      ...volumes.map((volume) => `${volume}:/v/${volume}`),
    ]);
  });

  it('put every path of server and runner into one of their mounts, what they write into a volume', () => {
    for (const name of ['server', 'runner']) {
      const targets = mountsOf(name).map((mount) => {
        const [, target = '', mode] = mount.split(':');
        return { target, writable: mode !== 'ro' };
      });
      for (const [variable, value] of environmentOf(name)) {
        if (!value.startsWith('/')) continue;
        const target = targets.find(
          ({ target: path }) => value === path || value.startsWith(`${path}/`),
        );
        expect(target, `${name} ${variable}`).toBeDefined();
        const writes = ['ECCLIUM_STATE_DIR', 'ECCLIUM_KEYS_DIR'].includes(
          variable,
        );
        if (writes) expect(target?.writable, variable).toBe(true);
      }
    }
  });
});

describe('the variables of the bundle', () => {
  const contract = new Map(
    [
      ...section(runnerPage, '### Variablen').matchAll(
        /^\| `(ECCLIUM_\w+)` +\| `([^`]+)` +\|$/gm,
      ),
    ].map(([, name = '', value = '']) => [name, value]),
  );

  it('give the runner each variable of the contract it sets with the value of the contract', () => {
    expect(contract.size).toBe(15);
    const runner = environmentOf('runner');
    for (const [name, value] of runner) {
      expect(contract.get(name), name).toBe(value);
    }
    // Only for what the bundle does not set up: a change of the key of the
    // pseudonyms, a ping and notices in a file.
    expect([...contract.keys()].filter((name) => !runner.has(name))).toEqual([
      'ECCLIUM_PSEUDONYM_KEY_PREVIOUS_FILE',
      'ECCLIUM_RUNNER_PING_URL_FILE',
      'ECCLIUM_NOTIFY_FILE',
    ]);
  });

  it('give the commands the environment of their daemon, from the same file', () => {
    expect(environmentOf('runner-cli')).toEqual(environmentOf('runner'));
    expect(environmentOf('cli')).toEqual(
      aliasOf(fieldOf(serviceOf('cli'), 'environment').inline),
    );
    for (const [name, value] of environmentOf('cli')) {
      expect(environmentOf('server').get(name), name).toBe(value);
    }
    const files = Object.fromEntries(
      [...services.keys()]
        .filter((name) => serviceOf(name).has('env_file'))
        .map((name) => [name, listOf(serviceOf(name).get('env_file'))]),
    );
    expect(files).toEqual({
      server: ['server.env'],
      runner: ['runner.env'],
      cli: ['server.env'],
      'runner-cli': ['runner.env'],
    });
  });

  it('names only variables the table knows', () => {
    const texts = [
      compose,
      bundle('server.env.example'),
      bundle('runner.env.example'),
      bundle('.env.example'),
      bundle('Caddyfile.example'),
      bundle('policy.example.yaml'),
    ].join('\n');
    const names = texts.match(/ECCLIUM_[A-Z0-9_]*[A-Z0-9]/g) ?? [];
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) expect(variableNames).toContain(name);
  });

  it('gives no secret a value, and keeps the strict check of the files with secrets', () => {
    const given = [
      ...environmentOf('server').keys(),
      ...environmentOf('runner').keys(),
      ...serverSettings.keys(),
      ...runnerSettings.keys(),
    ];
    for (const name of given) {
      expect(
        variables.find((variable) => variable.name === name)?.secret,
        name,
      ).toBe(false);
    }
    expect(given).not.toContain('ECCLIUM_SECRET_FILE_CHECK');
  });

  it('leaves in server.env and runner.env only what the Compose file does not set', () => {
    for (const name of serverSettings.keys()) {
      expect(environmentOf('server').has(name), name).toBe(false);
    }
    for (const name of runnerSettings.keys()) {
      expect(environmentOf('runner').has(name), name).toBe(false);
    }
    for (const settings of [serverSettings, runnerSettings]) {
      expect(settings.get('ECCLIUM_CHURCHTOOLS_URL')).toBe(
        'https://example.church.tools',
      );
    }
  });

  it('start init without a file of variables, with the name and port of .env', () => {
    const init = serviceOf('init');
    expect(init.has('env_file')).toBe(false);
    expect(init.has('environment')).toBe(false);
    const server = environmentOf('server').get('ECCLIUM_ALLOWED_HOSTS') ?? '';
    const [publicName = '', loopback = ''] = server.split(',');
    expect(listOf(init.get('command'))).toEqual([
      'init',
      '--public-name',
      publicName,
      '--http-port',
      loopback.replace(/^127\.0\.0\.1:/, ''),
    ]);
  });

  it('lets the server take requests for the name of Caddy and on loopback, its metrics only in its own name', () => {
    const server = environmentOf('server');
    expect(interpolated(server.get('ECCLIUM_ALLOWED_HOSTS') ?? '')).toBe(
      `${composeSettings.get('MCP_HOST') ?? ''},127.0.0.1:${composeSettings.get('HTTP_PORT') ?? ''}`,
    );
    expect(server.get('ECCLIUM_HTTP_METRICS_ALLOWED_HOSTS')).toBe(
      `server:${server.get('ECCLIUM_HTTP_METRICS_PORT') ?? ''}`,
    );
  });
});

describe('the files of ecclium init', () => {
  const values: BundleValues = {
    churchtoolsUrl: 'https://example.church.tools',
    timeZone: 'Europe/Zurich',
    toolsets: '',
    oauthIssuer: undefined,
    oauthResource: undefined,
    inquiriesTo: 'Sekretariat der Gemeinde',
    provider: {
      vendor: 'example',
      model: 'model-1',
      hostingCountry: 'CH',
      endpoint: 'https://api.example.org/v1/chat/completions',
      structuredOutput: false,
      transferBasis: undefined,
    },
  };

  it('set the variables of the examples of server.env and runner.env', () => {
    expect(assignmentsOf(serverEnvText(values))).toEqual([...serverSettings]);
    expect(assignmentsOf(runnerEnvText(values))).toEqual([...runnerSettings]);
    for (const text of [runnerEnvText(values), bundle('runner.env.example')]) {
      expect(text).toContain('\n# ECCLIUM_EGRESS_ALLOW_LAN=');
    }
  });

  it('check the answers with the variables the Compose file gives server and runner', () => {
    // The final check of init loads the configurations as server and runner
    // will; it must see what the Compose file sets in their containers.
    const server = Object.fromEntries(
      [...environmentOf('server')].map(([name, value]) => [
        name,
        interpolated(value),
      ]),
    );
    expect(
      serverVariables(
        containerMounts,
        composeSettings.get('MCP_HOST') ?? '',
        composeSettings.get('HTTP_PORT') ?? '',
      ),
    ).toEqual(server);
    expect(runnerVariables(containerMounts)).toEqual(
      Object.fromEntries(environmentOf('runner')),
    );
  });
});

describe('the variables of .env', () => {
  it('are the ones the Compose file names, with its defaults', () => {
    const used = new Map(
      [...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)(?::([?+-])([^}]*))?\}/g)].map(
        ([, name = '', kind, fallback]) => [
          name,
          // Without a digest the bundle takes the images built locally.
          name.endsWith('_DIGEST') ? '' : kind === '-' ? fallback : undefined,
        ],
      ),
    );
    expect([...used.keys()].sort()).toEqual([...composeSettings.keys()].sort());
    for (const [name, fallback] of used) {
      if (fallback !== undefined) {
        expect(composeSettings.get(name), name).toBe(fallback);
      }
    }
    expect(composeSettings.get('MCP_HOST')).toBe('mcp.example.org');
    expect(composeSettings.get('PUBLIC_ADDRESS')).toBe('127.0.0.1');
  });
});

describe('the Caddyfile', () => {
  const caddyfile = bundle('Caddyfile.example');
  const directives = caddyfile
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  it('passes on only the path of MCP, the health and the metadata of the OAuth mode', () => {
    const matchers = directives.filter((line) => line.startsWith('@'));
    expect(matchers).toEqual([
      `@ecclium path ${[
        mcpPath,
        healthPath,
        resourceMetadataPath,
        `${resourceMetadataPath}${mcpPath}`,
      ].join(' ')}`,
    ]);
    // The comments name them, the directives never.
    const text = directives.join('\n');
    expect(text).not.toContain(readyPath);
    expect(text).not.toMatch(/\/metrics|9464/);
    expect(directives).toContain('handle @ecclium {');
    expect(directives).toContain('respond 404');
    expect(
      directives.filter((line) => line.startsWith('reverse_proxy')),
    ).toEqual([
      `reverse_proxy server:${environmentOf('server').get('ECCLIUM_HTTP_PORT') ?? ''}`,
    ]);
  });

  it('serves the name of MCP_HOST, which Compose gives it, without an admin endpoint', () => {
    expect(directives).toContain('{$MCP_HOST} {');
    expect(environmentOf('caddy')).toEqual(
      new Map([['MCP_HOST', '${MCP_HOST:?MCP_HOST fehlt in .env}']]),
    );
    expect(directives.slice(0, 3)).toEqual([
      '{',
      'admin off',
      'skip_install_trust',
    ]);
  });
});

describe('policy.example.yaml', () => {
  it('is a valid policy.v1 for a server that writes and for the runner', () => {
    const base = mkdtempSync(join(tmpdir(), 'ecclium-selfhost-policy-'));
    try {
      const path = join(base, 'policy.yaml');
      writeFileSync(path, bundle('policy.example.yaml'), { mode: 0o644 });
      chmodSync(path, 0o644);
      const policy = readPolicyFile(path);
      expect(policy).toMatchObject({ ok: true });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('the configurations the bundle gives', () => {
  const bases: string[] = [];
  afterAll(() => {
    for (const base of bases) rmSync(base, { recursive: true, force: true });
  });

  const hex = (seed: string): string =>
    `${createHash('sha256').update(seed).digest('hex')}\n`;

  /**
   * A folder of the test that stands for / in the container, with folders
   * and files of the user in it as fix-perms leaves them.
   */
  const container = () => {
    const base = mkdtempSync(join(tmpdir(), 'ecclium-selfhost-'));
    bases.push(base);
    const at = (path: string): string => `${base}${path}`;
    const folder = (path: string, mode: number): void => {
      mkdirSync(at(path), { recursive: true, mode });
      chmodSync(at(path), mode);
    };
    const file = (path: string, text: string, mode = 0o600): void => {
      writeFileSync(at(path), text, { mode });
      chmodSync(at(path), mode);
    };
    return { at, folder, file };
  };

  /** The variables of a service with the ones of its file for env_file. */
  const environmentFor = (
    name: string,
    settings: ReadonlyMap<string, string>,
    at: (path: string) => string,
  ): Record<string, string> => {
    const environment: Record<string, string> = Object.fromEntries(settings);
    for (const [variable, raw] of environmentOf(name)) {
      const value = interpolated(raw);
      environment[variable] = value.startsWith('/') ? at(value) : value;
    }
    return environment;
  };

  const server = (): Record<string, string> => {
    const { at, folder, file } = container();
    const value = (name: string): string =>
      environmentOf('server').get(name) ?? '';
    folder('/config', 0o755);
    folder(value('ECCLIUM_KILL_SWITCH_DIR'), 0o755);
    file(value('ECCLIUM_POLICY_FILE'), bundle('policy.example.yaml'), 0o644);
    folder(dirname(value('ECCLIUM_CHURCHTOOLS_TOKEN_FILE')), 0o700);
    file(
      value('ECCLIUM_CHURCHTOOLS_TOKEN_FILE'),
      `${makeCanary('token').value}\n`,
    );
    file(value('ECCLIUM_MARKER_KEY_FILE'), hex('selfhost-server-marker'));
    folder(value('ECCLIUM_STATE_DIR'), 0o700);
    folder(value('ECCLIUM_KEYS_DIR'), 0o700);
    return environmentFor('server', serverSettings, at);
  };

  const runner = (): Record<string, string> => {
    const { at, folder, file } = container();
    const value = (name: string): string =>
      environmentOf('runner').get(name) ?? '';
    const secrets = value('ECCLIUM_RUNNER_TOKENS_DIR');
    folder('/config', 0o755);
    folder(value('ECCLIUM_KILL_SWITCH_DIR'), 0o755);
    folder(value('ECCLIUM_ROUTINES_DIR'), 0o755);
    file(value('ECCLIUM_POLICY_FILE'), bundle('policy.example.yaml'), 0o644);
    file(
      value('ECCLIUM_PROVIDERS_FILE'),
      [
        'schema: providers.v1',
        'providers:',
        '  - alias: default',
        '    vendor: example',
        '    model: example-model-1',
        '    hostingCountry: CH',
        '    endpoint: https://model.example.org/v1/chat/completions',
        '    structuredOutput: true',
        `    apiKeyFile: ${at(`${secrets}/model_api_key`)}`,
        '',
      ].join('\n'),
      0o644,
    );
    folder(secrets, 0o700);
    file(`${secrets}/ct_token_runner`, `${makeCanary('token').value}\n`);
    file(`${secrets}/model_api_key`, 'platzhalter-schluessel-ohne-wert\n');
    file(value('ECCLIUM_PSEUDONYM_KEY_FILE'), hex('selfhost-pseudonyms'));
    file(value('ECCLIUM_MARKER_KEY_FILE'), hex('selfhost-runner-marker'));
    folder(value('ECCLIUM_STATE_DIR'), 0o700);
    folder(value('ECCLIUM_KEYS_DIR'), 0o700);
    return environmentFor('runner', runnerSettings, at);
  };

  // Every start that writes warns that it does (ADR 0029).
  it.each([
    ['reads only', {}, []],
    ['writes', { ECCLIUM_READ_ONLY: 'false' }, ['writes_enabled']],
  ] as const)(
    'loads as a configuration of the server over HTTP when it %s',
    (_, extra, warnings) => {
      const result = loadConfig({
        environment: { ...server(), ...extra },
        transport: 'http',
        execArgv: [],
      });
      expect(result.report.problems).toEqual([]);
      expect(result.report.warnings).toEqual(warnings);
      expect(result.ok).toBe(true);
    },
  );

  it('loads as a configuration of the runner that writes to the wiki', () => {
    const environment = runner();
    expect(environment['ECCLIUM_READ_ONLY']).toBe('false');
    const result = loadConfig({
      environment,
      transport: 'runner',
      execArgv: [],
    });
    expect(result.report.problems).toEqual([]);
    expect(result.report.warnings).toEqual(['runner_writes_enabled']);
    expect(result.ok).toBe(true);
  });
});
