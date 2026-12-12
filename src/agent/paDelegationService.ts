import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { captureQueueTraceContextForStorage } from '../telemetry/queueContext.js';
import { appendRunEvidence } from './engineeringEvidence.js';
import { publishAgentTaskNotification } from './queueNotifications.js';
import { resolvePARejectionTransition } from './paDelegationApproval.js';
import { buildPATaskRoutes } from './agentRunExecution.js';
import {
  signAgentIdentityProof,
  verifyPAIdentityProof,
  PA_DELEGATION_CAPABILITIES,
  JARVIS_IDENTITY,
  type PADelegationCapability,
  type NonceConsumer,
} from './paJarvisHandshake.js';

const secret = () => process.env.PA_JARVIS_IDENTITY_SECRET?.trim() || '';

export function requirePAIdentitySecret(): string {
  const value = secret();
  if (Buffer.byteLength(value, 'utf8') < 32) throw new Error('PA_JARVIS_IDENTITY_SECRET is not configured with sufficient entropy.');
  return value;
}

const nonceConsumer: NonceConsumer = {
  async consume(nonce, expiresAt) {
    const updated = await prisma.paIdentityNonce.updateMany({
      where: { nonce, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (updated.count === 1) return true;
    try {
      await prisma.paIdentityNonce.create({ data: { nonce, expiresAt, consumedAt: new Date() } });
      return true;
    } catch {
      return false;
    }
  },
};

export async function verifyPAHandshake(token: string) {
  return verifyPAIdentityProof(token, requirePAIdentitySecret(), nonceConsumer);
}

export async function createPADelegation(input: {
  ownerUserId: string;
  delegationId?: string;
  objective: string;
  capabilities: PADelegationCapability[];
  traceId?: string;
}) {
  const allowed = new Set(PA_DELEGATION_CAPABILITIES);
  if (!input.objective.trim()) throw new Error('Delegation objective is required.');
  if (input.capabilities.length === 0 || input.capabilities.some((item) => !allowed.has(item))) {
    throw new Error('Delegation capability is outside the PA allowlist.');
  }

  try {
    return await prisma.$transaction(async (tx) => {
    if (input.delegationId) {
      const existing = await tx.paDelegation.findFirst({
        where: { id: input.delegationId, ownerUserId: input.ownerUserId },
        include: { agentRun: true, receipt: true },
      });
      if (existing) {
        const existingCapabilities = Array.isArray(existing.requestedCapabilities)
          ? existing.requestedCapabilities.map(String).sort()
          : [];
        const requestedCapabilities = [...input.capabilities].map(String).sort();
        if (existing.objective !== input.objective.trim() || JSON.stringify(existingCapabilities) !== JSON.stringify(requestedCapabilities)) {
          throw new Error('Delegation idempotency conflict: the existing delegation does not match the requested objective or capabilities.');
        }
        if (!existing.agentRun) throw new Error('Delegation exists without its agent run; recovery is required before retry.');
        return { delegation: existing, run: existing.agentRun };
      }
    }

    const delegation = await tx.paDelegation.create({
      data: {
        id: input.delegationId || randomUUID(),
        ownerUserId: input.ownerUserId,
        objective: input.objective.trim(),
        requestedCapabilities: input.capabilities,
        status: 'pending_approval',
        traceId: input.traceId || randomUUID(),
      },
    });
    const taskRoutes = JSON.parse(JSON.stringify(buildPATaskRoutes(input.capabilities))) as Prisma.InputJsonArray;
    const run = await tx.agentRun.create({
      data: {
        userId: input.ownerUserId,
        objective: input.objective.trim(),
        executionScope: { paDelegationId: delegation.id, capabilities: input.capabilities, taskRoutes },
        executionScope: {
          paDelegationId: delegation.id,
          capabilities: input.capabilities,
          taskRoutes: buildPATaskRoutes(input.capabilities),
        } as Prisma.InputJsonObject,
        traceContext: captureQueueTraceContextForStorage(),
        status: 'queued',
        approvalStatus: 'pending',
      },
    });
    await tx.paDelegation.update({ where: { id: delegation.id }, data: { agentRunId: run.id } });
    await tx.agentHandoff.createMany({ data: [
      { runId: run.id, fromAgent: 'alex', toAgent: 'jarvis', input: input.objective.trim(), status: 'pending' },
      { runId: run.id, fromAgent: 'jarvis', toAgent: 'primary', input: input.objective.trim(), status: 'pending' },
      { runId: run.id, fromAgent: 'jarvis', toAgent: 'secondary', input: input.objective.trim(), status: 'pending' },
      { runId: run.id, fromAgent: 'primary', toAgent: 'logic', input: 'Awaiting primary analysis', status: 'pending' },
      { runId: run.id, fromAgent: 'secondary', toAgent: 'logic', input: 'Awaiting secondary analysis', status: 'pending' },
      { runId: run.id, fromAgent: 'jarvis', toAgent: 'alex', input: 'Awaiting Jarvis synthesis and execution receipt', status: 'pending' },
    ] });
    await tx.jarvisAuditEvent.create({
      data: { actorId: 'ryanai-pa', eventType: 'pa.delegation.created', resourceId: delegation.id, details: { ownerUserId: input.ownerUserId, agentRunId: run.id, capabilities: input.capabilities } },
    });
    await appendRunEvidence(tx, {
      runId: run.id,
      eventType: 'pa.delegation.created',
      actorId: 'ryanai-pa',
      payload: { delegationId: delegation.id, capabilities: input.capabilities, traceId: delegation.traceId },
    });
    return { delegation, run };
    });
  } catch (error) {
    // Concurrent retries with the same client-generated delegation ID can both
    // observe no row; the unique primary key arbitrates the race. Resolve the
    // losing request to the committed owner-scoped record when it matches.
    const code = error && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (!input.delegationId || code !== 'P2002') throw error;
    const existing = await prisma.paDelegation.findFirst({
      where: { id: input.delegationId, ownerUserId: input.ownerUserId },
      include: { agentRun: true, receipt: true },
    });
    if (!existing) throw error;
    const existingCapabilities = Array.isArray(existing.requestedCapabilities)
      ? existing.requestedCapabilities.map(String).sort()
      : [];
    const requestedCapabilities = [...input.capabilities].map(String).sort();
    if (existing.objective !== input.objective.trim() || JSON.stringify(existingCapabilities) !== JSON.stringify(requestedCapabilities)) {
      throw new Error('Delegation idempotency conflict: the existing delegation does not match the requested objective or capabilities.', { cause: error });
    }
    if (!existing.agentRun) throw new Error('Delegation exists without its agent run; recovery is required before retry.', { cause: error });
    return { delegation: existing, run: existing.agentRun };
  }
}

export async function createJarvisIdentityProof(ownerUserId: string, delegationId: string) {
  const now = Math.floor(Date.now() / 1000);
  return signAgentIdentityProof({
    version: 1,
    issuer: JARVIS_IDENTITY,
    subject: JARVIS_IDENTITY,
    audience: 'ryanai-pa',
    ownerUserId,
    delegationId,
    nonce: randomUUID(),
    issuedAt: now,
    expiresAt: now + 60,
    capabilities: [...PA_DELEGATION_CAPABILITIES],
  }, requirePAIdentitySecret());
}

export async function persistPAExecutionReceipt(input: { delegationId: string; agentRunId: string; traceId: string; attempt: number; status: string; result?: unknown; error?: string }) {
  return prisma.paExecutionReceipt.upsert({
    where: { delegationId: input.delegationId },
    create: {
      delegationId: input.delegationId,
      agentRunId: input.agentRunId,
      traceId: input.traceId,
      attempt: input.attempt,
      status: input.status,
      result: input.result as object | undefined,
      error: input.error,
    },
    update: {
      agentRunId: input.agentRunId,
      traceId: input.traceId,
      attempt: input.attempt,
      status: input.status,
      result: input.result as object | undefined,
      error: input.error,
    },
  });
}

export async function listPADelegations(ownerUserId: string) {
  const delegations = await prisma.paDelegation.findMany({
    where: { ownerUserId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      receipt: true,
      agentRun: {
        select: {
          id: true, status: true, approvalStatus: true, attempts: true, result: true, error: true,
          createdAt: true, completedAt: true,
          handoffs: { orderBy: { startedAt: 'asc' } },
        },
      },
    },
  });
  const commsRunIds = delegations.map((item) => item.commsRunId).filter((id): id is string => Boolean(id));
  const commsRuns = commsRunIds.length
    ? await prisma.agentRun.findMany({
        where: { id: { in: commsRunIds }, userId: ownerUserId },
        select: { id: true, status: true, approvalStatus: true, attempts: true, result: true, error: true, completedAt: true },
      })
    : [];
  const byId = new Map(commsRuns.map((run) => [run.id, run]));
  return delegations.map((item) => ({ ...item, commsRun: item.commsRunId ? byId.get(item.commsRunId) ?? null : null }));
}

export async function linkPACommsRun(ownerUserId: string, delegationId: string, commsRunId: string) {
  return prisma.$transaction(async (tx) => {
    const delegation = await tx.paDelegation.findFirst({
      where: { id: delegationId, ownerUserId },
      select: { id: true, status: true, agentRunId: true, commsRunId: true },
    });
    if (!delegation?.agentRunId || !['approving', 'approved'].includes(delegation.status)) {
      throw new Error('PA delegation has not claimed approval for the Comms handoff.');
    }
    const child = await tx.agentRun.findFirst({
      where: { id: commsRunId, userId: ownerUserId },
      select: { id: true },
    });
    if (!child) throw new Error('Internal Comms task is not owned by the PA delegation owner.');
    if (delegation.commsRunId && delegation.commsRunId !== commsRunId) {
      throw new Error('PA delegation already links a different Comms task.');
    }
    let createdLink = delegation.commsRunId === null;
    if (createdLink) {
      const linked = await tx.paDelegation.updateMany({
        where: { id: delegationId, ownerUserId, status: { in: ['approving', 'approved'] }, commsRunId: null },
        data: { commsRunId },
      });
      if (linked.count !== 1) {
        // Another retry may have committed the exact same idempotent child link.
        // Accept that state, but never overwrite a different child.
        const latest = await tx.paDelegation.findFirst({
          where: { id: delegationId, ownerUserId },
          select: { status: true, commsRunId: true },
        });
        if (!latest || !['approving', 'approved'].includes(latest.status) || latest.commsRunId !== commsRunId) {
          throw new Error('PA-to-Comms task link changed concurrently; retry the same delegation.');
        }
        createdLink = false;
      }
    }
    const activated = await tx.agentRun.updateMany({
      where: { id: delegation.agentRunId, userId: ownerUserId, status: 'queued', approvalStatus: 'pending' },
      data: { approvalStatus: 'approved', approvedBy: ownerUserId, approvedAt: new Date() },
    });
    if (activated.count !== 1) {
      const parent = await tx.agentRun.findFirst({ where: { id: delegation.agentRunId, userId: ownerUserId }, select: { approvalStatus: true } });
      if (parent?.approvalStatus !== 'approved') throw new Error('PA task could not be activated after its internal Comms task was linked.');
    }
    const finalized = await tx.paDelegation.updateMany({
      where: { id: delegationId, ownerUserId, status: { in: ['approving', 'approved'] }, commsRunId },
      data: { status: 'approved' },
    });
    if (finalized.count !== 1) throw new Error('PA delegation approval could not be finalized after its Comms task was linked.');
    if (createdLink || activated.count === 1) {
      await appendRunEvidence(tx, {
        runId: delegation.agentRunId,
        eventType: 'pa.comms_task.queued',
        actorId: 'ryanai-pa',
        payload: { delegationId, commsRunId, ownerUserId, outboundDispatchAllowed: false },
      });
    }
    return { commsRunId };
  });
}

export async function getPADelegation(ownerUserId: string, delegationId: string) {
  const delegation = await prisma.paDelegation.findFirst({
    where: { id: delegationId, ownerUserId },
    include: {
      receipt: true,
      agentRun: {
        select: { id: true, status: true, approvalStatus: true, attempts: true, result: true, error: true, createdAt: true, completedAt: true, handoffs: { orderBy: { startedAt: 'asc' } } },
      },
    },
  });
  if (!delegation?.commsRunId) return delegation ? { ...delegation, commsRun: null } : null;
  const commsRun = await prisma.agentRun.findFirst({
    where: { id: delegation.commsRunId, userId: ownerUserId },
    select: { id: true, status: true, approvalStatus: true, attempts: true, result: true, error: true, completedAt: true },
  });
  return { ...delegation, commsRun };
}

export async function approvePADelegation(
  ownerUserId: string,
  delegationId: string,
  approvedBy: string,
  policyDecisions: Array<{ capability: string; decision: string; ruleId: string }>,
  afterApproval?: (context: { ownerUserId: string; delegationId: string; runId: string; objective: string }) => Promise<{ commsRunId: string; commsStatus?: string }>,
) {
  const result = await prisma.$transaction(async (tx) => {
    const delegation = await tx.paDelegation.findFirst({
      where: { id: delegationId, ownerUserId },
      include: { agentRun: true },
    });
    if (!delegation?.agentRun) return null;
    const run = delegation.agentRun;
    if (run.status !== 'queued' || run.approvalStatus !== 'pending') {
      if (delegation.status === 'approved' && run.approvalStatus === 'approved') {
        return { delegationId, runId: run.id, status: run.status, alreadyApproved: true, objective: delegation.objective };
      }
      throw new Error('This PA delegation is no longer awaiting approval or handoff recovery.');
    }

    let claimed = false;
    if (delegation.status === 'pending_approval') {
      const claim = await tx.paDelegation.updateMany({
        where: { id: delegationId, ownerUserId, status: 'pending_approval' },
        data: { status: 'approving' },
      });
      if (claim.count === 1) {
        claimed = true;
      } else {
        const latest = await tx.paDelegation.findFirst({
          where: { id: delegationId, ownerUserId },
          select: { status: true },
        });
        if (latest?.status !== 'approving') {
          throw new Error('This PA delegation changed while approval was being claimed; reload before retrying.');
        }
      }
    } else if (delegation.status !== 'approving' && delegation.status !== 'approved') {
      throw new Error('This PA delegation is not eligible for approval or handoff recovery.');
    }

    if (claimed) {
      await appendRunEvidence(tx, {
        runId: run.id,
        eventType: 'pa.delegation.approved',
        actorId: approvedBy,
        payload: { delegationId, approvedBy, capabilities: delegation.requestedCapabilities, policyDecisions },
      });
      await tx.jarvisAuditEvent.create({
        data: { actorId: approvedBy, eventType: 'pa.delegation.approved', resourceId: delegationId, details: { ownerUserId, agentRunId: run.id, policyDecisions } },
      });
    }
    return { delegationId, runId: run.id, status: 'queued', alreadyApproved: false, objective: delegation.objective };
  });
  if (!result) return null;
  // An 'approving' delegation is deliberately resumable. The Comms creator's stable
  // idempotency key makes retries safe; the parent run remains pending until linkPACommsRun
  // commits the child link, delegation status, and parent activation together.
  const comms = afterApproval
    ? await afterApproval({ ownerUserId, delegationId, runId: result.runId, objective: result.objective })
    : null;
  if (result.alreadyApproved) return { ...result, ...(comms ?? {}) };
  const notified = await publishAgentTaskNotification(result.runId, async (id) => {
    await prisma.$queryRaw`SELECT pg_notify('agent_task_queue', ${id})::text`;
  });
  const notification: 'sent' | 'recovery_sweep' = notified ? 'sent' : 'recovery_sweep';
  return { ...result, ...(comms ?? {}), notification };
}

export async function rejectPADelegation(ownerUserId: string, delegationId: string, rejectedBy: string) {
  return prisma.$transaction(async (tx) => {
    const delegation = await tx.paDelegation.findFirst({
      where: { id: delegationId, ownerUserId },
      include: { agentRun: true },
    });
    if (!delegation?.agentRun || delegation.agentRun.approvalStatus !== 'pending' || delegation.agentRun.status !== 'queued') return false;
    const claim = await tx.paDelegation.updateMany({
      where: { id: delegationId, ownerUserId, status: 'pending_approval' },
      data: { status: 'rejected' },
    });
    if (claim.count !== 1) return false;

    const now = new Date();
    const rejectionUpdate = await tx.agentRun.updateMany({
      where: { id: delegation.agentRun.id, approvalStatus: 'pending', status: 'queued' },
      data: { approvalStatus: 'rejected', status: 'cancelled', error: 'Rejected by the authenticated owner.', completedAt: now },
    });
    if (resolvePARejectionTransition(rejectionUpdate.count) !== 'rejected') {
      // Throwing rolls back the delegation claim too; no half-rejected state can commit.
      throw new Error('PA delegation changed while rejection was being recorded; reload before retrying.');
    }
    await appendRunEvidence(tx, {
      runId: delegation.agentRun.id,
      eventType: 'pa.delegation.rejected',
      actorId: rejectedBy,
      payload: { delegationId, rejectedBy },
    });
    await tx.jarvisAuditEvent.create({
      data: { actorId: rejectedBy, eventType: 'pa.delegation.rejected', resourceId: delegationId, details: { ownerUserId, agentRunId: delegation.agentRun.id } },
    });
    return true;
  });
}
