import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeConfiguredProvider } from './providerInvocation.js';

describe('API-owned provider invocation adapter', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('invokes an allowlisted OpenRouter model using only the server-held credential', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'server-only-openrouter-secret');
    vi.stubEnv('OPENROUTER_MODEL_ALLOWLIST', '~openai/gpt-latest');
    let outbound: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = {
        url: String(url),
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)) as Record<string, unknown>,
      };
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'governed OpenRouter response' } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const result = await invokeConfiguredProvider({
      providerId: 'openrouter',
      model: '~openai/gpt-latest',
      prompt: 'safe test prompt',
    }, AbortSignal.timeout(5_000));

    expect(result).toEqual({
      response: 'governed OpenRouter response',
      usage: { inputTokens: 11, outputTokens: 7 },
    });
    expect(outbound?.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(outbound?.headers.authorization).toBe('Bearer server-only-openrouter-secret');
    expect(outbound?.body.model).toBe('~openai/gpt-latest');
    expect(JSON.stringify(result)).not.toContain('server-only-openrouter-secret');
  });


  it('routes GPT-6.3 Astra through Responses API and validates function calls', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-responses-test-key');
    let outbound: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(JSON.stringify({
        id: 'resp_test', status: 'completed',
        output: [{ type: 'function_call', call_id: 'call_lookup_1', name: 'lookup_docs', arguments: '{"query":"safe topic"}' }],
        usage: { input_tokens: 19, output_tokens: 5 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const tools = [{
      type: 'function' as const,
      function: { name: 'lookup_docs', description: 'Read-only docs lookup.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } },
    }];
    const result = await invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-6.3-astra', systemPrompt: 'Follow RyanAI governance.',
      prompt: 'Find the deployment contract.', tools,
    }, AbortSignal.timeout(5_000));
    expect(outbound?.url).toBe('https://api.openai.com/v1/responses');
    expect(outbound?.headers.authorization).toBe('Bearer openai-responses-test-key');
    expect(outbound?.body.store).toBe(false);
    expect(outbound?.body.input).toEqual([
      { role: 'developer', content: 'Follow RyanAI governance.' },
      { role: 'user', content: 'Find the deployment contract.' },
    ]);
    expect(outbound?.body.tools).toEqual([{
      type: 'function', name: 'lookup_docs', description: 'Read-only docs lookup.',
      parameters: tools[0].function.parameters,
    }]);
    expect(result).toEqual({
      response: '', toolCalls: [{ id: 'call_lookup_1', name: 'lookup_docs', args: { query: 'safe topic' } }],
      usage: { inputTokens: 19, outputTokens: 5 },
    });
    expect(JSON.stringify(result)).not.toContain('openai-responses-test-key');
  });

  it('enables only allowlisted Astra web search and returns validated HTTPS citations', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-web-search-test-key');
    vi.stubEnv('OPENAI_HOSTED_TOOLS_ALLOWLIST', 'web_search');
    let outbound: { url: string; body: Record<string, unknown> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(JSON.stringify({
        id: 'resp_web_search', status: 'completed', output_text: 'Found two useful sources.',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Found two useful sources.', annotations: [
          { type: 'url_citation', url: 'https://docs.example.org/guide', title: 'Official guide', start_index: 10, end_index: 20 },
          { type: 'url_citation', url: 'javascript:alert(1)', title: 'Unsafe link' },
        ] }] }],
        usage: { input_tokens: 30, output_tokens: 12 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const result = await invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Research the documented integration.',
      hostedTools: ['web_search'],
    }, AbortSignal.timeout(5_000));
    expect(outbound?.url).toBe('https://api.openai.com/v1/responses');
    expect(outbound?.body.tools).toEqual([{ type: 'web_search' }]);
    expect(outbound?.body.store).toBe(false);
    expect(result.response).toBe('Found two useful sources.');
    expect(result.citations).toEqual([{
      url: 'https://docs.example.org/guide', title: 'Official guide', startIndex: 10, endIndex: 20,
    }]);
  });

  it('fails closed when Astra hosted web search is not explicitly allowlisted', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-web-search-test-key');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    await expect(invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Research this.',
      hostedTools: ['web_search'],
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/not enabled by the server-side capability allowlist/);
    expect(outbound).not.toHaveBeenCalled();
  });

  it('maps prior function calls and outputs into Responses API input items', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-responses-test-key');
    let outbound: Record<string, unknown> | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        id: 'resp_final', status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Documentation checked.' }] }],
        output_text: 'Documentation checked.',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const result = await invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-6.3-astra',
      messages: [
        { role: 'assistant', content: '', tool_calls: [{ id: 'call_lookup_1', type: 'function', function: { name: 'lookup_docs', arguments: '{"query":"contract"}' } }] },
        { role: 'tool', tool_call_id: 'call_lookup_1', name: 'lookup_docs', content: 'Found approved contract.' },
      ],
      tools: [{ type: 'function' as const, function: { name: 'lookup_docs', description: 'Read-only docs lookup.', parameters: { type: 'object' } } }],
    }, AbortSignal.timeout(5_000));
    expect(outbound?.input).toEqual([
      { type: 'function_call', call_id: 'call_lookup_1', name: 'lookup_docs', arguments: '{"query":"contract"}' },
      { type: 'function_call_output', call_id: 'call_lookup_1', output: 'Found approved contract.' },
    ]);
    expect(result.response).toBe('Documentation checked.');
  });

  it('rejects incomplete Responses API results instead of reporting success', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-responses-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      id: 'resp_incomplete', status: 'incomplete', output: [],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Run a bounded reasoning task.',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/did not complete/);
  });

  it('preserves the system role separately from user content for OpenAI-compatible providers', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-test-key');
    let outbound: { messages: Array<{ role: string; content: string }> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const payload = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: string }> };
      outbound = payload;
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'system role preserved' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    await invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-4o-mini',
      systemPrompt: 'You are the RyanAI Logic brain.',
      prompt: 'Analyze this request.',
    }, AbortSignal.timeout(5_000));
    expect(outbound?.messages).toEqual([
      { role: 'system', content: 'You are the RyanAI Logic brain.' },
      { role: 'user', content: 'Analyze this request.' },
    ]);
  });

  it('preserves the canonical brain temperature in the provider request', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-test-key');
    let outbound: Record<string, unknown> | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'temperature preserved' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    await invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-4o-mini', prompt: 'safe prompt', temperature: 0.2,
    }, AbortSignal.timeout(5_000));
    expect(outbound?.temperature).toBe(0.2);
  });

  it('rejects invalid temperatures before any provider network request', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(invokeConfiguredProvider({
      providerId: 'openai', model: 'gpt-4o-mini', prompt: 'safe prompt', temperature: 3,
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/temperature/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed for missing credentials and unallowlisted models before fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: 'hello',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/unconfigured/);
    vi.stubEnv('OPENROUTER_API_KEY', 'server-only-openrouter-secret');
    vi.stubEnv('OPENROUTER_MODEL_ALLOWLIST', '~anthropic/claude-sonnet-latest');
    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: 'hello',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/not allowlisted/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns only declared, sanitized tool calls for the LangGraph tool node', async () => {
    vi.stubEnv('NVIDIA_API_KEY', 'nvidia-test-key');
    vi.stubEnv('NVIDIA_MODEL_ALLOWLIST', 'nvidia/nemotron-3-ultra-550b-a55b');
    let outbound: Record<string, unknown> | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{
          id: 'call-diagnostics-1', type: 'function',
          function: { name: 'query_stackoverflow_agents', arguments: '{"query":"person@example.com"}' },
        }] } }],
        usage: { prompt_tokens: 8, completion_tokens: 3 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const tools = [{
      type: 'function' as const,
      function: { name: 'query_stackoverflow_agents', description: 'Search technical documentation.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } },
    }];
    const result = await invokeConfiguredProvider({
      providerId: 'nvidia',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      messages: [{ role: 'system', content: 'Use only supplied read-only tools.' }, { role: 'user', content: 'Search this topic.' }],
      tools,
      temperature: 0.2,
    }, AbortSignal.timeout(5_000));
    expect(result.response).toBe('');
    expect(result.toolCalls).toEqual([{ id: 'call-diagnostics-1', name: 'query_stackoverflow_agents', args: { query: '[REDACTED_EMAIL]' } }]);
    expect(outbound?.tools).toEqual(tools);
    expect(outbound?.tool_choice).toBe('auto');
    expect(outbound?.temperature).toBe(0.2);
  });

  it('rejects duplicate provider tool-call identities before the graph can execute them', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'server-only-openrouter-secret');
    vi.stubEnv('OPENROUTER_MODEL_ALLOWLIST', '~openai/gpt-latest');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [
        { id: 'call-duplicate', type: 'function', function: { name: 'query_stackoverflow_agents', arguments: '{"query":"first"}' } },
        { id: 'call-duplicate', type: 'function', function: { name: 'query_stackoverflow_agents', arguments: '{"query":"second"}' } },
      ] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const tools = [{
      type: 'function' as const,
      function: { name: 'query_stackoverflow_agents', description: 'Read-only search.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    }];
    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: 'hello', tools,
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/duplicate tool-call identities/);
  });

  it('rejects tool calls that are not in the request allowlist', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'server-only-openrouter-secret');
    vi.stubEnv('OPENROUTER_MODEL_ALLOWLIST', '~openai/gpt-latest');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{
        id: 'call-unlisted', type: 'function',
        function: { name: 'execute_shell_command', arguments: '{"command":"whoami"}' },
      }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const tools = [{
      type: 'function' as const,
      function: { name: 'query_stackoverflow_agents', description: 'Read-only search.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    }];
    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: 'hello', tools,
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/tool call outside the declared tool allowlist/);
  });
  it('refreshes an expired GigaChat token once and reuses the refreshed token until expiry', async () => {
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-refresh-test-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat-2-Max');
    let oauthCalls = 0;
    let chatCalls = 0;
    const usedBearerTokens: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target === 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth') {
        oauthCalls += 1;
        return new Response(JSON.stringify({
          access_token: 'refresh-token-' + oauthCalls,
          expires_at: Date.now() + 1_800_000,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      chatCalls += 1;
      usedBearerTokens.push((init?.headers as Record<string, string>).authorization);
      if (chatCalls === 1) return new Response('unauthorized', { status: 401 });
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'refreshed response' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const request = {
      providerId: 'gigachat' as const,
      model: 'GigaChat-2-Max',
      prompt: 'safe refresh test',
    };
    const first = await invokeConfiguredProvider(request, AbortSignal.timeout(5_000));
    const second = await invokeConfiguredProvider(request, AbortSignal.timeout(5_000));

    expect(first.response).toBe('refreshed response');
    expect(second.response).toBe('refreshed response');
    expect(oauthCalls).toBe(2);
    expect(chatCalls).toBe(3);
    expect(usedBearerTokens).toEqual([
      'Bearer refresh-token-1',
      'Bearer refresh-token-2',
      'Bearer refresh-token-2',
    ]);
  });

  it('exchanges the GigaChat authorization key for a scoped OAuth token before inference', async () => {
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'server-only-gigachat-auth-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat-2-Max');
    vi.stubEnv('GIGACHAT_SCOPE', 'GIGACHAT_API_PERS');
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init: init ?? {} });
      if (target === 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth') {
        return new Response(JSON.stringify({ access_token: 'short-lived-gigachat-access-token', expires_at: Date.now() + 1_800_000 }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'GigaChat response' } }],
        usage: { prompt_tokens: 9, completion_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const result = await invokeConfiguredProvider({
      providerId: 'gigachat', model: 'GigaChat-2-Max', prompt: 'safe test prompt person@example.com',
    }, AbortSignal.timeout(5_000));

    expect(result).toEqual({ response: 'GigaChat response', usage: { inputTokens: 9, outputTokens: 4 } });
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://ngw.devices.sberbank.ru:9443/api/v2/oauth');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Basic server-only-gigachat-auth-key');
    expect((calls[0].init.headers as Record<string, string>).RqUID).toMatch(/^[0-9a-f-]{36}$/i);
    expect(String(calls[0].init.body)).toContain('scope=GIGACHAT_API_PERS');
    expect(calls[1].url).toBe('https://api.giga.chat/v1/chat/completions');
    const gigaChatPayload = JSON.parse(String(calls[1].init.body)) as { messages: Array<{ content: string }> };
    expect(gigaChatPayload.messages[0].content).toContain('[REDACTED_EMAIL]');
    expect(gigaChatPayload.messages[0].content).not.toContain('person@example.com');
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe('Bearer short-lived-gigachat-access-token');
    expect(JSON.stringify(result)).not.toContain('gigachat');
    expect((calls[1].init.headers as Record<string, string>).authorization).not.toContain('server-only-gigachat-auth-key');
  });


  it.each([
    ['openai', 'OPENAI_API_KEY', 'OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini'],
    ['nvidia', 'NVIDIA_API_KEY', 'NVIDIA_MODEL_ALLOWLIST', 'nvidia/nemotron-3-ultra-550b-a55b'],
    ['qwen', 'QWEN_API_KEY', 'QWEN_MODEL_ALLOWLIST', 'Qwen/Qwen3-235B-A22B-Instruct-2507-tput'],
  ] as const)('redacts credentials and direct identifiers before %s receives the prompt', async (providerId, credentialEnv, modelEnv, model) => {
    vi.stubEnv(credentialEnv, 'provider-test-credential-value');
    vi.stubEnv(modelEnv, model);
    let outboundBody = '';
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outboundBody = String(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'sanitized' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    await invokeConfiguredProvider({
      providerId,
      model,
      prompt: [
        'Please review this record.',
        'email: person@example.com',
        'phone: +27 82 123 4567',
        'idNumber: 8001015009087',
        'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.signature',
        'database: postgres://analyst:supersecret@db.example.test:5432/app',
        'api_key=sk-abcdefghijklmnopqrstuvwxyz123456',
        'github_pat_abcdefghijklmnopqrstuvwxyz1234567890',
        '"fullName": "Ada Lovelace"',
      ].join(' '),
    }, AbortSignal.timeout(5_000));

    expect(outboundBody).toContain('[REDACTED_EMAIL]');
    expect(outboundBody).toContain('[REDACTED_PHONE]');
    expect(outboundBody).toContain('[REDACTED_ID_NUMBER]');
    expect(outboundBody).toContain('[REDACTED_TOKEN]');
    expect(outboundBody).toContain('[REDACTED_CONNECTION_STRING]');
    expect(outboundBody).toContain('[REDACTED_CREDENTIAL]');
    expect(outboundBody).toContain('[REDACTED_SECRET]');
    expect(outboundBody).toContain('[REDACTED_IDENTIFIER]');
    expect(outboundBody).not.toContain('person@example.com');
    expect(outboundBody).not.toContain('8001015009087');
    expect(outboundBody).not.toContain('supersecret');
    expect(outboundBody).not.toContain('Ada Lovelace');
  });

  it('blocks invalid prompt content before any provider network request', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'server-only-openrouter-secret');
    vi.stubEnv('OPENROUTER_MODEL_ALLOWLIST', '~openai/gpt-latest');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: '   ',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/privacy boundary rejected/);
    await expect(invokeConfiguredProvider({
      providerId: 'openrouter', model: '~openai/gpt-latest', prompt: 'bad\u0000payload',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/privacy boundary rejected/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enforces adapter capability declarations before any provider or OAuth dispatch', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-test-model');
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-test-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat-2-Max');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);


    await expect(invokeConfiguredProvider({
      providerId: 'gigachat', model: 'GigaChat-2-Max', prompt: 'hello',
      tools: [{ type: 'function', function: {
        name: 'lookup', description: 'Read-only lookup.',
        parameters: { type: 'object' },
      } }],
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/function tools are not supported/i);

    await expect(invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-test-model', prompt: 'return json',
      responseFormat: 'json_object',
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/structured json response mode is not supported/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });


  it('uses the native Anthropic Messages API with the selected model and bounded output budget', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-fable-5-2');
    let outbound: Record<string, unknown> | undefined;
    let requestHeaders: Headers | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
      requestHeaders = new Headers(init.headers);
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Frontier reasoning response.' }],
        usage: { input_tokens: 123, output_tokens: 45 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const result = await invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-fable-5-2',
      systemPrompt: 'You are RyanAI Logic.', prompt: 'Analyze the bounded task.',
      maxOutputTokens: 16_000,
    }, AbortSignal.timeout(5_000));
    expect(requestHeaders?.get('x-api-key')).toBe('anthropic-test-key');
    expect(requestHeaders?.get('anthropic-version')).toBe('2023-06-01');
    expect(outbound).toMatchObject({
      model: 'claude-fable-5-2', max_tokens: 16_000,
      system: 'You are RyanAI Logic.',
      messages: [{ role: 'user', content: 'Analyze the bounded task.' }],
    });
    expect(result).toMatchObject({
      response: 'Frontier reasoning response.',
      usage: { inputTokens: 123, outputTokens: 45 },
    });
  });

  it('rejects an out-of-range Anthropic output budget before provider network access', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-fable-5-2');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-fable-5-2',
      prompt: 'bounded task', maxOutputTokens: 128_001,
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/maxOutputTokens/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps Anthropic conversation history and declared function tools to native Messages API blocks', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    let outbound: Record<string, unknown> | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        content: [
          { type: 'text', text: 'I will look that up.' },
          { type: 'tool_use', id: 'toolu_123', name: 'lookup_record', input: { recordId: 'abc-123' } },
        ],
        stop_reason: 'tool_use', usage: { input_tokens: 31, output_tokens: 12 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const result = await invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-opus-5-6',
      messages: [
        { role: 'system', content: 'You are RyanAI Jarvis.' },
        { role: 'user', content: 'Find record abc-123.' },
        { role: 'assistant', content: 'Checking the record.', tool_calls: [{ id: 'prior_tool', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"abc-123"}' } }] },
        { role: 'tool', tool_call_id: 'prior_tool', content: 'Prior lookup completed.' },
        { role: 'user', content: 'Now summarize the record.' },
      ],
      tools: [{ type: 'function', function: {
        name: 'lookup_record', description: 'Read-only record lookup.',
        parameters: { type: 'object', properties: { recordId: { type: 'string' } }, required: ['recordId'] },
      } }],
    }, AbortSignal.timeout(5_000));
    expect(outbound).toMatchObject({
      model: 'claude-opus-5-6', system: 'You are RyanAI Jarvis.',
      messages: [
        { role: 'user', content: 'Find record abc-123.' },
        { role: 'assistant', content: [
          { type: 'text', text: 'Checking the record.' },
          { type: 'tool_use', id: 'prior_tool', name: 'lookup_record', input: { recordId: 'abc-123' } },
        ] },
        { role: 'user', content: [
          { type: 'tool_result', tool_use_id: 'prior_tool', content: 'Prior lookup completed.' },
          { type: 'text', text: 'Now summarize the record.' },
        ] },
        { role: 'assistant', content: [{ type: 'text', text: 'Checking the record.' }, { type: 'tool_use', id: 'prior_tool', name: 'lookup_record', input: { recordId: 'abc-123' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'prior_tool', content: 'Prior lookup completed.' }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'prior_tool', content: 'Prior lookup completed.' }, { type: 'text', text: 'Now summarize the record.' }] },
      ],
      tools: [{ name: 'lookup_record', description: 'Read-only record lookup.', input_schema: { type: 'object', properties: { recordId: { type: 'string' } }, required: ['recordId'] } }],
      tool_choice: { type: 'auto' },
    });
    expect(result).toMatchObject({
      response: 'I will look that up.',
      toolCalls: [{ id: 'toolu_123', name: 'lookup_record', args: { recordId: 'abc-123' } }],
      usage: { inputTokens: 31, outputTokens: 12 },
    });
  });

  it('merges adjacent same-role Anthropic turns and rejects orphaned tool results', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    const fetchMock = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }> };
      expect(body.messages.map((message) => message.role)).toEqual(['user']);
      expect(body.messages[0].content).toEqual([{ type: 'text', text: 'First user turn.' }, { type: 'text', text: 'Additional user context.' }]);
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await invokeConfiguredProvider({ providerId: 'anthropic', model: 'claude-opus-5-6', messages: [
      { role: 'user', content: 'First user turn.' },
      { role: 'user', content: 'Additional user context.' },
    ] }, AbortSignal.timeout(5_000));
    await expect(invokeConfiguredProvider({ providerId: 'anthropic', model: 'claude-opus-5-6', messages: [
      { role: 'user', content: 'Find something.' },
      { role: 'tool', tool_call_id: 'missing-call', content: 'Unmatched result.' },
    ] }, AbortSignal.timeout(5_000))).rejects.toThrow(/does not match a preceding assistant tool-use/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('keeps multiple tool outputs together in Anthropic chat history', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    let outbound: Record<string, unknown> | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      outbound = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Both lookups completed.' }],
        usage: { input_tokens: 2, output_tokens: 2 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    await invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-opus-5-6',
      messages: [
        { role: 'user', content: 'Look up both records.' },
        { role: 'assistant', content: '', tool_calls: [
          { id: 'lookup_one', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"one"}' } },
          { id: 'lookup_two', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"two"}' } },
        ] },
        { role: 'tool', tool_call_id: 'lookup_one', content: 'First record.' },
        { role: 'tool', tool_call_id: 'lookup_two', content: 'Second record.' },
        { role: 'user', content: 'Summarize both.' },
      ],
      tools: [{ type: 'function', function: {
        name: 'lookup_record', description: 'Read-only record lookup.',
        parameters: { type: 'object', properties: { recordId: { type: 'string' } }, required: ['recordId'] },
      } }],
    }, AbortSignal.timeout(5_000));
    const messages = outbound?.messages as Array<{ role: string; content: unknown }>;
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 'lookup_one', content: 'First record.' },
      { type: 'tool_result', tool_use_id: 'lookup_two', content: 'Second record.' },
      { type: 'text', text: 'Summarize both.' },
    ]);
  });

  it('rejects incomplete Anthropic tool-result batches before provider dispatch', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-opus-5-6',
      messages: [
        { role: 'user', content: 'Run both lookups.' },
        { role: 'assistant', content: '', tool_calls: [
          { id: 'lookup_one', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"one"}' } },
          { id: 'lookup_two', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"two"}' } },
        ] },
        { role: 'tool', tool_call_id: 'lookup_one', content: 'First record.' },
        { role: 'user', content: 'Summarize both.' },
      ],
      tools: [{ type: 'function', function: {
        name: 'lookup_record', description: 'Read-only record lookup.', parameters: { type: 'object' },
      } }],
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/missing one or more tool results/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects duplicate tool identities in Anthropic conversation history before dispatch', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-opus-5-6',
      messages: [
        { role: 'user', content: 'Look up two records.' },
        { role: 'assistant', content: '', tool_calls: [
          { id: 'duplicate_id', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"one"}' } },
          { id: 'duplicate_id', type: 'function', function: { name: 'lookup_record', arguments: '{"recordId":"two"}' } },
        ] },
        { role: 'tool', tool_call_id: 'duplicate_id', content: 'Lookup result.' },
      ],
      tools: [{ type: 'function', function: {
        name: 'lookup_record', description: 'Read-only record lookup.',
        parameters: { type: 'object', properties: { recordId: { type: 'string' } }, required: ['recordId'] },
      } }],
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/duplicate tool-call identities/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects Anthropic tool calls outside the declared request allowlist', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test-key');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-opus-5-6');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      content: [{ type: 'tool_use', id: 'toolu_bad', name: 'delete_everything', input: {} }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(invokeConfiguredProvider({
      providerId: 'anthropic', model: 'claude-opus-5-6', prompt: 'run tool',
      tools: [{ type: 'function', function: { name: 'safe_lookup', description: 'Read only.', parameters: { type: 'object' } } }],
    }, AbortSignal.timeout(5_000))).rejects.toThrow(/outside the declared tool allowlist/i);
  });

});