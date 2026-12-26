import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';
import { listProviderRegistry, type ProviderId, type ProviderRegistryEntry } from '../../agent/providerRegistry.js';
import { hasValidMcpServiceToken, verifyMcpDelegationToken } from '../security/mcpDelegation.js';
import { invokeConfiguredProvider, type OpenAIHostedTool, type ProviderToolDefinition } from '../../agent/providerInvocation.js';
import { getProviderAdapterCapabilities } from '../../agent/providerAdapterCapabilities.js';

interface GatewayBody {
  providerId: ProviderId;
  model: string;
  prompt: string;
  responseFormat?: 'text' | 'json_object';
  hostedTools?: OpenAIHostedTool[];
  tools?: ProviderToolDefinition[];
}

async function requireMcpService(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const expected = process.env.RYANAI_MCP_SERVICE_TOKEN?.trim() ?? '';
  if (expected.length < 32) {
    reply.code(503).send({ success: false, error: 'MCP service authentication is not configured.' });
    return;
  }
  if (!hasValidMcpServiceToken(request.headers['x-ryanai-service-token'], expected)) {
    reply.code(401).send({ success: false, error: 'Unauthorized MCP service.' });
  }
}

export const providerGatewayRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Body: GatewayBody }>('/api/internal/mcp/reasoning', {
    preHandler: requireMcpService,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object',
        required: ['providerId', 'model', 'prompt'],
        additionalProperties: false,
        properties: {
          providerId: { type: 'string', enum: ['openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'orca', 'ezkielyna'] },
          model: { type: 'string', minLength: 1, maxLength: 200 },
          prompt: { type: 'string', minLength: 1, maxLength: 20000 },
          responseFormat: { type: 'string', enum: ['text', 'json_object'] },
          hostedTools: { type: 'array', minItems: 1, maxItems: 1, uniqueItems: true, items: { type: 'string', enum: ['web_search'] } },
          tools: {
            type: 'array', minItems: 1, maxItems: 8,
            items: {
              type: 'object', required: ['type', 'function'], additionalProperties: false,
              properties: {
                type: { type: 'string', enum: ['function'] },
                function: {
                  type: 'object', required: ['name', 'description', 'parameters'], additionalProperties: false,
                  properties: {
                    name: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' },
                    description: { type: 'string', minLength: 1, maxLength: 2000 },
                    parameters: { type: 'object' },
                  },
                },
              },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization || '')?.[1];
    if (!bearer) return reply.code(401).send({ success: false, error: 'Delegated user identity is required.' });
    let claims: ReturnType<typeof verifyMcpDelegationToken>;
    try {
      claims = verifyMcpDelegationToken(bearer, process.env.RYANAI_MCP_DELEGATION_SECRET?.trim() ?? '');
    } catch {
      return reply.code(401).send({ success: false, error: 'Delegated user identity is invalid or expired.' });
    }
    const runtimeEnvironment = String(process.env.NODE_ENV ?? '').trim().toLowerCase();
    const ryanaiEnvironment = String(process.env.RYANAI_ENV ?? '').trim().toLowerCase();
    // Fail closed: either environment marker can restrict evaluation-only providers.
    const environment = runtimeEnvironment === 'production' || ryanaiEnvironment === 'production'
      ? 'production'
      : runtimeEnvironment === 'staging' || ryanaiEnvironment === 'staging'
        ? 'staging' : 'development';

    if (!claims.scope.includes('reasoning_request')) {
      return reply.code(403).send({ success: false, error: 'Delegated identity does not grant provider reasoning.' });
    }

    if (request.body.hostedTools?.length) {
      if (!claims.scope.includes('openai_web_search')) {
        return reply.code(403).send({ success: false, error: 'Delegated identity does not grant OpenAI hosted web search.' });
      }
      if (request.body.providerId !== 'openai' || request.body.model !== 'gpt-6.3-astra' ||
          request.body.hostedTools.length !== 1 || request.body.hostedTools[0] !== 'web_search' || claims.actorType !== 'human') {
        return reply.code(403).send({ success: false, error: 'OpenAI hosted web search is restricted to explicit human Astra web_search requests.' });
      }
      const configuredHostedTools = (process.env.OPENAI_HOSTED_TOOLS_ALLOWLIST ?? '').split(',').map((tool) => tool.trim()).filter(Boolean);
      if (configuredHostedTools.some((tool) => tool !== 'web_search') || !configuredHostedTools.includes('web_search')) {
        return reply.code(403).send({ success: false, error: 'OpenAI hosted tool is not enabled by the server-side capability allowlist.' });
      }
      const webSearchPolicy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-api', principal: claims.sub,
        toolName: 'api_openai_hosted_web_search', action: 'NETWORK',
        target: 'openai-hosted:web_search:gpt-6.3-astra', environment, actorType: claims.actorType,
      });
      if (webSearchPolicy.decision !== 'ALLOW') {
        fastify.log.warn({ ruleId: webSearchPolicy.ruleId, principal: claims.sub }, 'Gen-X denied delegated OpenAI hosted web search');
        return reply.code(403).send({ success: false, error: 'Gen-X denied OpenAI hosted web search.', ruleId: webSearchPolicy.ruleId });
      }
    }


    if (request.body.providerId === 'orca') {
      const evaluationApproved = process.env.ORCA_SECURITY_RESEARCH_APPROVED === 'true';
      const explicitResearchRequest = request.headers['x-ryanai-security-research-mode'] === 'true';
      if (!evaluationApproved || !explicitResearchRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'OrcaCyber is restricted to explicitly approved development security-research evaluation.',
        });
      }
    }
    if (request.body.providerId === 'ezkielyna') {
      const evaluationApproved = process.env.EZKIELYNA_EVAL_APPROVED === 'true';
      const explicitEvaluationRequest = request.headers['x-ryanai-eval-mode'] === 'true';
      if (!evaluationApproved || !explicitEvaluationRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'Ezkielyna is restricted to explicitly approved human development/evaluation traffic.',
        });
      }
    }
    if (request.body.providerId === 'gigachat') {
      const evaluationApproved = process.env.GIGACHAT_EVAL_APPROVED === 'true';
      const explicitEvaluationRequest = request.headers['x-ryanai-eval-mode'] === 'true';
      if (!evaluationApproved || !explicitEvaluationRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'GigaChat is restricted to explicitly approved development/evaluation traffic.',
        });
      }
    }
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-api',
      principal: claims.sub,
      toolName: 'api_reasoning_request',
      action: 'NETWORK',
      target: 'configured-approved-provider',
      environment,
      actorType: claims.actorType,
    });
    if (policy.decision !== 'ALLOW') {
      fastify.log.warn({ ruleId: policy.ruleId, principal: claims.sub, providerId: request.body.providerId }, 'Gen-X denied delegated provider request');
      return reply.code(403).send({ success: false, error: 'Gen-X denied this provider request.', ruleId: policy.ruleId });
    }

    let configured: ProviderRegistryEntry | undefined;
    try {
      configured = listProviderRegistry().find((entry) => entry.providerId === request.body.providerId);
    } catch {
      return reply.code(503).send({ success: false, error: 'Provider configuration is invalid.' });
    }
    if (!configured?.configured) {
      return reply.code(503).send({ success: false, error: 'The selected provider is not configured.' });
    }
    if (!configured.modelAllowlist.includes(request.body.model)) {
      return reply.code(400).send({ success: false, error: 'The requested model is not allowlisted for this provider.' });
    }
    if (request.body.tools?.length && (configured.adapter === 'anthropic-messages' || configured.adapter === 'gigachat-oauth')) {
      return reply.code(400).send({ success: false, error: 'Function tools are not supported by the selected provider adapter.' });
    }
    if (request.body.providerId === 'anthropic' && request.body.responseFormat === 'json_object') {
      return reply.code(400).send({ success: false, error: 'Structured JSON response mode is not supported by the native Anthropic adapter yet.' });
    }

    try {
      const result = await invokeConfiguredProvider(request.body, AbortSignal.timeout(60_000));
      return {
        success: true,
        providerId: request.body.providerId,
        model: request.body.model,
        response: result.response,
        ...(result.toolCalls?.length ? { toolCalls: result.toolCalls } : {}),
        usage: result.usage,
        ...(result.citations?.length ? { citations: result.citations } : {}),
        policyDecision: policy.decision,
        ruleId: policy.ruleId,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Provider request failed.';
      const unavailable = /temporarily unavailable|rate limit|quota|not configured/i.test(message);
      fastify.log.warn({ providerId: request.body.providerId, model: request.body.model, reason: message }, 'Governed provider request failed');
      return reply.code(unavailable ? 503 : 502).send({ success: false, error: message });
    }
  });
};
 },
                    description: { type: 'string', maxLength: 2000 },
                    parameters: { type: 'object' },
                  },
                },
              },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization || '')?.[1];
    if (!bearer) return reply.code(401).send({ success: false, error: 'Delegated user identity is required.' });
    let claims: ReturnType<typeof verifyMcpDelegationToken>;
    try {
      claims = verifyMcpDelegationToken(bearer, process.env.RYANAI_MCP_DELEGATION_SECRET?.trim() ?? '');
    } catch {
      return reply.code(401).send({ success: false, error: 'Delegated user identity is invalid or expired.' });
    }
    const runtimeEnvironment = String(process.env.NODE_ENV ?? '').trim().toLowerCase();
    const ryanaiEnvironment = String(process.env.RYANAI_ENV ?? '').trim().toLowerCase();
    // Fail closed: either environment marker can restrict evaluation-only providers.
    const environment = runtimeEnvironment === 'production' || ryanaiEnvironment === 'production'
      ? 'production'
      : runtimeEnvironment === 'staging' || ryanaiEnvironment === 'staging'
        ? 'staging' : 'development';

    if (!claims.scope.includes('reasoning_request')) {
      return reply.code(403).send({ success: false, error: 'Delegated identity does not grant provider reasoning.' });
    }

    if (request.body.hostedTools?.length) {
      if (!claims.scope.includes('openai_web_search')) {
        return reply.code(403).send({ success: false, error: 'Delegated identity does not grant OpenAI hosted web search.' });
      }
      if (request.body.providerId !== 'openai' || request.body.model !== 'gpt-6.3-astra' ||
          request.body.hostedTools.length !== 1 || request.body.hostedTools[0] !== 'web_search' || claims.actorType !== 'human') {
        return reply.code(403).send({ success: false, error: 'OpenAI hosted web search is restricted to explicit human Astra web_search requests.' });
      }
      const configuredHostedTools = (process.env.OPENAI_HOSTED_TOOLS_ALLOWLIST ?? '').split(',').map((tool) => tool.trim()).filter(Boolean);
      if (configuredHostedTools.some((tool) => tool !== 'web_search') || !configuredHostedTools.includes('web_search')) {
        return reply.code(403).send({ success: false, error: 'OpenAI hosted tool is not enabled by the server-side capability allowlist.' });
      }
      const webSearchPolicy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-api', principal: claims.sub,
        toolName: 'api_openai_hosted_web_search', action: 'NETWORK',
        target: 'openai-hosted:web_search:gpt-6.3-astra', environment, actorType: claims.actorType,
      });
      if (webSearchPolicy.decision !== 'ALLOW') {
        fastify.log.warn({ ruleId: webSearchPolicy.ruleId, principal: claims.sub }, 'Gen-X denied delegated OpenAI hosted web search');
        return reply.code(403).send({ success: false, error: 'Gen-X denied OpenAI hosted web search.', ruleId: webSearchPolicy.ruleId });
      }
    }

    if (request.body.providerId === 'orca') {
      const evaluationApproved = process.env.ORCA_SECURITY_RESEARCH_APPROVED === 'true';
      const explicitResearchRequest = request.headers['x-ryanai-security-research-mode'] === 'true';
      if (!evaluationApproved || !explicitResearchRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'OrcaCyber is restricted to explicitly approved development security-research evaluation.',
        });
      }
    }
    if (request.body.providerId === 'ezkielyna') {
      const evaluationApproved = process.env.EZKIELYNA_EVAL_APPROVED === 'true';
      const explicitEvaluationRequest = request.headers['x-ryanai-eval-mode'] === 'true';
      if (!evaluationApproved || !explicitEvaluationRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'Ezkielyna is restricted to explicitly approved human development/evaluation traffic.',
        });
      }
    }
    if (request.body.providerId === 'gigachat') {
      const evaluationApproved = process.env.GIGACHAT_EVAL_APPROVED === 'true';
      const explicitEvaluationRequest = request.headers['x-ryanai-eval-mode'] === 'true';
      if (!evaluationApproved || !explicitEvaluationRequest || claims.actorType !== 'human' || environment === 'production' || environment === 'staging') {
        return reply.code(403).send({
          success: false,
          error: 'GigaChat is restricted to explicitly approved development/evaluation traffic.',
        });
      }
    }
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-api',
      principal: claims.sub,
      toolName: 'api_reasoning_request',
      action: 'NETWORK',
      target: 'configured-approved-provider',
      environment,
      actorType: claims.actorType,
    });
    if (policy.decision !== 'ALLOW') {
      fastify.log.warn({ ruleId: policy.ruleId, principal: claims.sub, providerId: request.body.providerId }, 'Gen-X denied delegated provider request');
      return reply.code(403).send({ success: false, error: 'Gen-X denied this provider request.', ruleId: policy.ruleId });
    }

    let configured: ProviderRegistryEntry | undefined;
    try {
      configured = listProviderRegistry().find((entry) => entry.providerId === request.body.providerId);
    } catch {
      return reply.code(503).send({ success: false, error: 'Provider configuration is invalid.' });
    }
    if (!configured?.configured) {
      return reply.code(503).send({ success: false, error: 'The selected provider is not configured.' });
    }
    if (!configured.modelAllowlist.includes(request.body.model)) {
      return reply.code(400).send({ success: false, error: 'The requested model is not allowlisted for this provider.' });
    }
    const capabilities = getProviderAdapterCapabilities(request.body.providerId, request.body.model);
    if (request.body.tools?.length && !capabilities.functionTools) {
      return reply.code(400).send({ success: false, error: 'Function tools are not supported by the selected provider adapter.' });
    }
    if (request.body.responseFormat === 'json_object' && !capabilities.structuredJson) {
      return reply.code(400).send({ success: false, error: 'Structured JSON response mode is not supported by the selected provider adapter.' });
    }

    try {
      const result = await invokeConfiguredProvider(request.body, AbortSignal.timeout(60_000));
      return {
        success: true,
        providerId: request.body.providerId,
        model: request.body.model,
        response: result.response,
        ...(result.toolCalls?.length ? { toolCalls: result.toolCalls } : {}),
        usage: result.usage,
        ...(result.citations?.length ? { citations: result.citations } : {}),
        policyDecision: policy.decision,
        ruleId: policy.ruleId,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Provider request failed.';
      const unavailable = /temporarily unavailable|rate limit|quota|not configured/i.test(message);
      fastify.log.warn({ providerId: request.body.providerId, model: request.body.model, reason: message }, 'Governed provider request failed');
      return reply.code(unavailable ? 503 : 502).send({ success: false, error: message });
    }
  });
};
