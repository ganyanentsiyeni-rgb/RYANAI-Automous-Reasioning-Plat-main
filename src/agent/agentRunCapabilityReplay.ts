export interface DeploymentCapabilityEvidence {
  id: string;
  eventType: string;
  payload: unknown;
}

type DeploymentPayload = Record<string, unknown>;

export type DeploymentCapabilityReplay =
  | { state: 'new' }
  | { state: 'ambiguous' }
  | { state: 'completed'; eventId: string; payload: DeploymentPayload };

/**
 * Resolve only the latest durable intent/receipt for one PA delegation.
 * A started-without-executed record is deliberately fail-closed: the external
 * dispatch may have happened even if the worker died before writing its receipt.
 */
export function resolveDeploymentCapabilityReplay(
  events: DeploymentCapabilityEvidence[],
  releaseRequestId: string,
): DeploymentCapabilityReplay {
  const matching = events.filter((event) => {
    if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) return false;
    const payload = event.payload as DeploymentPayload;
    return payload.capability === 'deployment.execute' && payload.releaseRequestId === releaseRequestId &&
      (event.eventType === 'pa.capability.started' || event.eventType === 'pa.capability.executed');
  });
  const latest = matching.at(-1);
  if (!latest) return { state: 'new' };
  const payload = latest.payload as DeploymentPayload;
  if (latest.eventType === 'pa.capability.started') return { state: 'ambiguous' };
  if (payload.dispatchAccepted !== true ||
      typeof payload.workflowId !== 'string' ||
      typeof payload.ref !== 'string' ||
      typeof payload.commitSha !== 'string' ||
      typeof payload.dispatchedAt !== 'string') return { state: 'ambiguous' };
  return { state: 'completed', eventId: latest.id, payload };
}
