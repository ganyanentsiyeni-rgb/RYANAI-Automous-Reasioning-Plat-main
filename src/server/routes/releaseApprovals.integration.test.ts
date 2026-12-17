// @vitest-environment node
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./auth.js', () => ({
  requireOwner: async (
    request: { headers: Record<string, unknown>; authUser?: unknown },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  ) => {
    const actor = request.headers['x-test-actor'];
    if (typeof actor !== 'string') return reply.code(401).send({ error: 'Sign in to continue.' });
    if (request.headers['x-test-owner'] !== 'true') {
      return reply.code(403).send({ error: 'RyanAI owner authorization is required.' });
    }
    (request as { authUser?: unknown }).authUser = {
      id: typeof request.headers['x-test-user-id'] === 'string' ? request.headers['x-test-user-id'] : 'owner-requester',
      role: 'admin',
      isOwner: true,
      actorType: actor,
      sessionAssurance: 'aal2',
    };
  },
}));

import { releaseApprovalRoutes } from './releaseApprovals.js';

const SHA = 'a'.repeat(40);
const requester = 'owner-requester';
const reviewer = 'owner-reviewer';
type ApprovalState = {
  id: string;
  status: string;
  requestedBy: string;
  expiresAt: Date;
  consumedAt: Date | null;
  [key: string]: unknown;
};
type AuditRecord = Record<string, unknown>;

const apps: FastifyInstance[] = [];

function makeHarness() {
  const state: { approval: ApprovalState | null; audit: AuditRecord[] } = {
    approval: null,
    audit: [],
  };

  const prisma = {
    releaseApproval: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.approval = { consumedAt: null, ...data } as ApprovalState;
        return state.approval;
      }),
      findUnique: vi.fn(async () => state.approval),
      findMany: vi.fn(async () => state.approval ? [state.approval] : []),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const current = state.approval;
        if (!current || current.id !== where.id || current.status !== where.status ||
            current.requestedBy === where.requestedBy?.not ||
            current.expiresAt <= where.expiresAt.gt ||
            current.consumedAt !== where.consumedAt) return { count: 0 };
        Object.assign(current, data);
        return { count: 1 };
      }),
    },
    jarvisAuditEvent: {
      findMany: vi.fn(async () => state.audit),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const event = { ...data };
        state.audit.push(event);
        return event;
      }),
    },
    $queryRawUnsafe: vi.fn(async () => []),
    $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)),
  };

  const app = Fastify();
  apps.push(app);
  app.decorateRequest('authUser', null);
  app.decorate('prisma', prisma as never);
  return { app, prisma, state };
}

async function readyApp() {
  const harness = makeHarness();
  await harness.app.register(releaseApprovalRoutes);
  await harness.app.ready();
  return harness;
}

function ownerHeaders(id: string, actor = 'human') {
  return { 'x-test-owner': 'true', 'x-test-actor': actor, 'x-test-user-id': id };
}

async function createRequest(app: FastifyInstance, headers: Record<string, string> = ownerHeaders(requester), commitSha = SHA) {
  return app.inject({
    method: 'POST',
    url: '/api/release-approvals',
    headers,
    payload: {
      commitSha,
      targetEnvironment: 'staging',
      reason: 'Verify the exact reviewed candidate before release.',
    },
  });
}

async function decide(app: FastifyInstance, approvalId: string, headers: Record<string, string>, confirmation?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/release-approvals/' + approvalId + '/decision',
    headers,
    payload: {
      decision: 'approved',
      reason: 'Independent reviewer verified the candidate and its evidence.',
      confirmation: confirmation ?? 'APPROVE RELEASE ' + approvalId,
    },
  });
}

describe('release approval HTTP route integration', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('requires a verified owner identity before reading or writing approval records', async () => {
    const { app, prisma } = await readyApp();
    const response = await createRequest(app, {});
    expect(response.statusCode).toBe(401);
    expect(prisma.releaseApproval.create).not.toHaveBeenCalled();
  });

  it('rejects an agent actor even when the mocked owner guard grants owner metadata', async () => {
    const { app, prisma } = await readyApp();
    const response = await createRequest(app, ownerHeaders(requester, 'agent'));
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('verified human owner');
    expect(prisma.releaseApproval.create).not.toHaveBeenCalled();
  });

  it('rejects malformed candidate SHAs before creating an approval', async () => {
    const { app, prisma } = await readyApp();
    const response = await createRequest(app, ownerHeaders(requester), SHA + 'f');
    expect(response.statusCode).toBe(400);
    expect(prisma.releaseApproval.create).not.toHaveBeenCalled();
  });

  it('creates a short-lived request and prevents its requester from deciding it', async () => {
    const { app, prisma, state } = await readyApp();
    const created = await createRequest(app);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      commitSha: SHA,
      branch: 'main',
      targetEnvironment: 'staging',
      providerOrder: ['netlify'],
      status: 'pending',
      workflowDispatched: false,
      deploymentStarted: false,
    });
    const approvalId = created.json().approvalId as string;
    expect(approvalId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(state.approval?.expiresAt.getTime() - state.approval?.requestedAt.getTime()).toBe(15 * 60 * 1000);
    expect(prisma.jarvisAuditEvent.create).toHaveBeenCalledTimes(1);

    const selfDecision = await decide(app, approvalId, ownerHeaders(requester));
    expect(selfDecision.statusCode).toBe(403);
    expect(prisma.releaseApproval.updateMany).not.toHaveBeenCalled();
  });

  it('requires the request-specific phrase and accepts one independent decision only once', async () => {
    const { app, prisma, state } = await readyApp();
    const created = await createRequest(app);
    const approvalId = created.json().approvalId as string;

    const wrongPhrase = await decide(app, approvalId, ownerHeaders(reviewer), 'APPROVE RELEASE wrong-id');
    expect(wrongPhrase.statusCode).toBe(400);
    expect(prisma.releaseApproval.updateMany).not.toHaveBeenCalled();

    const accepted = await decide(app, approvalId, ownerHeaders(reviewer));
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      approvalId,
      decision: 'approved',
      workflowDispatched: false,
      deploymentStarted: false,
    });
    expect(state.approval?.decidedBy).toBe(reviewer);
    expect(state.audit).toHaveLength(2);

    const replay = await decide(app, approvalId, ownerHeaders('another-reviewer'));
    expect(replay.statusCode).toBe(409);
    expect(state.audit).toHaveLength(2);
  });

  it('allows only one of two competing reviewers to win the conditional decision update', async () => {
    const { app, state } = await readyApp();
    const created = await createRequest(app);
    const approvalId = created.json().approvalId as string;

    const outcomes = await Promise.all([
      decide(app, approvalId, ownerHeaders('reviewer-one')),
      decide(app, approvalId, ownerHeaders('reviewer-two')),
    ]);
    expect(outcomes.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(state.audit).toHaveLength(2);
  });

  it('fails closed when the request has expired', async () => {
    const { app, state, prisma } = await readyApp();
    const created = await createRequest(app);
    const approvalId = created.json().approvalId as string;
    state.approval!.expiresAt = new Date(Date.now() - 1000);

    const response = await decide(app, approvalId, ownerHeaders(reviewer));
    expect(response.statusCode).toBe(409);
    expect(prisma.jarvisAuditEvent.create).toHaveBeenCalledTimes(1);
  });
});
