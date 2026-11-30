import { beforeEach, describe, expect, it, vi } from 'vitest';

const memoryEntry = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  agentRun: { findFirst: vi.fn() },
  tx: {
    $queryRaw: vi.fn(),
    agentRun: { findFirst: vi.fn() },
    memoryEntry: { upsert: vi.fn() },
    agentRunEvidence: { findFirst: vi.fn(), create: vi.fn() },
  },
  transaction: vi.fn(),
}));
vi.mock('../../lib/prisma.js', () => ({ prisma: {
  memoryEntry, agentRun: memoryEntry.agentRun,
  $transaction: memoryEntry.transaction,
} }));

import {
  forgetMemoryTool,
  recallMemoryTool,
  rememberFactTool,
} from './memoryTools.js';

const asUser = { configurable: { userId: 'user-1' } };
const approvedMemoryWrite = {
  configurable: {
    userId: 'user-1',
    ryanaiMemoryApproval: {
      approvedAgentRun: true, ownerConfirmed: true,
      agentRunId: '123e4567-e89b-42d3-a456-426614174000',
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  memoryEntry.agentRun.findFirst.mockResolvedValue({ id: '123e4567-e89b-42d3-a456-426614174000' });
  memoryEntry.tx.agentRun.findFirst.mockResolvedValue({ id: '123e4567-e89b-42d3-a456-426614174000', workerId: 'worker-1' });
  memoryEntry.tx.agentRunEvidence.findFirst.mockResolvedValue(null);
  memoryEntry.tx.agentRunEvidence.create.mockResolvedValue({ id: 'evidence-1' });
  memoryEntry.tx.memoryEntry.upsert.mockResolvedValue({ key: 'language' });
  memoryEntry.transaction.mockImplementation(async (callback) => callback(memoryEntry.tx));
});

describe('memory tools', () => {
  it('saves a fact for the signed-in user only', async () => {
    memoryEntry.upsert.mockResolvedValue({ key: 'language' });
    await rememberFactTool.invoke(
      { key: 'language', value: 'TypeScript', category: 'preference' },
      approvedMemoryWrite,
    );
    expect(memoryEntry.tx.agentRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: '123e4567-e89b-42d3-a456-426614174000', userId: 'user-1',
        approvalStatus: 'approved', status: 'running', workerId: { not: null },
        leaseExpiresAt: { gt: expect.any(Date) },
      }),
      select: { id: true, workerId: true },
    }));
    expect(memoryEntry.tx.$queryRaw).toHaveBeenCalled();
    expect(memoryEntry.tx.memoryEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_key: { userId: 'user-1', key: 'language' } },
      create: { userId: 'user-1', key: 'language', value: 'TypeScript', category: 'preference' },
      update: { value: 'TypeScript', category: 'preference' },
    }));
    expect(memoryEntry.tx.agentRunEvidence.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        runId: '123e4567-e89b-42d3-a456-426614174000', eventType: 'memory.write', actorId: 'worker-1',
        payload: expect.objectContaining({ schema: 'ryanai-memory-provenance/v1', ownerId: 'user-1', contentTrust: 'model_output_untrusted_until_owner_confirmed' }),
      }),
    }));
  });

  it('does not report a memory write as successful when provenance append fails', async () => {
    memoryEntry.tx.agentRunEvidence.create.mockRejectedValueOnce(new Error('evidence append failed'));
    await expect(rememberFactTool.invoke(
      { key: 'language', value: 'TypeScript', category: 'preference' }, approvedMemoryWrite,
    )).rejects.toThrow('evidence append failed');
    expect(memoryEntry.tx.memoryEntry.upsert).toHaveBeenCalled();
  });

  it('searches only the memory of the signed-in user', async () => {
    memoryEntry.findMany.mockResolvedValue([]);
    await recallMemoryTool.invoke({ query: 'type' }, asUser);
    expect(memoryEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'user-1' }),
        take: 10,
      }),
    );
  });

  it('fails closed for agent memory deletion even with an approved write context', async () => {
    await expect(forgetMemoryTool.invoke({ key: 'language' }, approvedMemoryWrite))
      .rejects.toThrow(/Gen-X denied agent Memory Vault mutation/);
    expect(memoryEntry.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects an expired or unapproved AgentRun before touching memory', async () => {
    memoryEntry.tx.agentRun.findFirst.mockResolvedValue(null);
    await expect(rememberFactTool.invoke(
      { key: 'language', value: 'TypeScript', category: 'preference' }, approvedMemoryWrite,
    )).rejects.toThrow(/live, approved AgentRun/);
    expect(memoryEntry.tx.memoryEntry.upsert).not.toHaveBeenCalled();
  });

  it('requires separate Gen-X owner confirmation before saving a fact', async () => {
    await expect(rememberFactTool.invoke(
      { key: 'language', value: 'TypeScript', category: 'preference' }, asUser,
    )).rejects.toThrow(/Gen-X denied agent Memory Vault mutation/);
    expect(memoryEntry.upsert).not.toHaveBeenCalled();
  });

  it('fails without an authenticated user and does not touch the database', async () => {
    await expect(recallMemoryTool.invoke({ query: 'type' })).rejects.toThrow(
      /authenticated user/,
    );
    expect(memoryEntry.findMany).not.toHaveBeenCalled();
  });
});
