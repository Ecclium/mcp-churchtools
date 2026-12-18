import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import config from '../vitest.config.mts';

// The job coverage-security-core fails when the security core loses
// coverage (ADR 0024). These tests keep the thresholds it relies on from
// being lowered or narrowed without a review of this file.

const workspace = fileURLToPath(new URL('../', import.meta.url));
const full = { statements: 100, branches: 100, functions: 100, lines: 100 };

describe('the thresholds of coverage', () => {
  const coverage = config.test?.coverage;

  it('ask all of redaction, the outbound path, audit, pipeline, the operation catalog, the keys, the private files, the snapshots, the queue of approvals, the line diff, the write guard, the policy, the content policy, the marking, the shape of JSON, the guard of a model, the schedule, the parts of a run and the sign-in over HTTP, 80 percent of core and the reached floor of the bridge over HTTP', () => {
    expect(coverage).toMatchObject({ provider: 'v8' });
    expect(
      coverage !== undefined && 'thresholds' in coverage
        ? coverage.thresholds
        : undefined,
    ).toEqual({
      'packages/core/src/**': {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
      'packages/core/src/redaction/**': full,
      'packages/core/src/http/**': full,
      'packages/core/src/audit/**': full,
      'packages/core/src/pipeline/**': full,
      'packages/core/src/churchtools/catalog/**': full,
      'packages/core/src/keys/**': full,
      'packages/core/src/files/**': full,
      'packages/core/src/snapshots/**': full,
      'packages/core/src/queue/**': full,
      'packages/core/src/diff/**': full,
      'packages/core/src/write/**': full,
      'packages/core/src/policy/**': full,
      'packages/core/src/content/**': full,
      'packages/core/src/marker/**': full,
      'packages/core/src/json/**': full,
      'packages/core/src/model/**': full,
      'packages/core/src/schedule/**': full,
      'packages/core/src/run/**': full,
      'packages/core/src/oauth/**': full,
      'packages/core/src/bearer/**': full,
      'packages/core/src/identity/**': full,
      'packages/server/src/http/**': {
        statements: 97,
        branches: 95,
        functions: 97,
        lines: 97,
      },
    });
  });

  it('measure every source file of the packages but tests and the double', () => {
    expect(coverage).toMatchObject({
      include: ['packages/*/src/**/*.ts'],
      exclude: [
        'packages/*/src/**/*.test.ts',
        'packages/core/src/http/compose-mock.ts',
      ],
    });
  });

  it('apply in the scripts the job runs', () => {
    const { scripts } = JSON.parse(
      readFileSync(`${workspace}package.json`, 'utf8'),
    ) as { scripts: Record<string, string> };
    // The architecture tests run no code of the packages and, under the
    // instrumentation of coverage, run past their own time limits; the job
    // architecture runs them (tests/workflows/architecture-job.test.mts).
    expect(scripts['coverage:security']).toBe(
      "vitest run --coverage --exclude 'tests/architecture/**'",
    );
    expect(scripts['ci:coverage']).toBe(
      'pnpm run build && pnpm run coverage:security',
    );
  });
});
