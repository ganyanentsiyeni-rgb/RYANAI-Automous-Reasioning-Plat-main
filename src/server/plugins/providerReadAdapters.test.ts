import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { encryptProviderCredential } from './providerAuthorization.js';
import type { PluginAdapterExecutionContext } from './pluginRegistry.js';
import { createProviderAdapters, createReadOnlyProviderAdapters } from './providerReadAdapters.js';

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
    grantedScopes: ['https://www.googleapis.com/auth/calendar.events'],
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

describe('provider adapters', () => {
  it('registers every requested provider write capability with the adapter factory', () => {
    const adapters = createProviderAdapters({} as PrismaClient, vi.fn() as unknown as typeof fetch);
    const capabilities = new Map(adapters.map(adapter => [adapter.providerId, adapter.capabilities]));
    expect([...capabilities.keys()].sort()).toEqual([
      'asana', 'github', 'gmail', 'google-calendar', 'linear',
      'microsoft-365-calendar', 'notion', 'slack',
    ]);
    expect(capabilities.get('google-calendar')).toContain('events.write');
    expect(capabilities.get('microsoft-365-calendar')).toContain('events.write');
    expect(capabilities.get('gmail')).toEqual(expect.arrayContaining(['messages.draft', 'messages.send']));
    expect(capabilities.get('notion')).toContain('pages.write');
    expect(capabilities.get('slack')).toContain('messages.post');
    expect(capabilities.get('github')).toContain('pull_requests.write');
    expect(capabilities.get('asana')).toContain('tasks.write');
    expect(capabilities.get('linear')).toContain('issues.write');
  });
  it('keeps the compatibility read-only adapters free of provider write capabilities', () => {
    const adapters = createReadOnlyProviderAdapters({} as PrismaClient, vi.fn() as unknown as typeof fetch);
    expect(adapters.map((adapter) => adapter.providerId).sort()).toEqual([
      'gmail', 'google-calendar', 'microsoft-365-calendar',
    ]);
    for (const adapter of adapters) {
      expect(adapter.capabilities.every((capability) => capability.endsWith('.read'))).toBe(true);
    }
  });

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
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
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
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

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
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('missing a required OAuth scope');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects expired or unknown-expiry credentials before contacting the provider', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma({ accessTokenExpiresAt: null });
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ items: [] }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('expired or has unknown expiry');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('stops reading provider bodies once the streaming byte limit is exceeded', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    let cancelled = false;
    let chunksSent = 0;
    const oversizedBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksSent += 1;
        controller.enqueue(new Uint8Array(chunksSent === 1 ? 1_500_000 : 1_000_001));
      },
      cancel() { cancelled = true; },
    });
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(oversizedBody, { status: 200, headers: { 'content-type': 'application/json' } }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('Provider response exceeded the 2 MB read limit');
    expect(cancelled).toBe(true);
  });

  it('rejects malformed provider JSON with a sanitized error', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response('{not-json', { status: 200 }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    await expect(adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    )).rejects.toThrow('Provider returned an invalid JSON response');
  });

  it('normalizes provider rate-limit errors without exposing the access token', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ error: 'too many requests' }, 429));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)[0];

    const failure = await adapter.execute(
      { capabilityId: 'events.read', input: {} },
      context(),
    ).catch((error: unknown) => error);
    expect(String(failure)).toContain('Provider rate limit reached');
    expect(String(failure)).not.toContain('secret-provider-token');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('uses the Microsoft Graph calendar view with the minimum required API scopes', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const microsoftRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'microsoft-365-calendar',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('microsoft-secret', KEY, `plugin-token:microsoft-365-calendar:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['User.Read', 'Calendars.ReadWrite'],
      revokedAt: null,
    };
    const prisma = {
      pluginProviderConnection: { findUnique: vi.fn(async () => microsoftRow) },
    } as unknown as PrismaClient;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://graph.microsoft.com');
      expect(url.pathname).toBe('/v1.0/me/calendarView');
      expect(url.searchParams.get('$top')).toBe('5');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer microsoft-secret');
      return response({ value: [{
        id: 'graph-event-1',
        subject: 'Architecture review',
        start: { dateTime: '2026-12-27T10:00:00Z', timeZone: 'UTC' },
        end: { dateTime: '2026-12-27T10:45:00Z', timeZone: 'UTC' },
        location: { displayName: 'Pretoria office' },
      }] });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'microsoft-365-calendar');

    const result = await adapter!.execute(
      { capabilityId: 'events.read', input: { limit: 5 } },
      context(),
    );

    expect(fetcher).toHaveBeenCalledOnce();
    expect(result.output).toMatchObject({
      provider: 'microsoft-365-calendar',
      events: [{ id: 'graph-event-1', title: 'Architecture review', location: 'Pretoria office' }],
    });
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
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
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
  it('creates a Google Calendar event using the owner-bound write grant', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    let outbound: { url: string; method: string; body: Record<string, unknown> } | null = null;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      outbound = {
        url: String(input),
        method: String(init?.method),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      };
      return response({ id: 'created-event-1', summary: 'Planning' });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'google-calendar');
    const result = await adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'create', summary: 'Planning',
        start: '2026-12-27T09:00:00Z', end: '2026-12-27T09:30:00Z',
        timeZone: 'Africa/Johannesburg', location: 'Pretoria',
      } },
      context({ capabilityId: 'events.write' }),
    );
    expect(outbound).toMatchObject({
      url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      method: 'POST',
      body: {
        summary: 'Planning',
        location: 'Pretoria',
        start: { dateTime: '2026-12-27T09:00:00.000Z', timeZone: 'Africa/Johannesburg' },
      },
    });
    expect(result).toMatchObject({
      status: 'completed',
      output: { provider: 'google-calendar', operation: 'create', eventId: 'created-event-1', title: 'Planning' },
    });
  });

  it('updates only the requested Google Calendar event ID', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/event-42');
      expect(init?.method).toBe('PATCH');
      return response({ id: 'event-42', summary: 'Updated planning' });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'google-calendar');
    const result = await adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'update', eventId: 'event-42', summary: 'Updated planning',
        start: '2026-12-27T10:00:00Z', end: '2026-12-27T10:45:00Z',
      } },
      context({ capabilityId: 'events.write' }),
    );
    expect(result.output).toMatchObject({ eventId: 'event-42', title: 'Updated planning' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('creates and updates Microsoft Graph events with Calendars.ReadWrite scope', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const microsoftRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'microsoft-365-calendar',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential(
        'microsoft-secret', KEY, `plugin-token:microsoft-365-calendar:${OWNER_ID}`,
      ),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['User.Read', 'Calendars.ReadWrite'],
      revokedAt: null,
    };
    const prisma = {
      pluginProviderConnection: { findUnique: vi.fn(async () => microsoftRow) },
    } as unknown as PrismaClient;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: String(init?.method),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return response({ id: calls.length === 1 ? 'graph-created' : 'graph-existing', subject: 'Team review' });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'microsoft-365-calendar');
    await adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'create', summary: 'Team review',
        start: '2026-12-27T11:00:00Z', end: '2026-12-27T11:30:00Z',
      } },
      context({ capabilityId: 'events.write' }),
    );
    await adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'update', eventId: 'graph-existing', summary: 'Team review',
        start: '2026-12-27T11:00:00Z', end: '2026-12-27T11:30:00Z',
      } },
      context({ capabilityId: 'events.write' }),
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      url: 'https://graph.microsoft.com/v1.0/me/events', method: 'POST',
      body: { subject: 'Team review' },
    });
    expect(calls[1]).toMatchObject({
      url: 'https://graph.microsoft.com/v1.0/me/events/graph-existing', method: 'PATCH',
      body: { subject: 'Team review' },
    });
  });

  it('rejects unsafe calendar write fields and invalid date ranges before provider dispatch', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const { prisma } = makePrisma();
    const fetcher = vi.fn(async () => response({ id: 'never' }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'google-calendar');
    await expect(adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'create', summary: 'Planning', attendees: ['external@example.com'],
        start: '2026-12-27T09:00:00Z', end: '2026-12-27T09:30:00Z',
      } },
      context({ capabilityId: 'events.write' }),
    )).rejects.toThrow('unsupported fields');
    await expect(adapter!.execute(
      { capabilityId: 'events.write', input: {
        operation: 'create', summary: 'Planning',
        start: '2026-12-27T10:00:00Z', end: '2026-12-27T09:00:00Z',
      } },
      context({ capabilityId: 'events.write' }),
    )).rejects.toThrow('valid, ordered');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates a Gmail draft from a bounded plain-text message using the compose scope', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const gmailRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'gmail',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('gmail-secret', KEY, `plugin-token:gmail:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.compose',
      ],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => gmailRow) } } as unknown as PrismaClient;
    let requestBody: Record<string, unknown> | null = null;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://gmail.googleapis.com/gmail/v1/users/me/drafts');
      expect(init?.method).toBe('POST');
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return response({ id: 'draft-123', message: { id: 'message-123' } });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'gmail');
    const result = await adapter!.execute(
      { capabilityId: 'messages.draft', input: {
        to: 'owner@example.test', subject: 'RyanAI update', bodyText: 'The integration is ready for review.',
      } },
      context({ capabilityId: 'messages.draft' }),
    );
    const message = (requestBody as { message: { raw: string } }).message;
    const decoded = Buffer.from(message.raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: owner@example.test');
    expect(decoded).toContain('Subject: RyanAI update');
    expect(decoded).toContain('The integration is ready for review.');
    expect(result).toMatchObject({
      status: 'completed',
      output: { provider: 'gmail', operation: 'draft', id: 'draft-123', recipientCount: 1 },
    });
  });

  it('sends the exact HumanGate-bound Gmail message payload through the send endpoint', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const gmailRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'gmail',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('gmail-secret', KEY, `plugin-token:gmail:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.compose',
      ],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => gmailRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body)) as { raw: string };
      expect(Buffer.from(body.raw, 'base64url').toString('utf8')).toContain('Subject: Approved notice');
      return response({ id: 'sent-message-456', threadId: 'thread-456' });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'gmail');
    const result = await adapter!.execute(
      { capabilityId: 'messages.send', input: {
        to: ['owner@example.test', 'reviewer@example.test'],
        subject: 'Approved notice',
        bodyText: 'This exact content was included in the approval request.',
      } },
      context({ capabilityId: 'messages.send' }),
    );
    expect(result).toMatchObject({
      status: 'completed',
      output: { provider: 'gmail', operation: 'send', id: 'sent-message-456', recipientCount: 2 },
      providerRequestId: 'sent-message-456',
    });
  });

  it('rejects Gmail header injection and malformed recipients before provider dispatch', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const gmailRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'gmail',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('gmail-secret', KEY, `plugin-token:gmail:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.compose',
      ],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => gmailRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async () => response({ id: 'never' }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'gmail');
    await expect(adapter!.execute(
      { capabilityId: 'messages.send', input: {
        to: 'owner@example.test', subject: 'Approved\r\nBcc: attacker@example.test', bodyText: 'hello',
      } },
      context({ capabilityId: 'messages.send' }),
    )).rejects.toThrow('cannot contain line breaks');
    await expect(adapter!.execute(
      { capabilityId: 'messages.draft', input: {
        to: 'not-an-email', subject: 'Draft', bodyText: 'hello',
      } },
      context({ capabilityId: 'messages.draft' }),
    )).rejects.toThrow('valid Gmail recipient');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates a draft GitHub pull request only in the canonical RyanAI repository', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const githubRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'github',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('github-secret', KEY, `plugin-token:github:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['public_repo'],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => githubRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.github.com/repos/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pulls');
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('accept')).toBe('application/vnd.github+json');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer github-secret');
      expect(JSON.parse(String(init?.body))).toMatchObject({
        head: 'fix/example-feature', base: 'main', title: 'Example feature', draft: true,
      });
      return response({
        id: 12345, number: 2417, title: 'Example feature',
        html_url: 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2417',
        state: 'open', draft: true,
      });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'github');
    const result = await adapter!.execute(
      { capabilityId: 'pull_requests.write', input: {
        operation: 'create',
        repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
        head: 'fix/example-feature', base: 'main', title: 'Example feature',
        body: 'A payload-bound, HumanGate-approved change.', draft: true,
      } },
      context({ capabilityId: 'pull_requests.write' }),
    );
    expect(result).toMatchObject({
      status: 'completed',
      output: { provider: 'github', operation: 'create', pullNumber: 2417, draft: true },
      providerRequestId: '12345',
    });
  });

  it('updates only the requested GitHub pull request title or body', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const githubRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'github',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('github-secret', KEY, `plugin-token:github:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['public_repo'],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => githubRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.github.com/repos/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pulls/2417');
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ title: 'Corrected title' });
      return response({ id: 12345, number: 2417, title: 'Corrected title', state: 'open', draft: true });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'github');
    const result = await adapter!.execute(
      { capabilityId: 'pull_requests.write', input: {
        operation: 'update', repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
        pullNumber: 2417, title: 'Corrected title',
      } },
      context({ capabilityId: 'pull_requests.write' }),
    );
    expect(result.output).toMatchObject({ operation: 'update', pullNumber: 2417, title: 'Corrected title' });
  });

  it('rejects GitHub PR writes outside the canonical repository and unsupported update fields', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const githubRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'github',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('github-secret', KEY, `plugin-token:github:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['public_repo'],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => githubRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async () => response({ id: 'never' }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'github');
    await expect(adapter!.execute(
      { capabilityId: 'pull_requests.write', input: {
        operation: 'create', repository: 'other-owner/other-repo',
        head: 'fix/anything', title: 'Not allowed', body: '',
      } },
      context({ capabilityId: 'pull_requests.write' }),
    )).rejects.toThrow('restricted to the canonical RyanAI repository');
    await expect(adapter!.execute(
      { capabilityId: 'pull_requests.write', input: {
        operation: 'update', repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
        pullNumber: 2417, draft: false,
      } },
      context({ capabilityId: 'pull_requests.write' }),
    )).rejects.toThrow('title or body only');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('posts Slack messages only with an owner-bound chat:write grant', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const slackRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'slack',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('slack-secret', KEY, `plugin-token:slack:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['chat:write'],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => slackRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://slack.com/api/chat.postMessage');
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer slack-secret');
      expect(JSON.parse(String(init?.body))).toMatchObject({
        channel: 'C0123456789', text: 'RyanAI integration update', unfurl_links: false,
      });
      return response({ ok: true, channel: 'C0123456789', ts: '1798376400.000100' });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'slack');
    const result = await adapter!.execute(
      { capabilityId: 'messages.post', input: { channel: 'C0123456789', text: 'RyanAI integration update' } },
      context({ capabilityId: 'messages.post' }),
    );
    expect(result).toMatchObject({
      status: 'completed',
      output: { provider: 'slack', channel: 'C0123456789', timestamp: '1798376400.000100' },
      providerRequestId: '1798376400.000100',
    });
  });

  it('rejects Slack posts with malformed channels or empty message text before dispatch', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const slackRow = {
      id: CONNECTION_ID,
      ownerUserId: OWNER_ID,
      providerId: 'slack',
      status: 'connected',
      encryptedAccessToken: encryptProviderCredential('slack-secret', KEY, `plugin-token:slack:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['chat:write'],
      revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => slackRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async () => response({ ok: true }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'slack');
    await expect(adapter!.execute(
      { capabilityId: 'messages.post', input: { channel: 'not-a-channel', text: 'hello' } },
      context({ capabilityId: 'messages.post' }),
    )).rejects.toThrow('valid channel');
    await expect(adapter!.execute(
      { capabilityId: 'messages.post', input: { channel: 'C0123456789', text: ' ' } },
      context({ capabilityId: 'messages.post' }),
    )).rejects.toThrow('message text is required');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates and updates Asana tasks with the tasks:write grant', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const asanaRow = {
      id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'asana', status: 'connected',
      encryptedAccessToken: encryptProviderCredential('asana-secret', KEY, `plugin-token:asana:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['tasks:read', 'tasks:write', 'projects:read'], revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => asanaRow) } } as unknown as PrismaClient;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: String(init?.method), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return response({ data: { gid: calls.length === 1 ? 'task-created' : 'task-updated', name: 'Release check', permalink_url: 'https://app.asana.com/0/task', completed: false } });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'asana');
    const created = await adapter!.execute(
      { capabilityId: 'tasks.write', input: {
        operation: 'create', projectId: 'project-123', name: 'Release check',
        notes: 'Verify the exact SHA.', dueOn: '2026-12-28',
      } },
      context({ capabilityId: 'tasks.write' }),
    );
    const updated = await adapter!.execute(
      { capabilityId: 'tasks.write', input: {
        operation: 'update', taskId: 'task-created', completed: true, notes: 'Verified.',
      } },
      context({ capabilityId: 'tasks.write' }),
    );
    expect(calls[0]).toMatchObject({
      url: 'https://app.asana.com/api/1.0/tasks', method: 'POST',
      body: { data: { name: 'Release check', projects: ['project-123'], due_on: '2026-12-28' } },
    });
    expect(calls[1]).toMatchObject({
      url: 'https://app.asana.com/api/1.0/tasks/task-created', method: 'PUT',
      body: { data: { completed: true, notes: 'Verified.' } },
    });
    expect(created.output).toMatchObject({ provider: 'asana', operation: 'create', taskId: 'task-created' });
    expect(updated.output).toMatchObject({ provider: 'asana', operation: 'update', taskId: 'task-updated' });
  });

  it('rejects invalid Asana due dates and unsupported task fields before dispatch', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const asanaRow = {
      id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'asana', status: 'connected',
      encryptedAccessToken: encryptProviderCredential('asana-secret', KEY, `plugin-token:asana:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['tasks:write'], revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => asanaRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async () => response({ data: {} }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch).find((item) => item.providerId === 'asana');
    await expect(adapter!.execute(
      { capabilityId: 'tasks.write', input: { operation: 'create', projectId: 'project-123', name: 'Task', dueOn: '2026-02-31' } },
      context({ capabilityId: 'tasks.write' }),
    )).rejects.toThrow('real calendar date');
    await expect(adapter!.execute(
      { capabilityId: 'tasks.write', input: { operation: 'update', taskId: 'task-1', delete: true } },
      context({ capabilityId: 'tasks.write' }),
    )).rejects.toThrow('unsupported fields');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates and updates Linear issues through typed GraphQL mutations', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const linearRow = {
      id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'linear', status: 'connected',
      encryptedAccessToken: encryptProviderCredential('linear-secret', KEY, `plugin-token:linear:${OWNER_ID}`),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      grantedScopes: ['read', 'write'], revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => linearRow) } } as unknown as PrismaClient;
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      const create = calls.length === 1;
      return response({ data: {
        [create ? 'issueCreate' : 'issueUpdate']: {
          success: true,
          issue: { id: create ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222', identifier: create ? 'RYAN-1' : 'RYAN-2', title: create ? 'Repair OAuth' : 'Updated OAuth', url: 'https://linear.app/issue' },
        },
      } });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch).find((item) => item.providerId === 'linear');
    const created = await adapter!.execute(
      { capabilityId: 'issues.write', input: {
        operation: 'create', teamId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        title: 'Repair OAuth', description: 'Implement a scoped provider adapter.', priority: 2,
      } },
      context({ capabilityId: 'issues.write' }),
    );
    const updated = await adapter!.execute(
      { capabilityId: 'issues.write', input: {
        operation: 'update', issueId: '11111111-1111-4111-8111-111111111111', title: 'Updated OAuth',
      } },
      context({ capabilityId: 'issues.write' }),
    );
    expect(calls[0].url).toBe('https://api.linear.app/graphql');
    expect(calls[0].body).toMatchObject({
      query: expect.stringContaining('IssueCreate'),
      variables: { input: { teamId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Repair OAuth', priority: 2 } },
    });
    expect(calls[1].body).toMatchObject({
      query: expect.stringContaining('IssueUpdate'),
      variables: { id: '11111111-1111-4111-8111-111111111111', input: { title: 'Updated OAuth' } },
    });
    expect(created.output).toMatchObject({ provider: 'linear', operation: 'create', identifier: 'RYAN-1' });
    expect(updated.output).toMatchObject({ provider: 'linear', operation: 'update', identifier: 'RYAN-2' });
  });

  it('creates and updates Notion pages with a long-lived owner-bound token', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const notionRow = {
      id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'notion', status: 'connected',
      encryptedAccessToken: encryptProviderCredential('notion-secret', KEY, `plugin-token:notion:${OWNER_ID}`),
      accessTokenExpiresAt: null,
      grantedScopes: ['pages.read', 'pages.write'], revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => notionRow) } } as unknown as PrismaClient;
    const calls: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input), method: String(init?.method), headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      if (calls.length === 1) return response({ id: '11111111-1111-4111-8111-111111111111', url: 'https://www.notion.so/new-page' });
      if (calls.length === 2) return response({ id: '11111111-1111-4111-8111-111111111111', url: 'https://www.notion.so/new-page' });
      return response({ results: [{ id: 'block-1' }] });
    });
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch)
      .find((item) => item.providerId === 'notion');
    const created = await adapter!.execute(
      { capabilityId: 'pages.write', input: {
        operation: 'create', parentPageId: '22222222-2222-4222-8222-222222222222',
        title: 'RyanAI integration notes', bodyText: 'Provider writes are HumanGate protected.',
      } },
      context({ capabilityId: 'pages.write' }),
    );
    const titleUpdated = await adapter!.execute(
      { capabilityId: 'pages.write', input: {
        operation: 'update', pageId: '11111111-1111-4111-8111-111111111111', title: 'Updated RyanAI notes',
      } },
      context({ capabilityId: 'pages.write' }),
    );
    const contentUpdated = await adapter!.execute(
      { capabilityId: 'pages.write', input: {
        operation: 'update', pageId: '11111111-1111-4111-8111-111111111111', bodyText: 'A new approved paragraph.',
      } },
      context({ capabilityId: 'pages.write' }),
    );
    expect(calls[0]).toMatchObject({
      url: 'https://api.notion.com/v1/pages', method: 'POST',
      body: {
        parent: { type: 'page_id', page_id: '22222222-2222-4222-8222-222222222222' },
        properties: { title: { title: [{ type: 'text', text: { content: 'RyanAI integration notes' } }] } },
      },
    });
    expect(calls[0].headers.get('notion-version')).toBe('2022-06-28');
    expect(calls[1]).toMatchObject({
      url: 'https://api.notion.com/v1/pages/11111111-1111-4111-8111-111111111111',
      method: 'PATCH',
    });
    expect(calls[2]).toMatchObject({
      url: 'https://api.notion.com/v1/blocks/11111111-1111-4111-8111-111111111111/children',
      method: 'PATCH',
    });
    expect(created.output).toMatchObject({ provider: 'notion', operation: 'create', pageId: '11111111-1111-4111-8111-111111111111' });
    expect(titleUpdated.output).toMatchObject({ provider: 'notion', operation: 'update', pageId: '11111111-1111-4111-8111-111111111111' });
    expect(contentUpdated.output).toMatchObject({ provider: 'notion', operation: 'update', appendedBlocks: 1 });
  });

  it('rejects Notion page writes with invalid page IDs or multiple update modes', async () => {
    vi.stubEnv('RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY', KEY_HEX);
    const notionRow = {
      id: CONNECTION_ID, ownerUserId: OWNER_ID, providerId: 'notion', status: 'connected',
      encryptedAccessToken: encryptProviderCredential('notion-secret', KEY, `plugin-token:notion:${OWNER_ID}`),
      accessTokenExpiresAt: null, grantedScopes: ['pages.write'], revokedAt: null,
    };
    const prisma = { pluginProviderConnection: { findUnique: vi.fn(async () => notionRow) } } as unknown as PrismaClient;
    const fetcher = vi.fn(async () => response({ id: 'never' }));
    const adapter = createProviderAdapters(prisma, fetcher as unknown as typeof fetch).find((item) => item.providerId === 'notion');
    await expect(adapter!.execute(
      { capabilityId: 'pages.write', input: { operation: 'update', pageId: 'bad-id', title: 'x' } },
      context({ capabilityId: 'pages.write' }),
    )).rejects.toThrow('page update requires a page UUID');
    await expect(adapter!.execute(
      { capabilityId: 'pages.write', input: {
        operation: 'update', pageId: '11111111-1111-4111-8111-111111111111', title: 'x', bodyText: 'y',
      } },
      context({ capabilityId: 'pages.write' }),
    )).rejects.toThrow('exactly one title or bodyText');
    expect(fetcher).not.toHaveBeenCalled();
  });

});
