/**
 * The schemas of the answers of ChurchTools that the client reads
 * (ADR 0025, ADR 0057). `z.object` drops unknown keys; no schema transforms
 * a value. They carry no data classes: what the tools pass on gets its
 * classes in the tool schemas.
 *
 * @packageDocumentation
 */
import {
  agendaItemTypePattern,
  assignmentsPageLimit,
  calendarDatePattern,
  dateOrDateTimePattern,
  dateTimePattern,
  groupMembersPageLimit,
  groupMemberStatusPattern,
  isWikiPageGuid,
  maxAgendaItems,
  maxAgendaNoteLength,
  maxAppointmentDates,
  maxAppointmentDescriptionLength,
  maxAppointmentLinkLength,
  maxCalendars,
  maxEventAssignments,
  maxEventDescriptionLength,
  maxEventNoteLength,
  maxEvents,
  maxGroupMeetingTimeLength,
  maxGroupNoteLength,
  maxNameLength,
  maxResources,
  maxPersonTitleLength,
  maxSearchHits,
  maxServices,
  maxSongArrangements,
  maxSongKeyLength,
  maxWikiCategories,
  maxWikiPreviewLength,
  maxWikiTitleLength,
  songsPageLimit,
  wikiPageListLimit,
} from '@ecclium/mcp-churchtools-plugin-api';
import { z } from 'zod';

const count = z.number().int().nonnegative();

/**
 * `meta.pagination` of a list with pages (`docs/research/churchtools-api.md`,
 * F6). `meta.all`, where it appears, is not read.
 */
export const paginationSchema = z.object({
  total: count,
  limit: count,
  current: count,
  lastPage: count,
});

/** `meta` of a list with pages. */
export const pagedMetaSchema = z.object({ pagination: paginationSchema });

/** `meta` of a list without pages, which only counts (F6). */
export const countedMetaSchema = z.object({ count });

/**
 * Whether a string has no lone surrogate, without String#isWellFormed,
 * which the target of the compiler does not know. The writes of the client
 * check what they send with it as well (ADR 0072).
 *
 * @param text - Any string.
 * @returns Whether every surrogate is part of a pair.
 * @example
 * ```ts
 * wellFormed('\ud83d\ude00'); // true
 * wellFormed('\ud83d'); // false
 * ```
 */
export const wellFormed = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
};

const text = (max: number) =>
  z.string().max(max, { abort: true }).refine(wellFormed);

const id = z.number().int().positive();

/**
 * The answer of `GET /api/whoami` (`docs/research/churchtools-api.md`,
 * F18), only the fields the client passes on. `meta.simulatingUserId` must
 * be null or missing; the check for the anonymous person runs before it.
 */
export const whoamiSchema = z.object({
  data: z.object({
    id,
    guid: z.string().min(1).max(64, { abort: true }).refine(wellFormed),
    firstName: text(255),
    lastName: text(255),
    // Missing for an account that may not see persons: ChurchTools then
    // sends 17 fields of the person instead of 40, without the e-mail.
    email: text(254).nullable().optional(),
  }),
  meta: z.object({ simulatingUserId: z.null().optional() }).optional(),
});

/**
 * The most entries a search asks for: one more than it gives, so that a
 * further visible entry says there are more hits (ADR 0060).
 */
export const searchPageLimit = maxSearchHits + 1;

/**
 * The answer of `GET /api/persons` with `query`, only the fields a search
 * passes on (ADR 0060, `docs/research/churchtools-api.md`, F25, F32). The
 * names come without a security level and may be empty; `null` or a
 * missing name is an error, never a hit without a name. `meta` is not
 * read: whether its counts include persons the account may not see is
 * open (F26).
 */
export const personListSchema = z.object({
  data: z
    .array(z.object({ id, firstName: text(255), lastName: text(255) }))
    .max(searchPageLimit),
});

/**
 * The answer of `GET /api/persons` with `ids[]` for the persons of one page
 * of assignments, only their IDs: ChurchTools leaves out a person the
 * account may not see (F29, ADR 0083).
 */
export const visiblePersonsSchema = z.object({
  data: z.array(z.object({ id })).max(assignmentsPageLimit),
});

/**
 * The answer of `GET /api/groups` with `query`, only ID and name of each
 * group (ADR 0060, F25, F32). The name is the same top-level field at every
 * security level of groups.
 */
export const groupListSchema = z.object({
  data: z.array(z.object({ id, name: text(255) })).max(searchPageLimit),
});

/**
 * The answer of `GET /api/persons/{personId}`, only the four fields the
 * read passes on (ADR 0064, `docs/research/churchtools-api.md`, F32). The
 * names come without a security level and may be empty; `guid` and every
 * other field are not read.
 */
export const personSchema = z.object({
  data: z.object({
    id,
    firstName: text(maxNameLength),
    lastName: text(maxNameLength),
    isArchived: z.boolean(),
  }),
});

/**
 * The most groups of one person the client reads. ChurchTools lists them
 * in one answer without pages (F26); a longer list is no answer the client
 * knows. The read passes on the first 50 of them.
 */
export const maxPersonGroupEntries = 1000;

const memberStatus = z.string().regex(groupMemberStatusPattern());

/**
 * The answer of `GET /api/persons/{personId}/groups` without parameters,
 * only what the read passes on (ADR 0064, F34): of the group the
 * identifier in `domainIdentifier` and the name in `title`, and role and
 * status of the membership. The object `person`, whose names ChurchTools
 * leaves empty here, and `meta` are not read.
 */
export const personGroupListSchema = z.object({
  data: z
    .array(
      z.object({
        group: z.object({
          // Any text up to this length; only a plain whole number from 1
          // becomes the ID of the group, any other gives none (ADR 0064).
          domainIdentifier: z.string().max(maxNameLength, { abort: true }),
          title: text(maxNameLength),
        }),
        groupTypeRoleId: id,
        groupMemberStatus: memberStatus,
      }),
    )
    .max(maxPersonGroupEntries),
});

const calendarDate = z.string().regex(calendarDatePattern());

/**
 * The six details of the lowest security level of groups that the read
 * passes on (ADR 0064, F32), in the object `information`. Without that
 * level, ChurchTools leaves them out instead of sending `null`.
 */
const groupDetailsSchema = z.object({
  meetingTime: text(maxGroupMeetingTimeLength).nullable().optional(),
  note: text(maxGroupNoteLength).nullable().optional(),
  maxMembers: count.nullable().optional(),
  targetGroupId: id.nullable().optional(),
  dateOfFoundation: calendarDate.nullable().optional(),
  endDate: calendarDate.nullable().optional(),
});

const groupDetailKeys = Object.freeze(
  Object.keys(groupDetailsSchema.shape),
) as readonly (keyof z.output<typeof groupDetailsSchema>)[];

/**
 * The answer of `GET /api/groups/{groupId}`, only ID, name and the six
 * details (ADR 0064, F32). The details come all together or not at all: a
 * part of them is no form a probe has shown, so the client refuses it.
 * `settings.qrCodeCheckinAutomaticEmail`, the seventh field of the lowest
 * level, and every other field are not read.
 */
export const groupSchema = z.object({
  data: z.object({
    id,
    name: text(maxNameLength),
    information: groupDetailsSchema.refine((details) => {
      const present = groupDetailKeys.filter(
        (key) => details[key] !== undefined,
      ).length;
      return present === 0 || present === groupDetailKeys.length;
    }),
  }),
});

/**
 * One page of the answer of `GET /api/groups/{groupId}/members` without
 * `personFields[]` and `include`, only what the read passes on (ADR 0064,
 * F34): the ID and the names of the person, and role and status of the
 * membership. Of `meta`, only `pagination.lastPage` is read, for whether
 * another page follows; whether its counts include members the account
 * may not see is open (F26). A page with members must carry it.
 */
export const groupMemberListSchema = z
  .object({
    data: z
      .array(
        z.object({
          personId: id,
          person: z.object({
            domainAttributes: z.object({
              firstName: text(maxNameLength),
              lastName: text(maxNameLength),
            }),
          }),
          groupTypeRoleId: id,
          groupMemberStatus: memberStatus,
        }),
      )
      .max(groupMembersPageLimit),
    // Optional only for a page without members: whether ChurchTools sends
    // the pagination for a page behind the last one, no probe has shown
    // (F26). Such a page then says that no page follows.
    meta: z
      .object({ pagination: z.object({ lastPage: count }).optional() })
      .optional(),
  })
  .refine(
    (root) => root.meta?.pagination !== undefined || root.data.length === 0,
  );

const dateTime = z.string().regex(dateTimePattern());

/**
 * The most events the client asks for: one more than a list gives, so that
 * a further event says that more follow (ADR 0064).
 */
export const eventsRequestLimit = maxEvents + 1;

/**
 * The most events the client reads from one answer. Whether `limit` cuts
 * the list of events is not shown (F38): ChurchTools may send more than it
 * was asked for, up to this many. A longer list is no answer the client
 * knows.
 */
export const maxEventEntries = 1000;

// The calendar of an event, a reference of a domain (F37): only the
// identifier and the title. Any text up to this length as identifier; only
// a plain whole number from 1 becomes the ID of the calendar.
const calendarReference = z.object({
  domainIdentifier: z.string().max(maxNameLength, { abort: true }),
  title: text(maxNameLength),
});

const eventFields = {
  id,
  name: text(maxNameLength),
  startDate: dateTime,
  endDate: dateTime,
  isCanceled: z.boolean(),
  calendar: calendarReference,
};

/**
 * The answer of `GET /api/events` with `from`, `to` and `limit`, only the
 * fields a list passes on (ADR 0064, `docs/research/churchtools-api.md`,
 * F37). Note, description, the IDs of persons in `adminIds` and
 * `eventAdminIds`, the links of the calendar and `meta` are not read.
 */
export const eventListSchema = z.object({
  data: z.array(z.object(eventFields)).max(maxEventEntries),
});

/**
 * The answer of `GET /api/events/{eventId}` for the read of one event: the
 * fields of the list with note and description, never `eventServices`
 * (ADR 0064, F37). A note or description that is missing counts as none.
 */
export const eventSchema = z.object({
  data: z.object({
    ...eventFields,
    note: text(maxEventNoteLength).nullable().optional(),
    description: text(maxEventDescriptionLength).nullable().optional(),
  }),
});

/**
 * The answer of `GET /api/events/{eventId}` for the assignments: only
 * `eventServices`, each with the ID of the place, the service, both states,
 * the ID of the person and the names of the assigned person (ADR 0064,
 * F37). The person who requested it, its ID, the comment and every field of the event are not
 * read. An assignment may name no person: the ID and the names may then be
 * missing or `null`, and the core passes on no person. `name`, a name
 * without a person, is read only to tell a filled place from an open one
 * and never passed on, so its form is not checked. Both states may be
 * missing or `null` here; the client accepts that only for an open place.
 */
export const eventAssignmentsSchema = z.object({
  data: z.object({
    eventServices: z
      .array(
        z.object({
          id,
          serviceId: id,
          isAccepted: z.boolean().nullable().optional(),
          agreed: z.boolean().nullable().optional(),
          // Any whole number or null: ChurchTools sent a number below 1 for
          // a service that hides the names (F37).
          personId: z.number().int().nullable().optional(),
          name: z.unknown().nullable().optional(),
          person: z
            .object({
              domainAttributes: z.object({
                firstName: text(maxNameLength).nullable().optional(),
                lastName: text(maxNameLength).nullable().optional(),
              }),
            })
            .nullable()
            .optional(),
        }),
      )
      .max(maxEventAssignments),
  }),
});

const agendaSong = z.object({
  songId: id,
  arrangementId: id.nullable().optional(),
  title: text(maxNameLength),
  arrangement: text(maxNameLength).nullable().optional(),
});

/**
 * The answer of `GET /api/events/{eventId}/agenda`, only what the read
 * passes on (ADR 0064, F37): name, whether final, and of each item its
 * position, type, title, start, duration, whether it comes before the
 * event, its note and its song. `responsible` and `serviceGroupNotes`,
 * whose form is not known, and `meta` are not read. A name or title of
 * `null` counts as empty, a missing start, duration, note or song as none.
 */
export const agendaSchema = z.object({
  data: z.object({
    name: text(maxNameLength).nullable(),
    isFinal: z.boolean(),
    items: z
      .array(
        z.object({
          position: z.number().int(),
          type: z.string().regex(agendaItemTypePattern()),
          title: text(maxNameLength).nullable(),
          start: dateTime.nullable().optional(),
          duration: count.nullable().optional(),
          isBeforeEvent: z.boolean(),
          note: text(maxAgendaNoteLength).nullable().optional(),
          song: agendaSong.nullable().optional(),
        }),
      )
      .max(maxAgendaItems),
  }),
});

/**
 * The answer of `GET /api/services`, only ID, name, group and
 * `hidePersonName` of each service (ADR 0064, F37). Every account reads
 * it, without a right (F36).
 */
export const serviceListSchema = z.object({
  data: z
    .array(
      z.object({
        id,
        name: text(maxNameLength),
        serviceGroupId: id,
        hidePersonName: z.boolean(),
      }),
    )
    .max(maxServices),
});

/**
 * The answer of `GET /api/servicegroups`, only ID and name of each group
 * (ADR 0064, F37).
 */
export const serviceGroupListSchema = z.object({
  data: z.array(z.object({ id, name: text(maxNameLength) })).max(maxServices),
});

/**
 * The answer of `GET /api/calendars`, only ID, name and whether public or
 * private of each calendar (ADR 0064, F37). `randomUrl`, which may be the
 * secret part of a link to subscribe to the calendar, and `meta` are not
 * read.
 */
export const calendarListSchema = z.object({
  data: z
    .array(
      z.object({
        id,
        name: text(maxNameLength),
        isPublic: z.boolean(),
        isPrivate: z.boolean(),
      }),
    )
    .max(maxCalendars),
});

/**
 * The most appointments or bookings the client reads from one answer.
 * Neither list takes `limit` (F35), so ChurchTools gives every entry of the
 * span. A longer list is no answer the client knows.
 */
export const maxSpanEntries = 1000;

// The start and end of an appointment or a booking: the form with time the
// probe saw, or a day alone, which an entry for whole days may have.
const dayOrDateTime = z.string().regex(dateOrDateTimePattern());

const span = z.object({ startDate: dayOrDateTime, endDate: dayOrDateTime });

// The fields of an appointment a list and a single read pass on, in
// `appointment.base` of a list and in `appointment` of a single read (F37).
// Of the calendar only its ID, of the place only its name: the rest of the
// calendar holds randomUrl, the rest of the place street, town and
// coordinates (ADR 0064). A missing subtitle, place or name of a place
// counts as none.
const appointmentFields = {
  id,
  title: text(maxNameLength),
  subtitle: text(maxNameLength).nullable().optional(),
  allDay: z.boolean(),
  calendar: z.object({ id }),
  address: z
    .object({ name: text(maxNameLength).nullable().optional() })
    .nullable()
    .optional(),
};

/**
 * The answer of `GET /api/calendars/appointments` with `calendar_ids[]`,
 * `from` and `to`: of each entry only `appointment.base` and the start and
 * end in `appointment.calculated` (ADR 0064, F37). The copies `base` and
 * `calculated` above `appointment`, which the document of the instance
 * marks as deprecated, are not read, and neither are the start and end of
 * the series in `base`.
 */
export const appointmentListSchema = z.object({
  data: z
    .array(
      z.object({
        appointment: z.object({
          base: z.object(appointmentFields),
          calculated: span,
        }),
      }),
    )
    .max(maxSpanEntries),
});

/**
 * The answer of `GET /api/calendars/{calendarId}/appointments/{appointmentId}`:
 * the fields of a list with description, link and version from `appointment`, and
 * the start and end of each date in `calculatedDates` (ADR 0064, F37). The
 * probe saw an object whose keys have no known form, so only its values
 * are read; an empty list, which ChurchTools may send for no dates, counts
 * like an empty object. `additionalInfos` is not read.
 */
export const appointmentSchema = z.object({
  data: z.object({
    appointment: z.object({
      ...appointmentFields,
      description: text(maxAppointmentDescriptionLength).nullable().optional(),
      link: text(maxAppointmentLinkLength).nullable().optional(),
      // The base a change names (F42).
      version: count,
    }),
    calculatedDates: z.union([
      z.array(span).max(maxAppointmentDates),
      z
        .record(z.string(), span)
        .refine((dates) => Object.keys(dates).length <= maxAppointmentDates),
    ]),
  }),
});

/**
 * The answer of `GET /api/resources`, only ID, name and type of each
 * resource (ADR 0064, F37) and whether it approves requests by itself
 * (ADR 0084). The IDs of persons in `adminIds` and `randomString` are not
 * read. Without a clear `isAutoAccept` the list still reads, and the write
 * guard takes the resource as one that may approve by itself.
 */
export const resourceListSchema = z.object({
  data: z
    .array(
      z.object({
        id,
        name: text(maxNameLength),
        resourceTypeId: id,
        isAutoAccept: z.boolean().optional().catch(undefined),
      }),
    )
    .max(maxResources),
});

/**
 * The answer of `GET /api/resourcetypes`, only ID and name of each type
 * (ADR 0064, F37).
 */
export const resourceTypeListSchema = z.object({
  data: z.array(z.object({ id, name: text(maxNameLength) })).max(maxResources),
});

/**
 * The answer of `GET /api/bookings` with `resource_ids[]`, `from` and `to`:
 * of each entry only ID, title, resource, state and appointment from
 * `booking.base` and the start and end in `booking.calculated` (ADR 0064,
 * F37). The person who answered the booking, the whole resource, the
 * caption, description, place and note and the three keys above `booking`
 * are not read.
 */
export const bookingListSchema = z.object({
  data: z
    .array(
      z.object({
        booking: z.object({
          base: z.object({
            id,
            title: text(maxNameLength),
            resourceId: id,
            statusId: count,
            // Any whole number or none: only a whole number from 1 counts
            // as the ID of an appointment.
            appointmentId: z.number().int().nullable().optional(),
          }),
          calculated: span,
        }),
      }),
    )
    .max(maxSpanEntries),
});

// The fields of a song a search and a single read pass on (ADR 0064,
// F37): of the category only its name, of each arrangement ID, name, key
// and whether default. Files, links, sources, notes, `meta` and the rest
// of the category are not read. A missing author, copyright, CCLI number
// or key counts as none.
const songFields = {
  id,
  name: text(maxNameLength),
  category: z.object({ name: text(maxNameLength) }),
  author: text(maxNameLength).nullable().optional(),
  copyright: text(maxNameLength).nullable().optional(),
  ccli: text(maxNameLength).nullable().optional(),
  arrangements: z
    .array(
      z.object({
        id,
        name: text(maxNameLength),
        key: text(maxSongKeyLength).nullable().optional(),
        isDefault: z.boolean(),
      }),
    )
    .max(maxSongArrangements),
};

/**
 * The answer of `GET /api/songs` with `query`, `page` and `limit`, only the
 * fields a search passes on (ADR 0064, F37, F38). Of `meta` only
 * `pagination.lastPage` is read: whether its counts include songs the
 * account may not see is not shown.
 */
export const songListSchema = z
  .object({
    data: z.array(z.object(songFields)).max(songsPageLimit),
    // Optional only for a page without songs, as for the members of a
    // group: a page behind the last one then says that no page follows.
    meta: z
      .object({ pagination: z.object({ lastPage: count }).optional() })
      .optional(),
  })
  .refine(
    (root) => root.meta?.pagination !== undefined || root.data.length === 0,
  );

/** The answer of `GET /api/songs/{songId}`, the same fields as a search. */
export const songSchema = z.object({ data: z.object(songFields) });

/**
 * The most hits the client reads from one answer of the search in the wiki
 * or the global search. Neither takes `page` or `limit` (F35), and whether
 * ChurchTools limits their hits is not shown (F40). A longer list is no
 * answer the client knows.
 */
export const maxSearchEntries = 1000;

// The type and identifier of a hit, which the client checks, and its title
// (F25, F40). The links, the icon, the infos and the initials are not read.
const searchHitFields = {
  domainType: text(64),
  domainIdentifier: text(255),
};

/**
 * The answer of `GET /api/search` with `query` and one type in
 * `domain_types[]`, only type, identifier and title of each hit (ADR 0064,
 * F40). `domainAttributes`, which holds both names of a person, is not
 * read. The title takes the length of the name of a person; the client
 * checks the shorter length of the other types.
 */
export const globalSearchSchema = z.object({
  data: z
    .array(z.object({ ...searchHitFields, title: text(maxPersonTitleLength) }))
    .max(maxSearchEntries),
});

/**
 * The answer of `GET /api/wiki/search` with `query` and at most one ID in
 * `wiki_category_ids[]`: type, identifier, title, the ID of the category in
 * `domainAttributes` and the preview of each hit (ADR 0064, F40). The
 * category may be missing, `null` or an empty list, which PHP writes for
 * an empty map; the client then names none. A missing preview counts as
 * none.
 */
export const wikiSearchSchema = z.object({
  data: z
    .array(
      z.object({
        ...searchHitFields,
        title: text(maxWikiTitleLength),
        domainAttributes: z
          .union([
            z.object({
              wikiCategoryId: z.number().int().nullable().optional(),
            }),
            z.array(z.never()).max(0),
          ])
          .nullable()
          .optional(),
        preview: text(maxWikiPreviewLength).nullable().optional(),
      }),
    )
    .max(maxSearchEntries),
});

/**
 * The longest text of a wiki page the client reads, in UTF-16 code units.
 * The limit of the answer bounds it as well; a tool passes the text on in
 * parts.
 */
export const maxWikiTextLength = 2_000_000;

const pageGuid = z.string().refine(isWikiPageGuid);

/**
 * The answer of `GET /api/wiki/categories`, only ID and name of each
 * category. The gates of the probes read both, among other fields, before
 * every run against the test instance and refuse any other form
 * (`docs/research/churchtools-api.md`, «Kategorien des Wikis»). More than
 * {@link maxWikiCategories} is no answer the client knows.
 */
export const wikiCategoryListSchema = z.object({
  data: z
    .array(z.object({ id, name: text(maxWikiTitleLength) }))
    .max(maxWikiCategories),
});

/**
 * The answer of `GET /api/wiki/pages` for one category, only the fields a
 * list passes on (F6, F9, «Kennung einer Seite», «Listen ohne Text»).
 * `meta.createdPerson` and `meta.modifiedPerson`, which carry names of
 * persons, are not read (ADR 0057). Of `meta` of an entry only
 * `modifiedDate` is read, for the checks of the core (ADR 0033); an entry
 * without it, or with a value of another form, still passes, and the
 * client gives no date for it.
 */
export const wikiPageListSchema = z.object({
  data: z
    .array(
      z.object({
        guid: pageGuid,
        title: text(maxWikiTitleLength),
        isMarkdown: z.boolean(),
        version: id,
        // Read as anything, so that a meta of another form, such as an
        // empty list, keeps the list working; the client takes only the
        // date from it.
        meta: z.unknown().optional(),
      }),
    )
    .max(wikiPageListLimit),
  meta: pagedMetaSchema,
});

/**
 * The category a page names in an answer, of which the client reads only
 * the ID. ChurchTools has a category 0 for its own pages, so 0 is read as
 * well; the client compares the ID with the category of its request.
 */
const pageCategory = z.object({ id: z.number().int().nonnegative() });

/**
 * The answer of `GET /api/wiki/categories/{id}/pages/{guid}` and of one
 * version of a page, which has the same form (F19). `text` may be null for
 * a page without text; the client reads it as empty. The GUID comes from
 * the request, so the answer need not repeat it. `wikiCategory` names the
 * category the page is in, which the client checks against the category
 * of the request (F49, ADR 0072).
 */
export const wikiPageSchema = z.object({
  data: z.object({
    title: text(maxWikiTitleLength),
    isMarkdown: z.boolean(),
    version: id,
    text: text(maxWikiTextLength).nullable(),
    wikiCategory: pageCategory,
  }),
});

/**
 * The answer 201 of `POST /api/wiki/categories/{id}/pages`: the page that
 * was created, of which the client reads only GUID, title, version and
 * format (F16), and the category, which the client checks as for a read.
 * The text is the one the client sent and is not read again here; the read
 * after the write compares it (ADR 0072).
 */
export const wikiPageCreatedSchema = z.object({
  data: z.object({
    guid: pageGuid,
    title: text(maxWikiTitleLength),
    isMarkdown: z.boolean(),
    version: id,
    wikiCategory: pageCategory,
  }),
});

/**
 * The most bytes of the text of a page that the client writes, in UTF-8.
 * The ContentPolicy holds every text to its own limit first; this one
 * bounds what the client sends even without it (ADR 0072).
 */
export const maxWikiWriteBytes = 64 * 1024;

/**
 * The body of `POST /api/wiki/categories/{id}/pages`, exactly as the client
 * sends it: title, text and always `isMarkdown: true`, because a page made
 * without it is no Markdown page (F16) and Ecclium writes no HTML. For the
 * contract check; the client checks its values before it builds the body.
 */
export const wikiPageCreateBodySchema = z.object({
  title: z.string().min(1).max(maxWikiTitleLength),
  text: z.string().min(1),
  isMarkdown: z.literal(true),
});

/**
 * The body of `PATCH /api/wiki/categories/{id}/pages/{guid}`, exactly as
 * the client sends it: only the text. A title in the body changes nothing
 * («Titel einer Seite»), and the format of a page stays as it is.
 */
export const wikiPageUpdateBodySchema = z.object({
  text: z.string().min(1),
});

/**
 * The most additional dates or exceptions of an appointment or a booking
 * the client reads. It only counts them: a single appointment or booking
 * has none.
 */
const maxSeriesDates = 1000;

/**
 * An appointment as ChurchTools stores it, in `data.appointment` of a read
 * and in `data` of the answer 201 to creating one (F42): the fields the
 * write guard compares and sends again, and its version. Of what the client
 * never sends back (F41), the series, an address, an image, a group for
 * sign-ups and the person on whose behalf it was entered, only whether
 * there is one counts, so their values are not read as text (ADR 0072).
 */
export const storedAppointmentSchema = z.object({
  id,
  version: count,
  calendar: z.object({ id }),
  title: text(maxNameLength),
  subtitle: text(maxNameLength).nullable().optional(),
  description: text(maxAppointmentDescriptionLength).nullable().optional(),
  startDate: dayOrDateTime,
  endDate: dayOrDateTime,
  allDay: z.boolean(),
  isInternal: z.boolean(),
  repeatId: count,
  additionals: z.array(z.unknown()).max(maxSeriesDates).optional(),
  exceptions: z.array(z.unknown()).max(maxSeriesDates).optional(),
  address: z.unknown().nullable().optional(),
  link: text(maxAppointmentLinkLength).nullable().optional(),
  image: z.unknown().nullable().optional(),
  signup: z.unknown().nullable().optional(),
  onBehalfOfPid: z.number().int().nullable().optional(),
  // Only the ID of the account that created the appointment (F44): the
  // write guard moves only appointments its own account created.
  meta: z
    .object({ createdPerson: z.object({ id }).nullable().optional() })
    .optional(),
});

/**
 * The answer of `GET /api/calendars/{calendarId}/appointments/{appointmentId}`
 * with `include[]` for events, bookings and invitations, read for a plan:
 * the stored appointment, each date as a map of unknown values and
 * `additionalInfos` as an unknown value, since the form of what an
 * `include[]` adds is not shown by a probe. The client looks for lists and
 * objects that hold a value in them, and in the keys of `data` and of the
 * appointment that this schema drops (ADR 0072).
 */
export const appointmentStateSchema = z.object({
  data: z.object({
    appointment: storedAppointmentSchema,
    additionalInfos: z.unknown().optional(),
    calculatedDates: z.union([
      z.array(z.record(z.string(), z.unknown())).max(maxAppointmentDates),
      z
        .record(z.string(), z.record(z.string(), z.unknown()))
        .refine((dates) => Object.keys(dates).length <= maxAppointmentDates),
    ]),
  }),
});

/** The answer 201 of `POST /api/calendars/{calendarId}/appointments` (F42). */
export const appointmentCreatedSchema = z.object({
  data: storedAppointmentSchema,
});

/**
 * A booking as ChurchTools stores it, in `data.booking` of a read and in
 * `data` of the answer 201 to requesting one (F42): the fields the write
 * guard compares, its state and its version, and whether it is part of a
 * series or of an appointment, which a booking of Ecclium never is.
 */
export const storedBookingSchema = z.object({
  id,
  version: count,
  resourceId: id,
  title: text(maxNameLength),
  description: text(maxAppointmentDescriptionLength).nullable().optional(),
  startDate: dayOrDateTime,
  endDate: dayOrDateTime,
  statusId: count,
  repeatId: count,
  appointmentId: z.number().int().nullable().optional(),
});

/** The answer of `GET /api/bookings/{bookingId}`, read for a plan (F42). */
export const bookingStateSchema = z.object({
  data: z.object({ booking: storedBookingSchema }),
});

/** The answer 201 of `POST /api/bookings` (F42, F45). */
export const bookingCreatedSchema = z.object({ data: storedBookingSchema });

// A start or an end the client sends: a time in UTC, never a day alone,
// because whole days are not shown by a probe (ADR 0072).
const sentDateTime = z.string().regex(dateTimePattern());

// One whole number the client always sends, as an integer of the range of
// that number, so that the contract check compares it with the integer
// the document declares; a literal would be described as any number.
const always = (value: number) => z.int().min(value).max(value);

/**
 * The body of `POST /api/calendars/{calendarId}/appointments`, exactly as
 * the client sends it: a single appointment like the one of the probe
 * (F41, F42), never a series, an event, an invitation or a booking, and
 * never only for signed-in persons, and without a subtitle. A missing
 * description is left out, as the probe left it out of a `PUT` (F41). For
 * the contract check.
 */
export const appointmentCreateBodySchema = z.object({
  title: z.string().min(1).max(maxNameLength),
  description: z
    .string()
    .min(1)
    .max(maxAppointmentDescriptionLength)
    .optional(),
  startDate: sentDateTime,
  endDate: sentDateTime,
  isInternal: z.literal(false),
  repeatId: always(0),
});

/**
 * The body of `PUT /api/calendars/{calendarId}/appointments/{appointmentId}`,
 * exactly as the client sends it. ChurchTools replaces the whole
 * appointment and empties every field left out (F41), so the body carries
 * every field the probe sent, subtitle and `isInternal` as read before.
 */
export const appointmentUpdateBodySchema = z.object({
  title: z.string().min(1).max(maxNameLength),
  subtitle: z.string().min(1).max(maxNameLength).optional(),
  description: z
    .string()
    .min(1)
    .max(maxAppointmentDescriptionLength)
    .optional(),
  startDate: sentDateTime,
  endDate: sentDateTime,
  isInternal: z.boolean(),
  repeatId: always(0),
});

/**
 * The body of `POST /api/bookings`, exactly as the client sends it: always
 * a request (`statusId` 1), which the managers of the resource approve in
 * ChurchTools (F45), not shown in the calendar, and without a series.
 */
export const bookingCreateBodySchema = z.object({
  resourceId: id,
  title: z.string().min(1).max(maxNameLength),
  description: z
    .string()
    .min(1)
    .max(maxAppointmentDescriptionLength)
    .optional(),
  startDate: sentDateTime,
  endDate: sentDateTime,
  statusId: always(1),
  showInCal: z.literal(false),
});

/**
 * An ID in the list of a right. ChurchTools 3.137 lists 0 next to other IDs,
 * for categories of the wiki, songs and comments, stations and campus; older
 * tables count from 0. A 0 is an ID like any other and never means «all»
 * (ADR 0057).
 */
const rightId = z.number().int().nonnegative();

/** The value of one right: a boolean or a list of IDs (F5, F30). */
export const rightValueSchema = z.union([
  z.boolean(),
  z.array(rightId).max(10_000),
]);
