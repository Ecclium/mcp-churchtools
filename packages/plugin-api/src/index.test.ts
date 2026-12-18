import * as testkit from '@ecclium/mcp-churchtools-testkit';
import { describe, expect, it } from 'vitest';

import * as entry from './index.js';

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
