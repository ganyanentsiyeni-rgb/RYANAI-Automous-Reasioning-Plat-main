#!/usr/bin/env node
/**
 * Read-only Prisma migration readiness audit.
 * Never applies migrations, alters schema, prints DATABASE_URL, or reads row data.
 */
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function compareMigrationState(localNames, appliedRows) {
  const applied = new Set(appliedRows.filter((row) => row.finished_at && !row.rolled_back_at).map((row) => row.migration_name));
  const local = [...localNames].filter((name) => /^\d{14}_[a-z0-9_]+$/.test(name)).sort();
  return { local, applied: [...applied].sort(), pending: local.filter((name) => !applied.has(name)), databaseOnly: [...applied].filter((name) => !local.includes(name)).sort() };
}

export function assessMissingMigrationLedger(localMigrations) {
  return {
    status: 'missing',
    ledgerPresent: false,
    local: [...localMigrations.map((item) => item.name)].sort(),
    applied: null,
    pending: null,
    databaseOnly: null,
    checksumMismatches: null,
    unresolved: null,
    rolledBack: null,
    duplicateCompleted: null,
    note: 'Applied migration history is unknown because public._prisma_migrations is absent.',
  };
}

export function assessMigrationLedger(localMigrations, ledgerRows) {
  const localByName = new Map(localMigrations.map((item) => [item.name, item.checksum]));
  const completedRows = ledgerRows.filter((row) => row.finished_at && !row.rolled_back_at);
  const appliedNames = [...new Set(completedRows.map((row) => row.migration_name))].sort();
  const localNames = [...localByName.keys()].sort();
  const completedCounts = new Map();
  for (const row of completedRows) completedCounts.set(row.migration_name, (completedCounts.get(row.migration_name) ?? 0) + 1);
  const checksumMismatches = completedRows
    .filter((row) => localByName.has(row.migration_name) && row.checksum !== localByName.get(row.migration_name))
    .map((row) => ({ migration: row.migration_name, localChecksum: localByName.get(row.migration_name), databaseChecksum: row.checksum }));
  const unresolved = ledgerRows
    .filter((row) => !row.finished_at && !row.rolled_back_at)
    .map((row) => ({ migration: row.migration_name, startedAt: row.started_at, hasErrorLog: Boolean(row.logs), appliedStepsCount: row.applied_steps_count }));
  const rolledBack = ledgerRows
    .filter((row) => row.rolled_back_at)
    .map((row) => ({ migration: row.migration_name, rolledBackAt: row.rolled_back_at, startedAt: row.started_at }));
  const duplicateCompleted = [...completedCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([migration, count]) => ({ migration, completedRecords: count }));
  const appliedSet = new Set(appliedNames);
  return {
    local: localNames,
    localChecksums: Object.fromEntries([...localByName.entries()].sort(([a], [b]) => a.localeCompare(b))),
    applied: appliedNames,
    pending: localNames.filter((name) => !appliedSet.has(name)),
    databaseOnly: appliedNames.filter((name) => !localByName.has(name)),
    checksumMismatches,
    unresolved,
    rolledBack,
    duplicateCompleted,
  };
}

export function assessSchema({ columns, tables, indexes, extensions, memoryColumns, cacheColumns, sharedColumns = new Set(), tableColumns = new Set(), operationalConstraints = new Map(), operationalColumnRows = [], agentRunApprovalDefault = null, agentRunRlsEnabled = null, agentRunPolicyCount = null, eventAttemptColumns = null, eventAttemptConstraints = [], eventAttemptIndexes = [], eventAttemptRlsEnabled = null, checkpointWritePrimaryKeyColumns = null }) {
  const requiredColumns = ["id","user_id","objective","requested_model","trace_context","execution_scope","approval_status","plan_snapshot","plan_hash","base_commit_sha","proposed_diff_hash","approved_plan_hash","approved_commit_sha","approved_diff_hash","approved_by","approved_at","steering_notes","cancel_requested_at","status","result","error","attempts","max_attempts","worker_id","locked_at","lease_expires_at","heartbeat_at","next_attempt_at","created_at","updated_at","completed_at","queue_type"];
  const requiredTables = ['agent_runs', 'agent_handoffs', 'agent_brain_health', 'agent_run_evidence', 'jarvis_audit_events', 'coding_tasks', 'profiles', 'conversations', 'messages', 'memory_entries', 'rooms', 'room_members', 'room_messages', 'pa_delegations', 'pending_actions', 'studio_artifacts', 'release_manifests', 'release_evidence', 'release_approvals'];
  const requiredSharedColumns = ['profiles.id', 'profiles.email', 'profiles.full_name', 'profiles.avatar_url', 'profiles.created_at', 'profiles.updated_at', 'conversations.id', 'conversations.user_id', 'conversations.title', 'conversations.model', 'conversations.created_at', 'conversations.updated_at', 'messages.id', 'messages.conversation_id', 'messages.role', 'messages.content', 'messages.model', 'messages.steps', 'messages.created_at', 'messages.metadata', 'memory_entries.id', 'memory_entries.user_id', 'memory_entries.key', 'memory_entries.value', 'memory_entries.category', 'memory_entries.created_at', 'rooms.id', 'rooms.name', 'rooms.created_by', 'rooms.created_at', 'room_members.room_id', 'room_members.user_id', 'room_members.joined_at', 'room_messages.id', 'room_messages.room_id', 'room_messages.sender_id', 'room_messages.body', 'room_messages.created_at'];
  const missingSharedColumns = requiredSharedColumns.filter((name) => !sharedColumns.has(name));
  const requiredOperationalColumns = ['pa_delegations.comms_run_id', 'pending_actions.thread_id', 'studio_artifacts.idempotency_key'];
  const missingOperationalColumns = requiredOperationalColumns.filter((name) => !tableColumns.has(name));
  const operationalColumnByName = new Map(operationalColumnRows.map((row) => [row.table_name + '.' + row.column_name, row]));
  const expectedOperationalColumns = {
    'pa_delegations.comms_run_id': { data_type: 'text', is_nullable: 'YES' },
    'pending_actions.thread_id': { data_type: 'text', is_nullable: 'NO' },
    'studio_artifacts.idempotency_key': { data_type: 'character varying', is_nullable: 'YES', character_maximum_length: 240 },
  };
  const mismatchedOperationalColumns = Object.entries(expectedOperationalColumns)
    .filter(([name, expected]) => {
      const actual = operationalColumnByName.get(name);
      return actual && Object.entries(expected).some(([key, value]) => actual[key] !== value);
    })
    .map(([name, expected]) => ({ name, expected, actual: operationalColumnByName.get(name) }));
  const requiredOperationalIndexes = ['pending_actions_thread_lookup_idx', 'studio_artifacts_idempotency_key_key', 'pa_delegations_comms_run_id_key'];
  const missingOperationalIndexes = requiredOperationalIndexes.filter((name) => !indexes.has(name));
  const requiredOperationalConstraints = ['pa_delegations_comms_run_id_fkey'];
  const commsRunForeignKey = operationalConstraints.get('pa_delegations_comms_run_id_fkey') ?? '';
  const commsRunForeignKeyMatches = /foreign key \\(comms_run_id\\) references (?:public\\.)?agent_runs\\(id\\)/i.test(commsRunForeignKey)
    && /on delete set null/i.test(commsRunForeignKey)
    && /on update cascade/i.test(commsRunForeignKey);
  const missingOperationalConstraints = requiredOperationalConstraints.filter((name) =>
    !operationalConstraints.has(name) || (name === 'pa_delegations_comms_run_id_fkey' && !commsRunForeignKeyMatches),
  );
  const normalizedApprovalDefault = String(agentRunApprovalDefault ?? '').trim().replace(/::(?:text|character varying)$/i, '').replace(/^'(.*)'$/, '$1');
  const agentRun = {
    approvalDefault: agentRunApprovalDefault,
    approvalDefaultMatches: normalizedApprovalDefault === 'pending',
    rlsEnabled: agentRunRlsEnabled === true,
    rlsEnabledExpected: true,
    policyCount: Number.isInteger(agentRunPolicyCount) ? agentRunPolicyCount : null,
  };
  const requiredVector = ['reasoning_cache', 'agent_memory'];
  const missingColumns = requiredColumns.filter((name) => !columns.has(name));
  const missingTables = requiredTables.filter((name) => !tables.has(name));
  const missingVectorTables = requiredVector.filter((name) => !tables.has(name));
  const requiredMemoryColumns = ['session_id', 'role', 'content', 'timestamp'];
  const requiredCacheColumns = ['id', 'prompt', 'response', 'embedding', 'created_at'];
  const missingMemoryColumns = requiredMemoryColumns.filter((name) => !memoryColumns.has(name));
  const missingCacheColumns = requiredCacheColumns.filter((name) => !cacheColumns.has(name));
  const requiredIndexes = ['idx_reasoning_embedding', 'idx_agent_session', 'coding_tasks_status_next_attempt_idx', 'coding_tasks_status_lease_expiry_idx', 'coding_tasks_user_created_idx', 'coding_tasks_workbench_run_idx', 'agent_runs_queue_type_status_created_idx'];
  const missingIndexes = requiredIndexes.filter((name) => !indexes.has(name));
  const requiredAgentRunIndexes = ['agent_runs_user_id_created_at_idx', 'agent_runs_status_created_at_idx', 'agent_runs_status_locked_at_idx', 'agent_runs_status_next_attempt_at_idx', 'agent_runs_queue_type_status_created_idx', 'agent_runs_status_next_attempt_lease_idx', 'agent_runs_worker_lease_idx', 'agent_runs_approval_status_created_idx'];
  const missingAgentRunIndexes = requiredAgentRunIndexes.filter((name) => !indexes.has(name));
  const expectedAttemptTypes = { id: 'uuid', event_inbox_id: 'uuid', attempt: 'integer', worker_id: 'character varying(128)', status: 'character varying(24)', error: 'text', started_at: 'timestamp with time zone', finished_at: 'timestamp with time zone' };
  const missingAttemptColumns = eventAttemptColumns === null ? [] : Object.keys(expectedAttemptTypes).filter((name) => !eventAttemptColumns.some((column) => column.column_name === name));
  const mismatchedAttemptColumns = eventAttemptColumns === null ? [] : eventAttemptColumns.filter((column) => expectedAttemptTypes[column.column_name] && column.formatted_type !== expectedAttemptTypes[column.column_name]).map((column) => ({ column: column.column_name, expected: expectedAttemptTypes[column.column_name], actual: column.formatted_type }));
  const normalizeDefinition = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/\bpublic\./g, '').trim();
  const constraintByName = new Map(eventAttemptConstraints.map((item) => [item.conname, normalizeDefinition(item.definition)]));
  const expectedAttemptConstraints = {
    intelligence_event_attempts_event_inbox_id_fkey: 'foreign key (event_inbox_id) references intelligence_event_inbox(id) on delete cascade on update cascade',
    intelligence_event_attempt_event_attempt_key: 'unique (event_inbox_id, attempt)',
    intelligence_event_attempts_attempt_check: 'check (attempt > 0)',
    intelligence_event_attempts_status_check: 'check (status in started,succeeded,retry,dead_letter,lease_expired)',
  };
  const missingAttemptConstraints = Object.keys(expectedAttemptConstraints).filter((name) => !constraintByName.has(name));
  const constraintMatches = (name, actual, expected) => {
    if (name === 'intelligence_event_attempts_attempt_check') {
      return /check/.test(actual) && /\battempt\b/.test(actual) && />\s*0\b/.test(actual);
    }
    if (name === 'intelligence_event_attempts_status_check') {
      const allowed = ['started', 'succeeded', 'retry', 'dead_letter', 'lease_expired'];
      const values = [...actual.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
      return /\bstatus\b/.test(actual) && (actual.includes('= any') || /\bin\s*\(/.test(actual))
        && values.length === allowed.length && values.every((value, index) => value === [...allowed].sort()[index]);
    }
    if (name === 'intelligence_event_attempts_event_inbox_id_fkey') {
      return actual.includes('foreign key (event_inbox_id) references intelligence_event_inbox(id)')
        && /on delete cascade/.test(actual)
        && /on update cascade/.test(actual);
    }
    return actual.includes(normalizeDefinition(expected));
  };
  const mismatchedAttemptConstraints = Object.entries(expectedAttemptConstraints).filter(([name, expected]) => constraintByName.has(name) && !constraintMatches(name, constraintByName.get(name), expected)).map(([name, expected]) => ({ name, expected, actual: constraintByName.get(name) }));
  const indexByName = new Map(eventAttemptIndexes.map((item) => [item.indexname, normalizeDefinition(item.indexdef)]));
  const expectedAttemptIndexes = {
    intelligence_event_attempt_event_started_idx: '(event_inbox_id, started_at desc)',
    intelligence_event_attempt_status_started_idx: '(status, started_at desc)',
  };
  const missingAttemptIndexes = Object.keys(expectedAttemptIndexes).filter((name) => !indexByName.has(name));
  const mismatchedAttemptIndexes = Object.entries(expectedAttemptIndexes).filter(([name, expected]) => indexByName.has(name) && !indexByName.get(name).includes(normalizeDefinition(expected))).map(([name, expected]) => ({ name, expected, actual: indexByName.get(name) }));
  const expectedCheckpointWritePrimaryKey = ['thread_id', 'checkpoint_ns', 'checkpoint_id', 'task_id', 'idx', 'channel'];
  const checkpointWrites = {
    tablePresent: tables.has('checkpoint_writes'),
    primaryKeyPresent: Array.isArray(checkpointWritePrimaryKeyColumns),
    expectedPrimaryKeyColumns: expectedCheckpointWritePrimaryKey,
    actualPrimaryKeyColumns: Array.isArray(checkpointWritePrimaryKeyColumns) ? checkpointWritePrimaryKeyColumns : null,
    primaryKeyMatches: Array.isArray(checkpointWritePrimaryKeyColumns)
      && checkpointWritePrimaryKeyColumns.length === expectedCheckpointWritePrimaryKey.length
      && checkpointWritePrimaryKeyColumns.every((column, index) => column === expectedCheckpointWritePrimaryKey[index]),
  };
  const eventAttempts = {
    tablePresent: tables.has('intelligence_event_attempts'),
    missingColumns: missingAttemptColumns,
    mismatchedColumns: mismatchedAttemptColumns,
    missingConstraints: missingAttemptConstraints,
    mismatchedConstraints: mismatchedAttemptConstraints,
    missingIndexes: missingAttemptIndexes,
    mismatchedIndexes: mismatchedAttemptIndexes,
    rlsEnabled: eventAttemptRlsEnabled,
    rlsEnabledExpected: true,
  };
  return {
    missingColumns, missingTables, missingSharedColumns, missingOperationalColumns, mismatchedOperationalColumns, missingOperationalIndexes, missingOperationalConstraints, commsRunForeignKeyMatches, missingAgentRunIndexes, agentRun,
    vector: { extensionPresent: extensions.has('vector'), missingTables: missingVectorTables, missingMemoryColumns, missingCacheColumns, missingIndexes, indexPresent: missingIndexes.length === 0 },
    eventAttempts,
    checkpointWrites,
  };
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error('BLOCKED: DATABASE_URL is required (value is never printed).'); process.exitCode = 2; return; }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const migrationRoot = resolve(root, 'prisma/migrations');
  const entries = await readdir(migrationRoot, { withFileTypes: true });
  const migrationEntries = entries.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  const localMigrations = await Promise.all(migrationEntries.map(async (entry) => {
    const sql = await readFile(resolve(migrationRoot, entry.name, 'migration.sql'));
    return { name: entry.name, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 8000,
    // Defense in depth: every statement in this audit must remain read-only.
    options: '-c default_transaction_read_only=on',
  });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN READ ONLY');
    const ledgerPresence = await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present");
    const ledgerPresent = ledgerPresence.rows[0]?.present === true;
    let state;
    if (ledgerPresent) {
      const migrationResult = await client.query('SELECT migration_name, checksum, started_at, finished_at, rolled_back_at, logs, applied_steps_count FROM public._prisma_migrations ORDER BY migration_name, started_at');
      state = { status: 'available', ledgerPresent: true, ...assessMigrationLedger(localMigrations, migrationResult.rows) };
    } else {
      state = assessMissingMigrationLedger(localMigrations);
    }
    const [columnResult, tableResult, indexResult, extensionResult, memoryColumnResult, cacheColumnResult, sharedColumnResult, tableColumnResult, operationalConstraintResult, agentRunDefaultResult, agentRunRlsResult, attemptColumnResult, attemptConstraintResult, attemptIndexResult, attemptRlsResult, checkpointWritePrimaryKeyResult] = await Promise.all([
      client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_runs'"),
      client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"),
      client.query("SELECT indexname FROM pg_indexes WHERE schemaname='public'"),
      client.query("SELECT extname FROM pg_extension WHERE extname='vector'"),
      client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_memory'"),
      client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='reasoning_cache'"),
      client.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('profiles','conversations','messages','memory_entries','rooms','room_members','room_messages')"),
      client.query("SELECT table_name, column_name, data_type, is_nullable, character_maximum_length FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('pa_delegations','pending_actions','studio_artifacts')"),
      client.query("SELECT conname, pg_get_constraintdef(oid, true) AS definition FROM pg_constraint WHERE conrelid=to_regclass('public.pa_delegations')"),
      client.query("SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_runs' AND column_name='approval_status'"),
      client.query("SELECT c.relrowsecurity, (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname='public' AND p.tablename='agent_runs') AS policy_count FROM pg_class c WHERE c.oid=to_regclass('public.agent_runs')"),
      client.query("SELECT a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS formatted_type FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='intelligence_event_attempts' AND a.attnum > 0 AND NOT a.attisdropped"),
      client.query("SELECT conname, pg_get_constraintdef(oid, true) AS definition FROM pg_constraint WHERE conrelid=to_regclass('public.intelligence_event_attempts')"),
      client.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='intelligence_event_attempts'"),
      client.query("SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.intelligence_event_attempts')"),
      client.query("SELECT array_agg(a.attname::text ORDER BY key_column.ordinality) AS columns FROM pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS key_column(attnum, ordinality) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=key_column.attnum WHERE c.conrelid=to_regclass('public.checkpoint_writes') AND c.contype='p' GROUP BY c.oid"),
    ]);
    const schema = assessSchema({
      columns: new Set(columnResult.rows.map((row) => row.column_name)),
      tables: new Set(tableResult.rows.map((row) => row.table_name)),
      indexes: new Set(indexResult.rows.map((row) => row.indexname)),
      extensions: new Set(extensionResult.rows.map((row) => row.extname)),
      memoryColumns: new Set(memoryColumnResult.rows.map((row) => row.column_name)),
      cacheColumns: new Set(cacheColumnResult.rows.map((row) => row.column_name)),
      sharedColumns: new Set(sharedColumnResult.rows.map((row) => row.table_name + '.' + row.column_name)),
      tableColumns: new Set(tableColumnResult.rows.map((row) => row.table_name + '.' + row.column_name)),
      operationalConstraints: new Map(operationalConstraintResult.rows.map((row) => [row.conname, row.definition])),
      operationalColumnRows: tableColumnResult.rows, 
      agentRunApprovalDefault: agentRunDefaultResult.rows[0]?.column_default ?? null,
      agentRunRlsEnabled: agentRunRlsResult.rows[0]?.relrowsecurity ?? false,
      agentRunPolicyCount: agentRunRlsResult.rows[0]?.policy_count ?? null,
      eventAttemptColumns: attemptColumnResult.rows,
      eventAttemptConstraints: attemptConstraintResult.rows,
      eventAttemptIndexes: attemptIndexResult.rows,
      eventAttemptRlsEnabled: attemptRlsResult.rows[0]?.relrowsecurity ?? false,
      checkpointWritePrimaryKeyColumns: checkpointWritePrimaryKeyResult.rows[0]?.columns ?? null,
    });
    await client.query('COMMIT');
    console.log(JSON.stringify({ mode: 'read-only', migrationState: state, schema, remediation: 'Review each pending migration against live schema before applying. This command never applies DDL.' }, null, 2));
    if (!state.ledgerPresent || (state.pending?.length ?? 0) || (state.databaseOnly?.length ?? 0) || (state.checksumMismatches?.length ?? 0) || (state.unresolved?.length ?? 0) || (state.duplicateCompleted?.length ?? 0) || schema.missingColumns.length || schema.missingTables.length || schema.missingSharedColumns.length || schema.missingOperationalColumns.length || schema.mismatchedOperationalColumns.length || schema.missingOperationalIndexes.length || schema.missingOperationalConstraints.length || !schema.commsRunForeignKeyMatches || schema.agentRun.approvalDefaultMatches !== true || schema.agentRun.rlsEnabled !== true || schema.missingAgentRunIndexes.length || !schema.vector.extensionPresent || schema.vector.missingTables.length || schema.vector.missingMemoryColumns.length || schema.vector.missingCacheColumns.length || schema.vector.missingIndexes.length || !schema.eventAttempts.tablePresent || schema.eventAttempts.missingColumns.length || schema.eventAttempts.mismatchedColumns.length || schema.eventAttempts.missingConstraints.length || schema.eventAttempts.mismatchedConstraints.length || schema.eventAttempts.missingIndexes.length || schema.eventAttempts.mismatchedIndexes.length || schema.eventAttempts.rlsEnabled !== true || !schema.checkpointWrites.primaryKeyMatches) process.exitCode = 1;
  } catch {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('BLOCKED: migration metadata/schema audit failed. Check database connectivity and permissions; connection details were suppressed.');
    process.exitCode = 2;
  } finally {
    client?.release();
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => { console.error('BLOCKED: migration audit could not complete; error details suppressed.'); process.exitCode = 2; });
