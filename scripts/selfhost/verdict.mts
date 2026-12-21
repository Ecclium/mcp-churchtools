/**
 * The verdicts of the check of the bundle for self-hosting behind its
 * proxy (ADR 0078), pure functions that `scripts/selfhost/run.mts` applies
 * to what Docker, Caddy, the containers and the stand-ins report. Tested in
 * tests/scripts/selfhost.test.mts, each with a case that must fail.
 *
 * @packageDocumentation
 */
import { imageConfigOf } from '../image-smoke/verdict.mts';
import type { ClientAnswer } from './client.mts';

/** The label that only `pnpm run image:build` sets, with the version. */
export const versionLabel = 'org.opencontainers.image.version';

/** The prefix of the labels Docker Compose puts on what it builds. */
export const composeLabelPrefix = 'com.docker.compose.';

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};

/**
 * Compares the copy of the context of the images with its SHA256SUMS, as
 * `sha256sum -c` would, and finds files the list does not name.
 *
 * @param sums - The text of SHA256SUMS in the copy.
 * @param actual - The SHA-256 in hex of every other file of the copy, by
 *   name.
 * @returns One line per problem, empty when the copy fits.
 */
export function judgeContext(
  sums: string,
  actual: ReadonlyMap<string, string>,
): string[] {
  const found: string[] = [];
  const listed = new Map<string, string>();
  const lines = sums.split('\n').filter((line) => line !== '');
  lines.forEach((line, index) => {
    const match = /^([0-9a-f]{64}) {2}([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) {
      found.push(
        `Zeile ${String(index + 1)} von SHA256SUMS hat nicht die Form «Prüfsumme  Datei».`,
      );
      return;
    }
    if (listed.has(match[2])) {
      found.push(`SHA256SUMS nennt ${match[2]} zweimal.`);
    }
    listed.set(match[2], match[1]);
  });
  if (lines.length === 0) found.push('SHA256SUMS ist leer.');
  if (lines.length > 0 && !listed.has('Dockerfile')) {
    found.push('SHA256SUMS nennt kein Dockerfile.');
  }
  for (const [name, sum] of listed) {
    const own = actual.get(name);
    if (own === undefined) found.push(`${name} fehlt in image/.`);
    else if (own !== sum) {
      found.push(`${name} hat eine andere Prüfsumme als in SHA256SUMS.`);
    }
  }
  for (const name of actual.keys()) {
    if (!listed.has(name)) found.push(`${name} steht nicht in SHA256SUMS.`);
  }
  return found;
}

const labelsOf = (inspect: unknown): Readonly<Record<string, unknown>> =>
  record(record(record(inspect)['Config'])['Labels']);

/**
 * Compares an image that Docker Compose built from the copy of the context
 * with the one of `pnpm run image:build`: the same user, entrypoint,
 * command, healthcheck, environment and labels. Only the label of the
 * version may differ, since only image:build sets it, and Compose adds
 * labels of its own, such as com.docker.compose.image.builder.
 *
 * @param name - The name of the image, for the messages.
 * @param dev - The output of `docker image inspect` for the image of
 *   image:build, one element, parsed.
 * @param local - The same for the image Compose built.
 * @returns One line per difference.
 */
export function judgeBuiltImage(
  name: string,
  dev: unknown,
  local: unknown,
): string[] {
  if (record(dev)['Id'] === undefined) {
    return [`${name}: Das Image aus image:build fehlt.`];
  }
  if (record(local)['Id'] === undefined) {
    return [`${name}: Compose hat kein Image gebaut.`];
  }
  const found: string[] = [];
  const built = imageConfigOf(dev);
  const composed = imageConfigOf(local);
  for (const field of [
    'user',
    'entrypoint',
    'cmd',
    'healthcheck',
    'env',
  ] as const) {
    if (JSON.stringify(built[field]) !== JSON.stringify(composed[field])) {
      found.push(`${name}: ${field} weicht vom Image aus image:build ab.`);
    }
  }
  const builtLabels = labelsOf(dev);
  const composedLabels = labelsOf(local);
  const keys = new Set([
    ...Object.keys(builtLabels),
    ...Object.keys(composedLabels),
  ]);
  for (const key of [...keys].sort()) {
    if (key === versionLabel) continue;
    if (key.startsWith(composeLabelPrefix) && !(key in builtLabels)) continue;
    if (builtLabels[key] !== composedLabels[key]) {
      found.push(`${name}: Das Label ${key} weicht ab.`);
    }
  }
  return found;
}

/** The published ports of one container: container port to addresses. */
export type Bindings = Readonly<Record<string, readonly string[]>>;

/**
 * The published ports of a container from `docker inspect`, each as
 * `address:port` on the host.
 *
 * @param inspect - One element of that output, parsed.
 * @returns The ports by port of the container, such as `443/tcp`.
 */
export function bindingsOf(inspect: unknown): Bindings {
  const ports = record(record(record(inspect)['HostConfig'])['PortBindings']);
  const result: Record<string, string[]> = {};
  for (const [port, list] of Object.entries(ports)) {
    result[port] = (Array.isArray(list) ? list : []).map((item) => {
      const binding = record(item);
      const text = (value: unknown): string =>
        typeof value === 'string' ? value : '';
      return `${text(binding['HostIp'])}:${text(binding['HostPort'])}`;
    });
  }
  return result;
}

/**
 * Compares the published ports of the services with what the bundle
 * allows: the server and Caddy, each on one address of the host only.
 *
 * @param actual - The ports of each running service.
 * @param expected - The ports each service may publish; a service not
 *   named publishes none.
 * @returns One line per service that publishes otherwise.
 */
export function judgePorts(
  actual: Readonly<Record<string, Bindings>>,
  expected: Readonly<Record<string, Bindings>>,
): string[] {
  const flat = (bindings: Bindings | undefined): string =>
    Object.entries(bindings ?? {})
      .flatMap(([port, list]) => list.map((host) => `${port} an ${host}`))
      .sort()
      .join(', ');
  const found: string[] = [];
  for (const service of Object.keys(expected)) {
    if (!(service in actual)) found.push(`Der Dienst ${service} läuft nicht.`);
  }
  for (const [service, bindings] of Object.entries(actual).sort()) {
    const own = flat(bindings);
    const allowed = flat(expected[service]);
    if (own !== allowed) {
      found.push(
        `Der Dienst ${service} veröffentlicht «${own || 'nichts'}» statt «${allowed || 'nichts'}».`,
      );
    }
  }
  return found;
}

/** What the check asked through Caddy from the host. */
export interface ProxyAnswers {
  readonly healthz: ClientAnswer;
  /** The paths Caddy keeps inside, by path. */
  readonly inside: Readonly<Record<string, ClientAnswer>>;
  /** The metadata of the OAuth mode, by path. */
  readonly metadata: Readonly<Record<string, ClientAnswer>>;
  readonly withoutToken: ClientAnswer;
  readonly wrongToken: ClientAnswer;
  readonly initialize: ClientAnswer;
  readonly toolsList: ClientAnswer;
}

// Caddy passed the request on: it adds Via, and the server names none.
const fromServer = (answer: ClientAnswer): boolean =>
  (answer.via ?? '').includes('Caddy') && answer.server !== 'Caddy';

// Caddy answered itself: its own Server header, no Via.
const fromCaddy = (answer: ClientAnswer): boolean =>
  answer.server === 'Caddy' && answer.via === undefined;

const shown = (answer: ClientAnswer): string =>
  answer.status === 0
    ? `keine Antwort (${answer.error ?? 'unbekannt'})`
    : `${String(answer.status)} ${fromServer(answer) ? 'vom Server' : fromCaddy(answer) ? 'von Caddy' : 'von unbekannt'}`;

/**
 * Judges what came back through Caddy: /healthz and the MCP path reach the
 * server, the metadata of the OAuth mode as well, and every other path
 * ends at Caddy with 404, /readyz and /metrics among them.
 *
 * @param answers - The answers, from the host to the port of Caddy.
 * @returns One line per answer that is not as the bundle promises.
 */
export function judgeProxyAnswers(answers: ProxyAnswers): string[] {
  const found: string[] = [];
  if (answers.healthz.status !== 200 || !fromServer(answers.healthz)) {
    found.push(
      `/healthz über Caddy: ${shown(answers.healthz)}, erwartet 200 vom Server.`,
    );
  }
  for (const [path, answer] of Object.entries(answers.inside)) {
    if (answer.status !== 404 || !fromCaddy(answer)) {
      found.push(
        `${path} über Caddy: ${shown(answer)}, erwartet 404 von Caddy.`,
      );
    }
  }
  for (const [path, answer] of Object.entries(answers.metadata)) {
    if (!fromServer(answer)) {
      found.push(
        `${path} über Caddy: ${shown(answer)}, erwartet eine Antwort des Servers.`,
      );
    }
  }
  const unauthorized = [
    ['ohne Token', answers.withoutToken],
    ['mit falschem Token', answers.wrongToken],
  ] as const;
  for (const [what, answer] of unauthorized) {
    if (answer.status !== 401 || !fromServer(answer)) {
      found.push(
        `initialize ${what}: ${shown(answer)}, erwartet 401 vom Server.`,
      );
    }
  }
  if (!(answers.withoutToken.wwwAuthenticate ?? '').startsWith('Bearer')) {
    found.push(
      'Die Antwort 401 ohne Token nennt kein WWW-Authenticate Bearer.',
    );
  }
  if (answers.initialize.status !== 200 || !fromServer(answers.initialize)) {
    found.push(
      `initialize mit Token: ${shown(answers.initialize)}, erwartet 200 vom Server.`,
    );
  }
  if (answers.toolsList.status !== 200 || answers.toolsList.tools < 1) {
    found.push(
      `tools/list mit Token: ${shown(answers.toolsList)} mit ${String(answers.toolsList.tools)} Tools, erwartet 200 mit Tools.`,
    );
  }
  return found;
}

/**
 * Judges the refused sign-ins with forged X-Forwarded-For: Caddy replaces
 * the header, and the server believes it only from Caddy, so all of them
 * count for the one address of the host and end with 429. A client with
 * another address still gets 401.
 *
 * @param flood - The status of each refused sign-in from the host, in
 *   order, each with another forged address.
 * @param other - The status of a refused sign-in from another address.
 * @returns One line per problem.
 */
export function judgeForgedFlood(
  flood: readonly number[],
  other: number,
): string[] {
  const found: string[] = [];
  const unexpected = flood.filter((status) => status !== 401 && status !== 429);
  if (unexpected.length > 0) {
    found.push(`Unerwartete Antworten: ${unexpected.join(', ')}.`);
  }
  // A window of the limit may end during the flood and start anew, so a
  // 401 after a 429 says nothing; a flood without any 429 does.
  if (!flood.includes(429)) {
    found.push(
      `${String(flood.length)} Fehlversuche mit gefälschtem X-Forwarded-For endeten ohne 429: Der Server glaubt die Angabe des Clients.`,
    );
  }
  if (other !== 401) {
    found.push(
      `Ein Client mit anderer Adresse bekam ${String(other)} statt 401: Die Grenze gilt nicht je Adresse.`,
    );
  }
  return found;
}

/** What the networks let through, each a status or the code of an error. */
export interface Reach {
  /** From the network frontend to the metrics of the server. */
  readonly metricsFromFrontend: ClientAnswer;
  /** From the network edge of Caddy to the ports of the server, by URL. */
  readonly fromEdge: Readonly<Record<string, ClientAnswer>>;
  /** From the host to the port of the metrics. */
  readonly metricsFromHost: ClientAnswer;
  /** From the host to the published port of the server. */
  readonly healthzFromHost: ClientAnswer;
  /**
   * From the network proxy to port 22 at its gateway, where a Docker host
   * without the mode isolated answers (ADR 0035).
   */
  readonly gatewayFromProxy: ClientAnswer;
}

// No host at the address: the only answers of a network without a gateway.
const nobodyThere = new Set(['TIMEOUT', 'EHOSTUNREACH', 'ENETUNREACH']);

/**
 * Judges the networks: the metrics answer only inside frontend, the
 * network of Caddy towards the outside does not reach the server, and the
 * host reaches the server only on its published port, and nothing
 * answers at the gateway of proxy, not even with a refused connection.
 *
 * @param reach - What each request got.
 * @returns One line per way that is open or closed against the bundle.
 */
export function judgeReach(reach: Reach): string[] {
  const found: string[] = [];
  if (reach.metricsFromFrontend.status !== 200) {
    found.push(
      `Die Metriken antworten im Netz frontend nicht: ${shown(reach.metricsFromFrontend)}.`,
    );
  }
  for (const [url, answer] of Object.entries(reach.fromEdge)) {
    if (answer.status !== 0) {
      found.push(`Aus dem Netz edge antwortet ${url} mit ${shown(answer)}.`);
    }
  }
  if (reach.metricsFromHost.status !== 0) {
    found.push(
      `Die Metriken antworten auf dem Rechner: ${shown(reach.metricsFromHost)}.`,
    );
  }
  if (reach.healthzFromHost.status !== 200) {
    found.push(
      `Der Server antwortet auf seinem Port am Rechner nicht mit 200: ${shown(reach.healthzFromHost)}.`,
    );
  }
  const gateway = reach.gatewayFromProxy;
  if (gateway.status !== 0 || !nobodyThere.has(gateway.error ?? '')) {
    found.push(
      `Aus dem Netz proxy antwortet der Docker-Host am Gateway: ${shown(gateway)}.`,
    );
  }
  return found;
}

/**
 * Judges what a second run of fix-perms said: it finds everything handed
 * over and says that it changed nothing, as the guide promises.
 *
 * @param output - What the second run wrote.
 * @returns One line per problem.
 */
export function judgeHandOverRepeat(output: string): string[] {
  return output.includes(
    'fix-perms: Alles war schon übergeben, nichts geändert.',
  )
    ? []
    : [
        `Ein zweiter Lauf von fix-perms meldete nicht, dass er nichts änderte: ${output.trim().split('\n').at(-1) ?? ''}`,
      ];
}

/**
 * The number of whole lines `ecclium audit verify` checked.
 *
 * @param output - What the command wrote.
 * @returns The number, undefined when the output names none.
 */
export function auditLinesOf(output: string): number | undefined {
  const value = /Ganze Zeilen geprüft: ([\d'’]+)/.exec(output)?.[1];
  return value === undefined ? undefined : Number(value.replace(/['’]/g, ''));
}

/**
 * Judges the audit across `docker compose up --force-recreate`: it holds
 * lines before, keeps them after, and a further refused sign-in adds one.
 *
 * @param before - The lines before the new containers.
 * @param recreated - The lines right after them.
 * @param after - The lines after one more refused sign-in.
 * @returns One line per problem.
 */
export function judgeAudit(
  before: number | undefined,
  recreated: number | undefined,
  after: number | undefined,
): string[] {
  if (before === undefined || before === 0) {
    return ['Vor dem Neuaufbau zählte audit verify keine Zeile.'];
  }
  if (recreated === undefined || recreated < before) {
    return [
      `Nach dem Neuaufbau fehlen Zeilen des Audits: vorher ${String(before)}, nachher ${String(recreated)}.`,
    ];
  }
  if (after === undefined || after <= recreated) {
    return [
      'Nach einem weiteren Fehlversuch kam keine Zeile ins Audit des Servers.',
    ];
  }
  return [];
}

/**
 * The targets of the tunnels that Squid let through, from its access log
 * in the format `ecclium` of the template, which writes the host and the
 * port of a CONNECT apart.
 *
 * @param log - The log of the service egress.
 * @returns Each target as `host:port`.
 */
export function tunnelsOf(log: string): ReadonlySet<string> {
  const tunnels = new Set<string>();
  for (const match of log.matchAll(
    /\sTCP_TUNNEL\/200 \d+ CONNECT (\S+) (\d+)(?=\s|$)/g,
  )) {
    tunnels.add(`${match[1] ?? ''}:${match[2] ?? ''}`);
  }
  return tunnels;
}

/** What the check saw of the runner. */
export interface RunnerSeen {
  /** Whether the daemon became healthy. */
  readonly healthy: boolean;
  /** The exit code of each try of `ecclium run-once`. */
  readonly runOnce: readonly (number | null)[];
  /** How often the ChurchTools stand-in listed the pages of the wiki. */
  readonly pageLists: number;
  /** How often the model stand-in was asked. */
  readonly modelCalls: number;
  /** The files in the folder of the drafts. */
  readonly drafts: number;
  /** What Squid let through. */
  readonly tunnels: ReadonlySet<string>;
  /** The targets the runner must reach through Squid. */
  readonly targets: readonly string[];
}

/**
 * Judges the runner: the daemon becomes healthy, a run by hand ends with
 * 0, reads ChurchTools, asks the model and leaves a draft, all through
 * Squid.
 *
 * @param seen - What the check saw.
 * @returns One line per problem.
 */
export function judgeRunner(seen: RunnerSeen): string[] {
  const found: string[] = [];
  if (!seen.healthy) found.push('Der Daemon wurde nicht gesund.');
  if (seen.runOnce.at(-1) !== 0) {
    found.push(
      `Der Lauf von Hand endete mit ${seen.runOnce.map(String).join(', dann ')}.`,
    );
  }
  if (seen.pageLists < 1) {
    found.push('Der Runner las die Seiten des Wikis nie.');
  }
  if (seen.modelCalls < 1) found.push('Der Runner fragte das Modell nie.');
  if (seen.drafts < 1) found.push('Im Ordner der Entwürfe liegt keine Datei.');
  for (const target of seen.targets) {
    if (!seen.tunnels.has(target)) {
      found.push(`Squid liess keinen Tunnel zu ${target} durch.`);
    }
  }
  return found;
}

/** The exit code and the report of one call of `ecclium doctor`. */
export interface DoctorReport {
  readonly status: number | null;
  readonly stdout: string;
}

/** What the check saw of `ecclium doctor` for the server and the runner. */
export interface DoctorSeen {
  /** `doctor --http --show-values` in the service cli. */
  readonly server: DoctorReport;
  /** `doctor --runner` in the service runner-cli. */
  readonly runner: DoctorReport;
  /** The day in the file ecclium-image-date of the context. */
  readonly imageDay: string;
  /** The name of the bearer token the check made and used. */
  readonly tokenName: string;
  /** The lines of the audit of the server before and after doctor. */
  readonly auditBefore: number | undefined;
  readonly auditAfter: number | undefined;
}

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

// The lines a report must hold, each as a pattern and what it proves.
const expectedLines = (
  seen: DoctorSeen,
): Readonly<Record<'server' | 'runner', readonly [RegExp, string][]>> => {
  const [year = '', month = '', day = ''] = seen.imageDay.split('-');
  const image: [RegExp, string] = [
    new RegExp(
      `^Alter des Images: (?:1 Tag|\\d+ Tage), Kontext vom ${day}\\.${month}\\.${year}\\.$`,
      'u',
    ),
    `das Alter des Images mit dem Tag ${seen.imageDay} des Kontexts`,
  ];
  return {
    server: [
      [
        /^ {2}Rechte: keine, die seine Tools nicht brauchen\.$/u,
        'die Rechte des Kontos des Servers ohne Befund',
      ],
      [
        /^Uhr: Die lokale Uhr (?:stimmt|geht) /u,
        'die gemessene Uhr gegenüber ChurchTools',
      ],
      [
        new RegExp(
          `^ {2}Token ‹${escaped(seen.tokenName)}›: kein Befund \\(gilt bis und mit \\d{2}\\.\\d{2}\\.\\d{4}, zuletzt benutzt am \\d{2}\\.\\d{2}\\.\\d{4}\\)\\.$`,
          'u',
        ),
        `das Token ‹${seen.tokenName}› ohne Befund und mit seinem letzten Gebrauch`,
      ],
      [
        /^Anmeldedienst: keiner, weil ‹ECCLIUM_OAUTH_ISSUER› nicht gesetzt ist\./u,
        'den Anmeldedienst, den das Bundle nicht setzt',
      ],
      image,
    ],
    runner: [
      [
        /^Uhr: Die lokale Uhr weicht nicht mehr als 60 Sekunden von der Uhr von ChurchTools ab\.$/u,
        'die gemessene Uhr gegenüber ChurchTools',
      ],
      image,
    ],
  };
};

const resultLines = {
  server: /^Ergebnis: kein Befund zum Server\./u,
  runner: /^Ergebnis: kein Befund zum Runner\./u,
} as const;

const commands = {
  server: 'cli doctor --http',
  runner: 'runner-cli doctor --runner',
} as const;

/**
 * Judges `ecclium doctor` in the bundle: for the server over HTTP and for
 * the runner, each ends with 0 and no finding, and each report holds the
 * lines that only a check in the real image can prove. The age of the
 * image is one of them: a missing or untrusted file of the day is «nicht
 * geprüft» and never moves the exit code. The read of the rights of the
 * server leaves one line in its audit.
 *
 * @param seen - What the check saw.
 * @returns One line per problem.
 */
export function judgeDoctor(seen: DoctorSeen): string[] {
  const found: string[] = [];
  const expected = expectedLines(seen);
  for (const role of ['server', 'runner'] as const) {
    const report = seen[role];
    const lines = report.stdout.split('\n').filter((line) => line !== '');
    if (report.status !== 0) {
      const findings = lines.filter((line) => line.includes('Befund:'));
      found.push(
        `${commands[role]} endete mit ${String(report.status)} statt 0${findings.length > 0 ? `: ${findings.map((line) => line.trim()).join(' | ')}` : '.'}`,
      );
    }
    for (const [pattern, what] of expected[role]) {
      if (!lines.some((line) => pattern.test(line))) {
        found.push(`Der Bericht von ${commands[role]} nennt nicht ${what}.`);
      }
    }
    if (!resultLines[role].test(lines.at(-1) ?? '')) {
      found.push(
        `Der Bericht von ${commands[role]} endet mit «${lines.at(-1) ?? ''}» statt ohne Befund.`,
      );
    }
  }
  if (
    seen.auditBefore === undefined ||
    seen.auditAfter !== seen.auditBefore + 1
  ) {
    found.push(
      `Das Audit des Servers hat vor doctor ${String(seen.auditBefore)} und danach ${String(seen.auditAfter)} Zeilen, erwartet ist eine mehr.`,
    );
  }
  return found;
}
