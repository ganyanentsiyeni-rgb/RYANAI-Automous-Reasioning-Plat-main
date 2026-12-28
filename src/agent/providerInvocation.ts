import { createHash, randomUUID } from 'node:crypto';
import { sanitizeProviderPrompt } from './providerPayloadPrivacy.js';
import { getProviderAdapterCapabilities } from './providerAdapterCapabilities.js';
import { resolveProviderRuntime, type ProviderId } from './providerRegistry.js';

export interface ProviderToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ProviderToolCall { id: string; name: string; args: Record<string, unknown>; }
export type ProviderChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> }
  | { role: 'tool'; content: string; tool_call_id: string; name?: string };

export type OpenAIHostedTool = 'web_search';

export interface ProviderInvocationRequest {
  providerId: ProviderId;
  model: string;
  prompt?: string;
  systemPrompt?: string;
  messages?: ProviderChatMessage[];
  tools?: ProviderToolDefinition[];
  hostedTools?: OpenAIHostedTool[];
  responseFormat?: 'text' | 'json_object';
  temperature?: number;
  /** Bounded maximum generated tokens; Anthropic defaults to 8K when omitted. */
  maxOutputTokens?: number;
}
export interface ProviderInvocationResult {
  response: string;
  toolCalls?: ProviderToolCall[];
  citations?: Array<{ url: string; title?: string; startIndex?: number; endIndex?: number }>;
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

function sanitizeChatMessages(messages: ProviderChatMessage[]): ProviderChatMessage[] {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 40) {
    throw new Error('Provider chat history must contain between 1 and 40 messages.');
  }
  return messages.map((message) => {
    if (!message || typeof message !== 'object' || typeof message.content !== 'string') {
      throw new Error('Provider chat history contains an invalid message.');
    }
    const content = message.content.trim() ? sanitizeProviderPrompt(message.content) : '';
    if (message.role === 'system' || message.role === 'user') {
      if (!content) throw new Error('Provider system and user messages cannot be empty.');
      return { role: message.role, content };
    }
    if (message.role === 'tool') {
      if (!message.tool_call_id || message.tool_call_id.length > 200) throw new Error('Provider tool result is missing its call identity.');
      return { role: 'tool', content, tool_call_id: message.tool_call_id, ...(message.name ? { name: message.name } : {}) };
    }
    if (message.role === 'assistant') {
      const toolCalls = message.tool_calls?.map((call) => {
        if (!call.id || call.id.length > 200 || call.type !== 'function'
            || !/^[A-Za-z0-9_-]{1,64}$/.test(call.function?.name ?? '')
            || typeof call.function?.arguments !== 'string' || call.function.arguments.length > 32_000) {
          throw new Error('Provider assistant history contains an invalid tool call.');
        }
        const safeArguments = sanitizeProviderPrompt(call.function.arguments);
        let parsed: unknown;
        try { parsed = JSON.parse(safeArguments); } catch { throw new Error('Provider assistant history contains malformed tool arguments.'); }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Provider assistant tool arguments must be a JSON object.');
        return { id: call.id, type: 'function' as const, function: { name: call.function.name, arguments: JSON.stringify(parsed) } };
      });
      if (!content && (!toolCalls || toolCalls.length === 0)) throw new Error('Provider assistant history cannot be empty without a tool call.');
      return { role: 'assistant', content, ...(toolCalls?.length ? { tool_calls: toolCalls } : {}) };
    }
    throw new Error('Provider chat history contains an unsupported message role.');
  });
}


function toAnthropicMessages(messages: ProviderChatMessage[]): { system?: string; messages: Array<Record<string, unknown>> } {
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
  const converted: Array<Record<string, unknown>> = [];
  const pendingToolResults: Array<Record<string, unknown>> = [];
  const precedingToolUseIds = new Set<string>();
  const append = (role: 'user' | 'assistant', content: unknown) => {
    const previous = converted[converted.length - 1];
    if (previous?.role === role) {
      const asBlocks = (value: unknown): unknown[] => typeof value === 'string' ? [{ type: 'text', text: value }] : Array.isArray(value) ? value : [value];
      previous.content = [...asBlocks(previous.content), ...asBlocks(content)];
    } else converted.push({ role, content });
  };
  const flushToolResults = () => {
    if (precedingToolUseIds.size !== pendingToolResults.length) {
      throw new Error('Anthropic assistant tool-use turn is missing one or more tool results.');
    }
    if (pendingToolResults.length) {
      append('user', pendingToolResults.splice(0));
      precedingToolUseIds.clear();
    }
  };
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      flushToolResults();
      precedingToolUseIds.clear();
      append('user', message.content);
      continue;
    }
    if (message.role === 'assistant') {
      flushToolResults();
      precedingToolUseIds.clear();
      const turnToolIds = new Set<string>();
      for (const call of message.tool_calls ?? []) {
        if (turnToolIds.has(call.id)) {
          throw new Error('Anthropic assistant history contains duplicate tool-call identities.');
        }
        turnToolIds.add(call.id);
      }
      const content = [
        ...(message.content ? [{ type: 'text', text: message.content }] : []),
        ...(message.tool_calls ?? []).map((call) => ({ type: 'tool_use', id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) as Record<string, unknown> })),
      ];
      if (content.length) {
        append('assistant', content.length === 1 && content[0].type === 'text' ? message.content : content);
        for (const call of message.tool_calls ?? []) precedingToolUseIds.add(call.id);
      }
      continue;
    }
    if (message.role !== 'tool') {
      throw new Error('Anthropic chat history contains an unsupported message role.');
    }
    if (!precedingToolUseIds.has(message.tool_call_id)
        || pendingToolResults.some((result) => result.tool_use_id === message.tool_call_id)) {
      throw new Error('Anthropic tool result does not match a preceding assistant tool-use block.');
    }
    pendingToolResults.push({ type: 'tool_result', tool_use_id: message.tool_call_id, content: message.content });
  }
  flushToolResults();
  if (converted.length === 0 || converted[0].role !== 'user') throw new Error('Anthropic chat history must begin with a user message.');
  for (let index = 1; index < converted.length; index += 1) {
    if (converted[index].role === converted[index - 1].role) throw new Error('Anthropic chat history roles could not be normalized.');
  }
  return { ...(system ? { system } : {}), messages: converted };
}
function parseAnthropicToolCalls(value: unknown, allowedTools: ProviderToolDefinition[] | undefined): ProviderToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) throw new Error('Anthropic returned an invalid content-block list.');
  const allowed = new Set((allowedTools ?? []).map((tool) => tool.function.name));
  const ids = new Set<string>();
  return value.filter((item) => item && typeof item === 'object' && (item as Record<string, unknown>).type === 'tool_use').map((item) => {
    const block = item as Record<string, unknown>;
    if (typeof block.id !== 'string' || !block.id.trim() || block.id.length > 200 || typeof block.name !== 'string' || !allowed.has(block.name) || !block.input || typeof block.input !== 'object' || Array.isArray(block.input)) throw new Error('Anthropic returned a tool call outside the declared tool allowlist.');
    if (ids.has(block.id)) throw new Error('Anthropic returned duplicate tool-call identities.');
    ids.add(block.id);
    const safeArguments = sanitizeProviderPrompt(JSON.stringify(block.input));
    let args: unknown;
    try { args = JSON.parse(safeArguments); } catch { throw new Error('Anthropic returned malformed tool arguments.'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Anthropic tool arguments must be a JSON object.');
    return { id: block.id, name: block.name, args: args as Record<string, unknown> };
  });
}
function parseResponsesToolCalls(value: unknown, allowedTools: ProviderToolDefinition[] | undefined): ProviderToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) throw new Error('Provider returned an invalid tool-call list.');
  const allowed = new Set((allowedTools ?? []).map((tool) => tool.function.name));
  const ids = new Set<string>();
  return value.filter((item) => item && typeof item === 'object' && (item as Record<string, unknown>).type === 'function_call').map((item) => {
    const call = item as Record<string, unknown>;
    if (typeof call.call_id !== 'string' || !call.call_id.trim() || call.call_id.length > 200 || typeof call.name !== 'string' || !allowed.has(call.name) || typeof call.arguments !== 'string' || call.arguments.length > 32_000) throw new Error('Provider returned a tool call outside the declared tool allowlist.');
    if (ids.has(call.call_id)) throw new Error('Provider returned duplicate tool-call identities.');
    ids.add(call.call_id);
    const safeArguments = sanitizeProviderPrompt(call.arguments);
    let args: unknown;
    try { args = JSON.parse(safeArguments); } catch { throw new Error('Provider returned malformed tool arguments.'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Provider tool arguments must be a JSON object.');
    return { id: call.call_id, name: call.name, args: args as Record<string, unknown> };
  });
}
function toResponsesInput(messages: ProviderChatMessage[]): Array<Record<string, unknown>> {
  return messages.flatMap<Record<string, unknown>>((message) => {
    if (message.role === 'tool') return [{ type: 'function_call_output', call_id: message.tool_call_id, output: message.content }];
    if (message.role === 'assistant' && message.tool_calls?.length) return [
      ...(message.content ? [{ role: 'assistant', content: message.content }] : []),
      ...message.tool_calls.map((call) => ({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments })),
    ];
    return [{ role: message.role === 'system' ? 'developer' : message.role, content: message.content }];
  });
}

function parseProviderToolCalls(value: unknown, allowedTools: ProviderToolDefinition[] | undefined): ProviderToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) throw new Error('Provider returned an invalid tool-call list.');
  const allowed = new Set((allowedTools ?? []).map((tool) => tool.function.name));
  if (value.length > 0 && allowed.size === 0) throw new Error('Provider returned tool calls that were not declared for this request.');
  const callIds = new Set<string>();
  return value.map((candidate) => {
    if (!candidate || typeof candidate !== 'object') throw new Error('Provider returned a malformed tool call.');
    const call = candidate as Record<string, unknown>;
    const fn = call.function && typeof call.function === 'object' ? call.function as Record<string, unknown> : {};
    if (typeof call.id !== 'string' || !call.id.trim() || call.id.length > 200
        || (call.type !== undefined && call.type !== 'function')
        || typeof fn.name !== 'string' || !allowed.has(fn.name)
        || typeof fn.arguments !== 'string' || fn.arguments.length > 32_000) {
      throw new Error('Provider returned a tool call outside the declared tool allowlist.');
    }
    if (callIds.has(call.id)) throw new Error('Provider returned duplicate tool-call identities.');
    callIds.add(call.id);
    const safeArguments = sanitizeProviderPrompt(fn.arguments);
    let args: unknown;
    try { args = JSON.parse(safeArguments); } catch { throw new Error('Provider returned malformed tool arguments.'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Provider tool arguments must be a JSON object.');
    return { id: call.id, name: fn.name, args: args as Record<string, unknown> };
  });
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
  if ((body.prompt !== undefined) === (body.messages !== undefined)) {
    throw new Error('Provider invocation requires exactly one of prompt or chat messages.');
  }
  if (body.messages && body.systemPrompt) throw new Error('Use a system message in chat history instead of a separate systemPrompt.');
  if (body.maxOutputTokens !== undefined && (!Number.isInteger(body.maxOutputTokens) || body.maxOutputTokens < 1 || body.maxOutputTokens > 128_000)) {
    throw new Error('Provider maxOutputTokens must be an integer between 1 and 128000.');
  }
  const safePrompt = body.prompt === undefined ? undefined : sanitizeProviderPrompt(body.prompt);
  const safeSystemPrompt = body.systemPrompt?.trim() ? sanitizeProviderPrompt(body.systemPrompt) : undefined;
  const safeMessages = body.messages ? sanitizeChatMessages(body.messages) : undefined;
  let requestedHostedTools: OpenAIHostedTool[] = [];
  if (body.hostedTools !== undefined) {
    if (!Array.isArray(body.hostedTools) || body.hostedTools.length < 1 || body.hostedTools.length > 1
        || body.hostedTools.some((tool) => tool !== 'web_search') || new Set(body.hostedTools).size !== body.hostedTools.length) {
      throw new Error('OpenAI hosted tool request is invalid or exceeds the bounded capability limit.');
    }
    if (body.providerId !== 'openai' || body.model !== 'gpt-6.3-astra') {
      throw new Error('OpenAI hosted tools are supported only by the GPT-6.3 Astra Responses API adapter.');
    }
    const configuredHostedTools = (process.env.OPENAI_HOSTED_TOOLS_ALLOWLIST ?? '').split(',').map((tool) => tool.trim()).filter(Boolean);
    if (configuredHostedTools.some((tool) => tool !== 'web_search') || !configuredHostedTools.includes('web_search')) {
      throw new Error('OpenAI hosted tool is not enabled by the server-side capability allowlist.');
    }
    requestedHostedTools = body.hostedTools;
  }
  if (body.tools && (body.tools.length < 1 || body.tools.length > 8
      || new Set(body.tools.map((tool) => tool.function.name)).size !== body.tools.length
      || body.tools.some((tool) => tool.type !== 'function'
        || !/^[A-Za-z0-9_-]{1,64}$/.test(tool.function.name)
        || typeof tool.function.description !== 'string' || !tool.function.description.trim()
        || tool.function.description.length > 2000
        || !tool.function.parameters || typeof tool.function.parameters !== 'object' || Array.isArray(tool.function.parameters)))) {
    throw new Error('Provider tool definitions are invalid or exceed the bounded tool limit.');
  }
  if ((body.tools || requestedHostedTools.length) && body.responseFormat === 'json_object') throw new Error('Tool calling and JSON response mode cannot be combined.');
  if (body.temperature !== undefined && (!Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2)) {
    throw new Error('Provider temperature must be a finite value between 0 and 2.');
  }
  const capabilities = getProviderAdapterCapabilities(body.providerId, body.model);
  if (safeMessages && !capabilities.chatMessages) {
    throw new Error('Chat-message history is not supported by the selected provider adapter.');
  }
  if (body.tools?.length && !capabilities.functionTools) {
    throw new Error('Function tools are not supported by the selected provider adapter.');
  }
  if (body.responseFormat === 'json_object' && !capabilities.structuredJson) {
    throw new Error('Structured JSON response mode is not supported by the selected provider adapter.');
  }
  if (requestedHostedTools.length && !capabilities.hostedWebSearch) {
    throw new Error('Hosted web search is not supported by the selected provider adapter.');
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
    url = new URL('messages', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    headers['anthropic-version'] = '2023-06-01';
    if (runtime.credential) headers['x-api-key'] = runtime.credential;
    const conversation = safeMessages ? toAnthropicMessages(safeMessages) : {
      ...(safeSystemPrompt ? { system: safeSystemPrompt } : {}),
      messages: [{ role: 'user', content: safePrompt }],
    };
    payload = {
      model: runtime.model,
      max_tokens: body.maxOutputTokens ?? 8192,
      ...(conversation.system ? { system: conversation.system } : {}),
      messages: conversation.messages,
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
      ...(body.tools?.length ? { tools: body.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters })), tool_choice: { type: 'auto' } } : {}),
    };
  } else if (body.providerId === 'openai' && runtime.model === 'gpt-6.3-astra') {
    url = new URL('responses', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    if (runtime.credential) headers.authorization = 'Bearer ' + runtime.credential;
    const messages = safeMessages ?? [
      ...(safeSystemPrompt ? [{ role: 'system' as const, content: safeSystemPrompt }] : []),
      { role: 'user' as const, content: safePrompt! },
    ];
    payload = {
      model: runtime.model, input: toResponsesInput(messages), store: false,
      ...(body.responseFormat === 'json_object' ? { text: { format: { type: 'json_object' } } } : {}),
      ...((body.tools?.length || requestedHostedTools.length) ? {
        tools: [
          ...(body.tools ?? []).map((tool) => ({ type: 'function', name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters })),
          ...(requestedHostedTools.includes('web_search') ? [{ type: 'web_search' }] : []),
        ],
        tool_choice: 'auto',
      } : {}),
    };
  } else {
    url = new URL('chat/completions', runtime.endpoint.endsWith('/') ? runtime.endpoint : runtime.endpoint + '/');
    if (runtime.credential) headers.authorization = 'Bearer ' + runtime.credential;
    payload = {
      model: runtime.model,
      messages: safeMessages ?? [
        ...(safeSystemPrompt ? [{ role: 'system', content: safeSystemPrompt }] : []),
        { role: 'user', content: safePrompt! },
      ],
      ...(body.providerId === 'orca' ? { max_tokens: 4096 } : {}),
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
      ...(body.responseFormat === 'json_object' ? { response_format: { type: 'json_object' } } : {}),
      ...(body.tools ? { tools: body.tools, tool_choice: 'auto' } : {}),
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
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string; annotations?: Array<{ type?: string; url?: string; title?: string; start_index?: number; end_index?: number }> }>; call_id?: string; name?: string; arguments?: string }>;
    output_text?: string; status?: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };
  };
  const choiceMessage = result.choices?.[0]?.message;
  const isResponses = body.providerId === 'openai' && runtime.model === 'gpt-6.3-astra';
  if (isResponses && result.status !== 'completed') throw new Error('OpenAI Responses API did not complete the requested inference.');
  const toolCalls = isResponses ? parseResponsesToolCalls(result.output, body.tools)
    : runtime.adapter === 'anthropic-messages' ? parseAnthropicToolCalls(result.content, body.tools)
      : parseProviderToolCalls(choiceMessage?.tool_calls, body.tools);
  const responsesText = isResponses ? result.output?.filter((item) => item.type === 'message').flatMap((item) => item.content ?? []).filter((item) => item.type === 'output_text').map((item) => item.text ?? '').join('') : undefined;
  const text = isResponses ? (result.output_text ?? responsesText) : runtime.adapter === 'anthropic-messages'
    ? result.content?.filter((item) => item.type === 'text').map((item) => item.text ?? '').join('')
    : choiceMessage?.content;
  if ((typeof text !== 'string' || !text.trim()) && toolCalls.length === 0) {
    throw new Error('Provider returned neither assistant text nor a declared tool call.');
  }
  if (body.responseFormat === 'json_object') {
    try { JSON.parse(text as string); } catch { throw new Error('Provider did not return valid JSON.'); }
  }
  const citations = isResponses ? (result.output ?? []).flatMap((item) => (item.content ?? []).flatMap((part) =>
    (part.annotations ?? []).flatMap((annotation) => {
      if (annotation.type !== 'url_citation' || typeof annotation.url !== 'string') return [];
      let parsedUrl: URL;
      try { parsedUrl = new URL(annotation.url); } catch { return []; }
      if (parsedUrl.protocol !== 'https:') return [];
      return [{
        url: parsedUrl.toString(),
        ...(typeof annotation.title === 'string' && annotation.title.length <= 300 ? { title: annotation.title } : {}),
        ...(typeof annotation.start_index === 'number' && Number.isInteger(annotation.start_index) && annotation.start_index >= 0 ? { startIndex: annotation.start_index } : {}),
        ...(typeof annotation.end_index === 'number' && Number.isInteger(annotation.end_index) && annotation.end_index >= 0 ? { endIndex: annotation.end_index } : {}),
      }];
    }))) : [];
  const uniqueCitations = [...new Map(citations.map((citation) => [citation.url, citation])).values()];
  const inputTokens = result.usage?.prompt_tokens ?? result.usage?.input_tokens;
  const outputTokens = result.usage?.completion_tokens ?? result.usage?.output_tokens;
  return {
    response: typeof text === 'string' ? text : '',
    ...(toolCalls.length ? { toolCalls } : {}),
    ...(uniqueCitations.length ? { citations: uniqueCitations } : {}),
    usage: result.usage ? {
      inputTokens: typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens >= 0 ? Math.floor(inputTokens) : null,
      outputTokens: typeof outputTokens === 'number' && Number.isFinite(outputTokens) && outputTokens >= 0 ? Math.floor(outputTokens) : null,
    } : null,
  };
}
