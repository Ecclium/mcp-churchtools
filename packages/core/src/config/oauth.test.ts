import { describe, expect, it } from 'vitest';

import { parseOAuthIssuer } from '../http/index.js';
import { oauthAlgorithms } from '../oauth/index.js';
import {
  maxOAuthAlgorithmsLength,
  maxOAuthIssuerLength,
  maxOAuthResourceLength,
  oauthResourceHostAllowed,
  parseOAuthResource,
  readOAuthAlgorithmList,
} from './oauth.js';

// The forms of the values of the OAuth mode (ADR 0074). The address of the
// server is compared byte for byte with aud, so only its canonical form
// passes, and its host must be one the server takes in Host.

// A DNS name of exactly 253 characters, the longest a host may have.
const longHost = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;

describe('parseOAuthResource', () => {
  it.each([
    ['https://mcp.example.org/mcp', 'https', 'mcp.example.org', undefined],
    ['https://mcp.example.org:8443/mcp', 'https', 'mcp.example.org', 8443],
    ['https://192.0.2.10/mcp', 'https', '192.0.2.10', undefined],
    ['https://ecclium/mcp', 'https', 'ecclium', undefined],
    ['http://127.0.0.1:8765/mcp', 'http', '127.0.0.1', 8765],
    ['http://localhost:8765/mcp', 'http', 'localhost', 8765],
    ['http://[::1]:8765/mcp', 'http', '[::1]', 8765],
    ['http://localhost/mcp', 'http', 'localhost', undefined],
  ])('takes %s', (input, scheme, name, port) => {
    expect(parseOAuthResource(input)).toEqual({
      resource: input,
      host: { name, port },
      scheme,
    });
  });

  it.each([
    // Not the path of MCP, or more than it.
    'https://mcp.example.org',
    'https://mcp.example.org/',
    'https://mcp.example.org/mcp/',
    'https://mcp.example.org/mcp/x',
    'https://mcp.example.org/MCP',
    'https://mcp.example.org/%6Dcp',
    'https://mcp.example.org/x/../mcp',
    'https://mcp.example.org/mcp?x=1',
    'https://mcp.example.org/mcp?',
    'https://mcp.example.org/mcp#x',
    // Not canonical: aud would never match.
    'https://MCP.example.org/mcp',
    'HTTPS://mcp.example.org/mcp',
    'https://mcp.example.org:443/mcp',
    'http://127.0.0.1:80/mcp',
    'https://bücher.example/mcp',
    ' https://mcp.example.org/mcp',
    'https://mcp.example.org/mcp ',
    // A user, another scheme, a host the list of hosts would not take.
    'https://user@mcp.example.org/mcp',
    'https://user:secret@mcp.example.org/mcp',
    'ftp://mcp.example.org/mcp',
    'wss://mcp.example.org/mcp',
    'https://mcp.example.org./mcp',
    'https://mcp.example.org:0/mcp',
    'https://127.1/mcp',
    // http beyond loopback would send every token in clear.
    'http://mcp.example.org/mcp',
    'http://192.0.2.10:8765/mcp',
    'http://127.0.0.2:8765/mcp',
    // No address at all.
    '',
    '/mcp',
    'mcp.example.org/mcp',
  ])('refuses %j', (input) => {
    expect(parseOAuthResource(input)).toBeUndefined();
  });

  it('takes the longest address and refuses one character more', () => {
    const longest = `https://${longHost}:65535/mcp`;
    expect(longest).toHaveLength(maxOAuthResourceLength);
    expect(parseOAuthResource(longest)?.resource).toBe(longest);
    expect(parseOAuthResource(`${longest}x`)).toBeUndefined();
  });

  it('refuses a value that is no string', () => {
    for (const value of [undefined, null, 1, ['https://mcp.example.org/mcp']]) {
      expect(parseOAuthResource(value)).toBeUndefined();
    }
  });

  it('gives a frozen result', () => {
    expect(
      Object.isFrozen(parseOAuthResource('https://mcp.example.org/mcp')),
    ).toBe(true);
  });
});

describe('maxOAuthIssuerLength', () => {
  it('is the longest issuer the check of an issuer takes', () => {
    const longest = `https://${longHost}:65535/${'r'.repeat(255)}/`;
    expect(longest).toHaveLength(maxOAuthIssuerLength);
    expect(parseOAuthIssuer(longest).ok).toBe(true);
    expect(parseOAuthIssuer(`${longest}x`).ok).toBe(false);
  });
});

describe('readOAuthAlgorithmList', () => {
  it('reads names of the list in the order given', () => {
    expect(readOAuthAlgorithmList('ES256')).toEqual(['ES256']);
    expect(readOAuthAlgorithmList('RS256,ES256')).toEqual(['RS256', 'ES256']);
    expect(Object.isFrozen(readOAuthAlgorithmList('ES256'))).toBe(true);
  });

  it('takes every algorithm of the list once, the longest value', () => {
    const all = oauthAlgorithms.join(',');
    expect(all).toHaveLength(maxOAuthAlgorithmsLength);
    expect(readOAuthAlgorithmList(all)).toEqual(oauthAlgorithms);
  });

  it.each([
    '',
    'HS256',
    'none',
    'es256',
    'ES256,',
    ',ES256',
    'ES256, EdDSA',
    'ES256,ES256',
    'ES256;EdDSA',
    `${oauthAlgorithms.join(',')},ES256`,
  ])('refuses %j', (value) => {
    expect(readOAuthAlgorithmList(value)).toBeUndefined();
  });

  it('refuses a value that is no string', () => {
    expect(readOAuthAlgorithmList(['ES256'])).toBeUndefined();
    expect(readOAuthAlgorithmList(undefined)).toBeUndefined();
  });
});

describe('oauthResourceHostAllowed', () => {
  const host = (name: string, port?: number) => ({ name, port });

  it('takes only a name of loopback with the port of the server without a list', () => {
    expect(
      oauthResourceHostAllowed(host('127.0.0.1', 8765), undefined, 8765),
    ).toBe(true);
    expect(
      oauthResourceHostAllowed(host('localhost', 8765), undefined, 8765),
    ).toBe(true);
    expect(oauthResourceHostAllowed(host('[::1]', 8765), undefined, 8765)).toBe(
      true,
    );
    expect(
      oauthResourceHostAllowed(host('127.0.0.1', 9000), undefined, 8765),
    ).toBe(false);
    expect(oauthResourceHostAllowed(host('localhost'), undefined, 8765)).toBe(
      false,
    );
    expect(
      oauthResourceHostAllowed(host('mcp.example.org', 8765), undefined, 8765),
    ).toBe(false);
  });

  it('takes an entry of the list with the same name and port, as Host is compared', () => {
    const list = [host('mcp.example.org'), host('mcp.example.net', 8443)];
    expect(oauthResourceHostAllowed(host('mcp.example.org'), list, 8765)).toBe(
      true,
    );
    expect(
      oauthResourceHostAllowed(host('mcp.example.net', 8443), list, 8765),
    ).toBe(true);
    // An entry without a port takes no port, one with a port no other.
    expect(
      oauthResourceHostAllowed(host('mcp.example.org', 8443), list, 8765),
    ).toBe(false);
    expect(oauthResourceHostAllowed(host('mcp.example.net'), list, 8765)).toBe(
      false,
    );
    expect(
      oauthResourceHostAllowed(host('mcp.example.net', 9443), list, 8765),
    ).toBe(false);
    // With a list, loopback holds only when the list names it.
    expect(oauthResourceHostAllowed(host('127.0.0.1', 8765), list, 8765)).toBe(
      false,
    );
  });
});
