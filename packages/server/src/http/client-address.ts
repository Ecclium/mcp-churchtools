/**
 * The address of a client, as the rate limit of the server over HTTP
 * counts its failed sign-ins (ADR 0073).
 *
 * The address of the socket counts. Only when it lies in a range of
 * `ECCLIUM_TRUSTED_PROXIES` does the header `X-Forwarded-For` count, read
 * from the right, because each proxy adds the address it saw at the end
 * and only the entries a trusted proxy wrote can be believed: the first
 * entry from the right that is no trusted proxy is the client. When every
 * entry read is a trusted proxy, the leftmost of them counts. Whenever the
 * header is missing or an entry is no plain address, such as one with a
 * port, the address of the socket counts, so that in doubt clients share a
 * counter and never choose their own address. `Forwarded` and `X-Real-IP`
 * are not read.
 *
 * @packageDocumentation
 */
import {
  addressKeyOf,
  type IpAddress,
  type IpRange,
  parseIpAddress,
  rangeContains,
} from '@ecclium/mcp-churchtools-core';

/** The key of a request whose socket gave no address that can be read. */
export const unknownAddressKey = 'unknown';

/** The most entries of `X-Forwarded-For` read from the right. */
export const maxForwardedEntries = 20;

// The longest address of a socket this module reads, with a zone.
const maxRemoteAddressLength = 64;

const trustedBy = (ranges: readonly IpRange[], address: IpAddress): boolean =>
  ranges.some((range) => rangeContains(range, address));

// The address of the socket without a zone, such as `%en0` of a
// link-local address, which names an interface and no client.
const socketAddressOf = (remote: unknown): IpAddress | undefined => {
  if (
    typeof remote !== 'string' ||
    remote.length === 0 ||
    remote.length > maxRemoteAddressLength
  ) {
    return undefined;
  }
  const zone = remote.indexOf('%');
  return parseIpAddress(zone === -1 ? remote : remote.slice(0, zone));
};

/**
 * Gives the key under which the failed sign-ins of a request count: the
 * address of the client by {@link addressKeyOf}, or `unknown` when the
 * socket gave none.
 *
 * @param remoteAddress - The address of the socket, as Node.js gives it.
 * @param forwardedFor - The value of `X-Forwarded-For`, two headers joined
 *   by a comma, or `null`.
 * @param trusted - The ranges of the trusted proxies.
 * @returns The key, such as `192.0.2.1` or `2001:db8:1:2::/64`.
 * @example
 * ```ts
 * clientAddressKeyOf('192.0.2.10', '198.51.100.7, 192.0.2.11', proxies);
 * // '198.51.100.7' when 192.0.2.0/24 is trusted, else '192.0.2.10'
 * ```
 */
export function clientAddressKeyOf(
  remoteAddress: string | undefined,
  forwardedFor: string | null | undefined,
  trusted: readonly IpRange[],
): string {
  const peer = socketAddressOf(remoteAddress);
  if (peer === undefined) return unknownAddressKey;
  const peerKey = addressKeyOf(peer);
  if (
    typeof forwardedFor !== 'string' ||
    forwardedFor === '' ||
    !trustedBy(trusted, peer)
  ) {
    return peerKey;
  }
  // From the right, one entry after the other, without splitting the
  // whole header, which may hold thousands of entries.
  let end = forwardedFor.length;
  let leftmost: IpAddress | undefined;
  for (let read = 0; read < maxForwardedEntries; read += 1) {
    const comma = end === 0 ? -1 : forwardedFor.lastIndexOf(',', end - 1);
    const entry = parseIpAddress(forwardedFor.slice(comma + 1, end).trim());
    if (entry === undefined) return peerKey;
    if (!trustedBy(trusted, entry)) return addressKeyOf(entry);
    leftmost = entry;
    if (comma === -1) break;
    end = comma;
  }
  return leftmost === undefined ? peerKey : addressKeyOf(leftmost);
}
