import {
  EccliumError,
  type IsoDate,
  type RightRef,
  type TenantContext,
  type WikiPage,
  type WikiPageList,
  type WikiPageListEntry,
} from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import { checkPolicy } from '../policy/check.js';
import type { CatalogEntry, ToolCatalog } from '../registry/index.js';
import {
  accountRightsOf,
  maxRunPageListPages,
  resolveRunPage,
  runNeedsOf,
  serverRightsOf,
} from './run-write.js';

// The client as resolveRunPage takes it; the raw client stays out of the
// tests of the pipeline, as of every module outside core's own list.
type RunPageClient = Parameters<typeof resolveRunPage>[0];

// The page a run writes its section to and the rights its account may
// have (ADR 0032, ADR 0033), with a client and a catalog built by hand.

const ctx = { tenantId: 'demo-tenant' } as unknown as TenantContext;
const guid = '0000000a-0000-4000-8000-000000000001';
const upperGuid = '0000000A-0000-4000-8000-00000000000B';
const otherGuid = '0000000c-0000-4000-8000-000000000003';

const entryOf = (title: string, id = guid, version = 3): WikiPageListEntry => ({
  guid: id,
  title,
  isMarkdown: true,
  version,
  modifiedDate: null,
});

const listOf = (
  pages: readonly WikiPageListEntry[],
  more = false,
): WikiPageList => ({ pages, more });

// A client that answers a read of a page as told, and the pages of the
// list of a category one after the other; it notes every call.
const clientOf = (
  options: {
    page?: () => Promise<WikiPage>;
    lists?: readonly WikiPageList[];
  } = {},
) => {
  const calls: (readonly unknown[])[] = [];
  const client: RunPageClient = {
    wikiPage: (_ctx, categoryId, id) => {
      calls.push(['wikiPage', categoryId, id]);
      return options.page === undefined
        ? Promise.reject(new Error('no page in this test'))
        : options.page();
    },
    wikiPages: (_ctx, categoryId, page) => {
      calls.push(['wikiPages', categoryId, page]);
      return Promise.resolve(options.lists?.[page - 1] ?? listOf([]));
    },
  };
  return { client, calls };
};

const pageOf = (version: number): WikiPage => ({
  ...entryOf('Dienstplan', guid, version),
  text: '# Dienstplan',
});

describe('the page of a write of a run, by its GUID', () => {
  it('is read with its version now, its GUID in lower case', async () => {
    const { client, calls } = clientOf({
      page: () => Promise.resolve(pageOf(7)),
    });
    const found = await resolveRunPage(client, ctx, {
      categoryId: 12,
      guid: upperGuid,
    });
    expect(found).toEqual({
      ok: true,
      categoryId: 12,
      guid: upperGuid.toLowerCase(),
      version: 7,
    });
    expect(Object.isFrozen(found)).toBe(true);
    expect(calls).toEqual([['wikiPage', 12, upperGuid]]);
  });

  it('is missing when the client finds no such page', async () => {
    const { client } = clientOf({
      page: () => Promise.reject(new EccliumError('not_found')),
    });
    const found = await resolveRunPage(client, ctx, { categoryId: 12, guid });
    expect(found).toEqual({ ok: false, reason: 'missing' });
    expect(Object.isFrozen(found)).toBe(true);
    // A plain value with the code as its own data counts the same.
    const plain = clientOf({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a client that rejects with no error
      page: () => Promise.reject({ code: 'not_found' }),
    });
    expect(
      await resolveRunPage(plain.client, ctx, { categoryId: 12, guid }),
    ).toEqual({ ok: false, reason: 'missing' });
  });

  it('passes on every other error of the read', async () => {
    const network = new EccliumError('network');
    const { client } = clientOf({ page: () => Promise.reject(network) });
    await expect(
      resolveRunPage(client, ctx, { categoryId: 12, guid }),
    ).rejects.toBe(network);
    const plain = new Error('socket');
    await expect(
      resolveRunPage(
        clientOf({ page: () => Promise.reject(plain) }).client,
        ctx,
        { categoryId: 12, guid },
      ),
    ).rejects.toBe(plain);
  });

  it.each([
    ['a text', 'not_found'],
    ['null', null],
    ['undefined', undefined],
  ])(
    'passes on %s that a client rejects with, without reading it as not_found',
    async (_name, thrown) => {
      const { client } = clientOf({
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a client that rejects with no error
        page: () => Promise.reject(thrown),
      });
      await expect(
        resolveRunPage(client, ctx, { categoryId: 12, guid }),
      ).rejects.toBe(thrown);
    },
  );

  it('passes on an error whose code is a getter, without running it', async () => {
    let read = false;
    const error = new Error('with a getter');
    Object.defineProperty(error, 'code', {
      get: () => {
        read = true;
        return 'not_found';
      },
    });
    const { client } = clientOf({ page: () => Promise.reject(error) });
    await expect(
      resolveRunPage(client, ctx, { categoryId: 12, guid }),
    ).rejects.toBe(error);
    expect(read).toBe(false);
  });
});

describe('the page of a write of a run, by its title', () => {
  const byTitle = { categoryId: 12, title: 'Dienstplan' };

  it('is the one page of the category with that title', async () => {
    const { client, calls } = clientOf({
      lists: [
        listOf([
          entryOf('Archiv', otherGuid),
          entryOf('Dienstplan', upperGuid, 9),
        ]),
      ],
    });
    const found = await resolveRunPage(client, ctx, byTitle);
    expect(found).toEqual({
      ok: true,
      categoryId: 12,
      guid: upperGuid.toLowerCase(),
      version: 9,
    });
    expect(Object.isFrozen(found)).toBe(true);
    expect(calls).toEqual([['wikiPages', 12, 1]]);
  });

  it('compares titles in the normal form NFC, both ways', async () => {
    const composed = 'Präsenzliste';
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    const nfdList = clientOf({ lists: [listOf([entryOf(decomposed)])] });
    expect(
      await resolveRunPage(nfdList.client, ctx, {
        categoryId: 12,
        title: composed,
      }),
    ).toMatchObject({ ok: true, guid });
    const nfcList = clientOf({ lists: [listOf([entryOf(composed)])] });
    expect(
      await resolveRunPage(nfcList.client, ctx, {
        categoryId: 12,
        title: decomposed,
      }),
    ).toMatchObject({ ok: true, guid });
  });

  it.each([
    ['in other case', 'dienstplan'],
    ['with a space at its end', 'Dienstplan '],
    ['that only starts the same', 'Dienstplan 2026'],
  ])('is missing when the only page has the title %s', async (_name, title) => {
    const { client } = clientOf({ lists: [listOf([entryOf(title)])] });
    expect(await resolveRunPage(client, ctx, byTitle)).toEqual({
      ok: false,
      reason: 'missing',
    });
  });

  it('is missing in an empty category', async () => {
    const { client, calls } = clientOf();
    expect(await resolveRunPage(client, ctx, byTitle)).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(calls).toEqual([['wikiPages', 12, 1]]);
  });

  it('reads every page of the list, an empty one included, to find it once', async () => {
    const { client, calls } = clientOf({
      lists: [
        listOf([entryOf('Archiv', otherGuid)], true),
        listOf([], true),
        listOf([entryOf('Dienstplan')], false),
      ],
    });
    expect(await resolveRunPage(client, ctx, byTitle)).toMatchObject({
      ok: true,
      guid,
    });
    expect(calls).toEqual([
      ['wikiPages', 12, 1],
      ['wikiPages', 12, 2],
      ['wikiPages', 12, 3],
    ]);
  });

  it('is ambiguous when two pages share the title, on one page of the list or on two', async () => {
    const onOne = clientOf({
      lists: [
        listOf([entryOf('Dienstplan'), entryOf('Dienstplan', otherGuid)]),
      ],
    });
    expect(await resolveRunPage(onOne.client, ctx, byTitle)).toEqual({
      ok: false,
      reason: 'ambiguous',
    });
    const onTwo = clientOf({
      lists: [
        listOf([entryOf('Dienstplan')], true),
        listOf([entryOf('Dienstplan'.normalize('NFD'), otherGuid)], false),
      ],
    });
    expect(await resolveRunPage(onTwo.client, ctx, byTitle)).toEqual({
      ok: false,
      reason: 'ambiguous',
    });
  });

  it(`is missing in a category longer than ${String(maxRunPageListPages)} pages of the list, found or not`, async () => {
    expect(maxRunPageListPages).toBe(40);
    const { client, calls } = clientOf({
      lists: Array.from({ length: maxRunPageListPages + 1 }, (_, index) =>
        listOf(index === 0 ? [entryOf('Dienstplan')] : [], true),
      ),
    });
    expect(await resolveRunPage(client, ctx, byTitle)).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(calls).toHaveLength(maxRunPageListPages);
    expect(calls.at(-1)).toEqual(['wikiPages', 12, maxRunPageListPages]);
  });

  it(`finds the page on the last of ${String(maxRunPageListPages)} pages of the list`, async () => {
    const { client, calls } = clientOf({
      lists: Array.from({ length: maxRunPageListPages }, (_, index) =>
        index === maxRunPageListPages - 1
          ? listOf([entryOf('Dienstplan')], false)
          : listOf([], true),
      ),
    });
    expect(await resolveRunPage(client, ctx, byTitle)).toMatchObject({
      ok: true,
      guid,
    });
    expect(calls).toHaveLength(maxRunPageListPages);
  });

  it('passes on an error of the list', async () => {
    const error = new EccliumError('network');
    const client: RunPageClient = {
      wikiPage: () => Promise.reject(new Error('not read in this test')),
      wikiPages: () => Promise.reject(error),
    };
    await expect(resolveRunPage(client, ctx, byTitle)).rejects.toBe(error);
  });
});

describe('the needs of the account of a run', () => {
  const wikiView: RightRef = { module: 'churchwiki', right: 'view' };
  const wikiEdit: RightRef = { module: 'churchwiki', right: 'edit category' };
  const eventsView: RightRef = { module: 'churchservice', right: 'view' };

  // A catalog of the tools of the test, each with its required rights.
  const catalogOf = (
    tools: Readonly<Record<string, readonly RightRef[]>>,
  ): Pick<ToolCatalog, 'get'> => ({
    get: (name) => {
      const requiredRights = tools[name];
      return requiredRights === undefined
        ? undefined
        : ({ name, meta: { requiredRights } } as unknown as CatalogEntry);
    },
  });
  const catalog = catalogOf({
    ct_events_list: [eventsView],
    ct_wiki_page_append_section: [wikiView, wikiEdit],
    ct_wiki_categories_list: [],
  });

  const policy = (() => {
    const result = checkPolicy({
      schema: 'policy.v1',
      unattended: [
        {
          routine: 'dienstplan-report',
          credential: 'bericht',
          target: { kind: 'wiki_category', id: 12, name: 'Berichte' },
          tools: ['ct_wiki_page_append_section'],
          maxPerRun: 1,
          maxPerDay: 2,
        },
        {
          routine: 'wiki-hygiene',
          credential: 'bericht',
          target: {
            kind: 'wiki_page',
            categoryId: 13,
            guid,
            name: 'Dienstplan',
          },
          tools: ['ct_wiki_page_append_section'],
          maxPerRun: 1,
          maxPerDay: 2,
        },
        {
          routine: 'kalender-report',
          credential: 'kalender',
          target: { kind: 'wiki_category', id: 14, name: 'Kalender' },
          tools: ['ct_wiki_page_append_section'],
          maxPerRun: 1,
          maxPerDay: 2,
        },
      ],
    });
    if (!result.ok) throw new Error(result.code);
    return result.policy;
  })();

  it('are the rights of its tools and the categories of every entry with its alias', () => {
    const needs = runNeedsOf(catalog, policy, 'dienstplan-report', [
      'ct_events_list',
      'ct_wiki_categories_list',
      'ct_wiki_page_append_section',
    ]);
    expect(needs?.rights).toEqual([eventsView, wikiView, wikiEdit]);
    // Category 13 of another routine with the same account, not 14 of
    // another account.
    expect([...(needs?.editCategories ?? [])]).toEqual([12, 13]);
    expect(Object.isFrozen(needs)).toBe(true);
    expect(Object.isFrozen(needs?.rights)).toBe(true);
  });

  it('take the categories of the entries of another account by its own alias', () => {
    const needs = runNeedsOf(catalog, policy, 'kalender-report', [
      'ct_wiki_page_append_section',
    ]);
    expect([...(needs?.editCategories ?? [])]).toEqual([14]);
  });

  it('have no categories for a routine without entries', () => {
    const needs = runNeedsOf(catalog, policy, 'unbekannt', ['ct_events_list']);
    expect(needs?.rights).toEqual([eventsView]);
    expect(needs?.editCategories.size).toBe(0);
    expect(needs?.editCalendars.size).toBe(0);
  });

  it('have no rights without tools', () => {
    expect(
      runNeedsOf(catalog, policy, 'dienstplan-report', [])?.rights,
    ).toEqual([]);
  });

  it('are none when a tool is not in the catalog', () => {
    expect(
      runNeedsOf(catalog, policy, 'dienstplan-report', [
        'ct_events_list',
        'ct_unknown_tool',
      ]),
    ).toBeUndefined();
  });

  // The check of ecclium doctor judges an account as the write guard does
  // (ADR 0032).
  describe('as ecclium doctor judges an account', () => {
    const excepted = (() => {
      const result = checkPolicy({
        schema: 'policy.v1',
        unattended: [
          {
            routine: 'dienstplan-report',
            credential: 'bericht',
            target: { kind: 'wiki_category', id: 12, name: 'Berichte' },
            tools: ['ct_wiki_page_append_section'],
            maxPerRun: 1,
            maxPerDay: 2,
            acceptRightsDrift: { from: '2026-11-10', until: '2026-11-19' },
          },
          {
            routine: 'dienstplan-report',
            credential: 'bericht',
            target: { kind: 'wiki_category', id: 13, name: 'Archiv' },
            tools: ['ct_wiki_page_append_section'],
            maxPerRun: 1,
            maxPerDay: 2,
            acceptRightsDrift: { from: '2026-11-10', until: '2026-11-19' },
          },
          {
            routine: 'wiki-hygiene',
            credential: 'bericht',
            target: { kind: 'wiki_category', id: 14, name: 'Pflege' },
            tools: ['ct_wiki_page_append_section'],
            maxPerRun: 1,
            maxPerDay: 2,
          },
          {
            routine: 'kalender-report',
            credential: 'kalender',
            target: { kind: 'wiki_category', id: 15, name: 'Kalender' },
            tools: ['ct_wiki_page_append_section'],
            maxPerRun: 1,
            maxPerDay: 2,
            acceptRightsDrift: { from: '2026-11-01', until: '2026-11-05' },
          },
        ],
      });
      if (!result.ok) throw new Error(result.code);
      return result.policy;
    })();
    const tools = ['ct_events_list', 'ct_wiki_page_append_section'];
    const day = '2026-11-13' as IsoDate;

    it('names the rights beyond the needs of every entry with the alias', () => {
      const found = accountRightsOf(
        catalog,
        excepted,
        'bericht',
        tools,
        {
          churchservice: { view: true, 'edit services': true },
          churchwiki: { view: true, 'edit category': [12, 13, 14] },
          churchcal: { view: [] },
        },
        day,
      );
      expect(found?.beyond).toEqual([
        { module: 'churchservice', right: 'edit services' },
      ]);
      expect(found?.missing).toEqual([]);
      expect(found?.exceptions).toEqual([
        { routine: 'dienstplan-report', until: '2026-11-19', holds: true },
      ]);
      expect(Object.isFrozen(found)).toBe(true);
      expect(Object.isFrozen(found?.missing)).toBe(true);
      expect(Object.isFrozen(found?.exceptions)).toBe(true);
    });

    it('counts a category of another account as too wide, and an exception only within its days', () => {
      const found = accountRightsOf(
        catalog,
        excepted,
        'kalender',
        ['ct_wiki_page_append_section'],
        { churchwiki: { view: true, 'edit category': [12, 15] } },
        day,
      );
      expect(found?.beyond).toEqual([wikiEdit]);
      expect(found?.exceptions).toEqual([
        { routine: 'kalender-report', until: '2026-11-05', holds: false },
      ]);
    });

    it('counts every right as too wide for an account without tools', () => {
      expect(
        accountRightsOf(
          catalog,
          excepted,
          'runner',
          [],
          { churchwiki: { view: true } },
          day,
        ),
      ).toEqual({ beyond: [wikiView], missing: [], exceptions: [] });
    });

    it('names a right the account lacks and the right to edit categories without a category of its entries', () => {
      const found = accountRightsOf(
        catalog,
        excepted,
        'bericht',
        [...tools, 'ct_wiki_page_append_section'],
        {
          churchwiki: { 'edit category': [12, 13] },
          churchservice: { view: [] },
        },
        day,
      );
      // The events need churchservice view, which is an empty list here;
      // category 14 of wiki-hygiene is missing from the list.
      expect(found?.missing).toEqual([eventsView, wikiView, wikiEdit]);
      const own = Object.create({ churchwiki: { view: true } }) as Record<
        string,
        Record<string, true>
      >;
      expect(
        accountRightsOf(
          catalog,
          excepted,
          'kalender',
          ['ct_wiki_page_append_section'],
          own,
          day,
        )?.missing,
      ).toEqual([wikiView, wikiEdit]);
    });

    it('is none when a tool is not in the catalog', () => {
      expect(
        accountRightsOf(
          catalog,
          excepted,
          'bericht',
          ['ct_unknown_tool'],
          {},
          day,
        ),
      ).toBeUndefined();
    });
  });
});

// The check of ecclium doctor judges the account of the server by the
// tools the server offers and the targets of the interactive part
// (ADR 0080).
describe('the rights of the account of the server', () => {
  const wikiView: RightRef = { module: 'churchwiki', right: 'view' };
  const wikiEdit: RightRef = { module: 'churchwiki', right: 'edit category' };
  const eventsView: RightRef = { module: 'churchservice', right: 'view' };
  const personLevel: RightRef = {
    module: 'churchdb',
    right: 'security level person',
  };
  const read = (...requiredRights: RightRef[]) => ({
    meta: { capability: 'read', requiredRights },
  });
  const write = (...requiredRights: RightRef[]) => ({
    meta: { capability: 'write', requiredRights },
  });
  const events = read(eventsView);
  const wikiRead = read(wikiView);
  const wikiWrite = write(wikiView, wikiEdit);
  const offeredRead = [events, wikiRead] as unknown as CatalogEntry[];
  const offeredWrite = [
    events,
    wikiRead,
    wikiWrite,
  ] as unknown as CatalogEntry[];
  const known = offeredWrite;
  const policyOf = (targets: readonly unknown[]) => {
    const result = checkPolicy({
      schema: 'policy.v1',
      interactive: { targets },
    });
    if (!result.ok) throw new Error(result.code);
    return result.policy;
  };
  const withTargets = policyOf([
    {
      target: { kind: 'wiki_category', id: 12, name: 'Berichte' },
      tools: ['ct_wiki_page_append_section'],
      maxPerDay: 5,
    },
    {
      target: { kind: 'wiki_page', categoryId: 13, guid, name: 'Dienstplan' },
      tools: ['ct_wiki_page_append_section'],
      maxPerDay: 5,
    },
  ]);
  const withoutTargets = policyOf([]);

  it('names a right to write of a server that does not write, and a security level no tool needs', () => {
    const found = serverRightsOf(offeredRead, known, withTargets, {
      churchwiki: { view: true, 'edit category': [12] },
      churchdb: { 'security level person': [1] },
      churchservice: { view: true },
    });
    expect(found).toEqual({
      beyond: [wikiEdit, personLevel],
      missing: [],
      writing: [wikiEdit],
    });
    expect(Object.isFrozen(found)).toBe(true);
    expect(Object.isFrozen(found.beyond)).toBe(true);
    expect(Object.isFrozen(found.writing)).toBe(true);
  });

  it('never names a right to write as missing for a server that does not write', () => {
    // The targets of the policy name categories, but no tool offered
    // writes, so the account needs no right to edit any of them.
    expect(
      serverRightsOf(offeredRead, known, withTargets, {
        churchwiki: { view: true },
        churchservice: { view: true },
      }),
    ).toEqual({ beyond: [], missing: [], writing: [] });
  });

  it('takes the categories of the targets for a server that writes', () => {
    expect(
      serverRightsOf(offeredWrite, known, withTargets, {
        churchwiki: { view: true, 'edit category': [12, 13] },
        churchservice: { view: true },
      }),
    ).toEqual({ beyond: [], missing: [], writing: [] });
    const wider = serverRightsOf(offeredWrite, known, withTargets, {
      churchwiki: { view: true, 'edit category': [12, 13, 14] },
      churchservice: { view: true },
    });
    expect(wider.beyond).toEqual([wikiEdit]);
    expect(wider.writing).toEqual([wikiEdit]);
  });

  it('does not judge the list of categories while the interactive part has no target', () => {
    expect(
      serverRightsOf(offeredWrite, known, withoutTargets, {
        churchwiki: { view: true, 'edit category': true },
        churchservice: { view: true },
      }),
    ).toEqual({ beyond: [], missing: [], writing: [] });
    // A server that does not write still has no use for the right.
    expect(
      serverRightsOf(offeredRead, known, withoutTargets, {
        churchwiki: { view: true, 'edit category': [12] },
        churchservice: { view: true },
      }).writing,
    ).toEqual([wikiEdit]);
  });

  it('names what the tools offered need and the account lacks', () => {
    expect(
      serverRightsOf(offeredWrite, known, withTargets, {
        churchwiki: { view: true, 'edit category': [12] },
      }),
    ).toEqual({ beyond: [], missing: [eventsView, wikiEdit], writing: [] });
  });

  // The right of calendars is judged as the one of the wiki (ADR 0084).
  it('takes the calendars of the targets for a server that writes appointments', () => {
    const calendarEdit: RightRef = {
      module: 'churchcal',
      right: 'edit category',
    };
    const offered = [write(calendarEdit)] as unknown as CatalogEntry[];
    const onCalendar = policyOf([
      {
        target: { kind: 'calendar', id: 8, name: 'Gottesdienste' },
        tools: ['ct_appointments_create'],
        maxPerDay: 5,
      },
    ]);
    const rightsOf = (policy: typeof onCalendar, value: true | number[]) =>
      serverRightsOf(offered, offered, policy, {
        churchcal: { 'edit category': value },
      });
    expect(rightsOf(onCalendar, [8])).toEqual({
      beyond: [],
      missing: [],
      writing: [],
    });
    expect(rightsOf(onCalendar, [8, 9]).beyond).toEqual([calendarEdit]);
    expect(rightsOf(onCalendar, [9]).missing).toEqual([calendarEdit]);
    expect(rightsOf(withoutTargets, true).beyond).toEqual([]);
  });

  it('takes the resources of the targets for a server that requests bookings', () => {
    const request: RightRef = {
      module: 'churchresource',
      right: 'create bookings',
    };
    const offered = [write(request)] as unknown as CatalogEntry[];
    const onResource = policyOf([
      {
        target: { kind: 'resource', id: 13, name: 'Saal' },
        tools: ['ct_bookings_create'],
        maxPerDay: 5,
      },
    ]);
    const rightsOf = (value: number[]) =>
      serverRightsOf(offered, offered, onResource, {
        churchresource: { 'create bookings': value },
      });
    expect(rightsOf([13])).toEqual({ beyond: [], missing: [], writing: [] });
    expect(rightsOf([13, 14]).beyond).toEqual([request]);
    expect(rightsOf([14]).missing).toEqual([request]);
  });

  it('counts a right that a tool to read also needs as no right to write', () => {
    const shared = [
      read(wikiView),
      write(wikiView, wikiEdit),
    ] as unknown as CatalogEntry[];
    expect(
      serverRightsOf([], shared, withTargets, {
        churchwiki: { view: true, 'edit category': [12] },
      }),
    ).toEqual({
      beyond: [wikiView, wikiEdit],
      missing: [],
      writing: [wikiEdit],
    });
  });
});
