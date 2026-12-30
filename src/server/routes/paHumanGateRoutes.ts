import { createHash, randomUUID } from 'node:crypto';
import { buildCommsActionPayload, hashCommsActionPayload, type CommsActionPayload } from '../comms/authorization.js';
import { isCommunicationsEnabled, isCommunicationsTestAuthorized } from '../comms/featureFlags.js';
import { dispatchOwnerReviewNotice, type OwnerReviewNoticeChannel } from '../comms/humanGateReviewNotificationDispatch.js';
import { buildOwnerReviewNotificationBody, planOwnerReviewNotifications, REVIEW_NOTIFICATION_POLICY_RULE_ID } from '../comms/humanGateReviewNotifications.js';
import type { FastifyPluginAsync } from 'fastify';
import type { Prisma } from '@prisma/client';
import { verifyPAHandshake } from '../../agent/paDelegationService.js';
import { addressOwnerMessage } from '../comms/personalization.js';

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

type NoticeApproval = {
  approvalId: string;
  channel: OwnerReviewNoticeChannel;
  payload: CommsActionPayload;
};

export const paHumanGateRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{
    Body: { identityProof?: string; scope?: 'comms'; action?: string; binding?: unknown; idempotencyKey?: string };
  }>('/api/jarvis/internal/pa/human-gates', {
    schema: {
      body: {
        type: 'object', required: ['identityProof', 'scope', 'action', 'binding', 'idempotencyKey'],
        additionalProperties: false,
        properties: {
          identityProof: { type: 'string', minLength: 40, maxLength: 4096 },
          scope: { type: 'string', enum: ['comms'] },
          action: { type: 'string', minLength: 2, maxLength: 96, pattern: '^[a-z][a-z0-9_.:-]+$' },
          binding: { type: 'object' },
          idempotencyKey: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9._:-]+$' },
        },
      },
    },
  }, async (request, reply) => {
    const body = request.body;
    if (!body?.identityProof || body.scope !== 'comms' || !body.action || !isRecord(body.binding)) {
      return reply.code(400).send({ error: 'A valid PA proof and Comms approval request are required.' });
    }
    let proof;
    try {
      proof = await verifyPAHandshake(body.identityProof);
    } catch (error) {
      request.log.warn({ reason: error instanceof Error ? error.message : 'unknown' }, 'PA HumanGate identity proof rejected');
      return reply.code(401).send({ error: 'PA identity proof is invalid, expired, or replayed.' });
    }

    if (!proof.capabilities.includes('comms.task.create')) {
      return reply.code(403).send({ error: 'The PA identity proof does not grant Comms task creation.' });
    }
    const parent = await fastify.prisma.paDelegation.findFirst({
      where: { id: proof.delegationId, ownerUserId: proof.ownerUserId },
      select: { id: true, ownerUserId: true, agentRunId: true, status: true },
    });
    if (!parent?.agentRunId || !['pending_approval', 'approving', 'approved'].includes(parent.status)) {
      return reply.code(409).send({ error: 'The owner-bound PA delegation is not eligible to request human review.' });
    }
    const run = await fastify.prisma.agentRun.findFirst({
      where: { id: parent.agentRunId, userId: proof.ownerUserId },
      select: { id: true },
    });
    if (!run) return reply.code(404).send({ error: 'The owner-bound PA AgentRun was not found.' });

    const binding = body.binding;
    if (binding.kind !== 'comms' || binding.agent_run_id !== run.id
      || typeof binding.payload_hash !== 'string' || !/^[0-9a-f]{64}$/i.test(binding.payload_hash)
      || typeof binding.comms_approval_id !== 'string' || !UUID.test(binding.comms_approval_id)) {
      return reply.code(400).send({ error: 'Comms binding must match the trusted parent AgentRun and include the exact Comms approval ID and payload hash.' });
    }
    const commsApproval = await fastify.prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM public.comms_send_approvals
        WHERE id = $1::uuid AND owner_user_id = $2 AND payload_hash = $3
          AND status = 'pending' AND expires_at > NOW()
        LIMIT 1`,
      binding.comms_approval_id, proof.ownerUserId, binding.payload_hash,
    );
    if (!commsApproval.length) {
      return reply.code(409).send({ error: 'The exact owner-bound Comms approval is missing, changed, already decided, or expired.' });
    }
    const immutableBinding = {
      ...binding,
      comms_approval_id: binding.comms_approval_id,
      delegation_id: parent.id,
      agent_run_id: run.id,
      kind: 'comms',
    };
    const bindingHash = digest(canonical(immutableBinding));
    try {
      const result = await fastify.prisma.$transaction(async (tx) => {
        const existing = await tx.humanGate.findFirst({
          where: { ownerUserId: proof.ownerUserId, idempotencyKey: body.idempotencyKey! },
        });
        if (existing) {
          if (existing.bindingHash !== bindingHash || existing.action !== body.action || existing.scope !== 'comms'
            || existing.requesterAgentRunId !== run.id) throw new Error('idempotency_conflict');
          // Both returns carry the same keys so the caller reads one shape. Literal
          // booleans would widen here and break the notification fields.
          return {
            gate: existing, replayed: true,
            notificationStatus: 'not_requested' as const,
            notificationApprovals: [] as NoticeApproval[],
          };
        }
        const gate = await tx.humanGate.create({ data: {
          ownerUserId: proof.ownerUserId,
          requesterKind: 'agent',
          requesterAgentRunId: run.id,
          scope: 'comms',
          action: body.action!,
          status: 'pending_review',
          binding: immutableBinding as Prisma.InputJsonValue,
          bindingHash,
          idempotencyKey: body.idempotencyKey!,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        } });
        const createdAt = new Date();
        const envelope = {
          gateId: gate.id, actorUserId: null, eventType: 'created_by_pa_agent',
          payload: { delegationId: parent.id, agentRunId: run.id, scope: 'comms', action: body.action, bindingHash },
          previousHash: null, createdAt: createdAt.toISOString(),
        };
        await tx.humanGateEvent.create({ data: {
          humanGateId: gate.id, actorUserId: null, eventType: 'created_by_pa_agent',
          payload: envelope.payload as Prisma.InputJsonValue, previousHash: null,
          hash: digest(canonical(envelope)), createdAt,
        } });

        // Owner review notices are a fixed, non-approval message to the owner's own
        // verified destination. They are created already approved under one narrow
        // policy rule and dispatched once after commit. They approve nothing else.
        const requestedChannels = Array.isArray(binding.notification_channels)
          ? binding.notification_channels
          : [];
        const phoneRows = requestedChannels.some((value) => value === 'whatsapp' || value === 'sms')
          ? await tx.$queryRawUnsafe<Array<{ normalized_address: string }>>(
              `SELECT normalized_address FROM public.comms_verified_destinations
                WHERE owner_user_id = $1 AND channel = 'phone'
                  AND revoked_at IS NULL AND verified_at <= NOW()
                ORDER BY verified_at DESC LIMIT 5`,
              proof.ownerUserId,
            )
          : [];
        const emailRows = requestedChannels.some((value) => value === 'email')
          ? await tx.$queryRawUnsafe<Array<{ normalized_address: string }>>(
              `SELECT normalized_address FROM public.comms_verified_destinations
                WHERE owner_user_id = $1 AND channel = 'email'
                  AND revoked_at IS NULL AND verified_at <= NOW()
                ORDER BY verified_at DESC LIMIT 5`,
              proof.ownerUserId,
            )
          : [];
        const plan = planOwnerReviewNotifications({
          requestedChannels: binding.notification_channels,
          phoneDestinations: phoneRows.map((row) => row.normalized_address),
          emailDestinations: emailRows.map((row) => row.normalized_address),
          commsEnabled: isCommunicationsEnabled(),
          testAuthorized: isCommunicationsTestAuthorized(),
        });

        const notificationApprovals: NoticeApproval[] = [];
        for (const item of plan.plans) {
          const payload = buildCommsActionPayload({
            channel: item.channel,
            recipient: item.recipient,
            body: addressOwnerMessage(buildOwnerReviewNotificationBody(gate.id)),
            subject: 'RyanAI human review requested',
            contentSid: item.channel === 'whatsapp' ? process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() || null : null,
            contentVariables: null,
            idempotencyKey: `hg-${gate.id}-notify-${item.channel}`,
            attachmentIds: [],
          });
          const payloadHash = hashCommsActionPayload(payload);
          const approvalId = randomUUID();
          await tx.$executeRawUnsafe(
            `INSERT INTO public.comms_send_approvals
              (id, owner_user_id, channel, recipient, payload_hash, payload, policy_rule_id, status, approved_at, expires_at)
             VALUES ($1::uuid, $2, $3, $4, $5, $6::jsonb, $7, 'approved', NOW(), NOW() + INTERVAL '10 minutes')
             ON CONFLICT DO NOTHING`,
            approvalId, proof.ownerUserId, item.channel, payload.recipient, payloadHash,
            JSON.stringify(payload), REVIEW_NOTIFICATION_POLICY_RULE_ID,
          );
          notificationApprovals.push({ approvalId, channel: item.channel, payload });
        }
        if (notificationApprovals.length) {
          const notificationCreatedAt = new Date();
          const notificationPayload = {
            approvals: notificationApprovals.map((item) => ({
              approvalId: item.approvalId,
              channel: item.channel,
              status: 'approved',
              policyRuleId: REVIEW_NOTIFICATION_POLICY_RULE_ID,
            })),
          };
          const notificationEnvelope = {
            gateId: gate.id,
            actorUserId: null,
            eventType: 'comms_notification_approvals_created',
            payload: notificationPayload,
            previousHash: digest(canonical(envelope)),
            createdAt: notificationCreatedAt.toISOString(),
          };
          await tx.humanGateEvent.create({ data: {
            humanGateId: gate.id,
            actorUserId: null,
            eventType: 'comms_notification_approvals_created',
            payload: notificationPayload as Prisma.InputJsonValue,
            previousHash: notificationEnvelope.previousHash,
            hash: digest(canonical(notificationEnvelope)),
            createdAt: notificationCreatedAt,
          } });
        }
        return { gate, replayed: false, notificationStatus: plan.status, notificationApprovals };
      });
      if (result.replayed) {
        return reply.code(200).send({
          gate: result.gate, replayed: true,
          notification: { status: 'not_repeated', channels: [] },
        });
      }
      const channels = [];
      for (const item of result.notificationApprovals) {
        channels.push(await dispatchOwnerReviewNotice(fastify.prisma, {
          ownerUserId: proof.ownerUserId,
          agentRunId: run.id,
          approvalId: item.approvalId,
          channel: item.channel,
          payload: item.payload,
        }));
      }
      return reply.code(201).send({
        gate: result.gate, replayed: false,
        notification: { status: result.notificationStatus, channels },
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'idempotency_conflict') {
        return reply.code(409).send({ error: 'This idempotency key is already bound to a different PA request.' });
      }
      request.log.error({ err: error }, 'PA HumanGate request could not be persisted');
      return reply.code(503).send({ error: 'PA human review request could not be persisted.' });
    }
  });

  // Read-only PA continuation contract. A fresh, one-use identity proof binds
  // the query to the delegation owner and its exact originating AgentRun.
  // Reading a decision does not consume it or start a provider dispatch.
  fastify.post<{ Body: { identityProof?: string } }>(
    '/api/jarvis/internal/pa/human-gates/decisions',
    {
      schema: {
        body: {
          type: 'object', required: ['identityProof'], additionalProperties: false,
          properties: { identityProof: { type: 'string', minLength: 40, maxLength: 4096 } },
        },
      },
    },
    async (request, reply) => {
      const token = request.body?.identityProof;
      if (!token) return reply.code(400).send({ error: 'A fresh PA identity proof is required.' });
      let proof;
      try {
        proof = await verifyPAHandshake(token);
      } catch (error) {
        request.log.warn({ reason: error instanceof Error ? error.message : 'unknown' }, 'PA HumanGate decision read rejected');
        return reply.code(401).send({ error: 'PA identity proof is invalid, expired, or replayed.' });
      }
      if (!proof.capabilities.includes('comms.task.create')) {
        return reply.code(403).send({ error: 'The PA identity proof does not grant Comms task access.' });
      }
      const delegation = await fastify.prisma.paDelegation.findFirst({
        where: { id: proof.delegationId, ownerUserId: proof.ownerUserId },
        select: { id: true, ownerUserId: true, agentRunId: true },
      });
      if (!delegation?.agentRunId) {
        return reply.code(404).send({ error: 'The owner-bound PA delegation has no originating AgentRun.' });
      }
      const parentRun = await fastify.prisma.agentRun.findFirst({
        where: { id: delegation.agentRunId, userId: proof.ownerUserId },
        select: { id: true },
      });
      if (!parentRun) return reply.code(404).send({ error: 'The owner-bound PA AgentRun was not found.' });

      const gates = await fastify.prisma.humanGate.findMany({
        where: {
          ownerUserId: proof.ownerUserId,
          requesterKind: 'agent',
          requesterAgentRunId: parentRun.id,
          scope: 'comms',
          status: { in: ['pending_review', 'reviewed', 'pending_approval', 'approved', 'rejected', 'blocked', 'expired', 'invalidated'] },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
        select: {
          id: true, action: true, status: true, bindingHash: true, createdAt: true, expiresAt: true,
          approvals: {
            select: { decision: true, note: true, actorUserId: true, createdAt: true },
          },
          reviews: {
            orderBy: { createdAt: 'desc' }, take: 1,
            select: { decision: true, createdAt: true },
          },
        },
      });
      const decisions = gates.map((gate) => ({
        humanGateId: gate.id, action: gate.action, status: gate.status, bindingHash: gate.bindingHash,
        createdAt: gate.createdAt, expiresAt: gate.expiresAt,
        review: gate.reviews[0] ?? null, decision: gate.approvals ?? null,
      }));
      const approved = decisions.filter((gate) => gate.status === 'approved');
      const rejectedOrClosed = decisions.filter((gate) =>
        gate.status === 'rejected' || gate.status === 'blocked'
          || gate.status === 'expired' || gate.status === 'invalidated');
      const waiting = decisions.filter((gate) =>
        gate.status === 'pending_review' || gate.status === 'reviewed' || gate.status === 'pending_approval');
      return {
        delegationId: delegation.id,
        agentRunId: parentRun.id,
        decisions,
        continuation: approved.length
          ? 'approved_decision_available'
          : waiting.length
            ? 'waiting_for_human'
            : rejectedOrClosed.length
              ? 'no_approved_decision'
              : 'no_human_gate_found',
        counts: { approved: approved.length, waiting: waiting.length, rejectedOrClosed: rejectedOrClosed.length },
        dispatch: 'not_started',
      };
    },
  );

};
