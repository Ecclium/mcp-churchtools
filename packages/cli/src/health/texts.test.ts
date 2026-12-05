import { describe, expect, it } from 'vitest';

import { maxOutputLength } from '../output/index.js';
import { isTextLine } from '../send.js';
import {
  healthTexts,
  httpStatusText,
  runnerHealthyText,
  runnerStaleText,
} from './texts.js';

const all: readonly string[] = [
  ...Object.values(healthTexts),
  httpStatusText(403),
  httpStatusText(503),
  ...[0, 1, 2, 59].map((minutes) => runnerHealthyText(minutes, 50)),
  ...[51, 1440].map((minutes) => runnerStaleText(minutes, 50)),
];

// The same rules as for the other texts of the command line
// (output/texts.test.ts).
const allowed = /^[ -~«»‹›äöüÄÖÜ]+$/;

describe('the texts of ecclium health', () => {
  it('keep every line to one line of allowed characters', () => {
    for (const line of all) {
      expect(isTextLine(line, maxOutputLength), line).toBe(true);
      expect(line, line).toMatch(allowed);
    }
  });

  it('follow the rules of the brand', () => {
    for (const line of all) {
      expect(line, line).not.toMatch(/[ß—–!"„“”'‚‘’]/);
      expect(line.split('‹').length, line).toBe(line.split('›').length);
      expect(line, line).not.toMatch(/\b(du|dein|deine|dich|dir)\b/i);
    }
  });

  it('name no path, host or address, only variables', () => {
    for (const line of all) {
      expect(line, line).not.toMatch(/\/data|127\.0\.0\.1|example/);
    }
  });

  it('say minutes as a person does', () => {
    expect(runnerHealthyText(0, 50)).toContain('vor weniger als einer Minute');
    expect(runnerHealthyText(1, 50)).toContain('vor 1 Minute ');
    expect(runnerStaleText(72, 50)).toContain(
      'zuletzt vor 72 Minuten geschrieben, erlaubt sind 50 Minuten.',
    );
  });
});
