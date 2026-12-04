import type { Identity } from '@ecclium/mcp-churchtools-plugin-api';
import { describe, expect, it } from 'vitest';

import { auditFieldSchemas } from '../audit/index.js';
import { createHttpTenantResolver } from './http.js';
import { createStdioIdentity } from './stdio.js';

// The resolver of the sign-ins over HTTP (ADR 0074): the tenant of the
// free core, the actor bearer:<name> or oauth:<subject> of kind user, and
// nothing for any other identity or for an object it cannot read without
// running code.

const resolver = createHttpTenantResolver();
const identity = (subject: unknown, extra: object = {}): Identity =>
  ({
    source: 'bearer',
    subject,
    scopes: ['read'],
    ...extra,
  }) as unknown as Identity;

describe('createHttpTenantResolver', () => {
  it('gives the tenant default and the actor bearer:<name> of kind user', async () => {
    const assignment = await resolver.resolve(identity('claude-code-office'));
    expect(assignment).toEqual({
      tenantId: 'default',
      actor: { kind: 'user', id: 'bearer:claude-code-office' },
    });
    expect(Object.isFrozen(assignment)).toBe(true);
    expect(Object.isFrozen(assignment?.actor)).toBe(true);
    // The audit takes the actor as it is.
    expect(
      auditFieldSchemas.actorId.safeParse(assignment?.actor.id).success,
    ).toBe(true);
  });

  it('gives an identity of a JWT the actor oauth:<subject>', async () => {
    const subject = '0a6c3e1f-2b4d-4e8f-9a1b-3c5d7e9f1a2b';
    const assignment = await resolver.resolve(
      identity(subject, { source: 'oauth' }),
    );
    expect(assignment).toEqual({
      tenantId: 'default',
      actor: { kind: 'user', id: `oauth:${subject}` },
    });
    expect(
      auditFieldSchemas.actorId.safeParse(assignment?.actor.id).success,
    ).toBe(true);
    const longest = 'a'.repeat(64);
    await expect(
      resolver.resolve(identity(longest, { source: 'oauth' })),
    ).resolves.toMatchObject({ actor: { id: `oauth:${longest}` } });
  });

  it('keeps a token and a subject with the same text apart', async () => {
    const bearer = await resolver.resolve(identity('claude-code-office'));
    const oauth = await resolver.resolve(
      identity('claude-code-office', { source: 'oauth' }),
    );
    expect([bearer?.actor.id, oauth?.actor.id]).toEqual([
      'bearer:claude-code-office',
      'oauth:claude-code-office',
    ]);
  });

  it('takes the longest name a token may have', async () => {
    const name = `a${'b'.repeat(31)}`;
    await expect(resolver.resolve(identity(name))).resolves.toMatchObject({
      actor: { id: `bearer:${name}` },
    });
  });

  it('never takes the tenant or the actor from the identity', async () => {
    await expect(
      resolver.resolve(
        identity('claude-code-office', {
          tenantId: 'demo-tenant',
          actor: { kind: 'service', id: 'runner' },
        }),
      ),
    ).resolves.toEqual({
      tenantId: 'default',
      actor: { kind: 'user', id: 'bearer:claude-code-office' },
    });
  });

  it.each([
    [
      'an identity over stdio',
      createStdioIdentity({ stdioSubject: 'local-stdio', readOnly: true }),
    ],
    [
      'an identity of OAuth with an e-mail address',
      { source: 'oauth', subject: 'max.mustermann@example.org', scopes: [] },
    ],
    [
      'an identity of OAuth in upper case',
      { source: 'oauth', subject: 'Person-1', scopes: ['read'] },
    ],
    [
      'an identity of OAuth with a subject too long',
      { source: 'oauth', subject: 'a'.repeat(65), scopes: ['read'] },
    ],
    [
      'an identity of another source',
      { source: 'stdio', subject: 'local-stdio', scopes: ['read'] },
    ],
    ['an e-mail address as subject', identity('max.mustermann@example.org')],
    ['a subject in upper case', identity('Claude-Code')],
    ['a subject too long', identity(`a${'b'.repeat(32)}`)],
    ['a subject that is no string', identity(7)],
    ['a proxy', new Proxy(identity('claude-code-office'), {})],
    [
      'a subject behind a getter',
      Object.defineProperty({ source: 'bearer', scopes: ['read'] }, 'subject', {
        get: () => 'claude-code-office',
        enumerable: true,
      }),
    ],
    ['no object', 'bearer:claude-code-office'],
  ])('gives no tenant for %s', async (_name, given) => {
    await expect(resolver.resolve(given as Identity)).resolves.toBeUndefined();
  });

  it('is frozen and keeps no state', () => {
    expect(Object.isFrozen(resolver)).toBe(true);
    expect(Object.getPrototypeOf(resolver)).toBeNull();
  });
});
