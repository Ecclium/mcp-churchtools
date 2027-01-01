import { describe, expect, it } from 'vitest';

import { createPrompter, hiddenStep, type PromptStream } from './input.js';

// The answers of `ecclium init`: what a terminal in raw mode sends while a
// secret is typed, and the prompter over a stream that stands in for stdin.

const control = (code: number): string => String.fromCharCode(code);
const ctrlC = control(3);
const ctrlD = control(4);
const escape = control(27);

describe('hiddenStep', () => {
  it('ends the line with Enter, with LF or with CR LF of a paste', () => {
    expect(hiddenStep('', 'abc\r')).toEqual({
      text: 'abc',
      used: 4,
      ended: 'line',
    });
    expect(hiddenStep('', 'abc\n')).toEqual({
      text: 'abc',
      used: 4,
      ended: 'line',
    });
    expect(hiddenStep('', 'abc\r\nnext')).toEqual({
      text: 'abc',
      used: 5,
      ended: 'line',
    });
  });

  it('keeps the text typed so far and goes on in the next chunk', () => {
    expect(hiddenStep('', 'ab')).toEqual({ text: 'ab', used: 2 });
    expect(hiddenStep('ab', 'c\r')).toEqual({
      text: 'abc',
      used: 2,
      ended: 'line',
    });
  });

  it('cancels with Ctrl-C and drops what was typed', () => {
    expect(hiddenStep('secret', `x${ctrlC}rest`)).toEqual({
      text: '',
      used: 2,
      ended: 'cancel',
    });
  });

  it('ends the input with Ctrl-D only on an empty line', () => {
    expect(hiddenStep('', ctrlD)).toEqual({ text: '', used: 1, ended: 'end' });
    expect(hiddenStep('ab', `${ctrlD}c\r`)).toEqual({
      text: 'abc',
      used: 3,
      ended: 'line',
    });
  });

  it('removes the last character with DEL and Backspace, a whole code point', () => {
    expect(hiddenStep('', `abc${control(127)}\r`).text).toBe('ab');
    expect(hiddenStep('', `abc${control(8)}${control(8)}\r`).text).toBe('a');
    expect(hiddenStep('a😀', `${control(127)}\r`).text).toBe('a');
    expect(hiddenStep('', `${control(127)}a\r`).text).toBe('a');
  });

  it('drops control sequences and control characters, never keeps them in the secret', () => {
    // Arrow keys, a key with modifiers, Alt with a key, a tab.
    const chunk = `a${escape}[A${escape}[1;5Cb${escape}xc\td\r`;
    expect(hiddenStep('', chunk)).toEqual({
      text: 'abcd',
      used: chunk.length,
      ended: 'line',
    });
    // Arrow keys in application mode.
    expect(hiddenStep('', `a${escape}OAb${escape}OD\r`).text).toBe('ab');
  });

  it('keeps a control sequence the terminal split for the next chunk', () => {
    expect(hiddenStep('ab', `c${escape}[1;`)).toEqual({ text: 'abc', used: 1 });
    expect(hiddenStep('abc', `${escape}[1;5Cd\r`).text).toBe('abcd');
    expect(hiddenStep('', `a${escape}O`)).toEqual({ text: 'a', used: 1 });
  });
});

/** A stream that stands in for stdin, fed by the test. */
const streamOf = (terminal: boolean) => {
  const data = new Set<(chunk: string) => void>();
  const end = new Set<() => void>();
  const rawModes: boolean[] = [];
  const calls: string[] = [];
  const stream: PromptStream = {
    isTTY: terminal,
    setRawMode: terminal
      ? (mode: boolean) => {
          rawModes.push(mode);
        }
      : undefined,
    setEncoding: () => undefined,
    on: (event: 'data' | 'end', listener: (chunk: string) => void) => {
      if (event === 'data') data.add(listener);
      else end.add(listener as () => void);
    },
    off: (event: 'data' | 'end', listener: (chunk: string) => void) => {
      if (event === 'data') data.delete(listener);
      else end.delete(listener as () => void);
    },
    resume: () => calls.push('resume'),
    pause: () => calls.push('pause'),
  };
  return {
    stream,
    rawModes,
    calls,
    listeners: () => data.size + end.size,
    send: (chunk: string) => {
      for (const listener of data) listener(chunk);
    },
    end: () => {
      for (const listener of end) listener();
    },
  };
};

describe('createPrompter', () => {
  it('reads lines from a pipe, without the CR of CR LF, a last line without break and then the end', async () => {
    const input = streamOf(false);
    const prompter = createPrompter(input.stream, () => undefined);
    expect(prompter.terminal).toBe(false);
    input.send('first\r\nsec');
    input.send('ond\nlast');
    input.end();
    expect(await prompter.read(false)).toEqual({ kind: 'line', text: 'first' });
    // Without a terminal a secret is a line like any other.
    expect(await prompter.read(true)).toEqual({ kind: 'line', text: 'second' });
    expect(await prompter.read(false)).toEqual({ kind: 'line', text: 'last' });
    expect(await prompter.read(false)).toEqual({ kind: 'end' });
    expect(input.rawModes).toEqual([]);
  });

  it('waits for data that comes later', async () => {
    const input = streamOf(false);
    const prompter = createPrompter(input.stream, () => undefined);
    const answer = prompter.read(false);
    input.send('late');
    input.send('r\n');
    expect(await answer).toEqual({ kind: 'line', text: 'later' });
    expect(input.calls).toContain('resume');
  });

  it('reads a secret on a terminal in raw mode and ends its line on the screen', async () => {
    const input = streamOf(true);
    let newLines = 0;
    const prompter = createPrompter(input.stream, () => {
      newLines += 1;
    });
    expect(prompter.terminal).toBe(true);
    const answer = prompter.read(true);
    input.send(`to${escape}[`);
    input.send('Aken\rnext\n');
    expect(await answer).toEqual({ kind: 'line', text: 'token' });
    expect(input.rawModes).toEqual([true, false]);
    expect(newLines).toBe(1);
    // What came after Enter stays for the next question.
    expect(await prompter.read(false)).toEqual({ kind: 'line', text: 'next' });
  });

  it('cancels a secret with Ctrl-C and leaves raw mode', async () => {
    const input = streamOf(true);
    const prompter = createPrompter(input.stream, () => undefined);
    const answer = prompter.read(true);
    input.send(`par${ctrlC}`);
    expect(await answer).toEqual({ kind: 'cancel' });
    expect(input.rawModes).toEqual([true, false]);
  });

  it('ends a secret when the input ends and leaves raw mode', async () => {
    const input = streamOf(true);
    const prompter = createPrompter(input.stream, () => undefined);
    const answer = prompter.read(true);
    input.send('half');
    input.end();
    expect(await answer).toEqual({ kind: 'end' });
    expect(input.rawModes).toEqual([true, false]);
  });

  it('stops reading on close', () => {
    const input = streamOf(false);
    const prompter = createPrompter(input.stream, () => undefined);
    expect(input.listeners()).toBe(2);
    prompter.close();
    expect(input.listeners()).toBe(0);
    expect(input.calls).toContain('pause');
  });
});
