import { decryptProviderCredential } from './providerAuthorization.js';

export interface ProviderCredentialConnectionRecord {
  readonly id: string;
  readonly ownerUserId: string;
  readonly providerId: string;
  readonly status: string;
  readonly encryptedAccessToken: string | null;
  readonly accessTokenExpiresAt: Date | null;
  readonly grantedScopes: readonly string[];
  readonly revokedAt: Date | null;
}

export interface ProviderCredentialVaultStore {
  findUnique(args: {
    where: { id: string; ownerUserId: string; providerId: string };
    select: {
      id: true;
      ownerUserId: true;
      providerId: true;
      status: true;
      encryptedAccessToken: true;
      accessTokenExpiresAt: true;
      grantedScopes: true;
      revokedAt: true;
    };
  }): Promise<ProviderCredentialConnectionRecord | null>;
}

export interface ResolveProviderCredentialInput {
  readonly store: ProviderCredentialVaultStore;
  readonly connectionRef: string;
  readonly ownerUserId: string;
  readonly providerId: string;
  readonly requiredScopes: readonly string[];
  readonly preferenceEnabled: boolean;
  readonly encryptionKey: Buffer;
  readonly now?: Date;
}

export interface ResolvedProviderCredential {
  readonly connectionId: string;
  readonly providerId: string;
  readonly accessToken: string;
  readonly grantedScopes: readonly string[];
  readonly expiresAt: Date | null;
}

/**
 * Server-only credential vault boundary. A connection reference is never
 * treated as authority: lookup is constrained by connection ID, owner and
 * provider, then status, revocation, opt-in, expiry and scopes are rechecked.
 */
export async function resolveProviderAccessCredential(
  input: ResolveProviderCredentialInput,
): Promise<ResolvedProviderCredential> {
  if (!input.preferenceEnabled) throw new Error('Provider integration is not enabled by its owner.');
  if (!input.ownerUserId.trim() || !input.providerId.trim() ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.connectionRef)) {
    throw new Error('Provider connection not found.');
  }
  if (!input.requiredScopes.length || input.requiredScopes.some((scope) => !scope.trim())) {
    throw new Error('Provider capability has no valid required-scope contract.');
  }

  const row = await input.store.findUnique({
    where: {
      id: input.connectionRef,
      ownerUserId: input.ownerUserId,
      providerId: input.providerId,
    },
    select: {
      id: true,
      ownerUserId: true,
      providerId: true,
      status: true,
      encryptedAccessToken: true,
      accessTokenExpiresAt: true,
      grantedScopes: true,
      revokedAt: true,
    },
  });

  // Deliberately use the same not-found response for absent and foreign rows.
  if (!row || row.ownerUserId !== input.ownerUserId || row.providerId !== input.providerId) {
    throw new Error('Provider connection not found.');
  }
  if (row.status !== 'connected' || row.revokedAt || !row.encryptedAccessToken) {
    throw new Error('Provider connection is not active; reconnect before execution.');
  }
  const now = input.now ?? new Date();
  if (row.accessTokenExpiresAt
    ? row.accessTokenExpiresAt.getTime() <= now.getTime()
    : input.providerId !== 'notion') {
  if (input.providerId === 'notion') {
    if (row.accessTokenExpiresAt && row.accessTokenExpiresAt.getTime() <= now.getTime()) {
      throw new Error('Provider access token is expired; reconnect before execution.');
    }
  } else if (!row.accessTokenExpiresAt || row.accessTokenExpiresAt.getTime() <= now.getTime()) {
    throw new Error('Provider access token is expired or has unknown expiry; refresh before execution.');
  }
  const granted = new Set(row.grantedScopes);
  if (input.requiredScopes.some((scope) => !granted.has(scope))) {
    throw new Error('Provider connection is missing a required OAuth scope.');
  }

  const accessToken = decryptProviderCredential(
    row.encryptedAccessToken,
    input.encryptionKey,
    `plugin-token:${input.providerId}:${input.ownerUserId}`,
  );
  return Object.freeze({
    connectionId: row.id,
    providerId: row.providerId,
    accessToken,
    grantedScopes: Object.freeze([...row.grantedScopes]),
    expiresAt: row.accessTokenExpiresAt,
  });
}
