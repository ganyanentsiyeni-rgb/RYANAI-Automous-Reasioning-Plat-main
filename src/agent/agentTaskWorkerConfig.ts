export interface AgentTaskWorkerConfigInput {
  concurrency?: number;
  recoveryIntervalMs?: number;
}

export interface AgentTaskWorkerConfig {
  concurrency: number;
  recoveryIntervalMs: number;
}

/** Resolve bounded worker settings without allowing malformed env values to stall queue draining. */
export function resolveAgentTaskWorkerConfig(
  options: AgentTaskWorkerConfigInput = {},
  env: NodeJS.ProcessEnv = process.env,
): AgentTaskWorkerConfig {
  const requestedConcurrency = options.concurrency ?? Number(env.RYANAI_AGENT_WORKER_CONCURRENCY ?? 2);
  const concurrency = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.min(8, Math.trunc(requestedConcurrency)))
    : 2;

  const requestedRecoveryInterval = options.recoveryIntervalMs
    ?? Number(env.RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS ?? 30_000);
  const recoveryIntervalMs = Number.isFinite(requestedRecoveryInterval)
    ? Math.max(10_000, Math.trunc(requestedRecoveryInterval))
    : 30_000;

  return { concurrency, recoveryIntervalMs };
}
