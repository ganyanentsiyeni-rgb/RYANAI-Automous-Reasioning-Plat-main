import { createHash } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { Prisma } from '@prisma/client';
import { appendRunEvidence } from '../../agent/engineeringEvidence.js';
import { decideCommsApprovalFromHumanGate } from '../comms/authorization.js';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { Prisma } from '@prisma/client';
import { appendRunEvidence } from '../../agent/engineeringEvidence.js';
import { decideCommsApprovalFromHumanGate } from '../comms/authorization.js';
import { requireUser } from './auth.js';

type Scope = 'engineering' | 'comms';
type Decision = 'accept' | 'request_changes' | 'approve' | 'reject';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function appendEvent(tx: any, gateId: string, actorUserId: string | null, eventType: string, payload: unknown) {
  const previous = await tx.humanGateEvent.findFirst({
    where: { humanGateId: gateId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { hash: true },
  });
  const createdAt = new Date();
  const envelope = { gateId, actorUserId, eventType, payload, previousHash: previous?.hash ?? null, createdAt: createdAt.toISOString() };
  await tx.humanGateEvent.create({
    data: { humanGateId: gateId, actorUserId, eventType, payload: payload as Prisma.InputJsonValue, previousHash: previous?.hash ?? null, hash: digest(canonical(envelope)), createdAt },
  });
}

function humanSession(request: any, reply: any): { userId: string; provenanceHash: string } | null {
  const user = request.authUser;
  if (!user?.id) { reply.code(401).send({ error: 'Sign in to continue.' }); return null; }
  if (user.actorType !== 'human') { reply.code(403).send({ error: 'A verified human session is required for this decision.' }); return null; }
  const bearer = /^Bearer ([^\\s]+)$/i.exec(String(request.headers.authorization ?? ''))?.[1];
  if (!bearer) { reply.code(401).send({ error: 'A verified human bearer session is required.' }); return null; }
  return { userId: user.id, provenanceHash: digest(bearer) };
}

export const humanGateRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', requireUser);

  fastify.post<{ Body: { scope?: Scope; action?: string; binding?: unknown; idempotencyKey?: string; requesterAgentRunId?: string } }>(
    '/api/human-gates', async (request, reply) => {
      const actor = humanSession(request, reply);
      if (!actor) return;
      const { scope, action, binding, idempotencyKey } = request.body ?? {};
      const { scope, action, binding, idempotencyKey, requesterAgentRunId } = request.body ?? {};
      if ((scope !== 'engineering' && scope !== 'comms') || typeof action !== 'string' || !/^[a-z][a-z0-9_.:-]{1,95}$/i.test(action)
        || !isRecord(binding) || binding.kind !== scope || typeof idempotencyKey !== 'string'
        || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
        return reply.code(400).send({ error: 'A valid scope, action, matching binding profile and idempotency key are required.' });
      }
      if (scope === 'engineering' && binding.target_env !== 'netlify') {
        return reply.code(400).send({ error: 'Engineering gates may target Netlify only.' });
      }
      if (scope === 'engineering' && (typeof binding.candidate_sha !== 'string' || !/^[0-9a-f]{40}$/i.test(binding.candidate_sha)
        || binding.repository !== 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main')) {
        return reply.code(400).send({ error: 'Engineering binding must identify the canonical repository and a full commit SHA.' });
      }
      if (scope === 'comms' && (typeof binding.payload_hash !== 'string' || !/^[0-9a-f]{64}$/i.test(binding.payload_hash)
        || typeof binding.agent_run_id !== 'string' || !UUID.test(binding.agent_run_id))) {
        return reply.code(400).send({ error: 'Comms binding must include a payload hash and an AgentRun ID.' });
      }
      if (scope === 'comms' && !await fastify.prisma.agentRun.findFirst({
        where: { id: String(binding.agent_run_id), userId: actor.userId }, select: { id: true },
      })) return reply.code(404).send({ error: 'The owner-scoped Comms AgentRun was not found.' });

      const bindingHash = digest(canonical(binding));
      try {
        const result = await fastify.prisma.$transaction(async (tx) => {
          const existing = await tx.humanGate.findFirst({ where: { ownerUserId: actor.userId, idempotencyKey } });
          if (existing) {
            if (existing.bindingHash !== bindingHash || existing.action !== action || existing.scope !== scope) {
              throw new Error('idempotency_conflict');
            }
            return { gate: existing, replayed: true };
          }
          const gate = await tx.humanGate.create({ data: {
            ownerUserId: actor.userId, requesterKind: 'human',
            ownerUserId: actor.userId, requesterKind: 'human', requesterAgentRunId: requesterAgentRunId ?? null,
            scope, action, status: 'pending_review', binding: binding as Prisma.InputJsonValue, bindingHash, idempotencyKey,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          } });
          await appendEvent(tx, gate.id, actor.userId, 'created', { scope, action, bindingHash, requesterKind: 'human' });
          return { gate, replayed: false };
        });
        return reply.code(result.replayed ? 200 : 201).send({ gate: result.gate, replayed: result.replayed });
      } catch (error) {
        if (error instanceof Error && error.message === 'idempotency_conflict') return reply.code(409).send({ error: 'Idempotency key was already used for a different request.' });
        request.log.error({ err: error }, 'HumanGate request creation failed');
        return reply.code(503).send({ error: 'Human review request could not be persisted.' });
      }
    },
  );

  fastify.get<{ Querystring: { status?: string; scope?: Scope } }>('/api/human-gates', async (request, reply) => {
    const actor = humanSession(request, reply);
    if (!actor) return;
    const where: any = { ownerUserId: actor.userId };
    if (request.query.status) where.status = request.query.status;
    if (request.query.scope) {
      if (request.query.scope !== 'engineering' && request.query.scope !== 'comms') return reply.code(400).send({ error: 'Invalid scope.' });
      where.scope = request.query.scope;
    }
    const gates = await fastify.prisma.humanGate.findMany({
      where, orderBy: { createdAt: 'desc' }, take: 100,
      include: { reviews: { orderBy: { createdAt: 'asc' } }, approvals: { orderBy: { createdAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } } },
    });
    return { gates };
  });

  fastify.get<{ Params: { id: string } }>('/api/human-gates/:id', async (request, reply) => {
    const actor = humanSession(request, reply);
    if (!actor) return;
    if (!UUID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid HumanGate ID.' });
    const gate = await fastify.prisma.humanGate.findFirst({
      where: { id: request.params.id, ownerUserId: actor.userId },
      include: { reviews: { orderBy: { createdAt: 'asc' } }, approvals: { orderBy: { createdAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } } },
    });
    if (!gate) return reply.code(404).send({ error: 'HumanGate not found.' });
    return { gate };
  });

  fastify.post<{ Params: { id: string }; Body: { decision?: 'accept' | 'request_changes'; note?: string } }>('/api/human-gates/:id/review', async (request, reply) => {
    const actor = humanSession(request, reply);
    if (!actor) return;
    if (!UUID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid HumanGate ID.' });
    const decision = request.body?.decision;
    const note = typeof request.body?.note === 'string' ? request.body.note.slice(0, 4000) : null;
    if (decision !== 'accept' && decision !== 'request_changes') return reply.code(400).send({ error: 'Choose accept or request_changes.' });
    try {
      const result = await fastify.prisma.$transaction(async (tx) => {
      const gate = await fastify.prisma.$transaction(async (tx) => {
        const current = await tx.humanGate.findFirst({ where: { id: request.params.id, ownerUserId: actor.userId } });
        if (!current) throw new Error('not_found');
        if (current.status !== 'pending_review' || current.expiresAt <= new Date()) throw new Error('not_reviewable');
        const updated = await tx.humanGate.update({ where: { id: current.id }, data: { status: decision === 'accept' ? 'reviewed' : 'blocked' } });
        await tx.humanGateReview.create({ data: {
          humanGateId: current.id, actorUserId: actor.userId, decision, note,
          sessionProvenanceHash: actor.provenanceHash,
        } });
        await appendEvent(tx, current.id, actor.userId, 'review_decided', { decision, note });
        return updated;
      });
      return { gate: result };
      return { gate };
    } catch (error) {
      const code = error instanceof Error && error.message === 'not_found' ? 404 : 409;
      return reply.code(code).send({ error: code === 404 ? 'HumanGate not found.' : 'HumanGate is expired, already reviewed, or no longer reviewable.' });
    }
  });

  fastify.post<{ Params: { id: string }; Body: { decision?: 'approve' | 'reject'; note?: string } }>('/api/human-gates/:id/approval', async (request, reply) => {
    const actor = humanSession(request, reply);
    if (!actor) return;
    if (!UUID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid HumanGate ID.' });
    const decision: Decision | undefined = request.body?.decision;
    const note = typeof request.body?.note === 'string' ? request.body.note.slice(0, 4000) : null;
    if (decision !== 'approve' && decision !== 'reject') return reply.code(400).send({ error: 'Choose approve or reject.' });
    try {
      const result = await fastify.prisma.$transaction(async (tx) => {
      const gate = await fastify.prisma.$transaction(async (tx) => {
        const current = await tx.humanGate.findFirst({ where: { id: request.params.id, ownerUserId: actor.userId } });
        if (!current) throw new Error('not_found');
        if (current.status !== 'reviewed' || current.expiresAt <= new Date()) throw new Error('not_approvable');
        const review = await tx.humanGateReview.findFirst({ where: { humanGateId: current.id }, orderBy: { createdAt: 'desc' } });
        if (!review || review.decision !== 'accept') throw new Error('review_required');
        await tx.humanGate.update({ where: { id: current.id }, data: { status: 'pending_approval' } });
        await tx.humanGateApproval.create({ data: {
          humanGateId: current.id, actorUserId: actor.userId, decision, note,
          sessionProvenanceHash: actor.provenanceHash,
        } });

        // A Comms HumanGate must also resolve its exact pre-existing Comms
        // approval in this same transaction. A mismatch rolls back both decisions.
        let commsApprovalDecision: { approvalId: string; status: 'approved' | 'rejected' } | null = null;
        if (current.scope === 'comms') {
          const binding = isRecord(current.binding) ? current.binding : {};
          if (typeof binding.comms_approval_id !== 'string' || typeof binding.payload_hash !== 'string') {
            throw new Error('comms_human_gate_binding_missing');
          }
          commsApprovalDecision = await decideCommsApprovalFromHumanGate(
            tx,
            actor.userId,
            binding.comms_approval_id,
            binding.payload_hash,
            decision,
          );
        }
        const updated = await tx.humanGate.update({ where: { id: current.id }, data: { status: decision === 'approve' ? 'approved' : 'rejected' } });

        // Append a lease-safe, hash-chained callback event to the exact PA run.
        // The evidence helper serializes on the AgentRun row without changing its
        // status, workerId, heartbeat, or lease timestamps. The NOTIFY is emitted
        // inside this transaction, so listeners wake only after the decision commits.
        let decisionCallback: { status: 'persisted'; agentRunId: string; wakeup: 'published_on_commit' } | { status: 'not_applicable' } = { status: 'not_applicable' };
        if (current.requesterKind === 'agent' && current.requesterAgentRunId) {
          const parentRun = await tx.agentRun.findFirst({
            where: { id: current.requesterAgentRunId, userId: actor.userId },
            select: { id: true },
          });
          if (!parentRun) throw new Error('requester_run_missing');
          const callback = {
            kind: 'human_gate.decision',
            humanGateId: current.id,
            decision,
            status: decision === 'approve' ? 'approved' : 'rejected',
            bindingHash: current.bindingHash,
            decidedBy: actor.userId,
            decidedAt: new Date().toISOString(),
          };
          await appendRunEvidence(tx, {
            runId: parentRun.id,
            eventType: 'human_gate.decision',
            actorId: actor.userId,
            payload: callback,
          });
          const notification = JSON.stringify({
            delegationId: (await tx.paDelegation.findFirst({
              where: { ownerUserId: actor.userId, agentRunId: parentRun.id },
              select: { id: true },
            }))?.id ?? null,
            agentRunId: parentRun.id,
            humanGateId: current.id,
            decision,
            status: callback.status,
            bindingHash: current.bindingHash,
          });
          await tx.$queryRaw`SELECT pg_notify('pa_human_gate_decision', ${notification})::text`;
          decisionCallback = { status: 'persisted', agentRunId: parentRun.id, wakeup: 'published_on_commit' };
          await appendEvent(tx, current.id, actor.userId, 'pa_decision_callback_persisted', {
            requesterAgentRunId: parentRun.id, decision, bindingHash: current.bindingHash,
          });
        }
        await appendEvent(tx, current.id, actor.userId, 'approval_decided', { decision, note, decisionCallback, commsApprovalDecision });
        return { gate: updated, decisionCallback };
      });
      return result;
    } catch (error) {
      const code = error instanceof Error && error.message === 'not_found' ? 404 : 409;
      const message = error instanceof Error && error.message === 'requester_run_missing'
        ? 'The originating PA AgentRun no longer exists for this owner; no decision was committed.'
        : error instanceof Error && error.message === 'requester_run_changed'
          ? 'The originating PA AgentRun changed concurrently; reload before retrying. No decision was committed.'
          : 'HumanGate must have an accepted review, remain unexpired and be undecided before approval.';
      return reply.code(code).send({ error: code === 404 ? 'HumanGate not found.' : message });
        const updated = await tx.humanGate.update({ where: { id: current.id }, data: { status: decision === 'approve' ? 'approved' : 'rejected' } });

        // Append a lease-safe, hash-chained callback event to the exact PA run.
        // The evidence helper serializes on the AgentRun row without changing its
        // status, workerId, heartbeat, or lease timestamps. The NOTIFY is emitted
        // inside this transaction, so listeners wake only after the decision commits.
        let decisionCallback: { status: 'persisted'; agentRunId: string; wakeup: 'published_on_commit' } | { status: 'not_applicable' } = { status: 'not_applicable' };
        if (current.requesterKind === 'agent' && current.requesterAgentRunId) {
          const parentRun = await tx.agentRun.findFirst({
            where: { id: current.requesterAgentRunId, userId: actor.userId },
            select: { id: true },
          });
          if (!parentRun) throw new Error('requester_run_missing');
          const callback = {
            kind: 'human_gate.decision',
            humanGateId: current.id,
            decision,
            status: decision === 'approve' ? 'approved' : 'rejected',
            bindingHash: current.bindingHash,
            decidedBy: actor.userId,
            decidedAt: new Date().toISOString(),
          };
          await appendRunEvidence(tx, {
            runId: parentRun.id,
            eventType: 'human_gate.decision',
            actorId: actor.userId,
            payload: callback,
          });
          const notification = JSON.stringify({
            delegationId: (await tx.paDelegation.findFirst({
              where: { ownerUserId: actor.userId, agentRunId: parentRun.id },
              select: { id: true },
            }))?.id ?? null,
            agentRunId: parentRun.id,
            humanGateId: current.id,
            decision,
            status: callback.status,
            bindingHash: current.bindingHash,
          });
          await tx.$queryRaw`SELECT pg_notify('pa_human_gate_decision', ${notification})::text`;
          decisionCallback = { status: 'persisted', agentRunId: parentRun.id, wakeup: 'published_on_commit' };
          await appendEvent(tx, current.id, actor.userId, 'pa_decision_callback_persisted', {
            requesterAgentRunId: parentRun.id, decision, bindingHash: current.bindingHash,
          });
        }
        await appendEvent(tx, current.id, actor.userId, 'approval_decided', { decision, note, decisionCallback, commsApprovalDecision });
        return { gate: updated, decisionCallback };
      });
      return result;
    } catch (error) {
      const code = error instanceof Error && error.message === 'not_found' ? 404 : 409;
      const message = error instanceof Error && error.message === 'requester_run_missing'
        ? 'The originating PA AgentRun no longer exists for this owner; no decision was committed.'
        : error instanceof Error && error.message === 'requester_run_changed'
          ? 'The originating PA AgentRun changed concurrently; reload before retrying. No decision was committed.'
          : 'HumanGate must have an accepted review, remain unexpired and be undecided before approval.';
      return reply.code(code).send({ error: code === 404 ? 'HumanGate not found.' : message });
    }
  });
};
