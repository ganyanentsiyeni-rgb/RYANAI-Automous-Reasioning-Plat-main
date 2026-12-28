import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { humanGateRoutes } from './humanGates.js';

const database = vi.hoisted(() => ({
  humanGate: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  humanGateReview: { findFirst: vi.fn(), create: vi.fn() },
  humanGateApproval: { create: vi.fn() },
  humanGateEvent: { findFirst: vi.fn(), create: vi.fn() },
  user: { findFirst: vi.fn() },
  agentRun: { findFirst: vi.fn() },
  pluginProviderConnection: { findFirst: vi.fn() },
  paDelegation: { findFirst: vi.fn() },
  paHumanGateContinuation: { create: vi.fn() },
  $transaction: vi.fn(),
}));

const ownerId = '11111111-1111-4111-8111-111111111111';
const reviewerId = '22222222-2222-4222-8222-222222222222';
const gateId = '33333333-3333-4333-8333-333333333333';
const gate = {
  id: gateId,
  ownerUserId: ownerId,
  reviewerUserId: reviewerId,
  requesterKind: 'human',
  requesterAgentRunId: null,
  scope: 'engineering',
  action: 'engineering.review',
  status: 'pending_review',
  binding: { kind: 'engineering', target_env: 'netlify', candidate_sha: 'a'.repeat(40), repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main' },
  bindingHash: 'b'.repeat(64),
  idempotencyKey: 'human-gate-test-0001',
  createdAt: new Date('2026-12-25T07:00:00.000Z'),
  expiresAt: new Date('2027-01-25T07:00:00.000Z'),
};

let app: FastifyInstance | undefined;

async function createApp(actorId: string) {
  const instance = Fastify();
  instance.decorate('prisma', database as never);
  instance.decorateRequest('authUser', null);
  instance.addHook('onRequest', async (request) => {
    (request as unknown as { authUser: unknown }).authUser = { id: actorId, actorType: 'human' };
  });
  await instance.register(humanGateRoutes);
  await instance.ready();
  return instance;
}

beforeEach(() => {
  vi.clearAllMocks();
  database.$transaction.mockImplementation(async (callback: (tx: typeof database) => Promise<unknown>) => callback(database));
  database.humanGateEvent.findFirst.mockResolvedValue(null);
  database.humanGateEvent.create.mockResolvedValue({ id: 'event-1' });
  database.humanGateReview.create.mockResolvedValue({ id: 'review-1' });
  database.humanGateApproval.create.mockResolvedValue({ id: 'approval-1' });
  database.pluginProviderConnection.findFirst.mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' });
  database.humanGate.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...gate, ...data }));
});

afterEach(async () => {
  if (app) await app.close();
  app = undefined;
  vi.resetAllMocks();
});

async function requestAs(actorId: string, method: 'POST' | 'GET', url: string, payload?: unknown) {
  app = await createApp(actorId);
  return app.inject({
    method, url,
    headers: { authorization: 'Bearer synthetic-human-session' },
    ...(payload === undefined ? {} : { payload }),
  });
}

describe('HumanGate independent reviewer authorization', () => {
  it('lets only the owner assign a different registered reviewer', async () => {
    database.humanGate.findFirst.mockResolvedValue({ ...gate, reviewerUserId: null });
    database.user.findFirst.mockResolvedValue({ id: reviewerId });
    database.humanGateReview.findFirst.mockResolvedValue(null);

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/reviewer`, {
      reviewerEmail: 'reviewer@example.test',
    });

    expect(response.statusCode).toBe(200);
    expect(database.humanGate.update).toHaveBeenCalledWith({
      where: { id: gateId }, data: { reviewerUserId: reviewerId },
    });
    expect(database.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'reviewer_assigned', actorUserId: ownerId }),
    }));
  });

  it('rejects replacing an already assigned reviewer before review starts', async () => {
    database.humanGate.findFirst.mockResolvedValue(gate);
    database.user.findFirst.mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' });

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/reviewer`, {
      reviewerEmail: 'replacement@example.test',
    });

    expect(response.statusCode).toBe(409);
    expect(database.humanGate.update).not.toHaveBeenCalled();
    expect(database.humanGateEvent.create).not.toHaveBeenCalled();
  });

  it('rejects assigning the owner as their own reviewer', async () => {
    database.humanGate.findFirst.mockResolvedValue({ ...gate, reviewerUserId: null });
    database.user.findFirst.mockResolvedValue({ id: ownerId });

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/reviewer`, {
      reviewerEmail: 'owner@example.test',
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: 'The request owner cannot review their own HumanGate.' });
    expect(database.humanGate.findFirst).toHaveBeenCalledOnce();
    expect(database.user.findFirst).toHaveBeenCalledOnce();
    expect(database.humanGate.update).not.toHaveBeenCalled();
    expect(database.humanGate.create).not.toHaveBeenCalled();
    expect(database.humanGateEvent.create).not.toHaveBeenCalled();
    expect(database.humanGateReview.create).not.toHaveBeenCalled();
    expect(database.humanGateApproval.create).not.toHaveBeenCalled();
    expect(database.paHumanGateContinuation.create).not.toHaveBeenCalled();
  });

  it('allows only the assigned reviewer to submit the review', async () => {
    database.humanGate.findFirst.mockResolvedValue(gate);

    const response = await requestAs(reviewerId, 'POST', `/api/human-gates/${gateId}/review`, {
      decision: 'accept',
    });

    expect(response.statusCode).toBe(200);
    expect(database.humanGateReview.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        humanGateId: gateId, actorUserId: reviewerId, decision: 'accept_for_approval',
      }),
    });
  });

  it('persists reviewer rationale as part of the immutable decision and audit event', async () => {
    database.humanGate.findFirst.mockResolvedValue(gate);

    const response = await requestAs(reviewerId, 'POST', `/api/human-gates/${gateId}/review`, {
      decision: 'accept',
      note: 'Verified the exact candidate SHA and evidence.',
    });

    expect(response.statusCode).toBe(200);
    expect(database.humanGateReview.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        humanGateId: gateId,
        actorUserId: reviewerId,
        decision: 'accept_for_approval',
        note: 'Verified the exact candidate SHA and evidence.',
      }),
    });
    expect(database.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'review_decided',
        payload: expect.objectContaining({ decision: 'accept', note: 'Verified the exact candidate SHA and evidence.' }),
      }),
    }));
  });

  it('does not let the owner review their own request', async () => {
    database.humanGate.findFirst.mockResolvedValue(null);

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/review`, {
      decision: 'accept',
    });

    expect(response.statusCode).toBe(404);
    expect(database.humanGateReview.create).not.toHaveBeenCalled();
  });

  it('allows the owner to approve only after the assigned reviewer accepts', async () => {
    database.humanGate.findFirst.mockResolvedValue({ ...gate, status: 'reviewed' });
    database.humanGateReview.findFirst.mockResolvedValue({
      id: 'review-1', humanGateId: gateId, actorUserId: reviewerId, decision: 'accept_for_approval',
    });

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/approval`, {
      decision: 'approve',
    });

    expect(response.statusCode).toBe(200);
    expect(database.humanGateApproval.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        humanGateId: gateId, actorUserId: ownerId, decision: 'approve',
      }),
    });
  });

  it('persists owner approval rationale separately from reviewer rationale', async () => {
    database.humanGate.findFirst.mockResolvedValue({ ...gate, status: 'reviewed' });
    database.humanGateReview.findFirst.mockResolvedValue({
      id: 'review-1', humanGateId: gateId, actorUserId: reviewerId, decision: 'accept_for_approval',
    });

    const response = await requestAs(ownerId, 'POST', `/api/human-gates/${gateId}/approval`, {
      decision: 'approve',
      note: 'I approve this exact binding after reviewing the independent assessment.',
    });

    expect(response.statusCode).toBe(200);
    expect(database.humanGateApproval.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        humanGateId: gateId,
        actorUserId: ownerId,
        decision: 'approve',
        note: 'I approve this exact binding after reviewing the independent assessment.',
      }),
    });
    expect(database.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'approval_decided',
        payload: expect.objectContaining({ decision: 'approve', note: 'I approve this exact binding after reviewing the independent assessment.' }),
      }),
    }));
  });

  it('does not let the assigned reviewer approve the same request', async () => {
    database.humanGate.findFirst.mockResolvedValue(null);

    const response = await requestAs(reviewerId, 'POST', `/api/human-gates/${gateId}/approval`, {
      decision: 'approve',
    });

    expect(response.statusCode).toBe(404);
    expect(database.humanGateApproval.create).not.toHaveBeenCalled();
  });
});


describe('HumanGate plugin approval binding', () => {
  const connectionId = '55555555-5555-4555-8555-555555555555';
  const pluginBinding = {
    kind: 'plugin',
    provider_id: 'github',
    capability_id: 'pull_requests.write',
    connection_id: connectionId,
    payload_hash: 'a'.repeat(64),
  };

  it('creates a plugin gate only for a connected account owned by the requester', async () => {
    database.humanGate.findFirst.mockResolvedValue(null);
    database.pluginProviderConnection.findFirst.mockResolvedValue({ id: connectionId });
    database.humanGate.create = vi.fn().mockResolvedValue({
      ...gate, scope: 'plugin', action: 'plugin.execute', binding: pluginBinding,
    });

    const response = await requestAs(ownerId, 'POST', '/api/human-gates', {
      scope: 'plugin',
      action: 'plugin.execute',
      binding: pluginBinding,
      idempotencyKey: 'plugin-gate-test-0001',
    });

    expect(response.statusCode).toBe(201);
    expect(database.pluginProviderConnection.findFirst).toHaveBeenCalledWith({
      where: {
        id: connectionId,
        ownerUserId: ownerId,
        providerId: 'github',
        status: 'connected',
        revokedAt: null,
      },
      select: { id: true },
    });
    expect(database.humanGate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ownerUserId: ownerId,
        scope: 'plugin',
        action: 'plugin.execute',
        binding: pluginBinding,
      }),
    });
  });

  it('rejects plugin approval when the connection is not owned and connected', async () => {
    database.pluginProviderConnection.findFirst.mockResolvedValue(null);

    const response = await requestAs(ownerId, 'POST', '/api/human-gates', {
      scope: 'plugin',
      action: 'plugin.execute',
      binding: pluginBinding,
      idempotencyKey: 'plugin-gate-test-0002',
    });

    expect(response.statusCode).toBe(404);
    expect(database.humanGate.create).not.toHaveBeenCalled();
  });

  it('rejects extra unbound fields in a plugin approval request', async () => {
    const response = await requestAs(ownerId, 'POST', '/api/human-gates', {
      scope: 'plugin',
      action: 'plugin.execute',
      binding: { ...pluginBinding, description: 'not included in the approved digest' },
      idempotencyKey: 'plugin-gate-test-0003',
    });

    expect(response.statusCode).toBe(400);
    expect(database.pluginProviderConnection.findFirst).not.toHaveBeenCalled();
    expect(database.humanGate.create).not.toHaveBeenCalled();
  });
});
