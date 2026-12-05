import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import { once } from 'node:events';
import { registerWebSocketRoutes } from '../../api/websocket.js';
import { authPlugin, installAuthentication } from './auth.js';
import { approvalRoutes } from './approvalRoutes.js';

const { getUser, createContextClient, invoke, getState, findPendingAction } = vi.hoisted(() => ({
  getUser: vi.fn(),
  createContextClient: vi.fn(),
  invoke: vi.fn(),
  getState: vi.fn(),
  findPendingAction: vi.fn(),
}));
vi.mock('@supabase/server/core', () => ({ createContextClient }));
vi.mock('../../lib/prisma.js', () => ({ prisma: { pendingAction: { findFirst: findPendingAction } } }));
vi.mock('../../shared/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), debug: vi.fn(), error: vi.fn() }),
}));
vi.mock('../../agent/approvalEngine.js', () => ({
  humanInTheLoopAgent: { invoke, getState },
}));
vi.mock('../../agent/supervisorGraph.js', () => ({
  enterpriseMultiAgent: { invoke, getState },
}));
vi.mock('../../utils/notifications.js', () => ({
  notifyPendingApproval: vi.fn(),
}));

const applications: FastifyInstance[] = [];
const bearer = { authorization: 'Bearer synthetic-access-token' };
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'member@example.test',
  app_metadata: {},
  user_metadata: { role: 'admin' },
  is_anonymous: false,
};

async function createApp(standaloneApprovals = false) {
  const app = Fastify();
  applications.push(app);
  if (standaloneApprovals) {
    await app.register(approvalRoutes);
  } else {
    installAuthentication(app);
    await app.register(cors, { origin: true });
    await app.register(authPlugin);
    await app.register(async (nested) => {
      nested.get('/health', async () => ({ healthy: true }));
      nested.get('/livez', async () => ({ healthy: true }));
      nested.get('/readyz', async () => ({ ready: true }));
      nested.get('/', async () => ({ healthy: true }));
      nested.post('/api/reason', async (request) => ({
        user: request.authUser,
      }));
      nested.post('/api/reasoning/stream', async () => ({ allowed: true }));
      nested.post('/api/aerial/inference', async (request) => ({
        user: request.authUser,
      }));
      nested.post('/api/internal/ryanai/events', async () => ({ accepted: true }));
      nested.get('/api/aerial/status', async () => ({ allowed: true }));
      nested.get('/api/metrics', async () => ({ allowed: true }));
      nested.post('/api/comms/send', async () => ({ allowed: true }));
      nested.post('/api/webhooks/httpsms', async () => ({ accepted: true }));
      nested.get('/ws', {
        preHandler: async (request, reply) => {
          const ticket = (request.query as { ticket?: string }).ticket;
          if (!ticket) return reply.code(401).send({ error: 'A valid live event ticket is required.' });
        },
      }, async () => ({ allowed: true }));
      nested.get('/api/phonelink/mobile/events', async () => ({ events: [] }));
      nested.get('/api/new-admin-feature', async () => ({ allowed: true }));
      nested.get('/api/agent/ops/brains', async (request) => ({ user: request.authUser }));
      await nested.register(approvalRoutes);
    });
  }
  await app.ready();
  return app;
}

beforeEach(() => {
  // Keep mutable Supabase identity fixtures isolated between tests. Several
  // cases intentionally mutate these metadata objects to model trusted claims.
  user.app_metadata = {};
  user.user_metadata = { role: 'admin' };
  vi.stubEnv('SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'synthetic-publishable-key');
  createContextClient.mockReturnValue({
    auth: {
      getUser,
      getClaims: vi.fn().mockResolvedValue({
        data: { claims: { sub: user.id, aal: 'aal2' } },
        error: null,
      }),
    },
  });
  getUser.mockResolvedValue({ data: { user }, error: null });
  invoke.mockResolvedValue({ messages: [{ content: 'done' }] });
  getState.mockResolvedValue({ next: [], values: { messages: [] } });
  findPendingAction.mockResolvedValue(null);
});

afterEach(async () => {
  await Promise.all(applications.splice(0).map((app) => app.close()));
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Supabase API authentication', () => {
  it('preserves a predeclared authUser decorator without skipping authentication hooks', async () => {
    const app = Fastify();
    applications.push(app);
    app.decorateRequest('authUser', null);
    expect(() => installAuthentication(app)).not.toThrow();
    app.post('/api/quant/protected', async () => ({ allowed: true }));
    await app.ready();

    const response = await app.inject({ method: 'POST', url: '/api/quant/protected' });
    expect(response.statusCode).toBe(401);

    getUser.mockResolvedValueOnce({
      data: { user: null },
      error: { status: 401, message: 'invalid token' },
    });
    const invalidBearer = await app.inject({
      method: 'POST',
      url: '/api/quant/protected',
      headers: { authorization: 'Bearer invalid-token' },
    });
    expect(invalidBearer.statusCode).toBe(401);
  });

  it.each([undefined, 'Basic password', 'Bearer', 'Bearer token extra'])(
    'rejects missing or malformed bearer credentials: %s',
    async (authorization) => {
      const app = await createApp();
      const response = await app.inject({
        method: 'POST',
        url: '/api/reason',
        headers: authorization ? { authorization } : {},
      });
      expect(response.statusCode).toBe(401);
      expect(getUser).not.toHaveBeenCalled();
    },
  );

  it.each(['invalid token', 'expired token'])(
    'rejects an %s rejected by Supabase',
    async (message) => {
      getUser.mockResolvedValue({
        data: { user: null },
        error: { status: 401, message },
      });
      const app = await createApp();
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/reason',
            headers: bearer,
          })
        ).statusCode,
      ).toBe(401);
    },
  );

  it('rejects anonymous Supabase identities', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...user, is_anonymous: true } },
      error: null,
    });
    const app = await createApp();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/reason',
          headers: bearer,
        })
      ).statusCode,
    ).toBe(401);
  });

  it.each(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'])(
    'fails closed when %s is missing',
    async (name) => {
      vi.stubEnv(name, '');
      const app = await createApp();
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/reason',
            headers: bearer,
          })
        ).statusCode,
      ).toBe(503);
      expect(getUser).not.toHaveBeenCalled();
    },
  );

  it.each(['error', 'throw'])(
    'reports an unavailable identity provider (%s)',
    async (failure) => {
      if (failure === 'throw')
        getUser.mockRejectedValue(new Error('network timeout'));
      else
        getUser.mockResolvedValue({
          data: { user: null },
          error: { status: 503 },
        });
      const app = await createApp();
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/reason',
            headers: bearer,
          })
        ).statusCode,
      ).toBe(503);
    },
  );

  it('returns admin role only from trusted Supabase app metadata or owner identity', async () => {
    user.app_metadata = { role: 'admin' };
    user.user_metadata = {};
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({
      id: user.id,
      role: 'admin',
      isOwner: false,
      sessionAssurance: 'aal2',
    });
  });

  it('uses the verified identity and ignores client-editable admin metadata', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      authenticated: true,
      user: {
        id: user.id,
        email: user.email,
        role: 'user',
        isOwner: false,
        pluginPreferences: {},
        responsePreferences: {
          personality: 'balanced',
          responseStyle: 'balanced',
          initiative: 'ask-first',
          collaboration: 'collaborative',
        },
        sessionAssurance: 'aal2',
        actorType: 'human',
      },
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith('synthetic-access-token');
    expect(createContextClient).toHaveBeenCalledWith(
      expect.objectContaining({
        env: {
          url: 'https://project.supabase.co',
          publishableKeys: { default: 'synthetic-publishable-key' },
        },
        auth: { token: 'synthetic-access-token' },
      }),
    );
  });

  it('recognizes the server-managed Supabase owner claim without relying on a duplicated email setting', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...user, app_metadata: { owner: true } } },
      error: null,
    });
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user.isOwner).toBe(true);
  });

  it('does not grant owner access from client-editable user metadata', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...user, user_metadata: { owner: true } } },
      error: null,
    });
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user.isOwner).toBe(false);
  });

  it('always grants the canonical RyanAI owner email owner and administrator access', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...user, email: 'rmnganyane@gmail.com' } },
      error: null,
    });
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ email: 'rmnganyane@gmail.com', isOwner: true, role: 'admin' });
  });

  it('marks the owner only from the server-side configured email', async () => {
    vi.stubEnv('RYANAI_OWNER_EMAIL', 'member@example.test');
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/verify',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user.isOwner).toBe(true);
  });

  it.each(['/api/reason', '/api/reasoning/stream'])(
    'allows ordinary members to use %s',
    async (url) => {
      const app = await createApp();
      expect(
        (await app.inject({ method: 'POST', url, headers: bearer })).statusCode,
      ).toBe(200);
    },
  );

  it('allows a verified ordinary member to reach Aerial inference for its route-level Gen-X decision', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/aerial/inference',
      headers: bearer,
      payload: { prompt: 'synthetic test prompt' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ id: user.id, role: 'user' });
    expect(getUser).toHaveBeenCalledExactlyOnceWith('synthetic-access-token');
  });

  it('allows the RyanAI signed-event route to reach its dedicated HMAC verifier without a Supabase session', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/internal/ryanai/events',
      payload: { synthetic: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ accepted: true });
    expect(getUser).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated Aerial inference before the route handler', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/aerial/inference',
      payload: { prompt: 'synthetic test prompt' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('keeps Aerial status behind the admin boundary', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/aerial/status',
      headers: bearer,
    });
    expect(response.statusCode).toBe(403);
  });

  it('allows a verified non-admin to read brain health without granting admin access', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/agent/ops/brains',
      headers: bearer,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ id: user.id, role: 'user' });
    expect(getUser).toHaveBeenCalledExactlyOnceWith('synthetic-access-token');
  });

  it('requires a one-time ticket for WebSocket upgrades rather than accepting a bearer token directly', async () => {
    const app = await createApp();
    const response = await app.inject({ method: 'GET', url: '/ws', headers: bearer });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: 'A valid live event ticket is required.' });
  });

  it.each([
    ['GET', '/api/metrics'],
    ['POST', '/api/comms/send'],
    ['POST', '/api/reason/approve'],
    ['GET', '/api/new-admin-feature'],
  ] as const)('denies ordinary members %s %s', async (method, url) => {
    const app = await createApp();
    expect(
      (
        await app.inject({
          method,
          url,
          headers: bearer,
          ...(method === 'POST'
            ? { payload: { threadId: 'other-user-thread', approved: true } }
            : {}),
        })
      ).statusCode,
    ).toBe(403);
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/metrics'],
    ['POST', '/api/comms/send'],
    ['GET', '/ws'],
    ['POST', '/api/reason/approve'],
  ] as const)('allows verified admins %s %s', async (method, url) => {
    getUser.mockResolvedValue({
      data: { user: { ...user, app_metadata: { role: 'admin' } } },
      error: null,
    });
    const app = await createApp();
    const response = await app.inject({
      method,
      url,
      headers: bearer,
      ...(method === 'POST'
        ? { payload: { threadId: 'pending-thread', approved: true } }
        : {}),
    });
    // The admin gate succeeds, but this fixture has no durable pending action;
    // the approval route must correctly return conflict instead of executing.
    expect(response.statusCode).toBe(
      method === 'POST' && url === '/api/reason/approve' ? 409 : 200,
    );
  });

  it('retires the legacy Prisma sign-in endpoint without returning a session success', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/signin',
      payload: { email: 'member@example.test', password: 'legacy-password' },
    });
    expect(response.statusCode).toBe(410);
    expect(response.json()).toEqual({
      success: false,
      error: 'Gone',
      message: 'Local password sign-in has been retired. Use Supabase Auth through the RyanAI sign-in page.',
    });
    expect(getUser).not.toHaveBeenCalled();
  });

  it.each(['/api/auth/login', '/api/auth/logout'])(
    'retires the old shared-password identity at %s',
    async (url) => {
      const app = await createApp();
      const response = await app.inject({
        method: 'POST',
        url,
        payload: { username: 'admin', password: 'password' },
      });
      expect(response.statusCode).toBe(410);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(getUser).not.toHaveBeenCalled();
    },
  );

  it('allows PhoneLink device-token endpoints to reach their route-level bearer guard', async () => {
    const app = await createApp();
    const response = await app.inject({ method: 'GET', url: '/api/phonelink/mobile/events' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ events: [] });
    expect(getUser).not.toHaveBeenCalled();
  });

  it('allows signed httpSMS webhooks to reach their route-level signature verification', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/httpsms',
      payload: { id: 'event-1', type: 'phone.heartbeat.online' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ accepted: true });
    expect(getUser).not.toHaveBeenCalled();
  });

  it('keeps health checks and CORS preflights public', async () => {
    const app = await createApp();
    for (const url of ['/', '/health', '/livez', '/readyz'])
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/reason',
      headers: {
        origin: 'https://app.example.test',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(getUser).not.toHaveBeenCalled();
  });
});

it('limits protected HTTP requests before Supabase verification', async () => {
  const app = Fastify();
  applications.push(app);
  // The guard is installed first, just like launcher.ts. onRequest limits must
  // still run before the guard's preValidation hook.
  installAuthentication(app);
  await app.register(rateLimit, { max: 2, timeWindow: '1 minute' });
  app.post('/api/reason', async () => ({ success: true }));
  await app.ready();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/reason',
          headers: bearer,
        })
      ).statusCode,
    ).toBe(200);
  }
  expect(
    (await app.inject({ method: 'POST', url: '/api/reason', headers: bearer }))
      .statusCode,
  ).toBe(429);
  expect(getUser).toHaveBeenCalledTimes(2);
});

describe('approval plugin defense in depth', () => {
  it('fails closed when registered without the global hook or a JWT plugin', async () => {
    const app = await createApp(true);
    const response = await app.inject({
      method: 'POST',
      url: '/api/reason/approve',
      payload: { threadId: 'pending-thread', approved: true },
    });
    expect(response.statusCode).toBe(401);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('does not allow regular verified users to approve another thread', async () => {
    const app = await createApp(true);
    const response = await app.inject({
      method: 'POST',
      url: '/api/reason/approve',
      headers: bearer,
      payload: { threadId: 'pending-thread', approved: true },
    });
    expect(response.statusCode).toBe(403);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('websocket upgrade authentication', () => {
  async function createSocketApp() {
    const app = Fastify();
    applications.push(app);
    const tickets = new Map<string, string>();
    app.decorate('redis', {
      set: vi.fn(async (key: string, value: string) => {
        if (tickets.has(key)) return null;
        tickets.set(key, value);
        return 'OK';
      }),
      getdel: vi.fn(async (key: string) => {
        const value = tickets.get(key) ?? null;
        tickets.delete(key);
        return value;
      }),
    } as never);
    installAuthentication(app);
    await app.register(rateLimit, {
      global: false,
      keyGenerator: () => 'test-peer',
    });
    await app.register(websocket);
    await registerWebSocketRoutes(app);
    await app.ready();
    return app;
  }

  async function issueSocketTicket(app: FastifyInstance): Promise<string> {
    const response = await app.inject({ method: 'POST', url: '/api/v1/realtime/events-ticket', headers: bearer });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ expiresIn: 30 });
    return response.json().ticket as string;
  }

  it('rejects a WebSocket upgrade without a single-use ticket', async () => {
    const app = await createSocketApp();
    await expect(app.injectWS('/ws')).rejects.toThrow('Unexpected server response: 401');
  });

  it('allows a verified member to receive only their user-scoped socket identity', async () => {
    const app = await createSocketApp();
    const ticket = await issueSocketTicket(app);
    const socket = await app.injectWS(`/ws?ticket=${ticket}`);
    try {
      const message = once(socket, 'message');
      socket.send(JSON.stringify({ id: 'verify-request', type: 'request', channel: 'auth.verify' }));
      const [data] = await message;
      expect(JSON.parse(data.toString()).data).toEqual({ authenticated: true, userId: user.id });
    } finally {
      const closed = once(socket, 'close');
      socket.close();
      await closed;
    }
  });

  it('consumes each ticket once and rate-limits ticket issuance', async () => {
    const app = await createSocketApp();
    const ticket = await issueSocketTicket(app);
    const socket = await app.injectWS(`/ws?ticket=${ticket}`);
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    await expect(app.injectWS(`/ws?ticket=${ticket}`)).rejects.toThrow('Unexpected server response: 401');
    for (let attempt = 1; attempt < 10; attempt++) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/realtime/events-ticket', headers: bearer });
      expect(response.statusCode).toBe(201);
    }
    const limited = await app.inject({ method: 'POST', url: '/api/v1/realtime/events-ticket', headers: bearer });
    expect(limited.statusCode).toBe(429);
    expect(getUser).toHaveBeenCalledTimes(10);
  });

  it('closes ticket-authenticated connections that exceed the message budget', async () => {
    const app = await createSocketApp();
    const ticket = await issueSocketTicket(app);
    const socket = await app.injectWS(`/ws?ticket=${ticket}`);
    const closed = once(socket, 'close');
    for (let index = 0; index < 61; index++) {
      socket.send(JSON.stringify({ id: String(index), type: 'request', channel: 'auth.verify' }));
    }
    const [code] = await closed;
    expect(code).toBe(1008);
  });
});
