import type { AgentRunDatabaseStores } from './agentRunDatabaseStores.js';

export type AgentRunAudiobookReadOperation =
  | 'projects.list'
  | 'chapters.list'
  | 'render-jobs.list';

export interface AgentRunAudiobookOwnerContext {
  /** Must be copied from the server-loaded, claimed AgentRun.user_id. */
  ownerUserId: string;
  /** Must be copied from the server-loaded, claimed AgentRun.id. */
  runId: string;
}

export type AssertAgentRunAudiobookAuthority = () => Promise<void>;

function requireBoundedId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128 || value.trim() !== value) {
    throw new Error(label + ' is invalid.');
  }
  return value;
}

function requireOwnerContext(context: AgentRunAudiobookOwnerContext): void {
  requireBoundedId(context.ownerUserId, 'AgentRun owner');
  requireBoundedId(context.runId, 'AgentRun ID');
}

/**
 * Fixed, owner-scoped, read-only audiobook operations.
 *
 * This module deliberately accepts no owner ID or Prisma/Mongo query shape in
 * operation arguments. The caller must supply context from the claimed run and
 * an authority callback that rechecks persisted approval + lease ownership.
 * It is not registered as a PA capability or exposed to model tool-calling yet.
 */
export async function executeAgentRunAudiobookRead(
  stores: AgentRunDatabaseStores,
  context: AgentRunAudiobookOwnerContext,
  operation: AgentRunAudiobookReadOperation,
  input: { projectId?: string } = {},
  assertAuthority: AssertAgentRunAudiobookAuthority,
): Promise<unknown> {
  requireOwnerContext(context);
  await assertAuthority();

  let result: unknown;
  switch (operation) {
    case 'projects.list':
      if (Object.keys(input).length !== 0) throw new Error('projects.list does not accept arguments.');
      result = await stores.audiobook.audiobookProject.findMany({
        where: { userId: context.ownerUserId },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { id: true, title: true, language: true, createdAt: true, updatedAt: true },
      });
      break;

    case 'chapters.list': {
      const projectId = requireBoundedId(input.projectId, 'Project ID');
      if (Object.keys(input).some((key) => key !== 'projectId')) throw new Error('chapters.list received unsupported arguments.');
      result = await stores.audiobook.audiobookChapter.findMany({
        where: { projectId, project: { is: { userId: context.ownerUserId } } },
        orderBy: { position: 'asc' },
        take: 100,
        select: { id: true, projectId: true, title: true, content: true, position: true, narrationSettings: true, createdAt: true, updatedAt: true },
      });
      break;
    }

    case 'render-jobs.list':
      if (Object.keys(input).length !== 0) throw new Error('render-jobs.list does not accept arguments.');
      result = await stores.audiobook.audiobookRenderJob.findMany({
        where: { userId: context.ownerUserId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, projectId: true, status: true, progress: true, createdAt: true, updatedAt: true, completedAt: true },
      });
      break;

    default: {
      const exhaustive: never = operation;
      throw new Error('Unsupported audiobook read operation: ' + exhaustive);
    }
  }

  // Prevent returning data after a worker lease or approval has been revoked.
  await assertAuthority();
  return result;
}
