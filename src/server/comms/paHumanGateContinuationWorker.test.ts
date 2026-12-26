import { beforeEach, describe, expect, it, vi } from 'vitest';

const evidence = vi.hoisted(() => ({ append: vi.fn() }));
vi.mock('../../agent/engineeringEvidence.js', () => ({ appendRunEvidence: evidence.append }));
import {
  assertPaHumanGateContinuationLease,
  claimNextPaHumanGateContinuation,
  processOnePaHumanGateContinuation,
  RetryableHumanGateContinuationError,
} from './paHumanGateContinuationWorker.js';

const row = {
  id: 'continuation-1',
  human_gate_id: 'gate-1',
  owner_user_id: 'owner-1',
  agent_run_id: 'run-1',
  delegation_id: 'delegation-1',
  binding_hash: 'a'.repeat(64),
  decision: 'approve',
  status: 'claimed',
  attempt_count: 1,
  lease_token: 'lease-1',
};

function database(options: {
  claimed?: typeof row | null;
  leaseValid?: boolean;
  executeCount?: number;
  exhaustedRows?: Array<{ id: string; human_gate_id: string; agent_run_id: string; decision: string; attempt_count: number }>;
} = {}) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('RETURNING id, human_gate_id, agent_run_id')) return options.exhaustedRows ?? [];
    if (sql.includes('RETURNING continuation.id')) return options.claimed === null ? [] : [options.claimed ?? row];
    if (sql.includes('SELECT 1')) return options.leaseValid === false ? [] : [{ '?column?': 1 }];
    return [];
  });
  const execute = vi.fn(async () => options.executeCount ?? 1);
  const tx = { $queryRawUnsafe: query, $executeRawUnsafe: execute };
  return {
    $queryRawUnsafe: query,
    $executeRawUnsafe: execute,
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    query,
    execute,
    tx,
  };
}

describe('PA HumanGate continuation lease worker', () => {
  beforeEach(() => evidence.append.mockClear());

  it('claims one row in a transaction with SKIP LOCKED and maps its owner/run binding', async () => {
    const db = database();
    const claimed = await claimNextPaHumanGateContinuation(db, { now: () => new Date('2026-12-18T10:00:00Z') });
    expect(claimed).toMatchObject({
      id: 'continuation-1', humanGateId: 'gate-1', ownerUserId: 'owner-1',
      agentRunId: 'run-1', delegationId: 'delegation-1', bindingHash: 'a'.repeat(64),
      decision: 'approve', leaseToken: 'lease-1',
    });
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('FOR UPDATE SKIP LOCKED'))).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });


  it('records terminal evidence for exhausted rows atomically during recovery', async () => {
    const exhaustedRow = {
      id: 'continuation-exhausted',
      human_gate_id: 'gate-exhausted',
      agent_run_id: 'run-exhausted',
      decision: 'approve',
      attempt_count: 8,
    };
    const db = database({ claimed: null, exhaustedRows: [exhaustedRow] });
    const result = await claimNextPaHumanGateContinuation(db, {
      maxAttempts: 8,
      now: () => new Date('2026-12-18T10:00:00Z'),
    });
    expect(result).toBeNull();
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining("last_error = 'max_attempts_exhausted'"),
      expect.any(Date), 8,
    );
    expect(evidence.append).toHaveBeenCalledWith(db.tx, expect.objectContaining({
      runId: 'run-exhausted',
      eventType: 'human_gate.continuation.failed',
      payload: expect.objectContaining({
        continuationId: 'continuation-exhausted',
        humanGateId: 'gate-exhausted',
        attemptCount: 8,
        reason: 'max_attempts_exhausted',
      }),
    }));
  });

  it('does not resume a rejected continuation and closes it under the lease token', async () => {
    const rejected = { ...row, decision: 'reject' };
    const db = database({ claimed: rejected });
    const resume = vi.fn();
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('closed');
    expect(resume).not.toHaveBeenCalled();
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("SET status = $3"), 'continuation-1', 'lease-1',
      'closed', expect.any(Date), 'human_gate_rejected',
    );
    expect(evidence.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1', eventType: 'human_gate.continuation.closed',
      payload: expect.objectContaining({ continuationId: 'continuation-1', reason: 'human_gate_rejected' }),
    }));
  });

  it('requires a live lease before invoking the governed resume callback', async () => {
    const db = database({ leaseValid: false });
    const resume = vi.fn();
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('lease_lost');
    expect(resume).not.toHaveBeenCalled();
    expect(evidence.append).not.toHaveBeenCalled();
  });

  it('marks an approved continuation complete only after the resume callback succeeds', async () => {
    const db = database();
    const resume = vi.fn(async (_continuation, assertLease) => {
      expect(await assertLease()).toBe(true);
      return 'dispatched' as const;
    });
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('completed');
    expect(resume).toHaveBeenCalledTimes(1);
    expect(evidence.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1', eventType: 'human_gate.continuation.completed',
      payload: expect.objectContaining({ continuationId: 'continuation-1' }),
    }));
  });

  it('completes an uncertain provider outcome without retrying or resending', async () => {
    const db = database();
    const resume = vi.fn(async () => 'uncertain' as const);
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('completed');
    expect(db.execute.mock.calls.some(([, , , status, , reason]) =>
      status === 'completed' && reason === 'provider_outcome_uncertain')).toBe(true);
    expect(db.execute.mock.calls.some(([sql]) =>
      String(sql).includes("SET status = 'pending'"))).toBe(false);
    expect(evidence.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1',
      eventType: 'human_gate.continuation.completed',
      payload: expect.objectContaining({ reason: 'provider_outcome_uncertain' }),
    }));
  });

  it('marks an approved continuation failed, not closed, when revalidation blocks it before provider I/O', async () => {
    // pa_human_gate_continuations_decision_status forbids status = 'closed' for approve rows.
    const db = database();
    const resume = vi.fn(async () => 'blocked' as const);
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('failed');
    // $executeRawUnsafe(COMPLETE_SQL, id, leaseToken, status, now, reason): status is the third argument.
    expect(db.execute.mock.calls.some(([, , , status, , reason]) => status === 'failed' && reason === 'binding_revalidation_blocked')).toBe(true);
    expect(db.execute.mock.calls.some(([, , , status]) => status === 'closed')).toBe(false);
  });

  it('uses lease-token compare-and-set so a stale worker cannot complete', async () => {
    const db = database({ executeCount: 0 });
    const result = await processOnePaHumanGateContinuation({
      db,
      resumeApprovedAction: vi.fn(async () => 'replayed' as const),
    });
    expect(result.status).toBe('lease_lost');
  });

  it('retries only an explicitly classified pre-dispatch error with bounded backoff', async () => {
    const db = database();
    const resume = vi.fn(async () => { throw new RetryableHumanGateContinuationError('temporary database outage before provider I/O'); });
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('retry_scheduled');
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("SET status = 'pending'"))).toBe(true);
    expect(evidence.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1', eventType: 'human_gate.continuation.retry_scheduled',
      payload: expect.objectContaining({ continuationId: 'continuation-1' }),
    }));
  });

  it('fails closed on an unclassified exception because provider acceptance may be uncertain', async () => {
    const db = database();
    const resume = vi.fn(async () => { throw new Error('unknown provider transport outcome'); });
    const result = await processOnePaHumanGateContinuation({ db, resumeApprovedAction: resume });
    expect(result.status).toBe('completed');
    // Unclassified exceptions may follow provider acceptance; keep dispatch uncertain and prevent replay.
    expect(db.execute.mock.calls.some(([, , , status, , reason]) =>
      status === 'completed' && reason === 'provider_outcome_uncertain')).toBe(true);
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("SET status = 'pending'"))).toBe(false);
  });


  it('uses PostgreSQL wall-clock time when fencing lease checks after row-lock waits', async () => {
    const completedDb = database();
    await processOnePaHumanGateContinuation({
      db: completedDb,
      resumeApprovedAction: vi.fn(async () => 'dispatched' as const),
      now: () => new Date('2026-12-18T10:00:00Z'),
    });
    const completeSql = String(completedDb.execute.mock.calls.find(([sql]) =>
      String(sql).includes('SET status = $3'))?.[0] ?? '');
    expect(completeSql).toContain('GREATEST($4, clock_timestamp())');

    const retryDb = database();
    await processOnePaHumanGateContinuation({
      db: retryDb,
      resumeApprovedAction: vi.fn(async () => {
        throw new RetryableHumanGateContinuationError('known pre-dispatch failure');
      }),
      now: () => new Date('2026-12-18T10:00:00Z'),
    });
    const retrySql = String(retryDb.execute.mock.calls.find(([sql]) =>
      String(sql).includes("SET status = 'pending'"))?.[0] ?? '');
    expect(retrySql).toContain('GREATEST($5, clock_timestamp())');
  });

  it('checks the lease by continuation ID, claimed state, token and expiry', async () => {
    const db = database();
    expect(await assertPaHumanGateContinuationLease(db, {
      id: 'continuation-1', leaseToken: 'lease-1',
    }, new Date('2026-12-18T10:00:00Z'))).toBe(true);
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining("status = 'claimed'"),
      'continuation-1', 'lease-1', expect.any(Date),
    );
  });
});
