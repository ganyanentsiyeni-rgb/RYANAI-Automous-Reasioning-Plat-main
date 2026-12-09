/**
 * RyanAI Studio Native Core.
 * Studio owns project/task/artifact lifecycle. Queue claims use Postgres row
 * locks and leases. Execution is fail-closed until a registered worker and
 * RyanAI-native task admission is enforced before registered handlers run.
 */
import { randomUUID } from 'node:crypto';
import { Prisma, type StudioTask } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { RYANAI_WORKER_ROSTER } from '../../agent/workerRegistry.js';
import { findModuleAgentForTask } from '../../agent/moduleAgentRegistry.js';
import { evaluateRyanAIStudioTaskAdmission } from './ryanaiStudioTaskAdmission.js';
import { evaluateRyanAIToolCapabilityPolicy } from './ryanaiToolCapabilityPolicy.js';
import { authorizeStudioTaskWithGenX } from './studioGenXPolicy.js';

export type StudioProjectType = 'engineering' | 'research' | 'design' | 'data' | 'automation';
export interface CreateStudioProjectInput {
  ownerUserId: string; title: string; objective: string; projectType: StudioProjectType;
  initialTasks?: Array<{ title: string; objective: string; taskType: string; priority?: number; requiredCapabilities?: string[]; dependsOnIndexes?: number[] }>;
}

export function recommendStudioWorker(taskType: string, requiredCapabilities: readonly string[] = []) {
  const required = new Set([taskType, ...requiredCapabilities]);
  return RYANAI_WORKER_ROSTER.find((worker) => worker.taskTypes.some((candidate) => required.has(candidate))) ?? null;
}

export async function createStudioProject(input: CreateStudioProjectInput) {
  const tasks = input.initialTasks ?? [];
  for (const task of tasks) {
    if (!task.title.trim() || !task.objective.trim() || !/^[a-z][a-z0-9._-]{1,47}$/.test(task.taskType)) throw new Error('Each Studio task requires a title, objective and valid task type.');
    for (const dependency of task.dependsOnIndexes ?? []) if (!Number.isInteger(dependency) || dependency < 0 || dependency >= tasks.length || dependency === tasks.indexOf(task)) throw new Error('Task dependency index is invalid.');
  }
  const visiting = new Set<number>();
  const visited = new Set<number>();
  const visit = (index: number): void => {
    if (visiting.has(index)) throw new Error('Studio task plan contains a dependency cycle.');
    if (visited.has(index)) return;
    visiting.add(index);
    for (const dependency of tasks[index].dependsOnIndexes ?? []) visit(dependency);
    visiting.delete(index); visited.add(index);
  };
  tasks.forEach((_, index) => visit(index));

  return prisma.$transaction(async (tx) => {
    const project = await tx.studioProject.create({ data: {
      ownerUserId: input.ownerUserId, title: input.title.trim(), objective: input.objective.trim(),
      projectType: input.projectType, status: tasks.length ? 'planned' : 'draft',
    } });
    const createdTasks: StudioTask[] = [];
    for (const task of tasks) {
      const assigned = recommendStudioWorker(task.taskType, task.requiredCapabilities);
      const moduleOwner = findModuleAgentForTask(task.taskType);
      const created = await tx.studioTask.create({ data: {
        projectId: project.id, ownerUserId: input.ownerUserId, title: task.title.trim(), objective: task.objective.trim(),
        taskType: task.taskType, priority: task.priority ?? 0, requiredCapabilities: task.requiredCapabilities ?? [],
        assignedWorkerId: assigned?.id ?? null, dependsOnIds: [], input: {
          projectType: input.projectType,
          accountableModuleAgentId: moduleOwner?.id ?? null,
          accountableModuleAgentName: moduleOwner?.name ?? null,
          sharedSpecialistWorkerId: assigned?.id ?? null,
        },
      } });
      createdTasks.push(created);
      await tx.studioEvent.create({ data: {
        project: { connect: { id: project.id } },
        task: { connect: { id: created.id } },
        owner: { connect: { id: input.ownerUserId } },
        actorId: input.ownerUserId,
        eventType: moduleOwner ? 'task.module_agent_assigned' : 'task.module_agent_unassigned',
        payload: {
          moduleAgentId: moduleOwner?.id ?? null,
          moduleAgentName: moduleOwner?.name ?? null,
          sharedSpecialistWorkerId: assigned?.id ?? null,
          taskType: task.taskType,
        },
      } });
    }
    for (let index = 0; index < tasks.length; index += 1) {
      const dependencies = (tasks[index].dependsOnIndexes ?? []).map((dependency) => createdTasks[dependency].id);
      if (dependencies.length) await tx.studioTask.update({ where: { id: createdTasks[index].id }, data: { dependsOnIds: dependencies } });
    }
    await tx.studioEvent.create({ data: {
      project: { connect: { id: project.id } },
      owner: { connect: { id: input.ownerUserId } },
      actorId: input.ownerUserId,
      eventType: 'project.created', payload: { taskCount: createdTasks.length, projectType: input.projectType },
    } });
    return { project, tasks: createdTasks };
  });
}

export async function listStudioProjects(ownerUserId: string) {
  return prisma.studioProject.findMany({
    where: { ownerUserId }, orderBy: { updatedAt: 'desc' }, take: 50,
    include: { tasks: { orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }] }, artifacts: { orderBy: { createdAt: 'desc' }, take: 20 } },
  });
}

const CLAIM_STUDIO_TASK_SQL = `
WITH candidate AS (
  SELECT task.id FROM studio_tasks AS task
  WHERE task.status = 'queued' AND task.available_at <= NOW()
    AND task.attempts < task.max_attempts
    AND task.task_type = ANY($1::text[])
    AND ($4::text IS NULL OR task.assigned_worker_id = $4::text)
    AND (NOT task.approval_required OR task.approval_status = 'approved')
    AND NOT EXISTS (
      SELECT 1 FROM unnest(task.depends_on_ids) AS dependency_id
      LEFT JOIN studio_tasks AS dependency ON dependency.id = dependency_id
      WHERE dependency.id IS NULL OR dependency.status <> 'completed'
    )
  ORDER BY task.priority DESC, task.created_at ASC
  FOR UPDATE SKIP LOCKED LIMIT 1
)
UPDATE studio_tasks AS task
SET status = 'running', lease_owner = $2, lease_token = $5::uuid,
    lease_expires_at = NOW() + ($3 * INTERVAL '1 second'),
    heartbeat_at = NOW(), started_at = COALESCE(task.started_at, NOW()),
    attempts = task.attempts + 1, updated_at = NOW()
FROM candidate WHERE task.id = candidate.id
RETURNING task.*;
`;

// Raw SQL returns snake_case columns (project_id, lease_token, ...); Prisma's StudioTask is camelCase.
// Raw SQL returns snake_case columns; Prisma's StudioTask uses camelCase.
function toCamelCaseRow<T>(row: Record<string, unknown>): T {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]),
  ) as T;
}

export async function claimStudioTask(workerId: string, supportedTaskTypes: readonly string[], leaseSeconds = 90, workerProfileId?: string | null) {
  if (!workerId.trim() || supportedTaskTypes.length === 0) return null;
  const safeLease = Math.max(15, Math.min(leaseSeconds, 600));
  return prisma.$transaction(async (tx) => {
    // A queued task cannot run when any prerequisite is missing, failed or
    // cancelled. Persist the terminal outcome before selecting claimable work.
    const terminalDependents = await tx.$queryRawUnsafe<Record<string, unknown>[]>(`
      WITH terminal AS (
        SELECT task.id,
          ARRAY(
            SELECT dep.dependency_id
            FROM unnest(task.depends_on_ids) AS dep(dependency_id)
            LEFT JOIN studio_tasks AS dependency ON dependency.id = dep.dependency_id
            WHERE dependency.id IS NULL OR dependency.status IN ('failed', 'cancelled')
          ) AS failed_dependency_ids
        FROM studio_tasks AS task
        WHERE task.status = 'queued'
          AND EXISTS (
            SELECT 1
            FROM unnest(task.depends_on_ids) AS dep(dependency_id)
            LEFT JOIN studio_tasks AS dependency ON dependency.id = dep.dependency_id
            WHERE dependency.id IS NULL OR dependency.status IN ('failed', 'cancelled')
          )
      ),
      updated AS (
        UPDATE studio_tasks AS task
        SET status = 'failed', lease_owner = NULL, lease_token = NULL,
            lease_expires_at = NULL, heartbeat_at = NULL,
            completed_at = NOW(), updated_at = NOW()
        FROM terminal
        WHERE task.id = terminal.id AND task.status = 'queued'
        RETURNING task.id, task.project_id, task.owner_user_id, terminal.failed_dependency_ids
      )
      SELECT * FROM updated
    `);
    for (const dependent of terminalDependents) {
      const failedDependencyIds = Array.isArray(dependent.failed_dependency_ids)
        ? dependent.failed_dependency_ids.map((id) => String(id))
        : [];
      await tx.studioEvent.create({ data: {
        projectId: String(dependent.project_id),
        taskId: String(dependent.id),
        ownerUserId: String(dependent.owner_user_id),
        eventType: 'task.dependency_failed',
        payload: { failedDependencyIds },
      } });
    }

    const claimToken = randomUUID();
    // RETURNING task.* includes the fields needed for the event; map PostgreSQL snake_case once.
    const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(
      CLAIM_STUDIO_TASK_SQL,
      [...supportedTaskTypes],
      workerId,
      safeLease,
      workerProfileId ?? null,
      claimToken,
    );
    if (!rows[0]) return null;
    // PostgreSQL returns snake_case columns; normalize once before Prisma-facing use.
    const claimed = toCamelCaseRow<StudioTask>(rows[0]);
    await tx.studioEvent.create({ data: {
      projectId: claimed.projectId,
      taskId: claimed.id,
      ownerUserId: claimed.ownerUserId,
      actorId: workerId,
      eventType: 'task.leased',
      payload: { attempt: claimed.attempts, leaseSeconds: safeLease },
    } });
    return claimed;
  });
}

export async function heartbeatStudioTask(taskId: string, workerId: string, claimToken: string, leaseSeconds = 90) {
  const safeLease = Math.max(15, Math.min(leaseSeconds, 600));
  const result = await prisma.studioTask.updateMany({
    where: { id: taskId, status: 'running', leaseOwner: workerId, leaseToken: claimToken, leaseExpiresAt: { gt: new Date() } },
    data: { heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now() + safeLease * 1000) },
  });
  return result.count === 1;
}

/** Read-only profile queue count used by Netlify's scheduled Studio recovery function. */
export async function countReadyStudioTasksForNetlify(workerProfileId: string): Promise<{
  workerProfileId: string;
  count: number;
  oldestCreatedAt: Date | null;
}> {
  const profile = RYANAI_WORKER_ROSTER.find((worker) => worker.id === workerProfileId);
  if (!profile) throw new Error('Unknown RyanAI Studio worker profile: ' + workerProfileId);
  if (process.env.RYANAI_NETLIFY_SERVER !== 'true') {
    throw new Error('Netlify Studio queue inspection is available only in the Netlify runtime.');
  }
  if (profile.taskTypes.length === 0) {
    return { workerProfileId: profile.id, count: 0, oldestCreatedAt: null };
  }
  const rows = await prisma.$queryRaw<Array<{ count: bigint | number; oldest_created_at: Date | null }>>`
    SELECT COUNT(*)::bigint AS count, MIN(created_at) AS oldest_created_at
      FROM public.studio_tasks
     WHERE status = 'queued'
       AND task_type = ANY(${profile.taskTypes}::text[])
       AND assigned_worker_id = ${profile.id}
       AND available_at <= NOW()
       AND attempts < max_attempts
       AND (approval_required = false OR approval_status = 'approved')
  `;
  return {
    workerProfileId: profile.id,
    count: Number(rows[0]?.count ?? 0),
    oldestCreatedAt: rows[0]?.oldest_created_at ?? null,
  };
}

export async function recoverExpiredStudioLeases() {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const expired = await tx.studioTask.findMany({
      where: { status: 'running', leaseExpiresAt: { lte: now } },
      select: { id: true, projectId: true, ownerUserId: true, leaseOwner: true, attempts: true, maxAttempts: true, leaseToken: true }, take: 250,
    });
    let recovered = 0;
    let failed = 0;
    for (const task of expired) {
      const exhausted = task.attempts >= task.maxAttempts;
      const updated = await tx.studioTask.updateMany({
        where: { id: task.id, status: 'running', leaseOwner: task.leaseOwner, leaseToken: task.leaseToken, attempts: task.attempts, leaseExpiresAt: { lte: now } },
        data: { status: exhausted ? 'failed' : 'queued', leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null,
          availableAt: exhausted ? now : new Date(Date.now() + Math.min(300000, 1000 * 2 ** task.attempts)),
          completedAt: exhausted ? now : null },
      });
      // Another recovery process may have won the conditional update. Only the
      // process that actually changes the lease may append its lifecycle event.
      if (updated.count !== 1) continue;
      if (exhausted) failed += 1;
      else recovered += 1;
      await tx.studioEvent.create({ data: {
        projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
        eventType: exhausted ? 'task.lease_exhausted' : 'task.lease_recovered',
        payload: { attempts: task.attempts, maxAttempts: task.maxAttempts },
      } });
    }
    return { inspected: expired.length, recovered, failed };
  });
}

/** Read-only queue count used by Netlify's scheduled Studio recovery function. */
export async function countReadyStudioTasksForNetlify(workerProfileId: string): Promise<{
  workerProfileId: string;
  count: number;
  oldestCreatedAt: Date | null;
}> {
  const profile = RYANAI_WORKER_ROSTER.find((worker) => worker.id === workerProfileId);
  if (!profile) throw new Error('Unknown RyanAI Studio worker profile: ' + workerProfileId);
  if (process.env.RYANAI_NETLIFY_SERVER !== 'true') {
    throw new Error('Netlify Studio queue inspection is available only in the Netlify runtime.');
  }
  if (profile.taskTypes.length === 0) {
    return { workerProfileId: profile.id, count: 0, oldestCreatedAt: null };
  }
  const rows = await prisma.$queryRaw<Array<{ count: bigint | number; oldest_created_at: Date | null }>>`
    SELECT COUNT(*)::bigint AS count, MIN(created_at) AS oldest_created_at
      FROM public.studio_tasks
     WHERE status = 'queued'
       AND task_type = ANY(${profile.taskTypes}::text[])
       AND assigned_worker_id = ${profile.id}
       AND available_at <= NOW()
       AND attempts < max_attempts
       AND (approval_required = false OR approval_status = 'approved')
  `;
  return {
    workerProfileId: profile.id,
    count: Number(rows[0]?.count ?? 0),
    oldestCreatedAt: rows[0]?.oldest_created_at ?? null,
  };
}

export interface StudioWorkerContext { workerId: string; claimToken: string; task: StudioTask; heartbeat: () => Promise<boolean>; signal?: AbortSignal; }
export type StudioTaskHandler = (context: StudioWorkerContext) => Promise<unknown>;
const taskHandlers = new Map<string, StudioTaskHandler>();
export function registerStudioTaskHandler(taskType: string, handler: StudioTaskHandler) {
  if (!/^[a-z][a-z0-9._-]{1,47}$/.test(taskType) || typeof handler !== 'function') throw new Error('Invalid Studio task handler registration.');
  if (taskHandlers.has(taskType)) throw new Error('A Studio handler is already registered for ' + taskType + '.');
  taskHandlers.set(taskType, handler);
  return () => { if (taskHandlers.get(taskType) === handler) taskHandlers.delete(taskType); };
}

export type StudioTaskAuthorizer = (task: StudioTask) => Promise<void>;

async function releaseStudioTaskAfterAuthorizationFailure(task: StudioTask, workerId: string, error: unknown) {
  const message = error instanceof Error ? error.message : 'Studio task authorization failed.';
  const exhausted = task.attempts >= task.maxAttempts;
  const released = await prisma.$transaction(async (tx) => {
    const result = await tx.studioTask.updateMany({
      where: {
        id: task.id,
        status: 'running',
        leaseOwner: workerId,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: new Date() },
      },
      data: {
        status: exhausted ? 'failed' : 'queued',
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        availableAt: new Date(Date.now() + Math.min(300000, 1000 * 2 ** task.attempts)),
        completedAt: exhausted ? new Date() : null,
      },
    });
    if (result.count !== 1) return false;
    await tx.studioEvent.create({ data: {
      projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
      actorId: workerId,
      eventType: exhausted ? 'task.authorization_exhausted' : 'task.authorization_failed',
      payload: { attempt: task.attempts, maxAttempts: task.maxAttempts, outcome: exhausted ? 'failed' : 'retrying', error: message.slice(0, 1000) },
    } });
    return true;
  });
  return released
    ? { state: exhausted ? 'failed' as const : 'retrying' as const, taskId: task.id, error: message }
    : { state: 'lease_lost' as const, taskId: task.id };
}

/** Reports readiness only when every task type declared for this worker profile has a handler in this process. */
export function getStudioWorkerHandlerReadiness(workerProfileId: string) {
  const profile = RYANAI_WORKER_ROSTER.find((worker) => worker.id === workerProfileId);
  if (!profile) return {
    workerProfileId,
    ready: false,
    supportedTaskTypes: [],
    registeredTaskTypes: [],
    missingTaskTypes: [],
    reason: 'Worker profile is not registered in the RyanAI workforce.',
  };
  const registeredTaskTypes = profile.taskTypes.filter((taskType) => taskHandlers.has(taskType));
  const missingTaskTypes = profile.taskTypes.filter((taskType) => !taskHandlers.has(taskType));
  const ready = profile.taskTypes.length > 0 && missingTaskTypes.length === 0;
  return {
    workerProfileId,
    ready,
    supportedTaskTypes: [...profile.taskTypes],
    registeredTaskTypes,
    missingTaskTypes,
    reason: ready
      ? null
      : 'Worker handler registration is incomplete in this process. Missing task types: ' + missingTaskTypes.join(', '),
  };
}

export async function runStudioWorkerOnce(workerId: string, workerProfileId: string | null = workerId, leaseSeconds = 90, authorize?: StudioTaskAuthorizer, signal?: AbortSignal) {
  const task = await claimStudioTask(workerId, [...taskHandlers.keys()], leaseSeconds, workerProfileId);
  if (!task) return { state: 'idle' as const };
  const handler = taskHandlers.get(task.taskType);
  if (!handler) {
    await prisma.studioTask.updateMany({
      where: { id: task.id, status: 'running', leaseOwner: workerId, leaseToken: task.leaseToken, leaseExpiresAt: { gt: new Date() } },
      data: { status: 'queued', leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null },
    });
    return { state: 'unhandled' as const, taskId: task.id };
  }

  const decision = evaluateRyanAIStudioTaskAdmission(task);
  if (!decision.allowed) {
    const blocked = await prisma.$transaction(async (tx) => {
      const updated = await tx.studioTask.updateMany({
        where: { id: task.id, status: 'running', leaseOwner: workerId, leaseToken: task.leaseToken, leaseExpiresAt: { gt: new Date() } },
        data: { status: 'blocked', leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null, approvalStatus: 'blocked' },
      });
      if (updated.count !== 1) return false;
      await tx.studioEvent.create({ data: {
        projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
        actorId: workerId, eventType: 'task.policy_blocked',
        payload: { decision: decision.decision ?? 'DENY_OR_REQUIRE_APPROVAL', ruleId: decision.ruleId ?? 'unknown', reason: decision.reason ?? 'RyanAI platform policy denied task admission.' },
      } });
      return true;
    });
    return blocked
      ? { state: 'blocked' as const, taskId: task.id }
      : { state: 'lease_lost' as const, taskId: task.id };
  }
  // Gen-X is the execution authority, not an optional observer. It runs for
  // every production worker path before any task handler can perform effects.
  let genxDecision: Awaited<ReturnType<typeof authorizeStudioTaskWithGenX>>;
  try {
    genxDecision = await authorizeStudioTaskWithGenX(task, workerId);
  } catch (error) {
    return releaseStudioTaskAfterAuthorizationFailure(task, workerId, error);
  }
  if (!genxDecision.allowed) {
    const blocked = await prisma.$transaction(async (tx) => {
      const updated = await tx.studioTask.updateMany({
        where: {
          id: task.id,
          status: 'running',
          leaseOwner: workerId,
          leaseToken: task.leaseToken,
          leaseExpiresAt: { gt: new Date() },
        },
        data: {
          status: 'blocked',
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
          approvalRequired: genxDecision.decision === 'REQUIRE_APPROVAL' ? true : task.approvalRequired,
          approvalStatus: 'blocked',
        },
      });
      if (updated.count !== 1) return false;
      await tx.studioEvent.create({ data: {
        projectId: task.projectId,
        taskId: task.id,
        ownerUserId: task.ownerUserId,
        actorId: workerId,
        eventType: 'task.genx_policy_blocked',
        payload: {
          decision: genxDecision.decision,
          ruleId: genxDecision.ruleId,
          reason: genxDecision.reason,
        },
      } });
      return true;
    });
    return blocked
      ? { state: 'blocked' as const, taskId: task.id }
      : { state: 'lease_lost' as const, taskId: task.id };
  }

  // Re-check and lock the claimed row in the same transaction as the
  // authorization event. A lease handoff cannot race an authorization receipt.

  if (authorize) {
    try {
      await authorize(task);
    } catch (error) {
      return releaseStudioTaskAfterAuthorizationFailure(task, workerId, error);
    }

    // Authorization may take long enough for the lease to expire. Renew with
    // the original claim token before allowing the handler to perform effects.
    const renewed = await heartbeatStudioTask(task.id, workerId, task.leaseToken ?? '');
    if (!renewed) return { state: 'lease_lost' as const, taskId: task.id };
  }

  // Record admission only while the original claim token is still active.
  const authorized = await prisma.$transaction(async (tx) => {
    const active = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM public.studio_tasks
       WHERE id = $1 AND status = 'running' AND lease_owner = $2
         AND lease_token = $3::uuid AND lease_expires_at > NOW()
       FOR UPDATE`,
      task.id,
      workerId,
      task.leaseToken,
    );
    if (active.length !== 1) return false;
    await tx.studioEvent.create({ data: {
      projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
      actorId: workerId, eventType: 'task.policy_authorized',
      payload: { decision: decision.decision ?? 'ALLOW', ruleId: decision.ruleId ?? 'unspecified', genxDecision: genxDecision.decision, genxRuleId: genxDecision.ruleId, approvalReference: genxDecision.approvalReference ?? null },
    } });
    return true;
  });
  if (!authorized) return { state: 'lease_lost' as const, taskId: task.id };

  let output: unknown;
  try {
    if (signal?.aborted) {
      // No handler has started, so releasing the claim cannot duplicate a
      // handler-side effect. Fence the release with the original lease token.
      const released = await prisma.$transaction(async (tx) => {
        const result = await tx.studioTask.updateMany({
          where: { id: task.id, status: 'running', leaseOwner: workerId, leaseToken: task.leaseToken, leaseExpiresAt: { gt: new Date() } },
          data: { status: 'queued', leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null, availableAt: new Date(), completedAt: null },
        });
        if (result.count === 1) await tx.studioEvent.create({ data: {
          projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId, actorId: workerId,
          eventType: 'task.execution_interrupted',
          payload: { attempt: task.attempts, reason: 'worker_shutdown_before_handler_start' },
        } });
        return result.count === 1;
      });
      return { state: released ? 'interrupted' as const : 'lease_lost' as const, taskId: task.id };
    }
    const safeLeaseSeconds = Math.max(15, Math.min(leaseSeconds, 600));
    const leaseAbortController = new AbortController();
    const handlerSignal = signal
      ? AbortSignal.any([signal, leaseAbortController.signal])
      : leaseAbortController.signal;
    let heartbeatInFlight = false;
    const leaseHeartbeat = setInterval(() => {
      if (heartbeatInFlight || handlerSignal.aborted) return;
      heartbeatInFlight = true;
      void heartbeatStudioTask(task.id, workerId, task.leaseToken ?? '', safeLeaseSeconds)
        .then((renewed) => {
          if (!renewed) leaseAbortController.abort(new Error('Studio task lease was lost during handler execution.'));
        })
        .catch((error: unknown) => {
          leaseAbortController.abort(error instanceof Error ? error : new Error('Studio task lease heartbeat failed.'));
        })
        .finally(() => { heartbeatInFlight = false; });
    }, Math.max(1_000, Math.floor(safeLeaseSeconds * 1_000 / 3)));
    leaseHeartbeat.unref?.();
    try {
      output = await handler({
        workerId,
        claimToken: task.leaseToken ?? '',
        task,
        signal: handlerSignal,
        heartbeat: () => heartbeatStudioTask(task.id, workerId, task.leaseToken ?? '', safeLeaseSeconds),
      });
      if (handlerSignal.aborted) {
        throw handlerSignal.reason instanceof Error
          ? handlerSignal.reason
          : new Error('Studio task execution was interrupted.');
      }
    } finally {
      clearInterval(leaseHeartbeat);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Studio worker failed.';
    const exhausted = task.attempts >= task.maxAttempts;
    const released = await prisma.$transaction(async (tx) => {
      const result = await tx.studioTask.updateMany({
        where: { id: task.id, status: 'running', leaseOwner: workerId, leaseToken: task.leaseToken, leaseExpiresAt: { gt: new Date() } },
        data: {
          status: exhausted ? 'failed' : 'queued',
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
          availableAt: new Date(Date.now() + Math.min(300000, 1000 * 2 ** task.attempts)),
          completedAt: exhausted ? new Date() : null,
        },
      });
      if (result.count === 1) await tx.studioEvent.create({ data: {
        projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
        actorId: workerId, eventType: 'task.execution_failed',
        payload: { attempt: task.attempts, maxAttempts: task.maxAttempts, outcome: exhausted ? 'failed' : 'retrying', error: message.slice(0, 1000) },
      } });
      return result.count === 1;
    });
    return released
      ? { state: exhausted ? 'failed' as const : 'retrying' as const, taskId: task.id, error: message }
      : { state: 'lease_lost' as const, taskId: task.id };
  }

  // Handler output is not a completion receipt. Commit completion with a
  // token-fenced compare-and-set; a recovered/replaced lease is lease_lost.
  const completed = await prisma.$transaction(async (tx) => {
    const result = await tx.studioTask.updateMany({
      where: { id: task.id, status: 'running', leaseOwner: workerId, leaseToken: task.leaseToken, leaseExpiresAt: { gt: new Date() } },
      data: { status: 'completed', output: output as Prisma.InputJsonValue, completedAt: new Date(), leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null },
    });
    if (result.count !== 1) return false;
    await tx.studioEvent.create({ data: {
      projectId: task.projectId, taskId: task.id, ownerUserId: task.ownerUserId,
      actorId: workerId, eventType: 'task.completed', payload: { attempt: task.attempts },
    } });
    return true;
  });
  return completed
    ? { state: 'completed' as const, taskId: task.id }
    : { state: 'lease_lost' as const, taskId: task.id };
}

export interface StudioToolExecutionRequest {
  actorId: string; connectionRef: string; requestId: string; capabilityId: string; input: unknown;
  manifest: { capabilities: readonly { id: string; risk: 'read' | 'write' | 'outbound' | 'destructive'; requiresHumanApproval: boolean }[] };
  approval?: { reference: string };
  resolveConnection: (actorId: string, connectionRef: string) => Promise<boolean>;
  verifyApproval: (approval: { reference: string }, actorId: string, capabilityId: string) => Promise<boolean>;
  execute: (request: StudioToolExecutionRequest) => Promise<unknown>;
  audit: (event: { actorId: string; requestId: string; capabilityId: string; outcome: string; reason?: string }) => Promise<void>;
}

/** Fail-closed contract. No HTTP route exposes this function or raw provider credentials. */
export async function executeStudioToolCapability(request: StudioToolExecutionRequest) {
  const capability = request.manifest.capabilities.find((item) => item.id === request.capabilityId);
  if (!capability) throw new Error('Capability is not declared by the provider manifest.');
  if (!request.actorId || !request.connectionRef || !request.requestId) throw new Error('A verified actor, server-side connection reference and request ID are required.');
  if (!await request.resolveConnection(request.actorId, request.connectionRef)) {
    await request.audit({ actorId: request.actorId, requestId: request.requestId, capabilityId: request.capabilityId, outcome: 'blocked', reason: 'Owner-scoped provider connection could not be resolved.' });
    throw new Error('Owner-scoped provider connection could not be resolved.');
  }
  let decision = evaluateRyanAIToolCapabilityPolicy({
    actorId: request.actorId,
    capabilityId: request.capabilityId,
    approvalReference: request.approval?.reference,
    approvalVerified: false,
  });
  if (!decision.allowed && decision.ruleId === 'RYANAI-CAP-003') {
    const verified = Boolean(request.approval?.reference)
      && await request.verifyApproval(request.approval!, request.actorId, request.capabilityId);
    decision = evaluateRyanAIToolCapabilityPolicy({
      actorId: request.actorId,
      capabilityId: request.capabilityId,
      approvalReference: request.approval?.reference,
      approvalVerified: verified,
    });
  }
  if (!decision.allowed) {
    await request.audit({ actorId: request.actorId, requestId: request.requestId, capabilityId: request.capabilityId, outcome: 'blocked', reason: decision.reason });
    throw new Error(decision.reason);
  }
  const result = await request.execute(request);
  await request.audit({ actorId: request.actorId, requestId: request.requestId, capabilityId: request.capabilityId, outcome: 'completed' });
  return result;
}

export async function createStudioArtifact(input: {
  projectId: string; taskId?: string; ownerUserId: string; title: string; kind: string;
  storageProvider: string; storageKey: string; mimeType?: string; byteSize?: bigint; sha256?: string;
  idempotencyKey?: string;
  provenance?: Prisma.InputJsonValue; leaseFence?: { workerId: string; claimToken: string };
}) {
  const project = await prisma.studioProject.findFirst({ where: { id: input.projectId, ownerUserId: input.ownerUserId }, select: { id: true } });
  if (!project) throw new Error('Studio project not found for this owner.');
  if (input.idempotencyKey && (input.idempotencyKey.length > 240 || !input.idempotencyKey.trim())) {
    throw new Error('Studio artifact idempotency key must be non-empty and at most 240 characters.');
  }
  if (input.leaseFence && !input.taskId) throw new Error('A fenced artifact must be associated with its Studio task.');
  if (input.taskId && !input.leaseFence) {
    throw new Error('Task-bound artifact registration requires the active worker lease.');
  }
  return prisma.$transaction(async (tx) => {
    if (input.taskId && input.leaseFence) {
      const owned = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.studio_tasks
        WHERE id = ${input.taskId} AND project_id = ${input.projectId}
          AND owner_user_id = ${input.ownerUserId} AND status = 'running'
          AND lease_owner = ${input.leaseFence.workerId}
          AND lease_token = ${input.leaseFence.claimToken}::uuid
          AND lease_expires_at > NOW()
        FOR UPDATE
      `;
      if (owned.length !== 1) throw new Error('Studio task lease is no longer active; artifact registration was rejected.');
    } else if (input.taskId) {
      const task = await tx.studioTask.findFirst({ where: { id: input.taskId, projectId: input.projectId, ownerUserId: input.ownerUserId }, select: { id: true } });
      if (!task) throw new Error('Studio task not found for this owner and project.');
    }
    if (input.idempotencyKey) {
      const existing = await tx.studioArtifact.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        const sameArtifact = existing.projectId === input.projectId
          && existing.taskId === input.taskId
          && existing.ownerUserId === input.ownerUserId
          && existing.title === input.title
          && existing.kind === input.kind
          && existing.storageProvider === input.storageProvider
          && existing.storageKey === input.storageKey
          && existing.mimeType === (input.mimeType ?? null)
          && existing.byteSize === (input.byteSize ?? null)
          && existing.sha256 === (input.sha256 ?? null);
        if (!sameArtifact) throw new Error('Studio artifact idempotency key was reused with different artifact content or scope.');
        return existing;
      }
    }
    const artifact = await tx.studioArtifact.create({ data: {
      projectId: input.projectId, taskId: input.taskId, ownerUserId: input.ownerUserId,
      title: input.title, kind: input.kind, storageProvider: input.storageProvider, storageKey: input.storageKey,
      idempotencyKey: input.idempotencyKey, mimeType: input.mimeType, byteSize: input.byteSize, sha256: input.sha256, provenance: input.provenance ?? {},
    } });
    await tx.studioEvent.create({ data: {
      projectId: input.projectId, taskId: input.taskId, ownerUserId: input.ownerUserId,
      eventType: 'artifact.registered', payload: { artifactId: artifact.id, kind: artifact.kind, sha256: artifact.sha256 },
    } });
    return artifact;
  });
}

export async function getStudioDeliveryReadiness(projectId: string, ownerUserId: string) {
  const project = await prisma.studioProject.findFirst({
    where: { id: projectId, ownerUserId },
    include: { tasks: true, artifacts: true, events: { orderBy: { createdAt: 'desc' }, take: 100 } },
  });
  if (!project) return null;
  const blocked = project.tasks.filter((task) => task.status === 'failed' || task.status === 'blocked').length;
  const incomplete = project.tasks.filter((task) => task.status !== 'completed').length;
  const verifiedChecks = project.events.filter((event) => event.eventType === 'quality.check.passed').length;
  return {
    projectId: project.id,
    state: incomplete === 0 && blocked === 0 && verifiedChecks > 0 ? 'ready_for_human_review' : 'in_progress',
    tasks: { total: project.tasks.length, completed: project.tasks.length - incomplete, incomplete, failedOrBlocked: blocked },
    artifacts: project.artifacts.length, recordedPassedChecks: verifiedChecks,
    humanReviewRequired: true,
    note: 'Worker completion or artifact upload is not release approval. Delivery requires independently verifiable quality evidence and human review.',
  };
}

export function isStudioTaskCancellableStatus(status: string): boolean {
  return status === 'queued' || status === 'running';
}

export class StudioTaskCancelledError extends Error {
  constructor() {
    super('Studio task was cancelled or its worker lease was lost.');
    this.name = 'StudioTaskCancelledError';
  }
}

/** Owner-scoped cancellation; the conditional update prevents racing completion or another cancel. */
export async function cancelStudioTask(taskId: string, ownerUserId: string, reason?: string) {
  return prisma.$transaction(async (tx) => {
    const task = await tx.studioTask.findFirst({
      where: { id: taskId, ownerUserId },
      select: { id: true, projectId: true, status: true },
    });
    if (!task) throw new Error('Studio task not found for this owner.');
    if (task.status === 'cancelled') return { cancelled: true, alreadyCancelled: true, status: 'cancelled' };
    if (!isStudioTaskCancellableStatus(task.status)) {
      return { cancelled: false, alreadyCancelled: false, status: task.status };
    }

    const now = new Date();
    const updated = await tx.studioTask.updateMany({
      where: { id: task.id, ownerUserId, status: task.status },
      data: {
        status: 'cancelled',
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        completedAt: now,
      },
    });
    if (updated.count !== 1) return { cancelled: false, alreadyCancelled: false, status: 'changed' };

    await tx.studioEvent.create({
      data: {
        projectId: task.projectId,
        taskId: task.id,
        ownerUserId,
        actorId: ownerUserId,
        eventType: 'task.cancelled',
        payload: { previousStatus: task.status, reason: reason?.trim().slice(0, 500) || 'Cancelled by owner.' },
      },
    });
    return { cancelled: true, alreadyCancelled: false, status: 'cancelled' };
  });
}

export async function isStudioTaskCancellationRequested(taskId: string, workerId: string): Promise<boolean> {
  const task = await prisma.studioTask.findFirst({
    where: { id: taskId },
    select: { status: true, leaseOwner: true },
  });
  return task?.status === 'cancelled' || (task?.status === 'running' && task.leaseOwner !== workerId);
}

export const STUDIO_WORKER_HEARTBEAT_STALE_AFTER_MS = 30_000;

export function classifyStudioWorkerLiveness(status: string, lastSeenAt: Date, now = Date.now()): string {
  if (status === 'stopped') return 'stopped';
  if (status !== 'starting' && status !== 'healthy' && status !== 'degraded') return 'unknown';
  const lastSeen = lastSeenAt instanceof Date ? lastSeenAt.getTime() : Number.NaN;
  if (!Number.isFinite(lastSeen) || lastSeen > now + 60_000) return 'unknown';
  return now - lastSeen > STUDIO_WORKER_HEARTBEAT_STALE_AFTER_MS ? 'stale' : status;
}

/** Reports durable worker heartbeat evidence; it does not infer process or deployment health. */
export async function listStudioWorkerHealth(now = Date.now()) {
  const heartbeats = await prisma.studioWorkerHeartbeat.findMany({
    orderBy: { lastSeenAt: 'desc' },
    take: 100,
    select: {
      workerId: true,
      status: true,
      startedAt: true,
      lastSeenAt: true,
      stoppedAt: true,
      metadata: true,
    },
  });
  const workers = heartbeats.map((worker) => ({
    ...worker,
    liveness: classifyStudioWorkerLiveness(worker.status, worker.lastSeenAt, now),
  }));
  const hasIssue = workers.some((worker) => worker.liveness === 'degraded' || worker.liveness === 'stale');
  const hasUnknown = workers.some((worker) => worker.liveness === 'unknown');
  const hasHealthy = workers.some((worker) => worker.liveness === 'healthy');
  const hasStarting = workers.some((worker) => worker.liveness === 'starting');
  const state = hasIssue || (hasUnknown && (hasHealthy || hasStarting))
    ? 'degraded'
    : hasHealthy ? 'running' : hasStarting ? 'starting' : hasUnknown ? 'unknown' : workers.length ? 'stopped' : 'unknown';
  return {
    state,
    source: 'studio_worker_heartbeats',
    observedAt: new Date(now).toISOString(),
    staleAfterMs: STUDIO_WORKER_HEARTBEAT_STALE_AFTER_MS,
    workers,
    note: 'Persisted heartbeat evidence only; this does not prove deployment, task-handler, provider, or end-to-end readiness.',
  };
}

export function getStudioNativeRuntimeDescriptor() {
  return {
    projectLifecycle: 'studio_native',
    scheduler: 'database_leased_task_graph',
    workerRuntime: 'separate_process',
    workerHealth: 'unknown',
    workerHealthReason: 'Worker heartbeats are persisted, but production worker process registration and live health have not been verified.',
    pluginGateway: 'fail_closed_policy_and_approval_contract',
    authorizationAuthority: 'RyanAI platform policy',
    productionExecutionEnabled: false,
  } as const;
}
