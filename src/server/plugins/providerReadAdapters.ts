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
  'google-calendar': ['https://www.googleapis.com/auth/calendar.events'],
  'microsoft-365-calendar': ['Calendars.ReadWrite'],
});
const GITHUB_SCOPES = ['public_repo'] as const;
const SLACK_SCOPES = ['chat:write'] as const;
const GMAIL_READ_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'] as const;
const GMAIL_WRITE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
] as const;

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

async function providerMutation(
  fetcher: typeof fetch,
  url: URL,
  token: string,
  signal: AbortSignal,
  method: 'POST' | 'PATCH',
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Provider rejected the stored write authorization; reconnect and grant the requested provider scope.');
    }
    if (response.status === 404) throw new Error('The requested provider resource was not found or is no longer accessible.');
    if (response.status === 409) throw new Error('The calendar event changed concurrently; reload it before retrying.');
    if (response.status === 429) throw new Error('Provider rate limit reached; retry later.');
    if (response.status >= 500) throw new Error('Provider is temporarily unavailable.');
    throw new Error('Provider write request was rejected.');
  }
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > 2_000_000) {
    throw new Error('Provider response exceeded the 2 MB read limit.');
  }
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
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
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  if (bytesRead > 2_000_000 || text.length > 2_000_000) {
    throw new Error('Provider response exceeded the 2 MB read limit.');
  }
  if (!text.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Provider response has an invalid shape.');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('Provider returned an invalid JSON response.');
  }
}

function calendarWritePayload(input: Record<string, unknown>, providerId: string) {
  const allowed = new Set(['operation', 'eventId', 'summary', 'description', 'location', 'start', 'end', 'timeZone']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Calendar write input contains unsupported fields.');
  }
  const operation = input.operation;
  if (operation !== 'create' && operation !== 'update') {
    throw new Error('Calendar write operation must be create or update.');
  }
  const eventId = typeof input.eventId === 'string' ? input.eventId.trim() : '';
  if ((operation === 'update' && (!eventId || eventId.length > 512))
    || (operation === 'create' && input.eventId !== undefined)) {
    throw new Error('Calendar update requires an event ID; create must not include one.');
  }
  const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
  if (!summary || summary.length > 200) throw new Error('Calendar event title is required and must be at most 200 characters.');
  const description = input.description === undefined ? '' : String(input.description);
  const location = input.location === undefined ? '' : String(input.location);
  const timeZone = input.timeZone === undefined ? 'UTC' : String(input.timeZone);
  if (description.length > 4000 || location.length > 500 || timeZone.length > 100 || !timeZone.trim()) {
    throw new Error('Calendar description, location or time zone exceeds its allowed limit.');
  }
  if (typeof input.start !== 'string' || typeof input.end !== 'string') {
    throw new Error('Calendar event start and end must be ISO date-time strings.');
  }
  const start = new Date(input.start);
  const end = new Date(input.end);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start
    || end.getTime() - start.getTime() > 31 * 24 * 60 * 60 * 1000) {
    throw new Error('Calendar event dates must be valid, ordered and no more than 31 days apart.');
  }
  if (providerId === 'google-calendar') {
    return {
      operation,
      eventId,
      body: {
        summary,
        ...(description ? { description } : {}),
        ...(location ? { location } : {}),
        start: { dateTime: start.toISOString(), timeZone },
        end: { dateTime: end.toISOString(), timeZone },
      },
    };
  }
  return {
    operation,
    eventId,
    body: {
      subject: summary,
      ...(description ? { body: { contentType: 'text', content: description } } : {}),
      ...(location ? { location: { displayName: location } } : {}),
      start: { dateTime: start.toISOString(), timeZone },
      end: { dateTime: end.toISOString(), timeZone },
    },
  };
}

function calendarAdapter(
  prisma: PrismaClient,
  providerId: 'google-calendar' | 'microsoft-365-calendar',
  fetcher: typeof fetch,
): PluginAdapter {
  return {
    providerId,
    adapterVersion: '1.1.0',
    capabilities: ['events.read', 'events.write'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      const input = record(request.input);
      const token = await accessToken(prisma, providerId, context, CALENDAR_SCOPES[providerId]);
      if (request.capabilityId === 'events.write') {
        const mutation = calendarWritePayload(input, providerId);
        const endpoint = providerId === 'google-calendar'
          ? new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
          : new URL('https://graph.microsoft.com/v1.0/me/events');
        const target = mutation.operation === 'update'
          ? new URL(`${endpoint.toString().replace(/\/$/, '')}/${encodeURIComponent(mutation.eventId)}`)
          : endpoint;
        const result = await providerMutation(
          fetcher, target, token, context.signal,
          mutation.operation === 'create' ? 'POST' : 'PATCH',
          mutation.body,
        );
        return {
          status: 'completed',
          output: {
            provider: providerId,
            operation: mutation.operation,
            eventId: typeof result.id === 'string' ? result.id : mutation.eventId || null,
            title: typeof result.summary === 'string' ? result.summary
              : typeof result.subject === 'string' ? result.subject : String(input.summary),
          },
          ...(typeof result.id === 'string' ? { providerRequestId: result.id } : {}),
        };
      }
      if (request.capabilityId !== 'events.read') throw new Error('Unsupported calendar capability.');
      const { start, end } = dateRange(input);
      const limit = boundedLimit(input.limit, 50, 100);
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

function slackMessageInput(input: Record<string, unknown>) {
  const allowed = new Set(['channel', 'text']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Slack message input contains unsupported fields.');
  }
  const channel = typeof input.channel === 'string' ? input.channel.trim() : '';
  const text = typeof input.text === 'string' ? input.text : '';
  if (!/^[CGD][A-Z0-9]{8,20}$/.test(channel)) {
    throw new Error('Slack posting requires a valid channel or conversation ID.');
  }
  if (!text.trim() || text.length > 40_000) {
    throw new Error('Slack message text is required and must be at most 40,000 characters.');
  }
  return { channel, text };
}

function slackAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'slack',
    adapterVersion: '1.0.0',
    capabilities: ['messages.post'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'messages.post') throw new Error('Unsupported Slack capability.');
      const message = slackMessageInput(record(request.input));
      const token = await accessToken(prisma, 'slack', context, SLACK_SCOPES);
      const result = await providerMutation(
        fetcher,
        new URL('https://slack.com/api/chat.postMessage'),
        token,
        context.signal,
        'POST',
        { channel: message.channel, text: message.text, unfurl_links: false, unfurl_media: false },
      );
      if (result.ok !== true) throw new Error('Slack rejected the message post request.');
      return {
        status: 'completed',
        output: {
          provider: 'slack',
          channel: typeof result.channel === 'string' ? result.channel : message.channel,
          timestamp: typeof result.ts === 'string' ? result.ts : null,
          text: message.text,
        },
        ...(typeof result.ts === 'string' ? { providerRequestId: result.ts } : {}),
      };
    },
  };
}

const RYANAI_GITHUB_REPOSITORY = 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasion-Plat-main';

function githubPullRequestInput(input: Record<string, unknown>) {
  const allowed = new Set(['operation', 'repository', 'head', 'base', 'title', 'body', 'draft', 'pullNumber']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('GitHub pull request input contains unsupported fields.');
  }
  if (input.repository !== RYANAI_GITHUB_REPOSITORY) {
    throw new Error('GitHub write operations are restricted to the canonical RyanAI repository.');
  }
  const operation = input.operation;
  if (operation !== 'create' && operation !== 'update') {
    throw new Error('GitHub pull request operation must be create or update.');
  }
  if (operation === 'create') {
    const head = typeof input.head === 'string' ? input.head.trim() : '';
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const body = typeof input.body === 'string' ? input.body : '';
    const draft = input.draft === undefined ? true : input.draft;
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,254}$/.test(head) || head.includes('..') || head.endsWith('/')) {
      throw new Error('GitHub pull request head must be a valid branch name.');
    }
    if (input.base !== undefined && input.base !== 'main') {
      throw new Error('GitHub pull requests must target the protected main branch.');
    }
    if (!title || title.length > 256 || body.length > 20_000 || typeof draft !== 'boolean') {
      throw new Error('GitHub pull request title, body or draft flag is invalid.');
    }
    return {
      operation,
      pullNumber: null as number | null,
      body: { head, base: 'main', title, body, draft },
    };
  }
  const pullNumber = input.pullNumber;
  const title = input.title === undefined ? undefined : String(input.title).trim();
  const body = input.body === undefined ? undefined : String(input.body);
  if (!Number.isSafeInteger(pullNumber) || Number(pullNumber) < 1
    || (title === undefined && body === undefined)
    || (title !== undefined && (!title || title.length > 256))
    || (body !== undefined && body.length > 20_000)
    || input.head !== undefined || input.base !== undefined || input.draft !== undefined) {
    throw new Error('GitHub pull request update requires a valid PR number and title or body only.');
  }
  return {
    operation,
    pullNumber: Number(pullNumber),
    body: {
      ...(title !== undefined ? { title } : {}),
      ...(body !== undefined ? { body } : {}),
    },
  };
}

function githubAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'github',
    adapterVersion: '1.0.0',
    capabilities: ['pull_requests.write'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'pull_requests.write') throw new Error('Unsupported GitHub capability.');
      const input = record(request.input);
      const mutation = githubPullRequestInput(input);
      const token = await accessToken(prisma, 'github', context, GITHUB_SCOPES);
      const base = new URL(`https://api.github.com/repos/${RYANAI_GITHUB_REPOSITORY}/pulls`);
      const endpoint = mutation.operation === 'update'
        ? new URL(`${base.toString().replace(/\/$/, '')}/${mutation.pullNumber}`)
        : base;
      const result = await providerMutation(
        fetcher, endpoint, token, context.signal,
        mutation.operation === 'create' ? 'POST' : 'PATCH',
        mutation.body,
        { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      );
      return {
        status: 'completed',
        output: {
          provider: 'github',
          operation: mutation.operation,
          pullNumber: typeof result.number === 'number' ? result.number : mutation.pullNumber,
          title: typeof result.title === 'string' ? result.title : mutation.body.title ?? null,
          url: typeof result.html_url === 'string' ? result.html_url : null,
          state: typeof result.state === 'string' ? result.state : null,
          draft: typeof result.draft === 'boolean' ? result.draft : null,
        },
        ...(typeof result.id === 'number' ? { providerRequestId: String(result.id) } : {}),
      };
    },
  };
}

function gmailMessageRaw(input: Record<string, unknown>): string {
  const allowed = new Set(['to', 'subject', 'bodyText']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Gmail message input contains unsupported fields.');
  }
  const recipients = Array.isArray(input.to) ? input.to : [input.to];
  if (recipients.length < 1 || recipients.length > 10
    || recipients.some((value) => typeof value !== 'string'
      || value.length > 254
      || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value.trim()))) {
    throw new Error('Provide between 1 and 10 valid Gmail recipient addresses.');
  }
  const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
  const bodyText = typeof input.bodyText === 'string' ? input.bodyText : '';
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) {
    throw new Error('Gmail subject is required, must be at most 200 characters, and cannot contain line breaks.');
  }
  if (!bodyText.trim() || bodyText.length > 10_000) {
    throw new Error('Gmail message body is required and must be at most 10,000 characters.');
  }
  const header = [
    `To: ${(recipients as string[]).map((value) => value.trim()).join(', ')}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
  ].join('\r\n');
  return Buffer.from(`${header}\r\n\r\n${bodyText}`, 'utf8').toString('base64url');
}

function gmailAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'gmail',
    adapterVersion: '1.1.0',
    capabilities: ['messages.read', 'messages.draft', 'messages.send'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      const input = record(request.input);
      if (request.capabilityId === 'messages.draft' || request.capabilityId === 'messages.send') {
        const token = await accessToken(prisma, 'gmail', context, GMAIL_WRITE_SCOPES);
        const raw = gmailMessageRaw(input);
        const isDraft = request.capabilityId === 'messages.draft';
        const endpoint = new URL(isDraft
          ? 'https://gmail.googleapis.com/gmail/v1/users/me/drafts'
          : 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
        const result = await providerMutation(
          fetcher, endpoint, token, context.signal, 'POST',
          isDraft ? { message: { raw } } : { raw },
        );
        return {
          status: 'completed',
          output: {
            provider: 'gmail',
            operation: isDraft ? 'draft' : 'send',
            ...(typeof result.id === 'string' ? { id: result.id } : {}),
            recipientCount: Array.isArray(input.to) ? input.to.length : 1,
            subject: input.subject,
          },
          ...(typeof result.id === 'string' ? { providerRequestId: result.id } : {}),
        };
      }
      if (request.capabilityId !== 'messages.read') throw new Error('Unsupported Gmail capability.');
      const query = input.query === undefined ? '' : String(input.query).trim();
      if (query.length > 200) throw new Error('Gmail search query must be at most 200 characters.');
      const limit = boundedLimit(input.limit, 20, 25);
      const token = await accessToken(prisma, 'gmail', context, GMAIL_READ_SCOPES);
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
          receivedAt: typeof detail.internalDate === 'string' && /^\\d+$/.test(detail.internalDate)
            ? new Date(Number(detail.internalDate)).toISOString() : null,
        };
      }));
      return { status: 'completed', output: { provider: 'gmail', query, messages } };
    },
  };
}

/** Build isolated provider adapters; fetch injection keeps provider behavior testable without network access. */
export function createProviderAdapters(
  prisma: PrismaClient,
  fetcher: typeof fetch = fetch,
): readonly PluginAdapter[] {
  return Object.freeze([
    calendarAdapter(prisma, 'google-calendar', fetcher),
    calendarAdapter(prisma, 'microsoft-365-calendar', fetcher),
    gmailAdapter(prisma, fetcher),
    githubAdapter(prisma, fetcher),
    slackAdapter(prisma, fetcher),
  ]);
}

/** Register only the currently implemented provider adapters backed by existing owner-authorized OAuth connections. */
export function registerProviderAdapters(prisma: PrismaClient): void {
  for (const adapter of createProviderAdapters(prisma)) {
    pluginRegistry.registerAdapter(adapter);
  }
}

