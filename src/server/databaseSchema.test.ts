import { describe, expect, it, vi } from 'vitest';
import { inspectDatabaseSchema } from './databaseSchema.js';

const readyTables = {
  users: true,
  agent_runs: true,
  agent_handoffs: true,
  agent_brain_health: true,
  agent_run_evidence: true,
  coding_tasks: true,
  communication_conversations: true,
  communication_messages: true,
  pa_delegations: true,
  pa_identity_nonces: true,
  pa_execution_receipts: true,
  checkpoints: true,
  checkpoint_blobs: true,
  checkpoint_writes: true,
  checkpoint_migrations: true,
  checkpoint_task_path: true,
  agent_runs_contract: true,
  agent_runs_pending_approval_default: true,
  pa_comms_run_contract: true,
};

describe('inspectDatabaseSchema', () => {
  it('reports communication, PA, and checkpointer schema only when migrations are present', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [readyTables] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: true,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("'plan_snapshot'");
    expect(query.mock.calls[0][0]).toContain("'approved_diff_hash'");
    expect(query.mock.calls[0][0]).toContain('COUNT(*) = 32');
    expect(query.mock.calls[0][0]).toContain("column_name = 'comms_run_id'");
    expect(query.mock.calls[0][0]).toContain("column_default IN ('''pending''::text', '''pending''')");
    expect(query.mock.calls[0][0]).not.toMatch(/\\b(?:CREATE|ALTER|DROP)\\b/i);
  });

  it('marks the database unready when agent_runs exists but its runtime contract is incomplete', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, agent_runs_contract: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('fails readiness closed when the AgentRun approval default is not pending', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, agent_runs_pending_approval_default: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('fails readiness closed when PA Comms link column, unique index, or FK is missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, pa_comms_run_contract: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('marks the database unready when a required PA runtime table is missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, pa_execution_receipts: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('keeps the checkpointer degraded when its tables or task_path are missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, checkpoint_task_path: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('marks the database unready when a manifest-required runtime table is missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, coding_tasks: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('keeps the checkpointer degraded when the package migration version is behind', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [readyTables] })
      .mockResolvedValueOnce({ rows: [{ version: 4 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: false,
    });
  });

  it('reports missing communication schema without pretending the database is ready', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, communication_messages: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: false,
      requiredTables: false,
      agentCheckpointer: false,
    });
    expect(query).toHaveBeenCalledOnce();
  });
});
