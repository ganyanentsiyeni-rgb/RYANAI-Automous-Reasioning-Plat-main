import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { createAuditIntegrity, verifyAuditIntegrity, type AuditIntegrityRecord } from '../security/auditIntegrity.js';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';
import { requireOwner } from './auth.js';

const PROVIDERS = ['render', 'railway', 'vercel'] as const;
const APPROVAL_TTL_MS = 15 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const AUDIT_EVENTS = ['RELEASE_APPROVAL_REQUESTED', 'RELEASE_APPROVAL_DECIDED'];
const AUDIT_LOCK = 'ryanai-provider-release-approval-audit-chain';
const MAX_AUDIT_EVENTS = 10000;

interface RequestBody {
  commitSha: string;
  targetEnvironment: 'staging' | 'production';
  reason: string;
}
interface DecisionBody {
  decision: 'approved' | 'rejected';
  reason: string;
  confirmation: string;
}

function asJson(value: Record<string, unknown>): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}

function requestHash(releaseId: string, commitSha: string, environment: string): string {
  return createHash('sha256')
    .update([releaseId, commitSha.toLowerCase(), 'main', environment, PROVIDERS.join(',')].join('\n'), 'utf8')
    .digest('hex');
}

function trustedHuman(request: { authUser: { id: string; isOwner: boolean; actorType: string } | null }): boolean {
  return Boolean(request.authUser?.id && request.authUser.isOwner && request.authUser.actorType === 'human');
}

async function appendAudit(
  tx: Prisma.TransactionClient,
  input: { actorId: string; eventType: string; approvalId: string; details: Record<string, unknown> },
): Promise<void> {
  await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', AUDIT_LOCK);
  const history = await tx.jarvisAuditEvent.findMany({
    where: { eventType: { in: AUDIT_EVENTS } },
    take: MAX_AUDIT_EVENTS,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, actorId: true, eventType: true, resourceId: true, details: true },
  });
  if (history.length === MAX_AUDIT_EVENTS) throw new Error('Release approval audit scan limit reached.');
  const verification = verifyAuditIntegrity(history as AuditIntegrityRecord[]);
  if (!verification.valid) throw new Error('Release approval audit integrity verification failed.');
  const id = randomUUID();
  const integrity = createAuditIntegrity({
    id, actorId: input.actorId, eventType: input.eventType,
    resourceId: input.approvalId, details: input.details,
  }, verification.headHash);
  await tx.jarvisAuditEvent.create({
    data: {
      id, actorId: input.actorId, eventType: input.eventType, resourceId: input.approvalId,
      details: asJson({ ...input.details, integrity }),
    },
  });
}

/**
 * Owner-only, two-person release approval requests. This API records a decision;
 * the release-manifest database trigger independently verifies and consumes it.
 * It never dispatches workflows or deploys providers.
 */
export const releaseApprovalRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', requireOwner);

  fastify.get('/api/release-approvals', async (request, reply) => {
    if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
    const approvals = await fastify.prisma.releaseApproval.findMany({
      where: { status: 'pending', expiresAt: { gt: new Date() } },
      orderBy: { requestedAt: 'asc' },
      take: 100,
      select: {
        id: true, releaseId: true, commitSha: true, branch: true, targetEnvironment: true,
        providerOrder: true, requestHash: true, requestedBy: true, requestedAt: true, expiresAt: true,
      },
    });
    return { approvals, ledger: 'release_approvals + append-only jarvis_audit_events' };
  });

  fastify.post<{ Body: RequestBody }>('/api/release-approvals', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['commitSha', 'targetEnvironment', 'reason'],
        properties: {
          commitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40} },
          targetEnvironment: { type: 'string', enum: ['staging', 'production'] },
          reason: { type: 'string', minLength: 10, maxLength: 500 },
        },
      },
    },
  }, async (request, reply) => {
    if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
    const body = request.body ?? {} as RequestBody;
    const commitSha = typeof body.commitSha === 'string' ? body.commitSha.trim().toLowerCase() : '';
    const environment = body.targetEnvironment;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!SHA_PATTERN.test(commitSha)) return reply.code(400).send({ error: 'commitSha must be an exact 40-character Git commit SHA.' });
    if (environment !== 'staging' && environment !== 'production') return reply.code(400).send({ error: 'targetEnvironment must be staging or production.' });
    if (reason.length < 10) return reply.code(400).send({ error: 'Provide a release reason of at least 10 characters.' });

    const releaseId = randomUUID();
    const hash = requestHash(releaseId, commitSha, environment);
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
      toolName: 'ryanai_provider_release_approval', action: 'CREATE',
      target: 'release-approval-request:' + releaseId, environment, actorType: 'human', ownerAuthorized: true,
    });
    if (policy.decision !== 'ALLOW') {
      return reply.code(403).send({ error: 'Gen-X blocked this release approval request.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS);
    await fastify.prisma.$transaction(async (tx) => {
      await tx.releaseApproval.create({
        data: {
          id: releaseId, releaseId, commitSha, branch: 'main', targetEnvironment: environment,
          providerOrder: [...PROVIDERS], requestHash: hash, requestedBy: request.authUser!.id,
          status: 'pending', requestedAt: now, expiresAt,
        },
      });
      await appendAudit(tx, {
        actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_REQUESTED', approvalId: releaseId,
        details: {
          approvalId: releaseId, releaseId, commitSha, branch: 'main',
          targetEnvironment: environment, providerOrder: [...PROVIDERS], requestHash: hash,
          requestedBy: request.authUser!.id, status: 'pending', reason,
          policyDecision: policy.decision, policyRuleId: policy.ruleId,
          expiresAt: expiresAt.toISOString(),
        },
      });
    });

    return reply.code(201).send({
      approvalId: releaseId, releaseId, commitSha, branch: 'main',
      targetEnvironment: environment, providerOrder: [...PROVIDERS],
      requestHash: hash, status: 'pending', requestedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(), policy: { decision: policy.decision, ruleId: policy.ruleId },
      workflowDispatched: false, deploymentStarted: false,
      nextStep: 'A different verified human owner must decide this request before expiry.',
    });
  });

  fastify.post<{ Params: { approvalId: string }; Body: DecisionBody }>(
    '/api/release-approvals/:approvalId/decision',
    {
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
      schema: {
        params: {
          type: 'object',
          additionalProperties: false,
          required: ['approvalId'],
          properties: {
            approvalId: { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12} },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['decision', 'reason', 'confirmation'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            reason: { type: 'string', minLength: 10, maxLength: 500 },
            confirmation: { type: 'string', minLength: 10, maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
      const approvalId = request.params.approvalId;
      if (!UUID_PATTERN.test(approvalId)) return reply.code(400).send({ error: 'Invalid release approval reference.' });
      const body = request.body ?? {} as DecisionBody;
      if (body.decision !== 'approved' && body.decision !== 'rejected') return reply.code(400).send({ error: 'decision must be approved or rejected.' });
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (reason.length < 10) return reply.code(400).send({ error: 'Provide a decision reason of at least 10 characters.' });
      const approval = await fastify.prisma.releaseApproval.findUnique({ where: { id: approvalId } });
      if (!approval) return reply.code(404).send({ error: 'Release approval request not found.' });
      if (approval.requestedBy === request.authUser!.id) return reply.code(403).send({ error: 'The requester cannot decide their own release approval.' });
      const expectedConfirmation = (body.decision === 'approved' ? 'APPROVE RELEASE ' : 'REJECT RELEASE ') + approval.releaseId;
      if (body.confirmation !== expectedConfirmation) return reply.code(400).send({ error: 'Request-specific release confirmation phrase does not match.' });
      const policy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
        toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
        target: 'release-approval-decision:' + approvalId, environment: approval.targetEnvironment as 'staging' | 'production',
        actorType: 'human', ownerAuthorized: true, ownerConfirmed: true,
      });
      if (policy.decision !== 'ALLOW') {
        return reply.code(403).send({ error: 'Gen-X blocked this release approval decision.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
      }

      const now = new Date();
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const changed = await tx.releaseApproval.updateMany({
          where: {
            id: approvalId, status: 'pending', requestedBy: { not: request.authUser!.id },
            expiresAt: { gt: now }, consumedAt: null,
          },
          data: { status: body.decision, decidedBy: request.authUser!.id, decidedAt: now, reason },
        });
        if (changed.count !== 1) return false;
        await appendAudit(tx, {
          actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_DECIDED', approvalId,
          details: {
            approvalId, releaseId: approval.releaseId, commitSha: approval.commitSha,
            targetEnvironment: approval.targetEnvironment, requestHash: approval.requestHash,
            requestedBy: approval.requestedBy, decidedBy: request.authUser!.id,
            decision: body.decision, reason, policyDecision: policy.decision,
            policyRuleId: policy.ruleId, decidedAt: now.toISOString(),
          },
        });
        return true;
      });
      if (!outcome) return reply.code(409).send({ error: 'Approval is expired, already decided, consumed, or no longer eligible.' });
      return reply.send({
        approvalId, releaseId: approval.releaseId, decision: body.decision,
        decidedBy: request.authUser!.id, decidedAt: now.toISOString(),
        policy: { decision: policy.decision, ruleId: policy.ruleId },
        workflowDispatched: false, deploymentStarted: false,
        nextStep: body.decision === 'approved'
          ? 'A matching release manifest may now be created; the database trigger will consume this approval once.'
          : 'The rejected approval cannot be reused.',
      });
    },
  );
};
 },
          targetEnvironment: { type: 'string', enum: ['staging', 'production'] },
          reason: { type: 'string', minLength: 10, maxLength: 500 },
        },
      },
    },
  }, async (request, reply) => {
    if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
    const body = request.body ?? {} as RequestBody;
    const commitSha = typeof body.commitSha === 'string' ? body.commitSha.trim().toLowerCase() : '';
    const environment = body.targetEnvironment;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!SHA_PATTERN.test(commitSha)) return reply.code(400).send({ error: 'commitSha must be an exact 40-character Git commit SHA.' });
    if (environment !== 'staging' && environment !== 'production') return reply.code(400).send({ error: 'targetEnvironment must be staging or production.' });
    if (reason.length < 10) return reply.code(400).send({ error: 'Provide a release reason of at least 10 characters.' });

    const releaseId = randomUUID();
    const hash = requestHash(releaseId, commitSha, environment);
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
      toolName: 'ryanai_provider_release_approval', action: 'CREATE',
      target: 'release-approval-request:' + releaseId, environment, actorType: 'human', ownerAuthorized: true,
    });
    if (policy.decision !== 'ALLOW') {
      return reply.code(403).send({ error: 'Gen-X blocked this release approval request.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS);
    await fastify.prisma.$transaction(async (tx) => {
      await tx.releaseApproval.create({
        data: {
          id: releaseId, releaseId, commitSha, branch: 'main', targetEnvironment: environment,
          providerOrder: [...PROVIDERS], requestHash: hash, requestedBy: request.authUser!.id,
          status: 'pending', requestedAt: now, expiresAt,
        },
      });
      await appendAudit(tx, {
        actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_REQUESTED', approvalId: releaseId,
        details: {
          approvalId: releaseId, releaseId, commitSha, branch: 'main',
          targetEnvironment: environment, providerOrder: [...PROVIDERS], requestHash: hash,
          requestedBy: request.authUser!.id, status: 'pending', reason,
          policyDecision: policy.decision, policyRuleId: policy.ruleId,
          expiresAt: expiresAt.toISOString(),
        },
      });
    });

    return reply.code(201).send({
      approvalId: releaseId, releaseId, commitSha, branch: 'main',
      targetEnvironment: environment, providerOrder: [...PROVIDERS],
      requestHash: hash, status: 'pending', requestedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(), policy: { decision: policy.decision, ruleId: policy.ruleId },
      workflowDispatched: false, deploymentStarted: false,
      nextStep: 'A different verified human owner must decide this request before expiry.',
    });
  });

  fastify.post<{ Params: { approvalId: string }; Body: DecisionBody }>(
    '/api/release-approvals/:approvalId/decision',
    {
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
      schema: {
        params: {
          type: 'object',
          additionalProperties: false,
          required: ['approvalId'],
          properties: {
            approvalId: { type: 'string', pattern: '^[0-9a-fA-F-]{36}' },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['decision', 'reason', 'confirmation'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            reason: { type: 'string', minLength: 10, maxLength: 500 },
            confirmation: { type: 'string', minLength: 10, maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
      const approvalId = request.params.approvalId;
      if (!UUID_PATTERN.test(approvalId)) return reply.code(400).send({ error: 'Invalid release approval reference.' });
      const body = request.body ?? {} as DecisionBody;
      if (body.decision !== 'approved' && body.decision !== 'rejected') return reply.code(400).send({ error: 'decision must be approved or rejected.' });
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (reason.length < 10) return reply.code(400).send({ error: 'Provide a decision reason of at least 10 characters.' });
      const approval = await fastify.prisma.releaseApproval.findUnique({ where: { id: approvalId } });
      if (!approval) return reply.code(404).send({ error: 'Release approval request not found.' });
      if (approval.requestedBy === request.authUser!.id) return reply.code(403).send({ error: 'The requester cannot decide their own release approval.' });
      const expectedConfirmation = (body.decision === 'approved' ? 'APPROVE RELEASE ' : 'REJECT RELEASE ') + approval.releaseId;
      if (body.confirmation !== expectedConfirmation) return reply.code(400).send({ error: 'Request-specific release confirmation phrase does not match.' });
      const policy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
        toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
        target: 'release-approval-decision:' + approvalId, environment: approval.targetEnvironment as 'staging' | 'production',
        actorType: 'human', ownerAuthorized: true, ownerConfirmed: true,
      });
      if (policy.decision !== 'ALLOW') {
        return reply.code(403).send({ error: 'Gen-X blocked this release approval decision.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
      }

      const now = new Date();
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const changed = await tx.releaseApproval.updateMany({
          where: {
            id: approvalId, status: 'pending', requestedBy: { not: request.authUser!.id },
            expiresAt: { gt: now }, consumedAt: null,
          },
          data: { status: body.decision, decidedBy: request.authUser!.id, decidedAt: now, reason },
        });
        if (changed.count !== 1) return false;
        await appendAudit(tx, {
          actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_DECIDED', approvalId,
          details: {
            approvalId, releaseId: approval.releaseId, commitSha: approval.commitSha,
            targetEnvironment: approval.targetEnvironment, requestHash: approval.requestHash,
            requestedBy: approval.requestedBy, decidedBy: request.authUser!.id,
            decision: body.decision, reason, policyDecision: policy.decision,
            policyRuleId: policy.ruleId, decidedAt: now.toISOString(),
          },
        });
        return true;
      });
      if (!outcome) return reply.code(409).send({ error: 'Approval is expired, already decided, consumed, or no longer eligible.' });
      return reply.send({
        approvalId, releaseId: approval.releaseId, decision: body.decision,
        decidedBy: request.authUser!.id, decidedAt: now.toISOString(),
        policy: { decision: policy.decision, ruleId: policy.ruleId },
        workflowDispatched: false, deploymentStarted: false,
        nextStep: body.decision === 'approved'
          ? 'A matching release manifest may now be created; the database trigger will consume this approval once.'
          : 'The rejected approval cannot be reused.',
      });
    },
  );
};
 },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['decision', 'reason', 'confirmation'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            reason: { type: 'string', minLength: 10, maxLength: 500 },
            confirmation: { type: 'string', minLength: 10, maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
      const approvalId = request.params.approvalId;
      if (!UUID_PATTERN.test(approvalId)) return reply.code(400).send({ error: 'Invalid release approval reference.' });
      const body = request.body ?? {} as DecisionBody;
      if (body.decision !== 'approved' && body.decision !== 'rejected') return reply.code(400).send({ error: 'decision must be approved or rejected.' });
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (reason.length < 10) return reply.code(400).send({ error: 'Provide a decision reason of at least 10 characters.' });
      const approval = await fastify.prisma.releaseApproval.findUnique({ where: { id: approvalId } });
      if (!approval) return reply.code(404).send({ error: 'Release approval request not found.' });
      if (approval.requestedBy === request.authUser!.id) return reply.code(403).send({ error: 'The requester cannot decide their own release approval.' });
      const expectedConfirmation = (body.decision === 'approved' ? 'APPROVE RELEASE ' : 'REJECT RELEASE ') + approval.releaseId;
      if (body.confirmation !== expectedConfirmation) return reply.code(400).send({ error: 'Request-specific release confirmation phrase does not match.' });
      const policy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
        toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
        target: 'release-approval-decision:' + approvalId, environment: approval.targetEnvironment as 'staging' | 'production',
        actorType: 'human', ownerAuthorized: true, ownerConfirmed: true,
      });
      if (policy.decision !== 'ALLOW') {
        return reply.code(403).send({ error: 'Gen-X blocked this release approval decision.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
      }

      const now = new Date();
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const changed = await tx.releaseApproval.updateMany({
          where: {
            id: approvalId, status: 'pending', requestedBy: { not: request.authUser!.id },
            expiresAt: { gt: now }, consumedAt: null,
          },
          data: { status: body.decision, decidedBy: request.authUser!.id, decidedAt: now, reason },
        });
        if (changed.count !== 1) return false;
        await appendAudit(tx, {
          actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_DECIDED', approvalId,
          details: {
            approvalId, releaseId: approval.releaseId, commitSha: approval.commitSha,
            targetEnvironment: approval.targetEnvironment, requestHash: approval.requestHash,
            requestedBy: approval.requestedBy, decidedBy: request.authUser!.id,
            decision: body.decision, reason, policyDecision: policy.decision,
            policyRuleId: policy.ruleId, decidedAt: now.toISOString(),
          },
        });
        return true;
      });
      if (!outcome) return reply.code(409).send({ error: 'Approval is expired, already decided, consumed, or no longer eligible.' });
      return reply.send({
        approvalId, releaseId: approval.releaseId, decision: body.decision,
        decidedBy: request.authUser!.id, decidedAt: now.toISOString(),
        policy: { decision: policy.decision, ruleId: policy.ruleId },
        workflowDispatched: false, deploymentStarted: false,
        nextStep: body.decision === 'approved'
          ? 'A matching release manifest may now be created; the database trigger will consume this approval once.'
          : 'The rejected approval cannot be reused.',
      });
    },
  );
};
 },
          targetEnvironment: { type: 'string', enum: ['staging', 'production'] },
          reason: { type: 'string', minLength: 10, maxLength: 500 },
        },
      },
    },
  }, async (request, reply) => {
    if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
    const body = request.body ?? {} as RequestBody;
    const commitSha = typeof body.commitSha === 'string' ? body.commitSha.trim().toLowerCase() : '';
    const environment = body.targetEnvironment;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!SHA_PATTERN.test(commitSha)) return reply.code(400).send({ error: 'commitSha must be an exact 40-character Git commit SHA.' });
    if (environment !== 'staging' && environment !== 'production') return reply.code(400).send({ error: 'targetEnvironment must be staging or production.' });
    if (reason.length < 10) return reply.code(400).send({ error: 'Provide a release reason of at least 10 characters.' });

    const releaseId = randomUUID();
    const hash = requestHash(releaseId, commitSha, environment);
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
      toolName: 'ryanai_provider_release_approval', action: 'CREATE',
      target: 'release-approval-request:' + releaseId, environment, actorType: 'human', ownerAuthorized: true,
    });
    if (policy.decision !== 'ALLOW') {
      return reply.code(403).send({ error: 'Gen-X blocked this release approval request.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS);
    await fastify.prisma.$transaction(async (tx) => {
      await tx.releaseApproval.create({
        data: {
          id: releaseId, releaseId, commitSha, branch: 'main', targetEnvironment: environment,
          providerOrder: [...PROVIDERS], requestHash: hash, requestedBy: request.authUser!.id,
          status: 'pending', requestedAt: now, expiresAt,
        },
      });
      await appendAudit(tx, {
        actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_REQUESTED', approvalId: releaseId,
        details: {
          approvalId: releaseId, releaseId, commitSha, branch: 'main',
          targetEnvironment: environment, providerOrder: [...PROVIDERS], requestHash: hash,
          requestedBy: request.authUser!.id, status: 'pending', reason,
          policyDecision: policy.decision, policyRuleId: policy.ruleId,
          expiresAt: expiresAt.toISOString(),
        },
      });
    });

    return reply.code(201).send({
      approvalId: releaseId, releaseId, commitSha, branch: 'main',
      targetEnvironment: environment, providerOrder: [...PROVIDERS],
      requestHash: hash, status: 'pending', requestedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(), policy: { decision: policy.decision, ruleId: policy.ruleId },
      workflowDispatched: false, deploymentStarted: false,
      nextStep: 'A different verified human owner must decide this request before expiry.',
    });
  });

  fastify.post<{ Params: { approvalId: string }; Body: DecisionBody }>(
    '/api/release-approvals/:approvalId/decision',
    {
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
      schema: {
        params: {
          type: 'object',
          additionalProperties: false,
          required: ['approvalId'],
          properties: {
            approvalId: { type: 'string', pattern: '^[0-9a-fA-F-]{36}' },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['decision', 'reason', 'confirmation'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            reason: { type: 'string', minLength: 10, maxLength: 500 },
            confirmation: { type: 'string', minLength: 10, maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!trustedHuman(request)) return reply.code(403).send({ error: 'A verified human owner session is required.' });
      const approvalId = request.params.approvalId;
      if (!UUID_PATTERN.test(approvalId)) return reply.code(400).send({ error: 'Invalid release approval reference.' });
      const body = request.body ?? {} as DecisionBody;
      if (body.decision !== 'approved' && body.decision !== 'rejected') return reply.code(400).send({ error: 'decision must be approved or rejected.' });
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (reason.length < 10) return reply.code(400).send({ error: 'Provide a decision reason of at least 10 characters.' });
      const approval = await fastify.prisma.releaseApproval.findUnique({ where: { id: approvalId } });
      if (!approval) return reply.code(404).send({ error: 'Release approval request not found.' });
      if (approval.requestedBy === request.authUser!.id) return reply.code(403).send({ error: 'The requester cannot decide their own release approval.' });
      const expectedConfirmation = (body.decision === 'approved' ? 'APPROVE RELEASE ' : 'REJECT RELEASE ') + approval.releaseId;
      if (body.confirmation !== expectedConfirmation) return reply.code(400).send({ error: 'Request-specific release confirmation phrase does not match.' });
      const policy = evaluateGenXSecurityEvent({
        agentId: 'ryanai-release-control-plane', principal: request.authUser!.id,
        toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
        target: 'release-approval-decision:' + approvalId, environment: approval.targetEnvironment as 'staging' | 'production',
        actorType: 'human', ownerAuthorized: true, ownerConfirmed: true,
      });
      if (policy.decision !== 'ALLOW') {
        return reply.code(403).send({ error: 'Gen-X blocked this release approval decision.', policy: { decision: policy.decision, ruleId: policy.ruleId } });
      }

      const now = new Date();
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const changed = await tx.releaseApproval.updateMany({
          where: {
            id: approvalId, status: 'pending', requestedBy: { not: request.authUser!.id },
            expiresAt: { gt: now }, consumedAt: null,
          },
          data: { status: body.decision, decidedBy: request.authUser!.id, decidedAt: now, reason },
        });
        if (changed.count !== 1) return false;
        await appendAudit(tx, {
          actorId: request.authUser!.id, eventType: 'RELEASE_APPROVAL_DECIDED', approvalId,
          details: {
            approvalId, releaseId: approval.releaseId, commitSha: approval.commitSha,
            targetEnvironment: approval.targetEnvironment, requestHash: approval.requestHash,
            requestedBy: approval.requestedBy, decidedBy: request.authUser!.id,
            decision: body.decision, reason, policyDecision: policy.decision,
            policyRuleId: policy.ruleId, decidedAt: now.toISOString(),
          },
        });
        return true;
      });
      if (!outcome) return reply.code(409).send({ error: 'Approval is expired, already decided, consumed, or no longer eligible.' });
      return reply.send({
        approvalId, releaseId: approval.releaseId, decision: body.decision,
        decidedBy: request.authUser!.id, decidedAt: now.toISOString(),
        policy: { decision: policy.decision, ruleId: policy.ruleId },
        workflowDispatched: false, deploymentStarted: false,
        nextStep: body.decision === 'approved'
          ? 'A matching release manifest may now be created; the database trigger will consume this approval once.'
          : 'The rejected approval cannot be reused.',
      });
    },
  );
};
