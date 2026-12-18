import { describe, expect, it } from 'vitest';
import { createAgentRunCheckpoint, readAgentRunCheckpoint } from './agentRunCheckpoint.js';

const run = {
  id: 'run-1',
  user_id: 'owner-1',
  approval_status: 'approved',
  objective: 'Analyze the RyanAI worker recovery path.',
  plan_hash: 'plan-1',
  base_commit_sha: 'base-1',
  proposed_diff_hash: 'diff-1',
  approved_plan_hash: 'plan-1',
  approved_commit_sha: 'abc123',
  approved_diff_hash: 'diff-1',
  execution_scope: { source: 'owner-approved', capabilities: ['repository.inspect'] },
};
const context = 'memory and approved execution prompt snapshot';
const reasoningPlan = {
  outputs: [
    { brain: 'primary', output: 'Primary analysis', latencyMs: 10 },
    { brain: 'secondary', output: 'Secondary analysis', latencyMs: 12 },
    { brain: 'logic', output: 'Verified synthesis', latencyMs: 8 },
  ],
  synthesis: 'Verified synthesis',
  degraded: false,
  failures: [],
  fallbackStrategy: null,
  verification: { verified: true, reason: null },
  handoffs: [],
};
const degradedReasoningPlan = {
  outputs: [{ brain: 'logic', output: 'Standalone fallback', latencyMs: 10 }],
  synthesis: 'Standalone fallback',
  degraded: true,
  failures: [{ brain: 'primary', reason: 'unavailable' }, { brain: 'secondary', reason: 'unavailable' }],
  fallbackStrategy: 'standalone_logic',
  verification: { verified: false, reason: 'Specialists unavailable.' },
  handoffs: [],
};

describe('AgentRun resumable checkpoint', () => {
  it('round-trips a completed reasoning phase for the exact approved inputs', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint(run, checkpoint, context)).toEqual(reasoningPlan);
  });

  it('rejects degraded or partial brain output before checkpoint persistence', () => {
    expect(() => createAgentRunCheckpoint(run, degradedReasoningPlan, context)).toThrow(/complete, verified three-brain result/i);
  });

  it('rejects a checkpoint when the objective or approval binding changes', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint({ ...run, objective: 'Different objective' }, checkpoint, context)).toBeNull();
    expect(readAgentRunCheckpoint({ ...run, approved_commit_sha: 'changed' }, checkpoint, context)).toBeNull();
  });

  it('rejects altered checkpoint content and malformed reasoning plans', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint(run, { ...checkpoint, reasoningPlan: { ...reasoningPlan, synthesis: 'tampered' } }, context)).toBeNull();
    expect(() => createAgentRunCheckpoint(run, { synthesis: 'incomplete' }, context)).toThrow(/complete, verified three-brain result/i);
  });

  it('rejects checkpoints for runs whose approval is no longer active', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint({ ...run, approval_status: 'revoked' }, checkpoint, context)).toBeNull();
    expect(() => createAgentRunCheckpoint({ ...run, approval_status: 'pending' }, reasoningPlan, context)).toThrow(/Only approved AgentRuns/);
  });

  it('rejects checkpoints copied across runs or owners', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint({ ...run, id: 'run-2' }, checkpoint, context)).toBeNull();
    expect(readAgentRunCheckpoint({ ...run, user_id: 'owner-2' }, checkpoint, context)).toBeNull();
  });

  it('rejects checkpoints when execution scope or reasoning context changes', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan, context);
    expect(readAgentRunCheckpoint({ ...run, execution_scope: { source: 'owner-approved', capabilities: [] } }, checkpoint, context)).toBeNull();
    expect(readAgentRunCheckpoint(run, checkpoint, 'different memory snapshot')).toBeNull();
  });
});
