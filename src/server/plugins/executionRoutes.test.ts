import Fastify from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  actor: null as null | {
    id: string;
    actorType: 'human' | 'service';
    pluginPreferences: Record<string, { enabled: boolean }>;
  },
  genxDecision: 'ALLOW' as 'ALLOW' | 'DENY',
  findFirst: vi.fn(),
  execute: vi.fn(async (
    _registry: unknown,
    authorize: (authorization: { providerId: string; capabilityId: string; payload?: unknown }) =>
      Promise<{ allowed: boolean; reason?: string }>,
    context: { providerId: string; request: { capabilityId: string; input?: unknown }; humanApproval?: { approvalId: string; payloadHash: string } },
  ) => {
    const decision = await authorize({
      providerId: context.providerId,
      capabilityId: context.request.capabilityId,
      payload: context.request.input,
    });
    if (!decision.allowed) throw new Error(decision.reason ?? 'Gen-X denied this provider read request.');
    return { status: 'completed', output: { events: [] } };
  }),
}));

vi.mock('../routes/auth.js', () => ({
  requireUser: async () => {},
}));
vi.mock('../../security/genxPolicy.js', () => ({
  evaluateGenXSecurityEvent: vi.fn(() => ({
    decision: state.genxDecision,
    ruleId: 'GX-PLUGIN-TEST',
    reason: state.genxDecision === 'ALLOW' ? 'Allowed in test.' : 'Denied in test.',
    severity: state.genxDecision === 'ALLOW' ? 'LOW' : 'HIGH',
  })),
}));
vi.mock('./pluginExecutor.js', () => ({
  executePluginCapability: state.execute,
}));
vi.mock('./pluginCatalog.js', () => ({
  pluginRegistry: {},
}));
vi.mock('./pluginHumanGate.js', () => ({
  createPluginHumanGateVerifier: vi.fn(() => vi.fn()),
}));

import { pluginExecutionRoutes } from './executionRoutes.js';
import * as genxPolicy from '../../security/genxPolicy.js';

const CONNECTION_ID = '123e4567-e89b-42d3-a456-426614174000';
const OWNER_ID = 'owner-1';

function makeActor(overrides: Partial<NonNullable<typeof state.actor>> = {}) {
  return {
    id: OWNER_ID,
    actorType: 'human' as const,
    pluginPreferences: { 'google-calendar': { enabled: true } },
    ...overrides,
  };
}

async function createApp() {
  const app = Fastify();
  app.decorateRequest('authUser', null);
  app.addHook('onRequest', async (request) => {
    request.authUser = state.actor as never;
  });
  const prisma = {
    pluginProviderConnection: {
      findFirst: state.findFirst,
    },
  };
  app.decorate('prisma', prisma as unknown as PrismaClient);
  await app.register(pluginExecutionRoutes);
  return app;
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    providerId: 'google-calendar',
    capabilityId: 'events.read',
    connectionRef: CONNECTION_ID,
    input: { limit: 5 },
    ...overrides,
  };
}

afterEach(() => {
  state.actor = null;
  state.genxDecision = 'ALLOW';
  state.findFirst.mockReset();
  state.execute.mockClear();
  vi.restoreAllMocks();
});

describe('plugin execution HTTP gateway', () => {
  it('rejects unauthenticated requests before looking up a provider connection', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(401);
    expect(state.findFirst).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects non-human actors before provider lookup or Gen-X authorization', async () => {
    state.actor = makeActor({ actorType: 'service' });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(403);
    expect(state.findFirst).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it('fails closed when the owner has not enabled the provider preference', async () => {
    state.actor = makeActor({ pluginPreferences: { 'google-calendar': { enabled: false } } });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(403);
    expect(state.findFirst).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it('requires an exact owner/provider/connected/unrevoked connection match before Gen-X', async () => {
    state.actor = makeActor();
    state.findFirst.mockResolvedValue(null);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(404);
    expect(state.findFirst).toHaveBeenCalledWith({
      where: {
        id: CONNECTION_ID,
        ownerUserId: OWNER_ID,
        providerId: 'google-calendar',
        status: 'connected',
        revokedAt: null,
      },
      select: { id: true },
    });
    expect(state.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects a provider/capability mismatch before looking up credentials', async () => {
    state.actor = makeActor();
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload({ providerId: 'gmail', capabilityId: 'events.read' }),
    });

    expect(response.statusCode).toBe(400);
    expect(state.findFirst).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it('runs Gen-X against the owner-bound provider read and returns a request-scoped result', async () => {
    state.actor = makeActor();
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      providerId: 'google-calendar',
      capabilityId: 'events.read',
      result: { status: 'completed', output: { events: [] } },
    });
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      principal: OWNER_ID,
      toolName: 'plugin_provider_read',
      action: 'NETWORK',
      target: 'plugin-provider:google-calendar:events.read',
      actorType: 'human',
      ownerAuthorized: true,
    }));
    expect(state.execute).toHaveBeenCalledOnce();
    await app.close();
  });

  it('maps a Gen-X denial to HTTP 403 without reporting success', async () => {
    state.actor = makeActor();
    state.genxDecision = 'DENY';
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ success: false, error: 'Gen-X denied this provider read request.' });
    await app.close();
  });

  it('maps provider rate limits to HTTP 429 without exposing a credential', async () => {
    state.actor = makeActor();
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    state.execute.mockRejectedValueOnce(new Error('Provider rate limit reached; retry later.'));
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload(),
    });

    expect(response.statusCode).toBe(429);
    expect(response.body).not.toContain('secret-provider-token');
    await app.close();
  });
  it('routes calendar writes through Gen-X and forwards the exact HumanGate reference', async () => {
    state.actor = makeActor();
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '223e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'a'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload({
        capabilityId: 'events.write',
        input: {
          operation: 'create', summary: 'Planning',
          start: '2026-12-27T09:00:00Z', end: '2026-12-27T09:30:00Z',
        },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write',
      action: 'CREATE',
      target: 'plugin-provider:google-calendar:events.write',
      actorType: 'human',
      ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes Gmail sending through the outbound HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { gmail: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '323e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'b'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload({
        providerId: 'gmail',
        capabilityId: 'messages.send',
        input: {
          to: 'owner@example.test', subject: 'Approved notice', bodyText: 'Exact approved content.',
        },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write',
      action: 'CREATE',
      target: 'plugin-provider:gmail:messages.send',
      actorType: 'human',
      ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes updates to existing GitHub PRs through the exact HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { github: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '423e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'c'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload({
        providerId: 'github',
        capabilityId: 'pull_requests.write',
        input: {
          operation: 'update',
          repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
          pullNumber: 123,
          title: 'Updated existing feature', body: 'Approved payload',
        },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write',
      action: 'UPDATE',
      target: 'plugin-provider:github:pull_requests.write',
      actorType: 'human',
      ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes Slack message posting through the outbound HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { slack: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '523e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'd'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/plugins/execute',
      payload: payload({
        providerId: 'slack',
        capabilityId: 'messages.post',
        input: { channel: 'C0123456789', text: 'Approved RyanAI update' },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write',
      action: 'CREATE',
      target: 'plugin-provider:slack:messages.post',
      actorType: 'human',
      ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes Asana task writes through the HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { asana: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '623e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'e'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/execute',
      payload: payload({
        providerId: 'asana', capabilityId: 'tasks.write',
        input: { operation: 'update', taskId: 'task-123', completed: true },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write', action: 'UPDATE',
      target: 'plugin-provider:asana:tasks.write', ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes Linear issue writes through the HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { linear: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '723e4567-e89b-42d3-a456-426614174000',
      payloadHash: 'f'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/execute',
      payload: payload({
        providerId: 'linear', capabilityId: 'issues.write',
        input: { operation: 'update', issueId: '11111111-1111-4111-8111-111111111111', title: 'Approved update' },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write', action: 'UPDATE',
      target: 'plugin-provider:linear:issues.write', ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('routes Notion page updates through the HumanGate approval boundary', async () => {
    state.actor = makeActor({ pluginPreferences: { notion: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const approval = {
      approvalId: '823e4567-e89b-42d3-a456-426614174000',
      payloadHash: '9'.repeat(64),
    };
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/execute',
      payload: payload({
        providerId: 'notion', capabilityId: 'pages.write',
        input: { operation: 'update', pageId: '11111111-1111-4111-8111-111111111111', title: 'Approved page title' },
        humanApproval: approval,
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(genxPolicy.evaluateGenXSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'plugin_provider_write', action: 'UPDATE',
      target: 'plugin-provider:notion:pages.write', ownerAuthorized: true,
    }));
    expect(state.execute.mock.calls[0]?.[2]).toMatchObject({ humanApproval: approval });
    await app.close();
  });

  it('blocks new GitHub PR creation at the API boundary while preserving existing PR updates', async () => {
    state.actor = makeActor({ pluginPreferences: { github: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/execute',
      payload: payload({
        providerId: 'github', capabilityId: 'pull_requests.write',
        input: {
          operation: 'create',
          repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
          head: 'fix/new-pr', base: 'main', title: 'New PR', body: 'Draft', draft: true,
        },
        humanApproval: {
          approvalId: '923e4567-e89b-42d3-a456-426614174000',
          payloadHash: 'a'.repeat(64),
        },
      }),
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: expect.stringContaining('pull requests is paused by the current repository instruction') });
    expect(state.execute).not.toHaveBeenCalled();
    expect(genxPolicy.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects malformed write payloads before HumanGate verification or provider execution', async () => {
    state.actor = makeActor({ pluginPreferences: { slack: { enabled: true } } });
    state.findFirst.mockResolvedValue({ id: CONNECTION_ID });
    const app = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/execute',
      payload: payload({
        providerId: 'slack', capabilityId: 'messages.post',
        input: { channel: 'invalid', text: 'Hello' },
        humanApproval: {
          approvalId: 'a23e4567-e89b-42d3-a456-426614174000',
          payloadHash: 'b'.repeat(64),
        },
      }),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: expect.stringContaining('valid channel') });
    expect(state.execute).not.toHaveBeenCalled();
    expect(genxPolicy.evaluateGenXSecurityEvent).not.toHaveBeenCalled();
    await app.close();
  });

});
