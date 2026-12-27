import type { FastifyPluginAsync } from 'fastify';
import { dispatchAutonomousTask, getAgentTaskWorkerStatus, listAgentRuns, listAgentRunsByIds, listBrainHealth, probeAllBrains, publishAgentRunLifecycleEvent } from '../../agent/operations.js';
import { publishAgentTaskNotification } from '../../agent/queueNotifications.js';
import { probeConfiguredBrainRoles, probeConfiguredProviders, RYANAI_PROVIDER_PROBE_IDS } from '../../agent/providerHealth.js';
import { isSupportedBrainProviderSelection, resolveBrainProviderConfig } from '../../agent/providerConfig.js';
import { getProviderRegistryEntry } from '../../agent/providerRegistry.js';
import { getAgentPAStatus } from '../../skills/agentPAScript.js';
import { buildUserAwarenessSnapshot } from '../../agent/awareness/operationalAwarenessService.js';
import { listBrainKnowledge, publishBrainKnowledge } from '../../agent/knowledgeAgent.js';
import { normalizeOfflineTaskBatch } from '../../agent/offlineTaskSync.js';
import { createPADelegation, listPADelegations, getPADelegation, approvePADelegation, rejectPADelegation } from '../../agent/paDelegationService.js';
import { PA_DELEGATION_CAPABILITIES, type PADelegationCapability } from '../../agent/paJarvisHandshake.js';
import { PA_WORKER_IMPLEMENTED_CAPABILITIES } from '../../agent/agentRunExecution.js';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';
import { appendRunEvidence, verifyEvidenceChain } from '../../agent/engineeringEvidence.js';
import { verifyAIInspectorEvidenceDigest } from '../../agent/aiInspectorEvidence.js';
import { approveRyanAIEvaluationRun } from '../../agent/evaluationApproval.js';
import { buildPADelegationCommsObjective, enqueueCommsAssistRun } from '../comms/agentRuns.js';
import { linkPACommsRun } from '../../agent/paDelegationService.js';
interface DispatchBody { objective: string; taskId?: string; }
interface OfflineSyncBody { tasks: Array<{ taskId: string; objective: string }>; }
interface PADelegationBody { objective: string; capabilities: PADelegationCapability[]; delegationId?: string; }
const PA_DELEGATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PA_CAPABILITY_POLICY: Record<PADelegationCapability, { toolName: string; action: 'READ' | 'CREATE' | 'UPDATE' | 'EXECUTE'; target: string }> = {
  'repository.inspect': { toolName: 'mcp_repository_status', action: 'READ', target: 'repository-status' },
  'diagnostics.run': { toolName: 'system_diagnostics', action: 'READ', target: 'system-diagnostics' },
  'ai-inspector.inspect': { toolName: 'system_diagnostics', action: 'READ', target: 'ai-inspector-audit-report' },
  'patch.propose': { toolName: 'patch_proposal', action: 'CREATE', target: 'reviewable-patch-proposal' },
  'tests.run': { toolName: 'test_runner', action: 'EXECUTE', target: 'isolated-test-suite' },
  'evidence.record': { toolName: 'evidence_record', action: 'UPDATE', target: 'agent-run-evidence' },
  'comms.task.create': { toolName: 'comms_internal_task_create', action: 'CREATE', target: 'internal-comms-task' },
  'deployment.execute': { toolName: 'github_workflow_dispatch', action: 'CREATE', target: 'push-deploy:main' },
};

function unsupportedAgentRunCapabilities(capabilities: readonly PADelegationCapability[]): PADelegationCapability[] {
  const implemented = new Set<PADelegationCapability>(PA_WORKER_IMPLEMENTED_CAPABILITIES);
  return capabilities.filter((capability) => !implemented.has(capability));
}

function policyEnvironment(): 'development' | 'staging' | 'production' {
  return process.env.NODE_ENV === 'production' ? 'production' : process.env.NODE_ENV === 'staging' ? 'staging' : 'development';
}

function evaluatePADelegationCapabilities(principal: string, capabilities: PADelegationCapability[], objective: string, ownerAuthorized: boolean) {
  return capabilities.map((capability) => {
    const policy = PA_CAPABILITY_POLICY[capability];
    const decision = evaluateGenXSecurityEvent({
      agentId: 'ryanai-pa', principal, toolName: policy.toolName, action: policy.action,
      target: 'pa:' + policy.target, environment: policyEnvironment(), actorType: 'human',
      ownerAuthorized, ownerConfirmed: ownerAuthorized && /\bPUSH\s+DEPLOY\b/i.test(objective),
    });
    return { capability, decision: decision.decision, ruleId: decision.ruleId, reason: decision.reason };
  });
}
export const agentOperationsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/agent/ops/pa/delegations', async (request, reply) => {
    if (!request.authUser?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    return { delegations: await listPADelegations(request.authUser.id) };
  });
  fastify.post<{ Body: PADelegationBody }>('/api/agent/ops/pa/delegations', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: {
      type: 'object', required: ['objective', 'capabilities'], additionalProperties: false,
      properties: {
        objective: { type: 'string', minLength: 5, maxLength: 12000 },
        capabilities: { type: 'array', minItems: 1, maxItems: PA_DELEGATION_CAPABILITIES.length, uniqueItems: true, items: { type: 'string', enum: [...PA_DELEGATION_CAPABILITIES] } },
        delegationId: { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' },
    } } },
  }, async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.body.objective.trim().length < 5) return reply.code(400).send({ error: 'Delegation objective must contain at least five non-whitespace characters.' });
    if (!request.body.capabilities.includes('comms.task.create')) return reply.code(400).send({ error: 'Every PA delegation must include comms.task.create so its internal Comms child is linked before AgentRun activation.' });
    const requiresOwner = request.body.capabilities.some((capability) => capability === 'comms.task.create' || capability === 'deployment.execute');
    if (requiresOwner && user.isOwner !== true) return reply.code(403).send({ error: 'Verified owner authorization is required for internal Comms and deployment capabilities.' });
    const unsupportedCapabilities = unsupportedAgentRunCapabilities(request.body.capabilities);
    if (unsupportedCapabilities.length > 0) return reply.code(400).send({
      error: 'Requested capabilities are not implemented by the RyanAI AgentRun worker.',
      unsupportedCapabilities,
    });
    if (request.body.capabilities.includes('deployment.execute') && !request.body.capabilities.includes('comms.task.create')) {
      return reply.code(400).send({ error: 'Deployment requests must include comms.task.create so Comms can report the release result.' });
    }
    if (request.body.capabilities.includes('deployment.execute') && !/\bPUSH\s+DEPLOY\b/i.test(request.body.objective)) {
      return reply.code(400).send({ error: 'Deployment requests must contain the exact explicit phrase PUSH DEPLOY.' });
    }
    const decisions = evaluatePADelegationCapabilities(user.id, request.body.capabilities, request.body.objective, user.isOwner === true);
    const denied = decisions.find((item) => item.decision === 'DENY');
    if (denied) return reply.code(403).send({ error: 'Gen-X denied a requested PA capability.', ruleId: denied.ruleId, capability: denied.capability });
    try {
      const created = await createPADelegation({
        ownerUserId: user.id,
        delegationId: request.body.delegationId,
        objective: request.body.objective.trim(),
        capabilities: request.body.capabilities,
      });
      // Gen-X policy ALLOW is necessary but never substitutes for explicit human approval.
      // Delegation creation is proposal-only; the authenticated approve route is the sole
      // transition that may approve and enqueue the AgentRun.
      return reply.code(201).send({
        success: true,
        delegationId: created.delegation.id,
        taskId: created.run.id,
        status: 'pending_approval',
        policy: decisions,
        createdAt: created.delegation.createdAt,
      });
    } catch (error) {
      fastify.log.error({ err: error }, 'PA delegation proposal could not be persisted');
      return reply.code(503).send({ error: 'PA delegation proposal could not be saved.' });
    }
  });
  fastify.get<{ Params: { id: string } }>('/api/agent/ops/pa/delegations/:id', async (request, reply) => {
    if (!request.authUser?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid PA delegation reference.' });
    const delegation = await getPADelegation(request.authUser.id, request.params.id);
    if (!delegation) return reply.code(404).send({ error: 'PA delegation not found.' });
    return { delegation };
  });
  fastify.post<{ Params: { id: string } }>('/api/agent/ops/pa/delegations/:id/approve', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', additionalProperties: false, properties: {} } },
  }, async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid PA delegation reference.' });
    const delegation = await getPADelegation(user.id, request.params.id);
    if (!delegation) return reply.code(404).send({ error: 'PA delegation not found.' });
    const rawCapabilities = Array.isArray(delegation.requestedCapabilities) ? delegation.requestedCapabilities : [];
    const capabilities = rawCapabilities.filter((item): item is PADelegationCapability => typeof item === 'string' && PA_DELEGATION_CAPABILITIES.includes(item as PADelegationCapability));
    if (capabilities.length === 0 || capabilities.length !== rawCapabilities.length) return reply.code(400).send({ error: 'PA delegation has no valid capability scope.' });
    if (!capabilities.includes('comms.task.create')) return reply.code(409).send({ error: 'This PA delegation cannot be approved because its required internal Comms capability is missing.' });
    const unsupportedCapabilities = unsupportedAgentRunCapabilities(capabilities);
    if (unsupportedCapabilities.length > 0) return reply.code(409).send({
      error: 'This PA delegation cannot be approved because its requested capabilities are not implemented by the RyanAI AgentRun worker.',
      unsupportedCapabilities,
    });
    const requiresOwner = capabilities.some((capability) => capability === 'comms.task.create' || capability === 'deployment.execute');
    if (requiresOwner && user.isOwner !== true) return reply.code(403).send({ error: 'Verified owner authorization is required to approve internal Comms and deployment capabilities.' });
    const reasoningPolicy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-pa', principal: user.id, toolName: 'api_reasoning_request',
      action: 'NETWORK', target: 'configured-approved-provider', environment: policyEnvironment(), actorType: 'human',
    });
    if (reasoningPolicy.decision !== 'ALLOW') {
      return reply.code(403).send({ error: 'Gen-X denied reasoning-provider access for this delegation.', ruleId: reasoningPolicy.ruleId });
    }
    const decisions = evaluatePADelegationCapabilities(user.id, capabilities, delegation.objective, user.isOwner === true);
    const denied = decisions.find((item) => item.decision === 'DENY');
    if (denied) return reply.code(403).send({ error: 'Gen-X denied a requested PA capability.', ruleId: denied.ruleId, capability: denied.capability });
    try {
      const result = await approvePADelegation(
        user.id,
        request.params.id,
        user.id,
        decisions.map(({ capability, decision, ruleId }) => ({ capability, decision, ruleId })),
        async ({ ownerUserId, delegationId, runId, objective }) => {
          const commsRun = await enqueueCommsAssistRun({
            ownerUserId,
            idempotencyKey: 'pa-delegation:' + delegationId,
            objective: buildPADelegationCommsObjective({ parentRunId: runId, delegationId, objective }),
          });
          await linkPACommsRun(ownerUserId, delegationId, commsRun.runId);
          return { commsRunId: commsRun.runId, commsStatus: commsRun.status };
        },
      );
      if (!result) return reply.code(404).send({ error: 'PA delegation not found.' });
      return reply.code(202).send({ success: true, ...result, policy: decisions, reasoningPolicy: { decision: reasoningPolicy.decision, ruleId: reasoningPolicy.ruleId } });
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : 'PA delegation cannot be approved.' });
    }
  });
  fastify.post<{ Params: { id: string } }>('/api/agent/ops/pa/delegations/:id/reject', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', additionalProperties: false, properties: {} } },
  }, async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid PA delegation reference.' });
    const rejected = await rejectPADelegation(user.id, request.params.id, user.id);
    return rejected ? { success: true, status: 'rejected' } : reply.code(404).send({ error: 'Pending PA delegation not found.' });
  });
  // Ordinary AgentRuns are fail-closed: queued work cannot reach the worker until
  // an authenticated administrator records an explicit approval bound to the exact plan.
  fastify.get('/api/agent/ops/approvals/pending', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const runs = await fastify.prisma.agentRun.findMany({
      where: { queueType: 'reasoning', status: 'queued', approvalStatus: 'pending' },
      orderBy: { createdAt: 'asc' }, take: 100,
      select: { id: true, userId: true, objective: true, requestedModel: true, status: true, approvalStatus: true, planSnapshot: true, planHash: true, baseCommitSha: true, proposedDiffHash: true, createdAt: true },
    });
    return { approvals: runs };
  });

  // Safe, read-only view of the exact three-brain runtime configuration.
  // Never serialize provider credentials or mutate environment configuration.
  fastify.get('/api/agent/ops/brains/configuration', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const roles = (['primary', 'secondary', 'logic'] as const).map((brain) => {
      try {
        const config = resolveBrainProviderConfig(brain);
        const selectedProvider = brain === 'primary'
          ? process.env.PRIMARY_REASONING_PROVIDER || process.env.NVIDIA_PROVIDER
          : brain === 'secondary'
            ? process.env.SECONDARY_REASONING_PROVIDER || process.env.QWEN_PROVIDER
            : process.env.LOGIC_REASONING_PROVIDER || process.env.LOGIC_PROVIDER;
        return {
          brain,
          provider: config.adapter === 'ollama' ? 'ollama' : selectedProvider?.trim().toLowerCase() || config.role,
          adapter: config.adapter,
          endpoint: config.endpoint,
          model: config.model || null,
          credentialConfigured: config.credential,
          configurationStatus: config.model && config.credential ? 'configured' : 'incomplete',
        };
      } catch {
        return {
          brain,
          provider: brain === 'primary' ? 'nvidia' : brain === 'secondary' ? 'qwen' : 'logic',
          adapter: null,
          endpoint: null,
          model: null,
          credentialConfigured: false,
          configurationStatus: 'invalid',
        };
      }
    });
    return {
      roles,
      policy: {
        automaticFallback: false,
        logicIsIndependentRole: true,
        gigachat: 'evaluation_only',
        orca: 'evaluation_only',
      },
      checkedAt: new Date().toISOString(),
    };
  });

  // Validate proposed non-secret settings against the same resolver used by runtime.
  // This endpoint is deliberately read-only: it cannot persist settings or credentials.
  fastify.post('/api/agent/ops/brains/configuration/validate', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });

    const body = request.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply.code(400).send({ error: 'A configuration object is required.' });
    }
    const allowedKeys = new Set(['brain', 'provider', 'endpoint', 'model']);
    const unexpected = Object.keys(body).filter((key) => !allowedKeys.has(key));
    if (unexpected.length) {
      return reply.code(400).send({
        valid: false,
        activation: 'not_activated',
        reasons: ['Only brain, provider, endpoint and model are accepted. Credentials and other fields must be configured through authorized Netlify secret management.'],
      });
    }

    const brain = body.brain;
    const provider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const reasons: string[] = [];
    if (!['primary', 'secondary', 'logic'].includes(String(brain))) reasons.push('brain must be primary, secondary or logic.');
    if (['primary', 'secondary', 'logic'].includes(String(brain))
      && !isSupportedBrainProviderSelection(brain as 'primary' | 'secondary' | 'logic', provider)) {
      reasons.push('The selected provider is not supported by this brain role.');
    }
    if (!endpoint) reasons.push('An inference endpoint is required.');
    if (!model || model.length > 200 || [...model].some((character) => { const code = character.charCodeAt(0); return code <= 0x1f || code === 0x7f; })) reasons.push('Model must be a non-empty identifier of at most 200 characters without control characters.');

    if (reasons.length) {
      return { valid: false, activation: 'not_activated', credentialConfigured: false, reasons };
    }

    const candidateEnv: Record<string, string | undefined> = { ...process.env };
    delete candidateEnv.PRIMARY_REASONING_PROVIDER;
    delete candidateEnv.NVIDIA_PROVIDER;
    delete candidateEnv.SECONDARY_REASONING_PROVIDER;
    delete candidateEnv.QWEN_PROVIDER;
    delete candidateEnv.LOGIC_REASONING_PROVIDER;
    delete candidateEnv.LOGIC_PROVIDER;
    if (brain === 'primary') {
      candidateEnv.PRIMARY_REASONING_PROVIDER = provider;
      if (provider === 'ollama') { candidateEnv.OLLAMA_BASE_URL = endpoint; candidateEnv.OLLAMA_MODEL = model; }
      else { candidateEnv.NVIDIA_API_ENDPOINT = endpoint; candidateEnv.PRIMARY_REASONING_MODEL = model; }
    } else if (brain === 'secondary') {
      candidateEnv.SECONDARY_REASONING_PROVIDER = provider;
      if (provider === 'ollama') { candidateEnv.OLLAMA_BASE_URL = endpoint; candidateEnv.OLLAMA_MODEL = model; }
      else { candidateEnv.QWEN_API_ENDPOINT = endpoint; candidateEnv.SECONDARY_REASONING_MODEL = model; }
    } else {
      candidateEnv.LOGIC_REASONING_PROVIDER = provider;
      if (provider === 'ollama') { candidateEnv.OLLAMA_BASE_URL = endpoint; candidateEnv.LOGIC_REASONING_MODEL = model; }
      else if (provider === 'grok' || provider === 'xai') { candidateEnv.GROK_API_ENDPOINT = endpoint; candidateEnv.GROK_MODEL = model; }
      else { candidateEnv.LOGIC_API_ENDPOINT = endpoint; candidateEnv.LOGIC_REASONING_MODEL = model; }
    }

    try {
      const config = resolveBrainProviderConfig(brain as 'primary' | 'secondary' | 'logic', candidateEnv);
      if (config.adapter === 'ollama' && provider !== 'ollama') reasons.push('The selected provider and resolved adapter do not match.');
      if (config.adapter !== 'ollama' && provider === 'ollama') reasons.push('Ollama selection did not resolve to the Ollama adapter.');
      if (config.endpoint !== endpoint) reasons.push('The runtime resolver selected a different endpoint; the proposed endpoint cannot become active as submitted.');
      if (config.model !== model) reasons.push('The runtime resolver selected a different model; the proposed model cannot become active as submitted.');
      const registryProvider = provider === 'grok' || provider === 'xai' ? 'xai'
        : provider === 'ollama' ? 'ollama'
          : brain === 'primary' ? 'nvidia'
            : brain === 'secondary' ? 'qwen' : 'openai';
      const registryEntry = getProviderRegistryEntry(registryProvider, candidateEnv);
      if (!registryEntry || registryEntry.endpoint !== endpoint) {
        reasons.push('The selected endpoint does not match the API provider registry configuration.');
      } else if (!registryEntry.modelAllowlist.includes(model)) {
        reasons.push('The selected model is not in the API provider registry allowlist. Configure the matching provider model allowlist before activation.');
      }
      if (reasons.length) return { valid: false, activation: 'not_activated', credentialConfigured: false, reasons };
      return {
        valid: true,
        activation: 'not_activated',
        brain,
        provider,
        adapter: config.adapter,
        endpoint: config.endpoint,
        model: config.model,
        credentialConfigured: config.credential,
        readyForActivation: config.credential,
        reasons: config.credential ? [] : ['No matching runtime credential is currently configured. Add or update it through authorized Netlify secret management, then redeploy before activation.'],
        note: 'Validation does not save, activate, probe or persist this configuration.',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Provider configuration is invalid.';
      return {
        valid: false,
        activation: 'not_activated',
        credentialConfigured: false,
        reasons: [message.includes('Unsupported provider selection')
          ? 'The provider is not supported for the selected brain role.'
          : message.includes('must use HTTPS')
            ? 'Endpoint policy rejected this URL: use HTTPS for remote providers; HTTP is limited to approved local inference endpoints.'
            : 'The endpoint or provider configuration is invalid. Check the URL format and provider-specific endpoint policy.'],
      };
    }
  });

  // Live inference health for every provider in the API-owned registry. Admin-only because this sends billable probes.
  fastify.post('/api/agent/ops/providers/probe', {
    config: { rateLimit: { max: 2, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    try {
      const providers = await probeConfiguredProviders(process.env, undefined, RYANAI_PROVIDER_PROBE_IDS);
      const brainRoles = await probeConfiguredBrainRoles(process.env);
      const deferredProviders: Array<{ providerId: string; status: string; reason: string }> = [];

      // Durable probe evidence is opt-in until the operator explicitly enables writes
      // against the existing system_telemetry table in the target environment.
      if (process.env.RYANAI_PROVIDER_PROBE_EVIDENCE_ENABLED === 'true') {
        await Promise.all(providers.map((provider) => fastify.prisma.systemTelemetry.create({
          data: {
            status: 'provider_probe',
            recordedAt: new Date(provider.checkedAt),
            payload: {
              schemaVersion: 'ryanai-provider-probe/v1',
              providerId: provider.providerId,
              outcome: provider.status,
              model: provider.model,
              checkedAt: provider.checkedAt,
              latencyMs: provider.latencyMs,
              error: provider.lastError,
              endpointReachable: provider.endpointReachable ?? null,
              modelCount: provider.modelCount ?? null,
              modelAvailable: provider.modelAvailable ?? null,
              fallbackPerformed: false,
            },
          },
        })));
      }
      return {
        providers,
        brainRoles,
        deferredProviders,
        summary: {
          total: providers.length + deferredProviders.length,
          healthy: providers.filter((item) => item.status === 'HEALTHY').length,
          unconfigured: providers.filter((item) => item.status === 'UNCONFIGURED').length,
          degraded: providers.filter((item) => item.status === 'DEGRADED').length,
          deferred: deferredProviders.length,
        },
        fallbackPolicy: 'No automatic provider fallback is performed by health probes.',
        note: 'HEALTHY requires a successful challenge inference; configuration alone is never considered healthy. The five-provider agreement is probed independently; an unconfigured provider remains explicitly UNCONFIGURED.',
      };
    } catch {
      return reply.code(503).send({ error: 'Provider health probe could not complete. Check provider configuration and API logs.' });
    }
  });

  // Read-only provider reliability history for RyanAI operations and internal Comms reporting.
  // Provider events are append-only evidence and never mutate AgentRun execution status.
  fastify.get<{ Params: { id: string } }>('/api/agent/ops/tasks/:id/provider-attempts', async (request, reply) => {
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid AgentRun reference.' });
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    const run = await fastify.prisma.agentRun.findFirst({
      where: { id: request.params.id, ...(user.role === 'admin' ? {} : { userId: user.id }) },
      select: { id: true, status: true, approvalStatus: true, createdAt: true },
    });
    if (!run) return reply.code(404).send({ error: 'AgentRun not found.' });
    const attempts = await fastify.prisma.agentRunEvidence.findMany({
      where: {
        runId: run.id,
        eventType: { in: ['provider.attempt.completed', 'provider.attempt.failed', 'reasoning.degraded'] },
      },
      orderBy: { sequence: 'asc' },
      select: { sequence: true, eventType: true, payload: true, createdAt: true },
    });
    const providerAttempts = attempts.filter((item) => item.eventType !== 'reasoning.degraded');
    const degradedEvents = attempts.filter((item) => item.eventType === 'reasoning.degraded');
    const providerFallbackEvents = attempts.filter((item) => {
      if (item.eventType === 'reasoning.degraded') return false;
      const payload = item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
        ? item.payload as Record<string, unknown> : {};
      return payload.fallback === true || typeof payload.fallbackFrom === 'string' || typeof payload.fallbackTo === 'string';
    });
    const reasoningFallbackEvents = degradedEvents.filter((item) => {
      const payload = item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
        ? item.payload as Record<string, unknown> : {};
      return payload.fallbackStrategy !== 'verification_failed';
    });
    const fallbackEvents = [...providerFallbackEvents, ...reasoningFallbackEvents];
    return {
      run: { id: run.id, executionStatus: run.status, approvalStatus: run.approvalStatus, createdAt: run.createdAt },
      attempts: providerAttempts,
      degradedEvents,
      fallbackEvents,
      summary: {
        total: providerAttempts.length,
        succeeded: providerAttempts.filter((item) => item.eventType === 'provider.attempt.completed').length,
        failedOrBlocked: providerAttempts.filter((item) => item.eventType === 'provider.attempt.failed').length,
        degradedRuns: degradedEvents.length > 0 ? 1 : 0,
        fallbackEvents: fallbackEvents.length,
      },
      fallbackPolicy: 'This report records degraded reasoning strategies; it does not imply that a provider retry or automatic provider switch occurred.',
      executionStatusSource: 'AgentRun',
      note: 'Provider and reasoning degradation events are append-only reporting evidence; they never mutate AgentRun execution status.',
    };
  });

  fastify.post<{ Params: { id: string } }>('/api/agent/ops/tasks/:id/approve', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const run = await fastify.prisma.agentRun.findUnique({ where: { id: request.params.id }, select: { id: true, userId: true, queueType: true, status: true, approvalStatus: true, planSnapshot: true, planHash: true, baseCommitSha: true, proposedDiffHash: true } });
    if (!run) return reply.code(404).send({ error: 'AgentRun not found.' });
    if (run.userId === request.authUser.id) return reply.code(403).send({ error: 'Independent human review is required; the task requester cannot approve their own AgentRun.' });
    if (run.queueType !== 'reasoning') return reply.code(409).send({ error: 'Generic approval cannot approve non-reasoning AgentRuns; use the isolated RyanAI evaluation approval boundary.', status: 'BLOCKED' });
    if (run.approvalStatus === 'approved') return { success: true, status: 'approved', alreadyApproved: true, taskId: run.id };
    if (run.approvalStatus !== 'pending' || run.status !== 'queued') return reply.code(409).send({ error: 'AgentRun is not awaiting approval.', status: run.status, approvalStatus: run.approvalStatus });
    if (!run.planHash) return reply.code(409).send({ error: 'AgentRun is missing its immutable approval request hash; approval is blocked.', status: 'BLOCKED' });
    if (run.planSnapshot !== null && (!run.baseCommitSha || !run.proposedDiffHash)) return reply.code(409).send({ error: 'AgentRun has a plan snapshot but is missing immutable commit/diff hashes; approval is blocked.', status: 'BLOCKED' });
    const now = new Date();
    const approved = await fastify.prisma.$transaction(async (tx) => {
      const changed = await tx.agentRun.updateMany({ where: { id: run.id, status: 'queued', approvalStatus: 'pending' }, data: { approvalStatus: 'approved', approvedBy: request.authUser!.id, approvedAt: now, approvedPlanHash: run.planHash, approvedCommitSha: run.planSnapshot === null ? null : run.baseCommitSha, approvedDiffHash: run.planSnapshot === null ? null : run.proposedDiffHash } });
      if (changed.count !== 1) return false;
      await appendRunEvidence(tx, { runId: run.id, eventType: 'approval.approved', actorId: request.authUser!.id, payload: { approvalStatus: 'approved', planHash: run.planHash, baseCommitSha: run.baseCommitSha, proposedDiffHash: run.proposedDiffHash } });
      return true;
    });
    if (!approved) return reply.code(409).send({ error: 'AgentRun approval changed concurrently; refresh and review again.' });
    await publishAgentRunLifecycleEvent({ userId: run.userId, taskId: run.id, eventType: 'task.approved', status: 'queued' });
    const notified = await publishAgentTaskNotification(request.params.id, async (id) => {
      await fastify.prisma.$queryRaw`SELECT pg_notify('agent_task_queue', ${id})::text`;
    });
    if (!notified) fastify.log.warn({ taskId: request.params.id }, 'Approved AgentRun wake-up was not dispatched; durable recovery sweep remains authoritative.');
    return { success: true, status: 'approved', taskId: run.id, approvedBy: request.authUser.id, approvedAt: now };
  });

  // Evaluation approvals are isolated from the generic reasoning approval path.
  // This route records only a manifest-bound decision; it never starts inference.
  fastify.post<{ Params: { id: string } }>('/api/agent/ops/evaluations/:id/approve', async (request, reply) => {
    if (!request.authUser?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required for evaluation review.' });
    try {
      const result = await fastify.prisma.$transaction((tx) => approveRyanAIEvaluationRun(tx, {
        runId: request.params.id,
        reviewerId: request.authUser!.id,
      }));
      if (!result.approved) {
        const statusCode = result.reason === 'not_found' ? 404
          : result.reason === 'owner_cannot_review' ? 403
          : result.reason === 'not_pending' || result.reason === 'already_decided' ? 409
          : 422;
        return reply.code(statusCode).send({ status: 'BLOCKED', reason: result.reason });
      }
      return reply.code(200).send({
        success: true, status: 'approved', taskId: result.runId,
        manifestDigest: result.manifestDigest, approvedBy: request.authUser.id,
        approvedAt: result.approvedAt,
        execution: 'not_started',
      });
    } catch (error) {
      fastify.log.error({ err: error, taskId: request.params.id }, 'RyanAI evaluation approval transaction failed');
      return reply.code(503).send({ status: 'unavailable', error: 'Evaluation approval could not be persisted atomically.' });
    }
  });

  fastify.post<{ Params: { id: string } }>('/api/agent/ops/tasks/:id/revoke', async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    const run = await fastify.prisma.agentRun.findUnique({
      where: { id: request.params.id },
      select: { id: true, userId: true, status: true, approvalStatus: true },
    });
    if (!run) return reply.code(404).send({ error: 'AgentRun not found.' });
    if (user.role !== 'admin' && run.userId !== user.id) return reply.code(404).send({ error: 'AgentRun not found.' });
    if (run.approvalStatus === 'revoked') return { success: true, status: 'revoked', alreadyRevoked: true, taskId: run.id };
    if (run.approvalStatus !== 'approved' || !['queued', 'running'].includes(run.status)) {
      return reply.code(409).send({ error: 'Only an approved queued or running AgentRun can be revoked.', status: run.status, approvalStatus: run.approvalStatus });
    }
    const now = new Date();
    const revoked = await fastify.prisma.$transaction(async (tx) => {
      const changed = await tx.agentRun.updateMany({
        where: { id: run.id, status: run.status, approvalStatus: 'approved' },
        data: {
          approvalStatus: 'revoked',
          cancelRequestedAt: now,
          status: run.status === 'queued' ? 'cancelled' : 'running',
          completedAt: run.status === 'queued' ? now : undefined,
          error: 'Approval revoked by an authorized RyanAI user.',
        },
      });
      if (changed.count !== 1) return false;
      await appendRunEvidence(tx, {
        runId: run.id,
        eventType: 'approval.revoked',
        actorId: user.id,
        payload: {
          previousApprovalStatus: 'approved',
          approvalStatus: 'revoked',
          previousRunStatus: run.status,
          cancellationRequestedAt: now.toISOString(),
        },
      });
      return true;
    });
    if (!revoked) return reply.code(409).send({ error: 'AgentRun approval changed concurrently; refresh and retry.' });
    await publishAgentRunLifecycleEvent({ userId: run.userId, taskId: run.id, eventType: 'task.revoked', status: run.status === 'queued' ? 'cancelled' : 'running' });
    return {
      success: true,
      status: 'revoked',
      taskId: run.id,
      executionStatus: run.status === 'queued' ? 'cancelled' : 'cancellation_requested',
      revokedBy: user.id,
      revokedAt: now,
    };
  });

  fastify.post<{ Params: { id: string } }>('/api/agent/ops/tasks/:id/reject', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const run = await fastify.prisma.agentRun.findUnique({ where: { id: request.params.id }, select: { id: true, userId: true, queueType: true, status: true, approvalStatus: true } });
    if (!run) return reply.code(404).send({ error: 'AgentRun not found.' });
    if (run.userId === request.authUser.id) return reply.code(403).send({ error: 'Independent human review is required; the task requester cannot reject their own AgentRun.' });
    if (run.queueType !== 'reasoning') return reply.code(409).send({ error: 'Generic rejection cannot decide non-reasoning AgentRuns; use the isolated evaluation review boundary.', status: 'BLOCKED' });
    const now = new Date();
    const rejected = await fastify.prisma.$transaction(async (tx) => {
      const changed = await tx.agentRun.updateMany({ where: { id: request.params.id, status: 'queued', approvalStatus: 'pending' }, data: { approvalStatus: 'rejected', status: 'cancelled', error: 'Rejected by administrator.', completedAt: now } });
      if (changed.count !== 1) return false;
      await appendRunEvidence(tx, { runId: request.params.id, eventType: 'approval.rejected', actorId: request.authUser!.id, payload: { approvalStatus: 'rejected' } });
      return true;
    });
    if (!rejected) return reply.code(409).send({ error: 'AgentRun is not awaiting approval or was already decided.' });
    const rejectedRun = await fastify.prisma.agentRun.findUnique({ where: { id: request.params.id }, select: { userId: true } });
    if (rejectedRun) await publishAgentRunLifecycleEvent({ userId: rejectedRun.userId, taskId: request.params.id, eventType: 'task.rejected', status: 'cancelled' });
    return { success: true, status: 'rejected', taskId: request.params.id, approvedBy: request.authUser.id, decidedAt: now };
  });
  fastify.get('/api/agent/ops/knowledge', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    return { knowledge: await listBrainKnowledge() };
  });
  fastify.post<{ Body: { title: string; content: string; source?: string; category?: string; tags?: string[]; confidence?: number; priority?: number; expiresAt?: string } }>('/api/agent/ops/knowledge', {
    schema: {
      body: {
        type: 'object', required: ['title', 'content'], additionalProperties: false,
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 200 },
          content: { type: 'string', minLength: 20, maxLength: 12000 },
          source: { type: 'string', maxLength: 500 },
          category: { type: 'string', maxLength: 80 },
          tags: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 40 } },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          priority: { type: 'integer', minimum: 0, maximum: 100 },
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  }, async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const { expiresAt, ...input } = request.body;
    try {
      const item = await publishBrainKnowledge({ ...input, expiresAt: expiresAt ? new Date(expiresAt) : null });
      return reply.code(201).send({ success: true, knowledge: item });
    } catch (error) {
      return reply.code(400).send({ success: false, error: error instanceof Error ? error.message : 'Invalid knowledge item.' });
    }
  });
  fastify.get('/api/agent/ops/pa/status', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    const pa = getAgentPAStatus();
    if (!pa) return reply.code(503).send({ status: 'unavailable', error: 'PA observer has not started.' });
    return { pa };
  });
  fastify.get('/api/agent/ops/brains', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    return { brains: await listBrainHealth(), timestamp: new Date().toISOString() };
  });
  fastify.post('/api/agent/ops/brains/probe', {
    config: { rateLimit: { max: 1, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.authUser.role !== 'admin') return reply.code(403).send({ error: 'Administrator access is required.' });
    const brains = await probeAllBrains();
    return { brains, timestamp: new Date().toISOString() };
  });
  fastify.post<{ Body: DispatchBody }>('/api/agent/ops/tasks', {
    schema: { body: { type: 'object', required: ['objective'], additionalProperties: false, properties: {
      objective: { type: 'string', minLength: 5, maxLength: 20000 },
      taskId: { type: 'string', format: 'uuid' },
    } } },
  }, async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    try {
      const task = request.body.taskId
        ? await dispatchAutonomousTask(request.authUser.id, request.body.objective.trim(), undefined, undefined, request.body.taskId)
        : await dispatchAutonomousTask(request.authUser.id, request.body.objective.trim());
      return reply.code(202).send({ success: true, taskId: task.id, status: task.status, createdAt: task.createdAt });
    } catch (error) {
      fastify.log.error({ err: error }, 'Autonomous agent task enqueue failed');
      return reply.code(503).send({ status: 'failed', error: 'Task could not be queued. Inspect database and worker health.' });
    }
  });
  fastify.post<{ Body: OfflineSyncBody }>('/api/agent/ops/tasks/sync', {
    schema: { body: { type: 'object', required: ['tasks'], additionalProperties: false, properties: {
      tasks: { type: 'array', minItems: 1, maxItems: 20, items: {
        type: 'object', required: ['taskId', 'objective'], additionalProperties: false,
        properties: {
          taskId: { type: 'string', format: 'uuid' },
          objective: { type: 'string', minLength: 5, maxLength: 20000 },
        },
      } },
    } } },
  }, async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    let tasks: ReturnType<typeof normalizeOfflineTaskBatch>;
    try {
      tasks = normalizeOfflineTaskBatch(request.body.tasks);
    } catch (error) {
      return reply.code(400).send({ status: 'rejected', error: error instanceof Error ? error.message : 'Invalid offline sync batch.' });
    }
    const results = [];
    for (const taskInput of tasks) {
      try {
        const task = await dispatchAutonomousTask(request.authUser.id, taskInput.objective, undefined, undefined, taskInput.taskId);
        results.push({ taskId: task.id, status: task.status, accepted: true, createdAt: task.createdAt });
      } catch (error) {
        // Dispatch failures are ambiguous: a transaction may have committed before
        // the connection failed. Never report a definite rejection without proof.
        fastify.log.warn({ err: error, taskId: taskInput.taskId }, 'Offline task replay outcome is uncertain');
        results.push({ taskId: taskInput.taskId, status: 'uncertain', accepted: false });
      }
    }
    const accepted = results.filter((item) => item.accepted).length;
    return reply.code(accepted === results.length ? 202 : accepted > 0 ? 207 : 503).send({
      status: accepted === results.length ? 'accepted' : accepted > 0 ? 'partially_accepted' : 'unavailable',
      accepted,
      rejected: results.length - accepted,
      results,
      replaySafe: true,
    });
  });
  fastify.post<{ Body: OfflineSyncBody }>('/api/agent/ops/tasks/reconcile', {
    schema: { body: { type: 'object', required: ['tasks'], additionalProperties: false, properties: {
      tasks: { type: 'array', minItems: 1, maxItems: 20, items: {
        type: 'object', required: ['taskId', 'objective'], additionalProperties: false,
        properties: {
          taskId: { type: 'string', format: 'uuid' },
          objective: { type: 'string', minLength: 5, maxLength: 20000 },
        },
      } },
    } } },
  }, async (request, reply) => {
    if (!request.authUser?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    let tasks: ReturnType<typeof normalizeOfflineTaskBatch>;
    try {
      tasks = normalizeOfflineTaskBatch(request.body.tasks);
    } catch (error) {
      return reply.code(400).send({ status: 'rejected', error: error instanceof Error ? error.message : 'Invalid reconciliation batch.' });
    }
    try {
      const runs = await listAgentRunsByIds(request.authUser.id, tasks.map((task) => task.taskId));
      const byId = new Map(runs.map((run) => [run.id, run]));
      const results = tasks.map((task) => {
        const run = byId.get(task.taskId);
        if (!run) return { taskId: task.taskId, status: 'unresolved', accepted: false };
        if (run.objective !== task.objective) return { taskId: task.taskId, status: 'conflict', accepted: false };
        return { taskId: run.id, status: run.status, accepted: true, createdAt: run.createdAt };
      });
      return reply.code(200).send({ status: 'reconciled', results });
    } catch (error) {
      fastify.log.warn({ err: error }, 'Offline task exact-ID reconciliation unavailable');
      return reply.code(503).send({ status: 'uncertain', error: 'Exact task reconciliation is temporarily unavailable.' });
    }
  });
  fastify.get('/api/agent/ops/awareness', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });

    // Keep each observer independent: one failed probe must not erase evidence from
    // the other sources. A failed task query is never represented as an empty queue.
    const [runsResult, databaseResult, workerResult, queueResult] = await Promise.allSettled([
      listAgentRuns(request.authUser.id),
      fastify.prisma.$queryRawUnsafe('SELECT 1 AS ok'),
      Promise.resolve().then(() => getAgentTaskWorkerStatus()),
      fastify.prisma.$queryRawUnsafe<Array<{ status: string; count: number }>>(
        "SELECT status, COUNT(*)::int AS count FROM public.agent_runs WHERE queue_type = 'reasoning' GROUP BY status",
      ),
    ]);

    const taskRunsAvailable = runsResult.status === 'fulfilled';
    const databaseOnline = databaseResult.status === 'fulfilled'
      && Array.isArray(databaseResult.value)
      && databaseResult.value.length > 0;
    const workerAvailable = workerResult.status === 'fulfilled';
    const runs = taskRunsAvailable ? runsResult.value : [];
    const workerStatus = workerAvailable ? workerResult.value : {
      state: 'not_started' as const,
      queueClaimState: 'unknown' as const,
      lastClaimAttemptAt: null,
      lastSuccessfulClaimAt: null,
      lastClaimError: null,
      lastClaimErrorCode: null,
      workerId: null,
      startedAt: null,
      recoveryIntervalMs: null,
      listener: null,
      lastNotificationAt: null,
      lastNotificationPayload: null,
      lastRecoverySweepAt: null,
      lastClaimedTask: null,
      lastProcessedTask: null,
    };
    const workerReady = workerAvailable
      && workerStatus.state === 'running'
      && workerStatus.queueClaimState === 'ready'
      && workerStatus.lastSuccessfulClaimAt !== null
      && workerStatus.listener?.connected === true
      && workerStatus.listener.subscribed === true;
    const connectivity = taskRunsAvailable && databaseOnline && workerReady ? 'online' : 'degraded';
    const queueAvailable = queueResult.status === 'fulfilled';
    const queueCounts = queueAvailable
      ? Object.fromEntries(queueResult.value.map((row) => [row.status, row.count]))
      : {};
    const globalQueue = {
      available: queueAvailable,
      queued: typeof queueCounts.queued === 'number' ? queueCounts.queued : null,
      running: typeof queueCounts.running === 'number' ? queueCounts.running : null,
      failed: typeof queueCounts.failed === 'number' ? queueCounts.failed : null,
      cancelled: typeof queueCounts.cancelled === 'number' ? queueCounts.cancelled : null,
      total: queueAvailable ? Object.values(queueCounts).reduce((sum, count) => sum + (typeof count === 'number' ? count : 0), 0) : null,
    };

    if (!taskRunsAvailable) {
      fastify.log.warn({ err: runsResult.reason }, 'Operational awareness task source is unavailable');
    }
    if (databaseResult.status === 'rejected') {
      fastify.log.warn({ err: databaseResult.reason }, 'Operational awareness database probe failed');
    } else if (!databaseOnline) {
      fastify.log.warn('Operational awareness database probe returned no confirmation');
    }
    if (!workerAvailable) {
      fastify.log.warn({ err: workerResult.reason }, 'Operational awareness worker observer is unavailable');
    }

    return {
      ...buildUserAwarenessSnapshot(runs, workerStatus, connectivity),
      status: connectivity === 'online' ? 'online' : 'degraded',
      databaseConnectivity: databaseOnline ? 'online' : 'degraded',
      sources: {
        taskRuns: taskRunsAvailable ? 'available' : 'unavailable',
        database: databaseOnline ? 'available' : 'unavailable',
        worker: workerAvailable ? 'available' : 'unavailable',
        globalQueue: queueAvailable ? 'available' : 'unavailable',
      },
      globalQueue,
    };
  });
  // A mission detail read is always scoped to the authenticated owner. The evidence
  // chain is verified server-side, while raw payloads stay private; the timeline exposes
  // only a small metadata allowlist suitable for the phone-first mission surface.
  fastify.get<{ Params: { id: string } }>('/api/agent/ops/tasks/:id', async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid mission reference.' });
    const run = await fastify.prisma.agentRun.findFirst({
      where: { id: request.params.id, userId: user.id },
      select: {
        id: true, objective: true, status: true, approvalStatus: true, result: true, error: true,
        attempts: true, maxAttempts: true, createdAt: true, updatedAt: true, completedAt: true,
      },
    });
    if (!run) return reply.code(404).send({ error: 'Mission not found.' });
    const evidence = await fastify.prisma.agentRunEvidence.findMany({
      where: { runId: run.id },
      orderBy: { sequence: 'asc' },
      take: 501,
      select: { runId: true, sequence: true, eventType: true, actorId: true, payload: true, previousHash: true, hash: true, createdAt: true },
    });
    const truncated = evidence.length > 500;
    const integrity = verifyEvidenceChain(evidence);
    const summaryKeys = ['status', 'attempt', 'outcome', 'brain', 'provider', 'model', 'latencyMs', 'capability', 'childRunId', 'internalOnly', 'outboundDispatch'];
    const timeline = evidence.slice(0, 500).map((event) => {
      const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
        ? event.payload as Record<string, unknown> : {};
      const summary: Record<string, string | number | boolean> = {};
      for (const key of summaryKeys) {
        const value = payload[key];
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') summary[key] = value;
      }
      return { sequence: event.sequence, eventType: event.eventType, occurredAt: event.createdAt, summary };
    });
    return {
      mission: run,
      timeline,
      integrity: {
        valid: truncated ? null : integrity.valid,
        complete: !truncated,
        eventCount: timeline.length,
        firstInvalidSequence: integrity.firstInvalidSequence,
        finalHash: truncated ? null : integrity.finalHash,
      },
    };
  });

  // AI Inspector evidence is exposed only after both the report digest and the
  // complete AgentRun evidence chain have been checked server-side.
  fastify.get<{ Params: { id: string } }>('/api/agent/ops/tasks/:id/inspector-evidence', async (request, reply) => {
    const user = request.authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (!PA_DELEGATION_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid mission reference.' });
    const run = await fastify.prisma.agentRun.findFirst({
      where: { id: request.params.id, userId: user.id },
      select: { id: true, status: true, createdAt: true, completedAt: true },
    });
    if (!run) return reply.code(404).send({ error: 'Mission not found.' });
    const evidence = await fastify.prisma.agentRunEvidence.findMany({
      where: { runId: run.id },
      orderBy: { sequence: 'asc' },
      take: 501,
      select: { runId: true, sequence: true, eventType: true, actorId: true, payload: true, previousHash: true, hash: true, createdAt: true },
    });
    const truncated = evidence.length > 500;
    const integrity = verifyEvidenceChain(evidence);
    const reports = evidence.slice(0, 500)
      .filter((event) => {
        if (event.eventType !== 'pa.capability.executed' || !event.payload
          || typeof event.payload !== 'object' || Array.isArray(event.payload)) return false;
        return (event.payload as Record<string, unknown>).capability === 'ai-inspector.inspect';
      })
      .map((event) => {
        const verified = verifyAIInspectorEvidenceDigest(event);
        const payload = verified.payload && typeof verified.payload === 'object' && !Array.isArray(verified.payload)
          ? verified.payload as Record<string, unknown> : {};
        return {
          evidenceId: event.sequence,
          sequence: event.sequence,
          recordedAt: event.createdAt,
          report: typeof payload.report === 'string' ? payload.report : null,
          reportSource: typeof payload.reportSource === 'string' ? payload.reportSource : null,
          reportDigest: typeof payload.reportDigest === 'string' ? payload.reportDigest : null,
          digestVerified: payload.reportDigestVerified === true,
          reportSourceVerified: false,
          exitCode: payload.reportExitCode === 0 || payload.reportExitCode === 1 ? payload.reportExitCode : null,
          findings: Array.isArray(payload.findings) ? payload.findings : [],
        };
      });
    return {
      mission: { id: run.id, status: run.status, createdAt: run.createdAt, completedAt: run.completedAt },
      reports,
      integrity: {
        valid: truncated ? null : integrity.valid,
        complete: !truncated,
        eventCount: Math.min(evidence.length, 500),
        firstInvalidSequence: truncated ? null : integrity.firstInvalidSequence,
        finalHash: truncated ? null : integrity.finalHash,
      },
      provenance: {
        sourceAuthenticityVerified: false,
        note: 'A matching report digest proves content consistency only; it does not authenticate the report source or execution environment.',
      },
    };
  });

  fastify.get('/api/agent/ops/tasks', async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ error: 'Sign in to continue.' });
    return { tasks: await listAgentRuns(request.authUser.id) };
  });
};
