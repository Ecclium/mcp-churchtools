import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { afterAll, describe, expect, it } from 'vitest';

import { jobsOf, runCommand } from '../support/workflows.mts';

// The advisory security review of pull requests (ADR 0077). These tests
// read security-review.yml as text: it runs only for pull requests from
// branches of this repository, the job that holds the API key reads only
// and gives the model a strict list of reading tools, the action keeps its
// safe defaults and gets the job token, and the job that writes the comment
// runs no action and checks nothing out. The script of that job runs here
// with a stand-in for the GitHub CLI. Rights and secrets of all workflows
// are checked in permissions.test.mts.

const workflowText = readFileSync(
  new URL('../../.github/workflows/security-review.yml', import.meta.url),
  'utf8',
);

const indentation = (line: string): number =>
  line.length - line.trimStart().length;

/** The text of a job of the workflow. */
const jobText = (workflow: string, name: string): string =>
  jobsOf(workflow).find(([job]) => job === name)?.[1] ?? '';

/** The steps of a job, split at the dash of each step. */
const stepsOf = (job: string): string[] =>
  job.split(/^(?= {6}- )/m).filter((step) => step.startsWith('      - '));

/**
 * The lines below the first line that matches `start`, as long as they are
 * indented further than it, trimmed, without blank lines.
 */
const blockAfter = (text: string, start: RegExp): string[] => {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => start.test(line));
  if (index === -1) return [];
  const own = indentation(lines[index] ?? '');
  const block: string[] = [];
  for (const line of lines.slice(index + 1)) {
    if (line.trim() !== '' && indentation(line) <= own) break;
    if (line.trim() !== '') block.push(line.trim());
  }
  return block;
};

const conditions = [
  "vars.SECURITY_REVIEW_MODEL != '' &&",
  'github.event.pull_request.head.repo.full_name == github.repository &&',
  'github.event.pull_request.draft == false &&',
  "github.event.pull_request.user.login != 'renovate[bot]'",
];

// What the model may not do: change files, reach the web or run any other
// command. Reading in the working tree needs no rule in this mode.
const allowedTools = '--allowedTools "Bash(git diff:*),Bash(git log:*)"';
const deniedTools = ['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'];
// Options that would widen what the model may do or where its settings and
// tools come from.
const forbiddenOptions = [
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--mcp-config',
  '--settings',
  '--add-dir',
  '--plugin-dir',
  '--agents',
  '--system-prompt-file',
  '--append-system-prompt-file',
];

const count = (text: string, needle: string): number =>
  text.split(needle).length - 1;

/**
 * Every way the workflow could review other pull requests, give the model or
 * the key more reach, or let the job that writes run foreign code.
 */
export function securityReviewViolations(workflow: string): string[] {
  const found: string[] = [];
  const on = /^on:\n((?:(?: .*)?\n)*)/m.exec(workflow)?.[1]?.trimEnd();
  if (
    on !==
    '  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]'
  ) {
    found.push('The workflow runs on other events.');
  }
  if (
    jobsOf(workflow)
      .map(([job]) => job)
      .join(',') !== 'review,comment'
  ) {
    found.push('The workflow has other jobs.');
  }

  const review = jobText(workflow, 'review');
  if (blockAfter(review, /^ {4}if: >-$/).join('\n') !== conditions.join('\n')) {
    found.push('review runs under other conditions.');
  }
  if (
    !/^ {4}env:\n(?: {6}#.*\n)* {6}CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1'$/m.test(
      review,
    ) ||
    count(workflow, 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB') !== 1
  ) {
    found.push('The commands of the model see the key.');
  }
  const uses = [...review.matchAll(/^\s*(?:- )?uses: (.*)$/gm)].map(
    (match) => match[1] ?? '',
  );
  if (
    uses.length !== 2 ||
    !/^actions\/checkout@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(uses[0] ?? '') ||
    !/^anthropics\/claude-code-action@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(
      uses[1] ?? '',
    )
  ) {
    found.push('review runs other actions or one without a pinned SHA.');
  }
  const [checkout = '', action = ''] = stepsOf(review);
  if (!/^ {10}persist-credentials: false$/m.test(checkout)) {
    found.push('The checkout keeps the token.');
  }
  // The inputs are the keys right under `with:`; the lines of the prompt and
  // of the options are indented further.
  const inputs = [...action.matchAll(/^ {10}['"]?([\w-]+)['"]?\s*:/gm)].map(
    (match) => match[1] ?? '',
  );
  if (
    inputs.sort().join(',') !==
    'anthropic_api_key,claude_args,github_token,prompt'
  ) {
    found.push('The action gets other inputs.');
  }
  if (!action.includes('\n          github_token: ${{ github.token }}\n')) {
    found.push('The action gets another token than the one of the job.');
  }
  const args = blockAfter(action, /^ {10}claude_args: >-$/).join(' ');
  if (
    !args.includes('--model ${{ vars.SECURITY_REVIEW_MODEL }}') ||
    count(args, '--model') !== 1
  ) {
    found.push('The model is not taken from the variable.');
  }
  if (
    !args.includes('--permission-mode default') ||
    count(args, '--permission-mode') !== 1
  ) {
    found.push('The tools of the model are no strict list.');
  }
  if (
    !args.includes(allowedTools) ||
    count(args, '--allowedTools') + count(args, '--allowed-tools') !== 1
  ) {
    found.push('The model may use other tools.');
  }
  const denied =
    /--disallowedTools "([^"]*)"/.exec(args)?.[1]?.split(',') ?? [];
  if (!deniedTools.every((tool) => denied.includes(tool))) {
    found.push('The model may change files or reach the web.');
  }
  for (const option of forbiddenOptions) {
    if (args.includes(option)) found.push(`The options include ${option}.`);
  }

  const comment = jobText(workflow, 'comment');
  if (!/^ {4}needs: review$/m.test(comment)) {
    found.push('comment does not wait for review.');
  }
  if (/^\s*(?:- )?uses:/m.test(comment) || stepsOf(comment).length !== 1) {
    found.push('comment runs more than its own script.');
  }
  return found;
}

describe('security-review.yml', () => {
  it('reviews only pull requests from branches of this repository and keeps the model to reading', () => {
    expect(securityReviewViolations(workflowText)).toEqual([]);
  });

  it('reports each way to widen what the review reaches', () => {
    const mutations: ((text: string) => string)[] = [
      (text) =>
        text.replace('[opened, synchronize,', '[opened, edited, synchronize,'),
      (text) => text.replace(/^on:\n/m, 'on:\n  pull_request_target:\n'),
      (text) => text.replace(/^on:\n/m, 'on:\n  issue_comment:\n'),
      (text) =>
        text.replace(
          '      github.event.pull_request.head.repo.full_name == github.repository &&\n',
          '',
        ),
      (text) =>
        text.replace(
          " &&\n      github.event.pull_request.user.login != 'renovate[bot]'",
          '',
        ),
      (text) =>
        text.replace('      github.event.pull_request.draft == false &&\n', ''),
      (text) => text.replace("vars.SECURITY_REVIEW_MODEL != '' &&\n      ", ''),
      (text) =>
        text.replace(
          "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1'",
          "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '0'",
        ),
      (text) =>
        text.replace(
          /claude-code-action@[0-9a-f]{40} # v\S+/,
          'claude-code-action@v1',
        ),
      (text) =>
        text.replace('persist-credentials: false', 'persist-credentials: true'),
      ...[
        'allow_fork_prs',
        'allowed_bots',
        'allowed_non_write_users',
        'settings',
        'plugins',
      ].map(
        (input) => (text: string) =>
          text.replace(
            '          github_token: ${{ github.token }}\n',
            `          github_token: \${{ github.token }}\n          ${input}: '*'\n`,
          ),
      ),
      (text) =>
        text.replace(
          'github_token: ${{ github.token }}',
          'github_token: ${{ secrets.TOKEN }}',
        ),
      (text) =>
        text.replace(
          '            --permission-mode default',
          '            --permission-mode auto',
        ),
      (text) =>
        text.replace(
          '--max-turns 40',
          '--max-turns 40\n            --permission-mode default',
        ),
      (text) => text.replace('Bash(git log:*)"', 'Bash(git log:*),Bash"'),
      (text) => text.replace('Bash(git log:*)"', 'Bash(git log:*),Edit"'),
      (text) => text.replace('"Edit,Write,', '"Edit,'),
      (text) => text.replace('WebFetch,', ''),
      (text) =>
        text.replace(
          '--model ${{ vars.SECURITY_REVIEW_MODEL }}',
          '--model some-model',
        ),
      ...forbiddenOptions.map(
        (option) => (text: string) =>
          text.replace(
            '--max-turns 40',
            `--max-turns 40\n            ${option} x`,
          ),
      ),
      (text) => text.replace(/^ {4}needs: review\n/m, ''),
      (text) =>
        text.replace(
          '      - name: Write the comment\n',
          '      - name: Check out\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n      - name: Write the comment\n',
        ),
    ];
    for (const [index, mutate] of mutations.entries()) {
      const mutated = mutate(workflowText);
      expect(mutated, `mutation ${String(index)}`).not.toBe(workflowText);
      expect(
        securityReviewViolations(mutated),
        `mutation ${String(index)}`,
      ).not.toEqual([]);
    }
  });
});

describe('the comment of the review', () => {
  const base = mkdtempSync(join(tmpdir(), 'ecclium-security-review-'));
  afterAll(() => {
    rmSync(base, { recursive: true, force: true });
  });
  const script = join(base, 'comment.sh');
  writeFileSync(script, runCommand('security-review.yml', 'Write the comment'));
  // Records each call and copies the body it would post. It answers the
  // listing of the comments with the IDs in FAKE_EXISTING.
  const bin = join(base, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/usr/bin/env bash',
      'printf \'%s\\n\' "$*" >> "$FAKE_LOG"',
      'if [[ "$*" == *--paginate* ]]; then printf \'%s\' "${FAKE_EXISTING:-}"; exit 0; fi',
      'for arg in "$@"; do case "$arg" in body=@*) cp "${arg#body=@}" "$FAKE_BODY";; esac; done',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'gh'), 0o755);

  let runs = 0;
  /** Runs the script as the runner does, with bash -eo pipefail. */
  const post = (
    result: string,
    existing = '',
  ): {
    status: number | null;
    stderr: string;
    calls: string[];
    body: string;
  } => {
    runs += 1;
    const dir = join(base, `run-${String(runs)}`);
    mkdirSync(dir);
    const log = join(dir, 'calls');
    const body = join(dir, 'body');
    writeFileSync(log, '');
    writeFileSync(body, '');
    const run = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', script],
      {
        encoding: 'utf8',
        env: {
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          GH_TOKEN: 'test-token',
          REPOSITORY: 'demo-org/demo-repo',
          PULL_REQUEST: '7',
          HEAD_SHA: '0123456789abcdef0123456789abcdef01234567',
          RESULT: result,
          RUNNER_TEMP: dir,
          FAKE_LOG: log,
          FAKE_BODY: body,
          FAKE_EXISTING: existing,
        },
      },
    );
    return {
      status: run.status,
      stderr: run.stderr,
      calls: readFileSync(log, 'utf8').split('\n').filter(Boolean),
      body: readFileSync(body, 'utf8'),
    };
  };

  const finding = (index: number) => ({
    severity: 'high',
    file: 'packages/core/src/a.ts',
    line: index,
    title: `Finding ${String(index)}`,
    detail: 'Why it matters.',
  });

  it('runs where jq is installed, as on the runners of GitHub', () => {
    expect(spawnSync('jq', ['--version']).status).toBe(0);
  });

  it('writes one new comment with the text escaped and mentions broken', () => {
    const run = post(
      JSON.stringify({
        summary: 'Ask @someone, see [x](https://example.org) and <b>this</b>.',
        findings: [
          {
            severity: 'high',
            file: 'src/a`b.ts',
            line: 12,
            title: 'Token in the *log*',
            detail: 'First line.\n# Second line',
          },
          { severity: 'critical', file: 'x.ts', title: 't', detail: 'd' },
        ],
      }),
    );
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.calls).toHaveLength(2);
    expect(run.calls[0]).toMatch(
      /^api --paginate repos\/demo-org\/demo-repo\/issues\/7\/comments --jq /,
    );
    expect(run.calls[1]).toMatch(
      /^api --method POST repos\/demo-org\/demo-repo\/issues\/7\/comments -F body=@/,
    );
    expect(run.body.startsWith('<!-- security-review -->\n')).toBe(true);
    expect(run.body).toContain('### Security review (advisory)');
    expect(run.body).toContain('Commit 0123456789ab.');
    expect(run.body).toContain(
      'Ask @\u200bsomeone, see \\[x\\]\\(https://example.org\\) and \\<b\\>this\\</b\\>.',
    );
    expect(run.body).toContain(
      '- **high** `src/ab.ts:12`: Token in the \\*log\\*',
    );
    expect(run.body).toContain('  First line.\n  \\# Second line');
    expect(run.body).toContain('- **unknown** `x.ts`: t');
    expect(run.body).toContain(
      'This review is advisory and no required check.',
    );
  });

  it('updates the earlier comment of the review', () => {
    const run = post(
      JSON.stringify({ summary: 'Nothing.', findings: [] }),
      '42',
    );
    expect(run.status).toBe(0);
    expect(run.calls[1]).toMatch(
      /^api --method PATCH repos\/demo-org\/demo-repo\/issues\/comments\/42 -F body=@/,
    );
    expect(run.body).toContain('No findings.');
  });

  it('shows at most 25 findings and cuts long texts', () => {
    const run = post(
      JSON.stringify({
        summary: 'a'.repeat(5000),
        findings: Array.from({ length: 30 }, (_, index) => finding(index + 1)),
      }),
    );
    expect(run.status).toBe(0);
    expect(run.body).toContain(`\n\n${'a'.repeat(2000)}\n\n`);
    expect(run.body).not.toContain('a'.repeat(2001));
    expect(run.body).toContain('Finding 25');
    expect(run.body).not.toContain('Finding 26');
    expect(run.body).toContain('5 more findings are not shown.');
  });

  it('posts nothing for a result that looks like it holds an API key', () => {
    const run = post(
      JSON.stringify({ summary: 'sk-ant-api03-abcdef', findings: [] }),
    );
    expect(run.status).not.toBe(0);
    expect(run.calls).toEqual([]);
  });

  it('posts nothing for a result in another form', () => {
    for (const result of [
      '',
      'not json',
      '{"summary":"x"}',
      '{"findings":[]}',
    ]) {
      const run = post(result);
      expect(run.status, result).not.toBe(0);
      expect(run.calls, result).toEqual([]);
    }
  });

  it('posts nothing when the earlier comment has no plain ID', () => {
    const run = post(JSON.stringify({ summary: 'x', findings: [] }), '42 43');
    expect(run.status).not.toBe(0);
    expect(run.calls).toHaveLength(1);
  });
});
