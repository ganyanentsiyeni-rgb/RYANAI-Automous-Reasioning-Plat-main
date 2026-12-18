import { createHash } from 'node:crypto';

type CheckpointRunBinding = {
  id: string;
  user_id: string;
  approval_status: string;
  objective: string;
  plan_hash: string | null;
  base_commit_sha: string | null;
  proposed_diff_hash: string | null;
  approved_plan_hash: string | null;
  approved_commit_sha: string | null;
  approved_diff_hash: string | null;
  execution_scope: unknown;
};

type AgentRunCheckpoint = {
  version: 1;
  phase: 'reasoning.completed';
  binding: {
    runId: string;
    ownerUserId: string;
    approvalStatus: string;
    objectiveSha256: string;
    planHash: string | null;
    baseCommitSha: string | null;
    proposedDiffHash: string | null;
    approvedPlanHash: string | null;
    approvedCommitSha: string | null;
    approvedDiffHash: string | null;
    executionScopeSha256: string;
    contextSha256: string;
  };
  reasoningPlan: unknown;
  digest: string;
};

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const record = value as Record<string, unknown>;
  return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}';
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function bindingFor(run: CheckpointRunBinding, context: string): AgentRunCheckpoint['binding'] {
  return {
    runId: run.id,
    ownerUserId: run.user_id,
    approvalStatus: run.approval_status,
    objectiveSha256: sha256(run.objective),
    planHash: run.plan_hash,
    baseCommitSha: run.base_commit_sha,
    proposedDiffHash: run.proposed_diff_hash,
    approvedPlanHash: run.approved_plan_hash,
    approvedCommitSha: run.approved_commit_sha,
    approvedDiffHash: run.approved_diff_hash,
    executionScopeSha256: sha256(canonical(run.execution_scope)),
    contextSha256: sha256(context),
  };
}

function isVerifiedReasoningPlan(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const plan = value as Record<string, unknown>;
  if (plan.degraded !== false || typeof plan.synthesis !== 'string' || !plan.synthesis.trim() ||
      !plan.verification || typeof plan.verification !== 'object' ||
      (plan.verification as Record<string, unknown>).verified !== true ||
      !Array.isArray(plan.outputs) || plan.outputs.length !== 3) return false;
  const expected = new Set(['primary', 'secondary', 'logic']);
  const seen = new Set<string>();
  for (const item of plan.outputs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const output = item as Record<string, unknown>;
    if (typeof output.brain !== 'string' || !expected.has(output.brain) ||
        typeof output.output !== 'string' || !output.output.trim() || seen.has(output.brain)) return false;
    seen.add(output.brain);
  }
  return seen.size === expected.size;
}

function digestFor(checkpoint: Omit<AgentRunCheckpoint, 'digest'>): string {
  return sha256(canonical(checkpoint));
}

/** Store only completed reasoning output, bound to the exact approved run inputs. */
export function createAgentRunCheckpoint(run: CheckpointRunBinding, reasoningPlan: unknown, context: string): AgentRunCheckpoint {
  if (run.approval_status !== 'approved') throw new Error('Only approved AgentRuns may persist resumable checkpoints.');
  if (!isVerifiedReasoningPlan(reasoningPlan)) throw new Error('Only a complete, verified three-brain result may be checkpointed.');
  const checkpoint = {
    version: 1 as const,
    phase: 'reasoning.completed' as const,
    binding: bindingFor(run, context),
    reasoningPlan,
  };
  return { ...checkpoint, digest: digestFor(checkpoint) };
}

/** Reject stale, malformed, tampered, or differently-approved checkpoint payloads. */
export function readAgentRunCheckpoint(run: CheckpointRunBinding, value: unknown, context: string): unknown | null {
  if (run.approval_status !== 'approved') return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<AgentRunCheckpoint>;
  if (candidate.version !== 1 || candidate.phase !== 'reasoning.completed' ||
      !candidate.binding || typeof candidate.binding !== 'object' ||
      typeof candidate.digest !== 'string' || !candidate.reasoningPlan ||
      typeof candidate.reasoningPlan !== 'object' || Array.isArray(candidate.reasoningPlan)) return null;

  const expectedBinding = bindingFor(run, context);
  if (canonical(candidate.binding) !== canonical(expectedBinding)) return null;

  const unsigned = {
    version: candidate.version,
    phase: candidate.phase,
    binding: candidate.binding,
    reasoningPlan: candidate.reasoningPlan,
  };
  if (candidate.digest !== digestFor(unsigned as Omit<AgentRunCheckpoint, 'digest'>)) return null;

  const plan = candidate.reasoningPlan as Record<string, unknown>;
  if (!isVerifiedReasoningPlan(plan) || !Array.isArray(plan.failures) || !Array.isArray(plan.handoffs)) return null;
  return candidate.reasoningPlan;
}
