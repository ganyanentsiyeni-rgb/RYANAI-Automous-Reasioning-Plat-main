import { describe, expect, it, vi } from 'vitest';
import { ryanAIEvaluationManifestDigest } from './securityControlPlane.js';
import { approveRyanAIEvaluationRun, revalidateRyanAIEvaluationBeforeInference } from './evaluationApproval.js';
import { sha256 } from './engineeringEvidence.js';
import type { Prisma } from '@prisma/client';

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

describe('RyanAI evaluation pre-inference authorization revalidation', () => {
  const now = new Date('2026-11-30T12:00:00.000Z');
  const approvalManifest = {
    ...manifest,
    expiresAt: '2026-12-01T00:00:00.000Z',
  };
  const approvalDigest = ryanAIEvaluationManifestDigest(approvalManifest);

  function invocationFixture(overrides: Record<string, unknown> = {}) {
    const payload = {
      approvalScope: 'model_evaluation',
      executionMode: 'offline_benchmark',
      manifestDigest: approvalDigest,
    };
    const hash = sha256([
      'evaluation-run-1', '1', 'approval.approved', 'reviewer-1', '', JSON.stringify(payload),
    ].join('\n'));
    const evidence = [{
      id: 'evidence-1', runId: 'evaluation-run-1', sequence: 1,
      eventType: 'approval.approved', actorId: 'reviewer-1', payload,
      previousHash: null, hash, createdAt: new Date('2026-11-30T10:00:00.000Z'),
    }];
    const run = {
      ...{
        id: 'evaluation-run-1', userId: 'owner-1', queueType: 'evaluation',
        status: 'running', approvalStatus: 'approved', approvedBy: 'reviewer-1',
        approvedAt: new Date('2026-11-30T10:00:00.000Z'),
        planHash: approvalDigest, approvedPlanHash: approvalDigest,
        workerId: 'evaluation-worker-1', attempts: 1,
        lockedAt: new Date('2026-11-30T11:59:30.000Z'),
        leaseExpiresAt: new Date('2026-11-30T12:00:30.000Z'),
        cancelRequestedAt: null, planSnapshot: approvalManifest,
      },
      ...overrides,
      evidence,
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      agentRun: { findUnique: vi.fn().mockResolvedValue(run) },
    } as unknown as Prisma.TransactionClient;
    return { tx, run, evidence };
  }

  it('locks and reloads the AgentRun, verifies the full chain, and returns the exact approved manifest', async () => {
    const { tx } = invocationFixture();
    const result = await revalidateRyanAIEvaluationBeforeInference(tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    });
    expect(result).toMatchObject({
      runId: 'evaluation-run-1', manifestDigest: approvalDigest,
      manifest: { executionMode: 'offline_benchmark', modelId: 'reasoning.candidate' },
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('fails closed on cancellation, principal mismatch, and evidence tampering', async () => {
    const cancelled = invocationFixture({ cancelRequestedAt: now });
    await expect(revalidateRyanAIEvaluationBeforeInference(cancelled.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/cancellation was requested/);

    const wrongPrincipal = invocationFixture();
    await expect(revalidateRyanAIEvaluationBeforeInference(wrongPrincipal.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'other-reviewer',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/reviewer does not match/);

    const tampered = invocationFixture();
    tampered.evidence[0].hash = 'f'.repeat(64);
    await expect(revalidateRyanAIEvaluationBeforeInference(tampered.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/evidence chain is invalid/);
  });


  it('fails closed when the evaluation worker lease is stale or owned by another worker', async () => {
    const stale = invocationFixture({ leaseExpiresAt: new Date('2026-11-30T11:59:59.000Z') });
    await expect(revalidateRyanAIEvaluationBeforeInference(stale.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/worker lease is missing, stale/);

    const wrongWorker = invocationFixture({ workerId: 'other-worker' });
    await expect(revalidateRyanAIEvaluationBeforeInference(wrongWorker.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/worker lease is missing, stale/);
  });

  it('rejects duplicate approval events, manifest drift, and expiry', async () => {
    const duplicate = invocationFixture();
    const second = { ...duplicate.evidence[0], id: 'evidence-2', sequence: 2, previousHash: duplicate.evidence[0].hash, hash: sha256(['evaluation-run-1', '2', 'approval.approved', 'reviewer-1', duplicate.evidence[0].hash, JSON.stringify(duplicate.evidence[0].payload)].join('\n')) };
    duplicate.run.evidence.push(second);
    await expect(revalidateRyanAIEvaluationBeforeInference(duplicate.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/exactly one approval event/);

    const drift = invocationFixture({ planSnapshot: { ...approvalManifest, fixtureDigest: 'd'.repeat(64) } });
    await expect(revalidateRyanAIEvaluationBeforeInference(drift.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/manifest|digest/i);

    const expiredManifest = { ...approvalManifest, expiresAt: '2026-11-30T11:59:59.000Z' };
    const expired = invocationFixture({ planSnapshot: expiredManifest });
    await expect(revalidateRyanAIEvaluationBeforeInference(expired.tx, {
      runId: 'evaluation-run-1', authenticatedPrincipalId: 'reviewer-1',
      workerId: 'evaluation-worker-1', attempts: 1,
      expectedManifestDigest: approvalDigest, now,
    })).rejects.toThrow(/expired/);
  });
});
