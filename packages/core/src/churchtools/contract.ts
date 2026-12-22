/**
 * The schemas of the client as JSON Schema, for the local contract check
 * against the OpenAPI document of an instance (ADR 0057). The mode `input`
 * describes what ChurchTools may send; the mode `output` would mark every
 * object as closed and declare the other fields of an answer forbidden.
 * The body of a write is described in the mode `output`, as what the
 * client sends and nothing besides, together with the status of the answer
 * of success (ADR 0072).
 *
 * @packageDocumentation
 */
import { z } from 'zod';

import {
  agendaSchema,
  appointmentCreateBodySchema,
  appointmentCreatedSchema,
  appointmentListSchema,
  appointmentSchema,
  appointmentStateSchema,
  appointmentUpdateBodySchema,
  bookingCreateBodySchema,
  bookingCreatedSchema,
  bookingListSchema,
  bookingStateSchema,
  calendarListSchema,
  countedMetaSchema,
  eventAssignmentsSchema,
  eventListSchema,
  eventSchema,
  globalSearchSchema,
  groupListSchema,
  groupMemberListSchema,
  groupSchema,
  pagedMetaSchema,
  personGroupListSchema,
  personListSchema,
  personSchema,
  resourceListSchema,
  resourceTypeListSchema,
  rightValueSchema,
  serviceGroupListSchema,
  serviceListSchema,
  songListSchema,
  songSchema,
  visiblePersonsSchema,
  whoamiSchema,
  wikiCategoryListSchema,
  wikiPageCreateBodySchema,
  wikiPageCreatedSchema,
  wikiPageListSchema,
  wikiPageSchema,
  wikiPageUpdateBodySchema,
  wikiSearchSchema,
} from './schemas.js';

/**
 * Describes each operation of the client and each building block with its
 * schema, in a fixed order.
 *
 * @returns Method, path and JSON Schema of each entry.
 * @example
 * ```ts
 * describeContract().whoami.path; // '/api/whoami'
 * ```
 */
export function describeContract() {
  const schema = (value: z.ZodType) => z.toJSONSchema(value, { io: 'input' });
  const body = (value: z.ZodType) => z.toJSONSchema(value, { io: 'output' });
  return {
    whoami: {
      method: 'get',
      path: '/api/whoami',
      query: ['only_allow_authenticated'],
      response: schema(whoamiSchema),
    },
    permissions: {
      method: 'get',
      path: '/api/permissions/global',
      query: [],
      value: schema(rightValueSchema),
    },
    searchPersons: {
      method: 'get',
      path: '/api/persons',
      query: ['query', 'page', 'limit'],
      response: schema(personListSchema),
    },
    searchGroups: {
      method: 'get',
      path: '/api/groups',
      query: ['query', 'page', 'limit'],
      response: schema(groupListSchema),
    },
    person: {
      method: 'get',
      path: '/api/persons/{personId}',
      query: [],
      response: schema(personSchema),
    },
    personGroups: {
      method: 'get',
      path: '/api/persons/{personId}/groups',
      query: [],
      response: schema(personGroupListSchema),
    },
    group: {
      method: 'get',
      path: '/api/groups/{groupId}',
      query: [],
      response: schema(groupSchema),
    },
    groupMembers: {
      method: 'get',
      path: '/api/groups/{groupId}/members',
      query: ['page', 'limit'],
      response: schema(groupMemberListSchema),
    },
    wikiCategories: {
      method: 'get',
      path: '/api/wiki/categories',
      query: [],
      response: schema(wikiCategoryListSchema),
    },
    wikiPages: {
      method: 'get',
      path: '/api/wiki/pages',
      query: ['wiki_category_ids[]', 'page', 'limit'],
      response: schema(wikiPageListSchema),
    },
    // A page and one of its versions have the same form (F19).
    wikiPage: {
      method: 'get',
      path: '/api/wiki/categories/{categoryId}/pages/{identifier}',
      query: [],
      response: schema(wikiPageSchema),
    },
    wikiPageVersion: {
      method: 'get',
      path: '/api/wiki/categories/{categoryId}/pages/{identifier}/versions/{version}',
      query: [],
      response: schema(wikiPageSchema),
    },
    // The writes (ADR 0072): the body the client sends, and for a new page
    // the answer 201 it reads. The answer to a change is not read.
    wikiPageCreate: {
      method: 'post',
      path: '/api/wiki/categories/{categoryId}/pages',
      query: [],
      status: 201,
      request: body(wikiPageCreateBodySchema),
      response: schema(wikiPageCreatedSchema),
    },
    wikiPageUpdate: {
      method: 'patch',
      path: '/api/wiki/categories/{categoryId}/pages/{identifier}',
      query: [],
      status: 200,
      request: body(wikiPageUpdateBodySchema),
    },
    events: {
      method: 'get',
      path: '/api/events',
      query: ['from', 'to', 'limit'],
      response: schema(eventListSchema),
    },
    // One event read twice: for the event without its assignments, and
    // for its assignments without the event (ADR 0064).
    event: {
      method: 'get',
      path: '/api/events/{eventId}',
      query: [],
      response: schema(eventSchema),
    },
    eventAssignments: {
      method: 'get',
      path: '/api/events/{eventId}',
      query: [],
      response: schema(eventAssignmentsSchema),
    },
    // The persons of a page of assignments the account may see (ADR 0083).
    visiblePersons: {
      method: 'get',
      path: '/api/persons',
      query: ['ids[]', 'page', 'limit'],
      response: schema(visiblePersonsSchema),
    },
    eventAgenda: {
      method: 'get',
      path: '/api/events/{eventId}/agenda',
      query: [],
      response: schema(agendaSchema),
    },
    services: {
      method: 'get',
      path: '/api/services',
      query: [],
      response: schema(serviceListSchema),
    },
    serviceGroups: {
      method: 'get',
      path: '/api/servicegroups',
      query: [],
      response: schema(serviceGroupListSchema),
    },
    calendars: {
      method: 'get',
      path: '/api/calendars',
      query: [],
      response: schema(calendarListSchema),
    },
    appointments: {
      method: 'get',
      path: '/api/calendars/appointments',
      query: ['calendar_ids[]', 'from', 'to'],
      response: schema(appointmentListSchema),
    },
    appointment: {
      method: 'get',
      path: '/api/calendars/{calendarId}/appointments/{appointmentId}',
      query: [],
      response: schema(appointmentSchema),
    },
    // The writes of appointments and bookings (ADR 0072): the read for a
    // plan, the body the client sends, the answer 201 it reads, and the
    // deletes, which have neither body nor answer.
    appointmentState: {
      method: 'get',
      path: '/api/calendars/{calendarId}/appointments/{appointmentId}',
      query: ['include[]'],
      response: schema(appointmentStateSchema),
    },
    appointmentCreate: {
      method: 'post',
      path: '/api/calendars/{calendarId}/appointments',
      query: [],
      status: 201,
      request: body(appointmentCreateBodySchema),
      response: schema(appointmentCreatedSchema),
    },
    appointmentUpdate: {
      method: 'put',
      path: '/api/calendars/{calendarId}/appointments/{appointmentId}',
      query: [],
      status: 200,
      request: body(appointmentUpdateBodySchema),
    },
    appointmentDelete: {
      method: 'delete',
      path: '/api/calendars/{calendarId}/appointments/{appointmentId}',
      query: [],
      status: 204,
    },
    resources: {
      method: 'get',
      path: '/api/resources',
      query: [],
      response: schema(resourceListSchema),
    },
    resourceTypes: {
      method: 'get',
      path: '/api/resourcetypes',
      query: [],
      response: schema(resourceTypeListSchema),
    },
    bookings: {
      method: 'get',
      path: '/api/bookings',
      query: ['resource_ids[]', 'from', 'to'],
      response: schema(bookingListSchema),
    },
    bookingState: {
      method: 'get',
      path: '/api/bookings/{bookingId}',
      query: [],
      response: schema(bookingStateSchema),
    },
    bookingCreate: {
      method: 'post',
      path: '/api/bookings',
      query: [],
      status: 201,
      request: body(bookingCreateBodySchema),
      response: schema(bookingCreatedSchema),
    },
    bookingDelete: {
      method: 'delete',
      path: '/api/bookings/{bookingId}',
      query: [],
      status: 204,
    },
    songs: {
      method: 'get',
      path: '/api/songs',
      query: ['query', 'page', 'limit'],
      response: schema(songListSchema),
    },
    song: {
      method: 'get',
      path: '/api/songs/{songId}',
      query: [],
      response: schema(songSchema),
    },
    wikiSearch: {
      method: 'get',
      path: '/api/wiki/search',
      query: ['query', 'wiki_category_ids[]'],
      response: schema(wikiSearchSchema),
    },
    search: {
      method: 'get',
      path: '/api/search',
      query: ['query', 'domain_types[]'],
      response: schema(globalSearchSchema),
    },
    pagedMeta: { meta: schema(pagedMetaSchema) },
    countedMeta: { meta: schema(countedMetaSchema) },
  };
}
