/**
 * The answers of `ecclium init` (ADR 0080): line by line from stdin. On a
 * terminal a secret is typed without echo, in the raw mode of the
 * terminal, so that no token or key shows on the screen or stays in its
 * scrollback; any other answer the terminal echoes and edits itself.
 * Without a terminal, such as with the answers piped in, every answer is
 * one line.
 *
 * @packageDocumentation
 */

/** What a question got. */
export type Answer =
  | { readonly kind: 'line'; readonly text: string }
  /** The input ended, or Ctrl-D on an empty secret. */
  | { readonly kind: 'end' }
  /** Ctrl-C while a secret was typed in raw mode. */
  | { readonly kind: 'cancel' };

/** The part of stdin the prompter uses. */
export interface PromptStream {
  readonly isTTY?: boolean | undefined;
  setRawMode?: ((mode: boolean) => unknown) | undefined;
  setEncoding(encoding: 'utf8'): unknown;
  on(event: 'data', listener: (chunk: string) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  off(event: 'data', listener: (chunk: string) => void): unknown;
  off(event: 'end', listener: () => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

/** Reads the answers of `ecclium init`. */
export interface Prompter {
  /** Whether stdin is a terminal, so that a wrong answer can be asked again. */
  readonly terminal: boolean;
  /**
   * Reads one answer.
   *
   * @param secret - Whether the answer is a secret, typed without echo on a
   *   terminal.
   */
  readonly read: (secret: boolean) => Promise<Answer>;
  /** Stops reading, so that stdin no longer holds the process open. */
  readonly close: () => void;
}

/** One step of a line typed without echo. */
export interface HiddenStep {
  /** The text typed so far. */
  readonly text: string;
  /** How many characters of the chunk were used. */
  readonly used: number;
  /** How the line ended, if it did. */
  readonly ended?: 'line' | 'cancel' | 'end';
}

const enter = '\r';
const newline = '\n';
const interrupt = String.fromCharCode(3);
const endOfText = String.fromCharCode(4);
const erase = String.fromCharCode(127);
const backspace = String.fromCharCode(8);
const escape = String.fromCharCode(27);

// Where a control sequence such as an arrow key ends: ESC [ and
// parameters, ended by a character from @ to ~, or ESC O and one
// character, as arrow keys in application mode send. Undefined while the
// chunk ends inside it. `from` is the index of the [ or the O.
const sequenceEndOf = (chunk: string, from: number): number | undefined => {
  if (chunk.charAt(from) === 'O') {
    return from + 2 <= chunk.length ? from + 2 : undefined;
  }
  for (let at = from + 1; at < chunk.length; at += 1) {
    const code = chunk.charCodeAt(at);
    if (code >= 0x40 && code <= 0x7e) return at + 1;
  }
  return undefined;
};

/**
 * Takes in what a terminal in raw mode sent while a secret is typed: Enter
 * ends the line, Backspace removes the last character, Ctrl-C cancels,
 * Ctrl-D on an empty line ends the input. Control sequences such as arrow
 * keys and other control characters are dropped, never kept in the secret.
 *
 * @param text - The text typed so far.
 * @param chunk - What the terminal sent.
 * @returns The text, how much of the chunk it used and how the line ended.
 * @example
 * ```ts
 * hiddenStep('', 'abc\r'); // { text: 'abc', used: 4, ended: 'line' }
 * ```
 */
export function hiddenStep(text: string, chunk: string): HiddenStep {
  let typed = text;
  let at = 0;
  while (at < chunk.length) {
    const character = chunk.charAt(at);
    at += 1;
    if (character === enter || character === newline) {
      // A paste ends with CR LF on some terminals: the LF goes too.
      // shortcut: an LF that comes in the next chunk stays as an empty
      // answer to the next question; hold it back if a terminal splits so.
      if (character === enter && chunk.charAt(at) === newline) at += 1;
      return { text: typed, used: at, ended: 'line' };
    }
    if (character === interrupt) return { text: '', used: at, ended: 'cancel' };
    if (character === endOfText) {
      if (typed.length === 0) return { text: '', used: at, ended: 'end' };
      continue;
    }
    if (character === erase || character === backspace) {
      typed = Array.from(typed).slice(0, -1).join('');
      continue;
    }
    if (character === escape) {
      const next = chunk.charAt(at);
      if (next !== '[' && next !== 'O') {
        // Alt with a key: both go.
        at += 1;
        continue;
      }
      const end = sequenceEndOf(chunk, at);
      // Split over two chunks: the rest of the sequence comes with the next.
      if (end === undefined) return { text: typed, used: at - 1 };
      at = end;
      continue;
    }
    if (character.charCodeAt(0) < 0x20) continue;
    typed += character;
  }
  return { text: typed, used: at };
}

/**
 * Creates the prompter over stdin.
 *
 * @param stream - stdin.
 * @param newLine - Ends the line on the screen after a secret, whose Enter
 *   the terminal does not echo in raw mode.
 * @returns The prompter. Call `close` when done.
 * @example
 * ```ts
 * const prompter = createPrompter(process.stdin, () => output.stderr(''));
 * ```
 */
export function createPrompter(
  stream: PromptStream,
  newLine: () => void,
): Prompter {
  const terminal =
    stream.isTTY === true && typeof stream.setRawMode === 'function';
  let buffer = '';
  let ended = false;
  let wake: (() => void) | undefined;
  const onData = (chunk: string): void => {
    buffer += chunk;
    wake?.();
  };
  const onEnd = (): void => {
    ended = true;
    wake?.();
  };
  stream.setEncoding('utf8');
  stream.on('data', onData);
  stream.on('end', onEnd);
  const more = (): Promise<void> =>
    new Promise((resolve) => {
      wake = () => {
        wake = undefined;
        resolve();
      };
      stream.resume();
    });

  const readLine = async (): Promise<Answer> => {
    for (;;) {
      const at = buffer.indexOf(newline);
      if (at >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        return {
          kind: 'line',
          text: line.endsWith(enter) ? line.slice(0, -1) : line,
        };
      }
      if (ended) {
        if (buffer.length === 0) return { kind: 'end' };
        const line = buffer;
        buffer = '';
        return { kind: 'line', text: line };
      }
      await more();
    }
  };

  const readHidden = async (): Promise<Answer> => {
    stream.setRawMode?.(true);
    try {
      let text = '';
      for (;;) {
        if (buffer.length > 0) {
          const step = hiddenStep(text, buffer);
          buffer = buffer.slice(step.used);
          text = step.text;
          if (step.ended === 'line') return { kind: 'line', text };
          if (step.ended !== undefined) return { kind: step.ended };
        }
        if (ended) return { kind: 'end' };
        await more();
      }
    } finally {
      stream.setRawMode?.(false);
      newLine();
    }
  };

  return Object.freeze({
    terminal,
    read: (secret: boolean) => (secret && terminal ? readHidden() : readLine()),
    close: () => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.pause();
    },
  });
}
