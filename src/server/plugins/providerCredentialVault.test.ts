import { describe, expect, it, vi } from 'vitest';
import { encryptProviderCredential } from './providerAuthorization.js';
import { resolveProviderAccessCredential, type ProviderCredentialConnectionRecord, type ResolveProviderCredentialInput } from './providerCredentialVault.js';

const ownerUserId = 'owner-1';
const providerId = 'google-calendar';
const connectionId = '44444444-4444-4444-8444-444444444444';
const key = Buffer.from('5a'.repeat(32), 'hex');
const scope = 'https://www.googleapis.com/auth/calendar.readonly';
const encryptedAccessToken = encryptProviderCredential(
  'synthetic-access-token', key, `plugin-token:${providerId}:${ownerUserId}`,
);

function row(overrides: Partial<ProviderCredentialConnectionRecord> = {}): ProviderCredentialConnectionRecord {
  return {
    id: connectionId,
    ownerUserId,
    providerId,
    status: 'connected',
    encryptedAccessToken,
    accessTokenExpiresAt: new Date('2030-01-01T00:00:00.000Z'),
    grantedScopes: [scope],
    revokedAt: null,
    ...overrides,
  };
}

function input(record: ProviderCredentialConnectionRecord | null, overrides: Partial<Pick<ResolveProviderCredentialInput, 'connectionRef' | 'ownerUserId' | 'providerId' | 'requiredScopes' | 'preferenceEnabled' | 'now'>> = {}) {
  const findUnique = vi.fn(async () => record);
  return {
    findUnique,
    request: {
      store: { findUnique },
      connectionRef: connectionId,
      ownerUserId,
      providerId,
      requiredScopes: [scope],
      preferenceEnabled: true,
      encryptionKey: key,
      now: new Date('2029-01-01T00:00:00.000Z'),
      ...overrides,
    },
  };
}

describe('owner-scoped provider credential vault', () => {
  it('resolves only the active owner/provider connection and decrypts server-side', async () => {
    const fixture = input(row());
    const resolved = await resolveProviderAccessCredential(fixture.request);
    expect(fixture.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: connectionId, ownerUserId, providerId },
    }));
    expect(resolved).toMatchObject({
      connectionId,
      providerId,
      accessToken: 'synthetic-access-token',
      grantedScopes: [scope],
    });
  });

  it('fails closed for a missing or foreign-owner connection', async () => {
    await expect(resolveProviderAccessCredential(input(null).request)).rejects.toThrow('not found');
    const fixture = input(row({ ownerUserId: 'another-owner' }));
    await expect(resolveProviderAccessCredential(fixture.request)).rejects.toThrow('not found');
  });

  it('rejects disconnected, revoked and credential-less records', async () => {
    await expect(resolveProviderAccessCredential(input(row({ status: 'revoked' })).request)).rejects.toThrow('not active');
    await expect(resolveProviderAccessCredential(input(row({ revokedAt: new Date() })).request)).rejects.toThrow('not active');
    await expect(resolveProviderAccessCredential(input(row({ encryptedAccessToken: null })).request)).rejects.toThrow('not active');
  });

  it('rejects disabled preference, expired credentials and unknown expiry', async () => {
    await expect(resolveProviderAccessCredential(input(row(), { preferenceEnabled: false }).request)).rejects.toThrow('not enabled');
    await expect(resolveProviderAccessCredential(input(row({ accessTokenExpiresAt: new Date('2028-01-01T00:00:00.000Z') })).request)).rejects.toThrow('expired');
    await expect(resolveProviderAccessCredential(input(row({ accessTokenExpiresAt: null })).request)).rejects.toThrow('expired');
  });

  it('accepts a non-expiring Notion token while preserving owner, status and scope checks', async () => {
    const notionOwner = 'owner-1';
    const notionConnectionId = '55555555-5555-4555-8555-555555555555';
    const notionKey = Buffer.from('6b'.repeat(32), 'hex');
    const notionRow: ProviderCredentialConnectionRecord = {
      id: notionConnectionId,
      ownerUserId: notionOwner,
      providerId: 'notion',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential(
        'notion-access-token', notionKey, `plugin-token:notion:${notionOwner}`,
      ),
      accessTokenExpiresAt: null,
      grantedScopes: ['pages.write'],
      revokedAt: null,
    };
    const findUnique = vi.fn(async () => notionRow);
    const resolved = await resolveProviderAccessCredential({
      store: { findUnique },
      connectionRef: notionConnectionId,
      ownerUserId: notionOwner,
      providerId: 'notion',
      requiredScopes: ['pages.write'],
      preferenceEnabled: true,
      encryptionKey: notionKey,
    });
    expect(resolved.accessToken).toBe('notion-access-token');
    expect(resolved.expiresAt).toBeNull();
  });

  it('rejects missing capability scopes before decrypting a credential', async () => {
    await expect(resolveProviderAccessCredential(input(row({ grantedScopes: [] })).request)).rejects.toThrow('missing a required OAuth scope');
  });

  it('rejects malformed connection references without querying storage', async () => {
    const fixture = input(row(), { connectionRef: 'owner-1:google-calendar' });
    await expect(resolveProviderAccessCredential(fixture.request)).rejects.toThrow('not found');
    expect(fixture.findUnique).not.toHaveBeenCalled();
  });
});
