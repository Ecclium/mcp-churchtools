import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { ClientAnswer } from '../../scripts/selfhost/client.mts';
import {
  auditLinesOf,
  bindingsOf,
  type DoctorSeen,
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
  type ProxyAnswers,
  type Reach,
  type RunnerSeen,
  tunnelsOf,
  versionLabel,
} from '../../scripts/selfhost/verdict.mts';

// The verdicts of the check of the bundle for self-hosting behind its
// proxy (ADR 0078), each with a case that must fail. The check itself
// needs Docker and runs in the image jobs of CI.

const sha = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

describe('judgeContext', () => {
  const files = new Map([
    ['Dockerfile', sha('FROM x')],
    ['package.json', sha('{}')],
  ]);
  const sums = [...files].map(([name, sum]) => `${sum}  ${name}\n`).join('');

  it('accepts a copy that fits SHA256SUMS', () => {
    expect(judgeContext(sums, files)).toEqual([]);
  });

  it.each([
    ['an empty list', '', files, 'SHA256SUMS ist leer.'],
    [
      'a line of another form',
      `${sums}nonsense\n`,
      files,
      'Zeile 3 von SHA256SUMS',
    ],
    [
      'a path with a folder',
      `${sums}${sha('x')}  ../x\n`,
      files,
      'Zeile 3 von SHA256SUMS',
    ],
    [
      'a changed file',
      sums,
      new Map([...files, ['package.json', sha('{"x":1}')]]),
      'package.json hat eine andere Prüfsumme',
    ],
    [
      'a missing file',
      sums,
      new Map([['Dockerfile', sha('FROM x')]]),
      'package.json fehlt in image/.',
    ],
    [
      'a file the list does not name',
      sums,
      new Map([...files, ['extra.tgz', sha('x')]]),
      'extra.tgz steht nicht in SHA256SUMS.',
    ],
    [
      'no Dockerfile',
      `${sha('{}')}  package.json\n`,
      new Map([['package.json', sha('{}')]]),
      'SHA256SUMS nennt kein Dockerfile.',
    ],
    [
      'a name twice',
      `${sums}${sha('{}')}  package.json\n`,
      files,
      'SHA256SUMS nennt package.json zweimal.',
    ],
  ])('reports %s', (_case, list, actual, message) => {
    expect(judgeContext(list, actual).join(' ')).toContain(message);
  });
});

describe('judgeBuiltImage', () => {
  const image = (
    labels: Record<string, string>,
    config: Record<string, unknown> = {},
  ): unknown => ({
    Id: 'sha256:1',
    Config: {
      User: '65532:65532',
      Entrypoint: ['/nodejs/bin/node', '/app/bin.js'],
      Cmd: ['serve-http'],
      Healthcheck: { Test: ['CMD', '/nodejs/bin/node', 'health'] },
      Env: ['PATH=/usr/bin'],
      Labels: labels,
      ...config,
    },
  });
  const title = { 'org.opencontainers.image.title': 'Server' };

  it('accepts the same image without the label of the version', () => {
    expect(
      judgeBuiltImage(
        'server',
        image({ ...title, [versionLabel]: '0.1.0' }),
        image(title),
      ),
    ).toEqual([]);
  });

  it('accepts the labels Compose adds', () => {
    expect(
      judgeBuiltImage(
        'server',
        image(title),
        image({ ...title, 'com.docker.compose.image.builder': 'classic' }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['another user', image(title, { User: '0' }), 'user weicht'],
    [
      'another entrypoint',
      image(title, { Entrypoint: ['/bin/sh'] }),
      'entrypoint weicht',
    ],
    ['another command', image(title, { Cmd: ['runner'] }), 'cmd weicht'],
    [
      'no healthcheck',
      image(title, { Healthcheck: undefined }),
      'healthcheck weicht',
    ],
    ['another environment', image(title, { Env: [] }), 'env weicht'],
    [
      'another label',
      image({ 'org.opencontainers.image.title': 'Runner' }),
      'Label org.opencontainers.image.title weicht',
    ],
    [
      'a missing label',
      image({ 'com.docker.compose.image.builder': 'classic' }),
      'Label org.opencontainers.image.title weicht',
    ],
    [
      'a label beside those of Compose',
      image({ ...title, 'com.docker.composer': 'x' }),
      'Label com.docker.composer weicht',
    ],
  ])('reports %s', (_case, local, message) => {
    expect(judgeBuiltImage('server', image(title), local).join(' ')).toContain(
      message,
    );
  });

  it('reports a missing image', () => {
    expect(judgeBuiltImage('server', undefined, image(title))).toEqual([
      'server: Das Image aus image:build fehlt.',
    ]);
    expect(judgeBuiltImage('server', image(title), undefined)).toEqual([
      'server: Compose hat kein Image gebaut.',
    ]);
  });
});

describe('judgePorts', () => {
  const expected = {
    server: { '8765/tcp': ['127.0.0.1:8765'] },
    caddy: { '443/tcp': ['127.0.0.1:443'] },
    runner: {},
  };

  it('reads the ports from docker inspect', () => {
    expect(
      bindingsOf({
        HostConfig: {
          PortBindings: {
            '443/tcp': [{ HostIp: '127.0.0.1', HostPort: '443' }],
          },
        },
      }),
    ).toEqual({ '443/tcp': ['127.0.0.1:443'] });
    expect(bindingsOf({ HostConfig: { PortBindings: {} } })).toEqual({});
    expect(bindingsOf(undefined)).toEqual({});
  });

  it('accepts the server and Caddy on 127.0.0.1 only', () => {
    expect(judgePorts(expected, expected)).toEqual([]);
  });

  it.each([
    [
      'Caddy on every address',
      { ...expected, caddy: { '443/tcp': [':443'] } },
      'Der Dienst caddy veröffentlicht «443/tcp an :443»',
    ],
    [
      'a port of the runner',
      { ...expected, runner: { '9464/tcp': ['127.0.0.1:9464'] } },
      'Der Dienst runner veröffentlicht «9464/tcp an 127.0.0.1:9464» statt «nichts»',
    ],
    [
      'a port of a service that may publish none',
      { ...expected, egress: { '3128/tcp': ['127.0.0.1:3128'] } },
      'Der Dienst egress veröffentlicht',
    ],
    [
      'a missing service',
      { server: expected.server, runner: {} },
      'Der Dienst caddy läuft nicht.',
    ],
  ])('reports %s', (_case, actual, message) => {
    expect(judgePorts(actual, expected).join(' ')).toContain(message);
  });
});

describe('judgeProxyAnswers', () => {
  const server = (status: number, extra: Partial<ClientAnswer> = {}) =>
    ({ status, via: '1.1 Caddy', tools: -1, ...extra }) satisfies ClientAnswer;
  const caddy = (status: number) =>
    ({ status, server: 'Caddy', tools: -1 }) satisfies ClientAnswer;
  const good: ProxyAnswers = {
    healthz: server(200),
    inside: { '/readyz': caddy(404), '/metrics': caddy(404), '/': caddy(404) },
    metadata: { '/.well-known/oauth-protected-resource': server(404) },
    withoutToken: server(401, { wwwAuthenticate: 'Bearer realm="ecclium"' }),
    wrongToken: server(401),
    initialize: server(200),
    toolsList: server(200, { tools: 1 }),
  };

  it('accepts what the bundle promises', () => {
    expect(judgeProxyAnswers(good)).toEqual([]);
  });

  it.each([
    [
      '/healthz answered by Caddy',
      { ...good, healthz: caddy(200) },
      '/healthz über Caddy: 200 von Caddy',
    ],
    [
      '/readyz passed on to the server',
      { ...good, inside: { ...good.inside, '/readyz': server(200) } },
      '/readyz über Caddy: 200 vom Server, erwartet 404 von Caddy.',
    ],
    [
      '/metrics passed on with a 404 of the server',
      { ...good, inside: { ...good.inside, '/metrics': server(404) } },
      '/metrics über Caddy: 404 vom Server',
    ],
    [
      'metadata that never reach the server',
      {
        ...good,
        metadata: { '/.well-known/oauth-protected-resource': caddy(404) },
      },
      'erwartet eine Antwort des Servers',
    ],
    [
      'no answer at all',
      { ...good, healthz: { status: 0, error: 'ECONNREFUSED', tools: -1 } },
      'keine Antwort (ECONNREFUSED)',
    ],
    [
      'initialize without a token admitted',
      { ...good, withoutToken: server(200) },
      'initialize ohne Token: 200 vom Server',
    ],
    [
      'no WWW-Authenticate',
      { ...good, withoutToken: server(401) },
      'WWW-Authenticate',
    ],
    [
      'a wrong token admitted',
      { ...good, wrongToken: server(200) },
      'initialize mit falschem Token',
    ],
    [
      'the token refused',
      { ...good, initialize: server(401) },
      'initialize mit Token: 401',
    ],
    [
      'no tools',
      { ...good, toolsList: server(200, { tools: 0 }) },
      'tools/list mit Token',
    ],
  ])('reports %s', (_case, answers, message) => {
    expect(judgeProxyAnswers(answers).join(' ')).toContain(message);
  });
});

describe('judgeForgedFlood', () => {
  const flood = [...Array<number>(9).fill(401), ...Array<number>(15).fill(429)];

  it('accepts a 429 for the host and a 401 for another client', () => {
    expect(judgeForgedFlood(flood, 401)).toEqual([]);
  });

  it('accepts a window that starts anew during the flood', () => {
    expect(judgeForgedFlood([401, 429, 401, 401], 401)).toEqual([]);
  });

  it.each([
    [
      'no 429, as when the server believes the forged address',
      Array<number>(24).fill(401),
      401,
      'endeten ohne 429',
    ],
    ['another answer', [...flood, 500], 401, 'Unerwartete Antworten: 500.'],
    [
      'another client held back as well',
      flood,
      429,
      'Ein Client mit anderer Adresse bekam 429',
    ],
  ])('reports %s', (_case, statuses, other, message) => {
    expect(judgeForgedFlood(statuses, other).join(' ')).toContain(message);
  });
});

describe('judgeReach', () => {
  const none = { status: 0, error: 'ENOTFOUND', tools: -1 } as const;
  const ok = { status: 200, tools: -1 } as const;
  const good: Reach = {
    metricsFromFrontend: ok,
    fromEdge: { 'http://server:8765/healthz': none },
    metricsFromHost: { status: 0, error: 'ECONNREFUSED', tools: -1 },
    healthzFromHost: ok,
    gatewayFromProxy: { status: 0, error: 'TIMEOUT', tools: -1 },
  };

  it('accepts the networks of the bundle', () => {
    expect(judgeReach(good)).toEqual([]);
    for (const error of ['EHOSTUNREACH', 'ENETUNREACH']) {
      expect(
        judgeReach({
          ...good,
          gatewayFromProxy: { status: 0, error, tools: -1 },
        }),
      ).toEqual([]);
    }
  });

  it.each([
    [
      'no metrics in frontend',
      { ...good, metricsFromFrontend: none },
      'Die Metriken antworten im Netz frontend nicht',
    ],
    [
      'the server reached from edge',
      { ...good, fromEdge: { 'http://server:8765/healthz': ok } },
      'Aus dem Netz edge antwortet http://server:8765/healthz',
    ],
    [
      'metrics on the host',
      { ...good, metricsFromHost: ok },
      'Die Metriken antworten auf dem Rechner',
    ],
    [
      'no server on its port',
      { ...good, healthzFromHost: none },
      'Der Server antwortet auf seinem Port',
    ],
    // A refused connection or one that SSH answers is the Docker host
    // there, as in the network proxy without the mode isolated.
    [
      'the Docker host refusing at the gateway of proxy',
      {
        ...good,
        gatewayFromProxy: { status: 0, error: 'ECONNREFUSED', tools: -1 },
      },
      'Aus dem Netz proxy antwortet der Docker-Host am Gateway',
    ],
    [
      'SSH at the gateway of proxy',
      {
        ...good,
        gatewayFromProxy: {
          status: 0,
          error: 'HPE_INVALID_CONSTANT',
          tools: -1,
        },
      },
      'Aus dem Netz proxy antwortet der Docker-Host am Gateway',
    ],
  ])('reports %s', (_case, reach, message) => {
    expect(judgeReach(reach).join(' ')).toContain(message);
  });
});

describe('the audit', () => {
  it('takes a second run of fix-perms only when it says it changed nothing', () => {
    expect(
      judgeHandOverRepeat(
        'fix-perms: Alles war schon übergeben, nichts geändert.\n',
      ),
    ).toEqual([]);
    // As fix-perms counted before: what it touched, not what it changed.
    expect(
      judgeHandOverRepeat(
        'fix-perms: 9 Dateien und 4 Ordner übergeben, dazu 4 Volumes.\n',
      ),
    ).toEqual([
      'Ein zweiter Lauf von fix-perms meldete nicht, dass er nichts änderte: fix-perms: 9 Dateien und 4 Ordner übergeben, dazu 4 Volumes.',
    ]);
  });

  it('reads the lines from audit verify', () => {
    expect(auditLinesOf('  Ganze Zeilen geprüft: 10\n')).toBe(10);
    expect(auditLinesOf("  Ganze Zeilen geprüft: 1'234\n")).toBe(1234);
    expect(auditLinesOf('Keine Audit-Dateien.')).toBeUndefined();
  });

  it('accepts lines that survive and grow', () => {
    expect(judgeAudit(10, 10, 11)).toEqual([]);
  });

  it.each([
    [undefined, 10, 11, 'Vor dem Neuaufbau'],
    [0, 0, 1, 'Vor dem Neuaufbau'],
    [
      10,
      3,
      4,
      'Nach dem Neuaufbau fehlen Zeilen des Audits: vorher 10, nachher 3.',
    ],
    [10, undefined, 11, 'Nach dem Neuaufbau fehlen'],
    [10, 10, 10, 'kam keine Zeile'],
    [10, 10, undefined, 'kam keine Zeile'],
  ])('reports %s, %s, %s', (before, recreated, after, message) => {
    expect(judgeAudit(before, recreated, after).join(' ')).toContain(message);
  });
});

describe('the runner', () => {
  const log = [
    'egress-1  | 1796506365.102      3 192.0.2.3 TCP_TUNNEL/200 4512 CONNECT churchtools.e2e.test 443 192.0.2.5',
    'egress-1  | 1796506366.102      5 192.0.2.3 TCP_TUNNEL/200 1024 CONNECT model.e2e.test 443 192.0.2.6',
    'egress-1  | 1796506367.000      0 192.0.2.3 TCP_TUNNEL/503 0 CONNECT decoy.e2e.test 443 -',
    'egress-1  | 1796506368.000      0 127.0.0.1 NONE_NONE/000 0 - - - -',
  ].join('\n');
  const targets = ['churchtools.e2e.test:443', 'model.e2e.test:443'];
  const good: RunnerSeen = {
    healthy: true,
    runOnce: [0],
    pageLists: 1,
    modelCalls: 1,
    drafts: 1,
    tunnels: tunnelsOf(log),
    targets,
  };

  it('reads the tunnels Squid let through', () => {
    expect([...tunnelsOf(log)]).toEqual(targets);
  });

  it('accepts a run through Squid with a draft', () => {
    expect(judgeRunner(good)).toEqual([]);
    expect(judgeRunner({ ...good, runOnce: [75, 0] })).toEqual([]);
  });

  it.each([
    ['a daemon that is not healthy', { healthy: false }, 'nicht gesund'],
    [
      'a failed run',
      { runOnce: [75, 75, 69] },
      'endete mit 75, dann 75, dann 69',
    ],
    ['no read of the wiki', { pageLists: 0 }, 'las die Seiten des Wikis nie'],
    ['no question to the model', { modelCalls: 0 }, 'fragte das Modell nie'],
    ['no draft', { drafts: 0 }, 'keine Datei'],
    [
      'a way around Squid',
      { tunnels: tunnelsOf(log.split('\n')[0] ?? '') },
      'Squid liess keinen Tunnel zu model.e2e.test:443 durch.',
    ],
  ])('reports %s', (_case, change, message) => {
    expect(judgeRunner({ ...good, ...change }).join(' ')).toContain(message);
  });
});

describe('ecclium doctor', () => {
  const server = [
    'Prüfung des Servers über HTTP',
    'Konto des Servers, Rechte gelesen mit ‹ct_whoami› mit dem Token des Servers und vermerkt im Audit:',
    '  Rechte: keine, die seine Tools nicht brauchen.',
    'Bearer-Tokens aus der Datei von ‹ECCLIUM_HTTP_TOKENS_FILE›, je Name:',
    '  Token ‹selfhost-check›: kein Befund (gilt bis und mit 04.06.2027, zuletzt benutzt am 06.12.2026).',
    'Anmeldedienst: keiner, weil ‹ECCLIUM_OAUTH_ISSUER› nicht gesetzt ist. Clients melden sich nur mit Bearer-Tokens an.',
    'Uhr: Die lokale Uhr stimmt mit der Uhr von ChurchTools überein, auf etwa 1 Sekunde genau.',
    'Alter des Images: 0 Tage, Kontext vom 06.12.2026.',
    'Ergebnis: kein Befund zum Server.',
  ];
  const runner = [
    'Prüfung des Runners',
    'Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
    'Alter des Images: 1 Tag, Kontext vom 06.12.2026.',
    'Ergebnis: kein Befund zum Runner. Die Befunde zur Richtlinie zählen nicht für den Exit-Code, weil sie oft gewollt sind.',
  ];
  const good: DoctorSeen = {
    server: { status: 0, stdout: `${server.join('\n')}\n` },
    runner: { status: 0, stdout: `${runner.join('\n')}\n` },
    imageDay: '2026-12-06',
    tokenName: 'selfhost-check',
    auditBefore: 7,
    auditAfter: 8,
  };
  const without = (lines: readonly string[], start: string): string =>
    lines.filter((line) => !line.startsWith(start)).join('\n');
  const replaced = (
    lines: readonly string[],
    start: string,
    line: string,
  ): string =>
    lines.map((item) => (item.startsWith(start) ? line : item)).join('\n');

  it('accepts both reports without a finding and one more line of audit', () => {
    expect(judgeDoctor(good)).toEqual([]);
    // A clock a few seconds off is no finding either.
    expect(
      judgeDoctor({
        ...good,
        server: {
          status: 0,
          stdout: replaced(
            server,
            'Uhr:',
            'Uhr: Die lokale Uhr geht gegenüber ChurchTools etwa 3 Sekunden vor, auf etwa 1 Sekunde genau.',
          ),
        },
      }),
    ).toEqual([]);
  });

  it('reports a server that ends with 65 and every line it misses', () => {
    expect(
      judgeDoctor({
        ...good,
        server: {
          status: 65,
          stdout: replaced(
            server,
            '  Rechte:',
            '  Befund: Rechte, die seine Tools nicht brauchen: Wiki ‹view›.',
          ),
        },
      }),
    ).toEqual([
      'cli doctor --http endete mit 65 statt 0: Befund: Rechte, die seine Tools nicht brauchen: Wiki ‹view›.',
      'Der Bericht von cli doctor --http nennt nicht die Rechte des Kontos des Servers ohne Befund.',
    ]);
  });

  it.each<[string, Partial<DoctorSeen>, string]>([
    [
      'a runner that ends with 65',
      {
        runner: {
          status: 65,
          stdout: replaced(
            runner,
            'Uhr:',
            'Befund: Die lokale Uhr weicht mehr als 60 Sekunden von der Uhr von ChurchTools ab.',
          ),
        },
      },
      'runner-cli doctor --runner endete mit 65 statt 0: Befund: Die lokale Uhr weicht mehr als 60 Sekunden',
    ],
    [
      'a server that was stopped',
      { server: { status: null, stdout: '' } },
      'cli doctor --http endete mit null statt 0.',
    ],
    [
      'a runner without its clock',
      { runner: { status: 0, stdout: without(runner, 'Uhr:') } },
      'Der Bericht von runner-cli doctor --runner nennt nicht die gemessene Uhr',
    ],
    [
      'a runner without the age of the image',
      { runner: { status: 0, stdout: without(runner, 'Alter des Images') } },
      'Der Bericht von runner-cli doctor --runner nennt nicht das Alter des Images',
    ],
    [
      'a server report that does not end with its result',
      { server: { status: 0, stdout: without(server, 'Ergebnis') } },
      'cli doctor --http endet mit «Alter des Images: 0 Tage, Kontext vom 06.12.2026.» statt ohne Befund.',
    ],
    [
      'two more lines in the audit',
      { auditAfter: 9 },
      'vor doctor 7 und danach 9 Zeilen, erwartet ist eine mehr',
    ],
    [
      'an image without its day',
      {
        runner: {
          status: 0,
          stdout: replaced(
            runner,
            'Alter des Images',
            'Alter des Images: nicht geprüft, weil die Datei mit dem Tag des Images fehlt, nicht dem Benutzer root gehört, von anderen beschrieben werden darf oder keinen Tag enthält.',
          ),
        },
      },
      'runner-cli doctor --runner nennt nicht das Alter des Images mit dem Tag 2026-12-06',
    ],
    [
      'an image of another day',
      { imageDay: '2026-12-05' },
      'cli doctor --http nennt nicht das Alter des Images mit dem Tag 2026-12-05',
    ],
    [
      'a clock that was not measured',
      {
        server: {
          status: 0,
          stdout: replaced(
            server,
            'Uhr:',
            'Uhr: nicht geprüft, weil keine Antwort von ChurchTools vorliegt.',
          ),
        },
      },
      'nennt nicht die gemessene Uhr',
    ],
    [
      'a token without its last use',
      {
        server: {
          status: 0,
          stdout: replaced(
            server,
            '  Token',
            '  Token ‹selfhost-check›: kein Befund (gilt bis und mit 04.06.2027, nie benutzt, erstellt am 06.12.2026).',
          ),
        },
      },
      'das Token ‹selfhost-check› ohne Befund und mit seinem letzten Gebrauch',
    ],
    [
      'a report without the sign-in service',
      { server: { status: 0, stdout: without(server, 'Anmeldedienst') } },
      'nennt nicht den Anmeldedienst',
    ],
    [
      'a report that does not end with its result',
      {
        runner: {
          status: 0,
          stdout: without(runner, 'Ergebnis'),
        },
      },
      'runner-cli doctor --runner endet mit «Alter des Images: 1 Tag, Kontext vom 06.12.2026.» statt ohne Befund.',
    ],
    [
      'no line in the audit',
      { auditAfter: 7 },
      'vor doctor 7 und danach 7 Zeilen, erwartet ist eine mehr',
    ],
    [
      'an audit that did not verify',
      { auditBefore: undefined },
      'vor doctor undefined',
    ],
  ])('reports %s', (_case, change, message) => {
    expect(judgeDoctor({ ...good, ...change }).join(' ')).toContain(message);
  });
});
