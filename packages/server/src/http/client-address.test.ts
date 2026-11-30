import {
  type IpRange,
  parseTrustedProxies,
} from '@ecclium/mcp-churchtools-core';
import { describe, expect, it } from 'vitest';

import {
  clientAddressKeyOf,
  maxForwardedEntries,
  unknownAddressKey,
} from './client-address.js';

// The address of a client for the rate limit (ADR 0073): the socket, and
// X-Forwarded-For only from a trusted proxy, read from the right. Every
// rule has a case that would fail without it.

const ranges = (text: string): readonly IpRange[] => {
  const parsed = parseTrustedProxies(text);
  if (!parsed.ok) throw new Error(`no ranges: ${text}`);
  return parsed.ranges;
};

const proxies = ranges('10.0.0.0/8, fd00::/8');
const none: readonly IpRange[] = [];

describe('the address of the socket', () => {
  it.each([
    ['192.0.2.1', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['fe80::1%en0', 'fe80::/64'],
    ['::1', '::/64'],
  ])('counts %s as %s', (remote, key) => {
    expect(clientAddressKeyOf(remote, null, none)).toBe(key);
  });

  it.each([
    ['no address', undefined],
    ['an empty address', ''],
    ['a name', 'localhost'],
    ['an address with a port', '192.0.2.1:443'],
    ['an address that is too long', `fe80::1%${'x'.repeat(100)}`],
    ['a value that is no text', 7 as unknown as string],
  ])('counts %s as unknown', (_name, remote) => {
    expect(clientAddressKeyOf(remote, null, none)).toBe(unknownAddressKey);
  });
});

describe('X-Forwarded-For', () => {
  it('counts only when the socket is a trusted proxy', () => {
    expect(clientAddressKeyOf('192.0.2.1', '198.51.100.7', proxies)).toBe(
      '192.0.2.1',
    );
    expect(clientAddressKeyOf('10.0.0.2', '198.51.100.7', none)).toBe(
      '10.0.0.2',
    );
    // Counter-check: the same header from a trusted proxy counts.
    expect(clientAddressKeyOf('10.0.0.2', '198.51.100.7', proxies)).toBe(
      '198.51.100.7',
    );
  });

  it('takes the first address from the right that is no trusted proxy', () => {
    // The left entry is whatever the client sent; only the right ones
    // were written by trusted proxies.
    expect(
      clientAddressKeyOf(
        '10.0.0.2',
        '203.0.113.9, 198.51.100.7, 10.0.0.3',
        proxies,
      ),
    ).toBe('198.51.100.7');
  });

  it('takes the leftmost entry when every entry read is a trusted proxy', () => {
    expect(clientAddressKeyOf('10.0.0.2', '10.0.0.5, 10.0.0.3', proxies)).toBe(
      '10.0.0.5',
    );
  });

  it(`reads at most ${String(maxForwardedEntries)} entries from the right`, () => {
    const trustedEntries = Array.from(
      { length: maxForwardedEntries },
      (_value, index) => `10.0.1.${String(index + 1)}`,
    );
    const header = ['198.51.100.7', ...trustedEntries].join(', ');
    // The client lies one entry beyond the limit: the leftmost one read
    // counts, a trusted proxy, never an address further left.
    expect(clientAddressKeyOf('10.0.0.2', header, proxies)).toBe('10.0.1.1');
    // Counter-check: one trusted entry less, and the client is read.
    const shorter = ['198.51.100.7', ...trustedEntries.slice(1)].join(', ');
    expect(clientAddressKeyOf('10.0.0.2', shorter, proxies)).toBe(
      '198.51.100.7',
    );
  });

  it('keys an IPv6 client by its /64 and an IPv4 one in IPv6 as IPv4', () => {
    expect(
      clientAddressKeyOf('10.0.0.2', '2001:db8:1:2:3:4:5:6', proxies),
    ).toBe('2001:db8:1:2::/64');
    expect(clientAddressKeyOf('10.0.0.2', '::ffff:198.51.100.7', proxies)).toBe(
      '198.51.100.7',
    );
  });

  it('trusts a proxy in IPv6 and one that the socket gives in IPv6 form', () => {
    expect(clientAddressKeyOf('fd00::2', '198.51.100.7', proxies)).toBe(
      '198.51.100.7',
    );
    expect(clientAddressKeyOf('::ffff:10.0.0.2', '198.51.100.7', proxies)).toBe(
      '198.51.100.7',
    );
  });

  it('reads entries with spaces and tabs around them, and two headers joined', () => {
    expect(
      clientAddressKeyOf('10.0.0.2', ' 198.51.100.7 ,\t10.0.0.3\t', proxies),
    ).toBe('198.51.100.7');
  });

  it.each([
    ['no header', null],
    ['an empty header', ''],
    ['an entry with a port', '198.51.100.7:4711'],
    ['an entry in brackets', '[2001:db8::1]'],
    ['an empty entry on the right', '198.51.100.7,'],
    ['an empty entry before a trusted one', '198.51.100.7,, 10.0.0.3'],
    ['a name', 'client.example.org'],
    ['an obfuscated address', '198.051.100.7'],
    ['a long value without a comma', 'x'.repeat(16_000)],
    ['only a comma', ','],
  ])('counts the socket for %s', (_name, header) => {
    expect(clientAddressKeyOf('10.0.0.2', header, proxies)).toBe('10.0.0.2');
  });

  it('never counts what a client wrote left of an entry it cannot read', () => {
    expect(
      clientAddressKeyOf(
        '10.0.0.2',
        '198.51.100.7, unknown, 10.0.0.3',
        proxies,
      ),
    ).toBe('10.0.0.2');
  });
});
