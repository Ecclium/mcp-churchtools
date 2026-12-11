import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  authLineOutcomes,
  healthPath,
  httpMetricNames,
  metricsPath,
  rateLimitKinds,
  readyPath,
} from '../packages/server/src/http/index.ts';

// The page for operators of the server over HTTP names the paths without
// a sign-in and every metric (ADR 0073). These checks hold page and code
// together in both directions: what the page shows must exist in the
// code, and what the code writes must stand on the page.

const page = readFileSync(
  new URL('../docs/betrieb/http.md', import.meta.url),
  'utf8',
);
const security = readFileSync(
  new URL('../SECURITY.md', import.meta.url),
  'utf8',
);

/** The lines of a section, from its heading to the next of its level. */
const sectionOf = (text: string, heading: string): string[] => {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  expect(start, `heading ${heading}`).toBeGreaterThanOrEqual(0);
  const level = /^#+/.exec(heading)?.[0].length ?? 0;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => {
    const hashes = /^(#+) /.exec(line)?.[1]?.length;
    return hashes !== undefined && hashes <= level;
  });
  return end === -1 ? rest : rest.slice(0, end);
};

describe('the page of the server over HTTP', () => {
  it('names the paths without a sign-in and the path of the metrics', () => {
    const health = sectionOf(page, '## Gesundheit, Bereitschaft und Metriken');
    const text = health.join('\n');
    for (const path of [healthPath, readyPath, metricsPath]) {
      expect(text).toContain(`\`${path}\``);
    }
  });

  it('shows every metric the code writes, and no other', () => {
    const section = sectionOf(page, '### Metriken');
    const start = section.indexOf('```text');
    const end = section.indexOf('```', start + 1);
    expect(start).toBeGreaterThanOrEqual(0);
    const shown = section
      .slice(start + 1, end)
      .map((line) => /^([a-z_]+)[{ ]/.exec(line)?.[1]);
    expect(new Set(shown)).toEqual(new Set(Object.values(httpMetricNames)));
    // Each has its own line in the list below the sample.
    const listed = section
      .filter((line) => line.startsWith('- `'))
      .map((line) => /^- `([a-z_]+)`/.exec(line)?.[1]);
    expect(listed).toEqual(Object.values(httpMetricNames));
  });

  // The server reads the token of the service account at its start only,
  // and a bearer token ends with its revoke: an operator after an incident
  // needs both, on this page and in the security policy.
  it('tells in operation how to renew the login token and what to do after an incident', () => {
    const text = sectionOf(page, '## Im Betrieb').join('\n');
    expect(text).toContain('starten Sie danach den Server neu');
    expect(text).toContain('`ecclium token revoke <Name>`');
    expect(text).toContain('(dienstkonto.md#nach-einem-vorfall)');
    expect(text).toContain('`exp`');
    expect(security).toContain('`ecclium token revoke`');
    expect(security).toContain('(docs/betrieb/http.md#im-betrieb)');
  });

  it('names the values of the small closed lists', () => {
    const text = sectionOf(page, '### Metriken').join('\n');
    for (const value of [...rateLimitKinds, ...authLineOutcomes, 'other']) {
      expect(text).toContain(`\`${value}\``);
    }
  });
});
