import { describe, expect, it } from 'vitest';
import {
  isTerminalWorkerStatus,
  normalizeWorkerStatus,
  validateWorkerTaskResult,
  type WorkerTaskResult,
} from './workerContracts.js';

const sha = 'a'.repeat(40);
const base: WorkerTaskResult = {
  contractVersion: 2,
  task: {
    taskId: 'task-123',
    agentId: 'github-module-agent',
    workerId: 'ci-diagnostics',
    repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
    branch: 'feat/evo-04-worker-contracts',
    commitSha: sha,
    pullRequestNumber: 309,
    workflowRunId: 44500000001,
    jobIds: [44500000002],
    jobAssignments: [{ jobId: 44500000002, status: 'completed', conclusion: 'success', observedAt: '2026-11-19T16:01:00.000Z' }],
  },
  status: 'passed',
  summary: 'The exact-head checks completed successfully.',
  evidence: [{ kind: 'workflow_run', reference: 'run:44500000001', commitSha: sha, verified: true }],
  findings: [],
  recommendations: [],
  blockers: [],
  startedAt: '2026-11-19T16:00:00.000Z',
  completedAt: '2026-11-19T16:01:00.000Z',
};

describe('worker execution contracts', () => {
  it('accepts a passed result with verified evidence tied to the exact head SHA', () => {
    expect(validateWorkerTaskResult(base)).toEqual({ valid: true, errors: [], canClaimSuccess: true });
  });

  it('rejects success without evidence', () => {
    const result = validateWorkerTaskResult({ ...base, evidence: [] });
    expect(result.valid).toBe(false);
    expect(result.canClaimSuccess).toBe(false);
    expect(result.errors).toContain('A passed result requires evidence.');
  });

  it('rejects unverified evidence for a passed result', () => {
    const result = validateWorkerTaskResult({
      ...base,
      evidence: [{ kind: 'workflow_run', reference: 'run:queued', verified: false }],
    });
    expect(result.canClaimSuccess).toBe(false);
    expect(result.errors).toContain('A passed result cannot include unverified evidence.');
  });

  it('rejects evidence from a different commit', () => {
    const result = validateWorkerTaskResult({
      ...base,
      evidence: [{ kind: 'workflow_run', reference: 'run:old-head', commitSha: 'b'.repeat(40), verified: true }],
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Evidence commit SHA does not match the task head SHA.');
  });

  it('requires exact repository, branch and full commit identity', () => {
    const result = validateWorkerTaskResult({
      ...base,
      task: { ...base.task, repository: 'RyanAI', branch: '', commitSha: 'abc123' },
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'Repository must use owner/name form.',
      'Branch is required.',
      'A full 40-character commit SHA is required.',
    ]));
  });

  it('requires findings to cite attached evidence', () => {
    const result = validateWorkerTaskResult({
      ...base,
      findings: [{ code: 'CI-001', severity: 'error', message: 'Build failed.', evidenceReferences: ['run:not-attached'] }],
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Finding references evidence that is not attached to this result: run:not-attached');
  });

  it('keeps queued, skipped, cancelled and provider-blocked states distinct', () => {
    for (const status of ['queued', 'running', 'skipped', 'cancelled', 'missing', 'provider_blocked', 'awaiting_approval'] as const) {
      expect(normalizeWorkerStatus(status)).toBe(status);
    }
  });

  it('does not treat queued or awaiting-approval work as terminal', () => {
    expect(isTerminalWorkerStatus('queued')).toBe(false);
    expect(isTerminalWorkerStatus('running')).toBe(false);
    expect(isTerminalWorkerStatus('awaiting_approval')).toBe(false);
    expect(isTerminalWorkerStatus('skipped')).toBe(true);
    expect(isTerminalWorkerStatus('cancelled')).toBe(true);
  });

  it('keeps pending-no-job, runner-unassigned and blocked work non-terminal', () => {
    for (const status of ['pending_no_job', 'runner_unassigned', 'blocked'] as const) {
      expect(normalizeWorkerStatus(status)).toBe(status);
      expect(isTerminalWorkerStatus(status)).toBe(false);
      expect(validateWorkerTaskResult({ ...base, status, completedAt: undefined }).valid).toBe(true);
    }
  });

  it('validates workflow attempt and job-to-runner observations', () => {
    const result = validateWorkerTaskResult({
      ...base,
      task: {
        ...base.task,
        workflowAttempt: 2,
        jobAssignments: [{
          jobId: 44500000002,
          runnerId: 12,
          runnerName: 'ubuntu-hosted-4',
          status: 'completed',
          conclusion: 'success',
          observedAt: '2026-11-19T16:00:30.000Z',
        }],
      },
    });
    expect(result.valid).toBe(true);
    expect(result.canClaimSuccess).toBe(true);
  });

  it('rejects job assignments detached from the task job inventory', () => {
    const result = validateWorkerTaskResult({
      ...base,
      task: {
        ...base.task,
        workflowAttempt: 0,
        jobAssignments: [{
          jobId: 999,
          runnerId: 0,
          status: 'queued',
          observedAt: 'not-a-date',
        }],
      },
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'Workflow attempt must be a positive integer.',
      'Job assignment must reference a job ID attached to the task.',
      'Runner ID must be a positive integer.',
      'Job assignment observedAt must be a valid timestamp.',
    ]));
  });

  it('validates finding source, owner and remediation metadata without requiring it for legacy findings', () => {
    const valid = validateWorkerTaskResult({
      ...base,
      findings: [{
        code: 'CI-QUEUE-001',
        severity: 'warning',
        message: 'Workflow has no job records yet.',
        evidenceReferences: ['run:44500000001'],
        source: { path: '.github/workflows/ci.yml', line: 42 },
        owner: 'ci-platform',
        retryable: false,
        remediationStatus: 'open',
      }],
    });
    expect(valid.valid).toBe(true);

    const invalid = validateWorkerTaskResult({
      ...base,
      findings: [{
        code: 'CI-QUEUE-001',
        severity: 'warning',
        message: 'Workflow has no job records yet.',
        evidenceReferences: ['run:44500000001'],
        source: { path: '', line: 0 },
        owner: ' ',
      }],
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors).toEqual(expect.arrayContaining([
      'Finding source requires a path and, when supplied, a positive line number.',
      'Finding owner must not be empty when supplied.',
    ]));
  });

  it('does not allow a passed result with unresolved error findings', () => {
    const result = validateWorkerTaskResult({
      ...base,
      findings: [{
        code: 'CI-FAIL-001',
        severity: 'error',
        message: 'A required check failed.',
        evidenceReferences: ['run:44500000001'],
      }],
    });
    expect(result.valid).toBe(false);
    expect(result.canClaimSuccess).toBe(false);
    expect(result.errors).toContain('A passed result cannot contain open error or critical findings.');
  });


  it('rejects passed results while required jobs are queued or unknown', () => {
    for (const assignment of [
      { jobId: 44500000002, status: 'queued' as const, observedAt: '2026-11-19T16:00:30.000Z' },
      { jobId: 44500000002, status: 'unknown' as const, observedAt: '2026-11-19T16:00:30.000Z' },
    ]) {
      const result = validateWorkerTaskResult({
        ...base,
        task: { ...base.task, jobAssignments: [assignment] },
      });
      expect(result.valid).toBe(false);
      expect(result.canClaimSuccess).toBe(false);
      expect(result.errors).toContain('A passed result requires every required job to complete successfully: 44500000002');
    }
  });

  it('rejects in-progress job assignments without runner identity', () => {
    const result = validateWorkerTaskResult({
      ...base,
      status: 'running',
      completedAt: undefined,
      task: {
        ...base.task,
        jobAssignments: [{ jobId: 44500000002, status: 'in_progress', observedAt: '2026-11-19T16:00:30.000Z' }],
      },
    });
    expect(result.errors).toContain('An in-progress job assignment requires runner identity.');
  });

  it('rejects passed results without complete required-job inventory', () => {
    const missing = validateWorkerTaskResult({
      ...base,
      task: { ...base.task, jobAssignments: [] },
    });
    expect(missing.valid).toBe(false);
    expect(missing.canClaimSuccess).toBe(false);
    expect(missing.errors).toContain('A passed result requires an observation for every required job: 44500000002');

    const noInventory = validateWorkerTaskResult({
      ...base,
      task: { ...base.task, jobIds: undefined, jobAssignments: undefined },
    });
    expect(noInventory.errors).toContain('A passed result requires an explicit required job inventory.');
  });

  it('rejects a completed required job without an explicit successful conclusion', () => {
    const result = validateWorkerTaskResult({
      ...base,
      task: {
        ...base.task,
        jobAssignments: [{ jobId: 44500000002, status: 'completed', conclusion: 'failure', observedAt: '2026-11-19T16:01:00.000Z' }],
      },
    });
    expect(result.canClaimSuccess).toBe(false);
    expect(result.errors).toContain('A passed result requires every required job to complete successfully: 44500000002');
  });

  it('requires completedAt only for terminal states', () => {
    expect(validateWorkerTaskResult({ ...base, status: 'running', completedAt: undefined }).valid).toBe(true);
    expect(validateWorkerTaskResult({ ...base, status: 'running' }).errors).toContain('A non-terminal result cannot have completedAt.');
    expect(validateWorkerTaskResult({ ...base, status: 'failed', completedAt: undefined }).errors).toContain('A terminal result requires completedAt.');
  });
});
