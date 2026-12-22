import { describe, expect, it } from 'vitest';

import { objectDomains } from '../../audit/index.js';
import { fieldMask } from '../../redaction/foreign-json.js';
import { listReadableOperations } from '../operation-list.js';
import {
  classification,
  findReadableOperation,
  generatedOperations,
  isFixedExclusion,
  objectParameters,
  sentQuery,
} from './index.js';
import { buildOperationUrl } from './parameters.js';
import { exclusionReasons } from './types.js';

// The classification by hand against the generated part (ADR 0067): every
// operation has exactly one entry, every allowed one is readable, and what
// a fixed rule or the facts exclude stays excluded whatever the entry says.

const ids = generatedOperations.map((operation) => operation.operationId);
const entryOf = (operationId: string) =>
  Object.hasOwn(classification, operationId)
    ? classification[operationId]
    : undefined;

describe('the classification of the core', () => {
  it('has exactly one entry for every operation of the generated part', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(classification).sort()).toEqual([...ids].sort());
  });

  it('makes every allowed operation readable and only GET operations', () => {
    for (const operation of generatedOperations) {
      expect(operation.method).toBe('get');
      if (entryOf(operation.operationId)?.allowed !== true) continue;
      const found = findReadableOperation(operation.operationId);
      expect(found, operation.operationId).toMatchObject({ ok: true });
    }
  });

  it('allows nothing a fixed rule excludes, nothing deprecated and only answers in JSON', () => {
    for (const operation of generatedOperations) {
      const entry = entryOf(operation.operationId);
      if (
        isFixedExclusion(operation.path) ||
        operation.deprecated ||
        !operation.json
      ) {
        expect(entry?.allowed, operation.operationId).toBe(false);
      }
    }
  });

  it('gives the reasons media and deprecated only where the facts say so', () => {
    for (const operation of generatedOperations) {
      const entry = entryOf(operation.operationId);
      if (entry?.allowed !== false) continue;
      expect(exclusionReasons).toContain(entry.reason);
      if (entry.reason === 'media') expect(operation.json).toBe(false);
      if (entry.reason === 'deprecated') {
        expect(operation.deprecated).toBe(true);
      }
    }
  });

  it.each([
    ['get-csrftoken', 'csrf'],
    ['get-persons-id-logintoken', 'secret'],
    ['get-persons-id-loginstring', 'secret'],
    ['get-persons-id-settings-twofactor', 'secret'],
    ['get-persons-id-settings', 'system'],
    ['get-config', 'system'],
    ['get-finance-accounts', 'finance'],
    ['get-logs', 'log'],
    ['get-persons-personId-information', 'file'],
    ['get-persons-personId-followups', 'care'],
    ['get-notes', 'care'],
    ['get-persons-personId-absences', 'care'],
    ['get-posts', 'communication'],
    ['get-chat', 'communication'],
    ['get-campuses', 'scope'],
    ['get-persons-duplicates', 'scope'],
    ['get-persons-birthdays', 'birthdate'],
  ])('excludes %s as %s', (operationId, reason) => {
    expect(entryOf(operationId)).toEqual({ allowed: false, reason });
    expect(findReadableOperation(operationId)).toEqual({ ok: false, reason });
  });

  it.each([
    ['get-persons-id', 'special'],
    ['get-groups-id-members', 'special'],
    ['get-permissions-global', 'special'],
    ['get-search', 'special'],
    ['get-whoami', 'personal'],
    ['get-events', 'personal'],
    ['get-wiki-categories-id-pages-identifier', 'personal'],
    ['get-group-grouptypes', 'none'],
    ['get-songs', 'none'],
  ])('allows %s with the sensitivity %s', (operationId, sensitivity) => {
    const found = findReadableOperation(operationId);
    expect(found).toMatchObject({ ok: true, operation: { sensitivity } });
  });

  it('reads the GUID of a wiki page and the IDs the document types wrongly', () => {
    const page = findReadableOperation(
      'get-wiki-categories-id-pages-identifier',
    );
    expect(page.ok && page.operation.pathParameters).toEqual([
      { name: 'wikiCategoryId', kind: 'integer', object: 'wiki_category' },
      { name: 'identifier', kind: 'guid', object: 'wiki_page' },
    ]);
    for (const operationId of [
      'get-groups-groupId-parents',
      'get-groups-id-roles',
    ]) {
      const found = findReadableOperation(operationId);
      expect(found.ok && found.operation.pathParameters, operationId).toEqual([
        { name: 'groupId', kind: 'integer', object: 'group' },
      ]);
    }
  });

  it('never sends the filters of persons on fields the mask hides', () => {
    const found = findReadableOperation('get-persons');
    if (!found.ok) throw new Error('get-persons is not readable');
    const withheld = [
      'birthday_after',
      'birthday_before',
      'email',
      'email-exact',
    ];
    expect(
      found.operation.queryParameters
        .filter((parameter) => withheld.includes(parameter.name))
        .map((parameter) => [parameter.name, parameter.kind]),
    ).toEqual(withheld.map((name) => [name, 'unsupported']));
    for (const [name, value] of [
      ['email', 'max.mustermann@example'],
      ['email', 'm'],
      ['birthday_after', '2000-01-01'],
    ] as const) {
      expect(
        buildOperationUrl('https://example.church.tools', found.operation, {
          query: { [name]: value },
        }),
        name,
      ).toEqual({
        ok: false,
        message: `The parameter ${name} has a form that Ecclium does not send.`,
      });
    }
    const listed = listReadableOperations()
      .find((entry) => entry.operationId === 'get-persons')
      ?.queryParameters.map((parameter) => parameter.name);
    expect(listed).toContain('lastName');
    for (const name of withheld) expect(listed).not.toContain(name);
  });

  it('decides about every parameter of the query and every value of an include of an allowed operation', () => {
    const missing: string[] = [];
    for (const operation of generatedOperations) {
      if (entryOf(operation.operationId)?.allowed !== true) continue;
      const table = Object.hasOwn(sentQuery, operation.operationId)
        ? sentQuery[operation.operationId]
        : undefined;
      for (const parameter of operation.parameters) {
        if (parameter.in !== 'query') continue;
        const id = `${operation.operationId} ${parameter.name}`;
        const decision =
          table !== undefined && Object.hasOwn(table, parameter.name)
            ? table[parameter.name]
            : undefined;
        if (decision === undefined) {
          missing.push(id);
          continue;
        }
        // An include of the kind enum is decided value by value, so that a
        // new value of the facts waits for a decision as well.
        const byValue =
          parameter.name.startsWith('include') && parameter.kind === 'enum';
        expect(typeof decision === 'object', id).toBe(byValue);
        if (typeof decision !== 'object') continue;
        for (const value of parameter.values ?? []) {
          if (!Object.hasOwn(decision, value)) missing.push(`${id}=${value}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('sends no filter or order on a field the mask hides', () => {
    // fieldMask reads whole names, so a part such as birthday in
    // birthday_after needs the pattern as well.
    const masked = (name: string): boolean =>
      fieldMask(name.replace(/\[\]$/u, '')) !== undefined ||
      /mail|phone|telefon|handy|mobil|fax|birth|geburt/iu.test(name);
    const sent: string[] = [];
    for (const operation of generatedOperations) {
      const found = findReadableOperation(operation.operationId);
      if (!found.ok) continue;
      for (const parameter of found.operation.queryParameters) {
        if (parameter.kind === 'unsupported') continue;
        // A fixed value can name a field as well, such as a field to sort by.
        for (const name of [parameter.name, ...(parameter.values ?? [])]) {
          if (masked(name)) {
            sent.push(`${operation.operationId} ${parameter.name} ${name}`);
          }
        }
      }
    }
    expect(sent).toEqual([]);
    // The pattern finds the names it must.
    for (const name of ['email', 'birthday_after', 'phonePrivate', 'apikey']) {
      expect(masked(name), name).toBe(true);
    }
  });

  it('lets no free text choose or order the fields of an answer', () => {
    // Names such as personFields[], groupMemberFields[] or orderFields[]
    // that take any text could ask for or sort by a field the mask hides.
    // A list of fixed values, such as order_fields[] of the wiki, may go.
    const sent: string[] = [];
    for (const operation of generatedOperations) {
      const found = findReadableOperation(operation.operationId);
      if (!found.ok) continue;
      for (const parameter of found.operation.queryParameters) {
        if (
          parameter.kind !== 'unsupported' &&
          parameter.kind !== 'enum' &&
          /fields(?:\[\])?$/iu.test(parameter.name)
        ) {
          sent.push(`${operation.operationId} ${parameter.name}`);
        }
      }
    }
    expect(sent).toEqual([]);
    const members = findReadableOperation('get-groups-id-members');
    expect(
      members.ok &&
        members.operation.queryParameters
          .filter((parameter) => parameter.kind === 'unsupported')
          .map((parameter) => parameter.name),
    ).toEqual([
      'include',
      'orderDirections[]',
      'orderFields[]',
      'personFields[]',
    ]);
  });

  it('sends only the values of an include that stay within the operation', () => {
    // An include that reaches into an excluded area, hangs persons on an
    // operation of the sensitivity none or gives an average age is not
    // sent, nor an include of free text (ADR 0081).
    const appointment = ['bookings', 'event', 'group', 'titleSuffix'];
    const group = [
      'hasPermissions',
      'memberStatistics',
      'places',
      'roles',
      'signupConditions',
    ];
    const booking = ['conflicts', 'involvedPersonsDomainObjects'];
    const sent: Record<string, readonly string[] | 'not sent'> = {};
    for (const operation of generatedOperations) {
      const found = findReadableOperation(operation.operationId);
      if (!found.ok) continue;
      for (const parameter of found.operation.queryParameters) {
        if (!parameter.name.startsWith('include')) continue;
        sent[`${operation.operationId} ${parameter.name}`] =
          parameter.kind === 'unsupported'
            ? 'not sent'
            : [...(parameter.values ?? [])].sort();
      }
    }
    expect(sent).toEqual({
      'get-bookings include[]': booking,
      'get-bookings-id include[]': booking,
      'get-calendars-appointments include[]': appointment,
      'get-calendars-appointments-appointmentId-startDate include[]':
        appointment,
      'get-calendars-calendarId-appointments include[]': appointment,
      'get-calendars-calendarId-appointments-appointmentId include[]':
        appointment,
      'get-calendars-calendarId-appointments-appointmentId-startDate include[]':
        appointment,
      'get-events include': 'not sent',
      'get-groups include[]': group,
      'get-groups-groupId include[]': group,
      'get-groups-id-meetings include': 'not sent',
      'get-groups-id-members include': 'not sent',
      'get-permissions-assignment-targets include[]': ['statistics'],
      'get-permissions-global-auths-authId-persons include': ['origins'],
      'get-persons include': 'not sent',
      'get-resource-masterdata include[]': 'not sent',
      'get-resources include[]': 'not sent',
      'get-resources-resourceId include[]': 'not sent',
      'get-songs include': 'not sent',
      'get-songs-songId include': 'not sent',
      'get-wiki-pages include[]': ['preview', 'text'],
    });
  });

  it('keeps the decisions about the query to allowed operations, frozen', () => {
    for (const operationId of Object.keys(sentQuery)) {
      expect(entryOf(operationId)?.allowed, operationId).toBe(true);
    }
    expect(Object.isFrozen(sentQuery)).toBe(true);
    for (const table of Object.values(sentQuery)) {
      expect(Object.isFrozen(table)).toBe(true);
      for (const decision of Object.values(table)) {
        if (typeof decision === 'object') {
          expect(Object.isFrozen(decision)).toBe(true);
        }
      }
    }
  });

  it('names a kind of object or none for every parameter that looks like an ID', () => {
    // Names such as personId, person_id, ids[], group_ids[], identifier,
    // pageIdentifier or wiki_guids[].
    const idLike = (name: string): boolean =>
      /(?:^|_)(?:ids?|identifiers?|guids?)(?:\[\])?$/u.test(name) ||
      /(?:Ids?|Identifiers?|Guids?)(?:\[\])?$/u.test(name);
    const missing: string[] = [];
    for (const operation of generatedOperations) {
      if (entryOf(operation.operationId)?.allowed !== true) continue;
      const table = Object.hasOwn(objectParameters, operation.operationId)
        ? objectParameters[operation.operationId]
        : undefined;
      for (const parameter of operation.parameters) {
        if (parameter.in !== 'path' && parameter.in !== 'query') continue;
        if (!idLike(parameter.name)) continue;
        if (table === undefined || !Object.hasOwn(table, parameter.name)) {
          missing.push(`${operation.operationId} ${parameter.name}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps the table of IDs to allowed operations and known kinds', () => {
    for (const [operationId, table] of Object.entries(objectParameters)) {
      expect(entryOf(operationId)?.allowed, operationId).toBe(true);
      for (const kind of Object.values(table)) {
        if (kind !== null) expect(objectDomains).toContain(kind);
      }
    }
    expect(Object.isFrozen(objectParameters)).toBe(true);
    for (const table of Object.values(objectParameters)) {
      expect(Object.isFrozen(table)).toBe(true);
    }
  });

  it('records the persons and groups that lists of the escape hatch ask for', () => {
    const objectOf = (operationId: string, name: string) => {
      const found = findReadableOperation(operationId);
      if (!found.ok) return undefined;
      return [
        ...found.operation.pathParameters,
        ...found.operation.queryParameters,
      ].find((parameter) => parameter.name === name)?.object;
    };
    expect(objectOf('get-persons', 'ids[]')).toBe('person');
    expect(objectOf('get-groups-members', 'ids[]')).toBe('group');
    expect(objectOf('get-bookings', 'person_id')).toBe('person');
    expect(objectOf('get-groups-id-members', 'person_id[]')).toBe('person');
    expect(objectOf('get-songs', 'ids[]')).toBe('song');
    expect(objectOf('get-groups', 'tag_ids[]')).toBeUndefined();
    expect(
      objectOf(
        'get-permissions-permissionDomainType-permissionDomainId',
        'domainId',
      ),
    ).toBeUndefined();
  });

  it('knows no operation outside the generated part', () => {
    expect(findReadableOperation('post-persons')).toEqual({
      ok: false,
      reason: 'unknown',
    });
  });
});
