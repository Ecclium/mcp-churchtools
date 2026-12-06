import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { jobsOf } from '../support/workflows.mts';

// Rights and secrets of every job in every workflow (ADR 0021, ADR 0040,
// ADR 0050, ADR 0077, ADR 0079). Each workflow starts without permissions, and each
// job only reads, except the jobs named below with exactly the rights they
// need. Only the jobs review of security-review.yml and code-review.yml read
// a secret, each in one input of one step. No workflow runs on
// pull_request_target or workflow_run, which run
// with the secrets of this repository for code a fork can control. These
// tests read the workflows as text; they see only the spellings they know,
// and the review sees the rest.

const directory = new URL('../../.github/workflows/', import.meta.url);

/** Every workflow file as [name, text]; GitHub runs .yml and .yaml alike. */
const workflowFiles = (): (readonly [string, string])[] =>
  readdirSync(directory)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, directory), 'utf8')]);

/** The jobs that need more than reading, as `file job`, with their rights. */
const wider: Readonly<Record<string, string>> = {
  // Uploads the results as code scanning alerts and signs them for the
  // Scorecard service, on main only.
  'scorecard.yml scorecard':
    'contents: read, id-token: write, security-events: write',
  // Hold the key and let the action and the model read the pull request.
  'code-review.yml review': 'contents: read, pull-requests: read',
  'security-review.yml review': 'contents: read, pull-requests: read',
  // Write the one comment of a review and hold no key.
  'code-review.yml comment': 'pull-requests: write',
  'security-review.yml comment': 'pull-requests: write',
  // Signs the checksums of the tarballs and stores the attestation at
  // GitHub, started by hand and without code of the repository (ADR 0040).
  'release.yml attest': 'attestations: write, contents: read, id-token: write',
};

/** The lines in all workflows that may read a secret, each once. */
const keyLines = [
  {
    where: 'code-review.yml review',
    line: '          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
  },
  {
    where: 'security-review.yml review',
    line: '          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
  },
];

/**
 * The rights a job asks for, sorted and joined, `inline: …` for a value on
 * the line of the key such as write-all, or `none` without the key.
 */
const rightsOf = (job: string): string => {
  const blocks = [
    ...job.matchAll(
      /^ {4}permissions:(.*)\n((?:(?: {5,}\S.*| *(?:#.*)?)\n)*)/gm,
    ),
  ];
  if (blocks.length !== 1) return blocks.length === 0 ? 'none' : 'several';
  const [, inline = '', lines = ''] = blocks[0] ?? [];
  const value = inline.replace(/#.*/, '').trim();
  if (value !== '') return `inline: ${value}`;
  return lines
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter((line) => line !== '')
    .sort()
    .join(', ');
};

/**
 * The triggers under `on:`, quoted or not, on its line or in the block
 * below it, comments included.
 */
const triggersOf = (workflow: string): string => {
  const block = /^['"]?on['"]?\s*:(.*)\n((?:(?: .*|#.*)?\n)*)/m.exec(workflow);
  return `${block?.[1] ?? ''}\n${block?.[2] ?? ''}`;
};

/** Each line that reads a secret, with the job it belongs to. */
const secretLines = (
  name: string,
  workflow: string,
): { where: string; line: string }[] => {
  const [header = ''] = workflow.split(/^jobs:\n/m);
  const parts: (readonly [string, string])[] = [
    ['', header],
    ...jobsOf(workflow),
  ];
  // An expression may run over several lines; the line where it starts
  // names it.
  return parts.flatMap(([job, text]) =>
    [...text.matchAll(/\$\{\{[\s\S]*?(?:\}\}|$)/g)]
      .filter((match) => /\bsecrets\b/i.test(match[0]))
      .map((match) => {
        const start = text.lastIndexOf('\n', match.index) + 1;
        const end = text.indexOf('\n', match.index);
        return {
          where: `${name} ${job}`.trim(),
          line: text.slice(start, end === -1 ? undefined : end),
        };
      }),
  );
};

/**
 * Every way the workflows ask for more than they need: a workflow that
 * starts with permissions, a job with other rights than those named above,
 * a secret anywhere but in its one line, or a trigger that runs code from a
 * fork with the secrets of this repository.
 */
export function permissionViolations(
  files: readonly (readonly [string, string])[],
): string[] {
  const found: string[] = [];
  const secrets: { where: string; line: string }[] = [];
  for (const [name, workflow] of files) {
    const [header = ''] = workflow.split(/^jobs:\n/m);
    if (!/^permissions: \{\}$/m.test(header)) {
      found.push(`${name}: the workflow does not start without permissions`);
    }
    if (/\b(?:pull_request_target|workflow_run)\b/.test(triggersOf(workflow))) {
      found.push(`${name}: a trigger runs code from forks with secrets`);
    }
    if (/^\s*secrets:\s*inherit\b/m.test(workflow)) {
      found.push(`${name}: secrets are passed on`);
    }
    const jobs = jobsOf(workflow);
    if (jobs.length === 0) found.push(`${name}: no job found`);
    for (const [job, text] of jobs) {
      const expected = wider[`${name} ${job}`] ?? 'contents: read';
      const actual = rightsOf(text);
      if (actual !== expected) {
        found.push(`${name} ${job}: asks for «${actual}»`);
      }
    }
    secrets.push(...secretLines(name, workflow));
  }
  for (const { where, line } of secrets) {
    if (!keyLines.some((key) => key.where === where && key.line === line)) {
      found.push(`${where}: reads a secret`);
    }
  }
  for (const key of keyLines) {
    const count = secrets.filter(
      ({ where, line }) => where === key.where && line === key.line,
    ).length;
    if (count !== 1) {
      found.push(`${key.where}: ${String(count)} lines read the key, not one`);
    }
  }
  return found;
}

describe('rights and secrets of the workflows', () => {
  it('lets each job only read, except the named ones, and keeps the secret in its lines', () => {
    const files = workflowFiles();
    expect(files.map(([name]) => name)).toEqual([
      'ci.yml',
      'code-review.yml',
      'pr-meta.yml',
      'release.yml',
      'scorecard.yml',
      'security-review.yml',
    ]);
    expect(permissionViolations(files)).toEqual([]);
    // Every job with wider rights still exists, so that the list cannot
    // keep an exception for a job that was renamed.
    const jobs = files.flatMap(([name, workflow]) =>
      jobsOf(workflow).map(([job]) => `${name} ${job}`),
    );
    for (const job of Object.keys(wider)) expect(jobs).toContain(job);
  });

  it('reports each way to widen the rights or to reach a secret', () => {
    const files = workflowFiles();
    const change = (
      file: string,
      mutate: (text: string) => string,
    ): (readonly [string, string])[] =>
      files.map(([name, text]) => [name, name === file ? mutate(text) : text]);
    const mutations: (readonly [string, (text: string) => string])[] = [
      [
        'ci.yml',
        (text) => text.replace(/^permissions: \{\}$/m, 'permissions: read-all'),
      ],
      ['ci.yml', (text) => text.replace(/^permissions: \{\}\n/m, '')],
      [
        'ci.yml',
        (text) =>
          text.replace(
            /^ {6}contents: read$/m,
            '      contents: read\n      pull-requests: write',
          ),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(/^ {6}contents: read$/m, '      contents: write'),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(
            /^ {4}permissions:\n {6}contents: read$/m,
            '    permissions: write-all',
          ),
      ],
      [
        'ci.yml',
        (text) => text.replace(/^ {4}permissions:\n {6}contents: read\n/m, ''),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(
            /^env:\n/m,
            'env:\n  NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\n',
          ),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(/^ {2}pull_request:\n/m, '  pull_request_target:\n'),
      ],
      [
        'pr-meta.yml',
        (text) =>
          text.replace(
            /^on:\n/m,
            'on:\n  workflow_run:\n    workflows: [ci]\n',
          ),
      ],
      [
        'scorecard.yml',
        (text) =>
          text.replace(
            /^( +)id-token: write.*$/m,
            '$1id-token: write\n$1actions: write',
          ),
      ],
      [
        'security-review.yml',
        (text) =>
          text.replace(
            /^ {6}pull-requests: read.*$/m,
            '      pull-requests: read\n      id-token: write',
          ),
      ],
      [
        'security-review.yml',
        (text) =>
          text.replace(
            /^ {6}pull-requests: read.*$/m,
            '      pull-requests: write',
          ),
      ],
      [
        'security-review.yml',
        (text) =>
          text.replace(
            /^ {6}pull-requests: write.*$/m,
            '      pull-requests: write\n      contents: read',
          ),
      ],
      [
        'security-review.yml',
        (text) =>
          text.replace(
            /^ {10}RESULT: /m,
            '          KEY: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n          RESULT: ',
          ),
      ],
      [
        'security-review.yml',
        (text) =>
          text.replace(
            '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
            '${{ toJSON(secrets) }}',
          ),
      ],
      [
        'security-review.yml',
        (text) => text.replace(/^on:\n/m, 'on:\n  pull_request_target:\n'),
      ],
      [
        'code-review.yml',
        (text) =>
          text.replace(
            /^ {6}pull-requests: read.*$/m,
            '      pull-requests: write',
          ),
      ],
      [
        'code-review.yml',
        (text) =>
          text.replace(
            /^ {6}pull-requests: write.*$/m,
            '      pull-requests: write\n      contents: write',
          ),
      ],
      [
        'code-review.yml',
        (text) =>
          text.replace(
            /^ {10}RESULT: /m,
            '          KEY: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n          RESULT: ',
          ),
      ],
      [
        'code-review.yml',
        (text) =>
          text.replace(
            /^ {10}claude_code_oauth_token: .*\n/m,
            '          claude_code_oauth_token: ${{ secrets.OTHER_KEY }}\n',
          ),
      ],
      [
        'code-review.yml',
        (text) => text.replace(/^ {10}claude_code_oauth_token: .*\n/m, ''),
      ],
      ...['code-review.yml', 'security-review.yml'].map(
        (file) =>
          [
            file,
            (text: string) =>
              text.replace(
                /^( {10}claude_code_oauth_token: .*\n)/m,
                '$1          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}\n',
              ),
          ] as const,
      ),
      [
        'release.yml',
        (text) =>
          text.replace(
            /^( +)id-token: write.*$/m,
            '$1id-token: write\n$1packages: write',
          ),
      ],
      [
        'release.yml',
        (text) =>
          text.replace(
            /^ {6}contents: read$/m,
            '      contents: read\n      id-token: write',
          ),
      ],
      [
        'ci.yml',
        (text) => text.replace(/^on:\n/m, '"on":\n  pull_request_target:\n'),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(
            /^on:\n/m,
            'on:\n# a comment\n  workflow_run:\n    workflows: [x]\n',
          ),
      ],
      [
        'ci.yml',
        (text) =>
          text.replace(
            /^env:\n/m,
            'env:\n  NPM_TOKEN: ${{\n    secrets.NPM_TOKEN }}\n',
          ),
      ],
    ];
    for (const [index, [file, mutate]] of mutations.entries()) {
      const mutated = change(file, mutate);
      expect(
        mutated.find(([name]) => name === file)?.[1],
        `mutation ${String(index)}`,
      ).not.toBe(files.find(([name]) => name === file)?.[1]);
      expect(
        permissionViolations(mutated),
        `mutation ${String(index)}`,
      ).not.toEqual([]);
    }
  });
});
