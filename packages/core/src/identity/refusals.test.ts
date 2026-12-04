import { describe, expect, it } from 'vitest';

import {
  isFailedSignIn,
  isSignInRefusal,
  namesToken,
  presentedCredential,
  signInRefusals,
} from './refusals.js';

// Which refusals of a sign-in presented a credential, which count as a
// failed sign-in against the address of a client (ADR 0073, ADR 0074), and
// which found the entry of the token, so that the refusal can name it. The
// table lists every reason, so that a new one needs a decision here.

describe('the reasons to refuse a sign-in', () => {
  it.each([
    ['missing', false, false, false],
    ['scheme', false, false, false],
    ['form', true, true, false],
    ['checksum', true, true, false],
    ['unknown', true, true, false],
    ['expired', true, true, true],
    ['not_yet_valid', true, true, true],
    ['algorithm', true, true, false],
    ['type', true, true, false],
    ['key', true, true, false],
    ['signature', true, true, false],
    ['issuer', true, true, false],
    ['audience', true, true, false],
    ['subject', true, true, false],
    ['scope', true, true, false],
    ['jwt_expired', true, false, false],
    ['keys', true, false, false],
    ['tokens_file', true, false, false],
    ['failed', true, false, false],
  ] as const)(
    '%s: presented %s, counts %s, names the token %s',
    (reason, presented, counts, named) => {
      expect(presentedCredential(reason)).toBe(presented);
      expect(isFailedSignIn(reason)).toBe(counts);
      expect(namesToken(reason)).toBe(named);
    },
  );

  it('decides every reason of the list in the table above', () => {
    expect([...signInRefusals]).toEqual([
      'missing',
      'scheme',
      'form',
      'checksum',
      'unknown',
      'expired',
      'not_yet_valid',
      'algorithm',
      'type',
      'key',
      'signature',
      'issuer',
      'audience',
      'subject',
      'scope',
      'jwt_expired',
      'keys',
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
