import test from 'node:test';
import assert from 'node:assert/strict';
import { routeReasoning, SUPPORTED_REASONING_PROVIDERS } from './provider-router.js';

const env = {
  RYANAI_API_BASE_URL: 'http://api:3000',
  RYANAI_MCP_SERVICE_TOKEN: 'service-token-for-tests-with-at-least-32-bytes',
};
const delegatedToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + Buffer.from(JSON.stringify({ sub: 'verified-user' })).toString('base64url') + '.test-signature';
const fetchOk = async () => new Response(JSON.stringify({
  success: true, providerId: 'deepseek', model: 'deepseek-test-model',
  response: 'central response', usage: { inputTokens: 4, outputTokens: 7 },
}), { status: 200, headers: { 'content-type': 'application/json' } });

test('MCP exposes provider identities, not provider endpoints or credentials', () => {
  assert.deepEqual(SUPPORTED_REASONING_PROVIDERS, [
    'openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'orca', 'ezkielyna',
  ]);
});

test('MCP fails closed without delegated identity or service authentication', async () => {
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env: {}, fetch: async () => { throw new Error('fetch must not be called'); },
  }), /delegated identity is required/);
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env: {}, delegatedToken, fetch: async () => { throw new Error('fetch must not be called'); },
  }), /service authentication is not configured/);
});

test('all providers route through the API with delegated identity and no provider credential', async () => {
  let request;
  const requestController = new AbortController();
  const requestSignal = requestController.signal;
  const result = await routeReasoning('Hello from MCP', 'deepseek', 'deepseek-test-model', {
    env,
    delegatedToken,
    responseFormat: 'json_object',
    signal: requestSignal,
    fetch: async (url, init) => {
      request = { url: String(url), headers: init.headers, body: JSON.parse(init.body), signal: init.signal };
      return new Response(JSON.stringify({
        success: true, providerId: 'deepseek', model: 'deepseek-test-model',
        response: '{"ok":true}', usage: { inputTokens: 2, outputTokens: 3 },
      }), { status: 200 });
    },
  });
  assert.equal(request.url, 'http://api:3000/api/internal/mcp/reasoning');
  assert.equal(request.headers.authorization, 'Bearer ' + delegatedToken);
  assert.notEqual(request.signal, requestSignal);
  assert.equal(request.signal.aborted, false);
  requestController.abort();
  assert.equal(request.signal.aborted, true);
  assert.equal(request.headers['x-ryanai-service-token'], env.RYANAI_MCP_SERVICE_TOKEN);
  assert.deepEqual(request.body, {
    providerId: 'deepseek', model: 'deepseek-test-model',
    prompt: 'Hello from MCP', responseFormat: 'json_object',
  });
  assert.equal(result.mode, 'gateway');
  assert.equal(result.provider, 'deepseek');
  assert.equal(result.response, '{"ok":true}');
  assert.deepEqual(result.usage, { inputTokens: 2, outputTokens: 3 });
});

test('requires explicit provider and model selection and validates prompt bounds', async () => {
  const neverFetch = async () => { throw new Error('fetch must not be called'); };
  await assert.rejects(routeReasoning('hello', 'unknown', 'model', { env, delegatedToken, fetch: neverFetch }), /Unsupported provider/);
  await assert.rejects(routeReasoning('hello', 'openai', '', { env, delegatedToken, fetch: neverFetch }), /explicit allowlisted provider model/);
  await assert.rejects(routeReasoning(' ', 'openai', 'gpt-4o', { env, delegatedToken, fetch: neverFetch }), /Prompt must contain/);
});

test('remote API endpoint must use HTTPS', async () => {
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env: { ...env, RYANAI_API_BASE_URL: 'http://remote.example.test' },
    delegatedToken,
    fetch: async () => { throw new Error('fetch must not be called'); },
  }), /must use HTTPS/);
});

test('provider authorization and availability failures are safe and typed', async () => {
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env, delegatedToken, fetch: async () => new Response('{}', { status: 403 }),
  }), /Gen-X denied/);
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env, delegatedToken, fetch: async () => new Response('{}', { status: 503 }),
  }), /unavailable or rate limited/);
});

test('rejects a response whose provider/model does not match the request', async () => {
  await assert.rejects(routeReasoning('hello', 'openai', 'gpt-4o', {
    env, delegatedToken,
    fetch: async () => new Response(JSON.stringify({
      success: true, providerId: 'deepseek', model: 'other', response: 'unexpected',
    }), { status: 200 }),
  }), /invalid response/);
});

test('each supported provider selection is forwarded unchanged to the API gateway', async () => {
  for (const providerId of SUPPORTED_REASONING_PROVIDERS) {
    let request;
    const result = await routeReasoning('provider parity challenge', providerId, 'allowlisted-test-model', {
      env,
      delegatedToken,
      ...(providerId === 'orca' ? { securityResearchMode: true } : {}),
      fetch: async (url, init) => {
        request = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
        return new Response(JSON.stringify({
          success: true, providerId, model: 'allowlisted-test-model',
          response: 'verified response',
        }), { status: 200 });
      },
    });
    assert.equal(request.url, 'http://api:3000/api/internal/mcp/reasoning');
    assert.equal(request.body.providerId, providerId);
    assert.equal(request.headers.authorization, 'Bearer ' + delegatedToken);
    assert.equal(result.provider, providerId);
    assert.equal(result.response, 'verified response');
  }
});


test('OrcaCyber requires explicit research intent and forwards the dedicated mode header', async () => {
  await assert.rejects(routeReasoning('review this report', 'orca', 'orca/orcacyber-zero-1.5', {
    env, delegatedToken, fetch: async () => { throw new Error('fetch must not be called'); },
  }), /explicit securityResearchMode/);
  let headers;
  await routeReasoning('review this report', 'orca', 'orca/orcacyber-zero-1.5', {
    env, delegatedToken, securityResearchMode: true,
    fetch: async (_url, init) => {
      headers = init.headers;
      return new Response(JSON.stringify({
        success: true, providerId: 'orca', model: 'orca/orcacyber-zero-1.5', response: 'defensive review',
      }), { status: 200 });
    },
  });
  assert.equal(headers['x-ryanai-security-research-mode'], 'true');
});

test('Ezkielyna evaluation intent is explicit and never inferred by MCP', async () => {
  let headers;
  await routeReasoning('evaluation challenge', 'ezkielyna', 'glm-5.3', {
    env, delegatedToken, evaluationMode: true,
    fetch: async (_url, init) => {
      headers = init.headers;
      return new Response(JSON.stringify({
        success: true, providerId: 'ezkielyna', model: 'glm-5.3', response: 'evaluation response',
      }), { status: 200 });
    },
  });
  assert.equal(headers['x-ryanai-eval-mode'], 'true');
  await routeReasoning('ordinary challenge', 'ezkielyna', 'glm-5.3', {
    env, delegatedToken,
    fetch: async (_url, init) => {
      assert.equal(init.headers['x-ryanai-eval-mode'], undefined);
      return new Response(JSON.stringify({
        success: true, providerId: 'ezkielyna', model: 'glm-5.3', response: 'ordinary response',
      }), { status: 200 });
    },
  });
});

test('GigaChat evaluation intent is explicit and never inferred by MCP', async () => {
  let headers;
  await routeReasoning('evaluation challenge', 'gigachat', 'GigaChat', {
    env, delegatedToken, evaluationMode: true,
    fetch: async (_url, init) => {
      headers = init.headers;
      return new Response(JSON.stringify({
        success: true, providerId: 'gigachat', model: 'GigaChat', response: 'evaluation response',
      }), { status: 200 });
    },
  });
  assert.equal(headers['x-ryanai-eval-mode'], 'true');
  await routeReasoning('ordinary challenge', 'gigachat', 'GigaChat', {
    env, delegatedToken,
    fetch: async (_url, init) => {
      assert.equal(init.headers['x-ryanai-eval-mode'], undefined);
      return new Response(JSON.stringify({
        success: true, providerId: 'gigachat', model: 'GigaChat', response: 'ordinary response',
      }), { status: 200 });
    },
  });
});

test('aborting the MCP request cancels an in-flight provider gateway fetch', async () => {
  const controller = new AbortController();
  let downstreamSignal;
  const pending = routeReasoning('cancel me', 'deepseek', 'deepseek-test-model', {
    env, delegatedToken, signal: controller.signal,
    fetch: async (_url, init) => {
      downstreamSignal = init.signal;
      return new Promise((_resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        else init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  });
  assert.ok(downstreamSignal);
  assert.equal(downstreamSignal.aborted, false);
  controller.abort();
  await assert.rejects(pending, (error) => error?.name === 'AbortError');
  assert.equal(downstreamSignal.aborted, true);
});


test('requires separate delegated Gen-X authorization before Astra web search', async () => {
  const requests = [];
  const result = await routeReasoning('Research this topic', 'openai', 'gpt-6.3-astra', {
    env, delegatedToken, hostedTools: ['web_search'],
    fetch: async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(init.body) });
      if (String(url).endsWith('/api/internal/mcp/authorize')) {
        return new Response(JSON.stringify({ allowed: true, scope: 'openai_web_search', principalId: 'verified-user' }), { status: 200 });
      }
      return new Response(JSON.stringify({
        success: true, providerId: 'openai', model: 'gpt-6.3-astra',
        response: 'A sourced response.',
        citations: [{ url: 'https://docs.example.org/page', title: 'Official documentation' }],
      }), { status: 200 });
    },
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'http://api:3000/api/internal/mcp/authorize');
  assert.deepEqual(requests[0].body, { scope: 'openai_web_search' });
  assert.equal(requests[1].url, 'http://api:3000/api/internal/mcp/reasoning');
  assert.deepEqual(requests[1].body, {
    providerId: 'openai', model: 'gpt-6.3-astra',
    prompt: 'Research this topic', responseFormat: 'text', hostedTools: ['web_search'],
  });
  assert.deepEqual(result.citations, [{ url: 'https://docs.example.org/page', title: 'Official documentation' }]);
});

test('rejects Astra web search authorization for a different delegated principal', async () => {
  let reasoningCalled = false;
  await assert.rejects(routeReasoning('Research this topic', 'openai', 'gpt-6.3-astra', {
    env, delegatedToken, hostedTools: ['web_search'],
    fetch: async (url) => {
      if (String(url).endsWith('/api/internal/mcp/authorize')) {
        return new Response(JSON.stringify({ allowed: true, scope: 'openai_web_search', principalId: 'different-user' }), { status: 200 });
      }
      reasoningCalled = true;
      throw new Error('reasoning endpoint must not be called');
    },
  }), /for this identity/);
  assert.equal(reasoningCalled, false);
});

test('rejects a malformed delegated token before sending Astra web search to the reasoning gateway', async () => {
  let reasoningCalled = false;
  await assert.rejects(routeReasoning('Research this topic', 'openai', 'gpt-6.3-astra', {
    env, delegatedToken: 'malformed-token', hostedTools: ['web_search'],
    fetch: async (url) => {
      if (String(url).endsWith('/api/internal/mcp/authorize')) {
        return new Response(JSON.stringify({ allowed: true, scope: 'openai_web_search', principalId: 'verified-user' }), { status: 200 });
      }
      reasoningCalled = true;
      throw new Error('reasoning endpoint must not be called');
    },
  }), /cannot be bound to the hosted web-search authorization/);
  assert.equal(reasoningCalled, false);
});

test('does not send Astra web search to the reasoning gateway when separate Gen-X authorization fails', async () => {
  let reasoningCalled = false;
  await assert.rejects(routeReasoning('Research this topic', 'openai', 'gpt-6.3-astra', {
    env, delegatedToken, hostedTools: ['web_search'],
    fetch: async (url) => {
      if (String(url).endsWith('/api/internal/mcp/authorize')) return new Response('{}', { status: 403 });
      reasoningCalled = true;
      throw new Error('reasoning endpoint must not be called');
    },
  }), /denied the delegated OpenAI hosted web-search capability/);
  assert.equal(reasoningCalled, false);
});

test('rejects unsupported hosted tool requests before calling the API', async () => {
  await assert.rejects(routeReasoning('Research this topic', 'openai', 'gpt-6.3-astra', {
    env, delegatedToken, hostedTools: ['computer_use'],
    fetch: async () => { throw new Error('fetch must not be called'); },
  }), /only the supported web_search capability/);
  await assert.rejects(routeReasoning('Research this topic', 'openai', 'gpt-4o-mini', {
    env, delegatedToken, hostedTools: ['web_search'],
    fetch: async () => { throw new Error('fetch must not be called'); },
  }), /only for the OpenAI GPT-6.3 Astra model/);
});
