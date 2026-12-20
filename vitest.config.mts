import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

import { LongFilesFirst } from './tests/support/long-files-first.mts';

// Workspace packages export their TypeScript source under this condition
// (ADR 0022). Tests resolve it first, so they run the source and never an
// earlier build.
const sourceCondition = '@ecclium/source';

// Without the condition module, which Node.js does not know: Vitest then
// loads a dependency as Node.js does at run time. Under module the API of
// OpenTelemetry, which the MCP SDK loads, leads to an ES build whose imports
// have no file extension and which Node.js cannot load (ADR 0053).
const serverConditions = defaultServerConditions.filter(
  (condition) => condition !== 'module',
);

export default defineConfig({
  ssr: {
    resolve: {
      conditions: [sourceCondition, ...serverConditions],
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'tests/**/*.test.mts'],
    // Every test process runs with the network guard: connections only to
    // 127.0.0.1 and ::1 as IP literals, no name resolution (ADR 0052).
    setupFiles: ['tests/support/no-network.setup.mts'],
    // A worker for every core, one more than Vitest gives by default, on the
    // assumption that its main process mostly waits for the workers. On a
    // runner of CI with four cores that is four workers instead of three; its
    // runs show whether that is faster.
    maxWorkers: '100%',
    // Without a cache, as in CI, Vitest knows no durations; the long test
    // files start first (tests/support/long-files-first.mts).
    sequence: { sequencer: LongFilesFirst },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      // The test double of the outbound path is code for tests, not for the
      // product, and has its own tests.
      exclude: [
        'packages/*/src/**/*.test.ts',
        'packages/core/src/http/compose-mock.ts',
      ],
      // They apply only with coverage on, as in the job
      // coverage-security-core: every line and branch of redaction and of
      // the outbound path, at least 80 percent of core (ADR 0024), and
      // every line and branch of the audit and the pipeline, which hold
      // back the result of a tool without its audit line (ADR 0028), and
      // of the operation catalog, which decides what the escape hatch may
      // read (ADR 0067), of the keys, which hold the secret behind the
      // pseudonyms (ADR 0069), of the snapshots, which keep the state
      // before a write, and of the line diff, which shows the operator what
      // taking a write back changes (ADR 0031), and of the write guard, the
      // only code that seals plans, issues proofs and writes to ChurchTools
      // (ADR 0029), and of the marking, by which the core tells its own
      // sections in the wiki from those of a person (ADR 0032), and of the
      // check of the shape of JSON and the guard before every adapter of a
      // language model, which reads the answers of a vendor and lets no
      // value reach it that the pipeline did not redact (ADR 0033), and of the
      // schedule, which decides when a run with a model and a write begins
      // and how often it is tried (ADR 0034), and of the parts of a run the
      // core keeps, its system text, the level of its model and the content
      // policy for what it writes (ADR 0033), and of the check of a JWT in
      // the OAuth mode, which decides who signs in with a token of the
      // sign-in service of the operator (ADR 0074). The bridge over HTTP,
      // which takes every request from the network first, keeps at least
      // the coverage it has reached; the rest are faults of the system and
      // of the logger that no test provokes without mocking node:http
      // (ADR 0073).
      thresholds: {
        'packages/core/src/**': {
          statements: 80,
          branches: 80,
          functions: 80,
          lines: 80,
        },
        'packages/core/src/redaction/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/http/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/audit/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/pipeline/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/churchtools/catalog/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/keys/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/files/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/snapshots/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/queue/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/diff/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/write/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/policy/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/content/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/marker/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/json/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/model/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/schedule/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/run/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/oauth/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/bearer/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/core/src/identity/**': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'packages/server/src/http/**': {
          statements: 97,
          branches: 95,
          functions: 97,
          lines: 97,
        },
      },
    },
  },
});
