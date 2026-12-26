/**
 * The classification of every GET operation of the generated part by hand
 * (ADR 0067). An operation is either allowed, with the sensitivity of its
 * answer, or excluded, with the reason. Allowed are the areas of Ecclium
 * and the rights, with the master data under the prefix of an area;
 * everything else is excluded. A test fails while an operation of the
 * generated part has no entry here, and the client refuses it until then.
 *
 * Where the OpenAPI document names the kind of a path parameter wrongly or
 * not at all, the entry gives it: a whole number, or the GUID of a wiki
 * page.
 *
 * @packageDocumentation
 */
import {
  allowed,
  type Classification,
  excluded,
  frozenObjectParameters,
  frozenSentQuery,
  type ObjectParameters,
  type SentQuery,
} from './types.js';

/**
 * The parameters in path and query of each allowed operation that hold
 * IDs, by hand, keyed by `operationId`: the kind of object each names, or
 * `null` for master data and other IDs outside the closed list of the
 * audit. The audit records the IDs a read of the escape hatch asks for
 * from the values the core checked (ADR 0028). A test fails while a
 * parameter of an allowed operation whose name looks like an ID has no
 * entry here. `domainId` stays `null`: the kind of object it names
 * depends on `domainType`.
 */
export const objectParameters: Readonly<Record<string, ObjectParameters>> =
  frozenObjectParameters({
    'get-agendatemplates-agendaId': { agendaId: null },
    'get-bookings': {
      person_id: 'person',
      'resource_ids[]': 'resource',
      'status_ids[]': null,
    },
    'get-bookings-id': { bookingId: 'booking' },
    'get-calendars-appointments': { 'calendar_ids[]': 'calendar' },
    'get-calendars-appointments-appointmentId-startDate': {
      appointmentId: 'appointment',
    },
    'get-calendars-appointments-templates-id': { templateId: null },
    'get-calendars-calendarId': { calendarId: 'calendar' },
    'get-calendars-calendarId-appointments': { calendarId: 'calendar' },
    'get-calendars-calendarId-appointments-appointmentId': {
      appointmentId: 'appointment',
      calendarId: 'calendar',
    },
    'get-calendars-calendarId-appointments-appointmentId-startDate': {
      appointmentId: 'appointment',
      calendarId: 'calendar',
    },
    'get-events-eventId-facts': { eventId: 'event' },
    'get-events-eventId-facts-factId': { eventId: 'event', factId: null },
    'get-events-eventId-services-serviceId-candidates': {
      eventId: 'event',
      serviceId: 'service',
    },
    'get-events-facts': { 'event_id[]': 'event', 'fact_id[]': null },
    'get-events-id': { eventId: 'event' },
    'get-events-id-agenda': { eventId: 'event' },
    'get-events-id-agenda-songs': { eventId: 'event' },
    'get-events-serviceId-candidates': { serviceId: 'service' },
    'get-group-agegroups-ageGroupId': { ageGroupId: null },
    'get-group-groupcategories-groupCategoryId': { groupCategoryId: null },
    'get-group-grouptypes-groupTypeId': { groupTypeId: null },
    'get-group-meetingtemplates-meetingTemplateId': { meetingTemplateId: null },
    'get-group-roles': { group_type_id: null },
    'get-group-roles-roleId': { roleId: null },
    'get-group-targetgroups-targetGroupId': { targetGroupId: null },
    'get-groups': {
      'agegroup_ids[]': null,
      'campus_ids[]': null,
      child_id: 'group',
      'group_category_ids[]': null,
      'group_status_ids[]': null,
      'group_type_ids[]': null,
      'ids[]': 'group',
      parent_id: 'group',
      'tag_ids[]': null,
      'target_group_ids[]': null,
    },
    'get-groups-groupId': { groupId: 'group' },
    'get-groups-groupId-children': {
      groupId: 'group',
      'agegroup_ids[]': null,
      'campus_ids[]': null,
      'group_category_ids[]': null,
      'group_status_ids[]': null,
      'group_type_ids[]': null,
      'ids[]': 'group',
      'tag_ids[]': null,
      'target_group_ids[]': null,
    },
    'get-groups-groupId-meetings-meetingId': {
      groupId: 'group',
      meetingId: null,
    },
    'get-groups-groupId-meetings-meetingId-members': {
      groupId: 'group',
      meetingId: null,
    },
    'get-groups-groupId-memberids': {
      groupId: 'group',
      'person_id[]': 'person',
      'role_ids[]': null,
    },
    'get-groups-groupId-memberpreview': { groupId: 'group' },
    'get-groups-groupId-members-personId': {
      groupId: 'group',
      personId: 'person',
    },
    'get-groups-groupId-members-personId-meetings': {
      groupId: 'group',
      personId: 'person',
    },
    'get-groups-groupId-members-statistics': {
      groupId: 'group',
      'group_type_role_ids[]': null,
    },
    'get-groups-groupId-parents': {
      groupId: 'group',
      'agegroup_ids[]': null,
      'campus_ids[]': null,
      'group_category_ids[]': null,
      'group_status_ids[]': null,
      'group_type_ids[]': null,
      'ids[]': 'group',
      'tag_ids[]': null,
      'target_group_ids[]': null,
    },
    'get-groups-hierarchies': {
      'agegroup_ids[]': null,
      'campus_ids[]': null,
      'group_category_ids[]': null,
      'group_status_ids[]': null,
      'group_type_ids[]': null,
      'ids[]': 'group',
      'tag_ids[]': null,
      'target_group_ids[]': null,
    },
    'get-groups-id-meetings': { groupId: 'group' },
    'get-groups-id-members': {
      groupId: 'group',
      'person_id[]': 'person',
      'role_ids[]': null,
    },
    'get-groups-id-roles': { groupId: 'group' },
    'get-groups-id-statistics': { groupId: 'group' },
    'get-groups-id-wiki-categories-pages': { groupId: 'group' },
    'get-groups-ids': {
      'agegroup_ids[]': null,
      'campus_ids[]': null,
      child_id: 'group',
      'group_category_ids[]': null,
      'group_status_ids[]': null,
      'group_type_ids[]': null,
      'ids[]': 'group',
      parent_id: 'group',
      'tag_ids[]': null,
      'target_group_ids[]': null,
    },
    'get-groups-members': { 'ids[]': 'group' },
    'get-permissions-assignment-targets': { groupId: 'group' },
    'get-permissions-global-auths-authId-assignment-summary': {
      authId: null,
      data_id: null,
    },
    'get-permissions-global-auths-authId-persons': {
      authId: null,
      data_id: null,
    },
    'get-permissions-internal-events-eventId': { eventId: 'event' },
    'get-permissions-internal-groups-groupId': { groupId: 'group' },
    'get-permissions-internal-groups-groupId-auths-authId-persons': {
      authId: null,
      groupId: 'group',
      data_id: null,
    },
    'get-permissions-internal-persons-id': { personId: 'person' },
    'get-permissions-locked': { groupId: 'group' },
    'get-permissions-origins-global-domainType-domainId': { domainId: null },
    'get-permissions-origins-global-group-roles-groupRoleId': {
      groupRoleId: null,
    },
    'get-permissions-origins-global-persons-personId': { personId: 'person' },
    'get-permissions-origins-internal-persons-personId': {
      personId: 'person',
      'group_ids[]': 'group',
    },
    'get-permissions-permissionDomainType': { domainId: null },
    'get-permissions-permissionDomainType-permissionDomainId': {
      domainId: null,
    },
    'get-person-relationshiptypes-id': { id: null },
    'get-person-sexes-id': { id: null },
    'get-persons': {
      'campus_ids[]': null,
      'ids[]': 'person',
      'status_ids[]': null,
    },
    'get-persons-id': { personId: 'person' },
    'get-persons-id-events': { personId: 'person' },
    'get-persons-id-events-id-services': {
      eventId: 'event',
      personId: 'person',
    },
    'get-persons-id-groups': { personId: 'person' },
    'get-persons-id-servicerequests': { personId: 'person' },
    'get-persons-id-servicerequests-id': {
      personId: 'person',
      requestId: null,
    },
    'get-persons-personId-relationships': { personId: 'person' },
    'get-resources-resourceId': { resourceId: 'resource' },
    'get-resources-resourceId-statistics': { resourceId: 'resource' },
    'get-resourcetypes-resourceTypeId': { resourceTypeId: null },
    'get-servicegroups-id': { serviceGroupId: null },
    'get-services-id': { serviceId: 'service' },
    'get-song-categories-id': { songCategoryId: null },
    'get-song-sources-id': { songSourceId: null },
    'get-songs': { 'ids[]': 'song', 'song_category_ids[]': null },
    'get-songs-songId': { songId: 'song' },
    'get-songs-songId-arrangements': { songId: 'song' },
    'get-songs-songId-arrangements-arrangementId': {
      arrangementId: null,
      songId: 'song',
    },
    'get-wiki-categories-id-pages': { wikiCategoryId: 'wiki_category' },
    'get-wiki-categories-id-pages-id-versions-id': {
      identifier: 'wiki_page',
      wikiCategoryId: 'wiki_category',
    },
    'get-wiki-categories-id-pages-identifier': {
      identifier: 'wiki_page',
      wikiCategoryId: 'wiki_category',
    },
    'get-wiki-categories-id-pages-identifier-versions': {
      identifier: 'wiki_page',
      wikiCategoryId: 'wiki_category',
    },
    'get-wiki-pages': { 'wiki_category_ids[]': 'wiki_category' },
    'get-wiki-search': { 'wiki_category_ids[]': 'wiki_category' },
  });

// The filters every list of groups takes.
const groupFilters: SentQuery = Object.freeze({
  'agegroup_ids[]': true,
  allow_posts: true,
  'campus_ids[]': true,
  'group_category_ids[]': true,
  'group_status_ids[]': true,
  'group_type_ids[]': true,
  has_active_chat: true,
  has_meeting_place: true,
  has_posts: true,
  'ids[]': true,
  is_open_for_members: true,
  limit: true,
  only_my_groups: true,
  page: true,
  query: true,
  'tag_ids[]': true,
  'target_group_ids[]': true,
  visibility: true,
  'weekdays[]': true,
  without_my_groups: true,
});

/**
 * Whether the core sends each parameter of the query of an allowed
 * operation, by hand, keyed by `operationId` (ADR 0081). Only what this
 * table sends goes out; a parameter or a value of an include without an
 * entry is never sent. A test fails while a parameter of the query of an
 * allowed operation, or a value of one of its includes, has no entry, so
 * that a new one from the facts waits for a decision.
 *
 * A value of an include is not sent when it reaches into an excluded area
 * (meeting requests, statistics of posts, tags), hangs persons on an
 * operation of the sensitivity `none` (resources) or gives an average age.
 */
export const sentQuery: Readonly<Record<string, SentQuery>> = frozenSentQuery({
  'get-bookings': {
    from: true,
    'include[]': { conflicts: true, involvedPersonsDomainObjects: true },
    person_id: true,
    query: true,
    'resource_ids[]': true,
    'status_ids[]': true,
    to: true,
  },
  'get-bookings-id': {
    'include[]': { conflicts: true, involvedPersonsDomainObjects: true },
  },
  'get-calendars-appointments': {
    'calendar_ids[]': true,
    from: true,
    'include[]': {
      bookings: true,
      event: true,
      group: true,
      meetingRequests: false,
      tags: false,
      titleSuffix: true,
    },
    query: true,
    to: true,
  },
  'get-calendars-appointments-appointmentId-startDate': {
    'include[]': {
      bookings: true,
      event: true,
      group: true,
      meetingRequests: false,
      tags: false,
      titleSuffix: true,
    },
  },
  'get-calendars-calendarId-appointments': {
    from: true,
    'include[]': {
      bookings: true,
      event: true,
      group: true,
      meetingRequests: false,
      tags: false,
      titleSuffix: true,
    },
    query: true,
    to: true,
  },
  'get-calendars-calendarId-appointments-appointmentId': {
    'include[]': {
      bookings: true,
      event: true,
      group: true,
      meetingRequests: false,
      tags: false,
      titleSuffix: true,
    },
  },
  'get-calendars-calendarId-appointments-appointmentId-startDate': {
    'include[]': {
      bookings: true,
      event: true,
      group: true,
      meetingRequests: false,
      tags: false,
      titleSuffix: true,
    },
  },
  'get-events': {
    canceled: true,
    direction: true,
    from: true,
    // A free text could name any include (ADR 0081).
    include: false,
    limit: true,
    page: true,
    to: true,
  },
  'get-events-facts': {
    'event_id[]': true,
    'fact_id[]': true,
    from: true,
    limit: true,
    page: true,
    to: true,
  },
  'get-group-roles': {
    group_type_id: true,
    responseFormat: true,
  },
  'get-groups': {
    ...groupFilters,
    child_id: true,
    'include[]': {
      averageMemberAge: false,
      hasPermissions: true,
      memberStatistics: true,
      places: true,
      publicPostsStatistic: false,
      roles: true,
      signupConditions: true,
      tags: false,
    },
    order_directions: false,
    order_fields: false,
    parent_id: true,
  },
  'get-groups-groupId': {
    'include[]': {
      averageMemberAge: false,
      hasPermissions: true,
      memberStatistics: true,
      places: true,
      publicPostsStatistic: false,
      roles: true,
      signupConditions: true,
      tags: false,
    },
  },
  'get-groups-groupId-children': {
    ...groupFilters,
  },
  'get-groups-groupId-memberids': {
    allowed_chat_users_only: true,
    allowed_chat_writers_only: true,
    comment: true,
    'group_member_statuses[]': true,
    member_start_date_after: true,
    member_start_date_before: true,
    'person_id[]': true,
    query: true,
    'role_ids[]': true,
  },
  'get-groups-groupId-memberpreview': {
    members_per_role: true,
  },
  'get-groups-groupId-members-statistics': {
    // Free text that names fields of a person or a membership (ADR 0081).
    'groupMemberFields[]': false,
    'group_type_role_ids[]': true,
    'personFields[]': false,
  },
  'get-groups-groupId-parents': {
    ...groupFilters,
  },
  'get-groups-grouped': {
    group_by: true,
    limit: true,
  },
  'get-groups-hierarchies': {
    ...groupFilters,
  },
  'get-groups-id-meetings': {
    direction: true,
    from: true,
    include: false,
    is_canceled: true,
    is_completed: true,
    limit: true,
    page: true,
    to: true,
  },
  'get-groups-id-members': {
    allowed_chat_users_only: true,
    allowed_chat_writers_only: true,
    comment: true,
    'group_member_statuses[]': true,
    include: false,
    limit: true,
    member_start_date_after: true,
    member_start_date_before: true,
    // Free text that names fields of a person to add or to sort by, and
    // the direction that goes with it (ADR 0081).
    'orderDirections[]': false,
    'orderFields[]': false,
    page: true,
    'personFields[]': false,
    'person_id[]': true,
    query: true,
    'role_ids[]': true,
  },
  'get-groups-id-wiki-categories-pages': {
    limit: true,
  },
  'get-groups-ids': {
    ...groupFilters,
    child_id: true,
    parent_id: true,
  },
  'get-groups-members': {
    'ids[]': true,
    with_deleted: true,
  },
  'get-permissions-assignment-targets': {
    authorization: true,
    cleanup: true,
    'domainTypes[]': true,
    groupId: true,
    'include[]': { statistics: true },
    limit: true,
    'order_directions[]': true,
    'order_fields[]': true,
    page: true,
    query: true,
  },
  'get-permissions-definitions': {
    scope: true,
  },
  'get-permissions-global-auths-authId-assignment-summary': {
    data_id: true,
  },
  'get-permissions-global-auths-authId-persons': {
    data_id: true,
    include: { origins: true },
    limit: true,
    page: true,
  },
  'get-permissions-internal-groups-groupId-auths-authId-persons': {
    data_id: true,
  },
  'get-permissions-locked': {
    groupId: true,
  },
  'get-permissions-origins-internal-persons-personId': {
    'group_ids[]': true,
  },
  'get-permissions-permissionDomainType': {
    domainId: true,
  },
  'get-persons': {
    // Filters by birthday would reveal the day the mask cuts to the year.
    birthday_after: false,
    birthday_before: false,
    'campus_ids[]': true,
    // Filters on fields the mask hides are not sent (ADR 0081).
    email: false,
    'email-exact': false,
    firstName: true,
    'ids[]': true,
    include: false,
    is_account_locked: true,
    is_archived: true,
    is_system_user: true,
    lastName: true,
    limit: true,
    nickName: true,
    page: true,
    query: true,
    'status_ids[]': true,
  },
  'get-persons-id-events': {
    from: true,
  },
  'get-persons-id-groups': {
    show_inactive_groups: true,
    show_overdue_groups: true,
    show_requested_or_waiting_memberships: true,
    show_to_delete_memberships: true,
  },
  'get-persons-id-servicerequests': {
    getAllInFuture: true,
    only_future: true,
  },
  'get-resource-masterdata': {
    'include[]': { involvedPersonsDomainObjects: false },
  },
  'get-resources': {
    'include[]': { involvedPersonsDomainObjects: false },
  },
  'get-resources-resourceId': {
    'include[]': { involvedPersonsDomainObjects: false },
  },
  'get-search': {
    'domain_types[]': true,
    query: true,
  },
  'get-songs': {
    'ids[]': true,
    include: false,
    key_of_arrangement: true,
    limit: true,
    name: true,
    page: true,
    practice: true,
    query: true,
    'song_category_ids[]': true,
  },
  'get-songs-songId': {
    include: false,
  },
  'get-whoami': {
    only_allow_authenticated: true,
  },
  'get-wiki-categories-id-pages-identifier': {
    version: true,
  },
  'get-wiki-pages': {
    'include[]': { preview: true, text: true },
    limit: true,
    'order_directions[]': true,
    'order_fields[]': true,
    page: true,
    preview_length: true,
    query: true,
    'wiki_category_ids[]': true,
  },
  'get-wiki-search': {
    query: true,
    'wiki_category_ids[]': true,
  },
});

/** The classification by hand, keyed by `operationId`. */
export const classification: Readonly<Record<string, Classification>> =
  Object.freeze({
    // Allowed: Persons and their relations. special: persons reveal
    // religious affiliation (ADR 0060, ADR 0064).
    'get-persons': allowed('special'),
    'get-persons-relationships': allowed('special'),
    'get-persons-id': allowed('special'),
    'get-persons-id-events': allowed('special'),
    'get-persons-id-events-id-services': allowed('special'),
    'get-persons-id-groups': allowed('special'),
    'get-persons-personId-relationships': allowed('special'),
    'get-persons-id-servicerequests': allowed('special'),
    'get-persons-id-servicerequests-id': allowed('special'),

    // Allowed: Groups and their members, meetings and statistics.
    // special, like persons.
    'get-groups': allowed('special'),
    'get-groups-grouped': allowed('special'),
    'get-groups-hierarchies': allowed('special'),
    'get-groups-ids': allowed('special'),
    'get-groups-members': allowed('special'),
    'get-groups-groupId': allowed('special'),
    'get-groups-groupId-children': allowed('special'),
    'get-groups-id-meetings': allowed('special'),
    'get-groups-groupId-meetings-meetingId': allowed('special'),
    'get-groups-groupId-meetings-meetingId-members': allowed('special'),
    'get-groups-groupId-memberids': allowed('special'),
    'get-groups-groupId-memberpreview': allowed('special'),
    'get-groups-id-members': allowed('special'),
    'get-groups-groupId-members-statistics': allowed('special'),
    'get-groups-groupId-members-personId': allowed('special'),
    'get-groups-groupId-members-personId-meetings': allowed('special'),
    'get-groups-groupId-parents': allowed('special', { groupId: 'integer' }),
    'get-groups-id-roles': allowed('special', { groupId: 'integer' }),
    'get-groups-id-statistics': allowed('special'),
    'get-groups-id-wiki-categories-pages': allowed('special'),

    // Allowed: Master data of persons and groups, which explain IDs in
    // their answers.
    'get-group-agegroups': allowed('none'),
    'get-group-agegroups-ageGroupId': allowed('none'),
    'get-group-groupcategories': allowed('none'),
    'get-group-groupcategories-groupCategoryId': allowed('none'),
    'get-group-grouptypes': allowed('none'),
    'get-group-grouptypes-groupTypeId': allowed('none'),
    'get-group-meetingtemplates': allowed('none'),
    'get-group-meetingtemplates-meetingTemplateId': allowed('none'),
    'get-group-memberstatus': allowed('none'),
    'get-group-roles': allowed('none'),
    'get-group-roles-roleId': allowed('none'),
    'get-group-targetgroups': allowed('none'),
    'get-group-targetgroups-targetGroupId': allowed('none'),
    'get-person-masterdata': allowed('none'),
    'get-person-relationshiptypes': allowed('none'),
    'get-person-relationshiptypes-id': allowed('none'),
    'get-person-sexes': allowed('none'),
    'get-person-sexes-id': allowed('none'),

    // Allowed: Rights of the account, of groups and of persons. special:
    // they name persons.
    'get-permissions-assignment-targets': allowed('special'),
    'get-permissions-definitions': allowed('special'),
    'get-permissions-global': allowed('special'),
    'get-permissions-global-auths-authId-assignment-summary':
      allowed('special'),
    'get-permissions-global-auths-authId-persons': allowed('special'),
    'get-permissions-global-person-summary': allowed('special'),
    'get-permissions-internal-events-eventId': allowed('special'),
    'get-permissions-internal-groups': allowed('special'),
    'get-permissions-internal-groups-groupId': allowed('special'),
    'get-permissions-internal-groups-groupId-auths-authId-persons':
      allowed('special'),
    'get-permissions-internal-persons-id': allowed('special'),
    'get-permissions-locked': allowed('special'),
    'get-permissions-origins-global-domainType-domainId': allowed('special'),
    'get-permissions-origins-global-group-roles-groupRoleId':
      allowed('special'),
    'get-permissions-origins-global-persons-personId': allowed('special'),
    'get-permissions-origins-internal-persons-personId': allowed('special'),
    'get-permissions-overview': allowed('special'),
    'get-permissions-permissionDomainType': allowed('special'),
    'get-permissions-permissionDomainType-permissionDomainId':
      allowed('special'),

    // Allowed: The account and the global search. The search finds
    // persons and groups.
    'get-search': allowed('special'),
    'get-whoami': allowed('personal'),

    // Allowed: Events, their agendas, facts and the persons a service
    // may take, with their master data and templates.
    'get-agendatemplates': allowed('none'),
    'get-agendatemplates-agendaId': allowed('none'),
    'get-event-masterdata': allowed('none'),
    'get-events': allowed('personal'),
    'get-events-facts': allowed('personal'),
    'get-events-id': allowed('personal'),
    'get-events-id-agenda': allowed('personal'),
    'get-events-id-agenda-songs': allowed('personal'),
    'get-events-eventId-facts': allowed('personal'),
    'get-events-eventId-facts-factId': allowed('personal'),
    // Names the absences of each person; the mask hides them unless the
    // operator shows them (ADR 0067).
    'get-events-eventId-services-serviceId-candidates': allowed('special'),
    'get-events-serviceId-candidates': allowed('special'),
    'get-eventtemplates': allowed('none'),

    // Allowed: Services and service groups.
    'get-servicegroups': allowed('none'),
    'get-servicegroups-id': allowed('none'),
    'get-services': allowed('none'),
    'get-services-id': allowed('none'),

    // Allowed: Calendars and appointments.
    'get-calendars': allowed('none'),
    'get-calendars-appointments': allowed('personal'),
    'get-calendars-appointments-templates': allowed('personal'),
    'get-calendars-appointments-templates-id': allowed('personal'),
    'get-calendars-appointments-appointmentId-startDate': allowed('personal'),
    'get-calendars-calendarId': allowed('none'),
    'get-calendars-calendarId-appointments': allowed('personal'),
    'get-calendars-calendarId-appointments-appointmentId': allowed('personal'),
    'get-calendars-calendarId-appointments-appointmentId-startDate':
      allowed('personal'),

    // Allowed: Resources, their types and master data, and bookings.
    'get-bookings': allowed('personal'),
    'get-bookings-id': allowed('personal'),
    'get-resource-masterdata': allowed('none'),
    'get-resources': allowed('none'),
    'get-resources-resourceId': allowed('none'),
    'get-resources-resourceId-statistics': allowed('none'),
    'get-resourcetypes': allowed('none'),
    'get-resourcetypes-resourceTypeId': allowed('none'),

    // Allowed: The wiki.
    'get-wiki-categories': allowed('personal'),
    'get-wiki-categories-id-pages': allowed('personal'),
    'get-wiki-categories-id-pages-identifier': allowed('personal', {
      identifier: 'guid',
    }),
    'get-wiki-categories-id-pages-identifier-versions': allowed('personal', {
      identifier: 'guid',
    }),
    'get-wiki-categories-id-pages-id-versions-id': allowed('personal', {
      identifier: 'guid',
    }),
    'get-wiki-pages': allowed('personal'),
    'get-wiki-search': allowed('personal'),

    // Allowed: Songs, their arrangements, categories and sources.
    'get-song-categories': allowed('none'),
    'get-song-categories-id': allowed('none'),
    'get-song-sources': allowed('none'),
    'get-song-sources-id': allowed('none'),
    'get-songs': allowed('none'),
    'get-songs-songId': allowed('none'),
    'get-songs-songId-arrangements': allowed('none'),
    'get-songs-songId-arrangements-arrangementId': allowed('none'),

    // Excluded, secret: Tokens, sign-in, secrets and codes that open
    // something, such as the login token of a person or the hash of a
    // public page.
    'get-captcha': excluded('secret'),
    'get-donation-receipt-access-token': excluded('secret'),
    'get-donation-receipt-access-token-pdf': excluded('secret'),
    'get-externallogins': excluded('secret'),
    'get-externallogins-id': excluded('secret'),
    'get-externallogins-id-oidc-start': excluded('secret'),
    'get-externallogins-id-oidc-test-state': excluded('secret'),
    'get-externallogins-id-saml-test-state': excluded('secret'),
    'get-grouphomepages': excluded('secret'),
    'get-grouphomepages-hash': excluded('secret'),
    'get-groups-groupId-grouphomepage': excluded('secret'),
    'get-groups-id-qrcodecheckin': excluded('secret'),
    'get-groups-id-qrcodecheckin-personId': excluded('secret'),
    'get-groups-id-qrcodecheckin-personId-pdf': excluded('secret'),
    'get-oauthclients': excluded('secret'),
    'get-persons-personId-devices': excluded('secret'),
    'get-persons-personId-devices-deviceId': excluded('secret'),
    'get-persons-id-external-logins': excluded('secret'),
    'get-persons-id-loginstring': excluded('secret'),
    'get-persons-id-logintoken': excluded('secret'),
    'get-persons-id-settings-twofactor': excluded('secret'),
    'get-persons-id-settings-twofactor-force': excluded('secret'),
    'get-publicgroups-id-hash': excluded('secret'),
    'get-sso-logins': excluded('secret'),

    // Excluded, csrf: The CSRF token.
    'get-csrftoken': excluded('csrf'),

    // Excluded, file: Files, documents and data sheets, also those an
    // operation generates.
    'get-files-domainType': excluded('file'),
    'get-files-domainType-domainIdentifier': excluded('file'),
    'get-files-id-meta': excluded('file'),
    'get-finance-transactions-nextdocumentnumber': excluded('file'),
    'get-groups-groupId-documenttemplates': excluded('file'),
    'get-persons-personId-information': excluded('file'),

    // Excluded, finance: Finances.
    'get-finance-accountclasses': excluded('finance'),
    'get-finance-accountclasses-id': excluded('finance'),
    'get-finance-accountgroups': excluded('finance'),
    'get-finance-accountgroups-id': excluded('finance'),
    'get-finance-accountingperiods': excluded('finance'),
    'get-finance-accountingperiods-id': excluded('finance'),
    'get-finance-accountingperiods-id-accounts-statements': excluded('finance'),
    'get-finance-accountingperiods-id-accounts-id-movements':
      excluded('finance'),
    'get-finance-accountingperiods-id-accounts-id-statements':
      excluded('finance'),
    'get-finance-accountingperiods-id-accounts-id-statements-id-movements':
      excluded('finance'),
    'get-finance-accountingperiods-id-bills': excluded('finance'),
    'get-finance-accountingperiods-id-userrules': excluded('finance'),
    'get-finance-accounts': excluded('finance'),
    'get-finance-accounts-id': excluded('finance'),
    'get-finance-accounttypes': excluded('finance'),
    'get-finance-accounttypes-id': excluded('finance'),
    'get-finance-bills-id': excluded('finance'),
    'get-finance-cashdiscounts': excluded('finance'),
    'get-finance-cashdiscounts-id': excluded('finance'),
    'get-finance-clients': excluded('finance'),
    'get-finance-clients-id': excluded('finance'),
    'get-finance-costcenters': excluded('finance'),
    'get-finance-costcenters-id': excluded('finance'),
    'get-finance-donators': excluded('finance'),
    'get-finance-donators-receipts': excluded('finance'),
    'get-finance-donators-donatorCoupleId': excluded('finance'),
    'get-finance-eubp-health': excluded('finance'),
    'get-finance-eubp-submissions': excluded('finance'),
    'get-finance-eubp-submissions-id': excluded('finance'),
    'get-finance-eubp-submissions-id-accounts': excluded('finance'),
    'get-finance-eubp-submissions-id-preview': excluded('finance'),
    'get-finance-masterdata': excluded('finance'),
    'get-finance-splittransactions-id': excluded('finance'),
    'get-finance-taxrates': excluded('finance'),
    'get-finance-taxrates-id': excluded('finance'),
    'get-finance-taxtypes': excluded('finance'),
    'get-finance-taxtypes-id': excluded('finance'),
    'get-finance-templates': excluded('finance'),
    'get-finance-templates-export': excluded('finance'),
    'get-finance-transactionpurposes': excluded('finance'),
    'get-finance-transactionpurposes-id': excluded('finance'),
    'get-finance-transactions': excluded('finance'),
    'get-finance-transactions-ids': excluded('finance'),
    'get-finance-transactions-summary': excluded('finance'),
    'get-finance-bills-id-electronic-invoice': excluded('finance'),
    'get-finance-donators-donatorCoupleId-receipts-delivery-preview':
      excluded('finance'),
    'get-finance-donators-donatorCoupleId-receipts-email-preview':
      excluded('finance'),
    'get-finance-transactions-id': excluded('finance'),

    // Excluded, log: Logs and histories.
    'get-groups-groupId-members-history': excluded('log'),
    'get-history': excluded('log'),
    'get-joblog': excluded('log'),
    'get-logs': excluded('log'),
    'get-logs-domain-types': excluded('log'),
    'get-logs-statistics-login': excluded('log'),
    'get-logs-id': excluded('log'),
    'get-sync-logs': excluded('log'),

    // Excluded, export: Exports.
    'get-events-ical': excluded('export'),
    'get-htmltemplates-templateId-export': excluded('export'),

    // Excluded, system: Settings of the system and of persons,
    // integrations, templates and jobs.
    'get-bulkletters': excluded('system'),
    'get-bulkletters-id': excluded('system'),
    'get-bulkletters-id-persons': excluded('system'),
    'get-config': excluded('system'),
    'get-dbfieldtypes': excluded('system'),
    'get-domainobjects': excluded('system'),
    'get-evangelischetermine-eventtypes': excluded('system'),
    'get-groups-groupId-members-routines': excluded('system'),
    'get-groups-groupId-newsletter-integrations': excluded('system'),
    'get-htmltemplates': excluded('system'),
    'get-htmltemplates-templateId': excluded('system'),
    'get-htmltemplates-templateId-html': excluded('system'),
    'get-htmltemplates-templateId-mjml': excluded('system'),
    'get-info': excluded('system'),
    'get-jobs': excluded('system'),
    'get-languages': excluded('system'),
    'get-newsletter-integrations': excluded('system'),
    'get-persons-id-settings': excluded('system'),
    'get-persons-id-settings-module': excluded('system'),
    'get-persons-id-settings-module-attribute': excluded('system'),
    'get-placeholders-email': excluded('system'),
    'get-placeholders-group-id': excluded('system'),
    'get-pollfornews': excluded('system'),
    'get-pr-masterdata': excluded('system'),
    'get-printers': excluded('system'),
    'get-profiles': excluded('system'),
    'get-profiles-church': excluded('system'),
    'get-queues-queue-jobgroups-jobGroup': excluded('system'),
    'get-registrationconfig-id': excluded('system'),
    'get-routines': excluded('system'),
    'get-routines-routineId': excluded('system'),
    'get-routines-routineId-runs': excluded('system'),
    'get-securitylevels': excluded('system'),
    'get-securitylevels-id': excluded('system'),
    'get-startpage': excluded('system'),
    'get-sync-adapters': excluded('system'),
    'get-sync-adapters-id': excluded('system'),
    'get-sync-conflicts': excluded('system'),
    'get-sync-conflicts-id': excluded('system'),
    'get-sync-entitymappings': excluded('system'),
    'get-sync-entitymappings-id': excluded('system'),
    'get-sync-executions': excluded('system'),
    'get-sync-externalsystems': excluded('system'),
    'get-sync-externalsystems-externalSystemId': excluded('system'),
    'get-sync-externalsystems-externalSystemId-fieldmappings':
      excluded('system'),
    'get-sync-externalsystems-id-fieldmappings-domaintype': excluded('system'),
    'get-sync-externalsystems-id-fieldmappings-domaintype-nosuggestions':
      excluded('system'),
    'get-sync-externalsystems-id-jobconfigs': excluded('system'),
    'get-sync-externalsystems-externalSystemId-jobconfigs-jobId':
      excluded('system'),
    'get-sync-externalsystems-externalSystemId-jobconfigs-jobId-executions-executionId':
      excluded('system'),
    'get-sync-externalsystems-externalSystemId-jobconfigs-jobId-filter':
      excluded('system'),
    'get-sync-externalsystems-externalSystemId-jobconfigs-jobId-properties':
      excluded('system'),
    'get-sync-jobconfigs': excluded('system'),
    'get-translations': excluded('system'),
    'get-translations-keysbytext': excluded('system'),
    'get-website-data': excluded('system'),
    'get-widgets-blog': excluded('system'),
    'get-widgets-rss': excluded('system'),

    // Excluded, care: Pastoral care and health: follow-ups, notes,
    // absences with their reasons and growth paths.
    'get-followups': excluded('care'),
    'get-followups-followUpId': excluded('care'),
    'get-groups-absences': excluded('care'),
    'get-groups-groupId-followups': excluded('care'),
    'get-groups-groupId-followups-statistics': excluded('care'),
    'get-groups-groupId-members-personId-followups': excluded('care'),
    'get-groups-id-members-id-followups-statistics': excluded('care'),
    'get-notes': excluded('care'),
    'get-person-growpaths': excluded('care'),
    'get-person-growpaths-id': excluded('care'),
    'get-persons-personId-absences': excluded('care'),
    'get-persons-personId-absences-id': excluded('care'),
    'get-persons-personId-followups': excluded('care'),
    'get-persons-personId-followups-statistics': excluded('care'),

    // Excluded, communication: Posts, comments, reactions, chat, meeting
    // requests and exchange requests between persons.
    'get-calendars-calendarId-appointments-appointmentId-meetingrequests':
      excluded('communication'),
    'get-calendars-calendarId-meetingrequest-candidates':
      excluded('communication'),
    'get-chat': excluded('communication'),
    'get-externalposts': excluded('communication'),
    'get-externalposts-instances-guid-channels-guid-posts-guid':
      excluded('communication'),
    'get-groups-groupId-posts': excluded('communication'),
    'get-groups-groupId-poststatistics': excluded('communication'),
    'get-persons-id-events-id-services-id-exchangerequests':
      excluded('communication'),
    'get-persons-id-events-id-services-id-exchangerequests-candidates':
      excluded('communication'),
    'get-persons-id-exchangerequests': excluded('communication'),
    'get-persons-personId-openmeetingrequests': excluded('communication'),
    'get-persons-personId-posts': excluded('communication'),
    'get-persons-personId-poststatistics': excluded('communication'),
    'get-post-groups': excluded('communication'),
    'get-post-hidden': excluded('communication'),
    'get-post-linkings': excluded('communication'),
    'get-post-reports': excluded('communication'),
    'get-post-search': excluded('communication'),
    'get-posts': excluded('communication'),
    'get-posts-postId': excluded('communication'),
    'get-posts-postId-comments': excluded('communication'),
    'get-posts-postId-comments-commentId-reactions': excluded('communication'),
    'get-posts-postId-reactions': excluded('communication'),

    // Excluded, scope: Outside the areas of Ecclium: master data across
    // areas, administration such as duplicates and the rules of dynamic
    // groups, public sign-up pages and subscriptions.
    'get-addresses-search': excluded('scope'),
    'get-addresses-domainType-domainIdentifier': excluded('scope'),
    'get-campuses': excluded('scope'),
    'get-campuses-id': excluded('scope'),
    'get-contactlabels': excluded('scope'),
    'get-contactlabels-id': excluded('scope'),
    'get-dbfields': excluded('scope'),
    'get-dbfields-fieldId': excluded('scope'),
    'get-dbfields-fieldId-options': excluded('scope'),
    'get-dbfields-fieldId-options-metadata': excluded('scope'),
    'get-departments': excluded('scope'),
    'get-dynamicgroups': excluded('scope'),
    'get-dynamicgroups-id-ruleset': excluded('scope'),
    'get-ccli-songs': excluded('scope'),
    'get-ccli-songs-songNumber': excluded('scope'),
    'get-dynamicgroups-id-status': excluded('scope'),
    'get-facts': excluded('scope'),
    'get-facts-id': excluded('scope'),
    'get-furtherlinks': excluded('scope'),
    'get-furtherlinks-furtherLinkId': excluded('scope'),
    'get-groups-groupId-memberfields': excluded('scope'),
    'get-groups-optins': excluded('scope'),
    'get-person-commentviewers': excluded('scope'),
    'get-person-commentviewers-id': excluded('scope'),
    'get-persons-duplicates': excluded('scope'),
    'get-persons-personid-merge-duplicateid': excluded('scope'),
    'get-persons-id-privacypolicy': excluded('scope'),
    'get-persons-personId-consentstatus': excluded('scope'),
    'get-publicgroups-id': excluded('scope'),
    'get-publicgroups-groupId-form': excluded('scope'),
    'get-publicgroups-groupId-possiblerequesters': excluded('scope'),
    'get-publicgroups-id-signoutdata': excluded('scope'),
    'get-repeatcalculation': excluded('scope'),
    'get-statuses': excluded('scope'),
    'get-statuses-id': excluded('scope'),
    'get-subscriptions-personId': excluded('scope'),
    'get-subscriptions-personId-subject': excluded('scope'),
    'get-subscriptions-personId-subject-subjectIdentifier': excluded('scope'),
    'get-tags-domainType': excluded('scope'),
    'get-tags-domainType-domainId': excluded('scope'),
    'get-tags-tagId': excluded('scope'),

    // Excluded, media: An answer that is not JSON: CSV, tables, HTML,
    // iCalendar, images or nothing.
    'get-calendars-calendarId-appointments-appointmentId-ical':
      excluded('media'),
    'get-churchquery-metadata': excluded('media'),
    'get-externallogins-oidc-callback': excluded('media'),
    'get-externallogins-id-oidc-callback': excluded('media'),
    'get-externallogins-externalLoginId-saml-login': excluded('media'),
    'get-externallogins-externalLoginId-saml-metadata': excluded('media'),
    'get-externallogins-externalLoginId-saml-sls': excluded('media'),
    'get-finance-accounts-csv': excluded('media'),
    'get-finance-accounts-export': excluded('media'),
    'get-finance-costcenters-export': excluded('media'),
    'get-finance-transactions-datevexport': excluded('media'),
    'get-finance-transactions-documentnumberavailable': excluded('media'),
    'get-finance-transactions-export': excluded('media'),
    'get-groups-groupId-documents-htmlTemplateId': excluded('media'),
    'get-groups-groupId-meetings-export': excluded('media'),
    'get-groups-groupId-members-export': excluded('media'),
    'get-groups-id-members-id-documents-id': excluded('media'),
    'get-images-fileId-hash': excluded('media'),
    'get-images-fileId-hash-queryParams': excluded('media'),
    'get-license-fetch': excluded('media'),
    'get-profiles-slugcheck-slug': excluded('media'),
    'get-publicgroups-signup-confirm-confirmationToken': excluded('media'),
    'get-saml-login': excluded('media'),
    'get-saml-metadata': excluded('media'),
    'get-sync-adapters-proxy': excluded('media'),
    'get-sync-externalsystems-externalSystemId-adapterproxy-uri':
      excluded('media'),
    'get-website-starttest': excluded('media'),

    // Excluded, birthdate: Lists of birthdays, which reveal the day and
    // month the mask cuts to the year.
    'get-persons-birthdays': excluded('birthdate'),

    // Excluded, deprecated: Marked as deprecated in the OpenAPI document.
    'get-calendars-calendarId-meetingrequestpersons': excluded('deprecated'),
    'get-events-eventId-services-serviceId-possiblepersons':
      excluded('deprecated'),
    'get-events-id-possiblepersonsforservice': excluded('deprecated'),
    'get-fields': excluded('deprecated'),
    'get-files-id-metadata': excluded('deprecated'),
    'get-finance-transactions-csv': excluded('deprecated'),
    'get-masterdata-person': excluded('deprecated'),
    'get-persons-search_old': excluded('deprecated'),
  });
