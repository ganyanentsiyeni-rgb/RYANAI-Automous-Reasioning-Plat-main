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
  runtime_state: true,
  runtime_rate_limits: true,
  checkpoint_task_path: true,
  agent_runs_contract: true,
  agent_runs_pending_approval_default: true,
  pa_comms_run_contract: true,
  approval_thread_binding_contract: true,
  studio_artifact_idempotency_contract: true,
  release_control_plane_contract: true,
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
      approvalThreadBinding: true,
      studioArtifactIdempotency: true,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("'plan_snapshot'");
    expect(query.mock.calls[0][0]).toContain("'approved_diff_hash'");
    expect(query.mock.calls[0][0]).toContain('COUNT(*) = 32');
    expect(query.mock.calls[0][0]).toContain("column_name = 'comms_run_id'");
    expect(query.mock.calls[0][0]).toContain("column_default IN ('''pending''::text', '''pending''')");
    expect(query.mock.calls[0][0]).toContain('pg_catalog.pg_index');
    expect(query.mock.calls[0][0]).toContain("column_name = 'thread_id'");
    expect(query.mock.calls[0][0]).toContain("column_name = 'idempotency_key'");
    expect(query.mock.calls[0][0]).toContain("to_regclass('public.release_approvals')");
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
      approvalThreadBinding: true,
      studioArtifactIdempotency: true,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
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
    approvalThreadBinding: true,
    studioArtifactIdempotency: true,
    releaseControlPlane: true,
    runtimeStateStore: true,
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
      approvalThreadBinding: true,
      studioArtifactIdempotency: true,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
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
      approvalThreadBinding: true,
      studioArtifactIdempotency: true,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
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
    approvalThreadBinding: true,
    studioArtifactIdempotency: true,
    releaseControlPlane: true,
    runtimeStateStore: true,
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
    approvalThreadBinding: true,
    studioArtifactIdempotency: true,
    releaseControlPlane: true,
    runtimeStateStore: true,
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
    approvalThreadBinding: true,
    studioArtifactIdempotency: true,
    releaseControlPlane: true,
    runtimeStateStore: true,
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
    approvalThreadBinding: true,
    studioArtifactIdempotency: true,
    releaseControlPlane: true,
    runtimeStateStore: true,
    });
    expect(query).toHaveBeenCalledOnce();
  });
});

describe('feature-specific schema contracts', () => {
  it('reports approval-thread drift without blocking the core queue or PA runtime', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, approval_thread_binding_contract: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toMatchObject({
      requiredTables: true,
      agentQueueContract: true,
      paRuntime: true,
      approvalThreadBinding: false,
      studioArtifactIdempotency: true,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
    });
  });

  it('reports Studio idempotency drift independently', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, studio_artifact_idempotency_contract: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toMatchObject({
      requiredTables: true,
      agentQueueContract: true,
      paRuntime: true,
      approvalThreadBinding: true,
      studioArtifactIdempotency: false,
      releaseControlPlane: true,
    runtimeStateStore: true,
      runtimeStateStore: true,
    });
  });

  it('reports missing release-control tables without blocking AgentRun execution', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, release_control_plane_contract: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toMatchObject({
      requiredTables: true,
      agentQueueContract: true,
      paRuntime: true,
      approvalThreadBinding: true,
      studioArtifactIdempotency: true,
      releaseControlPlane: false,
      runtimeStateStore: true,
    });
  });
});


describe('Netlify runtime-state schema contract', () => {
  it('reports missing runtime-state tables independently from core database readiness', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...readyTables, runtime_rate_limits: false }] })
      .mockResolvedValueOnce({ rows: [{ version: 5 }] });

    await expect(inspectDatabaseSchema(query)).resolves.toMatchObject({
      requiredTables: true,
      agentCheckpointer: true,
      runtimeStateStore: false,
    });
  });
});
