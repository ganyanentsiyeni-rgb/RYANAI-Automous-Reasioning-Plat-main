import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const state = vi.hoisted(() => ({
  app: undefined as FastifyInstance | undefined,
  invoke: vi.fn(),
  listen: vi.fn().mockResolvedValue('http://localhost:3000'),
  events: [] as string[],
  genxDecision: 'ALLOW' as 'ALLOW' | 'DENY',
  audiobookStatus: {
    configured: false,
    connected: false,
    schemaReady: false,
    missingTables: [] as string[],
    schemaCheckFailed: false,
  },
}));

// Exercise the real launcher's routes without external services or a TCP listener.
vi.mock('../loadEnv.js', () => ({}));
vi.mock('../instrument.js', () => ({}));
vi.mock('../telemetry.js', () => ({}));
// This suite exercises the API route contract; isolate it from process-level role configuration.
vi.mock('./runtimeRole.js', () => ({
  resolveRyanAIRuntimeRole: () => 'api',
}));
vi.mock('fastify', async (importOriginal) => {
  const { default: Fastify } = await importOriginal<typeof import('fastify')>();
  return {
    default: () => {
      state.app = Fastify();
      state.app.listen = state.listen;
      return state.app;
    },
  };
});
vi.mock('pg', () => {
  class MockPool {
    on = vi.fn().mockReturnThis();
    query = vi.fn().mockImplementation(async () => {
      state.events.push('database');
      return { rows: [{ now: 'test' }] };
    });
  }
  return {
    Pool: MockPool,
    default: { Pool: MockPool },
  };
});
vi.mock('./audiobookPrisma.js', () => ({
  getAudiobookPrismaClient: vi.fn(() => null),
  inspectAudiobookStore: vi.fn(async () => state.audiobookStatus),
}));
// Keep the real connectRedis.ts exports (the launcher also calls isRedisReady to choose
// its Redis startup path) and stub only the network connector. A factory that returns
// just connectRedis makes the isRedisReady access throw inside registerPlugins, which
// leaves runtimeStateStore and redis undecorated and fails readiness.
vi.mock('./connectRedis.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./connectRedis.js')>();
  return {
    ...actual,
    connectRedis: vi.fn().mockImplementation(async () => {
      state.events.push('redis');
      return {
        status: 'ready',
        ping: vi.fn().mockResolvedValue('PONG'),
      } as never;
    }),
  };
});

// Launcher route tests must not start real provider probes or a PostgreSQL worker.
// Those background services have their own integration tests and can outlive this suite.
vi.mock('../agent/operations.js', () => ({
  startBrainHealthMonitor: vi.fn(() => vi.fn()),
  startAgentTaskWorker: vi.fn(() => vi.fn()),
  getAgentTaskWorkerStatus: vi.fn(() => ({
    state: 'not_started',
    queueClaimState: 'unknown',
    lastSuccessfulClaimAt: null,
    listener: null,
  })),
}));
vi.mock('@fastify/redis', async () => {
  const { default: fp } = await import('fastify-plugin');
  return {
    default: fp(async (app) => {
      app.decorate('redis', { ping: async () => 'PONG' });
    }),
  };
});
vi.mock('@fastify/rate-limit', () => ({ default: async () => {} }));
vi.mock('../api/websocket.js', () => ({
  registerWebSocketRoutes: async () => {},
}));
vi.mock('./routes/auth.js', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    installAuthentication: (app: FastifyInstance) => {
      app.addHook('preHandler', async (request) => {
        if (request.headers.authorization === 'Bearer test-token') {
          Object.assign(request, { authUser: { id: 'test-user', role: 'user', responsePreferences: { personality: 'warm', responseStyle: 'detailed', initiative: 'proactive', collaboration: 'independent' } } });
        }
      });
    },
  };
});
vi.mock('./comms/index.js', () => ({ commsPlugin: async () => {} }));
vi.mock('./routes/approvalRoutes.js', () => ({
  approvalRoutes: async () => {},
}));
vi.mock('./routes/slackInteractions.js', () => ({
  slackInteractionsPlugin: async () => {},
}));
vi.mock('./routes/twilioWebhook.js', () => ({
  twilioWebhookPlugin: async () => {},
}));
vi.mock('./routes/metrics.js', () => ({ metricsRoutes: async () => {} }));
vi.mock('./databaseSchema.js', () => ({
  inspectDatabaseSchema: async () => ({
    communications: true,
    requiredTables: true,
    agentCheckpointer: true,
    agentQueueContract: true,
    paRuntime: true,
  }),
}));
// Keep launcher route tests isolated from background workers. The test exercises
// HTTP startup and routes; starting real workers here opens durable queue consumers
// and timers that outlive the test server and can fail the Vitest process.
vi.mock('../agent/operations.js', () => ({
  startAgentTaskWorker: vi.fn(() => () => {}),
  startBrainHealthMonitor: vi.fn(() => () => {}),
  getAgentTaskWorkerStatus: vi.fn(() => ({
    state: 'not_started',
    queueClaimState: 'unknown',
    lastSuccessfulClaimAt: null,
    listener: null,
  })),
}));

vi.mock('../security/genxPolicy.js', () => ({
  evaluateGenXSecurityEvent: vi.fn(() => ({ decision: state.genxDecision, ruleId: 'test-genx-rule' })),
}));

vi.mock('../agent/invoke.js', () => ({
  invokeReasoningAgent: state.invoke,
}));

const signals = ['SIGTERM', 'SIGINT'] as const;
const originalListeners = new Map(
  signals.map((signal) => [signal, process.listeners(signal)]),
);

beforeAll(async () => {
  // Runtime role is pinned by the module mock above; this suite verifies the API route contract.
  vi.stubEnv(
    'CORS_ORIGINS',
    'https://web.ryanai.invalid,https://authfix.ryanai.invalid,https://web.ryanai.invalid',
  );
  state.listen.mockImplementation(async () => {
    state.events.push('listen');
    return 'http://localhost:3000';
  });
  await import('./launcher');
  await vi.waitFor(() => expect(state.listen).toHaveBeenCalledOnce());
  // The mocked listen() call does not mutate Node's underlying server state.
  // Model the post-listen state so the liveness contract is tested faithfully.
  Object.defineProperty(state.app!.server, 'listening', { configurable: true, value: true });
});

afterAll(async () => {
  await state.app?.close();
  for (const signal of signals) {
    for (const listener of process.listeners(signal)) {
      if (!originalListeners.get(signal)?.includes(listener))
        process.removeListener(signal, listener);
    }
  }
  vi.unstubAllEnvs();
});

describe('Render liveness endpoint', () => {
  it('returns HTTP 200 when the API process is listening even if dependencies are degraded', async () => {
    const response = await state.app!.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'alive',
      service: 'ryanai-api-gateway',
      services: { api: true },
    });
  });
});

describe('audiobook readiness propagation', () => {
  it('revokes readiness for an incomplete schema and restores it only after the authoritative probe recovers', async () => {
    state.audiobookStatus = {
      configured: true,
      connected: true,
      schemaReady: false,
      missingTables: ['audiobook_chapters'],
      schemaCheckFailed: false,
    };
    const degraded = await state.app!.inject({ method: 'GET', url: '/readyz' });
    expect(degraded.statusCode, degraded.body).toBe(503);
    expect(degraded.json().databases.audiobook).toMatchObject({
      configured: true,
      connected: true,
      schemaReady: false,
      missingTables: ['audiobook_chapters'],
    });

    state.audiobookStatus = {
      configured: true,
      connected: true,
      schemaReady: true,
      missingTables: [],
      schemaCheckFailed: false,
    };
    const recovered = await state.app!.inject({ method: 'GET', url: '/readyz' });
    expect(recovered.json().databases.audiobook).toMatchObject({
      configured: true,
      connected: true,
      schemaReady: true,
      missingTables: [],
    });
    expect(recovered.json().services).toMatchObject({
      runtimeStateStore: true,
      runtimeStateStoreBackend: 'redis',
      redis: true,
    });
  });
});

describe('launcher startup dependency order', () => {
  it('probes PostgreSQL before binding the HTTP listener in fail-closed startup', () => {
    expect(state.events.indexOf('redis')).toBeGreaterThanOrEqual(0);
    expect(state.events.indexOf('listen')).toBeGreaterThan(state.events.indexOf('redis'));
    expect(state.events.indexOf('database')).toBeGreaterThanOrEqual(0);
    expect(state.events.indexOf('database')).toBeLessThan(state.events.indexOf('listen'));
  });
});

describe('launcher reasoning routes', () => {
  it('serves cross-origin SSE with the CORS headers intact', async () => {
    state.invoke.mockResolvedValue({ messages: [{ content: 'answer' }], engine: 'RyanAI Three-Brain Orchestrator', runId: 'run-test', handoffs: [] });
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      headers: { origin: 'https://web.ryanai.invalid', authorization: 'Bearer test-token' },
      payload: { prompt: 'hello', language: 've-ZA' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('https://web.ryanai.invalid');
    expect(response.headers['content-type']).toBe('text/event-stream');
    expect(response.body).toContain('"status":"complete","result":"answer"');
    expect(state.invoke).toHaveBeenCalledWith(expect.objectContaining({
      language: 've-ZA',
      responsePreferences: { personality: 'warm', responseStyle: 'detailed', initiative: 'proactive', collaboration: 'independent' },
    }));
  });

  it('streams persisted brain handoff transitions during authenticated reasoning', async () => {
    state.invoke.mockImplementationOnce((input: {
      onProgress?: (event: {
        runId: string;
        status: string;
        handoffs: Array<{
          fromAgent: string;
          toAgent: string;
          status: string;
          startedAt: Date;
          completedAt: Date | null;
          error: string | null;
        }>;
      }) => void;
    }) => {
      input.onProgress?.({
        runId: 'run-live',
        status: 'running',
        handoffs: [{
          fromAgent: 'supervisor',
          toAgent: 'primary',
          status: 'running',
          startedAt: new Date('2026-11-02T12:00:00.000Z'),
          completedAt: null,
          error: null,
        }],
      });
      return Promise.resolve({
        messages: [{ content: 'answer' }],
        engine: 'RyanAI Three-Brain Orchestrator',
        runId: 'run-live',
        handoffs: [],
      });
    });
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'hello' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('"status":"processing","message":"Persisted brain handoff state changed."');
    expect(response.body).toContain('"toAgent":"primary","status":"running"');
  });

  it('rejects unauthenticated reasoning requests before invoking the orchestrator', async () => {
    state.invoke.mockClear();
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reason',
      payload: { prompt: 'hello' },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ success: false });
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it('does not let proactive preferences bypass authentication on the streaming path', async () => {
    state.invoke.mockClear();
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      payload: {
        prompt: 'Prepare an action',
        responsePreferences: { initiative: 'proactive' },
      },
    });
    expect(response.statusCode).toBe(401);
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it('does not let proactive response preferences bypass a Gen-X authorization denial', async () => {
    state.genxDecision = 'DENY';
    state.invoke.mockClear();
    try {
      const response = await state.app!.inject({
        method: 'POST',
        url: '/api/reason',
        headers: { authorization: 'Bearer test-token' },
        payload: {
          prompt: 'Prepare an external action',
          responsePreferences: { initiative: 'proactive' },
        },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ success: false, error: 'Gen-X denied this reasoning request.' });
      expect(state.invoke).not.toHaveBeenCalled();
    } finally {
      state.genxDecision = 'ALLOW';
    }
  });

  it('handles the browser CORS preflight', async () => {
    const response = await state.app!.inject({
      method: 'OPTIONS',
      url: '/api/reasoning/stream',
      headers: {
        origin: 'https://web.ryanai.invalid',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']?.toLowerCase()).toContain(
      'content-type',
    );
  });

  it('handles preflight for the active U2EB frontend on registry and connection endpoints', async () => {
    for (const url of ['/api/plugins/registry', '/api/plugins/connections', '/api/github/status']) {
      const response = await state.app!.inject({
        method: 'OPTIONS',
        url,
        headers: {
          origin: 'https://web.ryanai.invalid',
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization,content-type',
        },
      });
      expect(response.statusCode, url).toBe(204);
      expect(response.headers['access-control-allow-origin'], url).toBe('https://web.ryanai.invalid');
      expect(response.headers['access-control-allow-methods'], url).toContain('GET');
      expect(response.headers['access-control-allow-headers']?.toLowerCase(), url).toContain('authorization');
    }
  });

  it('does not grant CORS access to an unconfigured origin', async () => {
    const response = await state.app!.inject({
      method: 'OPTIONS',
      url: '/api/reasoning/stream',
      headers: {
        origin: 'https://attacker.invalid',
        'access-control-request-method': 'POST',
      },
    });
    expect(response.statusCode).toBe(404);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps the JSON reasoning endpoint available', async () => {
    state.invoke.mockResolvedValue({ messages: [{ content: 'answer' }], engine: 'RyanAI Three-Brain Orchestrator', runId: 'run-test', handoffs: [] });
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reason',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'hello', responsePreferences: { initiative: 'ask-first' } },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, output: 'answer' });
    expect(state.invoke).toHaveBeenCalledWith(expect.objectContaining({
      responsePreferences: { personality: 'balanced', responseStyle: 'balanced', initiative: 'ask-first', collaboration: 'collaborative' },
      user: expect.objectContaining({
        responsePreferences: {
          personality: 'warm', responseStyle: 'detailed', initiative: 'proactive', collaboration: 'independent',
        },
      }),
    }));
  });

  it('rejects an empty prompt before starting the stream', async () => {
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: ' ' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('delivers provider failures as stream errors, not route 404s', async () => {
    state.invoke.mockRejectedValueOnce(new Error('Provider unavailable'));
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'hello' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('"error":"Reasoning provider request failed. Please try again later."');
    expect(response.body).not.toContain('Provider unavailable');
    expect(response.body).not.toContain('"status":"complete"');
  });

  it('does not report success for an MCP action the API gateway did not execute', async () => {
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/mcp',
      payload: { action: 'run_project_checks', payload: { target: 'main' } },
    });
    expect(response.statusCode).toBe(501);
    expect(response.json()).toMatchObject({
      success: false,
      error: expect.stringContaining('dedicated Streamable HTTP MCP service'),
    });
    expect(response.body).not.toContain('processedPayload');
  });

  it('redacts provider details from JSON reasoning errors', async () => {
    state.invoke.mockRejectedValueOnce(new Error('provider secret: upstream-key-123'));
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reason',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'hello' },
    });
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      success: false,
      error: 'Reasoning provider request failed. Please try again later.',
    });
    expect(response.body).not.toContain('upstream-key-123');
  });

  it('rejects oversized JSON reasoning prompts before invoking the agent', async () => {
    state.invoke.mockClear();
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reason',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'x'.repeat(20001) },
    });
    expect(response.statusCode).toBe(400);
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it('rejects oversized streaming prompts before opening an SSE response', async () => {
    state.invoke.mockClear();
    const response = await state.app!.inject({
      method: 'POST',
      url: '/api/reasoning/stream',
      headers: { authorization: 'Bearer test-token' },
      payload: { prompt: 'x'.repeat(20001) },
    });
    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).not.toContain('text/event-stream');
    expect(state.invoke).not.toHaveBeenCalled();
  });
});