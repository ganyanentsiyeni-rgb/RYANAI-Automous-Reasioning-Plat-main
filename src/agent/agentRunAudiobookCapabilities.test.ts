import { describe, expect, it, vi } from 'vitest';
import { executeAgentRunAudiobookRead, type AgentRunAudiobookOwnerContext } from './agentRunAudiobookCapabilities.js';
import type { AgentRunDatabaseStores } from './agentRunDatabaseStores.js';

const context: AgentRunAudiobookOwnerContext = { ownerUserId: 'owner-a', runId: 'run-a' };

function stores() {
  return {
    primary: {},
    documents: {},
    audiobook: {
      audiobookProject: { findMany: vi.fn().mockResolvedValue([{ id: 'project-a' }]) },
      audiobookChapter: { findMany: vi.fn().mockResolvedValue([{ id: 'chapter-a' }]) },
      audiobookRenderJob: { findMany: vi.fn().mockResolvedValue([{ id: 'job-a' }]) },
    },
  } as unknown as AgentRunDatabaseStores;
}

describe('AgentRun owner-scoped Neon read operations', () => {
  it('lists only projects belonging to the claimed AgentRun owner', async () => {
    const db = stores();
    const authority = vi.fn().mockResolvedValue(undefined);
    await executeAgentRunAudiobookRead(db, context, 'projects.list', {}, authority);
    expect(db.audiobook.audiobookProject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'owner-a' },
      take: 20,
      select: expect.objectContaining({ id: true, title: true }),
    }));
    expect(authority).toHaveBeenCalledTimes(2);
  });

  it('scopes chapter reads through the owner-bound parent project', async () => {
    const db = stores();
    await executeAgentRunAudiobookRead(db, context, 'chapters.list', { projectId: 'project-a' }, async () => undefined);
    expect(db.audiobook.audiobookChapter.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { projectId: 'project-a', project: { is: { userId: 'owner-a' } } },
      take: 100,
    }));
  });

  it('lists only render jobs owned by the claimed AgentRun owner', async () => {
    const db = stores();
    await executeAgentRunAudiobookRead(db, context, 'render-jobs.list', {}, async () => undefined);
    expect(db.audiobook.audiobookRenderJob.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'owner-a' },
      take: 20,
    }));
  });

  it('rejects unsupported arguments before querying', async () => {
    const db = stores();
    await expect(executeAgentRunAudiobookRead(db, context, 'projects.list', { projectId: 'attacker-choice' }, async () => undefined))
      .rejects.toThrow('projects.list does not accept arguments');
    expect(db.audiobook.audiobookProject.findMany).not.toHaveBeenCalled();
  });

  it('rechecks authority after query and rejects if approval or lease was revoked', async () => {
    const db = stores();
    const authority = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('lease lost'));
    await expect(executeAgentRunAudiobookRead(db, context, 'projects.list', {}, authority)).rejects.toThrow('lease lost');
    expect(authority).toHaveBeenCalledTimes(2);
  });

  it('rejects an invalid trusted owner context', async () => {
    const db = stores();
    await expect(executeAgentRunAudiobookRead(db, { ...context, ownerUserId: '' }, 'projects.list', {}, async () => undefined))
      .rejects.toThrow('AgentRun owner is invalid');
    expect(db.audiobook.audiobookProject.findMany).not.toHaveBeenCalled();
  });
});
