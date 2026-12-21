import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  addressKeyOf,
  formatIpAddress,
  type IpAddress,
  type IpRange,
  isIpRange,
  maxTrustedProxies,
  maxTrustedProxiesLength,
  parseIpAddress,
  parseIpRange,
  parseTrustedProxies,
  rangeContains,
} from './trusted-proxies.js';

// The grammar of addresses and ranges of the server over HTTP (ADR 0073),
// which the loader and the way in of the server share. Every refusal
// stands next to a case that passes, so each test fails without the rule
// it covers. Only ranges for documentation, 10.0.0.0/8, fd00::/8,
// loopback and special or reserved addresses appear, none of a host.

const v4 = (...bytes: number[]): IpAddress => ({ version: 4, bytes });
const v6 = (...groups: number[]): IpAddress => ({
  version: 6,
  bytes: groups.flatMap((group) => [group >> 8, group & 0xff]),
});

const address = (text: string): IpAddress => {
  const parsed = parseIpAddress(text);
  if (parsed === undefined) throw new Error(`no address: ${text}`);
  return parsed;
};
const range = (text: string): IpRange => {
  const parsed = parseIpRange(text);
  if (parsed === undefined) throw new Error(`no range: ${text}`);
  return parsed;
};

describe('an address', () => {
  it.each([
    ['192.0.2.1', v4(192, 0, 2, 1)],
    ['0.0.0.0', v4(0, 0, 0, 0)],
    ['255.255.255.255', v4(255, 255, 255, 255)],
    ['::', v6(0, 0, 0, 0, 0, 0, 0, 0)],
    ['::1', v6(0, 0, 0, 0, 0, 0, 0, 1)],
    ['1::', v6(1, 0, 0, 0, 0, 0, 0, 0)],
    ['2001:db8::1', v6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1)],
    ['2001:DB8::1', v6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1)],
    [
      '2001:0db8:0000:0000:0000:0000:0000:0001',
      v6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1),
    ],
    ['1:2:3:4:5:6:7:8', v6(1, 2, 3, 4, 5, 6, 7, 8)],
    ['1:2:3:4:5:6::8', v6(1, 2, 3, 4, 5, 6, 0, 8)],
    ['1:2:3:4:5:6:192.0.2.1', v6(1, 2, 3, 4, 5, 6, 0xc000, 0x201)],
    ['64:ff9b::192.0.2.1', v6(0x64, 0xff9b, 0, 0, 0, 0, 0xc000, 0x201)],
    // An IPv4 address in IPv6 counts as the IPv4 address, written either
    // way; the deprecated compatible form stays IPv6.
    ['::ffff:192.0.2.1', v4(192, 0, 2, 1)],
    ['::ffff:c000:201', v4(192, 0, 2, 1)],
    ['::FFFF:192.0.2.1', v4(192, 0, 2, 1)],
    ['::192.0.2.1', v6(0, 0, 0, 0, 0, 0, 0xc000, 0x201)],
    ['::fffe:c000:201', v6(0, 0, 0, 0, 0, 0xfffe, 0xc000, 0x201)],
    ['0:0:0:0:1:ffff:c000:201', v6(0, 0, 0, 0, 1, 0xffff, 0xc000, 0x201)],
  ])('reads %s', (text, expected) => {
    expect(parseIpAddress(text)).toEqual(expected);
  });

  it.each([
    ['nothing', ''],
    ['three parts', '192.0.2'],
    ['five parts', '192.0.2.1.5'],
    ['a part over 255', '192.0.2.256'],
    ['a leading zero', '192.0.02.1'],
    ['four digits', '192.0.2.0001'],
    ['a sign', '192.0.2.-1'],
    ['a space before', ' 192.0.2.1'],
    ['a space after', '192.0.2.1 '],
    ['a port', '192.0.2.1:443'],
    ['an empty part', '192..2.1'],
    ['brackets', '[::1]'],
    ['a zone', 'fe80::1%en0'],
    ['three colons', ':::'],
    ['one leading colon', ':1:2:3:4:5:6:7'],
    ['one trailing colon', '1:2:3:4:5:6:7:'],
    ['nine groups', '1:2:3:4:5:6:7:8:9'],
    ['seven groups', '1:2:3:4:5:6:7'],
    ['eight groups and ::', '1:2:3:4:5:6:7::8'],
    ['two ::', '1::2::3'],
    ['five digits', '12345::'],
    ['a letter beyond f', 'g::'],
    ['IPv4 before ::', '192.0.2.1::'],
    ['IPv4 not last', '::192.0.2.1:5'],
    ['nine groups with IPv4', '1:2:3:4:5:6:7:192.0.2.1'],
    ['IPv4 with a leading zero', '::ffff:192.0.2.01'],
    ['46 characters', `${'0:'.repeat(22)}12`],
    ['a dot only', '.'],
  ])('refuses %s', (_name, text) => {
    expect(parseIpAddress(text)).toBeUndefined();
  });

  it('refuses a value that is no string', () => {
    expect(parseIpAddress(7 as unknown as string)).toBeUndefined();
  });

  it('reads the longest form and nothing longer', () => {
    const longest = 'ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255';
    expect(longest).toHaveLength(45);
    expect(parseIpAddress(longest)?.version).toBe(6);
    expect(parseIpAddress(`0${longest}`)).toBeUndefined();
  });

  it('gives a frozen address', () => {
    const parsed = address('2001:db8::1');
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.bytes)).toBe(true);
  });
});

describe('the canonical form', () => {
  it.each([
    [v4(192, 0, 2, 1), '192.0.2.1'],
    [v6(0, 0, 0, 0, 0, 0, 0, 0), '::'],
    [v6(0, 0, 0, 0, 0, 0, 0, 1), '::1'],
    [v6(1, 0, 0, 0, 0, 0, 0, 0), '1::'],
    [v6(1, 0, 2, 3, 4, 5, 6, 7), '1:0:2:3:4:5:6:7'],
    [v6(0x2001, 0xdb8, 0, 0, 1, 0, 0, 1), '2001:db8::1:0:0:1'],
    [v6(0x2001, 0xdb8, 0, 1, 0, 0, 0, 1), '2001:db8:0:1::1'],
    [v6(0xabcd, 0xef, 0, 0, 0, 0, 0, 0), 'abcd:ef::'],
  ])('writes %j as %s', (given, text) => {
    expect(formatIpAddress(given)).toBe(text);
  });

  // Generated addresses: the form is the one a URL parser writes, and it
  // reads back to the same bytes, so that one range has one spelling.
  it('writes what a URL parser writes and reads it back', async () => {
    const notMapped = fc
      .array(fc.integer({ min: 0, max: 255 }), {
        minLength: 16,
        maxLength: 16,
      })
      .filter(
        (bytes) =>
          !(
            bytes.slice(0, 10).every((byte) => byte === 0) &&
            bytes[10] === 255 &&
            bytes[11] === 255
          ),
      );
    const zeroy = fc.array(fc.constantFrom(0, 0, 0, 1, 0xffff), {
      minLength: 8,
      maxLength: 8,
    });
    await fc.assert(
      fc.property(
        fc.oneof(
          notMapped,
          zeroy.map((groups) =>
            groups.flatMap((group) => [group >> 8, group & 0xff]),
          ),
        ),
        (bytes) => {
          const text = formatIpAddress({ version: 6, bytes });
          expect(new URL(`http://[${text}]/`).hostname).toBe(`[${text}]`);
          const back = parseIpAddress(text);
          if (back?.version === 6) expect(back.bytes).toEqual(bytes);
          else expect(back?.bytes).toEqual(bytes.slice(12));
        },
      ),
      { seed: 73_005, numRuns: 400 },
    );
  });
});

describe('a range of the configuration', () => {
  it.each([
    ['10.0.0.0/8', v4(10, 0, 0, 0), 8],
    ['10.16.0.0/12', v4(10, 16, 0, 0), 12],
    ['192.0.2.0/24', v4(192, 0, 2, 0), 24],
    ['192.0.2.1', v4(192, 0, 2, 1), 32],
    ['192.0.2.1/32', v4(192, 0, 2, 1), 32],
    ['fc00::/7', v6(0xfc00, 0, 0, 0, 0, 0, 0, 0), 7],
    ['fd00::/8', v6(0xfd00, 0, 0, 0, 0, 0, 0, 0), 8],
    ['2001:db8::/32', v6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 0), 32],
    ['::1', v6(0, 0, 0, 0, 0, 0, 0, 1), 128],
    ['2001:db8::1/128', v6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1), 128],
  ])('reads %s', (text, first, prefix) => {
    expect(parseIpRange(text)).toEqual({ address: first, prefix });
  });

  it.each([
    ['nothing', ''],
    ['every IPv4 address', '0.0.0.0/0'],
    ['an IPv4 range wider than /8', '10.0.0.0/7'],
    ['every IPv6 address', '::/0'],
    ['an IPv6 range wider than /7', '::/6'],
    ['a bit after the prefix', '192.0.2.1/24'],
    ['a bit in a byte after the prefix', '198.51.100.0/16'],
    ['a bit after a prefix within a byte', '192.0.2.192/25'],
    ['an IPv6 bit after the prefix', '2001:db8::1/32'],
    ['an IPv4 prefix over 32', '192.0.2.0/33'],
    ['an IPv6 prefix over 128', '2001:db8::/129'],
    ['a leading zero in the prefix', '192.0.2.0/024'],
    ['no prefix after the slash', '192.0.2.0/'],
    ['no address before the slash', '/24'],
    ['a space in the prefix', '192.0.2.0/ 24'],
    ['two slashes', '192.0.2.0/24/24'],
    ['upper case', '2001:DB8::/32'],
    ['a zero group not compressed', '2001:db8:0::/48'],
    ['leading zeros in a group', '2001:0db8::/32'],
    ['brackets', '[2001:db8::]/32'],
    ['an IPv4 address in IPv6', '::ffff:192.0.2.0/120'],
    ['an IPv4 address in IPv6 as groups', '::ffff:c000:200/120'],
    ['a name', 'proxy'],
    ['too long', `2001:db8::/${'1'.repeat(40)}`],
  ])('refuses %s', (_name, text) => {
    expect(parseIpRange(text)).toBeUndefined();
  });

  it('refuses a value that is no string', () => {
    expect(parseIpRange(undefined as unknown as string)).toBeUndefined();
  });

  it('gives a frozen range', () => {
    const parsed = range('192.0.2.0/24');
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.address)).toBe(true);
  });
});

describe('the list of trusted proxies', () => {
  it('reads ranges with spaces around them, in their order, once each', () => {
    const result = parseTrustedProxies(
      ' 10.0.0.0/8 ,2001:db8::/32, 10.0.0.0/8,192.0.2.1',
    );
    expect(result).toEqual({
      ok: true,
      ranges: [range('10.0.0.0/8'), range('2001:db8::/32'), range('192.0.2.1')],
    });
  });

  it.each([
    ['nothing', '', 0],
    ['spaces only', '   ', 0],
    ['an empty entry', '10.0.0.0/8,', 2],
    ['an empty first entry', ',10.0.0.0/8', 1],
    ['a name', '10.0.0.0/8, proxy', 2],
    ['a range too wide', '0.0.0.0/0', 1],
  ])('names the place of %s', (_name, text, entry) => {
    expect(parseTrustedProxies(text)).toEqual({ ok: false, entry });
  });

  it('keeps the same address with another prefix and counts repeats against the most entries', () => {
    const both = parseTrustedProxies('10.0.0.0/8, 10.0.0.0/16');
    expect(both.ok && both.ranges.map((entry) => entry.prefix)).toEqual([
      8, 16,
    ]);
    expect(
      parseTrustedProxies(
        new Array<string>(maxTrustedProxies + 1).fill('10.0.0.0/8').join(','),
      ),
    ).toEqual({ ok: false, entry: maxTrustedProxies + 1 });
  });

  it('reads the most entries and refuses one more', () => {
    const entries = Array.from(
      { length: maxTrustedProxies },
      (_value, index) => `10.0.${String(index)}.0/24`,
    );
    const most = parseTrustedProxies(entries.join(','));
    expect(most.ok && most.ranges.length).toBe(maxTrustedProxies);
    expect(parseTrustedProxies([...entries, '192.0.2.0/24'].join(','))).toEqual(
      { ok: false, entry: maxTrustedProxies + 1 },
    );
  });

  it('bounds its length so that the most entries of the longest form fit', () => {
    const longest = 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff/128';
    const value = new Array<string>(maxTrustedProxies).fill(longest).join(', ');
    expect(value.length).toBeLessThanOrEqual(maxTrustedProxiesLength);
  });

  it('refuses a value that is no string', () => {
    expect(parseTrustedProxies(null as unknown as string)).toEqual({
      ok: false,
      entry: 0,
    });
  });
});

describe('the form of a range', () => {
  it('takes what the grammar gives', () => {
    expect(isIpRange(range('192.0.2.0/24'))).toBe(true);
    expect(isIpRange(range('fc00::/7'))).toBe(true);
  });

  it.each([
    ['null', null],
    ['a text', '192.0.2.0/24'],
    ['a prefix of 0', { address: v4(0, 0, 0, 0), prefix: 0 }],
    ['a prefix over the bits', { address: v4(192, 0, 2, 0), prefix: 33 }],
    [
      'a prefix that is no integer',
      { address: v4(192, 0, 2, 0), prefix: 24.5 },
    ],
    ['a prefix that is a text', { address: v4(192, 0, 2, 0), prefix: '24' }],
    ['a bit after the prefix', { address: v4(192, 0, 2, 1), prefix: 24 }],
    ['five bytes', { address: v4(192, 0, 2, 0, 0), prefix: 24 }],
    ['a byte over 255', { address: v4(192, 0, 256, 0), prefix: 24 }],
    [
      'a byte that is a text',
      { address: v4(192, 0, 2, '0' as never), prefix: 24 },
    ],
    ['version 5', { address: { version: 5, bytes: [0, 0, 0, 0] }, prefix: 8 }],
    ['an IPv6 prefix of 6', { address: v6(0, 0, 0, 0, 0, 0, 0, 0), prefix: 6 }],
    [
      'an IPv6 prefix over 128',
      { address: v6(0, 0, 0, 0, 0, 0, 0, 0), prefix: 129 },
    ],
    ['no bytes', { address: { version: 4 }, prefix: 8 }],
    ['no address', { prefix: 8 }],
    [
      'an IPv4 address in IPv6',
      {
        address: v6(0, 0, 0, 0, 0, 0xffff, 0xc000, 0x200),
        prefix: 120,
      },
    ],
  ])('refuses %s', (_name, value) => {
    expect(isIpRange(value)).toBe(false);
  });
});

describe('whether a range holds an address', () => {
  it.each([
    ['192.0.2.0/24', '192.0.2.0', true],
    ['192.0.2.0/24', '192.0.2.255', true],
    ['192.0.2.0/24', '198.51.100.0', false],
    ['192.0.2.0/24', '203.0.113.255', false],
    ['192.0.2.128/25', '192.0.2.200', true],
    ['192.0.2.128/25', '192.0.2.1', false],
    ['192.0.2.1', '192.0.2.1', true],
    ['192.0.2.1', '192.0.2.2', false],
    ['fc00::/7', 'fd12::1', true],
    ['fc00::/7', 'fc00::', true],
    ['fc00::/7', 'fe00::', false],
    ['2001:db8::/32', '2001:db8:ffff::1', true],
    ['2001:db8::/48', '2001:db8:1::1', false],
    // An IPv4 client on a socket bound to :: matches an IPv4 range.
    ['192.0.2.0/24', '::ffff:192.0.2.7', true],
    // The versions never mix.
    ['::/7', '192.0.2.1', false],
    ['10.0.0.0/8', '::a00:1', false],
  ])('%s holds %s: %s', (given, text, holds) => {
    expect(rangeContains(range(given), address(text))).toBe(holds);
  });

  // Against a reference with BigInt: an address lies in a range exactly
  // when its first prefix bits are those of the range.
  it('agrees with a reference for generated ranges and addresses', async () => {
    const toBig = (bytes: readonly number[]): bigint =>
      bytes.reduce((sum, byte) => (sum << 8n) | BigInt(byte), 0n);
    const bytes16 = fc.array(fc.integer({ min: 0, max: 255 }), {
      minLength: 16,
      maxLength: 16,
    });
    await fc.assert(
      fc.property(
        bytes16,
        bytes16,
        fc.integer({ min: 7, max: 128 }),
        fc.integer({ min: 0, max: 128 }),
        (base, other, prefix, shared) => {
          // Share some leading bits, so that both answers occur.
          const keep = BigInt(Math.min(shared, 128));
          const all = (1n << 128n) - 1n;
          const high = keep === 0n ? 0n : all ^ ((1n << (128n - keep)) - 1n);
          const mixed = (toBig(base) & high) | (toBig(other) & ~high & all);
          const addressBytes = Array.from({ length: 16 }, (_value, index) =>
            Number((mixed >> BigInt(8 * (15 - index))) & 0xffn),
          );
          const mask = all ^ ((1n << BigInt(128 - prefix)) - 1n);
          const first = toBig(base) & mask;
          const firstBytes = Array.from({ length: 16 }, (_value, index) =>
            Number((first >> BigInt(8 * (15 - index))) & 0xffn),
          );
          const given: IpRange = {
            address: { version: 6, bytes: firstBytes },
            prefix,
          };
          const holds = (toBig(addressBytes) & mask) === first;
          expect(
            rangeContains(given, { version: 6, bytes: addressBytes }),
          ).toBe(holds);
        },
      ),
      { seed: 73_007, numRuns: 400 },
    );
  });
});

describe('the key of an address', () => {
  it.each([
    ['192.0.2.1', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8::/64'],
    ['::1', '::/64'],
    ['2001:db8:0:0:1::', '2001:db8::/64'],
  ])('of %s is %s', (text, key) => {
    expect(addressKeyOf(address(text))).toBe(key);
  });

  it('is the same within one /64 and differs in the next', () => {
    expect(addressKeyOf(address('2001:db8:1:2::1'))).toBe(
      addressKeyOf(address('2001:db8:1:2:ffff:ffff:ffff:ffff')),
    );
    expect(addressKeyOf(address('2001:db8:1:2::1'))).not.toBe(
      addressKeyOf(address('2001:db8:1:3::1')),
    );
  });
});
