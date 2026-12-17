import { describe, expect, it } from 'vitest';

import { holdBegun } from './begun.js';

// The lines `started` of writes, held back until every line is read.

describe('holdBegun', () => {
  it('passes every other line at once and a line started at the end, only without a line that ended it', () => {
    const seen: string[] = [];
    const begun = holdBegun(
      (event: {
        eventId: string;
        writeState?: 'started' | 'verified' | undefined;
      }) => {
        seen.push(`${event.eventId} ${event.writeState ?? '-'}`);
      },
    );
    begun.visit({ eventId: 'a', writeState: 'started' });
    begun.visit({ eventId: 'b', writeState: 'verified' });
    begun.visit({ eventId: 'b', writeState: 'started' });
    begun.visit({ eventId: 'a', writeState: 'verified' });
    begun.visit({ eventId: 'c', writeState: 'started' });
    // A line without a state of a write ends nothing.
    begun.visit({ eventId: 'c' });
    expect(seen).toEqual(['b verified', 'a verified', 'c -']);
    begun.finish();
    expect(seen).toEqual(['b verified', 'a verified', 'c -', 'c started']);
    // Once passed on, a line started is not passed again.
    begun.finish();
    expect(seen).toHaveLength(4);
  });
});
