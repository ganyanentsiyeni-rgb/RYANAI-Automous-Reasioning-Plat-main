import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  consumePluginHumanGateApproval,
  finishPluginHumanGateExecution,
} from './pluginHumanGate.js';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

const ownerId = '11111111-1111-4111-8111-111111111111';
const reviewerId = '22222222-2222-4222-8222-222222222222';
const gateId = '33333333-3333-4333-8333-333333333333';
const connectionId = '44444444-4444-4444-8444-444444444444';
const payload = { pullRequest: 42, operation: 'merge' };
const payloadHash = digest(canonical(payload));
const binding = {
  kind: 'plugin',
  provider_id: 'github',
  capability_id: 'pull_requests.write',
  connection_id: connectionId,
  payload_hash: payloadHash,
};
const gate = {
  id: gateId,
  ownerUserId: ownerId,
  reviewerUserId: reviewerId,
  scope: 'plugin',
  action: 'plugin.execute',
  status: 'approved',
  invalidatedAt: null,
  consumedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  binding,
  bindingHash: digest(canonical(binding)),
  reviews: [{ actorUserId: reviewerId, decision: 'accept_for_approval' }],
  approvals: { actorUserId: ownerId, decision: 'approve' },
};

function createTransaction(overrides: Record<string, unknown> = {}) {
  const tx = {
    humanGate: {
      findFirst: vi.fn().mockResolvedValue(gate),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    pluginProviderConnection: {
      findFirst: vi.fn().mockResolvedValue({ id: connectionId }),
    },
    humanGateEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'event-1' }),
    },
    ...overrides,
  };
  return tx as unknown as Prisma.TransactionClient & typeof tx;
}

describe('plugin HumanGate approval verifier', () => {
  it('requires independent review, owner approval, exact payload and owner connection, then consumes once', async () => {
    const tx = createTransaction();
    const result = await consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github',
      capabilityId: 'pull_requests.write',
      connectionId,
      payload,
      payloadHash,
    });

    expect(result).toEqual({
      approvalId: gateId, payloadHash, providerId: 'github',
      capabilityId: 'pull_requests.write', connectionId,
    });
    expect(tx.pluginProviderConnection.findFirst).toHaveBeenCalledWith({
      where: { id: connectionId, ownerUserId: ownerId, providerId: 'github', status: 'connected', revokedAt: null },
      select: { id: true },
    });
    expect(tx.humanGate.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: gateId, ownerUserId: ownerId, status: 'approved', consumedAt: null }),
      data: expect.objectContaining({ status: 'executing', consumedAt: expect.any(Date) }),
    }));
    expect(tx.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'plugin_execution_claimed', actorUserId: ownerId }),
    }));
  });

  it('rejects a different payload before looking up or consuming the approval', async () => {
    const tx = createTransaction();
    await expect(consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github', capabilityId: 'pull_requests.write', connectionId,
      payload: { pullRequest: 43, operation: 'merge' }, payloadHash,
    })).rejects.toThrow('payload digest does not match');
    expect(tx.humanGate.findFirst).not.toHaveBeenCalled();
    expect(tx.humanGate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a connection that is no longer connected to the owner', async () => {
    const tx = createTransaction({
      pluginProviderConnection: { findFirst: vi.fn().mockResolvedValue(null) },
    });
    await expect(consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github', capabilityId: 'pull_requests.write', connectionId, payload, payloadHash,
    })).rejects.toThrow('missing, revoked or belongs to another owner');
    expect(tx.humanGate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an approval without the assigned independent reviewer decision', async () => {
    const tx = createTransaction({
      humanGate: {
        findFirst: vi.fn().mockResolvedValue({ ...gate, reviews: [{ actorUserId: ownerId, decision: 'accept_for_approval' }] }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    });
    await expect(consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github', capabilityId: 'pull_requests.write', connectionId, payload, payloadHash,
    })).rejects.toThrow('independent accepted review');
    expect(tx.humanGate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an approval decision made by anyone other than the owner', async () => {
    const tx = createTransaction({
      humanGate: {
        findFirst: vi.fn().mockResolvedValue({ ...gate, approvals: { actorUserId: reviewerId, decision: 'approve' } }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    });
    await expect(consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github', capabilityId: 'pull_requests.write', connectionId, payload, payloadHash,
    })).rejects.toThrow('independent accepted review and owner approval');
    expect(tx.humanGate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects concurrent replay when another request consumes the gate first', async () => {
    const tx = createTransaction({
      humanGate: {
        findFirst: vi.fn().mockResolvedValue(gate),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    });
    await expect(consumePluginHumanGateApproval(tx, ownerId, gateId, {
      providerId: 'github', capabilityId: 'pull_requests.write', connectionId, payload, payloadHash,
    })).rejects.toThrow('consumed, expired or invalidated concurrently');
    expect(tx.humanGateEvent.create).not.toHaveBeenCalled();
  });

  it('persists the terminal execution outcome only for a consumed plugin gate', async () => {
    const tx = createTransaction();
    await finishPluginHumanGateExecution(tx, ownerId, gateId, 'completed');
    expect(tx.humanGate.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: gateId, ownerUserId: ownerId, scope: 'plugin', status: 'executing' }),
      data: { status: 'completed' },
    }));
    expect(tx.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'plugin_execution_completed' }),
    }));
  });
});
