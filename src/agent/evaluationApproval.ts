import type { Prisma } from '@prisma/client';
import { appendRunEvidence, verifyEvidenceChain } from './engineeringEvidence.js';
import { assertPersistedRyanAIEvaluationApproval, ryanAIEvaluationManifestDigest, validateRyanAIEvaluationManifest } from './securityControlPlane.js';

export type EvaluationApprovalResult =
  | { approved: true; runId: string; manifestDigest: string; approvedAt: Date }
  | { approved: false; reason: 'not_found' | 'not_pending' | 'owner_cannot_review' | 'manifest_invalid' | 'manifest_hash_mismatch' | 'evidence_chain_invalid' | 'already_decided' };

export async function approveRyanAIEvaluationRun(
  tx: Prisma.TransactionClient,
  input: { runId: string; reviewerId: string; now?: Date },
): Promise<EvaluationApprovalResult> {
  const now = input.now ?? new Date();
  if (!input.reviewerId.trim() || !Number.isFinite(now.getTime())) return { approved: false, reason: 'not_pending' };

  // Lock the AgentRun before reading its evidence so approval and evidence append
  // serialize with all other writers using the same row-lock convention.
  await tx.$queryRaw`SELECT id FROM public.agent_runs WHERE id = ${input.runId} FOR UPDATE`;
  const run = await tx.agentRun.findUnique({
    where: { id: input.runId },
    include: { evidence: { orderBy: { sequence: 'asc' } } },
  });
  if (!run) return { approved: false, reason: 'not_found' };
  if (run.queueType !== 'evaluation' || run.status !== 'queued' || run.approvalStatus !== 'pending' || run.cancelRequestedAt !== null) {
    return { approved: false, reason: 'not_pending' };
  }
  if (run.approvedBy || run.approvedAt || run.approvedPlanHash) return { approved: false, reason: 'already_decided' };
  if (run.userId === input.reviewerId) return { approved: false, reason: 'owner_cannot_review' };

  let manifestDigest: string;
  try {
    const manifest = validateRyanAIEvaluationManifest(run.planSnapshot, now);
    manifestDigest = ryanAIEvaluationManifestDigest(manifest);
  } catch {
    return { approved: false, reason: 'manifest_invalid' };
  }
  if (run.planHash !== manifestDigest) return { approved: false, reason: 'manifest_hash_mismatch' };
  if (!verifyEvidenceChain(run.evidence).valid) return { approved: false, reason: 'evidence_chain_invalid' };
  if (run.evidence.some((event) => event.eventType === 'approval.approved')) {
    return { approved: false, reason: 'already_decided' };
  }

  const changed = await tx.agentRun.updateMany({
    where: {
      id: run.id, queueType: 'evaluation', status: 'queued', approvalStatus: 'pending',
      cancelRequestedAt: null, planHash: manifestDigest,
    },
    data: {
      approvalStatus: 'approved', approvedBy: input.reviewerId, approvedAt: now,
      approvedPlanHash: manifestDigest,
    },
  });
  if (changed.count !== 1) return { approved: false, reason: 'not_pending' };

  await appendRunEvidence(tx, {
    runId: run.id,
    eventType: 'approval.approved',
    actorId: input.reviewerId,
    payload: {
      approvalStatus: 'approved',
      manifestDigest,
      executionMode: 'offline_benchmark',
      approvalScope: 'model_evaluation',
    },
  });
  return { approved: true, runId: run.id, manifestDigest, approvedAt: now };
}

/**
 * Reload and revalidate the complete persisted approval immediately before an
 * evaluation provider invocation. The caller must supply a transaction client;
 * this function locks the AgentRun row while it reads the run and full evidence
 * chain, preventing concurrent approval/evidence writers from changing the
 * authorization snapshot during validation. It does not invoke a provider.
 */
export async function revalidateRyanAIEvaluationBeforeInference(
  tx: Prisma.TransactionClient,
  input: { runId: string; authenticatedPrincipalId: string; workerId: string; attempts: number; expectedManifestDigest: string; now?: Date },
) {
  const now = input.now ?? new Date();
  if (!input.runId.trim() || !input.authenticatedPrincipalId.trim()) {
    throw new Error('Evaluation run and authenticated principal are required.');
  }
  await tx.$queryRaw`SELECT id FROM public.agent_runs WHERE id = ${input.runId} FOR UPDATE`;
  const run = await tx.agentRun.findUnique({
    where: { id: input.runId },
    include: { evidence: { orderBy: { sequence: 'asc' } } },
  });
  if (!run) throw new Error('Evaluation AgentRun was not found.');
  if (run.status !== 'running' || run.workerId !== input.workerId || run.attempts !== input.attempts
    || !run.leaseExpiresAt || run.leaseExpiresAt <= now || run.cancelRequestedAt !== null) {
    throw new Error('Evaluation worker lease is missing, stale, or cancellation was requested.');
  }
  const chain = verifyEvidenceChain(run.evidence);
  if (!chain.valid) throw new Error('Evaluation approval evidence chain is invalid.');
  const approvalEvents = run.evidence.filter((event) => event.eventType === 'approval.approved');
  if (approvalEvents.length !== 1) {
    throw new Error('Evaluation AgentRun must contain exactly one approval event.');
  }
  assertPersistedRyanAIEvaluationApproval({
    run: {
      id: run.id,
      userId: run.userId,
      queueType: run.queueType,
      status: run.status,
      approvalStatus: run.approvalStatus,
      approvedBy: run.approvedBy,
      approvedAt: run.approvedAt,
      planHash: run.planHash,
      approvedPlanHash: run.approvedPlanHash,
      cancelRequestedAt: run.cancelRequestedAt,
      planSnapshot: run.planSnapshot,
    },
    authenticatedPrincipalId: input.authenticatedPrincipalId,
    evidence: approvalEvents[0],
  }, input.expectedManifestDigest, now);
  const manifest = validateRyanAIEvaluationManifest(run.planSnapshot, now);
  if (ryanAIEvaluationManifestDigest(manifest) !== input.expectedManifestDigest) {
    throw new Error('Evaluation manifest changed after approval.');
  }
  return { runId: run.id, manifest, manifestDigest: input.expectedManifestDigest };
}
