import { describe, expect, it } from 'vitest';

import {
  countPackages,
  developmentLicences,
  findViolations,
  isAllowed,
  missingDependencies,
  parseReport,
  runtimeLicences,
  type LicenceReport,
} from '../../scripts/check-licenses.mts';

describe('isAllowed', () => {
  it.each([
    ['MIT', true],
    ['(MIT OR GPL-3.0-only)', true],
    ['MIT AND Apache-2.0', true],
    ['((MIT OR ISC) AND BSD-3-Clause)', true],
    ['MIT AND GPL-3.0-only', false],
    ['GPL-3.0-only', false],
    ['Apache-2.0 WITH LLVM-exception', false],
    ['UNLICENSED', false],
    ['', false],
    ['MIT OR', false],
    ['(MIT', false],
    ['MIT)', false],
    ['MIT ISC', false],
  ])('%j is allowed at run time: %s', (expression, expected) => {
    expect(isAllowed(expression, runtimeLicences)).toBe(expected);
  });

  it('allows the weaker licences only for development', () => {
    for (const licence of [
      'MPL-2.0',
      'CC0-1.0',
      'CC-BY-3.0',
      'CC-BY-4.0',
      'PSF-2.0',
    ]) {
      expect(isAllowed(licence, runtimeLicences)).toBe(false);
      expect(isAllowed(licence, developmentLicences)).toBe(true);
    }
  });
});

describe('findViolations', () => {
  const report: LicenceReport = {
    MIT: [{ name: 'fine', versions: ['1.0.0'], license: 'MIT' }],
    'GPL-3.0-only': [
      {
        name: 'copyleft',
        versions: ['2.0.0', '1.0.0'],
        license: 'GPL-3.0-only',
      },
    ],
    'MPL-2.0': [{ name: 'weak', versions: ['3.0.0'], license: 'MPL-2.0' }],
  };

  it('names every version with a licence that is not allowed', () => {
    expect(findViolations(report, runtimeLicences)).toEqual([
      'copyleft@1.0.0 (GPL-3.0-only)',
      'copyleft@2.0.0 (GPL-3.0-only)',
      'weak@3.0.0 (MPL-2.0)',
    ]);
    expect(findViolations(report, developmentLicences)).toEqual([
      'copyleft@1.0.0 (GPL-3.0-only)',
      'copyleft@2.0.0 (GPL-3.0-only)',
    ]);
  });

  it('counts package versions', () => {
    expect(countPackages(report)).toBe(4);
    expect(countPackages({})).toBe(0);
  });
});

describe('parseReport', () => {
  const report =
    '{"GPL-3.0-only":[{"name":"x","versions":["1.0.0"],"license":"GPL-3.0-only"}]}';

  it('reads a report and an empty one', () => {
    expect(countPackages(parseReport(`${report}\n`))).toBe(1);
    expect(parseReport('{}\n')).toEqual({});
  });

  // A notice of a later pnpm before the JSON must not turn into an empty
  // report that passes with nothing checked.
  it.each([
    ['a line before the report', `Update available\n${report}`],
    ['a line after the report', `${report}\nUpdate available`],
    ['a sentence instead of a report', 'No licenses in packages found'],
    ['nothing', ''],
  ])('fails on %s', (_, output) => {
    expect(() => parseReport(output)).toThrow(/pnpm licenses list/);
  });
});

describe('missingDependencies', () => {
  const report: LicenceReport = {
    MIT: [{ name: 'zod', versions: ['4.0.0'], license: 'MIT' }],
  };

  it('names a dependency of a manifest that the report leaves out', () => {
    expect(
      missingDependencies(report, [
        { dependencies: { zod: '4.0.0', yaml: '2.0.0' } },
        { dependencies: { '@scope/a': 'workspace:*' } },
        {},
      ]),
    ).toEqual(['yaml']);
  });

  it('skips local folders and counts an alias under its package', () => {
    expect(
      missingDependencies(report, [
        {
          dependencies: {
            local: 'link:../local',
            packed: 'file:./packed.tgz',
            schema: 'npm:zod@4.0.0',
            other: 'npm:@scope/b@1.0.0',
          },
        },
      ]),
    ).toEqual(['@scope/b']);
  });

  it('is satisfied when the report holds every dependency', () => {
    expect(
      missingDependencies(report, [{ dependencies: { zod: '4' } }]),
    ).toEqual([]);
  });
});
