import { createHash, randomUUID } from 'node:crypto';
import { sanitizeProviderPrompt } from './providerPayloadPrivacy.js';
import { resolveProviderRuntime, type ProviderId } from './providerRegistry.js';

export interface ProviderInvocationRequest {
  providerId: ProviderId;
  model: string;
  prompt: string;
  systemPrompt?: string;
  responseFormat?: 'text' | 'json_object';
  temperature?: number;
}

export interface ProviderInvocationResult {
  response: string;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

function safeProviderError(status: number): string {
  if (status === 401 || status === 403) return 'Provider authentication was rejected.';
  if (status === 429) return 'Provider rate limit or quota was reached.';
  if (status >= 500) return 'Provider is temporarily unavailable.';
  return 'Provider rejected the request.';
}

interface GigaChatTokenCacheEntry {
  cacheKey: string;
  accessToken: string;
  expiresAt: number;
}

let gigaChatTokenCache: GigaChatTokenCacheEntry | null = null;
let gigaChatTokenRequest: { cacheKey: string; promise: Promise<string> } | null = null;
const GIGACHAT_TOKEN_REFRESH_SKEW_MS = 120_000;

async function resolveGigaChatAccessToken(
  authKey: string,
  signal: AbortSignal,
  rejectedToken?: string,
): Promise<string> {
  const scope = process.env.GIGACHAT_SCOPE?.trim() || 'GIGACHAT_API_PERS';
  const cacheKey = createHash('sha256').update(authKey).update('\u0000').update(scope).digest('hex');
  if (rejectedToken && gigaChatTokenCache?.cacheKey === cacheKey) {
    if (gigaChatTokenCache.accessToken !== rejectedToken &&
        gigaChatTokenCache.expiresAt - Date.now() > GIGACHAT_TOKEN_REFRESH_SKEW_MS) {
      return gigaChatTokenCache.accessToken;
    }
    if (gigaChatTokenCache.accessToken === rejectedToken) gigaChatTokenCache = null;
  }
  if (!rejectedToken && gigaChatTokenCache?.cacheKey === cacheKey &&
      gigaChatTokenCache.expiresAt - Date.now() > GIGACHAT_TOKEN_REFRESH_SKEW_MS) {
    return gigaChatTokenCache.accessToken;
  }
  if (gigaChatTokenRequest?.cacheKey === cacheKey) return gigaChatTokenRequest.promise;

  const promise = (async () => {
    const response = await fetch('https://ngw.devices.sberbank.ru:9443/api/v2/oauth', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + authKey,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        RqUID: randomUUID(),
      },
      body: new URLSearchParams({ scope }),
      signal,
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error('GigaChat authorization was rejected.');
      throw new Error('GigaChat access token could not be obtained.');
    }
    const payload = await response.json() as {
      access_token?: unknown;
      expires_at?: unknown;
      expires_in?: unknown;
    };
    if (typeof payload.access_token !== 'string' || !payload.access_token.trim()) {
      throw new Error('GigaChat returned an invalid access token response.');
    }
    const expiresAtValue = Number(payload.expires_at);
    const expiresAt = Number.isFinite(expiresAtValue) && expiresAtValue > 0
      ? (expiresAtValue < 1_000_000_000_000 ? expiresAtValue * 1000 : expiresAtValue)
      : Date.now() + Math.max(60, Number(payload.expires_in) || 1800) * 1000;
    gigaChatTokenCache = { cacheKey, accessToken: payload.access_token, expiresAt };
    return payload.access_token;
  })();
  gigaChatTokenRequest = { cacheKey, promise };
  try {
    return await promise;
  } finally {
    if (gigaChatTokenRequest?.promise === promise) gigaChatTokenRequest = null;
  }
}

/**
 * Shared API-owned provider adapter used by authenticated API routes and
 * approved AgentRun workers after their respective Gen-X authorization.
 * Provider credentials and endpoints never leave this server-side boundary.
 */
export async function invokeConfiguredProvider(
  body: ProviderInvocationRequest,
  signal: AbortSignal,
): Promise<ProviderInvocationResult> {
  // Run before any provider/OAuth network request. Rejection blocks dispatch;
  // this boundary never retries through an alternate provider.
  const safePrompt = sanitizeProviderPrompt(body.prompt);
  const safeSystemPrompt = body.systemPrompt?.trim() ? sanitizeProviderPrompt(body.systemPrompt) : undefined;
  if (body.temperature !== undefined && (!Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2)) {
    throw new Error('Provider temperature must be a finite value between 0 and 2.');
  }
  const runtime = resolveProviderRuntime(body.providerId, body.model);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  let url: URL;
  let payload: Record<string, unknown>;
  let gigaChatAccessToken: string | null = null;

  if (runtime.adapter === 'gigachat-oauth') {
    if (!runtime.credential) throw new Error('GigaChat is unconfigured; no provider request was made.');
    gigaChatAccessToken = await resolveGigaChatAccessToken(runtime.credential, signal);
    headers.authorization = 'Bearer ' + gigaChatAccessToken;
    url = new URL('chat/completions', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    payload = {
      model: runtime.model,
      messages: [
        ...(safeSystemPrompt ? [{ role: 'system', content: safeSystemPrompt }] : []),
        { role: 'user', content: safePrompt },
      ],
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
      ...(body.responseFormat === 'json_object' ? { response_format: { type: 'json_object' } } : {}),
    };
  } else if (runtime.adapter === 'anthropic-messages') {
    if (body.responseFormat === 'json_object') {
      throw new Error('Structured JSON response mode is not supported by the native Anthropic adapter yet.');
    }
    url = new URL('messages', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    headers['anthropic-version'] = '2023-06-01';
    if (runtime.credential) headers['x-api-key'] = runtime.credential;
    payload = {
      model: runtime.model,
      max_tokens: 1024,
      ...(safeSystemPrompt ? { system: safeSystemPrompt } : {}),
      messages: [{ role: 'user', content: safePrompt }],
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
    };
  } else {
    url = new URL('chat/completions', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    if (runtime.credential) headers.authorization = 'Bearer ' + runtime.credential;
    payload = {
      model: runtime.model,
      messages: [
        ...(safeSystemPrompt ? [{ role: 'system', content: safeSystemPrompt }] : []),
        { role: 'user', content: safePrompt },
      ],
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
      ...(body.responseFormat === 'json_object' ? { response_format: { type: 'json_object' } } : {}),
    };
  }

  let response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  if (response.status === 401 && runtime.adapter === 'gigachat-oauth' &&
      runtime.credential && gigaChatAccessToken) {
    // Refresh exactly once. A second 401/403 is terminal and never falls through.
    gigaChatAccessToken = await resolveGigaChatAccessToken(runtime.credential, signal, gigaChatAccessToken);
    headers.authorization = 'Bearer ' + gigaChatAccessToken;
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  }
  if (!response.ok) throw new Error(safeProviderError(response.status));

  const result = await response.json() as {
    choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown[] } }>;
    content?: Array<{ type?: string; text?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };
  };
  const text = runtime.adapter === 'anthropic-messages'
    ? result.content?.filter((item) => item.type === 'text').map((item) => item.text ?? '').join('')
    : result.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('Provider returned no text response; provider tool calls are not executed by this gateway.');
  }
  if (body.responseFormat === 'json_object') {
    try { JSON.parse(text); } catch { throw new Error('Provider did not return valid JSON.'); }
  }
  const inputTokens = result.usage?.prompt_tokens ?? result.usage?.input_tokens;
  const outputTokens = result.usage?.completion_tokens ?? result.usage?.output_tokens;
  return {
    response: text,
    usage: result.usage ? {
      inputTokens: typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens >= 0 ? Math.floor(inputTokens) : null,
      outputTokens: typeof outputTokens === 'number' && Number.isFinite(outputTokens) && outputTokens >= 0 ? Math.floor(outputTokens) : null,
    } : null,
  };
}
