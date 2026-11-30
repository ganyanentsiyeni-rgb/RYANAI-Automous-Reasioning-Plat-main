export interface AgentRunLease {
  id: string;
  workerId: string;
  attempts: number;
}

/** A worker owns a run only while its worker ID, claim attempt and lease deadline still match. */
export function agentRunLeaseFilter(lease: AgentRunLease, now = new Date()) {
  return {
    id: lease.id,
    status: 'running' as const,
    workerId: lease.workerId,
    attempts: lease.attempts,
    leaseExpiresAt: { gt: now },
  };
}

/**
 * Renew a live lease atomically. The callback receives the ownership predicate,
 * heartbeat timestamp and new expiry; a zero-row update fences a stale worker.
 */
export function startAgentRunLeaseHeartbeat(
  lease: AgentRunLease,
  refresh: (
    where: ReturnType<typeof agentRunLeaseFilter>,
    heartbeatAt: Date,
    leaseExpiresAt: Date,
  ) => Promise<{ count: number }>,
  onError: (error: unknown) => void = () => undefined,
  intervalMs = 5_000,
  leaseMs = 30_000,
): () => void {
  let stopped = false;
  let inFlight = false;
  const timer = setInterval(async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    const heartbeatAt = new Date();
    try {
      const result = await refresh(
        agentRunLeaseFilter(lease, heartbeatAt),
        heartbeatAt,
        new Date(heartbeatAt.getTime() + leaseMs),
      );
      if (!stopped && result.count !== 1) {
        onError(new Error('Agent run lease ownership was lost; this worker must stop processing.'));
      }
    } catch (error) {
      if (!stopped) onError(error);
    } finally {
      inFlight = false;
    }
  }, Math.max(1_000, intervalMs));
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** Re-read the durable lease before a side-effect boundary; cancellation and stale ownership both fail closed. */
export async function assertAgentRunLeaseActive(
  lease: AgentRunLease,
  isActive: (where: ReturnType<typeof agentRunLeaseFilter> & { cancelRequestedAt: null; approvalStatus: 'approved' }) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('Agent run cancelled or worker lease lost.');
  }
  const active = await isActive({ ...agentRunLeaseFilter(lease), cancelRequestedAt: null, approvalStatus: 'approved' });
  if (!active || signal?.aborted) {
    throw signal?.reason instanceof Error ? signal.reason : new Error('Agent run cancelled or worker lease ownership was lost.');
  }
}
