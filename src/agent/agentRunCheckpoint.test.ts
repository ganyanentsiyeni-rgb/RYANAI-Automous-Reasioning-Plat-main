import { describe, expect, it } from 'vitest';
import { createAgentRunCheckpoint, readAgentRunCheckpoint } from './agentRunCheckpoint.js';

const run = {
  objective: 'Analyze the RyanAI worker recovery path.',
  plan_hash: 'plan-1',
  approved_plan_hash: 'plan-1',
  approved_commit_sha: 'abc123',
  approved_diff_hash: 'diff-1',
  execution_scope: { source: 'owner-approved', capabilities: ['repository.inspect'] },
};
const reasoningPlan = {
  outputs: [{ brain: 'logic', output: 'Analysis', latencyMs: 10 }],
  synthesis: 'Analysis',
  degraded: true,
  failures: [],
  fallbackStrategy: 'standalone_logic',
  verification: { verified: false, reason: 'Specialists unavailable.' },
  handoffs: [],
};

describe('AgentRun resumable checkpoint', () => {
  it('round-trips a completed reasoning phase for the exact approved inputs', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan);
    expect(readAgentRunCheckpoint(run, checkpoint)).toEqual(reasoningPlan);
  });

  it('rejects a checkpoint when the objective or approval binding changes', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan);
    expect(readAgentRunCheckpoint({ ...run, objective: 'Different objective' }, checkpoint)).toBeNull();
    expect(readAgentRunCheckpoint({ ...run, approved_commit_sha: 'changed' }, checkpoint)).toBeNull();
  });

  it('rejects altered checkpoint content and malformed reasoning plans', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan);
    expect(readAgentRunCheckpoint(run, { ...checkpoint, reasoningPlan: { ...reasoningPlan, synthesis: 'tampered' } })).toBeNull();
    expect(readAgentRunCheckpoint(run, createAgentRunCheckpoint(run, { synthesis: 'incomplete' }))).toBeNull();
  });

  it('rejects checkpoints when execution scope changes', () => {
    const checkpoint = createAgentRunCheckpoint(run, reasoningPlan);
    expect(readAgentRunCheckpoint({ ...run, execution_scope: { source: 'owner-approved', capabilities: [] } }, checkpoint)).toBeNull();
  });
});
