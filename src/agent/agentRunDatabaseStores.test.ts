import { describe, expect, it, vi } from 'vitest';
import { probeAgentRunDatabaseStores, type AgentRunDatabaseStores } from './agentRunDatabaseStores.js';

describe('AgentRun three-database runtime access', () => {
  it('performs a real read-only round trip against all stores concurrently', async () => {
    const calls: string[] = [];
    const stores = {
      primary: {
        $queryRawUnsafe: vi.fn(async () => { calls.push('supabase'); return 1; }),
      },
      audiobook: {
        $queryRawUnsafe: vi.fn(async () => { calls.push('neon'); return 1; }),
      },
      documents: {
        db: vi.fn(() => ({
          command: vi.fn(async () => { calls.push('mongodb'); return { ok: 1 }; }),
        })),
      },
    } as unknown as AgentRunDatabaseStores;

    const results = await probeAgentRunDatabaseStores(stores);

    expect(calls).toHaveLength(3);
    expect(new Set(calls)).toEqual(new Set(['supabase', 'neon', 'mongodb']));
    expect(results.map((item) => item.store).sort()).toEqual(['mongodb', 'neon', 'supabase']);
    expect(results.every((item) => Number.isFinite(item.latencyMs) && item.latencyMs >= 0)).toBe(true);
  });

  it('fails the operation when any required store cannot be reached', async () => {
    const stores = {
      primary: { $queryRawUnsafe: vi.fn().mockResolvedValue(1) },
      audiobook: { $queryRawUnsafe: vi.fn().mockRejectedValue(new Error('Neon unavailable')) },
      documents: { db: vi.fn(() => ({ command: vi.fn().mockResolvedValue({ ok: 1 }) })) },
    } as unknown as AgentRunDatabaseStores;

    await expect(probeAgentRunDatabaseStores(stores)).rejects.toThrow('Neon unavailable');
  });
});
