/**
 * PostgreSQL LISTEN/NOTIFY remains a local-runtime wake-up optimization.
 * Netlify's request-scaled API has no resident listener, so it dispatches a
 * short-lived background function. The committed AgentRun row remains the
 * durable source of truth in either runtime.
 */

export async function dispatchNetlifyAgentRunWakeup(runId?: string): Promise<boolean> {
  if (process.env.RYANAI_NETLIFY_WORKERS_ENABLED !== 'true') return false;

  const siteUrl = process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim();
  const token = process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim();
  if (!siteUrl || !token) return false;

  try {
    const endpoint = new URL('/.netlify/functions/agent-run-background', siteUrl);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(runId ? { runId } : {}),
      signal: AbortSignal.timeout(5_000),
    });
    return response.status === 202;
  } catch {
    return false;
  }
}

export async function publishAgentTaskNotification(
  runId: string,
  notify: (id: string) => Promise<unknown>,
): Promise<boolean> {
  let notificationSent = false;
  try {
    await notify(runId);
    notificationSent = true;
  } catch {
    // The committed AgentRun row remains recoverable even if NOTIFY fails.
  }

  if (process.env.RYANAI_NETLIFY_SERVER === 'true') {
    // Netlify has no resident LISTEN/NOTIFY worker. A durable background
    // invocation is required; a successful PG NOTIFY alone is not delivery.
    return dispatchNetlifyAgentRunWakeup(runId);
  }

  return notificationSent;
}
