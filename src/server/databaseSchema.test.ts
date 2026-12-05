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
  it('reports core, queue, PA, and checkpointer contracts independently', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [readyTables] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: true,
      agentQueueContract: true,
      paRuntime: true,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("'plan_snapshot'");
    expect(query.mock.calls[0][0]).toContain("'approved_diff_hash'");
    expect(query.mock.calls[0][0]).toContain('COUNT(*) = 32');
    expect(query.mock.calls[0][0]).toContain("column_name = 'comms_run_id'");
    expect(query.mock.calls[0][0]).toContain("column_default IN ('''pending''::text', '''pending''')");
    expect(query.mock.calls[0][0]).toContain('pg_catalog.pg_index');
    expect(query.mock.calls[0][0]).toContain('i.indisunique');
    expect(query.mock.calls[0][0]).not.toMatch(/\b(?:CREATE|ALTER|DROP)\b/i);
  });

  it('marks the core database unready when the AgentRun runtime structure is incomplete', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, agent_runs_contract: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
      agentQueueContract: false,
      paRuntime: true,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('keeps API liveness available but blocks the AgentRun queue when approval default is not pending', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, agent_runs_pending_approval_default: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: true,
      agentQueueContract: false,
      paRuntime: true,
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('keeps API liveness available but marks PA runtime unready when its Comms link is missing', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, pa_comms_run_contract: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: true,
      agentQueueContract: true,
      paRuntime: false,
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('keeps API liveness available but marks PA runtime unready when a PA table is missing', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, pa_execution_receipts: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: true,
      agentQueueContract: true,
      paRuntime: false,
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('keeps the checkpointer degraded when its tables or task_path are missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, checkpoint_task_path: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: true,
      agentCheckpointer: false,
      agentQueueContract: true,
      paRuntime: true,
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it('marks the core database unready when a manifest-required runtime table is missing', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ ...readyTables, coding_tasks: false }],
    });

    await expect(inspectDatabaseSchema(query)).resolves.toEqual({
      communications: true,
      requiredTables: false,
      agentCheckpointer: false,
      agentQueueContract: true,
      paRuntime: true,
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
      agentQueueContract: true,
      paRuntime: true,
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
      agentQueueContract: true,
      paRuntime: true,
    });
    expect(query).toHaveBeenCalledOnce();
  });
});
