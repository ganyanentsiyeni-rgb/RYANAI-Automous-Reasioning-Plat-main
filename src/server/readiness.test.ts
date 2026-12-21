import { describe, expect, it, vi } from 'vitest';
import { areThreeDatabaseStoresReady, evaluateStudioWorkerHeartbeats, inspectReadiness, isAgentWorkerReady, withRuntimeStateStoreBackend } from './readiness.js';

const healthy = async () => 'ok';
const unavailable = async () => {
  throw new Error('sensitive connection details must not escape');
};

describe('mode-aware runtime-state readiness service contract', () => {
  const baseServices = { database: true, runtimeStateStore: true, api: true };

  it('exposes the live Redis probe as the Redis alias in Redis mode', () => {
    expect(withRuntimeStateStoreBackend(baseServices, 'redis')).toEqual({
      ...baseServices,
      runtimeStateStoreBackend: 'redis',
      redis: true,
    });
  });

  it('identifies PostgreSQL mode and omits the Redis alias in Netlify mode', () => {
    const services = withRuntimeStateStoreBackend(baseServices, 'postgres');
    expect(services).toEqual({
      ...baseServices,
      runtimeStateStoreBackend: 'postgres',
    });
    expect(services).not.toHaveProperty('redis');
  });

  it('preserves an unhealthy runtime-state probe without manufacturing Redis readiness', () => {
    expect(withRuntimeStateStoreBackend({ ...baseServices, runtimeStateStore: false }, 'redis')).toMatchObject({
      runtimeStateStore: false,
      runtimeStateStoreBackend: 'redis',
      redis: false,
    });
    expect(withRuntimeStateStoreBackend({ ...baseServices, runtimeStateStore: false }, 'postgres')).toMatchObject({
      runtimeStateStore: false,
      runtimeStateStoreBackend: 'postgres',
    });
  });
});

describe('three independent database stores readiness', () => {
  const allHealthy = {
    primaryConfigured: true,
    primaryConnected: true,
    primarySchemaReady: true,
    audiobookConfigured: true,
    audiobookConnected: true,
    audiobookSchemaReady: true,
    documentsConfigured: true,
    documentsConnected: true,
  };

  it('requires all three stores and the relational schemas to be ready', () => {
    expect(areThreeDatabaseStoresReady(allHealthy)).toBe(true);
    // Mongo application CRUD schema readiness is a separate capability gate;
    // the three-store infrastructure gate requires Mongo connectivity only.
    expect(areThreeDatabaseStoresReady({ ...allHealthy, documentsConnected: true })).toBe(true);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, primaryConfigured: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, primaryConnected: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, primarySchemaReady: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, audiobookConfigured: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, audiobookConnected: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, audiobookSchemaReady: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, documentsConfigured: false })).toBe(false);
    expect(areThreeDatabaseStoresReady({ ...allHealthy, documentsConnected: false })).toBe(false);
  });
});

describe('agent worker readiness evidence', () => {
  const healthyWorker = {
    state: 'running',
    queueClaimState: 'ready',
    lastSuccessfulClaimAt: '2026-11-08T07:00:00.000Z',
    listener: { state: 'listening', connected: true, subscribed: true },
  };

  it('requires a successful durable queue claim and a subscribed listener', () => {
    expect(isAgentWorkerReady(healthyWorker)).toBe(true);
    expect(isAgentWorkerReady({ ...healthyWorker, queueClaimState: 'blocked' })).toBe(false);
    expect(isAgentWorkerReady({ ...healthyWorker, lastSuccessfulClaimAt: null })).toBe(false);
    expect(isAgentWorkerReady({ ...healthyWorker, listener: { state: 'listening', connected: true, subscribed: false } })).toBe(false);
    expect(isAgentWorkerReady({ ...healthyWorker, state: 'stopped' })).toBe(false);
  });
});

describe('live dependency readiness', () => {
  it('reports ready only when live dependencies and startup components are ready', async () => {
    await expect(
      inspectReadiness({
        database: healthy,
        runtimeStateStore: healthy,
        agentCheckpointerInitialized: true,
        apiListening: true,
        agentQueueListenerReady: true,
      }),
    ).resolves.toEqual({
      ready: true,
      services: {
        database: true,
        runtimeStateStore: true,
        agentCheckpointer: true,
        agentQueueListener: true,
        agentQueueListenerRequired: true,
        agentQueueBackgroundConfigured: false,
        agentQueueBackgroundRequired: false,
        studioWorkerBackgroundConfigured: false,
        studioWorkerBackgroundRequired: false,
        api: true,
      },
    });
  });

  it('marks PostgreSQL and the shared checkpointer unavailable after a failed live probe', async () => {
    const result = await inspectReadiness({
      database: unavailable,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: true,
        agentQueueListenerReady: true,
    });

    expect(result.ready).toBe(false);
    expect(result.services).toEqual({
      database: false,
      runtimeStateStore: true,
      agentCheckpointer: false,
      agentQueueListener: true,
      agentQueueListenerRequired: true,
      agentQueueBackgroundConfigured: false,
      agentQueueBackgroundRequired: false,
      studioWorkerBackgroundConfigured: false,
      studioWorkerBackgroundRequired: false,
      api: true,
    });
    expect(JSON.stringify(result)).not.toContain('sensitive');
  });

  it('recovers readiness when a dependency probe succeeds again', async () => {
    const database = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('ok');
    const probes = {
      database,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: true,
        agentQueueListenerReady: true,
    };

    expect((await inspectReadiness(probes)).ready).toBe(false);
    expect((await inspectReadiness(probes)).ready).toBe(true);
  });

  it('marks runtime-state store unavailable when its live probe fails', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: unavailable,
      agentCheckpointerInitialized: true,
      apiListening: true,
        agentQueueListenerReady: true,
    });

    expect(result.ready).toBe(false);
    expect(result.services.runtimeStateStore).toBe(false);
    expect(result.services.database).toBe(true);
  });

  it('recovers readiness when runtime-state store becomes available again', async () => {
    const runtimeStateStore = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('PONG');
    const probes = {
      database: healthy,
      runtimeStateStore,
      agentCheckpointerInitialized: true,
      apiListening: true,
        agentQueueListenerReady: true,
    };

    expect((await inspectReadiness(probes)).ready).toBe(false);
    expect((await inspectReadiness(probes)).ready).toBe(true);
  });

  it('bounds a dependency probe that never settles', async () => {
    const neverSettles = () => new Promise<never>(() => {});
    const startedAt = Date.now();
    const result = await inspectReadiness(
      {
        database: neverSettles,
        runtimeStateStore: healthy,
        agentCheckpointerInitialized: true,
        apiListening: true,
        agentQueueListenerReady: true,
      },
      10,
    );

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(result.ready).toBe(false);
    expect(result.services.database).toBe(false);
    expect(result.services.agentCheckpointer).toBe(false);
  });

  it('clamps invalid and excessive probe timeouts to a safe bound', async () => {
    const neverSettles = () => new Promise<never>(() => {});
    const startedAt = Date.now();
    const result = await inspectReadiness(
      {
        database: neverSettles,
        runtimeStateStore: healthy,
        agentCheckpointerInitialized: true,
        apiListening: true,
        agentQueueListenerReady: true,
      },
      Number.POSITIVE_INFINITY,
    );

    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(result.ready).toBe(false);
  });

  it('keeps readiness false when the checkpointer did not initialize', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: false,
      apiListening: true,
        agentQueueListenerReady: true,
    });

    expect(result.ready).toBe(false);
    expect(result.services.agentCheckpointer).toBe(false);
  });

  it('does not report ready when the agent queue listener is disconnected', async () => {
    const result = await inspectReadiness({ database: healthy, runtimeStateStore: healthy, agentCheckpointerInitialized: true, apiListening: true, agentQueueListenerReady: false });
    expect(result.ready).toBe(false);
    expect(result.services.agentQueueListener).toBe(false);
  });

  it('does not report ready before the API listener is active', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: false,
        agentQueueListenerReady: true,
    });

    expect(result.ready).toBe(false);
    expect(result.services.api).toBe(false);
  });
});


describe('independent Studio worker heartbeat readiness', () => {
  const now = Date.parse('2026-11-08T10:00:00.000Z');

  it('reports healthy when any worker instance has a fresh healthy heartbeat', () => {
    expect(evaluateStudioWorkerHeartbeats([
      { workerId: 'stopped-instance', status: 'stopped', lastSeenAt: new Date(now) },
      { workerId: 'active-instance', status: 'healthy', lastSeenAt: new Date(now - 5_000) },
    ], now)).toMatchObject({ ready: true, state: 'healthy', workerId: 'active-instance', ageMs: 5_000 });
  });

  it('distinguishes missing, starting, stopped and stale worker states', () => {
    expect(evaluateStudioWorkerHeartbeats([], now).state).toBe('missing');
    expect(evaluateStudioWorkerHeartbeats([
      { workerId: 'starting', status: 'starting', lastSeenAt: new Date(now) },
    ], now).state).toBe('starting');
    expect(evaluateStudioWorkerHeartbeats([
      { workerId: 'stopped', status: 'stopped', lastSeenAt: new Date(now) },
    ], now).state).toBe('stopped');
    expect(evaluateStudioWorkerHeartbeats([
      { workerId: 'stale', status: 'healthy', lastSeenAt: new Date(now - 31_000) },
    ], now).state).toBe('stale');
  });

  it('does not let a stopped instance hide another fresh worker', () => {
    const result = evaluateStudioWorkerHeartbeats([
      { workerId: 'newly-stopped', status: 'stopped', lastSeenAt: new Date(now) },
      { workerId: 'still-running', status: 'healthy', lastSeenAt: new Date(now - 1_000) },
    ], now);
    expect(result.ready).toBe(true);
    expect(result.workerId).toBe('still-running');
  });
  it('treats the Netlify background worker as required instead of a resident queue listener', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: true,
      agentQueueListenerReady: false,
      agentQueueListenerRequired: false,
      agentQueueBackgroundRequired: true,
      agentQueueBackgroundConfigured: true,
      studioWorkerBackgroundRequired: true,
      studioWorkerBackgroundConfigured: true,
    });
    expect(result.ready).toBe(true);
    expect(result.services.agentQueueListener).toBe(false);
    expect(result.services.agentQueueListenerRequired).toBe(false);
    expect(result.services.agentQueueBackgroundRequired).toBe(true);
    expect(result.services.agentQueueBackgroundConfigured).toBe(true);
  });

  it('keeps Netlify readiness blocked until background worker credentials are configured', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: true,
      agentQueueListenerReady: false,
      agentQueueListenerRequired: false,
      agentQueueBackgroundRequired: true,
      agentQueueBackgroundConfigured: false,
    });
    expect(result.ready).toBe(false);
    expect(result.services.agentQueueBackgroundConfigured).toBe(false);
  });

  it('keeps Netlify readiness blocked until the Studio background worker is configured', async () => {
    const result = await inspectReadiness({
      database: healthy,
      runtimeStateStore: healthy,
      agentCheckpointerInitialized: true,
      apiListening: true,
      agentQueueListenerReady: false,
      agentQueueListenerRequired: false,
      agentQueueBackgroundRequired: true,
      agentQueueBackgroundConfigured: true,
      studioWorkerBackgroundRequired: true,
      studioWorkerBackgroundConfigured: false,
    });
    expect(result.ready).toBe(false);
    expect(result.services.studioWorkerBackgroundRequired).toBe(true);
    expect(result.services.studioWorkerBackgroundConfigured).toBe(false);
  });

});
