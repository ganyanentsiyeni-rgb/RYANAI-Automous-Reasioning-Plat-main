import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { PluginHumanApprovalVerifier } from './pluginExecutor.js';

export interface PluginHumanGateBinding {
  readonly providerId: string;
  readonly capabilityId: string;
  readonly connectionId: string;
  readonly payload: unknown;
  readonly payloadHash: string;
}

export interface ConsumedPluginHumanApproval {
  readonly approvalId: string;
  readonly payloadHash: string;
  readonly providerId: string;
  readonly capabilityId: string;
  readonly connectionId: string;
}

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
const SHA256 = /^[0-9a-f]{64}$/i;

async function appendPluginGateEvent(
  tx: Prisma.TransactionClient,
  gateId: string,
  actorUserId: string,
  eventType: string,
  payload: unknown,
): Promise<void> {
  const previous = await tx.humanGateEvent.findFirst({
    where: { humanGateId: gateId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { hash: true },
  });
  const createdAt = new Date();
  const envelope = {
    gateId, actorUserId, eventType, payload,
    previousHash: previous?.hash ?? null,
    createdAt: createdAt.toISOString(),
  };
  await tx.humanGateEvent.create({
    data: {
      humanGateId: gateId,
      actorUserId,
      eventType,
      payload: payload as Prisma.InputJsonValue,
      previousHash: previous?.hash ?? null,
      hash: digest(canonical(envelope)),
      createdAt,
    },
  });
}

/**
 * Revalidates and atomically consumes a plugin-scoped HumanGate approval.
 * Call inside the same database transaction used to authorize a plugin action.
 * The gate ID is the public approvalId; no Comms approval is accepted here.
 */
export async function consumePluginHumanGateApproval(
  tx: Prisma.TransactionClient,
  ownerUserId: string,
  approvalId: string,
  expected: PluginHumanGateBinding,
): Promise<ConsumedPluginHumanApproval> {
  if (!ownerUserId.trim() || !UUID.test(approvalId) || !UUID.test(expected.connectionId)
    || !/^[a-z][a-z0-9-]{1,63}$/.test(expected.providerId)
    || !/^[a-z][a-z0-9_.:-]{1,95}$/i.test(expected.capabilityId)
    || !SHA256.test(expected.payloadHash)
    || digest(canonical(expected.payload)) !== expected.payloadHash.toLowerCase()) {
    throw new Error('Plugin HumanGate binding is invalid or its payload digest does not match.');
  }

  const gate = await tx.humanGate.findFirst({
    where: {
      id: approvalId,
      ownerUserId,
      scope: 'plugin',
      action: 'plugin.execute',
      status: 'approved',
      invalidatedAt: null,
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: { reviews: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }, approvals: true },
  });
  if (!gate || !isRecord(gate.binding)) {
    throw new Error('An active, owner-scoped plugin HumanGate approval is required.');
  }

  const binding = gate.binding;
  const expectedBinding = {
    kind: 'plugin',
    provider_id: expected.providerId,
    capability_id: expected.capabilityId,
    connection_id: expected.connectionId,
    payload_hash: expected.payloadHash.toLowerCase(),
  };
  if (canonical(binding) !== canonical(expectedBinding)
    || gate.bindingHash !== digest(canonical(expectedBinding))) {
    throw new Error('Plugin HumanGate approval does not match this provider, capability, connection and payload.');
  }

  const review = gate.reviews[0]; // query order is newest-first
  if (!gate.reviewerUserId || !review || review.decision !== 'accept_for_approval'
    || review.actorUserId !== gate.reviewerUserId || review.actorUserId === ownerUserId
    || !gate.approvals || gate.approvals.decision !== 'approve'
    || gate.approvals.actorUserId !== ownerUserId) {
    throw new Error('Plugin HumanGate approval lacks an independent accepted review and owner approval.');
  }

  const connection = await tx.pluginProviderConnection.findFirst({
    where: {
      id: expected.connectionId,
      ownerUserId,
      providerId: expected.providerId,
      status: 'connected',
      revokedAt: null,
    },
    select: { id: true },
  });
  if (!connection) {
    throw new Error('The plugin connection is missing, revoked or belongs to another owner/provider.');
  }

  const now = new Date();
  const consumed = await tx.humanGate.updateMany({
    where: {
      id: gate.id,
      ownerUserId,
      scope: 'plugin',
      status: 'approved',
      bindingHash: gate.bindingHash,
      invalidatedAt: null,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { status: 'executing', consumedAt: now },
  });
  if (consumed.count !== 1) {
    throw new Error('Plugin HumanGate approval was consumed, expired or invalidated concurrently.');
  }

  await appendPluginGateEvent(tx, gate.id, ownerUserId, 'plugin_execution_claimed', {
    providerId: expected.providerId,
    capabilityId: expected.capabilityId,
    connectionId: expected.connectionId,
    payloadHash: expected.payloadHash.toLowerCase(),
  });

  return {
    approvalId: gate.id,
    payloadHash: expected.payloadHash.toLowerCase(),
    providerId: expected.providerId,
    capabilityId: expected.capabilityId,
    connectionId: expected.connectionId,
  };
}

/** Persist the terminal outcome after the adapter returns or throws. */
export async function finishPluginHumanGateExecution(
  tx: Prisma.TransactionClient,
  ownerUserId: string,
  approvalId: string,
  outcome: 'completed' | 'failed',
): Promise<void> {
  const updated = await tx.humanGate.updateMany({
    where: {
      id: approvalId,
      ownerUserId,
      scope: 'plugin',
      status: 'executing',
      consumedAt: { not: null },
      invalidatedAt: null,
    },
    data: { status: outcome },
  });
  if (updated.count !== 1) {
    throw new Error('Plugin HumanGate execution is not in a finalizable state.');
  }
  await appendPluginGateEvent(tx, approvalId, ownerUserId, `plugin_execution_${outcome}`, { outcome });
}


/** Bind the database-backed verifier to a Prisma client for plugin execution. */
export function createPluginHumanGateVerifier(prisma: PrismaClient): PluginHumanApprovalVerifier {
  return async (input) => prisma.$transaction((tx) => consumePluginHumanGateApproval(
    tx,
    input.ownerUserId,
    input.approvalId,
    {
      providerId: input.providerId,
      capabilityId: input.capabilityId,
      connectionId: input.connectionId,
      payload: input.payload,
      payloadHash: input.payloadHash,
    },
  ));
}
