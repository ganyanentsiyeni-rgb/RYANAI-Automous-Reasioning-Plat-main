import Fastify, { type FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const paService = vi.hoisted(() => ({
  createPADelegation: vi.fn(), listPADelegations: vi.fn(), getPADelegation: vi.fn(),
  approvePADelegation: vi.fn(), rejectPADelegation: vi.fn(), linkPACommsRun: vi.fn(),
}));
const comms = vi.hoisted(() => ({ enqueueCommsAssistRun: vi.fn(), buildPADelegationCommsObjective: vi.fn(({ objective }: { objective: string }) => objective) }));
const genx = vi.hoisted(() => ({ evaluateGenXSecurityEvent: vi.fn() }));
const database = vi.hoisted(() => ({
  agentRun: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  agentRunEvidence: { findMany: vi.fn() },
  systemTelemetry: { create: vi.fn() },
  $transaction: vi.fn(),
}));
const evidence = vi.hoisted(() => ({ appendRunEvidence: vi.fn(), verifyEvidenceChain: vi.fn() }));
const evaluation = vi.hoisted(() => ({ approveRyanAIEvaluationRun: vi.fn() }));
const providerHealth = vi.hoisted(() => ({
  probeConfiguredProviders: vi.fn(),
  probeConfiguredBrainRoles: vi.fn(),
  RYANAI_PROVIDER_PROBE_IDS: ['openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'orca'] as const,
}));
const operations = vi.hoisted(() => ({
  dispatchAutonomousTask: vi.fn(),
  listAgentRuns: vi.fn(),
  listAgentRunsByIds: vi.fn(),
  listBrainHealth: vi.fn(),
  probeAllBrains: vi.fn(),
  listBrainKnowledge: vi.fn(),
  publishBrainKnowledge: vi.fn(),
  publishAgentRunLifecycleEvent: vi.fn(),
}));
vi.mock('../../agent/operations.js', () => operations);
vi.mock('../../agent/providerHealth.js', () => providerHealth);
vi.mock('../../agent/engineeringEvidence.js', () => evidence);
vi.mock('../../agent/evaluationApproval.js', () => evaluation);
vi.mock('../../agent/paDelegationService.js', () => paService);
vi.mock('../comms/agentRuns.js', () => comms);
vi.mock('../../security/genxPolicy.js', () => genx);
vi.mock('../../agent/knowledgeAgent.js', () => ({
  listBrainKnowledge: operations.listBrainKnowledge,
  publishBrainKnowledge: operations.publishBrainKnowledge,
}));
import { agentOperationsRoutes } from './agentOperations.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = Fastify();
  app.decorate('prisma', database as never);
  app.decorateRequest('authUser', null);
  app.addHook('onRequest', async (request) => {
    const id = request.headers['x-test-user'];
    const role = request.headers['x-test-role'];
    (request as unknown as { authUser: unknown }).authUser = id ? { id: String(id), role: role === 'admin' ? 'admin' : 'user', isOwner: request.headers['x-test-owner'] === 'true' } : null;
  });
  await app.register(agentOperationsRoutes);
});
afterAll(() => app.close());
beforeEach(() => {
  vi.stubEnv('RYANAI_PROVIDER_PROBE_EVIDENCE_ENABLED', 'false');
  vi.clearAllMocks();
  providerHealth.probeConfiguredBrainRoles.mockResolvedValue([]);
  database.$transaction.mockImplementation((callback: (tx: unknown) => Promise<unknown>) => callback({ agentRun: { updateMany: database.agentRun.updateMany } }));
  evidence.appendRunEvidence.mockResolvedValue({ id: 'evidence-1' });
  evidence.verifyEvidenceChain.mockReturnValue({ valid: true, eventCount: 1, firstInvalidSequence: null, finalHash: 'verified-hash' });
  genx.evaluateGenXSecurityEvent.mockImplementation((event: { action: string; toolName: string }) => {
    if (event.action === 'EXECUTE') return { decision: 'DENY', ruleId: 'GX-EXEC-001', reason: 'Execution is denied.', severity: 'CRITICAL' };
    if (event.action === 'CREATE' || event.action === 'UPDATE') return { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-HIL-001', reason: 'Human approval required.', severity: 'HIGH' };
    if (event.toolName === 'api_reasoning_request') return { decision: 'ALLOW', ruleId: 'GX-HUMAN-REASONING-001', reason: 'Approved provider reasoning.', severity: 'LOW' };
    return { decision: 'ALLOW', ruleId: 'GX-READ-001', reason: 'Read-only access.', severity: 'LOW' };
  });
});

describe('agent operations routes', () => {
  it('exposes only sanitized three-brain runtime configuration to administrators', async () => {
    const denied = await app.inject({
      method: 'GET', url: '/api/agent/ops/brains/configuration',
      headers: { 'x-test-user': 'user-1' },
    });
    expect(denied.statusCode).toBe(403);

    vi.stubEnv('PRIMARY_REASONING_MODEL', 'nvidia-test-model');
    vi.stubEnv('NVIDIA_API_KEY', 'nvidia-secret-must-not-leak');
    vi.stubEnv('SECONDARY_REASONING_MODEL', 'qwen-test-model');
    vi.stubEnv('QWEN_API_KEY', '');
    vi.stubEnv('LOGIC_REASONING_MODEL', 'logic-test-model');
    vi.stubEnv('OPENAI_API_KEY', 'openai-secret-must-not-leak');

    const allowed = await app.inject({
      method: 'GET', url: '/api/agent/ops/brains/configuration',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().roles).toEqual([
      { brain: 'primary', provider: 'nvidia', adapter: 'openai-compatible', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'nvidia-test-model', credentialConfigured: true, configurationStatus: 'configured' },
      { brain: 'secondary', provider: 'qwen', adapter: 'openai-compatible', endpoint: 'https://api.together.xyz/v1', model: 'qwen-test-model', credentialConfigured: false, configurationStatus: 'incomplete' },
      { brain: 'logic', provider: 'logic', adapter: 'openai-compatible', endpoint: 'https://api.openai.com/v1', model: 'logic-test-model', credentialConfigured: true, configurationStatus: 'configured' },
    ]);
    expect(JSON.stringify(allowed.json())).not.toContain('nvidia-secret-must-not-leak');
    expect(JSON.stringify(allowed.json())).not.toContain('openai-secret-must-not-leak');
    expect(allowed.json().policy).toEqual({ automaticFallback: false, logicIsIndependentRole: true, gigachat: 'evaluation_only', orca: 'evaluation_only' });

    vi.stubEnv('PRIMARY_REASONING_PROVIDER', 'ollama');
    vi.stubEnv('OLLAMA_BASE_URL', 'http://127.0.0.1:11434/v1');
    const local = await app.inject({
      method: 'GET', url: '/api/agent/ops/brains/configuration',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
    });
    expect(local.json().roles[0]).toMatchObject({
      brain: 'primary', provider: 'ollama', adapter: 'ollama',
      endpoint: 'http://127.0.0.1:11434/v1',
    });
  });

  it('validates provider candidates server-side without activating or persisting them', async () => {
    const denied = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'user-1' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'test-model' },
    });
    expect(denied.statusCode).toBe(403);

    vi.stubEnv('NVIDIA_API_KEY', 'validation-secret-must-not-leak');
    vi.stubEnv('NVIDIA_MODEL_ALLOWLIST', 'candidate-model');
    const valid = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'candidate-model' },
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toMatchObject({ valid: true, activation: 'not_activated', brain: 'primary', provider: 'nvidia', credentialConfigured: true });
    expect(JSON.stringify(valid.json())).not.toContain('validation-secret-must-not-leak');

    vi.stubEnv('QWEN_MODEL_ALLOWLIST', 'qwen-candidate');
    const missingCredential = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'secondary', provider: 'qwen', endpoint: 'https://api.together.xyz/v1', model: 'qwen-candidate' },
    });
    expect(missingCredential.json()).toMatchObject({ valid: true, activation: 'not_activated', credentialConfigured: false, readyForActivation: false });
    expect(missingCredential.json().reasons.join(' ')).toMatch(/Netlify secret management/i);

    vi.stubEnv('OLLAMA_MODEL_ALLOWLIST', 'qwen3:8b');
    // An unrelated provider's invalid URL must not prevent Ollama candidate validation.
    const previousAnthropicEndpoint = process.env.ANTHROPIC_API_ENDPOINT;
    vi.stubEnv('ANTHROPIC_API_ENDPOINT', 'not-a-valid-url');
    const localOllama = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'secondary', provider: 'ollama', endpoint: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' },
    });
    expect(localOllama.json().valid, `Ollama candidate validation rejected the proposal: ${JSON.stringify(localOllama.json())}`).toBe(true);
    expect(localOllama.json()).toMatchObject({ provider: 'ollama', adapter: 'ollama', endpoint: 'http://127.0.0.1:11434/v1' });
    if (previousAnthropicEndpoint === undefined) {
      delete process.env.ANTHROPIC_API_ENDPOINT;
    } else {
      vi.stubEnv('ANTHROPIC_API_ENDPOINT', previousAnthropicEndpoint);
    }
    const controlCharacterModel = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'secondary', provider: 'ollama', endpoint: 'http://127.0.0.1:11434/v1', model: 'bad\u0001model' },
    });
    expect(controlCharacterModel.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(controlCharacterModel.json().reasons.join(' ')).toMatch(/control characters/i);

    const queryUrl = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://integrate.api.nvidia.com/v1?token=private', model: 'candidate-model' },
    });
    expect(queryUrl.json().valid).toBe(false);
    expect(JSON.stringify(queryUrl.json())).not.toContain('private');

    const unsupported = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'deepseek', endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    });
    expect(unsupported.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(unsupported.json().reasons.join(' ')).toMatch(/not supported/i);

    const evaluationOnlyProvider = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'logic', provider: 'gigachat', endpoint: 'https://api.giga.chat/v1', model: 'GigaChat' },
    });
    expect(evaluationOnlyProvider.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(evaluationOnlyProvider.json().reasons.join(' ')).toMatch(/not supported/i);

    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'candidate-logic-model');
    const supportedLogicAlias = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'logic', provider: 'openai-compatible', endpoint: 'https://api.openai.com/v1', model: 'candidate-logic-model' },
    });
    expect(supportedLogicAlias.json()).toMatchObject({
      valid: true, brain: 'logic', provider: 'openai-compatible',
      endpoint: 'https://api.openai.com/v1', model: 'candidate-logic-model',
    });

    vi.stubEnv('OPENAI_API_KEY', 'openai-only-must-not-authorize-grok');
    vi.stubEnv('GROK_API_KEY', '');
    vi.stubEnv('XAI_API_KEY', '');
    const grokWithoutGrokCredential = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'logic', provider: 'grok', endpoint: 'https://api.x.ai/v1', model: 'grok-candidate' },
    });
    expect(grokWithoutGrokCredential.json()).toMatchObject({
      valid: true, provider: 'grok', credentialConfigured: false, readyForActivation: false,
    });
    expect(grokWithoutGrokCredential.json().reasons.join(' ')).toMatch(/Netlify secret management/i);
    expect(JSON.stringify(grokWithoutGrokCredential.json())).not.toContain('openai-only-must-not-authorize-grok');

    vi.stubEnv('GROK_MODEL_ALLOWLIST', 'grok-approved-model');
    const grokOutsideRegistryAllowlist = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'logic', provider: 'grok', endpoint: 'https://api.x.ai/v1', model: 'grok-unapproved-model' },
    });
    expect(grokOutsideRegistryAllowlist.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(grokOutsideRegistryAllowlist.json().reasons.join(' ')).toMatch(/registry allowlist/i);
    vi.stubEnv('GROK_MODEL_ALLOWLIST', '');

    vi.stubEnv('NVIDIA_MODEL_ALLOWLIST', 'nvidia-approved-model');
    const nvidiaOutsideRegistryAllowlist = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'nvidia-unapproved-model' },
    });
    expect(nvidiaOutsideRegistryAllowlist.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(nvidiaOutsideRegistryAllowlist.json().reasons.join(' ')).toMatch(/provider model allowlist/i);
    vi.stubEnv('NVIDIA_MODEL_ALLOWLIST', '');

    vi.stubEnv('QWEN_API_KEY', 'qwen-validation-key');
    vi.stubEnv('QWEN_MODEL_ALLOWLIST', 'qwen-approved-model');
    const qwenOutsideRegistryAllowlist = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'secondary', provider: 'qwen', endpoint: 'https://api.together.xyz/v1', model: 'qwen-unapproved-model' },
    });
    expect(qwenOutsideRegistryAllowlist.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(qwenOutsideRegistryAllowlist.json().reasons.join(' ')).toMatch(/provider model allowlist/i);
    vi.stubEnv('QWEN_MODEL_ALLOWLIST', '');

    const malformed = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'not a URL', model: 'candidate-model' },
    });
    expect(malformed.json().valid).toBe(false);

    const insecureRemote = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'http://models.example.test/v1', model: 'candidate-model' },
    });
    expect(insecureRemote.json().reasons.join(' ')).toMatch(/HTTPS/i);

    const credentialInUrl = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://user:secret@models.example.test/v1', model: 'candidate-model' },
    });
    expect(credentialInUrl.json().valid).toBe(false);
    expect(JSON.stringify(credentialInUrl.json())).not.toContain('secret');

    const credentialBody = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'primary', provider: 'nvidia', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'candidate-model', apiKey: 'do-not-accept' },
    });
    expect(credentialBody.json()).toMatchObject({ valid: false, activation: 'not_activated' });
    expect(JSON.stringify(credentialBody.json())).not.toContain('do-not-accept');

    const ollamaWrongPort = await app.inject({
      method: 'POST', url: '/api/agent/ops/brains/configuration/validate',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { brain: 'secondary', provider: 'ollama', endpoint: 'http://host.docker.internal:11435/v1', model: 'qwen3:8b' },
    });
    expect(ollamaWrongPort.json().valid).toBe(false);
    expect(database.systemTelemetry.create).not.toHaveBeenCalled();
  });

  it('restricts live provider inference probes to administrators', async () => {
    const denied = await app.inject({
      method: 'POST', url: '/api/agent/ops/providers/probe',
      headers: { 'x-test-user': 'user-1' },
    });
    expect(denied.statusCode).toBe(403);
    expect(providerHealth.probeConfiguredProviders).not.toHaveBeenCalled();

    providerHealth.probeConfiguredProviders.mockResolvedValue([
      { providerId: 'nvidia', status: 'HEALTHY', model: 'nvidia-test', latencyMs: 125, checkedAt: new Date().toISOString(), lastError: null },
      { providerId: 'ollama', status: 'UNCONFIGURED', model: null, latencyMs: null, checkedAt: new Date().toISOString(), lastError: 'Not configured.' },
    ]);
    const allowed = await app.inject({
      method: 'POST', url: '/api/agent/ops/providers/probe',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().summary).toEqual({ total: 2, healthy: 1, unconfigured: 1, degraded: 0, deferred: 0 });
    expect(allowed.json().deferredProviders).toEqual([]);
    expect(providerHealth.probeConfiguredProviders).toHaveBeenCalledTimes(1);
    expect(providerHealth.probeConfiguredBrainRoles).toHaveBeenCalledTimes(1);
    expect(allowed.json().brainRoles).toEqual([]);
    expect(providerHealth.probeConfiguredProviders).toHaveBeenCalledWith(process.env, undefined, ['openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'orca']);
    expect(database.systemTelemetry.create).not.toHaveBeenCalled();
  });

  it('persists one sanitized append-only evidence row per provider only when explicitly enabled', async () => {
    vi.stubEnv('RYANAI_PROVIDER_PROBE_EVIDENCE_ENABLED', 'true');
    providerHealth.probeConfiguredProviders.mockResolvedValue([
      {
        providerId: 'nvidia', status: 'HEALTHY', model: 'nvidia-test', latencyMs: 125,
        checkedAt: '2026-12-05T20:00:00.000Z', lastError: null,
        endpointReachable: true, modelCount: 3, modelAvailable: true,
      },
      {
        providerId: 'ollama', status: 'DEGRADED', model: 'local-test', latencyMs: 45,
        checkedAt: '2026-12-05T20:00:01.000Z', lastError: 'Provider inference probe failed.',
      },
    ]);
    database.systemTelemetry.create.mockResolvedValue({ id: 'telemetry-1' });

    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/providers/probe',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
    });

    expect(response.statusCode).toBe(200);
    expect(database.systemTelemetry.create).toHaveBeenCalledTimes(2);
    expect(database.systemTelemetry.create).toHaveBeenCalledWith({
      data: {
        status: 'provider_probe',
        recordedAt: new Date('2026-12-05T20:00:00.000Z'),
        payload: {
          schemaVersion: 'ryanai-provider-probe/v1', providerId: 'nvidia', outcome: 'HEALTHY',
          model: 'nvidia-test', checkedAt: '2026-12-05T20:00:00.000Z', latencyMs: 125,
          error: null, endpointReachable: true, modelCount: 3, modelAvailable: true,
          fallbackPerformed: false,
        },
      },
    });
    const serialized = JSON.stringify(database.systemTelemetry.create.mock.calls);
    expect(serialized).not.toContain('http://');
    expect(serialized).not.toContain('https://');
    expect(serialized).not.toContain('secret');
  });

  it('denies knowledge publication to authenticated non-admin users', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/knowledge',
      headers: { 'x-test-user': 'user-1' },
      payload: { title: 'Platform policy', content: 'A sufficiently detailed knowledge record for the platform.' },
    });
    expect(response.statusCode).toBe(403);
    expect(operations.publishBrainKnowledge).not.toHaveBeenCalled();
  });
  it('allows admins to publish knowledge for all reasoning brains', async () => {
    operations.publishBrainKnowledge.mockResolvedValue({ id: 'knowledge-1', title: 'Platform policy' });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/knowledge',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' },
      payload: { title: 'Platform policy', content: 'A sufficiently detailed knowledge record for the platform.', tags: ['security'] },
    });
    expect(response.statusCode).toBe(201);
    expect(operations.publishBrainKnowledge).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Platform policy', tags: ['security'], expiresAt: null,
    }));
  });
  it('lists shared knowledge only for administrators', async () => {
    const denied = await app.inject({ method: 'GET', url: '/api/agent/ops/knowledge', headers: { 'x-test-user': 'user-1' } });
    expect(denied.statusCode).toBe(403);
    operations.listBrainKnowledge.mockResolvedValue([{ id: 'knowledge-1' }]);
    const allowed = await app.inject({ method: 'GET', url: '/api/agent/ops/knowledge', headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' } });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().knowledge).toHaveLength(1);
  });

  it('returns a server-timestamped brain snapshot to an authenticated member', async () => {
    operations.listBrainHealth.mockResolvedValue([
      { brain: 'primary', status: 'HEALTHY', checkedAt: new Date(), lastSuccessAt: new Date() },
    ]);
    const before = Date.now();
    const response = await app.inject({
      method: 'GET',
      url: '/api/agent/ops/brains',
      headers: { 'x-test-user': 'user-1' },
    });
    const timestamp = Date.parse(response.json().timestamp);
    expect(response.statusCode).toBe(200);
    expect(Number.isFinite(timestamp)).toBe(true);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(Date.now());
    expect(response.json().brains).toHaveLength(1);
  });

  it('restricts live provider probes to administrators', async () => {
    const denied = await app.inject({ method: 'POST', url: '/api/agent/ops/brains/probe', headers: { 'x-test-user': 'user-1' } });
    expect(denied.statusCode).toBe(403);
    expect(operations.probeAllBrains).not.toHaveBeenCalled();
    operations.probeAllBrains.mockResolvedValue([{ brain: 'primary', status: 'HEALTHY' }]);
    const allowed = await app.inject({ method: 'POST', url: '/api/agent/ops/brains/probe', headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' } });
    expect(allowed.statusCode).toBe(200);
    expect(operations.probeAllBrains).toHaveBeenCalledTimes(1);
  });

  it('reports provider attempts and degraded reasoning without changing AgentRun status', async () => {
    const runId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const createdAt = new Date('2026-12-04T12:00:00.000Z');
    database.agentRun.findFirst.mockResolvedValue({
      id: runId, status: 'completed', approvalStatus: 'approved', createdAt,
    });
    database.agentRunEvidence.findMany.mockResolvedValue([
      { sequence: 1, eventType: 'provider.attempt.failed', payload: { brain: 'secondary', provider: 'qwen', outcome: 'failure', fallback: false }, createdAt },
      { sequence: 2, eventType: 'provider.attempt.completed', payload: { brain: 'logic', provider: 'openai', outcome: 'success', fallback: true, fallbackFrom: 'qwen', fallbackTo: 'openai' }, createdAt },
      { sequence: 3, eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'standalone_logic', failedBrains: ['primary', 'secondary'], availableBrains: ['logic'], verified: false }, createdAt },
      { sequence: 4, eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'verification_failed', failedBrains: [], availableBrains: ['primary', 'secondary', 'logic'], verified: false }, createdAt },
    ]);
    const response = await app.inject({
      method: 'GET',
      url: '/api/agent/ops/tasks/' + runId + '/provider-attempts',
      headers: { 'x-test-user': 'user-1' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      run: { id: runId, executionStatus: 'completed' },
      summary: { total: 2, succeeded: 1, failedOrBlocked: 1, degradedRuns: 1, fallbackEvents: 2 },
      degradedEvents: [
        { eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'standalone_logic' } },
        { eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'verification_failed' } },
      ],
      fallbackEvents: [
        { eventType: 'provider.attempt.completed', payload: { fallback: true, fallbackFrom: 'qwen', fallbackTo: 'openai' } },
        { eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'standalone_logic' } },
      ],
    });
    expect(response.json().attempts).toHaveLength(2);
    expect(database.agentRunEvidence.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { runId, eventType: { in: ['provider.attempt.completed', 'provider.attempt.failed', 'reasoning.degraded'] } },
    }));
    expect(database.agentRun.updateMany).not.toHaveBeenCalled();
  });

  it('requires authentication before reading mission detail', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/agent/ops/tasks/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101' });
    expect(response.statusCode).toBe(401);
    expect(database.agentRun.findFirst).not.toHaveBeenCalled();
  });

  it('does not disclose another owner mission or its evidence', async () => {
    database.agentRun.findFirst.mockResolvedValue(null);
    const response = await app.inject({
      method: 'GET',
      url: '/api/agent/ops/tasks/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
      headers: { 'x-test-user': 'user-2' },
    });
    expect(response.statusCode).toBe(404);
    expect(database.agentRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', userId: 'user-2' },
    }));
    expect(database.agentRunEvidence.findMany).not.toHaveBeenCalled();
  });

  it('returns a redacted, integrity-checked mission timeline for its owner', async () => {
    const runId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const createdAt = new Date('2026-12-08T20:00:00.000Z');
    database.agentRun.findFirst.mockResolvedValue({
      id: runId, objective: 'Inspect the API', status: 'completed', approvalStatus: 'approved',
      result: { synthesis: 'Verified result' }, error: null, attempts: 1, maxAttempts: 3,
      createdAt, updatedAt: createdAt, completedAt: createdAt,
    });
    database.agentRunEvidence.findMany.mockResolvedValue([{
      runId, sequence: 1, eventType: 'task.completed', actorId: 'user-1',
      payload: { status: 'completed', attempt: 1, output: 'private raw output', secret: 'must-not-leak' },
      previousHash: null, hash: 'event-hash', createdAt,
    }]);
    const response = await app.inject({
      method: 'GET', url: '/api/agent/ops/tasks/' + runId,
      headers: { 'x-test-user': 'user-1' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      mission: { id: runId, objective: 'Inspect the API', status: 'completed', approvalStatus: 'approved' },
      timeline: [{ sequence: 1, eventType: 'task.completed', summary: { status: 'completed', attempt: 1 } }],
      integrity: { valid: true, complete: true, eventCount: 1, finalHash: 'verified-hash' },
    });
    expect(JSON.stringify(response.json())).not.toContain('private raw output');
    expect(JSON.stringify(response.json())).not.toContain('must-not-leak');
    expect(evidence.verifyEvidenceChain).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ runId, sequence: 1, hash: 'event-hash' }),
    ]));
  });

  it('returns Inspector reports only with separate digest and evidence-chain integrity results', async () => {
    const runId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const report = 'AI Inspector report: one reviewed finding.';
    const reportDigest = createHash('sha256').update(report, 'utf8').digest('hex');
    const createdAt = new Date('2026-12-09T06:00:00.000Z');
    database.agentRun.findFirst.mockResolvedValue({ id: runId, status: 'completed', createdAt, completedAt: createdAt });
    database.agentRunEvidence.findMany.mockResolvedValue([{
      runId, sequence: 7, eventType: 'pa.capability.executed', actorId: 'pa-worker',
      payload: {
        capability: 'ai-inspector.inspect', report, reportSource: 'scripts/ai-inspector-audit.mjs',
        reportDigest, reportExitCode: 1, findings: [{ id: 'F-1', severity: 'high', message: 'Review required.' }],
      },
      previousHash: 'previous-hash', hash: 'event-hash', createdAt,
    }]);
    evidence.verifyEvidenceChain.mockReturnValue({ valid: true, eventCount: 1, firstInvalidSequence: null, finalHash: 'verified-chain-hash' });

    const response = await app.inject({
      method: 'GET', url: '/api/agent/ops/tasks/' + runId + '/inspector-evidence',
      headers: { 'x-test-user': 'user-1' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      mission: { id: runId, status: 'completed' },
      reports: [{
        sequence: 7, report, reportSource: 'scripts/ai-inspector-audit.mjs',
        reportDigest, digestVerified: true, reportSourceVerified: false, exitCode: 1,
      }],
      integrity: { valid: true, complete: true, eventCount: 1, finalHash: 'verified-chain-hash' },
      provenance: { sourceAuthenticityVerified: false },
    });
    expect(evidence.verifyEvidenceChain).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ runId, sequence: 7, hash: 'event-hash' }),
    ]));
    expect(database.agentRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: runId, userId: 'user-1' },
    }));
  });

  it('does not expose Inspector evidence for another owner', async () => {
    const runId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    database.agentRun.findFirst.mockResolvedValue(null);
    const response = await app.inject({
      method: 'GET', url: '/api/agent/ops/tasks/' + runId + '/inspector-evidence',
      headers: { 'x-test-user': 'user-2' },
    });
    expect(response.statusCode).toBe(404);
    expect(database.agentRunEvidence.findMany).not.toHaveBeenCalled();
  });

  it('requires authentication before dispatch', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/agent/ops/tasks', payload: { objective: 'Run a test task' } });
    expect(response.statusCode).toBe(401);
    expect(operations.dispatchAutonomousTask).not.toHaveBeenCalled();
  });
  it('queues work for the authenticated user without waiting for model execution', async () => {
    operations.dispatchAutonomousTask.mockResolvedValue({ id: 'run-1', status: 'queued', createdAt: new Date('2026-10-30T08:00:00.000Z') });
    const response = await app.inject({ method: 'POST', url: '/api/agent/ops/tasks', headers: { 'x-test-user': 'user-1' }, payload: { objective: 'Analyze this architecture' } });
    expect(response.statusCode).toBe(202);
    expect(operations.dispatchAutonomousTask).toHaveBeenCalledWith('user-1', 'Analyze this architecture');
    expect(response.json()).toMatchObject({ taskId: 'run-1', status: 'queued' });
  });
  it('rejects unsupported AgentRun capabilities before Gen-X evaluation or persistence', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'owner-1', 'x-test-owner': 'true' },
      payload: { objective: 'Inspect the API and propose a patch.', capabilities: ['repository.inspect', 'patch.propose', 'comms.task.create'] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'Requested capabilities are not implemented by the RyanAI AgentRun worker.',
      unsupportedCapabilities: ['patch.propose'],
    });
    expect(paService.createPADelegation).not.toHaveBeenCalled();
    expect(paService.approvePADelegation).not.toHaveBeenCalled();
    expect(genx.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
  });

  it('rejects PA delegation creation when the required internal Comms scope is missing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'owner-1', 'x-test-owner': 'true' },
      payload: { objective: 'Inspect the API and prepare a reviewed recommendation.', capabilities: ['repository.inspect'] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('Every PA delegation must include comms.task.create');
    expect(paService.createPADelegation).not.toHaveBeenCalled();
    expect(genx.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
  });

  it('creates a pending delegation and never substitutes Gen-X ALLOW for human approval', async () => {
    paService.createPADelegation.mockResolvedValue({
      delegation: { id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', createdAt: new Date('2026-11-08T00:00:00.000Z') },
      run: { id: 'run-1' },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'user-1', 'x-test-owner': 'true' },
      payload: { objective: 'Inspect the API health and prepare a reviewed recommendation.', capabilities: ['repository.inspect', 'comms.task.create'] },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ delegationId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', taskId: 'run-1', status: 'pending_approval' });
    expect(paService.createPADelegation).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: 'user-1',
      objective: 'Inspect the API health and prepare a reviewed recommendation.',
      capabilities: ['repository.inspect', 'comms.task.create'],
    }));
    expect(paService.approvePADelegation).not.toHaveBeenCalled();
  });

  it('rejects internal Comms and deployment scopes for authenticated non-owners', async () => {
    const commsResponse = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'user-1' },
      payload: { objective: 'Create an internal Comms task for this objective.', capabilities: ['comms.task.create'] },
    });
    const deployResponse = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'user-1' },
      payload: { objective: 'PUSH DEPLOY after all checks pass.', capabilities: ['deployment.execute', 'comms.task.create'] },
    });
    expect(commsResponse.statusCode).toBe(403);
    expect(deployResponse.statusCode).toBe(403);
    expect(paService.createPADelegation).not.toHaveBeenCalled();
    expect(genx.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
  });

  it('passes verified owner authority and explicit confirmation into Gen-X for owner scopes', async () => {
    genx.evaluateGenXSecurityEvent.mockImplementation((event: { ownerAuthorized?: boolean; ownerConfirmed?: boolean; action: string }) =>
      event.ownerAuthorized && (event.action !== 'CREATE' || event.ownerConfirmed)
        ? { decision: 'ALLOW', ruleId: 'GX-OWNER-TEST', reason: 'Verified owner test policy.', severity: 'HIGH' }
        : { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-HIL-001', reason: 'Human approval required.', severity: 'HIGH' },
    );
    paService.createPADelegation.mockResolvedValue({
      delegation: { id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', createdAt: new Date('2026-11-08T00:00:00.000Z') },
      run: { id: 'run-1' },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'owner-1', 'x-test-owner': 'true' },
      payload: { objective: 'Create an internal Comms task to coordinate the PUSH DEPLOY readiness review.', capabilities: ['comms.task.create'] },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ status: 'pending_approval' });
    expect(paService.approvePADelegation).not.toHaveBeenCalled();
    expect(genx.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      principal: 'owner-1', ownerAuthorized: true, ownerConfirmed: true,
    }));
  });

  it('denies PA capabilities that Gen-X marks as arbitrary execution', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations',
      headers: { 'x-test-user': 'owner-1', 'x-test-owner': 'true' },
      payload: { objective: 'Run tests directly on the host machine.', capabilities: ['tests.run', 'comms.task.create'] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().unsupportedCapabilities).toEqual(['tests.run']);
    expect(paService.createPADelegation).not.toHaveBeenCalled();
  });

  it('refuses approval of an existing delegation with unsupported AgentRun capabilities', async () => {
    paService.getPADelegation.mockResolvedValue({
      id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
      objective: 'Inspect the API and propose a patch.',
      requestedCapabilities: ['patch.propose', 'comms.task.create'],
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101/approve',
      headers: { 'x-test-user': 'user-1', 'x-test-owner': 'true' },
      payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().unsupportedCapabilities).toEqual(['patch.propose']);
    expect(paService.approvePADelegation).not.toHaveBeenCalled();
    expect(genx.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
  });

  it('refuses approval of a legacy PA delegation without the required internal Comms scope', async () => {
    paService.getPADelegation.mockResolvedValue({
      id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
      objective: 'Inspect the API and prepare a reviewed recommendation.',
      requestedCapabilities: ['repository.inspect'],
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101/approve',
      headers: { 'x-test-user': 'user-1', 'x-test-owner': 'true' },
      payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('required internal Comms capability is missing');
    expect(paService.approvePADelegation).not.toHaveBeenCalled();
    expect(comms.enqueueCommsAssistRun).not.toHaveBeenCalled();
  });

  it('approves a pending delegation only after Gen-X permits configured-provider reasoning', async () => {
    paService.getPADelegation.mockResolvedValue({
      id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
      objective: 'Inspect the API health and prepare a reviewed recommendation.',
      requestedCapabilities: ['repository.inspect', 'comms.task.create'],
    });
    comms.enqueueCommsAssistRun.mockResolvedValue({ runId: 'comms_assist_1', status: 'queued', replayed: false, notified: true });
    paService.linkPACommsRun.mockResolvedValue({ commsRunId: 'comms_assist_1' });
    paService.approvePADelegation.mockImplementation(async (...args: unknown[]) => {
      const afterApproval = args[4] as (context: { ownerUserId: string; delegationId: string; runId: string; objective: string }) => Promise<{ commsRunId: string; commsStatus: string }>;
      const commsLink = await afterApproval({
        ownerUserId: 'user-1',
        delegationId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
        runId: 'run-1',
        objective: 'Inspect the API health and prepare a reviewed recommendation.',
      });
      return {
        delegationId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
        runId: 'run-1',
        status: 'queued',
        alreadyApproved: false,
        notification: 'sent',
        ...commsLink,
      };
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101/approve',
      headers: { 'x-test-user': 'user-1', 'x-test-owner': 'true' },
      payload: {},
    });
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json()).toMatchObject({ success: true, delegationId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', status: 'queued', commsRunId: 'comms_assist_1', commsStatus: 'queued' });
    expect(paService.approvePADelegation).toHaveBeenCalledWith('user-1', '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', 'user-1', expect.arrayContaining([
      expect.objectContaining({ capability: 'repository.inspect', decision: 'ALLOW' }),
    ]), expect.any(Function));
    expect(comms.enqueueCommsAssistRun).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: 'user-1',
      idempotencyKey: 'pa-delegation:8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101',
      objective: expect.stringContaining('Inspect the API health'),
    }));
    expect(paService.linkPACommsRun).toHaveBeenCalledWith('user-1', '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', 'comms_assist_1');
  });

  it('lists only the authenticated user’s PA delegations', async () => {
    paService.listPADelegations.mockResolvedValue([{ id: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101' }]);
    const response = await app.inject({ method: 'GET', url: '/api/agent/ops/pa/delegations', headers: { 'x-test-user': 'user-2' } });
    expect(response.statusCode).toBe(200);
    expect(paService.listPADelegations).toHaveBeenCalledWith('user-2');
    expect(response.json().delegations).toHaveLength(1);
  });

  it('requires authentication before revoking an AgentRun approval', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/agent/ops/tasks/run-revoke/revoke', payload: {} });
    expect(response.statusCode).toBe(401);
    expect(database.agentRun.findUnique).not.toHaveBeenCalled();
  });

  it('does not disclose or revoke another user’s AgentRun', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-revoke', userId: 'owner-1', status: 'queued', approvalStatus: 'approved',
    });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-revoke/revoke',
      headers: { 'x-test-user': 'user-2' }, payload: {},
    });
    expect(response.statusCode).toBe(404);
    expect(database.agentRun.updateMany).not.toHaveBeenCalled();
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('atomically revokes an owner’s queued AgentRun and appends durable evidence', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-revoke', userId: 'user-1', status: 'queued', approvalStatus: 'approved',
    });
    database.agentRun.updateMany.mockResolvedValue({ count: 1 });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-revoke/revoke',
      headers: { 'x-test-user': 'user-1' }, payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, status: 'revoked', taskId: 'run-revoke', executionStatus: 'cancelled', revokedBy: 'user-1' });
    expect(database.agentRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'run-revoke', status: 'queued', approvalStatus: 'approved' },
      data: expect.objectContaining({ approvalStatus: 'revoked', status: 'cancelled', cancelRequestedAt: expect.any(Date) }),
    }));
    expect(evidence.appendRunEvidence).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-revoke', eventType: 'approval.revoked', actorId: 'user-1',
      payload: expect.objectContaining({ approvalStatus: 'revoked', previousRunStatus: 'queued' }),
    }));
  });

  it('revokes a running AgentRun without releasing its worker lease prematurely', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-running', userId: 'user-1', status: 'running', approvalStatus: 'approved',
    });
    database.agentRun.updateMany.mockResolvedValue({ count: 1 });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-running/revoke',
      headers: { 'x-test-user': 'user-1' }, payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'revoked', executionStatus: 'cancellation_requested' });
    expect(database.agentRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'run-running', status: 'running', approvalStatus: 'approved' },
      data: expect.objectContaining({ approvalStatus: 'revoked', status: 'running', cancelRequestedAt: expect.any(Date) }),
    }));
  });

  it('allows an administrator to revoke another user’s approved queued AgentRun', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-admin-revoke', userId: 'owner-1', status: 'queued', approvalStatus: 'approved',
    });
    database.agentRun.updateMany.mockResolvedValue({ count: 1 });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-admin-revoke/revoke',
      headers: { 'x-test-user': 'admin-1', 'x-test-role': 'admin' }, payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'revoked', taskId: 'run-admin-revoke', revokedBy: 'admin-1' });
    expect(database.agentRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'run-admin-revoke', status: 'queued', approvalStatus: 'approved' },
    }));
    expect(evidence.appendRunEvidence).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-admin-revoke', eventType: 'approval.revoked', actorId: 'admin-1',
    }));
  });

  it('returns an idempotent result for an already-revoked AgentRun', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-already-revoked', userId: 'user-1', status: 'cancelled', approvalStatus: 'revoked',
    });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-already-revoked/revoke',
      headers: { 'x-test-user': 'user-1' }, payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'revoked', alreadyRevoked: true, taskId: 'run-already-revoked' });
    expect(database.agentRun.updateMany).not.toHaveBeenCalled();
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('does not append revocation evidence when the atomic approval update loses a race', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-revoke-race', userId: 'user-1', status: 'queued', approvalStatus: 'approved',
    });
    database.agentRun.updateMany.mockResolvedValue({ count: 0 });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-revoke-race/revoke',
      headers: { 'x-test-user': 'user-1' }, payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('refuses to revoke a completed AgentRun', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-completed', userId: 'user-1', status: 'completed', approvalStatus: 'approved',
    });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-completed/revoke',
      headers: { 'x-test-user': 'user-1' }, payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(database.agentRun.updateMany).not.toHaveBeenCalled();
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('rejects a pending PA delegation for its authenticated owner', async () => {
    paService.rejectPADelegation.mockResolvedValue(true);
    const response = await app.inject({
      method: 'POST',
      url: '/api/agent/ops/pa/delegations/8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101/reject',
      headers: { 'x-test-user': 'user-1' },
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, status: 'rejected' });
    expect(paService.rejectPADelegation).toHaveBeenCalledWith('user-1', '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', 'user-1');
  });


  it('prevents a task requester from approving or rejecting their own reasoning AgentRun', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-self-review', userId: 'admin-1', queueType: 'reasoning',
      status: 'queued', approvalStatus: 'pending', planSnapshot: null,
      planHash: 'plan-hash', baseCommitSha: null, proposedDiffHash: null,
    });
    const headers = { 'x-test-user': 'admin-1', 'x-test-role': 'admin' };
    const approve = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-self-review/approve', headers, payload: {},
    });
    expect(approve.statusCode).toBe(403);
    expect(approve.json().error).toContain('Independent human review');

    const reject = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-self-review/reject', headers, payload: {},
    });
    expect(reject.statusCode).toBe(403);
    expect(reject.json().error).toContain('Independent human review');
    expect(database.agentRun.updateMany).not.toHaveBeenCalled();
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('requires authentication and administrator role for evaluation approval', async () => {
    const anonymous = await app.inject({ method: 'POST', url: '/api/agent/ops/evaluations/run-1/approve', payload: {} });
    const member = await app.inject({
      method: 'POST', url: '/api/agent/ops/evaluations/run-1/approve',
      headers: { 'x-test-user': 'member-1' }, payload: {},
    });
    expect(anonymous.statusCode).toBe(401);
    expect(member.statusCode).toBe(403);
    expect(database.$transaction).not.toHaveBeenCalled();
    expect(evaluation.approveRyanAIEvaluationRun).not.toHaveBeenCalled();
  });

  it('records a manifest-bound evaluation approval without starting execution', async () => {
    const approvedAt = new Date('2026-11-30T12:00:00.000Z');
    const manifestDigest = 'a'.repeat(64);
    database.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({}));
    evaluation.approveRyanAIEvaluationRun.mockResolvedValue({
      approved: true, runId: 'evaluation-run-1', manifestDigest, approvedAt,
    });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/evaluations/evaluation-run-1/approve',
      headers: { 'x-test-user': 'reviewer-1', 'x-test-role': 'admin' }, payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true, status: 'approved', taskId: 'evaluation-run-1',
      manifestDigest, approvedBy: 'reviewer-1', execution: 'not_started',
    });
    expect(database.$transaction).toHaveBeenCalledTimes(1);
    expect(evaluation.approveRyanAIEvaluationRun).toHaveBeenCalledWith(
      expect.any(Object), { runId: 'evaluation-run-1', reviewerId: 'reviewer-1' },
    );
  });

  it('maps an already-decided evaluation to a conflict response', async () => {
    database.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({}));
    evaluation.approveRyanAIEvaluationRun.mockResolvedValue({ approved: false, reason: 'already_decided' });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/evaluations/evaluation-run-1/approve',
      headers: { 'x-test-user': 'reviewer-1', 'x-test-role': 'admin' }, payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ status: 'BLOCKED', reason: 'already_decided' });
  });

  it('blocks generic approval for evaluation-queue AgentRuns before transaction or evidence writes', async () => {
    database.agentRun.findUnique.mockResolvedValue({
      id: 'run-evaluation', userId: 'owner-1', queueType: 'evaluation', status: 'queued', approvalStatus: 'pending',
      planSnapshot: { schemaVersion: 'ryanai-model-evaluation/v1' }, planHash: 'a'.repeat(64), baseCommitSha: null, proposedDiffHash: null,
    });
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/run-evaluation/approve',
      headers: { 'x-test-user': 'reviewer-1', 'x-test-role': 'admin' }, payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ status: 'BLOCKED' });
    expect(database.$transaction).not.toHaveBeenCalled();
    expect(evidence.appendRunEvidence).not.toHaveBeenCalled();
  });

  it('accepts an authenticated offline replay batch with stable task IDs', async () => {
    operations.dispatchAutonomousTask.mockImplementation(async (_userId, objective, _scope, _model, taskId) => ({
      id: taskId ?? 'generated-run', status: 'queued', objective, createdAt: new Date('2026-11-07T20:00:00.000Z'),
    }));
    const taskId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/sync',
      headers: { 'x-test-user': 'user-1' },
      payload: { tasks: [{ taskId, objective: '  Resume my report  ' }] },
    });
    expect(response.statusCode).toBe(202);
    expect(operations.dispatchAutonomousTask).toHaveBeenCalledWith('user-1', 'Resume my report', undefined, undefined, taskId);
    expect(response.json()).toMatchObject({ status: 'accepted', accepted: 1, rejected: 0, replaySafe: true });
  });
  it('returns exact-ID reconciliation only for the authenticated owner', async () => {
    const taskId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    operations.listAgentRunsByIds.mockResolvedValue([{
      id: taskId, userId: 'user-1', objective: 'Resume my report', status: 'queued',
      createdAt: new Date('2026-11-07T20:00:00.000Z'),
    }]);
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/reconcile',
      headers: { 'x-test-user': 'user-1' },
      payload: { tasks: [{ taskId, objective: 'Resume my report' }] },
    });
    expect(response.statusCode).toBe(200);
    expect(operations.listAgentRunsByIds).toHaveBeenCalledWith('user-1', [taskId]);
    expect(response.json().results).toMatchObject([{ taskId, status: 'queued', accepted: true }]);
  });
  it('leaves missing and cross-owner task IDs unresolved without disclosure', async () => {
    operations.listAgentRunsByIds.mockResolvedValue([]);
    const taskId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/reconcile',
      headers: { 'x-test-user': 'user-2' },
      payload: { tasks: [{ taskId, objective: 'Resume my report' }] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().results).toMatchObject([{ taskId, status: 'unresolved', accepted: false }]);
    expect(operations.listAgentRunsByIds).toHaveBeenCalledWith('user-2', [taskId]);
  });
  it('marks same-owner objective mismatches as conflicts', async () => {
    const taskId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    operations.listAgentRunsByIds.mockResolvedValue([{
      id: taskId, userId: 'user-1', objective: 'Different objective', status: 'queued', createdAt: new Date(),
    }]);
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/reconcile',
      headers: { 'x-test-user': 'user-1' },
      payload: { tasks: [{ taskId, objective: 'Resume my report' }] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().results).toMatchObject([{ taskId, status: 'conflict', accepted: false }]);
  });
  it('returns uncertain rather than rejected when replay dispatch throws', async () => {
    operations.dispatchAutonomousTask.mockRejectedValue(new Error('database connection lost'));
    const taskId = '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101';
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/sync',
      headers: { 'x-test-user': 'user-1' },
      payload: { tasks: [{ taskId, objective: 'Resume my report' }] },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().results).toMatchObject([{ taskId, status: 'uncertain', accepted: false }]);
  });
  it('rejects unauthenticated offline replay before persistence', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/sync',
      payload: { tasks: [{ taskId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', objective: 'Resume my report' }] },
    });
    expect(response.statusCode).toBe(401);
    expect(operations.dispatchAutonomousTask).not.toHaveBeenCalled();
  });
  it('rejects duplicate task IDs in an offline batch before persistence', async () => {
    const task = { taskId: '8b5d2f0a-3f42-4c9a-8a71-1a9e9f55b101', objective: 'Resume my report' };
    const response = await app.inject({
      method: 'POST', url: '/api/agent/ops/tasks/sync',
      headers: { 'x-test-user': 'user-1' },
      payload: { tasks: [task, task] },
    });
    expect(response.statusCode).toBe(400);
    expect(operations.dispatchAutonomousTask).not.toHaveBeenCalled();
  });
  it('rejects objectives shorter than the API contract', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/agent/ops/tasks', headers: { 'x-test-user': 'user-1' }, payload: { objective: 'no' } });
    expect(response.statusCode).toBe(400);
    expect(operations.dispatchAutonomousTask).not.toHaveBeenCalled();
  });
  it('scopes execution history to the authenticated user', async () => {
    operations.listAgentRuns.mockResolvedValue([]);
    const response = await app.inject({ method: 'GET', url: '/api/agent/ops/tasks', headers: { 'x-test-user': 'user-2' } });
    expect(response.statusCode).toBe(200);
    expect(operations.listAgentRuns).toHaveBeenCalledWith('user-2');
  });
});
