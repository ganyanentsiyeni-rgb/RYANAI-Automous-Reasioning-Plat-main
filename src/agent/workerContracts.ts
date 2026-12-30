export const WORKER_CONTRACT_VERSION = 2 as const;

export const WORKER_STATUSES = [
  'passed',
  'failed',
  'queued',
  'pending_no_job',
  'runner_unassigned',
  'running',
  'skipped',
  'cancelled',
  'missing',
  'blocked',
  'provider_blocked',
  'awaiting_approval',
] as const;

export type WorkerStatus = (typeof WORKER_STATUSES)[number];
export type WorkerFindingSeverity = 'info' | 'warning' | 'error' | 'critical';
export type WorkerRemediationStatus = 'open' | 'in_progress' | 'fixed' | 'verified' | 'wont_fix';

export interface WorkerJobAssignment {
  jobId: number;
  runnerId?: number;
  runnerName?: string;
  runnerGroupName?: string;
  status: 'queued' | 'in_progress' | 'completed' | 'unknown';
  conclusion?: 'success' | 'failure' | 'cancelled' | 'skipped' | 'neutral' | 'timed_out' | 'action_required' | 'unknown';
  observedAt: string;
}

export interface WorkerExecutionContext {
  taskId: string;
  agentId: string;
  workerId: string;
  repository: string;
  branch: string;
  commitSha: string;
  pullRequestNumber?: number;
  workflowRunId?: number;
  workflowAttempt?: number;
  jobIds?: number[];
  jobAssignments?: WorkerJobAssignment[];
}

export interface WorkerEvidence {
  kind: 'workflow_run' | 'workflow_job' | 'commit' | 'pull_request' | 'test_report' | 'security_scan' | 'log' | 'document' | 'other';
  reference: string;
  commitSha?: string;
  verified: boolean;
  observedAt?: string;
}

export interface WorkerFinding {
  code: string;
  severity: WorkerFindingSeverity;
  message: string;
  evidenceReferences: string[];
  source?: { path: string; line?: number };
  owner?: string;
  retryable?: boolean;
  remediationStatus?: WorkerRemediationStatus;
}

export interface WorkerTaskResult {
  contractVersion: typeof WORKER_CONTRACT_VERSION;
  task: WorkerExecutionContext;
  status: WorkerStatus;
  summary: string;
  evidence: WorkerEvidence[];
  findings: WorkerFinding[];
  recommendations: string[];
  blockers: string[];
  startedAt: string;
  completedAt?: string;
}

export interface WorkerResultValidation {
  valid: boolean;
  errors: string[];
  canClaimSuccess: boolean;
}

/** Queue/blocked states remain non-terminal until a real outcome is observed. */
export function isTerminalWorkerStatus(status: WorkerStatus): boolean {
  return status !== 'queued'
    && status !== 'pending_no_job'
    && status !== 'runner_unassigned'
    && status !== 'blocked'
    && status !== 'running'
    && status !== 'awaiting_approval';
}

/**
 * A worker may claim success only with a valid exact-head context and
 * independently addressable, verified evidence. This validates a report;
 * it does not authorize any action or replace CI/GitHub source-of-truth checks.
 */
export function validateWorkerTaskResult(result: WorkerTaskResult): WorkerResultValidation {
  const errors: string[] = [];
  const task = result.task;

  if (result.contractVersion !== WORKER_CONTRACT_VERSION) errors.push('Unsupported worker contract version.');
  if (!task.taskId.trim()) errors.push('Task ID is required.');
  if (!task.agentId.trim()) errors.push('Agent ID is required.');
  if (!task.workerId.trim()) errors.push('Worker ID is required.');
  if (!/^[^/\\\s]+\/[^/\\\s]+$/.test(task.repository)) errors.push('Repository must use owner/name form.');
  if (!task.branch.trim()) errors.push('Branch is required.');
  if (!/^[a-f0-9]{40}$/i.test(task.commitSha)) errors.push('A full 40-character commit SHA is required.');
  if (task.pullRequestNumber !== undefined && (!Number.isInteger(task.pullRequestNumber) || task.pullRequestNumber < 1)) {
    errors.push('Pull request number must be a positive integer.');
  }
  if (task.workflowRunId !== undefined && (!Number.isInteger(task.workflowRunId) || task.workflowRunId < 1)) {
    errors.push('Workflow run ID must be a positive integer.');
  }
  if (task.workflowAttempt !== undefined && (!Number.isInteger(task.workflowAttempt) || task.workflowAttempt < 1)) {
    errors.push('Workflow attempt must be a positive integer.');
  }
  const assignmentIds = new Set<number>();
  for (const assignment of task.jobAssignments ?? []) {
    if (!Number.isInteger(assignment.jobId) || assignment.jobId < 1) errors.push('Job assignment ID must be a positive integer.');
    if (assignmentIds.has(assignment.jobId)) errors.push('Job assignment IDs must be unique.');
    assignmentIds.add(assignment.jobId);
    if (task.jobIds && !task.jobIds.includes(assignment.jobId)) errors.push('Job assignment must reference a job ID attached to the task.');
    if (assignment.status === 'in_progress' && assignment.runnerId === undefined && !assignment.runnerName?.trim()) {
      errors.push('An in-progress job assignment requires runner identity.');
    }
    if (assignment.status === 'completed' && !assignment.conclusion) {
      errors.push('A completed job assignment requires an explicit conclusion.');
    }
    if (assignment.runnerId !== undefined && (!Number.isInteger(assignment.runnerId) || assignment.runnerId < 1)) {
      errors.push('Runner ID must be a positive integer.');
    }
    if (!Number.isFinite(Date.parse(assignment.observedAt))) errors.push('Job assignment observedAt must be a valid timestamp.');
  }
  if (!WORKER_STATUSES.includes(result.status)) errors.push('Worker status is not recognized.');
  if (!result.summary.trim()) errors.push('A result summary is required.');
  if (!Number.isFinite(Date.parse(result.startedAt))) errors.push('A valid start timestamp is required.');

  const terminal = isTerminalWorkerStatus(result.status);
  if (terminal && !result.completedAt) errors.push('A terminal result requires completedAt.');
  if (!terminal && result.completedAt) errors.push('A non-terminal result cannot have completedAt.');
  if (result.completedAt && !Number.isFinite(Date.parse(result.completedAt))) errors.push('completedAt must be a valid timestamp.');

  const references = new Set<string>();
  for (const item of result.evidence) {
    if (!item.reference.trim()) errors.push('Evidence references must not be empty.');
    if (references.has(item.reference)) errors.push('Evidence references must be unique.');
    references.add(item.reference);
    if (item.commitSha && item.commitSha.toLowerCase() !== task.commitSha.toLowerCase()) {
      errors.push('Evidence commit SHA does not match the task head SHA.');
    }
    if (item.observedAt && !Number.isFinite(Date.parse(item.observedAt))) errors.push('Evidence observedAt must be a valid timestamp.');
  }

  for (const finding of result.findings) {
    if (!finding.code.trim() || !finding.message.trim()) errors.push('Findings require a code and message.');
    if (finding.source && (!finding.source.path.trim()
      || (finding.source.line !== undefined && (!Number.isInteger(finding.source.line) || finding.source.line < 1)))) {
      errors.push('Finding source requires a path and, when supplied, a positive line number.');
    }
    if (finding.owner !== undefined && !finding.owner.trim()) errors.push('Finding owner must not be empty when supplied.');
    for (const reference of finding.evidenceReferences) {
      if (!references.has(reference)) errors.push('Finding references evidence that is not attached to this result: ' + reference);
    }
  }

  if (result.status === 'passed') {
    if (!task.jobIds?.length) errors.push('A passed result requires an explicit required job inventory.');
    const assignmentsById = new Map((task.jobAssignments ?? []).map((assignment) => [assignment.jobId, assignment]));
    for (const jobId of task.jobIds ?? []) {
      const assignment = assignmentsById.get(jobId);
      if (!assignment) errors.push('A passed result requires an observation for every required job: ' + jobId);
      else if (assignment.status !== 'completed' || assignment.conclusion !== 'success') {
        errors.push('A passed result requires every required job to complete successfully: ' + jobId);
      }
    }
    if (result.evidence.length === 0) errors.push('A passed result requires evidence.');
    if (result.evidence.some((item) => !item.verified)) errors.push('A passed result cannot include unverified evidence.');
    if (result.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'error')) {
      errors.push('A passed result cannot contain open error or critical findings.');
    }
  }

  const valid = errors.length === 0;
  return {
    valid,
    errors,
    canClaimSuccess: valid && result.status === 'passed' && result.evidence.length > 0 && result.evidence.every((item) => item.verified),
  };
}

/** Preserve provider and workflow outcomes; never coerce them into passed. */
export function normalizeWorkerStatus(status: WorkerStatus): WorkerStatus {
  return status;
}
