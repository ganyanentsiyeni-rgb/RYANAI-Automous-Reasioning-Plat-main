import { describe, expect, it } from 'vitest';
import {
  buildGitHubWorkflowEvidenceEvent,
  type GitHubWorkflowSnapshot,
} from './githubWorkflowReconciliation.js';

const base: GitHubWorkflowSnapshot = {
  agentRunId: 'agent-run-1',
  repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
  branch: 'main',
  expectedCommitSha: 'a'.repeat(40),
  headSha: 'a'.repeat(40),
  workflowId: 431795484,
  workflowName: 'CI - Build, Test, and Integrate',
  workflowRunId: 52676645919,
  workflowAttempt: 1,
  workflowRunUrl: 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/actions/runs/52676645919',
  workflowStatus: 'pending',
  conclusion: null,
  createdAt: '2026-12-30T04:09:25Z',
  updatedAt: '2026-12-30T04:09:26Z',
  observedAt: '2026-12-30T04:10:00Z',
  jobs: [],
};

describe('GitHub workflow to AgentRun evidence reconciliation', () => {
  it('accepts valid owner/name identifiers containing the letter s', () => {
    expect(buildGitHubWorkflowEvidenceEvent(base).status).toBe('pending_no_job');
  });

  it('rejects whitespace in repository owner/name identifiers', () => {
    expect(() => buildGitHubWorkflowEvidenceEvent({
      ...base,
      repository: 'owner name/repository',
    })).toThrow('Repository must use owner/name form.');
  });

  it('records pending runs without job records as non-terminal findings', () => {
    const event = buildGitHubWorkflowEvidenceEvent(base);
    expect(event.status).toBe('pending_no_job');
    expect(event.payload.findings).toEqual([expect.objectContaining({
      code: 'GITHUB_WORKFLOW_PENDING_NO_JOB',
      retryable: false,
    })]);
  });

  it('distinguishes queued jobs with no assigned runner', () => {
    const event = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'queued',
      jobs: [{ id: 1, name: 'Validate', status: 'queued' }],
    });
    expect(event.status).toBe('runner_unassigned');
    expect(event.payload.findings).toEqual([expect.objectContaining({ code: 'GITHUB_RUNNER_UNASSIGNED' })]);
  });

  it('keeps assigned queued work queued and active jobs running', () => {
    const queued = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'queued',
      jobs: [{ id: 1, name: 'Validate', status: 'queued', runnerName: 'hosted-runner' }],
    });
    const running = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'in_progress',
      jobs: [{ id: 1, name: 'Validate', status: 'in_progress', runnerName: 'hosted-runner' }],
    });
    expect(queued.status).toBe('queued');
    expect(running.status).toBe('running');
  });

  it('accepts a pass only when the exact SHA and every job have terminal success', () => {
    const event = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'completed',
      conclusion: 'success',
      jobs: [{ id: 1, name: 'Validate', status: 'completed', conclusion: 'success' }],
    });
    expect(event.status).toBe('passed');
  });

  it('does not promote a successful run with missing or skipped job evidence', () => {
    const missing = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'completed',
      conclusion: 'success',
      jobs: [],
    });
    const skipped = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'completed',
      conclusion: 'success',
      jobs: [{ id: 1, name: 'Validate', status: 'completed', conclusion: 'skipped' }],
    });
    expect(missing.status).toBe('blocked');
    expect(skipped.status).toBe('blocked');
  });

  it('preserves failure, cancellation and skip as distinct outcomes', () => {
    expect(buildGitHubWorkflowEvidenceEvent({
      ...base, workflowStatus: 'completed', conclusion: 'failure',
    }).status).toBe('failed');
    expect(buildGitHubWorkflowEvidenceEvent({
      ...base, workflowStatus: 'completed', conclusion: 'cancelled',
    }).status).toBe('cancelled');
    expect(buildGitHubWorkflowEvidenceEvent({
      ...base, workflowStatus: 'completed', conclusion: 'skipped',
    }).status).toBe('skipped');
  });

  it('rejects observations for a different commit SHA', () => {
    expect(() => buildGitHubWorkflowEvidenceEvent({
      ...base, headSha: 'b'.repeat(40),
    })).toThrow('GitHub workflow observation SHA does not match the expected AgentRun SHA.');
  });

  it('rejects duplicate job IDs and malformed runner identities', () => {
    expect(() => buildGitHubWorkflowEvidenceEvent({
      ...base,
      jobs: [
        { id: 1, name: 'A', status: 'queued' },
        { id: 1, name: 'B', status: 'queued' },
      ],
    })).toThrow('Workflow job IDs must be unique.');
    expect(() => buildGitHubWorkflowEvidenceEvent({
      ...base,
      jobs: [{ id: 1, name: 'A', status: 'queued', runnerId: 0 }],
    })).toThrow('Runner ID must be a positive integer.');
  });

  it('uses a stable idempotency key for the same snapshot regardless of job order', () => {
    const first = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'queued',
      jobs: [
        { id: 2, name: 'B', status: 'queued' },
        { id: 1, name: 'A', status: 'queued' },
      ],
    });
    const second = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'queued',
      jobs: [
        { id: 1, name: 'A', status: 'queued' },
        { id: 2, name: 'B', status: 'queued' },
      ],
      observedAt: '2026-12-30T04:11:00Z',
    });
    expect(first.idempotencyKey).toBe(second.idempotencyKey);
  });

  it('creates a new idempotency key when the observed workflow state changes', () => {
    const first = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'queued',
      jobs: [{ id: 1, name: 'Validate', status: 'queued' }],
    });
    const second = buildGitHubWorkflowEvidenceEvent({
      ...base,
      workflowStatus: 'in_progress',
      jobs: [{ id: 1, name: 'Validate', status: 'in_progress', runnerName: 'hosted-runner' }],
    });
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
  });
});
