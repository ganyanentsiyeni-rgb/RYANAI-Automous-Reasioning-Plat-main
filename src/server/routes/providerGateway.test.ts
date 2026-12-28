import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueMcpDelegationToken } from '../security/mcpDelegation.js';
import { providerGatewayRoutes } from './providerGateway.js';

const serviceToken = 'provider-gateway-service-token-with-at-least-32-bytes';
const signingSecret = 'provider-gateway-signing-secret-with-at-least-32-bytes';

function delegatedToken(actorType: 'human' | 'agent' | 'service' = 'human', scopes: string[] = ['reasoning_request']) {
  return issueMcpDelegationToken({
    subject: 'verified-user',
    role: 'user',
    actorType,
    scopes,
    secret: signingSecret,
  }).token;
}

describe('governed provider gateway', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function makeApp() {
    const app = Fastify();
    await app.register(providerGatewayRoutes);
    await app.ready();
    return app;
  }

  function headers(token = delegatedToken()) {
    return {
      authorization: 'Bearer ' + token,
      'x-ryanai-service-token': serviceToken,
    };
  }

  it('requires MCP service authentication and a valid delegated identity', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    const app = await makeApp();
    const noService = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { authorization: 'Bearer ' + delegatedToken() },
      payload: { providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello' },
    });
    expect(noService.statusCode).toBe(401);
    const noDelegation = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { 'x-ryanai-service-token': serviceToken },
      payload: { providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello' },
    });
    expect(noDelegation.statusCode).toBe(401);
    await app.close();
  });

  it('dispatches OpenAI-compatible calls only after Gen-X and model allowlist checks', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini');
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'API gateway response' } }],
        usage: { prompt_tokens: 5, completion_tokens: 9 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true, providerId: 'openai', model: 'gpt-4o-mini',
      response: 'API gateway response',
      usage: { inputTokens: 5, outputTokens: 9 },
      policyDecision: 'ALLOW',
    });
    expect(outbound.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(outbound.headers.authorization).toBe('Bearer openai-provider-secret');
    expect(outbound.body.model).toBe('gpt-4o-mini');
    expect(response.body).not.toContain('openai-provider-secret');
    await app.close();
  });

  it('passes explicitly allowlisted Astra web search through Gen-X and returns source citations', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-6.3-astra');
    vi.stubEnv('OPENAI_HOSTED_TOOLS_ALLOWLIST', 'web_search');
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({
        id: 'resp_gateway_search', status: 'completed', output_text: 'Official source found.',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Official source found.', annotations: [
          { type: 'url_citation', url: 'https://docs.example.org/reference', title: 'Reference' },
        ] }] }],
        usage: { input_tokens: 8, output_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning', headers: headers(delegatedToken('human', ['reasoning_request', 'openai_web_search'])),
      payload: { providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Find the official reference.', hostedTools: ['web_search'] },
    });
    expect(response.statusCode).toBe(200);
    expect(outbound.url).toBe('https://api.openai.com/v1/responses');
    expect(outbound.body.tools).toEqual([{ type: 'web_search' }]);
    expect(response.json()).toMatchObject({
      success: true, providerId: 'openai', model: 'gpt-6.3-astra',
      response: 'Official source found.',
      citations: [{ url: 'https://docs.example.org/reference', title: 'Reference' }],
      policyDecision: 'ALLOW',
    });
    await app.close();
  });

  it('rejects hosted web search when the delegated token grants reasoning only', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning', headers: headers(),
      payload: { providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Search this.', hostedTools: ['web_search'] },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('does not grant OpenAI hosted web search');
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects hosted web search for an agent even when the token contains both scopes', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(delegatedToken('agent', ['reasoning_request', 'openai_web_search'])),
      payload: { providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Search this.', hostedTools: ['web_search'] },
    });
    expect(response.statusCode).toBe(403);
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects hosted web search when the server capability allowlist is unset', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-6.3-astra');
    vi.stubEnv('OPENAI_HOSTED_TOOLS_ALLOWLIST', '');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(delegatedToken('human', ['reasoning_request', 'openai_web_search'])),
      payload: { providerId: 'openai', model: 'gpt-6.3-astra', prompt: 'Find the official reference.', hostedTools: ['web_search'] },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('not enabled by the server-side capability allowlist');
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('uses the native Anthropic Messages contract and x-api-key header', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-provider-secret');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-test-model');
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Claude response' }],
        usage: { input_tokens: 4, output_tokens: 6 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'anthropic', model: 'claude-test-model', prompt: 'hello' },
    });
    expect(response.statusCode).toBe(200);
    expect(outbound.url).toBe('https://api.anthropic.com/v1/messages');
    expect(outbound.headers['x-api-key']).toBe('anthropic-provider-secret');
    expect(outbound.headers['anthropic-version']).toBe('2023-06-01');
    expect(outbound.body.model).toBe('claude-test-model');
    expect(response.json().response).toBe('Claude response');
    expect(response.body).not.toContain('anthropic-provider-secret');
    await app.close();
  });

  it('rejects missing credentials, unapproved models and unsupported JSON capability', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-provider-secret');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-test-model');
    const app = await makeApp();
    const missing = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'deepseek', model: 'DeepSeek-V4.1-Flash-1017', prompt: 'hello' },
    });
    expect(missing.statusCode).toBe(503);
    const unapproved = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'anthropic', model: 'claude-unlisted', prompt: 'hello' },
    });
    expect(unapproved.statusCode).toBe(400);
    const unsupported = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'anthropic', model: 'claude-test-model', prompt: 'hello', responseFormat: 'json_object' },
    });
    expect(unsupported.statusCode).toBe(400);
    await app.close();
  });

  it('does not let delegated agent or service identities inherit human reasoning permission', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini');
    const app = await makeApp();
    for (const actorType of ['agent', 'service'] as const) {
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: headers(delegatedToken(actorType)),
        payload: { providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toContain('Gen-X denied');
    }
    await app.close();
  });

  it('rejects provider calls when the delegated token has no reasoning scope', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    const token = issueMcpDelegationToken({
      subject: 'verified-user', role: 'user', actorType: 'human', scopes: ['platform_health'], secret: signingSecret,
    }).token;
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(token),
      payload: { providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello' },
    });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it('routes GigaChat through the owner-governed gateway and OAuth exchange', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-authorization-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    vi.stubEnv('GIGACHAT_EVAL_APPROVED', 'true');
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: target, headers });
      if (target === 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth') {
        return new Response(JSON.stringify({ access_token: 'short-lived-token' }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'GigaChat gateway response' } }],
        usage: { prompt_tokens: 8, completion_tokens: 3 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
      payload: { providerId: 'gigachat', model: 'GigaChat', prompt: 'hello' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true, providerId: 'gigachat', model: 'GigaChat',
      response: 'GigaChat gateway response', policyDecision: 'ALLOW',
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].headers.authorization).toBe('Basic gigachat-authorization-key');
    expect(calls[1].url).toBe('https://api.giga.chat/v1/chat/completions');
    expect(calls[1].headers.authorization).toBe('Bearer short-lived-token');
    expect(response.body).not.toContain('gigachat-authorization-key');
    await app.close();
  });


  it('blocks GigaChat unless the evaluation gate and explicit request header are both present', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-authorization-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'gigachat', model: 'GigaChat', prompt: 'hello' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('evaluation');
    await app.close();
  });


  it('blocks GigaChat for delegated agent and service identities even with evaluation approval', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-authorization-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    vi.stubEnv('GIGACHAT_EVAL_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    for (const actorType of ['agent', 'service'] as const) {
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(delegatedToken(actorType)), 'x-ryanai-eval-mode': 'true' },
        payload: { providerId: 'gigachat', model: 'GigaChat', prompt: 'Should be blocked.' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toContain('evaluation');
    }
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks GigaChat in staging and production even with explicit evaluation approval', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-authorization-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    vi.stubEnv('GIGACHAT_EVAL_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();

    for (const environment of ['staging', 'production'] as const) {
      vi.stubEnv('NODE_ENV', environment);
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
        payload: { providerId: 'gigachat', model: 'GigaChat', prompt: 'hello' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toContain('evaluation');
    }

    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('routes Ezkielyna only for explicitly approved human evaluation requests', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('EZKIELYNA_API_KEY', 'ezkielyna-test-secret');
    vi.stubEnv('EZKIELYNA_MODEL_ALLOWLIST', 'glm-5.3');
    vi.stubEnv('EZKIELYNA_EVAL_APPROVED', 'true');
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'Ezkielyna evaluation response' } }],
        usage: { prompt_tokens: 6, completion_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
      payload: { providerId: 'ezkielyna', model: 'glm-5.3', prompt: 'Check model identity.' },
    });
    expect(response.statusCode).toBe(200);
    expect(outbound.url).toBe('https://api.ezkielyna.store/v1/chat/completions');
    expect(outbound.headers.authorization).toBe('Bearer ezkielyna-test-secret');
    expect(response.json()).toMatchObject({ success: true, providerId: 'ezkielyna', model: 'glm-5.3', response: 'Ezkielyna evaluation response' });
    expect(response.body).not.toContain('ezkielyna-test-secret');
    await app.close();
  });

  it('blocks Ezkielyna without evaluation approval or explicit request intent', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('EZKIELYNA_API_KEY', 'ezkielyna-test-secret');
    vi.stubEnv('EZKIELYNA_MODEL_ALLOWLIST', 'glm-5.3');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    for (const headersToUse of [headers(), { ...headers(), 'x-ryanai-eval-mode': 'true' }]) {
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: headersToUse,
        payload: { providerId: 'ezkielyna', model: 'glm-5.3', prompt: 'Should be blocked.' },
      });
      expect(response.statusCode).toBe(403);
    }
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks Ezkielyna for agent identities and in staging/production', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('EZKIELYNA_API_KEY', 'ezkielyna-test-secret');
    vi.stubEnv('EZKIELYNA_MODEL_ALLOWLIST', 'glm-5.3');
    vi.stubEnv('EZKIELYNA_EVAL_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const agent = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { ...headers(delegatedToken('agent')), 'x-ryanai-eval-mode': 'true' },
      payload: { providerId: 'ezkielyna', model: 'glm-5.3', prompt: 'Should be blocked.' },
    });
    expect(agent.statusCode).toBe(403);
    for (const environment of ['staging', 'production'] as const) {
      vi.stubEnv('NODE_ENV', environment);
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
        payload: { providerId: 'ezkielyna', model: 'glm-5.3', prompt: 'Should be blocked.' },
      });
      expect(response.statusCode).toBe(403);
    }
    vi.stubEnv('NODE_ENV', 'development');
    for (const environment of ['staging', 'production'] as const) {
      vi.stubEnv('RYANAI_ENV', environment);
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
        payload: { providerId: 'ezkielyna', model: 'glm-5.3', prompt: 'Should be blocked.' },
      });
      expect(response.statusCode).toBe(403);
    }
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks OrcaCyber unless development evaluation approval and explicit request intent are present', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ORCAROUTER_API_KEY', 'orca-test-secret');
    vi.stubEnv('ORCA_MODEL_ALLOWLIST', 'orca/orcacyber-zero-1.5');
    vi.stubEnv('ORCA_SECURITY_RESEARCH_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: headers(),
      payload: { providerId: 'orca', model: 'orca/orcacyber-zero-1.5', prompt: 'Review this dependency report.' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('explicitly approved development');
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks OrcaCyber for delegated agent identities even with explicit research intent', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ORCAROUTER_API_KEY', 'orca-test-secret');
    vi.stubEnv('ORCA_MODEL_ALLOWLIST', 'orca/orcacyber-zero-1.5');
    vi.stubEnv('ORCA_SECURITY_RESEARCH_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { ...headers(delegatedToken('agent')), 'x-ryanai-security-research-mode': 'true' },
      payload: { providerId: 'orca', model: 'orca/orcacyber-zero-1.5', prompt: 'Review this code finding.' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('explicitly approved development');
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks OrcaCyber in staging and production even with explicit research approval', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ORCAROUTER_API_KEY', 'orca-test-secret');
    vi.stubEnv('ORCA_MODEL_ALLOWLIST', 'orca/orcacyber-zero-1.5');
    vi.stubEnv('ORCA_SECURITY_RESEARCH_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    for (const environment of ['staging', 'production'] as const) {
      vi.stubEnv('NODE_ENV', environment);
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(), 'x-ryanai-security-research-mode': 'true' },
        payload: { providerId: 'orca', model: 'orca/orcacyber-zero-1.5', prompt: 'Review a source-code finding.' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toContain('explicitly approved development');
    }
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('invokes every remaining OpenAI-compatible provider through its API-owned adapter', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ORCA_SECURITY_RESEARCH_APPROVED', 'true');
    const cases = [
      { providerId: 'deepseek', model: 'deepseek-test', key: 'DEEPSEEK_API_KEY', allowlist: 'DEEPSEEK_MODEL_ALLOWLIST' },
      { providerId: 'openrouter', model: 'openrouter-test', key: 'OPENROUTER_API_KEY', allowlist: 'OPENROUTER_MODEL_ALLOWLIST' },
      { providerId: 'nvidia', model: 'nvidia-test', key: 'NVIDIA_API_KEY', allowlist: 'NVIDIA_MODEL_ALLOWLIST' },
      { providerId: 'qwen', model: 'qwen-test', key: 'QWEN_API_KEY', allowlist: 'QWEN_MODEL_ALLOWLIST' },
      { providerId: 'xai', model: 'grok-test', key: 'GROK_API_KEY', allowlist: 'GROK_MODEL_ALLOWLIST' },
      { providerId: 'ollama', model: 'ollama-test', key: null, allowlist: 'OLLAMA_MODEL_ALLOWLIST' },
      { providerId: 'orca', model: 'orca/orcacyber-zero-1.5', key: 'ORCAROUTER_API_KEY', allowlist: 'ORCA_MODEL_ALLOWLIST' },
    ] as const;
    for (const item of cases) {
      if (item.key) vi.stubEnv(item.key, 'provider-test-credential');
      vi.stubEnv(item.allowlist, item.model);
    }
    const outbound: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'provider adapter response' } }],
        usage: { prompt_tokens: 3, completion_tokens: 5 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    for (const item of cases) {
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/reasoning',
        headers: { ...headers(), ...(item.providerId === 'orca' ? { 'x-ryanai-security-research-mode': 'true' } : {}) },
        payload: { providerId: item.providerId, model: item.model, prompt: 'hello' },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        success: true, providerId: item.providerId, model: item.model,
        response: 'provider adapter response', policyDecision: 'ALLOW',
      });
    }
    expect(outbound).toHaveLength(cases.length);
    expect(outbound.every((item) => item.url.endsWith('/chat/completions'))).toBe(true);
    expect(outbound.find((item) => item.url.startsWith('https://api.orcarouter.ai/'))?.body.max_tokens).toBe(4096);
    await app.close();
  });


  it('returns declared function tool calls to the MCP caller without executing them', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini');
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [
          { id: 'call_weather_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Johannesburg"}' } },
        ] } }],
        usage: { prompt_tokens: 6, completion_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning', headers: headers(),
      payload: {
        providerId: 'openai', model: 'gpt-4o-mini', prompt: 'Check the weather.',
        tools: [{ type: 'function', function: {
          name: 'get_weather', description: 'Get weather for a city.',
          parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false },
        } }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(outbound.body.tools).toHaveLength(1);
    expect(response.json().toolCalls).toEqual([
      { id: 'call_weather_1', name: 'get_weather', args: { city: 'Johannesburg' } },
    ]);
    expect(response.json().response).toBe('');
    await app.close();
  });

  it('rejects function tools for GigaChat before OAuth or provider network dispatch', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'gigachat-authorization-key');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    vi.stubEnv('GIGACHAT_EVAL_APPROVED', 'true');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning',
      headers: { ...headers(), 'x-ryanai-eval-mode': 'true' },
      payload: {
        providerId: 'gigachat', model: 'GigaChat', prompt: 'hello',
        tools: [{ type: 'function', function: { name: 'lookup', description: 'Lookup data.', parameters: { type: 'object' } } }],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('not supported');
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects empty function tool descriptions before provider network dispatch', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('OPENAI_API_KEY', 'openai-provider-secret');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini');
    const outbound = vi.fn();
    vi.stubGlobal('fetch', outbound);
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning', headers: headers(),
      payload: {
        providerId: 'openai', model: 'gpt-4o-mini', prompt: 'hello',
        tools: [{ type: 'function', function: { name: 'lookup', description: '', parameters: { type: 'object' } } }],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(outbound).not.toHaveBeenCalled();
    await app.close();
  });


  it('dispatches native Anthropic function tools through the Messages adapter', async () => {
  it('dispatches declared function tools through the native Anthropic adapter', async () => {


  it('returns declared Anthropic function calls to the caller without executing them', async () => {
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-provider-secret');
    vi.stubEnv('ANTHROPIC_MODEL_ALLOWLIST', 'claude-test-model');
    let outbound: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Anthropic gateway response' }],
        usage: { input_tokens: 4, output_tokens: 2 },
    let outbound;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Ready.' }],
        usage: { input_tokens: 2, output_tokens: 1 },
    let outbound: { url: string; body: Record<string, unknown> } | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      outbound = { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(JSON.stringify({
        content: [{ type: 'tool_use', id: 'toolu_gateway_1', name: 'lookup', input: { query: 'safe' } }],
        usage: { input_tokens: 5, output_tokens: 2 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/reasoning', headers: headers(),
      payload: {
        providerId: 'anthropic', model: 'claude-test-model', prompt: 'hello',
        tools: [{ type: 'function', function: {
          name: 'lookup', description: 'Read-only lookup.',
          parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        } }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, response: 'Anthropic gateway response' });
    expect(outbound?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(outbound?.headers['x-api-key']).toBe('anthropic-provider-secret');
    expect(outbound?.body.tools).toEqual([{ name: 'lookup', description: 'Lookup data.', input_schema: { type: 'object' } }]);
    expect(outbound.url).toBe('https://api.anthropic.com/v1/messages');
    expect(outbound.body.tools).toEqual([{ name: 'lookup', description: 'Lookup data.', input_schema: { type: 'object' } }]);
    expect(response.json().response).toBe('Ready.');
    expect(outbound?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(outbound?.body.tools).toEqual([{
      name: 'lookup', description: 'Read-only lookup.',
      input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    }]);
    expect(response.json().toolCalls).toEqual([
      { id: 'toolu_gateway_1', name: 'lookup', args: { query: 'safe' } },
    ]);
    expect(response.body).not.toContain('anthropic-provider-secret');
    await app.close();
  });

});
