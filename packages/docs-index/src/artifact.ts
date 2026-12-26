/**
 * The built docs index (ADR 0066): one JSON file with the checked facts of
 * every source and a search index for each. Answers and parameters that
 * several operations repeat stand in it once. `pnpm build` writes it to
 * `dist/docs-index.json`, and it never lies in the repository. Its bytes
 * depend only on the facts: the facts come in canonical form, the search
 * index holds only strings and whole numbers, and nothing reads the clock,
 * the time zone or the language of the machine.
 *
 * Building and loading check the same rules, so a file changed after the
 * build fails to load just as wrong facts fail to build. No error names a
 * value from the file.
 *
 * @packageDocumentation
 */
import { z } from 'zod';

import {
  canonicalJson,
  DocsFactsError,
  factFileLimits,
  type FactFileTexts,
  type Facts,
  jsonDepth,
  maxJsonDepth,
  type OperationFact,
  parseFactFiles,
} from './facts.js';
import { findHostsIn, walkStrings } from './hosts.js';
import { hasHtmlTag } from './raw-sources.js';
import {
  buildSearchIndex,
  type SearchField,
  type SerializedSearchIndex,
} from './search/build.js';
import { checkSearchIndex } from './search/query.js';
import { maxWordLength, words } from './search/words.js';

/** The format of the built file. */
export const docsIndexFormat = 'ecclium.docs-index.v2';

/** The name of the built file in `dist/`. */
export const docsIndexFileName = 'docs-index.json';

/**
 * The largest built file in bytes, facts and search together, so that the
 * package stays small (ADR 0066).
 */
export const maxDocsIndexBytes = 5_000_000;

/** The fields each source is searched in, with their weights. */
export const searchFields = Object.freeze({
  operations: fieldList([
    ['operationId', 4],
    ['path', 3],
    ['summary', 3],
    ['tags', 2],
    ['parameters', 1],
    ['description', 1],
  ]),
  rights: fieldList([
    ['name', 4],
    ['label', 4],
    ['module', 2],
  ]),
  academy: fieldList([
    ['title', 4],
    ['section', 2],
    ['text', 1],
  ]),
});

// Frozen down to each field, since the build and the check on load both
// read these weights.
function fieldList(
  fields: readonly (readonly [string, number])[],
): readonly SearchField[] {
  return Object.freeze(
    fields.map(([name, weight]) => Object.freeze({ name, weight })),
  );
}

/** The search index of each source. */
export interface DocsIndexSearch {
  /** Over the operations. */
  readonly operations: SerializedSearchIndex;
  /** Over the rights. */
  readonly rights: SerializedSearchIndex;
  /** Over the help pages. */
  readonly academy: SerializedSearchIndex;
}

/** The content of a built file, checked. */
export interface DocsIndexContent {
  /** The facts of every source. */
  readonly facts: Facts;
  /** The search index of each source. */
  readonly search: DocsIndexSearch;
}

/** Why a built file cannot be made or used. */
export type DocsIndexProblem =
  'facts' | 'format' | 'host' | 'html' | 'json' | 'missing' | 'search' | 'size';

/**
 * The built docs index cannot be made or used. The message names the
 * problem and at most a path of a field, never a value.
 *
 * @example
 * ```ts
 * try {
 *   parseDocsIndex(text);
 * } catch (error) {
 *   if (error instanceof DocsIndexError) report(error.problem);
 * }
 * ```
 */
export class DocsIndexError extends Error {
  /** The kind of problem. */
  readonly problem: DocsIndexProblem;
  /** The field it is in, or `` for the whole file. */
  readonly path: string;

  /**
   * Creates the error.
   *
   * @param problem - The kind of problem.
   * @param path - The field it is in.
   * @param options - The cause, if another error led to it.
   */
  constructor(problem: DocsIndexProblem, path = '', options?: ErrorOptions) {
    super(
      `The docs index cannot be used: ${problem}${path === '' ? '' : ` at ${path}`}.`,
      options,
    );
    this.name = 'DocsIndexError';
    this.problem = problem;
    this.path = path;
  }
}

/**
 * The key of a right in its search index: module and name, apart by a
 * character no name contains, so that the keys sort as the facts do.
 *
 * @param module - The module of the right.
 * @param name - The name of the right.
 * @returns The key.
 * @example
 * ```ts
 * rightKey('churchwiki', 'view'); // 'churchwiki\u0000view'
 * ```
 */
export function rightKey(module: string, name: string): string {
  return `${module}\u0000${name}`;
}

/**
 * Builds the docs index from the texts of the files under `data/`: checks
 * them with {@link parseFactFiles}, adds a search index for each source
 * and checks the result again for its size, hosts, markup and the form
 * of a raw source.
 *
 * @param texts - The text of each file under `data/`.
 * @returns The text of the built file, compact JSON.
 * @throws {DocsFactsError} If the facts break a rule.
 * @throws {DocsIndexError} If the built file breaks one.
 * @example
 * ```ts
 * const text = buildDocsIndex(readFactFiles(dataDir));
 * ```
 */
export function buildDocsIndex(texts: FactFileTexts): string {
  const facts = parseFactFiles(texts);
  const { shared, entries } = shareParts(facts.operations.entries);
  const artifact = {
    format: docsIndexFormat,
    sources: facts.sources,
    shared,
    operations: { ...facts.operations, entries },
    rights: facts.rights,
    academy: facts.academy,
    operationRights: facts.operationRights,
    search: {
      operations: buildSearchIndex(
        searchFields.operations,
        facts.operations.entries.map((operation) => ({
          key: operation.operationId,
          texts: [
            operation.operationId,
            operation.path,
            operation.summary ?? '',
            operation.tags.join(' '),
            operation.parameters.map(({ name }) => name).join(' '),
            operation.description ?? '',
          ],
        })),
      ),
      rights: buildSearchIndex(
        searchFields.rights,
        facts.rights.entries.map((right) => ({
          key: rightKey(right.module, right.name),
          texts: [right.name, right.label?.text ?? '', right.module],
        })),
      ),
      academy: buildSearchIndex(
        searchFields.academy,
        facts.academy.entries.map((page) => ({
          key: page.path,
          texts: [page.title, page.section, page.text],
        })),
      ),
    },
  };
  const text = JSON.stringify(artifact);
  // The built file must pass every check of loading, so that a mistake of
  // the build fails the build and not the start of a server.
  parseDocsIndex(text);
  return text;
}

/**
 * Reads a built file and checks it as strictly as the build: its size,
 * its format, the facts with {@link parseFactFiles}, hosts and markup in
 * every string and the search indexes against the facts.
 *
 * @param text - The text of a built file.
 * @returns The facts and the search indexes.
 * @throws {DocsIndexError} If the file breaks a rule; a broken fact is
 *   the problem `facts`, with the findings in its cause.
 * @example
 * ```ts
 * const { facts } = parseDocsIndex(text);
 * ```
 */
export function parseDocsIndex(text: string): DocsIndexContent {
  if (Buffer.byteLength(text, 'utf8') > maxDocsIndexBytes) {
    throw new DocsIndexError('size');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DocsIndexError('json');
  }
  if (jsonDepth(json, maxJsonDepth + 1) > maxJsonDepth + 1) {
    throw new DocsIndexError('format');
  }
  const parsed = artifactSchema.safeParse(json);
  if (!parsed.success) {
    throw new DocsIndexError('format');
  }
  let facts: Facts;
  try {
    facts = parseFactFiles({
      'SOURCES.json': canonicalJson(parsed.data.sources),
      'operations.json': canonicalJson(
        restoreParts(parsed.data.operations, parsed.data.shared),
      ),
      'rights.json': canonicalJson(parsed.data.rights),
      'academy.json': canonicalJson(parsed.data.academy),
      'operation-rights.json': canonicalJson(parsed.data.operationRights),
    });
  } catch (error) {
    if (error instanceof DocsFactsError) {
      throw new DocsIndexError('facts', '', { cause: error });
    }
    throw error;
  }
  // Only the parts the build shares, each used and in its order, so that
  // no part escapes the checks of the facts.
  const { shared, entries } = shareParts(facts.operations.entries);
  if (
    JSON.stringify(shared) !== JSON.stringify(parsed.data.shared) ||
    JSON.stringify(entries) !==
      JSON.stringify((parsed.data.operations as { entries: unknown }).entries)
  ) {
    throw new DocsIndexError('format', 'shared');
  }
  // The same checks as after the build: a file changed afterwards could
  // hold a host or markup where no check of the facts looks, such as in a
  // word of a search. They run after the strict checks of the format, so
  // that every key in a path they name comes from the format, not the file.
  checkBuilt(json);
  const search: DocsIndexSearch = parsed.data.search;
  const expected = {
    operations: facts.operations.entries.map(({ operationId }) => operationId),
    rights: facts.rights.entries.map(({ module, name }) =>
      rightKey(module, name),
    ),
    academy: facts.academy.entries.map(({ path }) => path),
  };
  for (const source of ['operations', 'rights', 'academy'] as const) {
    const index = search[source];
    const fields = searchFields[source];
    if (
      !sameList(
        index.fields,
        fields.map(({ name }) => name),
      ) ||
      !sameList(
        index.weights,
        fields.map(({ weight }) => weight),
      ) ||
      !sameList(index.keys, expected[source]) ||
      !index.terms.every(isWord)
    ) {
      throw new DocsIndexError('search', `search.${source}`);
    }
    try {
      checkSearchIndex(index);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new DocsIndexError('search', `search.${source}`, {
          cause: error,
        });
      }
      throw error;
    }
  }
  return { facts, search };
}

// The answers and parameters that stand in more than one place, each once.
interface SharedParts {
  readonly parameters: readonly unknown[];
  readonly responses: readonly unknown[];
}

// Most operations repeat the same errors and parameters. A repeated part
// stands once in `shared`, and its number stands in its place (ADR 0066).
function shareParts(operations: readonly OperationFact[]): {
  readonly shared: SharedParts;
  readonly entries: readonly unknown[];
} {
  const numbersOf = (field: keyof SharedParts) => {
    const seen = new Set<string>();
    const numbers = new Map<string, number>();
    for (const part of operations.flatMap<unknown>(
      (operation) => operation[field],
    )) {
      const text = JSON.stringify(part);
      if (seen.has(text) && !numbers.has(text)) {
        numbers.set(text, numbers.size);
      }
      seen.add(text);
    }
    return numbers;
  };
  const parameters = numbersOf('parameters');
  const responses = numbersOf('responses');
  const partsOf = (numbers: ReadonlyMap<string, number>) =>
    [...numbers.keys()].map((text) => JSON.parse(text) as unknown);
  const replace = (
    parts: readonly unknown[],
    numbers: ReadonlyMap<string, number>,
  ) => parts.map((part) => numbers.get(JSON.stringify(part)) ?? part);
  return {
    shared: { parameters: partsOf(parameters), responses: partsOf(responses) },
    entries: operations.map((operation) => ({
      ...operation,
      parameters: replace(operation.parameters, parameters),
      responses: replace(operation.responses, responses),
    })),
  };
}

// Puts the shared parts back. Whatever is not in the form of the build,
// such as a number without a part, stays wrong and fails the check of the
// facts. The size is counted here, indented as `canonicalJson` writes it,
// since a small file could name a large part many times.
function restoreParts(operations: unknown, shared: SharedParts): unknown {
  const entries = (operations as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) {
    return operations;
  }
  let size = 0;
  const restorer = (table: readonly unknown[]) => {
    const sizes = table.map((part) => canonicalJson(part).length);
    return (parts: unknown): unknown =>
      Array.isArray(parts)
        ? parts.map((part: unknown) => {
            if (typeof part !== 'number') {
              return part;
            }
            size += sizes[part] ?? 0;
            if (size > factFileLimits['operations.json']) {
              throw new DocsIndexError('size', 'operations');
            }
            return table[part];
          })
        : parts;
  };
  const parameters = restorer(shared.parameters);
  const responses = restorer(shared.responses);
  return {
    ...(operations as object),
    entries: entries.map((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return entry;
      }
      const fields = entry as Record<string, unknown>;
      return {
        ...fields,
        parameters: parameters(fields['parameters']),
        responses: responses(fields['responses']),
      };
    }),
  };
}

// A word of the index is one word as the search makes it, otherwise no
// query could ever reach it.
function isWord(term: string): boolean {
  const found = words(term);
  return found.length === 1 && found[0] === term;
}

function sameList<T>(a: readonly T[], c: readonly T[]): boolean {
  return a.length === c.length && a.every((item, index) => item === c[index]);
}

// The built file is checked again as a whole, although its facts passed:
// the search adds keys and words, and a mistake in the build must not
// carry a host or markup into the package. The form of a raw source is
// not checked here: after the strict format no field could hold one, and
// the check of the whole tree looks for it.
function checkBuilt(artifact: unknown): void {
  const [host] = findHostsIn(artifact);
  if (host !== undefined) {
    throw new DocsIndexError('host', host.path);
  }
  walkStrings(artifact, (path, value) => {
    if (hasHtmlTag(value)) {
      throw new DocsIndexError('html', path);
    }
  });
}

const count = z.int().nonnegative();

const searchIndexSchema = z.strictObject({
  fields: z.array(z.string().max(64)).min(1).max(20),
  weights: z.array(z.int().min(1).max(10)).min(1).max(20),
  keys: z.array(z.string().max(500)).max(10_000),
  lengths: z.array(z.array(count).max(20)).max(10_000),
  terms: z
    .array(
      z
        .string()
        .min(1)
        .max(maxWordLength * 2),
    )
    .max(1_000_000),
  postings: z.array(z.array(count).min(3)).max(1_000_000),
});

// The facts are checked by parseFactFiles, which knows their formats; here
// only the frame and the search indexes.
const artifactSchema = z.strictObject({
  format: z.literal(docsIndexFormat),
  sources: z.unknown(),
  shared: z.strictObject({
    parameters: z.array(z.unknown()),
    responses: z.array(z.unknown()),
  }),
  operations: z.unknown(),
  rights: z.unknown(),
  academy: z.unknown(),
  operationRights: z.unknown(),
  search: z.strictObject({
    operations: searchIndexSchema,
    rights: searchIndexSchema,
    academy: searchIndexSchema,
  }),
});
