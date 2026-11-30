import { describe, expect, it, vi } from 'vitest';
import { ryanAIEvaluationManifestDigest } from './securityControlPlane.js';
import { approveRyanAIEvaluationRun } from './evaluationApproval.js';

const manifest = {
  schemaVersion: 'ryanai-model-evaluation/v1',
  modelId: 'reasoning.candidate',
  upstreamRevision: 'a'.repeat(40),
  artifactDigest: 'b'.repeat(64),
  taskFamily: 'reasoning',
  fixtureDigest: 'c'.repeat(64),
  executionMode: 'offline_benchmark',
  resourceCeiling: { maxCpuCores: 8, maxMemoryMiB: 32768, maxGpuMemoryMiB: 0, maxDurationSeconds: 1800 },
  expiresAt: '2026-12-01T00:00:00.000Z',
  capabilities: ['evaluation.fixture.read', 'evaluation.inference', 'evaluation.evidence.append'],
};

function transaction(run: Record<string, unknown>) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    agentRun: {
      findUnique: vi.fn().mockResolvedValue({ ...run, evidence: [] }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    agentRunEvidence: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => data),
    },
  };
  return tx;
}

describe('RyanAI isolated evaluation approval transaction', () => {
  const now = new Date('2026-11-30T12:00:00.000Z');
  const digest = ryanAIEvaluationManifestDigest(manifest);
  const run = {
    id: 'evaluation-run-1',
    userId: 'owner-1',
    queueType: 'evaluation',
    status: 'queued',
    approvalStatus: 'pending',
    approvedBy: null,
    approvedAt: null,
    approvedPlanHash: null,
    cancelRequestedAt: null,
    planSnapshot: manifest,
    planHash: digest,
  };

  it('persists reviewer, exact manifest digest, and scoped evidence without starting execution', async () => {
    const tx = transaction(run);
    const result = await approveRyanAIEvaluationRun(tx as never, {
      runId: run.id, reviewerId: 'reviewer-1', now,
    });
    expect(result).toMatchObject({ approved: true, runId: run.id, manifestDigest: digest, approvedAt: now });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.agentRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ queueType: 'evaluation', approvalStatus: 'pending', planHash: digest, cancelRequestedAt: null }),
      data: expect.objectContaining({ approvalStatus: 'approved', approvedBy: 'reviewer-1', approvedPlanHash: digest }),
    }));
    expect(tx.agentRunEvidence.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'approval.approved', actorId: 'reviewer-1',
        payload: expect.objectContaining({
          manifestDigest: digest, executionMode: 'offline_benchmark', approvalScope: 'model_evaluation',
        }),
      }),
    }));
  });

  it('rejects owner self-review before any update or evidence append', async () => {
    const tx = transaction(run);
    const result = await approveRyanAIEvaluationRun(tx as never, {
      runId: run.id, reviewerId: 'owner-1', now,
    });
    expect(result).toEqual({ approved: false, reason: 'owner_cannot_review' });
    expect(tx.agentRun.updateMany).not.toHaveBeenCalled();
    expect(tx.agentRunEvidence.create).not.toHaveBeenCalled();
  });

  it('rejects a generic queue, cancellation, and manifest hash drift', async () => {
    for (const changed of [
      { ...run, queueType: 'reasoning' },
      { ...run, cancelRequestedAt: now },
      { ...run, planHash: 'd'.repeat(64) },
    ]) {
      const tx = transaction(changed);
      const result = await approveRyanAIEvaluationRun(tx as never, {
        runId: run.id, reviewerId: 'reviewer-1', now,
      });
      expect(result.approved).toBe(false);
      expect(tx.agentRun.updateMany).not.toHaveBeenCalled();
      expect(tx.agentRunEvidence.create).not.toHaveBeenCalled();
    }
  });

  it('rejects a corrupted existing evidence chain before approval', async () => {
    const tx = transaction(run);
    tx.agentRun.findUnique.mockResolvedValue({
      ...run,
      evidence: [{
        runId: run.id, sequence: 2, eventType: 'tampered', actorId: null,
        payload: {}, previousHash: null, hash: 'f'.repeat(64),
      }],
    });
    const result = await approveRyanAIEvaluationRun(tx as never, {
      runId: run.id, reviewerId: 'reviewer-1', now,
    });
    expect(result).toEqual({ approved: false, reason: 'evidence_chain_invalid' });
    expect(tx.agentRun.updateMany).not.toHaveBeenCalled();
    expect(tx.agentRunEvidence.create).not.toHaveBeenCalled();
  });
});
