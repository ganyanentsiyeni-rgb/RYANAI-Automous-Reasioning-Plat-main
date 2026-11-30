import { beforeEach, describe, expect, it, vi } from 'vitest';

const memoryEntry = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
}));
vi.mock('../../lib/prisma.js', () => ({ prisma: { memoryEntry } }));

import {
  forgetMemoryTool,
  recallMemoryTool,
  rememberFactTool,
} from './memoryTools.js';

const asUser = { configurable: { userId: 'user-1' } };
const approvedMemoryWrite = {
  configurable: {
    userId: 'user-1',
    ryanaiMemoryApproval: { approvedAgentRun: true, ownerConfirmed: true },
  },
};

beforeEach(() => vi.clearAllMocks());

describe('memory tools', () => {
  it('saves a fact for the signed-in user only', async () => {
    memoryEntry.upsert.mockResolvedValue({ key: 'language' });
    await rememberFactTool.invoke(
      { key: 'language', value: 'TypeScript', category: 'preference' },
      approvedMemoryWrite,
    );
    expect(memoryEntry.upsert).toHaveBeenCalledWith({
      where: { userId_key: { userId: 'user-1', key: 'language' } },
      create: { userId: 'user-1', key: 'language', value: 'TypeScript', category: 'preference' },
      update: { value: 'TypeScript', category: 'preference' },
    });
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
