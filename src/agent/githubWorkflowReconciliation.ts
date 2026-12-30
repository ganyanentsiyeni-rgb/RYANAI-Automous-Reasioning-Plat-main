import type { Prisma } from '@prisma/client';
import { appendRunEvidenceIdempotent, sha256 } from './engineeringEvidence.js';

export type GitHubWorkflowRunStatus =
  | 'queued' | 'pending' | 'waiting' | 'requested' | 'in_progress' | 'completed' | 'unknown';
export type GitHubWorkflowJobStatus = 'queued' | 'in_progress' | 'completed' | 'unknown';
export type GitHubWorkflowConclusion =
  | 'success' | 'failure' | 'cancelled' | 'skipped' | 'timed_out'
  | 'action_required' | 'startup_failure' | 'stale' | 'neutral' | 'unknown' | null;

export interface GitHubWorkflowJobSnapshot {
  id: number;
  name: string;
  status: GitHubWorkflowJobStatus;
  conclusion?: GitHubWorkflowConclusion;
  runnerId?: number | null;
  runnerName?: string | null;
  runnerGroupName?: string | null;
  url?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface GitHubWorkflowSnapshot {
  agentRunId: string;
  repository: string;
  branch: string;
  expectedCommitSha: string;
  headSha: string;
  workflowId: number;
  workflowName: string;
  workflowRunId: number;
  workflowAttempt: number;
  workflowRunUrl: string;
  workflowStatus: GitHubWorkflowRunStatus;
  conclusion: GitHubWorkflowConclusion;
  createdAt: string;
  updatedAt: string;
  observedAt: string;
  jobs: GitHubWorkflowJobSnapshot[];
}

export type GitHubWorkflowObservationStatus =
  | 'passed' | 'failed' | 'queued' | 'pending_no_job' | 'runner_unassigned'
  | 'running' | 'skipped' | 'cancelled' | 'blocked';

export interface GitHubWorkflowEvidenceEvent {
  eventType: 'github.workflow.observed';
  idempotencyKey: string;
  status: GitHubWorkflowObservationStatus;
  payload: Record<string, unknown>;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const record = value as Record<string, unknown>;
  return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}';
}

function requiredText(value: string, label: string): string {
  const result = value.trim();
  if (!result) throw new TypeError(label + ' is required.');
  return result;
}

function positiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(label + ' must be a positive integer.');
}

function validTimestamp(value: string, label: string): void {
  if (!Number.isFinite(Date.parse(value))) throw new TypeError(label + ' must be a valid timestamp.');
}

function validateSnapshot(snapshot: GitHubWorkflowSnapshot): void {
  requiredText(snapshot.agentRunId, 'AgentRun ID');
  if (!/^[^/\\s]+\/[^/\\s]+$/.test(snapshot.repository)) {
    throw new TypeError('Repository must use owner/name form.');
  }
  requiredText(snapshot.branch, 'Branch');
  if (!/^[a-f0-9]{40}$/i.test(snapshot.expectedCommitSha)
    || !/^[a-f0-9]{40}$/i.test(snapshot.headSha)) {
    throw new TypeError('Expected and observed commit SHAs must be full 40-character hashes.');
  }
  if (snapshot.expectedCommitSha.toLowerCase() !== snapshot.headSha.toLowerCase()) {
    throw new Error('GitHub workflow observation SHA does not match the expected AgentRun SHA.');
  }
  positiveInteger(snapshot.workflowId, 'Workflow ID');
  positiveInteger(snapshot.workflowRunId, 'Workflow run ID');
  positiveInteger(snapshot.workflowAttempt, 'Workflow attempt');
  requiredText(snapshot.workflowName, 'Workflow name');
  const runUrl = new URL(snapshot.workflowRunUrl);
  if (runUrl.protocol !== 'https:' || runUrl.hostname !== 'github.com'
    || !runUrl.pathname.includes('/actions/runs/')) {
    throw new TypeError('Workflow run URL must be a canonical GitHub Actions run URL.');
  }
  validTimestamp(snapshot.createdAt, 'Workflow createdAt');
  validTimestamp(snapshot.updatedAt, 'Workflow updatedAt');
  validTimestamp(snapshot.observedAt, 'Observation observedAt');

  const ids = new Set<number>();
  for (const job of snapshot.jobs) {
    positiveInteger(job.id, 'Workflow job ID');
    if (ids.has(job.id)) throw new TypeError('Workflow job IDs must be unique.');
    ids.add(job.id);
    requiredText(job.name, 'Workflow job name');
    if (job.runnerId !== undefined && job.runnerId !== null) positiveInteger(job.runnerId, 'Runner ID');
    if (job.startedAt) validTimestamp(job.startedAt, 'Job startedAt');
    if (job.completedAt) validTimestamp(job.completedAt, 'Job completedAt');
  }
}

function classify(snapshot: GitHubWorkflowSnapshot): GitHubWorkflowObservationStatus {
  if (snapshot.workflowStatus === 'completed') {
    if (snapshot.conclusion === 'success'
      && snapshot.jobs.length > 0
      && snapshot.jobs.every((job) => job.status === 'completed' && job.conclusion === 'success')) {
      return 'passed';
    }
    if (snapshot.conclusion === 'failure' || snapshot.conclusion === 'timed_out'
      || snapshot.conclusion === 'action_required' || snapshot.conclusion === 'startup_failure'
      || snapshot.conclusion === 'stale') return 'failed';
    if (snapshot.conclusion === 'cancelled') return 'cancelled';
    if (snapshot.conclusion === 'skipped') return 'skipped';
    return 'blocked';
  }

  if (snapshot.workflowStatus === 'in_progress'
    || snapshot.jobs.some((job) => job.status === 'in_progress')) return 'running';

  if (snapshot.workflowStatus === 'queued' || snapshot.workflowStatus === 'pending'
    || snapshot.workflowStatus === 'waiting' || snapshot.workflowStatus === 'requested') {
    if (snapshot.jobs.length === 0) return 'pending_no_job';
    if (snapshot.jobs.some((job) => job.status === 'queued'
      && job.runnerId == null && !job.runnerName?.trim())) return 'runner_unassigned';
    return 'queued';
  }
  return 'blocked';
}

/**
 * Convert a trusted GitHub Actions API snapshot into append-only AgentRun evidence.
 * This records observations only: it never retries jobs, changes workflow state,
 * dispatches external work, or treats missing/queued jobs as successful.
 */
export function buildGitHubWorkflowEvidenceEvent(
  snapshot: GitHubWorkflowSnapshot,
): GitHubWorkflowEvidenceEvent {
  validateSnapshot(snapshot);
  const jobs = [...snapshot.jobs].sort((a, b) => a.id - b.id).map((job) => ({
    id: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion ?? null,
    runnerId: job.runnerId ?? null,
    runnerName: job.runnerName?.trim() || null,
    runnerGroupName: job.runnerGroupName?.trim() || null,
    url: job.url ?? null,
    startedAt: job.startedAt ?? null,
    completedAt: job.completedAt ?? null,
  }));
  const status = classify(snapshot);
  const identity = {
    repository: snapshot.repository,
    branch: snapshot.branch,
    headSha: snapshot.headSha.toLowerCase(),
    workflowId: snapshot.workflowId,
    workflowRunId: snapshot.workflowRunId,
    workflowAttempt: snapshot.workflowAttempt,
    workflowRunUrl: snapshot.workflowRunUrl,
    workflowStatus: snapshot.workflowStatus,
    conclusion: snapshot.conclusion,
    updatedAt: snapshot.updatedAt,
    jobs,
  };
  const idempotencyKey = sha256(canonical(identity));
  const evidenceReferences = [snapshot.workflowRunUrl];
  const findings: Array<Record<string, unknown>> = [];
  if (status === 'pending_no_job') {
    findings.push({
      code: 'GITHUB_WORKFLOW_PENDING_NO_JOB',
      severity: 'warning',
      message: 'The workflow run exists, but GitHub has not exposed any job records yet.',
      evidenceReferences,
      retryable: false,
      remediationStatus: 'open',
    });
  } else if (status === 'runner_unassigned') {
    findings.push({
      code: 'GITHUB_RUNNER_UNASSIGNED',
      severity: 'warning',
      message: 'One or more queued workflow jobs have no runner assignment.',
      evidenceReferences,
      retryable: false,
      remediationStatus: 'open',
    });
  } else if (status === 'failed') {
    findings.push({
      code: 'GITHUB_WORKFLOW_FAILED',
      severity: 'error',
      message: 'GitHub reports a terminal failing workflow outcome.',
      evidenceReferences,
      retryable: false,
      remediationStatus: 'open',
    });
  } else if (status === 'blocked') {
    findings.push({
      code: 'GITHUB_WORKFLOW_OUTCOME_UNVERIFIED',
      severity: 'warning',
      message: 'The workflow outcome is incomplete or inconsistent with its job evidence.',
      evidenceReferences,
      retryable: false,
      remediationStatus: 'open',
    });
  } else if (status === 'skipped' || status === 'cancelled') {
    findings.push({
      code: status === 'skipped' ? 'GITHUB_WORKFLOW_SKIPPED' : 'GITHUB_WORKFLOW_CANCELLED',
      severity: 'warning',
      message: 'The workflow did not produce a passing execution result.',
      evidenceReferences,
      retryable: false,
      remediationStatus: 'open',
    });
  }

  return {
    eventType: 'github.workflow.observed',
    idempotencyKey,
    status,
    payload: {
      schemaVersion: 1,
      source: 'github-actions-api',
      idempotencyKey,
      agentRunId: snapshot.agentRunId,
      ...identity,
      workflowName: snapshot.workflowName,
      createdAt: snapshot.createdAt,
      observedAt: snapshot.observedAt,
      status,
      findings,
    },
  };
}

export async function persistGitHubWorkflowObservation(
  tx: Prisma.TransactionClient,
  snapshot: GitHubWorkflowSnapshot,
): Promise<{ created: boolean; status: GitHubWorkflowObservationStatus; event: { id: string; sequence: number; hash: string } }> {
  const built = buildGitHubWorkflowEvidenceEvent(snapshot);
  const result = await appendRunEvidenceIdempotent(tx, {
    runId: snapshot.agentRunId,
    eventType: built.eventType,
    payload: built.payload,
  }, built.idempotencyKey);
  return { created: result.created, status: built.status, event: result.event };
}
