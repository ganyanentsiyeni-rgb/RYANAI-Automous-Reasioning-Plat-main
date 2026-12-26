import { randomUUID } from 'node:crypto';
import { appendRunEvidence } from '../../agent/engineeringEvidence.js';

type ContinuationRow = {
  id: string;
  human_gate_id: string;
  owner_user_id: string;
  agent_run_id: string;
  delegation_id: string;
  binding_hash: string;
  decision: string;
  status: string;
  attempt_count: number;
  lease_token: string;
};

type RawExecutor = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

type TransactionalDatabase = RawExecutor & {
  $transaction<T>(work: (tx: RawExecutor) => Promise<T>): Promise<T>;
};

export type ClaimedHumanGateContinuation = {
  id: string;
  humanGateId: string;
  ownerUserId: string;
  agentRunId: string;
  delegationId: string;
  bindingHash: string;
  decision: string;
  attemptCount: number;
  leaseToken: string;
};

export type HumanGateContinuationResult =
  | { status: 'completed' | 'closed' | 'failed' | 'retry_scheduled' | 'lease_lost' | 'idle'; continuationId?: string };

export class RetryableHumanGateContinuationError extends Error {
  constructor(message: string) { super(message); this.name = 'RetryableHumanGateContinuationError'; }
}

export type HumanGateContinuationWorkerOptions = {
  db: TransactionalDatabase;
  /** Re-load and validate the HumanGate, owner, originating run, delegation,
   * Comms approval ID, payload hash, expiry and destination from persisted rows.
   * This callback must reject stale/rejected bindings without invoking providers. */
  resumeApprovedAction: (
    continuation: ClaimedHumanGateContinuation,
    assertLease: () => Promise<boolean>,
  ) => Promise<'dispatched' | 'replayed' | 'uncertain' | 'blocked'>;
  leaseMs?: number;
  maxAttempts?: number;
  now?: () => Date;
};

const CLAIM_SQL = `
WITH candidate AS (
  SELECT id
    FROM public.pa_human_gate_continuations
   WHERE attempt_count < $2
     AND (
       (status = 'pending' AND available_at <= $3)
       OR (status = 'claimed' AND lease_expires_at <= $3)
     )
   ORDER BY available_at ASC, created_at ASC, id ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1
)
UPDATE public.pa_human_gate_continuations AS continuation
   SET status = 'claimed',
       lease_token = $1,
       lease_expires_at = $3 + ($4::int * INTERVAL '1 millisecond'),
       attempt_count = continuation.attempt_count + 1,
       updated_at = $3
  FROM candidate
 WHERE continuation.id = candidate.id
RETURNING continuation.id, continuation.human_gate_id, continuation.owner_user_id,
          continuation.agent_run_id, continuation.delegation_id, continuation.binding_hash,
          continuation.decision, continuation.status, continuation.attempt_count,
          continuation.lease_token
`;

const LEASE_EXISTS_SQL = `
SELECT 1
  FROM public.pa_human_gate_continuations
 WHERE id = $1 AND status = 'claimed' AND lease_token = $2
   AND lease_expires_at > GREATEST($3, clock_timestamp())
 LIMIT 1
`;

const COMPLETE_SQL = `
UPDATE public.pa_human_gate_continuations
   SET status = $3, completed_at = $4, lease_token = NULL,
       lease_expires_at = NULL, last_error = $5, updated_at = $4
 WHERE id = $1 AND status = 'claimed' AND lease_token = $2
   AND lease_expires_at > GREATEST($4, clock_timestamp())
`;

const RETRY_SQL = `
UPDATE public.pa_human_gate_continuations
   SET status = 'pending', available_at = $3, last_error = $4,
       lease_token = NULL, lease_expires_at = NULL, updated_at = $5
 WHERE id = $1 AND status = 'claimed' AND lease_token = $2
   AND lease_expires_at > GREATEST($5, clock_timestamp())
`;

function mapClaim(row: ContinuationRow): ClaimedHumanGateContinuation {
  return {
    id: row.id,
    humanGateId: row.human_gate_id,
    ownerUserId: row.owner_user_id,
    agentRunId: row.agent_run_id,
    delegationId: row.delegation_id,
    bindingHash: row.binding_hash,
    decision: row.decision,
    attemptCount: row.attempt_count,
    leaseToken: row.lease_token,
  };
}

export async function claimNextPaHumanGateContinuation(
  db: TransactionalDatabase,
  options: { leaseMs?: number; maxAttempts?: number; now?: () => Date } = {},
): Promise<ClaimedHumanGateContinuation | null> {
  const now = (options.now ?? (() => new Date()))();
  const token = randomUUID();
  const leaseMs = Math.max(5_000, Math.min(options.leaseMs ?? 60_000, 5 * 60_000));
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 8, 20));

  return db.$transaction(async (tx) => {
    // Close only pending or expired-lease rows. Return the exact rows changed so
    // terminal evidence is appended atomically and only once per successful close.
    const exhausted = await tx.$queryRawUnsafe<Array<{
      id: string;
      human_gate_id: string;
      agent_run_id: string;
      decision: string;
      attempt_count: number;
    }>>(
      `UPDATE public.pa_human_gate_continuations
          SET status = CASE WHEN decision = 'approve' THEN 'failed' ELSE 'closed' END,
              completed_at = $1, last_error = 'max_attempts_exhausted',
              lease_token = NULL, lease_expires_at = NULL, updated_at = $1
        WHERE attempt_count >= $2
          AND (status = 'pending' OR (status = 'claimed' AND lease_expires_at <= $1))
      RETURNING id, human_gate_id, agent_run_id, decision, attempt_count`,
      now, maxAttempts,
    );
    for (const row of exhausted) {
      await appendRunEvidence(tx as never, {
        runId: row.agent_run_id,
        // Approved rows end as failed (the constraint forbids closed); rejected rows remain closed.
        eventType: row.decision === 'approve'
          ? 'human_gate.continuation.failed'
          : 'human_gate.continuation.closed',
        payload: {
          continuationId: row.id,
          humanGateId: row.human_gate_id,
          decision: row.decision,
          attemptCount: row.attempt_count,
          reason: 'max_attempts_exhausted',
          occurredAt: now.toISOString(),
        },
      });
    }
    const rows = await tx.$queryRawUnsafe<ContinuationRow[]>(
      CLAIM_SQL, token, maxAttempts, now, leaseMs,
    );
    return rows[0] ? mapClaim(rows[0]) : null;
  });
}

export async function assertPaHumanGateContinuationLease(
  db: TransactionalDatabase,
  continuation: Pick<ClaimedHumanGateContinuation, 'id' | 'leaseToken'>,
  now = new Date(),
): Promise<boolean> {
  const rows = await db.$queryRawUnsafe<Array<{ '?column?': number }>>(
    LEASE_EXISTS_SQL, continuation.id, continuation.leaseToken, now,
  );
  return rows.length > 0;
}

async function finish(
  db: TransactionalDatabase,
  continuation: ClaimedHumanGateContinuation,
  status: 'completed' | 'closed' | 'failed',
  reason: string | null,
  now: Date,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const changed = await tx.$executeRawUnsafe(
      COMPLETE_SQL, continuation.id, continuation.leaseToken, status, now, reason,
    );
    if (changed !== 1) return false;
    await appendRunEvidence(tx as never, {
      runId: continuation.agentRunId,
      eventType: status === 'completed'
        ? 'human_gate.continuation.completed'
        : status === 'failed'
          ? 'human_gate.continuation.failed'
          : 'human_gate.continuation.closed',
      payload: {
        continuationId: continuation.id,
        humanGateId: continuation.humanGateId,
        decision: continuation.decision,
        attemptCount: continuation.attemptCount,
        ...(reason ? { reason } : {}),
        occurredAt: now.toISOString(),
      },
    });
    return true;
  });
}

async function retry(
  db: TransactionalDatabase,
  continuation: ClaimedHumanGateContinuation,
  error: unknown,
  now: Date,
): Promise<boolean> {
  const delay = Math.min(5 * 60_000, 1_000 * (2 ** Math.min(continuation.attemptCount - 1, 8)));
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
  return db.$transaction(async (tx) => {
    const availableAt = new Date(now.getTime() + delay);
    const changed = await tx.$executeRawUnsafe(
      RETRY_SQL, continuation.id, continuation.leaseToken,
      availableAt, message, now,
    );
    if (changed !== 1) return false;
    await appendRunEvidence(tx as never, {
      runId: continuation.agentRunId,
      eventType: 'human_gate.continuation.retry_scheduled',
      payload: {
        continuationId: continuation.id,
        humanGateId: continuation.humanGateId,
        attemptCount: continuation.attemptCount,
        availableAt: availableAt.toISOString(),
        reason: message,
        occurredAt: now.toISOString(),
      },
    });
    return true;
  });
}

/**
 * Processes at most one durable continuation. PostgreSQL NOTIFY should only
 * wake this function; startup/recovery callers must also invoke it by polling.
 * No provider SDK is called here: the injected resume function must use the
 * shared governed Comms dispatch service after revalidation.
 */
export async function processOnePaHumanGateContinuation(
  options: HumanGateContinuationWorkerOptions,
): Promise<HumanGateContinuationResult> {
  const now = options.now ?? (() => new Date());
  const continuation = await claimNextPaHumanGateContinuation(options.db, {
    leaseMs: options.leaseMs, maxAttempts: options.maxAttempts, now,
  });
  if (!continuation) return { status: 'idle' };

  const assertLease = () => assertPaHumanGateContinuationLease(
    options.db, continuation, now(),
  );

  if (continuation.decision !== 'approve') {
    const closed = await finish(options.db, continuation, 'closed', 'human_gate_rejected', now());
    return { status: closed ? 'closed' : 'lease_lost', continuationId: continuation.id };
  }

  try {
    if (!await assertLease()) return { status: 'lease_lost', continuationId: continuation.id };
    const outcome = await options.resumeApprovedAction(continuation, assertLease);
    if (outcome === 'blocked') {
      // Revalidation stopped the approved action before any provider call: a definite failure.
      const failed = await finish(options.db, continuation, 'failed', 'binding_revalidation_blocked', now());
      return { status: failed ? 'failed' : 'lease_lost', continuationId: continuation.id };
    }
    if (outcome === 'uncertain') {
      // The dispatch record retains its uncertain state for reconciliation. The
      // continuation itself is terminally completed so it cannot be retried and
      // resend a provider request whose acceptance may already have occurred.
      const completed = await finish(
        options.db, continuation, 'completed', 'provider_outcome_uncertain', now(),
      );
      return { status: completed ? 'completed' : 'lease_lost', continuationId: continuation.id };
    }
    const completed = await finish(options.db, continuation, 'completed', null, now());
    return { status: completed ? 'completed' : 'lease_lost', continuationId: continuation.id };
  } catch (error) {
    // Only explicitly classified failures known to precede provider I/O may retry.
    // Unknown exceptions may follow provider acceptance: fail closed to prevent duplicates.
    if (!await assertLease()) return { status: 'lease_lost', continuationId: continuation.id };
    if (!(error instanceof RetryableHumanGateContinuationError)) {
      // An unclassified exception may occur after the provider accepted the request.
      // Match the explicit uncertain outcome: complete the continuation to prevent
      // replay, while leaving the dispatch record uncertain for reconciliation.
      const completed = await finish(
        options.db, continuation, 'completed', 'provider_outcome_uncertain', now(),
      );
      return { status: completed ? 'completed' : 'lease_lost', continuationId: continuation.id };
    }
    const scheduled = await retry(options.db, continuation, error, now());
    return { status: scheduled ? 'retry_scheduled' : 'lease_lost', continuationId: continuation.id };
  }
}
