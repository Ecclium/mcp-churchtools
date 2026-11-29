/**
 * IP addresses and ranges for the server over HTTP (ADR 0073): the grammar
 * of `ECCLIUM_TRUSTED_PROXIES`, the reading of an address a client comes
 * from, and the key under which the rate limit counts the failed sign-ins
 * of one address.
 *
 * It is own code with fixed bounds and without regular expressions over
 * what a client sends: `node:net` belongs to the outbound path alone (ADR
 * 0022), and its `BlockList` would take forms this grammar refuses. It
 * lives in the configuration, so that the loader, `ecclium config check`
 * and the server read a range alike.
 *
 * - An address is read in any form RFC 4291 allows, IPv4 only as four
 *   decimal parts without leading zeros. An IPv4 address in IPv6
 *   (`::ffff:192.0.2.1`) counts as the IPv4 address, so that a client on
 *   a socket bound to `::` matches an IPv4 range and keys as IPv4.
 * - A range of the configuration is read only in its canonical form, the
 *   way {@link formatIpAddress} writes its address, with no bit set after
 *   the prefix, and no wider than the widest private ranges, `10.0.0.0/8`
 *   and `fc00::/7`: a wider one would take in public addresses of others,
 *   and every client in it could choose its own address in
 *   `X-Forwarded-For`.
 *
 * @packageDocumentation
 */

/** An IP address as its bytes: 4 for IPv4, 16 for IPv6. */
export interface IpAddress {
  /** The version: 4 or 6. */
  readonly version: 4 | 6;
  /** The bytes, each from 0 to 255, 4 or 16 of them. */
  readonly bytes: readonly number[];
}

/** A range of addresses: its first address and its prefix in bits. */
export interface IpRange {
  /** The first address of the range, with no bit set after the prefix. */
  readonly address: IpAddress;
  /** The length of the prefix in bits. */
  readonly prefix: number;
}

/** What {@link parseTrustedProxies} gives back. */
export type TrustedProxiesResult =
  | { readonly ok: true; readonly ranges: readonly IpRange[] }
  | {
      readonly ok: false;
      /**
       * The place of the first entry that is no range, counted from 1, or 0
       * for a list without entries. Never the entry itself.
       */
      readonly entry: number;
    };

/** The most entries of `ECCLIUM_TRUSTED_PROXIES`. */
export const maxTrustedProxies = 32;

/** The widest prefix of an IPv4 range, the one of `10.0.0.0/8`. */
export const widestIpv4Prefix = 8;

/** The widest prefix of an IPv6 range, the one of `fc00::/7`. */
export const widestIpv6Prefix = 7;

/**
 * The longest address this module reads: an IPv6 address with an IPv4
 * address at its end, such as `ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255`.
 */
export const maxIpAddressLength = 45;

// The longest canonical range: eight groups of four digits and /128.
const maxRangeLength = 39 + '/128'.length;

/**
 * The longest value of `ECCLIUM_TRUSTED_PROXIES`: the most entries of the
 * longest form, each with a comma and a space.
 */
export const maxTrustedProxiesLength = maxTrustedProxies * (maxRangeLength + 2);

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;

// The value of one hex digit, in either case, or -1.
const hexValue = (code: number): number => {
  if (isDigit(code)) return code - 0x30;
  if (code >= 0x61 && code <= 0x66) return code - 0x57;
  if (code >= 0x41 && code <= 0x46) return code - 0x37;
  return -1;
};

// A number of 1 to `digits` decimal digits without a leading zero.
const decimalOf = (text: string, digits: number): number | undefined => {
  if (text.length === 0 || text.length > digits) return undefined;
  if (text.length > 1 && text.charCodeAt(0) === 0x30) return undefined;
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (!isDigit(code)) return undefined;
    value = value * 10 + (code - 0x30);
  }
  return value;
};

// Four decimal parts from 0 to 255, without leading zeros, which some
// readers take for octal.
const ipv4BytesOf = (text: string): number[] | undefined => {
  const parts = text.split('.');
  if (parts.length !== 4) return undefined;
  const bytes: number[] = [];
  for (const part of parts) {
    const value = decimalOf(part, 3);
    if (value === undefined || value > 255) return undefined;
    bytes.push(value);
  }
  return bytes;
};

// One group of an IPv6 address: one to four hex digits.
const groupOf = (text: string): number | undefined => {
  if (text.length === 0 || text.length > 4) return undefined;
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    const digit = hexValue(text.charCodeAt(index));
    if (digit < 0) return undefined;
    value = value * 16 + digit;
  }
  return value;
};

// The groups on one side of `::`; only the last may be an IPv4 address,
// and only on the right side.
const groupsOf = (
  text: string,
  mayEndInIpv4: boolean,
): number[] | undefined => {
  if (text === '') return [];
  const parts = text.split(':');
  const groups: number[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.includes('.')) {
      if (!mayEndInIpv4 || index !== parts.length - 1) return undefined;
      const bytes = ipv4BytesOf(part);
      if (bytes === undefined) return undefined;
      const [a = 0, b = 0, c = 0, d = 0] = bytes;
      groups.push(a * 256 + b, c * 256 + d);
    } else {
      const group = groupOf(part);
      if (group === undefined) return undefined;
      groups.push(group);
    }
  }
  return groups;
};

// Eight groups, or fewer around one `::` that stands for at least one.
const ipv6BytesOf = (text: string): number[] | undefined => {
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const [head = '', tail] = halves;
  let groups: number[];
  if (tail === undefined) {
    const all = groupsOf(head, true);
    if (all?.length !== 8) return undefined;
    groups = all;
  } else {
    const first = groupsOf(head, false);
    const last = groupsOf(tail, true);
    if (
      first === undefined ||
      last === undefined ||
      first.length + last.length > 7
    ) {
      return undefined;
    }
    const zeros = new Array<number>(8 - first.length - last.length).fill(0);
    groups = [...first, ...zeros, ...last];
  }
  return groups.flatMap((group) => [group >> 8, group & 0xff]);
};

const addressOf = (version: 4 | 6, bytes: readonly number[]): IpAddress =>
  Object.freeze({ version, bytes: Object.freeze([...bytes]) });

// An address as written, without mapping IPv4 in IPv6.
const readIp = (text: string): IpAddress | undefined => {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > maxIpAddressLength
  ) {
    return undefined;
  }
  if (text.includes(':')) {
    const bytes = ipv6BytesOf(text);
    return bytes === undefined ? undefined : addressOf(6, bytes);
  }
  const bytes = ipv4BytesOf(text);
  return bytes === undefined ? undefined : addressOf(4, bytes);
};

// Whether the bytes of an IPv6 address hold an IPv4 address,
// ::ffff:0:0/96 (RFC 4291, section 2.5.5.2).
const isMapped = (bytes: readonly number[]): boolean =>
  bytes.length === 16 &&
  bytes.slice(0, 10).every((byte) => byte === 0) &&
  bytes[10] === 0xff &&
  bytes[11] === 0xff;

/**
 * Reads an IP address in any form RFC 4291 allows, IPv4 as four decimal
 * parts without leading zeros. An IPv4 address in IPv6 gives the IPv4
 * address. A zone, a port, brackets or spaces are no address.
 *
 * @param text - The address, such as `192.0.2.1` or `2001:DB8::1`.
 * @returns The address, frozen, or `undefined` when the text is none.
 * @example
 * ```ts
 * parseIpAddress('::ffff:192.0.2.1'); // { version: 4, bytes: [192, 0, 2, 1] }
 * parseIpAddress('192.0.2.1:443'); // undefined
 * ```
 */
export function parseIpAddress(text: string): IpAddress | undefined {
  const address = readIp(text);
  if (address?.version === 6 && isMapped(address.bytes)) {
    return addressOf(4, address.bytes.slice(12));
  }
  return address;
}

/**
 * Writes an address in its canonical form: IPv4 as four decimal parts,
 * IPv6 in lower case without leading zeros, with the first longest run of
 * at least two groups of zeros as `::`, the form a URL parser writes.
 *
 * @param address - An address of this module.
 * @returns The text.
 * @example
 * ```ts
 * formatIpAddress({ version: 6, bytes: [0x20, 0x01, 0x0d, 0xb8, ...new Array(12).fill(0)] }); // '2001:db8::'
 * ```
 */
export function formatIpAddress(address: IpAddress): string {
  const { bytes } = address;
  if (address.version === 4) return bytes.join('.');
  const groups: number[] = [];
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    groups.push((bytes[index] ?? 0) * 256 + (bytes[index + 1] ?? 0));
  }
  // The first longest run of zeros, if it has at least two groups.
  let bestStart = -1;
  let bestLength = 1;
  for (let start = 0; start < groups.length; start += 1) {
    let length = 0;
    while (groups[start + length] === 0) length += 1;
    if (length > bestLength) {
      bestStart = start;
      bestLength = length;
    }
  }
  const hex = (part: readonly number[]): string =>
    part.map((group) => group.toString(16)).join(':');
  if (bestStart === -1) return hex(groups);
  return `${hex(groups.slice(0, bestStart))}::${hex(groups.slice(bestStart + bestLength))}`;
}

// Whether the first `prefix` bits of two lists of bytes are equal.
const prefixMatches = (
  left: readonly number[],
  right: readonly number[],
  prefix: number,
): boolean => {
  const whole = Math.floor(prefix / 8);
  for (let index = 0; index < whole; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  const rest = prefix % 8;
  if (rest === 0) return true;
  const mask = (0xff << (8 - rest)) & 0xff;
  return ((left[whole] ?? 0) & mask) === ((right[whole] ?? 0) & mask);
};

// Whether no bit after the prefix is set.
const onlyPrefix = (bytes: readonly number[], prefix: number): boolean =>
  bytes.every((byte, index) => {
    const start = index * 8;
    if (start + 8 <= prefix) return true;
    const kept = Math.max(0, prefix - start);
    return (byte & (0xff >> kept)) === 0;
  });

const widestOf = (version: 4 | 6): number =>
  version === 4 ? widestIpv4Prefix : widestIpv6Prefix;

/**
 * Reads one range of `ECCLIUM_TRUSTED_PROXIES`: an address in the form
 * {@link formatIpAddress} writes it, without brackets, and optionally a
 * slash with the prefix in bits, without a leading zero. Without a prefix
 * the range is the one address. The prefix lies from 8 to 32 for IPv4 and
 * from 7 to 128 for IPv6, no bit after it is set, and an IPv4 address in
 * IPv6 form is refused: write the IPv4 address.
 *
 * @param text - One entry, such as `192.0.2.0/24` or `2001:db8::/32`.
 * @returns The range, frozen, or `undefined`.
 * @example
 * ```ts
 * parseIpRange('10.0.0.0/8'); // { address: ..., prefix: 8 }
 * parseIpRange('0.0.0.0/0'); // undefined
 * parseIpRange('192.0.2.1/24'); // undefined, a bit after the prefix is set
 * ```
 */
export function parseIpRange(text: string): IpRange | undefined {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > maxRangeLength
  ) {
    return undefined;
  }
  const slash = text.indexOf('/');
  const written = slash === -1 ? text : text.slice(0, slash);
  const address = readIp(written);
  if (address === undefined || formatIpAddress(address) !== written) {
    return undefined;
  }
  if (address.version === 6 && isMapped(address.bytes)) return undefined;
  const bits = address.bytes.length * 8;
  const prefix = slash === -1 ? bits : decimalOf(text.slice(slash + 1), 3);
  if (
    prefix === undefined ||
    prefix < widestOf(address.version) ||
    prefix > bits ||
    !onlyPrefix(address.bytes, prefix)
  ) {
    return undefined;
  }
  return Object.freeze({ address, prefix });
}

/**
 * Reads the list of `ECCLIUM_TRUSTED_PROXIES`: ranges separated by commas,
 * spaces around an entry do not count. A list without entries, an empty
 * entry, an entry that is no range and more than {@link maxTrustedProxies}
 * entries end the reading; the result names only the place of the entry,
 * never its text.
 *
 * @param text - The list, such as `10.0.0.0/8, 2001:db8::/32`.
 * @returns The ranges in their order without repeats, or the place of the
 *   first entry that is no range.
 * @example
 * ```ts
 * parseTrustedProxies('198.51.100.0/24'); // { ok: true, ranges: [...] }
 * parseTrustedProxies('198.51.100.0/24, proxy'); // { ok: false, entry: 2 }
 * ```
 */
export function parseTrustedProxies(text: string): TrustedProxiesResult {
  if (typeof text !== 'string') return Object.freeze({ ok: false, entry: 0 });
  const entries = text.split(',').map((entry) => entry.trim());
  if (entries.length === 1 && entries[0] === '') {
    return Object.freeze({ ok: false, entry: 0 });
  }
  const ranges: IpRange[] = [];
  for (const [index, entry] of entries.entries()) {
    const range = index < maxTrustedProxies ? parseIpRange(entry) : undefined;
    if (range === undefined) {
      return Object.freeze({ ok: false, entry: index + 1 });
    }
    const known = ranges.some(
      (other) =>
        other.prefix === range.prefix &&
        formatIpAddress(other.address) === formatIpAddress(range.address),
    );
    if (!known) ranges.push(range);
  }
  return Object.freeze({ ok: true, ranges: Object.freeze(ranges) });
}

const isAddress = (value: unknown): value is IpAddress => {
  if (typeof value !== 'object' || value === null) return false;
  const { version, bytes } = value as Readonly<Record<string, unknown>>;
  return (
    (version === 4 || version === 6) &&
    Array.isArray(bytes) &&
    bytes.length === (version === 4 ? 4 : 16) &&
    bytes.every(
      (byte) =>
        typeof byte === 'number' &&
        Number.isInteger(byte) &&
        byte >= 0 &&
        byte <= 255,
    )
  );
};

/**
 * Whether a value has the form of a range this module gives out, so that a
 * caller cannot hand the server a range the grammar would refuse.
 *
 * @param value - Anything.
 * @returns Whether it is a range in the bounds of {@link parseIpRange}.
 * @example
 * ```ts
 * isIpRange(parseIpRange('192.0.2.0/24')); // true
 * isIpRange({ address: { version: 4, bytes: [0, 0, 0, 0] }, prefix: 0 }); // false
 * ```
 */
export function isIpRange(value: unknown): value is IpRange {
  if (typeof value !== 'object' || value === null) return false;
  const { address, prefix } = value as Readonly<Record<string, unknown>>;
  if (!isAddress(address) || typeof prefix !== 'number') return false;
  if (address.version === 6 && isMapped(address.bytes)) return false;
  return (
    Number.isInteger(prefix) &&
    prefix >= widestOf(address.version) &&
    prefix <= address.bytes.length * 8 &&
    onlyPrefix(address.bytes, prefix)
  );
}

/**
 * Whether an address lies in a range of the same version.
 *
 * @param range - A range of this module.
 * @param address - An address of this module.
 * @returns Whether its first `prefix` bits are those of the range.
 * @example
 * ```ts
 * rangeContains(parseIpRange('192.0.2.0/24'), parseIpAddress('192.0.2.7')); // true
 * ```
 */
export function rangeContains(range: IpRange, address: IpAddress): boolean {
  return (
    range.address.version === address.version &&
    prefixMatches(range.address.bytes, address.bytes, range.prefix)
  );
}

/**
 * The key under which the rate limit counts one address: an IPv4 address
 * whole, an IPv6 address by its first 64 bits, because a single host
 * usually holds a whole /64 and would otherwise count anew with each of
 * its addresses (ADR 0073).
 *
 * @param address - An address of this module.
 * @returns The key, such as `192.0.2.1` or `2001:db8:1:2::/64`.
 * @example
 * ```ts
 * addressKeyOf(parseIpAddress('2001:db8:1:2:3:4:5:6')); // '2001:db8:1:2::/64'
 * ```
 */
export function addressKeyOf(address: IpAddress): string {
  if (address.version === 4) return formatIpAddress(address);
  const network = [
    ...address.bytes.slice(0, 8),
    ...new Array<number>(8).fill(0),
  ];
  return `${formatIpAddress(addressOf(6, network))}/64`;
}
