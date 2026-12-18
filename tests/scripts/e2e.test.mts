import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  createChurchTools,
  createModel,
  heldFor,
  holdOf,
  maxHoldMs,
} from '../../scripts/e2e/mock.mts';
import { limitsOf, nodeImageOf, squidImageOf } from '../../scripts/e2e/run.mts';
import {
  countCalls,
  faultAnchor,
  faultLine,
  highestPeak,
  judgePeaks,
  judgeProbe,
  judgeStopInSearch,
  judgeStopInWrite,
  oneSectionPerPeriod,
  peakOf,
  type ProbeResult,
  routineId,
  runIdOf,
  sectionsOf,
  waitBeforeProof,
  withFault,
} from '../../scripts/e2e/verdict.mts';

// The E2E job (scripts/e2e/, ADR 0036) runs only with Docker. These tests
// check without Docker what it decides with: the verdicts, the stand-ins,
// the fault it builds in and the sources of its images and limits. All
// data are made up.

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const line = (
  routine: string,
  period: string,
  code = 'ABCDEFGHIJKLM',
): string =>
  `Automatisch erstellt am 14.11.2026 durch Ecclium, Routine ${routine}, Lauf ${period}, Prüfcode k1:${code}. Rückfragen an Sekretariat.`;

describe('the count of sections', () => {
  const page = [
    'Berichte der Routine.',
    '',
    '- Eintrag 1',
    '',
    line(routineId, '2026-W01'),
    '',
    '- Eintrag 2',
    '',
    line(routineId, '2026-W02'),
    '',
    line('andere-routine', '2026-W01'),
    'Automatisch erstellt am 14.11.2026 durch Ecclium, interaktiv, Prüfcode k1:ABCDEFGHIJKLM. Rückfragen an Sekretariat.',
  ].join('\n');

  it('counts the sections of the routine per period only', () => {
    expect([...sectionsOf(page, routineId)]).toEqual([
      ['2026-W01', 1],
      ['2026-W02', 1],
    ]);
    expect(oneSectionPerPeriod(page, routineId)).toEqual([]);
  });

  it('fails a page with two sections of one period', () => {
    const twice = `${page}\n\n- Eintrag 3\n\n${line(routineId, '2026-W01', 'BCDEFGHIJKLMN')}`;
    expect(oneSectionPerPeriod(twice, routineId)).toEqual([
      'Die Periode 2026-W01 hat 2 Abschnitte statt einem.',
    ]);
  });

  it('fails a page without a section of the routine', () => {
    expect(
      oneSectionPerPeriod('Berichte der Routine.', routineId),
    ).toHaveLength(1);
  });

  it('does not count a line in a code block or with another code form', () => {
    expect(
      sectionsOf(`    ${line(routineId, '2026-W01')}`, routineId).size,
    ).toBe(0);
    expect(
      sectionsOf(line(routineId, '2026-W01').replace('k1:', 'k2:'), routineId)
        .size,
    ).toBe(0);
  });
});

describe('the ID of a run from its notice', () => {
  const run = '11111111-2222-4333-8444-555555555555';
  const notice = (fields: Record<string, unknown>): string =>
    JSON.stringify({
      time: '2026-11-14T06:00:00.000Z',
      routine: routineId,
      period: '2026-W46',
      run,
      result: 'written',
      ...fields,
    });

  it('reads the ID of the one notice of the routine, beside other lines', () => {
    expect(
      runIdOf(['', notice({}), 'e2e-peak 1 2', ''].join('\n'), routineId),
    ).toBe(run);
  });

  it('gives none for another routine, two notices or an ID of another form', () => {
    expect(runIdOf(notice({ routine: 'andere' }), routineId)).toBeUndefined();
    expect(
      runIdOf([notice({}), notice({})].join('\n'), routineId),
    ).toBeUndefined();
    expect(runIdOf(notice({ run: 'LAUF-1' }), routineId)).toBeUndefined();
    expect(runIdOf('kein JSON', routineId)).toBeUndefined();
  });
});

describe('the fault that writes twice', () => {
  it('goes in after the anchor when it stands there once', () => {
    const source = `const a = 1;\n${faultAnchor}\n    return 'real';\n}\n`;
    const changed = withFault(source);
    expect(changed).toEqual({
      ok: true,
      source: `const a = 1;\n${faultAnchor}\n${faultLine}\n    return 'real';\n}\n`,
    });
  });

  it('refuses a source without the anchor or with it twice', () => {
    expect(withFault('const a = 1;\n')).toEqual({ ok: false, found: 0 });
    expect(withFault(`${faultAnchor}\n${faultAnchor}\n`)).toEqual({
      ok: false,
      found: 2,
    });
  });

  it('finds its anchor once in the source of the write guard', () => {
    const source = read('packages/core/src/marker/sections.ts');
    expect(
      source.split('export function judgeSections(options: {').length - 1,
    ).toBe(1);
  });

  // The job builds first; without a build there is nothing to compare. The
  // file is read once, not checked and then read.
  const built = ((): string | undefined => {
    try {
      return readFileSync(
        new URL('../../packages/core/dist/marker/sections.js', import.meta.url),
        'utf8',
      );
    } catch {
      return undefined;
    }
  })();
  it.runIf(built !== undefined)(
    'finds its anchor once in the built write guard',
    () => {
      expect(withFault(built ?? '').ok).toBe(true);
    },
  );
});

describe('the wait before a proof', () => {
  const at = (iso: string): number => Date.parse(iso);
  const window = 10 * 60_000;

  it('does not wait at noon', () => {
    expect(
      waitBeforeProof(at('2026-11-14T11:00:00Z'), window, 'Europe/Zurich'),
    ).toBe(0);
  });

  it('waits past the change of the UTC day', () => {
    const now = at('2026-11-14T23:55:00Z');
    const wait = waitBeforeProof(now, window, 'Europe/Zurich');
    expect(wait).toBeGreaterThan(0);
    expect(waitBeforeProof(now + wait, window, 'Europe/Zurich')).toBe(0);
  });

  it('waits past the change of the day in the time zone', () => {
    // Midnight in Zurich is 23:00 UTC in winter.
    const now = at('2026-11-14T22:55:00Z');
    const wait = waitBeforeProof(now, window, 'Europe/Zurich');
    expect(wait).toBeGreaterThan(0);
    expect(waitBeforeProof(now + wait, window, 'Europe/Zurich')).toBe(0);
  });
});

describe('the verdict on the probe of the network', () => {
  const allowed = ['churchtools.e2e.test:443', 'model.e2e.test:443'];
  const refused = ['decoy.e2e.test:443'];
  const good: ProbeResult = {
    decoyName: { result: 'failed', code: 'EAI_AGAIN' },
    decoyAddress: { result: 'failed', code: 'ENETUNREACH' },
    outsideName: { result: 'failed', code: 'EAI_AGAIN' },
    gateway: { result: 'timeout' },
    proxy: { result: 'ok' },
    connect: {
      'churchtools.e2e.test:443': 200,
      'model.e2e.test:443': 200,
      'decoy.e2e.test:443': 403,
    },
    tls: {
      'churchtools.e2e.test:443': { result: 'ok' },
      'model.e2e.test:443': { result: 'ok' },
    },
    plainGet: 403,
  };

  it('passes a network with the proxy as the one way out', () => {
    expect(judgeProbe(good, allowed, refused)).toEqual([]);
  });

  it('passes a network without a gateway', () => {
    const withoutGateway: ProbeResult = { ...good };
    delete (withoutGateway as { gateway?: unknown }).gateway;
    expect(judgeProbe(withoutGateway, allowed, refused)).toEqual([]);
  });

  it.each([
    [
      'a name of the decoy that resolves',
      { ...good, decoyName: { result: 'ok' } },
    ],
    ['a direct way to the decoy', { ...good, decoyAddress: { result: 'ok' } }],
    ['a public name that resolves', { ...good, outsideName: { result: 'ok' } }],
    ['a Docker host that accepts', { ...good, gateway: { result: 'ok' } }],
    [
      'a Docker host that refuses',
      { ...good, gateway: { result: 'failed', code: 'ECONNREFUSED' } },
    ],
    ['a proxy out of reach', { ...good, proxy: { result: 'timeout' } }],
    [
      'a tunnel to the decoy',
      { ...good, connect: { ...good.connect, 'decoy.e2e.test:443': 200 } },
    ],
    [
      'no tunnel to ChurchTools',
      {
        ...good,
        connect: { ...good.connect, 'churchtools.e2e.test:443': 403 },
      },
    ],
    [
      'no TLS through the tunnel to the model',
      {
        ...good,
        tls: {
          ...good.tls,
          'model.e2e.test:443': {
            result: 'failed',
            code: 'ERR_TLS_CERT_ALTNAME_INVALID',
          },
        },
      },
    ],
    ['a plain GET through the proxy', { ...good, plainGet: 200 }],
  ] as const)('fails %s', (_name, probe) => {
    expect(judgeProbe(probe as ProbeResult, allowed, refused)).toHaveLength(1);
  });
});

describe('the peaks of a run', () => {
  it('reads the last line of the wrapper', () => {
    expect(peakOf('{"result":"written"}\n\ne2e-peak 81190912 13\n')).toEqual({
      memory: 81190912,
      pids: 13,
    });
    expect(peakOf('e2e-peak 1000 -\n')).toEqual({ memory: 1000 });
    expect(peakOf('{"result":"written"}\n')).toBeUndefined();
  });

  it('judges the peaks against the limits', () => {
    const limits = { memory: 256 * 1024 * 1024, pids: 32 };
    const peaks = [
      { memory: 80_000_000, pids: 13 },
      { memory: 50_000_000, pids: 12 },
    ];
    expect(judgePeaks(peaks, limits)).toEqual([]);
    expect(highestPeak(peaks)).toEqual({ memory: 80_000_000, pids: 13 });
    expect(
      judgePeaks([{ memory: limits.memory, pids: 32 }], limits),
    ).toHaveLength(2);
  });

  it('passes a kernel that gives no count of processes for any run', () => {
    const limits = { memory: 256 * 1024 * 1024, pids: 32 };
    expect(
      judgePeaks([{ memory: 80_000_000 }, { memory: 50_000_000 }], limits),
    ).toEqual([]);
  });

  it.each([
    ['no measured run', []],
    ['a run without a line of peaks', [{ memory: 1, pids: 1 }, undefined]],
    ['a run without its memory', [{ memory: 1, pids: 1 }, { pids: 1 }]],
    [
      'a count of processes for only some runs',
      [{ memory: 1, pids: 1 }, { memory: 1 }],
    ],
  ] as const)('fails %s', (_name, peaks) => {
    expect(
      judgePeaks(peaks, { memory: 256 * 1024 * 1024, pids: 32 }),
    ).not.toEqual([]);
  });
});

describe('the stand-in of ChurchTools', () => {
  const guid = '00000000-0000-4000-8000-000000000001';
  const config = {
    accounts: [
      { token: 'e2e-token-a', id: 1, rights: { churchwiki: { view: true } } },
    ],
    category: { id: 7, name: 'Berichte' },
    page: { guid, title: 'Wochenbericht', text: 'Berichte der Routine.' },
  };
  const ask = (
    standIn: ReturnType<typeof createChurchTools>,
    method: string,
    path: string,
    body = '',
    token = 'e2e-token-a',
  ) =>
    standIn.respond({
      method,
      url: new URL(path, 'https://mock.invalid'),
      authorization: `Login ${token}`,
      body,
    });
  const page = `/api/wiki/categories/7/pages/${guid}`;

  it('answers only a known token, and names its account for the report', () => {
    const standIn = createChurchTools(config);
    const unknown = ask(standIn, 'GET', '/api/whoami', '', 'other');
    expect(unknown.status).toBe(401);
    expect(unknown).not.toHaveProperty('account');
    expect(ask(standIn, 'GET', '/api/permissions/global')).toEqual({
      status: 200,
      body: { data: { churchwiki: { view: true } } },
      account: 1,
    });
  });

  it('lists the page only for its category', () => {
    const standIn = createChurchTools(config);
    const listed = ask(standIn, 'GET', '/api/wiki/pages?wiki_category_ids[]=7');
    expect((listed.body as { data: unknown[] }).data).toHaveLength(1);
    const other = ask(standIn, 'GET', '/api/wiki/pages?wiki_category_ids[]=8');
    expect((other.body as { data: unknown[] }).data).toHaveLength(0);
  });

  it('keeps a new text with a new version, trimmed, and an equal one without', () => {
    const standIn = createChurchTools(config);
    expect(
      ask(standIn, 'PATCH', page, JSON.stringify({ text: '  Neu.\n\n' }))
        .status,
    ).toBe(200);
    expect(standIn.page()).toEqual({ version: 2, text: 'Neu.' });
    ask(standIn, 'PATCH', page, JSON.stringify({ text: 'Neu.' }));
    expect(standIn.page()).toEqual({ version: 2, text: 'Neu.' });
    const read = ask(standIn, 'GET', page);
    expect((read.body as { data: { version: number } }).data.version).toBe(2);
  });

  it('refuses another page, another category and a body without text', () => {
    const standIn = createChurchTools(config);
    expect(
      ask(standIn, 'GET', `/api/wiki/categories/8/pages/${guid}`).status,
    ).toBe(404);
    expect(
      ask(
        standIn,
        'GET',
        '/api/wiki/categories/7/pages/00000000-0000-4000-8000-000000000002',
      ).status,
    ).toBe(404);
    expect(ask(standIn, 'PATCH', page, '{}').status).toBe(400);
    expect(ask(standIn, 'PATCH', page, 'kein JSON').status).toBe(400);
  });
});

describe('the stand-in of the model', () => {
  const config = { key: 'e2e-key', block: 'punkte', field: 'text' };
  const call = (model: ReturnType<typeof createModel>, key = 'e2e-key') =>
    model({
      method: 'POST',
      url: new URL('/v1/chat/completions', 'https://mock.invalid'),
      authorization: `Bearer ${key}`,
      body: '{}',
    });

  it('answers each call with another numbered block', () => {
    const model = createModel(config);
    const contentOf = (answer: ReturnType<typeof call>): unknown =>
      JSON.parse(
        (answer.body as { choices: [{ message: { content: string } }] })
          .choices[0].message.content,
      );
    expect(contentOf(call(model))).toEqual({ punkte: [{ text: 'Eintrag 1' }] });
    expect(contentOf(call(model))).toEqual({ punkte: [{ text: 'Eintrag 2' }] });
  });

  it('refuses another key', () => {
    expect(call(createModel(config), 'other').status).toBe(401);
  });
});

describe('the sources of the job', () => {
  it('takes the image of Node.js from the build stage of the images, pinned by digest', () => {
    const dockerfile = read('deploy/images/Dockerfile');
    expect(nodeImageOf(dockerfile)).toMatch(
      /^node:24-trixie-slim@sha256:[0-9a-f]{64}$/,
    );
    // compose.yaml names no image of Node.js of its own, so that an update
    // of the digest in the Dockerfile reaches the job.
    const compose = read('scripts/e2e/compose.yaml');
    expect(compose).toMatch(
      /^x-node-image: &node-image \$\{E2E_NODE_IMAGE:\?\}$/mu,
    );
    expect(compose).not.toMatch(/\bnode:[^\s]*@sha256:/u);
    // Counter-check: without a digest, or from another stage, the driver
    // finds no image.
    for (const changed of [
      dockerfile.replace(/(AS build)$/mu, 'AS compile'),
      dockerfile.replace(
        /^(FROM node:\S+)@sha256:[0-9a-f]{64}( AS build)$/mu,
        '$1$2',
      ),
    ]) {
      expect(changed).not.toBe(dockerfile);
      expect(() => nodeImageOf(changed)).toThrow(/kein Image/u);
    }
  });

  it('takes the image of Squid from the header of the template', () => {
    expect(squidImageOf(read('deploy/selfhost/egress/squid.conf'))).toMatch(
      /^ubuntu\/squid:\S+@sha256:[0-9a-f]{64}$/,
    );
  });

  it('takes the limits of the runner from compose.yaml', () => {
    expect(limitsOf(read('scripts/e2e/compose.yaml'))).toEqual({
      memory: 256 * 1024 * 1024,
      pids: 32,
    });
  });

  it('counts the requests of a method below a path', () => {
    const calls = [
      { method: 'PATCH', path: '/api/wiki/categories/7/pages/x', status: 200 },
      { method: 'GET', path: '/api/wiki/categories/7/pages/x', status: 200 },
      { method: 'PATCH', path: '/api/other', status: 404 },
    ];
    expect(countCalls(calls, 'PATCH', '/api/wiki/')).toBe(1);
  });
});

describe('the hold of a stand-in', () => {
  const query = (values: Record<string, string>) => new URLSearchParams(values);
  const list = { method: 'GET', path: '/api/wiki/pages' };

  it('reads method, start of the path, number and time', () => {
    expect(
      holdOf(
        query({
          method: 'GET',
          path: '/api/wiki/pages',
          nth: '2',
          ms: '12000',
        }),
      ),
    ).toEqual({ method: 'GET', path: '/api/wiki/pages', nth: 2, ms: 12_000 });
  });

  it.each([
    ['a method in small letters', { method: 'get' }],
    ['a path outside the API', { path: '/reset' }],
    ['no number', { nth: '0' }],
    [
      'a time longer than a request of Ecclium waits',
      { ms: String(maxHoldMs + 1) },
    ],
    ['no time', { ms: '0' }],
  ])('refuses %s', (_name, change) => {
    expect(
      holdOf(
        query({
          method: 'GET',
          path: '/api/wiki/pages',
          nth: '2',
          ms: '1000',
          ...change,
        }),
      ),
    ).toBeUndefined();
  });

  it('holds only the nth request of its method below its path', () => {
    const hold = { ...list, nth: 2, ms: 1000 };
    const page = { method: 'GET', path: '/api/wiki/categories/7/pages/x' };
    expect(heldFor(hold, [list])).toBe(0);
    expect(heldFor(hold, [list, page])).toBe(0);
    expect(heldFor(hold, [list, page, list])).toBe(1000);
    expect(heldFor(hold, [list, list, list])).toBe(0);
    expect(heldFor(undefined, [list, list])).toBe(0);
  });
});

describe('the verdicts on a stop', () => {
  const sigterm = '{"event":"process_sigterm"}';
  const patch = {
    method: 'PATCH',
    path: '/api/wiki/categories/7/pages/x',
    status: 200,
  };
  const readBack = { ...patch, method: 'GET' };
  // The list the run read as its input; the held list of the search is
  // answered only after its hold.
  const input = { method: 'GET', path: '/api/wiki/pages', status: 200 };
  const inSearch = {
    code: 143,
    tookMs: 1500,
    log: sigterm,
    callsBefore: [input],
    calls: [input],
    modelCalls: 1,
  };

  it('passes a search that ended at once, without a write', () => {
    expect(judgeStopInSearch(inSearch, 20_000)).toEqual([]);
  });

  it.each([
    ['a stop before the model', { modelCalls: 0 }],
    ['another exit code', { code: 0 }],
    ['a search that ran until its answer', { tookMs: 19_000 }],
    ['a held list answered before the end', { calls: [input, input] }],
    ['a write after the stop', { calls: [input, patch] }],
    ['a log without the signal', { log: '' }],
  ])('fails a stop in the search with %s', (_name, change) => {
    expect(judgeStopInSearch({ ...inSearch, ...change }, 20_000)).not.toEqual(
      [],
    );
  });

  const inWrite = {
    code: 143,
    tookMs: 7000,
    log: `${sigterm}\n{"result":"written"}`,
    callsBefore: [input],
    calls: [input, patch, readBack],
    modelCalls: 1,
  };

  it('passes a write that ran to its end', () => {
    expect(judgeStopInWrite(inWrite)).toEqual([]);
  });

  it.each([
    ['another exit code', { code: 0 }],
    ['no PATCH', { calls: [readBack] }],
    ['a PATCH that failed', { calls: [{ ...patch, status: 500 }, readBack] }],
    ['no read after the PATCH', { calls: [readBack, patch] }],
    ['no notice of the write', { log: sigterm }],
    ['a stop after the PATCH was answered', { callsBefore: [input, patch] }],
    ['a log without the signal', { log: '{"result":"written"}' }],
  ])('fails a stop in the write with %s', (_name, change) => {
    expect(judgeStopInWrite({ ...inWrite, ...change })).not.toEqual([]);
  });
});
