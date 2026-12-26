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
const ASANA_SCOPES = ['tasks:write'] as const;
const LINEAR_SCOPES = ['read', 'write'] as const;
const NOTION_SCOPES = ['pages.write'] as const;
const GMAIL_READ_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'] as const;
const GMAIL_WRITE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
] as const;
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
  const body = await response.text();
  if (body.length > 2_000_000) throw new Error('Provider response exceeded the 2 MB read limit.');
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
  method: 'POST' | 'PATCH' | 'PUT',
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

const NOTION_VERSION = '2022-06-28';
const NOTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function notionPageMutation(input: Record<string, unknown>) {
  const operation = input.operation;
  if (operation !== 'create' && operation !== 'update') {
    throw new Error('Notion page operation must be create or update.');
  }
  const allowed = new Set(operation === 'create'
    ? ['operation', 'parentPageId', 'title', 'bodyText']
    : ['operation', 'pageId', 'title', 'bodyText']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Notion page input contains unsupported fields.');
  }
  const title = input.title === undefined ? undefined : String(input.title).trim();
  const bodyText = input.bodyText === undefined ? undefined : String(input.bodyText);
  if (title !== undefined && (!title || title.length > 200)) {
    throw new Error('Notion page title must be 1 to 200 characters.');
  }
  if (bodyText !== undefined && (!bodyText.trim() || bodyText.length > 2_000)) {
    throw new Error('Notion page text must be 1 to 2,000 characters.');
  }
  if (operation === 'create') {
    const parentPageId = typeof input.parentPageId === 'string' ? input.parentPageId.trim() : '';
    if (!NOTION_ID.test(parentPageId) || !title) {
      throw new Error('Notion page creation requires a parent page UUID and title.');
    }
    return {
      operation,
      pageId: null as string | null,
      endpoint: new URL('https://api.notion.com/v1/pages'),
      method: 'POST' as const,
      body: {
        parent: { type: 'page_id', page_id: parentPageId },
        properties: { title: { title: [{ type: 'text', text: { content: title } }] } },
        ...(bodyText ? { children: [{
          object: 'block', type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: bodyText } }] },
        }] } : {}),
      },
    };
  }
  const pageId = typeof input.pageId === 'string' ? input.pageId.trim() : '';
  if (!NOTION_ID.test(pageId) || (title === undefined) === (bodyText === undefined)) {
    throw new Error('Notion page update requires a page UUID and exactly one title or bodyText change.');
  }
  if (title !== undefined) {
    return {
      operation,
      pageId,
      endpoint: new URL(`https://api.notion.com/v1/pages/${encodeURIComponent(pageId)}`),
      method: 'PATCH' as const,
      body: { properties: { title: { title: [{ type: 'text', text: { content: title } }] } } },
    };
  }
  return {
    operation,
    pageId,
    endpoint: new URL(`https://api.notion.com/v1/blocks/${encodeURIComponent(pageId)}/children`),
    method: 'PATCH' as const,
    body: { children: [{
      object: 'block', type: 'paragraph',
      paragraph: { rich_text: [{ type: 'text', text: { content: bodyText! } }] },
    }] },
  };
}

function notionAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'notion',
    adapterVersion: '1.0.0',
    capabilities: ['pages.write'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'pages.write') throw new Error('Unsupported Notion capability.');
      const mutation = notionPageMutation(record(request.input));
      const token = await accessToken(prisma, 'notion', context, NOTION_SCOPES);
      const result = await providerMutation(
        fetcher, mutation.endpoint, token, context.signal, mutation.method, mutation.body,
        { 'Notion-Version': NOTION_VERSION },
      );
      const results = Array.isArray(result.results) ? result.results : [];
      return {
        status: 'completed',
        output: {
          provider: 'notion',
          operation: mutation.operation,
          pageId: typeof result.id === 'string' ? result.id : mutation.pageId,
          url: typeof result.url === 'string' ? result.url : null,
          title: typeof result.title === 'string' ? result.title : undefined,
          appendedBlocks: mutation.endpoint.pathname.endsWith('/children') ? results.length : undefined,
        },
        ...(typeof result.id === 'string' ? { providerRequestId: result.id } : {}),
      };
    },
  };
}

function asanaTaskMutation(input: Record<string, unknown>) {
  const operation = input.operation;
  if (operation !== 'create' && operation !== 'update') {
    throw new Error('Asana task operation must be create or update.');
  }
  const common = ['operation', 'name', 'notes', 'dueOn', 'assigneeGid'];
  const allowed = new Set(operation === 'create' ? ['operation', 'projectId', 'name', 'notes', 'dueOn', 'assigneeGid']
    : ['operation', 'taskId', ...common.slice(1), 'completed']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Asana task input contains unsupported fields.');
  }
  const name = input.name === undefined ? undefined : String(input.name).trim();
  const notes = input.notes === undefined ? undefined : String(input.notes);
  const dueOn = input.dueOn;
  const assignee = input.assigneeGid;
  if (name !== undefined && (!name || name.length > 200)) throw new Error('Asana task name must be 1 to 200 characters.');
  if (notes !== undefined && notes.length > 10_000) throw new Error('Asana task notes must be at most 10,000 characters.');
  if (dueOn !== undefined && dueOn !== null) {
    if (typeof dueOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
      throw new Error('Asana due date must use YYYY-MM-DD or null.');
    }
    const parsedDueDate = new Date(`${dueOn}T00:00:00Z`);
    if (!Number.isFinite(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== dueOn) {
      throw new Error('Asana due date must be a real calendar date.');
    }
  }
  if (assignee !== undefined && assignee !== null
    && (typeof assignee !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(assignee))) {
    throw new Error('Asana assignee GID is invalid.');
  }
  if (operation === 'create') {
    const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
    if (!projectId || !/^[A-Za-z0-9_-]{1,64}$/.test(projectId) || !name) {
      throw new Error('Asana task creation requires a project GID and task name.');
    }
    return {
      operation,
      taskId: null as string | null,
      body: {
        data: {
          name,
          projects: [projectId],
          ...(notes !== undefined ? { notes } : {}),
          ...(dueOn !== undefined ? { due_on: dueOn } : {}),
          ...(assignee !== undefined ? { assignee } : {}),
        },
      },
    };
  }
  const taskId = typeof input.taskId === 'string' ? input.taskId.trim() : '';
  const completed = input.completed;
  const data: Record<string, unknown> = {};
  if (name !== undefined) data.name = name;
  if (notes !== undefined) data.notes = notes;
  if (dueOn !== undefined) data.due_on = dueOn;
  if (assignee !== undefined) data.assignee = assignee;
  if (completed !== undefined) {
    if (typeof completed !== 'boolean') throw new Error('Asana completed must be a boolean.');
    data.completed = completed;
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(taskId) || Object.keys(data).length === 0) {
    throw new Error('Asana task update requires a task GID and at least one supported field.');
  }
  return { operation, taskId, body: { data } };
}

function asanaAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'asana',
    adapterVersion: '1.0.0',
    capabilities: ['tasks.write'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'tasks.write') throw new Error('Unsupported Asana capability.');
      const mutation = asanaTaskMutation(record(request.input));
      const token = await accessToken(prisma, 'asana', context, ASANA_SCOPES);
      const base = new URL('https://app.asana.com/api/1.0/tasks');
      const endpoint = mutation.operation === 'update'
        ? new URL(`${base.toString().replace(/\/$/, '')}/${encodeURIComponent(mutation.taskId!)}`)
        : base;
      const result = await providerMutation(
        fetcher, endpoint, token, context.signal,
        mutation.operation === 'create' ? 'POST' : 'PUT',
        mutation.body,
      );
      const task = result.data && typeof result.data === 'object'
        ? result.data as Record<string, unknown> : {};
      return {
        status: 'completed',
        output: {
          provider: 'asana',
          operation: mutation.operation,
          taskId: typeof task.gid === 'string' ? task.gid : mutation.taskId,
          name: typeof task.name === 'string' ? task.name : mutation.body.data.name ?? null,
          url: typeof task.permalink_url === 'string' ? task.permalink_url : null,
          completed: typeof task.completed === 'boolean' ? task.completed : null,
        },
        ...(typeof task.gid === 'string' ? { providerRequestId: task.gid } : {}),
      };
    },
  };
}

function linearIssueMutation(input: Record<string, unknown>) {
  const operation = input.operation;
  if (operation !== 'create' && operation !== 'update') {
    throw new Error('Linear issue operation must be create or update.');
  }
  const common = ['title', 'description', 'assigneeId', 'priority', 'stateId'];
  const allowed = new Set(operation === 'create'
    ? ['operation', 'teamId', 'projectId', ...common]
    : ['operation', 'issueId', ...common]);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new Error('Linear issue input contains unsupported fields.');
  }
  const title = input.title === undefined ? undefined : String(input.title).trim();
  const description = input.description === undefined ? undefined : String(input.description);
  const assigneeId = input.assigneeId;
  const priority = input.priority;
  const stateId = input.stateId;
  if (title !== undefined && (!title || title.length > 250)) throw new Error('Linear issue title must be 1 to 250 characters.');
  if (description !== undefined && description.length > 20_000) throw new Error('Linear issue description must be at most 20,000 characters.');
  if (assigneeId !== undefined && assigneeId !== null
    && (typeof assigneeId !== 'string' || !/^[0-9a-f-]{36}$/i.test(assigneeId))) {
    throw new Error('Linear assignee ID must be a UUID or null.');
  }
  if (stateId !== undefined && stateId !== null
    && (typeof stateId !== 'string' || !/^[0-9a-f-]{36}$/i.test(stateId))) {
    throw new Error('Linear state ID must be a UUID or null.');
  }
  if (priority !== undefined && (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 4)) {
    throw new Error('Linear priority must be an integer from 0 to 4.');
  }
  const inputBody: Record<string, unknown> = {};
  if (title !== undefined) inputBody.title = title;
  if (description !== undefined) inputBody.description = description;
  if (assigneeId !== undefined) inputBody.assigneeId = assigneeId;
  if (priority !== undefined) inputBody.priority = priority;
  if (stateId !== undefined) inputBody.stateId = stateId;
  if (operation === 'create') {
    const teamId = typeof input.teamId === 'string' ? input.teamId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(teamId) || !title) {
      throw new Error('Linear issue creation requires a team UUID and title.');
    }
    const projectId = input.projectId;
    if (projectId !== undefined && projectId !== null
      && (typeof projectId !== 'string' || !/^[0-9a-f-]{36}$/i.test(projectId))) {
      throw new Error('Linear project ID must be a UUID or null.');
    }
    return {
      operation,
      issueId: null as string | null,
      query: 'mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }',
      variables: { input: { teamId, ...inputBody, ...(projectId !== undefined ? { projectId } : {}) } },
    };
  }
  const issueId = typeof input.issueId === 'string' ? input.issueId.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(issueId) || Object.keys(inputBody).length === 0) {
    throw new Error('Linear issue update requires an issue UUID and at least one supported field.');
  }
  return {
    operation,
    issueId,
    query: 'mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier title url } } }',
    variables: { id: issueId, input: inputBody },
  };
}

function linearAdapter(prisma: PrismaClient, fetcher: typeof fetch): PluginAdapter {
  return {
    providerId: 'linear',
    adapterVersion: '1.0.0',
    capabilities: ['issues.write'],
    async execute(request: PluginAdapterExecutionRequest, context: PluginAdapterExecutionContext) {
      if (request.capabilityId !== 'issues.write') throw new Error('Unsupported Linear capability.');
      const mutation = linearIssueMutation(record(request.input));
      const token = await accessToken(prisma, 'linear', context, LINEAR_SCOPES);
      const result = await providerMutation(
        fetcher, new URL('https://api.linear.app/graphql'), token, context.signal,
        'POST', { query: mutation.query, variables: mutation.variables },
      );
      if (Array.isArray(result.errors) && result.errors.length > 0) {
        throw new Error('Linear rejected the issue mutation.');
      }
      const root = result.data && typeof result.data === 'object'
        ? result.data as Record<string, unknown> : {};
      const mutationResult = root[mutation.operation === 'create' ? 'issueCreate' : 'issueUpdate'];
      const payload = mutationResult && typeof mutationResult === 'object'
        ? mutationResult as Record<string, unknown> : {};
      const issue = payload.issue && typeof payload.issue === 'object'
        ? payload.issue as Record<string, unknown> : {};
      if (payload.success !== true || typeof issue.id !== 'string') {
        throw new Error('Linear did not confirm the issue mutation.');
      }
      return {
        status: 'completed',
        output: {
          provider: 'linear',
          operation: mutation.operation,
          issueId: issue.id,
          identifier: typeof issue.identifier === 'string' ? issue.identifier : null,
          title: typeof issue.title === 'string' ? issue.title : null,
          url: typeof issue.url === 'string' ? issue.url : null,
        },
        providerRequestId: issue.id,
      };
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

const RYANAI_GITHUB_REPOSITORY = 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main';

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
          receivedAt: typeof detail.internalDate === 'string' && /^\\d+$/.test(detail.internalDate)
          receivedAt: typeof detail.internalDate === 'string' && /^\d+$/.test(detail.internalDate)
            ? new Date(Number(detail.internalDate)).toISOString() : null,
        };
      }));
      return { status: 'completed', output: { provider: 'gmail', query, messages } };
    },
  };
}

/** Build isolated provider adapters; fetch injection keeps provider behavior testable without network access. */
/** Validate mutating payloads before HumanGate consumption; adapters repeat validation at dispatch. */
export function validateProviderWriteInput(
  providerId: string,
  capabilityId: string,
  input: unknown,
): void {
  const value = record(input);
  if ((providerId === 'google-calendar' || providerId === 'microsoft-365-calendar')
    && capabilityId === 'events.write') {
    calendarWritePayload(value, providerId);
    return;
  }
  if (providerId === 'gmail' && (capabilityId === 'messages.draft' || capabilityId === 'messages.send')) {
    gmailMessageRaw(value);
    return;
  }
  if (providerId === 'github' && capabilityId === 'pull_requests.write') {
    githubPullRequestInput(value);
    return;
  }
  if (providerId === 'slack' && capabilityId === 'messages.post') {
    slackMessageInput(value);
    return;
  }
  if (providerId === 'asana' && capabilityId === 'tasks.write') {
    asanaTaskMutation(value);
    return;
  }
  if (providerId === 'linear' && capabilityId === 'issues.write') {
    linearIssueMutation(value);
    return;
  }
  if (providerId === 'notion' && capabilityId === 'pages.write') {
    notionPageMutation(value);
    return;
  }
  throw new Error('Unsupported provider write capability.');
}

export function createProviderAdapters(
/** Build isolated read-only adapters; fetch injection keeps provider behavior testable without network access. */
export function createReadOnlyProviderAdapters(
  prisma: PrismaClient,
  fetcher: typeof fetch = fetch,
): readonly PluginAdapter[] {
  return Object.freeze([
    calendarAdapter(prisma, 'google-calendar', fetcher),
    calendarAdapter(prisma, 'microsoft-365-calendar', fetcher),
    gmailAdapter(prisma, fetcher),
    githubAdapter(prisma, fetcher),
    slackAdapter(prisma, fetcher),
    asanaAdapter(prisma, fetcher),
    linearAdapter(prisma, fetcher),
    notionAdapter(prisma, fetcher),
  ]);
}

/** Register only the currently implemented provider adapters backed by existing owner-authorized OAuth connections. */
export function registerProviderAdapters(prisma: PrismaClient): void {
  for (const adapter of createProviderAdapters(prisma)) {
  ]);
}

/** Register only read-only adapters backed by existing owner-authorized OAuth connections. */
export function registerReadOnlyProviderAdapters(prisma: PrismaClient): void {
  for (const adapter of createReadOnlyProviderAdapters(prisma)) {
    pluginRegistry.registerAdapter(adapter);
  }
}

