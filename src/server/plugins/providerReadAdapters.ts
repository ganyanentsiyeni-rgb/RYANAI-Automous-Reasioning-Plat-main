import type { PrismaClient } from '@prisma/client';
import {
  type PluginAdapter,
  type PluginAdapterExecutionContext,
  type PluginAdapterExecutionRequest,
} from './pluginRegistry.js';
import { readProviderEncryptionKey } from './providerAuthorization.js';
import { resolveProviderAccessCredential } from './providerCredentialVault.js';
import { pluginRegistry } from './pluginCatalog.js';

const CALENDAR_SCOPES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'google-calendar': ['https://www.googleapis.com/auth/calendar.readonly'],
  'microsoft-365-calendar': ['Calendars.Read'],
});
const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'] as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Plugin capability input must be an object.');
  }
  return value as Record<string, unknown>;
}

function boundedLimit(value: unknown, fallback: number, maximum: number): number {
  const limit = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) {
    throw new Error(`Plugin read limit must be between 1 and ${maximum}.`);
  }
  return limit;
}

function dateRange(input: Record<string, unknown>) {
  const start = input.start === undefined ? new Date() : new Date(String(input.start));
  const end = input.end === undefined
    ? new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
    : new Date(String(input.end));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())
    || end <= start || end.getTime() - start.getTime() > 31 * 24 * 60 * 60 * 1000) {
    throw new Error('Calendar range must be valid and no longer than 31 days.');
  }
  return { start, end };
}

async function accessToken(
  prisma: PrismaClient,
  providerId: string,
  context: PluginAdapterExecutionContext,
  requiredScopes: readonly string[],
): Promise<string> {
  if (context.providerPreferenceEnabled !== true) {
    throw new Error('Enable this integration in Settings before using it.');
  }
  const key = readProviderEncryptionKey(process.env.RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY);
  if (!key) throw new Error('Provider credential encryption is not configured.');
  const credential = await resolveProviderAccessCredential({
    store: prisma.pluginProviderConnection,
    connectionRef: context.connectionRef,
    ownerUserId: context.actorId,
    providerId,
    requiredScopes,
    preferenceEnabled: context.providerPreferenceEnabled,
    encryptionKey: key,
  });
  return credential.accessToken;
}

async function providerJson(
  fetcher: typeof fetch,
  url: URL,
  token: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Provider rejected the stored authorization; reconnect or review granted scopes.');
    }
    if (response.status === 429) throw new Error('Provider rate limit reached; retry later.');
    if (response.status >= 500) throw new Error('Provider is temporarily unavailable.');
    throw new Error('Provider read request was rejected.');
  }
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > 2_000_000) {
    throw new Error('Provider response exceeded the 2 MB read limit.');
  }
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let body = '';
  let bytesRead = 0;
  if (reader) {
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytesRead += chunk.value.byteLength;
        if (bytesRead > 2_000_000) {
          await reader.cancel();
          throw new Error('Provider response exceeded the 2 MB read limit.');
        }
        body += decoder.decode(chunk.value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  if (bytesRead > 2_000_000 || body.length > 2_000_000) {
    throw new Error('Provider response exceeded the 2 MB read limit.');
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Provider response has an invalid shape.');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('Provider returned an invalid JSON response.');
  }
}

function calendarAdapter(
  prisma: PrismaClient,
  providerId: 'google-calendar' | 'microsoft-365-calendar',
  fetcher: typeof fetch,
): PluginAdapter {
  return {
    providerId,
    adapterVersion: '1.0.0',
    capabilities: ['events.read'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'events.read') throw new Error('Unsupported calendar capability.');
      const input = record(request.input);
      const { start, end } = dateRange(input);
      const limit = boundedLimit(input.limit, 50, 100);
      const token = await accessToken(prisma, providerId, context, CALENDAR_SCOPES[providerId]);
      const endpoint = providerId === 'google-calendar'
        ? new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
        : new URL('https://graph.microsoft.com/v1.0/me/calendarView');
      if (providerId === 'google-calendar') {
        endpoint.searchParams.set('timeMin', start.toISOString());
        endpoint.searchParams.set('timeMax', end.toISOString());
        endpoint.searchParams.set('maxResults', String(limit));
        endpoint.searchParams.set('singleEvents', 'true');
        endpoint.searchParams.set('orderBy', 'startTime');
      } else {
        endpoint.searchParams.set('startDateTime', start.toISOString());
        endpoint.searchParams.set('endDateTime', end.toISOString());
        endpoint.searchParams.set('$top', String(limit));
        endpoint.searchParams.set('$orderby', 'start/dateTime');
      }
      const payload = await providerJson(fetcher, endpoint, token, context.signal);
      const items = (providerId === 'google-calendar' ? payload.items : payload.value);
      const events = (Array.isArray(items) ? items : []).slice(0, limit).map((value) => {
        const item = record(value);
        const startValue = item.start && typeof item.start === 'object' ? item.start as Record<string, unknown> : {};
        const endValue = item.end && typeof item.end === 'object' ? item.end as Record<string, unknown> : {};
        const location = item.location && typeof item.location === 'object'
          ? (item.location as Record<string, unknown>).displayName : item.location;
        return {
          id: typeof item.id === 'string' ? item.id : null,
          title: typeof item.summary === 'string' ? item.summary
            : typeof item.subject === 'string' ? item.subject : '(Untitled event)',
          start: typeof startValue.dateTime === 'string' ? startValue.dateTime
            : typeof startValue.date === 'string' ? startValue.date : null,
          end: typeof endValue.dateTime === 'string' ? endValue.dateTime
            : typeof endValue.date === 'string' ? endValue.date : null,
          timeZone: typeof startValue.timeZone === 'string' ? startValue.timeZone : null,
          location: typeof location === 'string' ? location : null,
          status: typeof item.status === 'string' ? item.status : null,
        };
      });
      return { status: 'completed', output: { provider: providerId, range: { start: start.toISOString(), end: end.toISOString() }, events } };
    },
  };
}

function gmailAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'gmail',
    adapterVersion: '1.0.0',
    capabilities: ['messages.read'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'messages.read') throw new Error('Unsupported Gmail capability.');
      const input = record(request.input);
      const query = input.query === undefined ? '' : String(input.query).trim();
      if (query.length > 200) throw new Error('Gmail search query must be at most 200 characters.');
      const limit = boundedLimit(input.limit, 20, 25);
      const token = await accessToken(prisma, 'gmail', context, GMAIL_SCOPES);
      const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
      listUrl.searchParams.set('maxResults', String(limit));
      if (query) listUrl.searchParams.set('q', query);
      const listing = await providerJson(fetcher, listUrl, token, context.signal);
      const refs = (Array.isArray(listing.messages) ? listing.messages : [])
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
          && typeof (item as Record<string, unknown>).id === 'string')
        .slice(0, limit);
      const messages = await Promise.all(refs.map(async (ref) => {
        const detailUrl = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(String(ref.id))}`);
        detailUrl.searchParams.set('format', 'metadata');
        detailUrl.searchParams.append('metadataHeaders', 'From');
        detailUrl.searchParams.append('metadataHeaders', 'Subject');
        const detail = await providerJson(fetcher, detailUrl, token, context.signal);
        const payload = detail.payload && typeof detail.payload === 'object'
          ? detail.payload as Record<string, unknown> : {};
        const headers = Array.isArray(payload.headers) ? payload.headers as Array<Record<string, unknown>> : [];
        const header = (name: string) => headers.find((entry) =>
          typeof entry.name === 'string' && entry.name.toLowerCase() === name.toLowerCase())?.value;
        return {
          id: typeof detail.id === 'string' ? detail.id : String(ref.id),
          threadId: typeof detail.threadId === 'string' ? detail.threadId : null,
          from: typeof header('From') === 'string' ? header('From') : null,
          subject: typeof header('Subject') === 'string' ? header('Subject') : null,
          snippet: typeof detail.snippet === 'string' ? detail.snippet.slice(0, 500) : '',
          receivedAt: typeof detail.internalDate === 'string' && /^\d+$/.test(detail.internalDate)
            ? new Date(Number(detail.internalDate)).toISOString() : null,
        };
      }));
      return { status: 'completed', output: { provider: 'gmail', query, messages } };
    },
  };
}

/** Build isolated read-only adapters; fetch injection keeps provider behavior testable without network access. */
export function createReadOnlyProviderAdapters(
  prisma: PrismaClient,
  fetcher: typeof fetch = fetch,
): readonly PluginAdapter[] {
  return Object.freeze([
    calendarAdapter(prisma, 'google-calendar', fetcher),
    calendarAdapter(prisma, 'microsoft-365-calendar', fetcher),
    gmailAdapter(prisma, fetcher),
  ]);
}

/** Register only read-only adapters backed by existing owner-authorized OAuth connections. */
export function registerReadOnlyProviderAdapters(prisma: PrismaClient): void {
  for (const adapter of createReadOnlyProviderAdapters(prisma)) {
    pluginRegistry.registerAdapter(adapter);
  }
}

