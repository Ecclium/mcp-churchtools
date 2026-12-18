import * as testkit from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import * as entry from './index.js';

// Every value the published interface hands out, so that a new or a
// removed export shows in the review as a change of this list. Types leave
// no trace at run time and are not listed.
const exportedValues = [
  'EccliumError',
  'agendaItemTypePattern',
  'approvalCountDays',
  'approvalQuotaKey',
  'assignmentsPageLimit',
  'bearerLastUseKey',
  'calendarDatePattern',
  'classify',
  'contentViolationKinds',
  'dataClassOf',
  'dataClasses',
  'dataKeyLength',
  'dateOrDateTimePattern',
  'dateTimePattern',
  'dayKeyPurposes',
  'defineTool',
  'defineWriteTool',
  'errorCodes',
  'groupMemberStatusPattern',
  'groupMembersPageLimit',
  'isApprovalQuotaKey',
  'isEccliumError',
  'isEventWindow',
  'isIsoDate',
  'isLastUseKey',
  'isListIds',
  'isModelOutputName',
  'isQuotaKey',
  'isRunQuotaKey',
  'isSearchDomainType',
  'isWikiPageGuid',
  'keyPurposes',
  'lastUseKeepDays',
  'maxAgendaItems',
  'maxAgendaNoteLength',
  'maxApiListValues',
  'maxApiTextLength',
  'maxAppointmentDates',
  'maxAppointmentDescriptionLength',
  'maxAppointmentLinkLength',
  'maxAppointments',
  'maxAssignmentsPage',
  'maxBookings',
  'maxCalendars',
  'maxEventAssignments',
  'maxEventDays',
  'maxEventDescriptionLength',
  'maxEventNoteLength',
  'maxEvents',
  'maxGroupMeetingTimeLength',
  'maxGroupMembersPage',
  'maxGroupNoteLength',
  'maxListIds',
  'maxNameLength',
  'maxPersonGroups',
  'maxPersonTitleLength',
  'maxPromptArgumentDescriptionLength',
  'maxPromptArguments',
  'maxPromptDescriptionLength',
  'maxPromptTextArgumentLength',
  'maxPromptTextLength',
  'maxPromptTitleLength',
  'maxPromptTools',
  'maxResources',
  'maxSealedQueueEntryLength',
  'maxSealedSnapshotLength',
  'maxSearchHits',
  'maxSearchTermLength',
  'maxServices',
  'maxSongArrangements',
  'maxSongKeyLength',
  'maxSongsPage',
  'maxWikiCategories',
  'maxWikiListPage',
  'maxWikiPreviewLength',
  'maxWikiSearchHits',
  'maxWikiTitleLength',
  'maxWriteQuotaKeyLength',
  'modelLimits',
  'normalizeSearchTerm',
  'objectKindOf',
  'objectKinds',
  'promptArgumentNamePattern',
  'promptNamePattern',
  'queueDecisionKinds',
  'quotaKeys',
  'refersTo',
  'runCountDays',
  'runQuotaDayOf',
  'runQuotaKey',
  'runWindowCount',
  'searchDomainTypes',
  'snapshotParts',
  'songsPageLimit',
  'wikiPageGuidPattern',
  'wikiPageListLimit',
  'writeIntentKinds',
  'writeQuotaKey',
  'writeResultSchema',
  'writeTargetKinds',
];

// Shows that the tests of the package run from source and reach the testkit
// through its package name (ADR 0022).
describe('@ecclium/mcp-churchtools-plugin-api', () => {
  it('loads its entry point and the testkit', () => {
    expect(entry).toBeTypeOf('object');
    expect(testkit).toBeTypeOf('object');
  });

  // The core and every tool share this module. A zod schema can be widened
  // after it is made, and a pattern recompiled in place, so the entry hands
  // out neither, only functions that make a new one on each call (ADR 0022).
  it('hands out exactly the listed values', () => {
    expect(Object.keys(entry).sort()).toEqual([...exportedValues].sort());
  });

  it('passes on no schema and no pattern as a value', () => {
    for (const [name, value] of Object.entries(entry) as [string, unknown][]) {
      expect(value, name).not.toBeInstanceOf(RegExp);
      expect(
        typeof value === 'object' && value !== null && 'safeParse' in value,
        name,
      ).toBe(false);
    }
  });

  it('makes a new pattern and a new schema on each call', () => {
    const makers = [
      entry.wikiPageGuidPattern,
      entry.groupMemberStatusPattern,
      entry.calendarDatePattern,
      entry.dateTimePattern,
      entry.agendaItemTypePattern,
      entry.dateOrDateTimePattern,
      entry.promptNamePattern,
      entry.promptArgumentNamePattern,
    ];
    for (const make of makers) {
      expect(make(), make.name).not.toBe(make());
    }
    const schema = entry.writeResultSchema();
    expect(entry.writeResultSchema()).not.toBe(schema);
  });
});
