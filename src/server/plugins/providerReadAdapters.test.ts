import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { encryptProviderCredential } from './providerAuthorization.js';
import type { PluginAdapterExecutionContext } from './pluginRegistry.js';
import { createReadOnlyProviderAdapters } from './providerReadAdapters.js';

const KEY_HEX = 'a'.repeat(64);
const KEY = Buffer.from(KEY_HEX, 'hex');
const CONNECTION_ID = '123e4567-e89b-42d3-a456-426614174000';
const OWNER_ID = 'owner-1';

function makePrisma(overrides: Record<string, unknown> = {}) {
  const row = {
    id: CONNECTION_ID,
    ownerUserId: OWNER_ID,
    providerId: 'google-calendar',
    status: 'connected',
    encryptedAccessToken: encryptProviderCredential('secret-provider-token', KEY, `plugin-token:google-calendar:${OWNER_ID}`),
    accessTokenExpiresAt: new Date(Date.now() + 60_000),
    grantedScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    revokedAt: null,
    ...overrides,
  };
  const findUnique = vi.fn(async () => row);
  return {
    prisma: { pluginProviderConnection: { findUnique } } as unknown as PrismaClient,
    findUnique,
  };
}

function context(overrides: Partial<PluginAdapterExecutionContext> = {}): PluginAdapterExecutionContext {
  return {
    connectionRef: CONNECTION_ID,
    actorId: OWNER_ID,
    requestId: 'request-1',
    capabilityId: 'events.read',
    signal: new AbortController().signal,
    providerPreferenceEnabled: true,
    ...overrides,
  };
}

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('read-only provider adapters', () => {
  it('reads Google Calendar events only after resolving the owner-bound encrypted credential', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma, findUnique } = makePrisma();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({
      items: [{
        id: 'event-1',
        summary: 'Planning',
        start: { dateTime: '2026-12-27T09:00:00Z', timeZone: 'UTC' },
        end: { dateTime: '2026-12-27T09:30:00Z', timeZone: 'UTC' },
        location: 'Pretoria',
        status: 'confirmed',
      }],
    }));
    const adapter = createReadOnlyProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'google-calendar');
    expect(adapter).toBeDefined();

    const result = await adapter!.execute(
      { capabilityId: 'events.read', input: { limit: 10 } },
      context(),
    );

    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'google-calendar' },
    }));
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual(expect.objectContaining({
      Authorization: 'Bearer secret-provider-token',
    }));
    expect(result.output).toMatchObject({
      provider: 'google-calendar',
      events: [{ id: 'event-1', title: 'Planning', location: 'Pretoria', status: 'confirmed' }],
    });
  });

  it('fails closed when the owner has not enabled the integration', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ items: [] }));
    const adapter = createReadOnlyProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context({ providerPreferenceEnabled: false }),
    )).rejects.toThrow('Enable this integration');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed when the stored OAuth grant lacks the capability scope', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma({ grantedScopes: [] });
    const fetcher = vi.fn(async () => response({ items: [] }));
    const adapter = createReadOnlyProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('missing a required OAuth scope');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('normalizes provider rate-limit errors without exposing the access token', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ error: 'too many requests' }, 429));
    const adapter = createReadOnlyProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('Provider rate limit reached');
    try {
      await adapter.execute({ capabilityId: 'events.read', input: {} }, context());
    } catch (error) {
      expect(String(error)).not.toContain('secret-provider-token');
    }
  });

  it('reads only Gmail metadata and bounds the returned preview', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const gmailRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'gmail',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('gmail-secret', KEY, `plugin-token:gmail:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      revokedAt: null,
    };
    const findUnique = vi.fn(async () => gmailRow);
    const prisma = { pluginProviderConnection: { findUnique } } as unknown as PrismaClient;
    const replies = [
      response({ messages: [{ id: 'message-1' }] }),
      response({
        id: 'message-1',
        threadId: 'thread-1',
        snippet: 'A short preview',
        internalDate: '1798376400000',
        payload: { headers: [{ name: 'From', value: 'sender@example.com' }, { name: 'Subject', value: 'Hello' }] },
      }),
    ];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift()!);
    const adapter = createReadOnlyProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'gmail');

    const result = await adapter!.execute(
      { capabilityId: 'messages.read', input: { query: 'from:sender@example.com', limit: 1 } },
      context({ capabilityId: 'messages.read' }),
    );

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('q=from%3Asender');
    expect(result.output).toMatchObject({
      provider: 'gmail',
      messages: [{ id: 'message-1', from: 'sender@example.com', subject: 'Hello', snippet: 'A short preview' }],
    });
  });
});
