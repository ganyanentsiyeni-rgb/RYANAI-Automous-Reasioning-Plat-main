export interface DatabaseSchemaStatus {
  communications: boolean;
  requiredTables: boolean;
  agentCheckpointer: boolean;
  agentQueueContract: boolean;
  paRuntime: boolean;
  approvalThreadBinding: boolean;
  studioArtifactIdempotency: boolean;
  releaseControlPlane: boolean;
  runtimeStateStore: boolean;
}

export interface DatabaseSchemaQueryResult {
  rows: Array<Record<string, unknown>>;
}

export type DatabaseSchemaQuery = (
  sql: string,
) => Promise<DatabaseSchemaQueryResult>;

/**
 * Read-only schema verification for the API startup path.
 * All DDL belongs in versioned Prisma migrations, never in this function.
 * PA/queue schema is reported separately so an incomplete feature contract
 * degrades readiness and disables workers without preventing API liveness.
 */
export async function inspectDatabaseSchema(
  query: DatabaseSchemaQuery,
): Promise<DatabaseSchemaStatus> {
  const tables = await query(`
    SELECT
      to_regclass('public.users') IS NOT NULL AS users,
      to_regclass('public.agent_runs') IS NOT NULL AS agent_runs,
      to_regclass('public.agent_handoffs') IS NOT NULL AS agent_handoffs,
      to_regclass('public.agent_brain_health') IS NOT NULL AS agent_brain_health,
      to_regclass('public.agent_run_evidence') IS NOT NULL AS agent_run_evidence,
      to_regclass('public.coding_tasks') IS NOT NULL AS coding_tasks,
      to_regclass('public.communication_conversations') IS NOT NULL AS communication_conversations,
      to_regclass('public.communication_messages') IS NOT NULL AS communication_messages,
      to_regclass('public.pa_delegations') IS NOT NULL AS pa_delegations,
      to_regclass('public.pa_identity_nonces') IS NOT NULL AS pa_identity_nonces,
      to_regclass('public.pa_execution_receipts') IS NOT NULL AS pa_execution_receipts,
      to_regclass('public.checkpoints') IS NOT NULL AS checkpoints,
      to_regclass('public.checkpoint_blobs') IS NOT NULL AS checkpoint_blobs,
      to_regclass('public.checkpoint_writes') IS NOT NULL AS checkpoint_writes,
      to_regclass('public.checkpoint_migrations') IS NOT NULL AS checkpoint_migrations,
      to_regclass('public.runtime_state') IS NOT NULL AS runtime_state,
      to_regclass('public.runtime_rate_limits') IS NOT NULL AS runtime_rate_limits,
      EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'checkpoint_writes'
          AND column_name = 'task_path'
      ) AS checkpoint_task_path,
      (
        SELECT COUNT(*) = 32
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'agent_runs'
          AND column_name IN (
            'id', 'user_id', 'objective', 'requested_model', 'trace_context',
            'execution_scope', 'approval_status', 'plan_snapshot', 'plan_hash',
            'base_commit_sha', 'proposed_diff_hash', 'approved_plan_hash',
            'approved_commit_sha', 'approved_diff_hash', 'approved_by',
            'approved_at', 'steering_notes', 'cancel_requested_at', 'status',
            'result', 'error', 'attempts', 'max_attempts', 'worker_id',
            'locked_at', 'lease_expires_at', 'heartbeat_at', 'next_attempt_at',
            'created_at', 'updated_at', 'completed_at', 'queue_type'
          )
      ) AS agent_runs_contract,
      (
        SELECT column_default IN ('''pending''::text', '''pending''')
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'agent_runs'
          AND column_name = 'approval_status'
          AND is_nullable = 'NO'
      ) AS agent_runs_pending_approval_default,
      (
        EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'pa_delegations'
            AND column_name = 'comms_run_id'
            AND data_type = 'text'
            AND is_nullable = 'YES'
        )
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.pg_index i
          JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
          JOIN pg_catalog.pg_attribute a
            ON a.attrelid = t.oid
            AND a.attnum = ANY(i.indkey)
          WHERE n.nspname = 'public'
            AND t.relname = 'pa_delegations'
            AND i.indisunique
            AND i.indisvalid
            AND i.indnatts = 1
            AND a.attname = 'comms_run_id'
        )
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.pg_constraint c
          JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'public'
            AND t.relname = 'pa_delegations'
            AND c.contype = 'f'
            AND c.confrelid = to_regclass('public.agent_runs')
            AND c.confdeltype = 'n'
            AND c.confupdtype = 'c'
            AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE 'FOREIGN KEY (comms_run_id)%'
        )
      ) AS pa_comms_run_contract,
      (
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'pending_actions'
            AND column_name = 'thread_id' AND data_type = 'text' AND is_nullable = 'NO'
        )
        AND EXISTS (
          SELECT 1 FROM pg_catalog.pg_indexes
          WHERE schemaname = 'public' AND tablename = 'pending_actions'
            AND indexname = 'pending_actions_thread_lookup_idx'
        )
      ) AS approval_thread_binding_contract,
      (
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'studio_artifacts'
            AND column_name = 'idempotency_key' AND character_maximum_length = 240
        )
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.pg_index i
          JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
          JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey)
          WHERE n.nspname = 'public' AND t.relname = 'studio_artifacts'
            AND i.indisunique AND i.indisvalid AND i.indnatts = 1
            AND a.attname = 'idempotency_key'
        )
      ) AS studio_artifact_idempotency_contract,
      (
        to_regclass('public.release_manifests') IS NOT NULL
        AND to_regclass('public.release_evidence') IS NOT NULL
        AND to_regclass('public.release_approvals') IS NOT NULL
      ) AS release_control_plane_contract
  `);

  const row = tables.rows[0];
  if (!row) {
    throw new Error('Database schema inspection returned no result.');
  }

  const requiredTables = [
    'users',
    'agent_runs',
    'agent_handoffs',
    'agent_brain_health',
    'agent_run_evidence',
    'coding_tasks',
    'communication_conversations',
    'communication_messages',
    'checkpoints',
    'checkpoint_blobs',
    'checkpoint_writes',
    'checkpoint_migrations',
  ].every((table) => row[table] === true);

  const runtimeStateStore = row.runtime_state === true && row.runtime_rate_limits === true;

  const communications =
    row.communication_conversations === true &&
    row.communication_messages === true;

  const featureContracts = {
    approvalThreadBinding: row.approval_thread_binding_contract === true,
    studioArtifactIdempotency: row.studio_artifact_idempotency_contract === true,
    releaseControlPlane: row.release_control_plane_contract === true,
  };

  const agentRunsContract = row.agent_runs_contract === true;
  const agentQueueContract =
    agentRunsContract &&
    row.agent_runs_pending_approval_default === true;
  const paRuntime =
    row.pa_delegations === true &&
    row.pa_identity_nonces === true &&
    row.pa_execution_receipts === true &&
    row.pa_comms_run_contract === true;

  if (!requiredTables || !agentRunsContract) {
    return {
      communications,
      requiredTables: false,
      agentCheckpointer: false,
      agentQueueContract,
      paRuntime,
      ...featureContracts,
      runtimeStateStore,
    };
  }

  const checkpointTablesPresent =
    row.checkpoints === true &&
    row.checkpoint_blobs === true &&
    row.checkpoint_writes === true &&
    row.checkpoint_migrations === true &&
    row.checkpoint_task_path === true;

  if (!checkpointTablesPresent) {
    return {
      communications,
      requiredTables,
      agentCheckpointer: false,
      agentQueueContract,
      paRuntime,
      ...featureContracts,
      runtimeStateStore,
    };
  }

  const migration = await query(
    'SELECT MAX(v) AS version FROM public.checkpoint_migrations',
  );
  const version = Number(migration.rows[0]?.version ?? -1);

  return {
    communications,
    requiredTables,
    // @langchain/langgraph-checkpoint-postgres 1.1.2 has six ordered
    // migrations (0..5); v=5 adds checkpoint_writes.task_path.
    agentCheckpointer: Number.isInteger(version) && version >= 5,
    agentQueueContract,
    paRuntime,
    ...featureContracts,
    runtimeStateStore,
  };
}
