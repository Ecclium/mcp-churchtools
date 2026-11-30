import { describe, expect, it } from 'vitest';

import {
  isFailedSignIn,
  isSignInRefusal,
  presentedCredential,
  signInRefusals,
} from './refusals.js';

// Which refusals of a sign-in presented a credential and which count as a
// failed sign-in against the address of a client (ADR 0073, ADR 0074).
// The table lists every reason, so that a new one needs a decision here.

describe('the reasons to refuse a sign-in', () => {
  it.each([
    ['missing', false, false],
    ['scheme', false, false],
    ['form', true, true],
    ['checksum', true, true],
    ['unknown', true, true],
    ['expired', true, true],
    ['not_yet_valid', true, true],
    ['tokens_file', true, false],
    ['failed', true, false],
  ] as const)('%s: presented %s, counts %s', (reason, presented, counts) => {
    expect(presentedCredential(reason)).toBe(presented);
    expect(isFailedSignIn(reason)).toBe(counts);
  });

  it('decides every reason of the list in the table above', () => {
    expect([...signInRefusals]).toEqual([
      'missing',
      'scheme',
      'form',
      'checksum',
      'unknown',
      'expired',
      'not_yet_valid',
      'tokens_file',
      'failed',
    ]);
  });

  it('knows only the reasons of the list', () => {
    expect(isSignInRefusal('expired')).toBe(true);
    expect(isSignInRefusal('person-id-1')).toBe(false);
    expect(isSignInRefusal(undefined)).toBe(false);
  });
});
