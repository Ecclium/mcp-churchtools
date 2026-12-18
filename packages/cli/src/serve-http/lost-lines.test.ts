import { describe, expect, it } from 'vitest';

import { lostLinesLook } from './lost-lines.js';

// The line about lines the audit file lost, once a minute (ADR 0073).

describe('the look at the lost lines of the audit file', () => {
  it('writes the number since the last line, and nothing while none is new', () => {
    const lost = { count: 0 };
    const written: number[] = [];
    const look = lostLinesLook(
      () => lost.count,
      (count) => written.push(count),
    );
    look();
    lost.count = 3;
    look();
    look();
    lost.count = 5;
    look();
    expect(written).toEqual([3, 2]);
  });
});
