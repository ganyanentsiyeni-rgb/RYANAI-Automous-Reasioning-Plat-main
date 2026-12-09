export const config = { schedule: '* * * * *' };

export default async function agentRunRecovery() {
  if (process.env.RYANAI_NETLIFY_WORKERS_ENABLED !== 'true') {
    return Response.json({ skipped: true, reason: 'workers_disabled' });
  }
  if (!process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim()
    || !(process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim())) {
    return Response.json({ skipped: true, reason: 'worker_dispatch_not_configured' }, { status: 503 });
  }

  process.env.RYANAI_NETLIFY_SERVER = 'true';
  process.env.RYANAI_REPOSITORY_ROOT = process.env.RYANAI_REPOSITORY_ROOT?.trim() || process.cwd();
  const { countReadyAgentRunsForNetlify } = await import('../../dist/server/agent/netlifyQueueRecovery.js');
  const pending = await countReadyAgentRunsForNetlify();
  if (pending <= 0) return Response.json({ dispatched: 0, pending: 0 });

  const { dispatchNetlifyAgentRunWakeup } = await import('../../dist/server/agent/queueNotifications.js');
  const dispatchCount = Math.min(4, pending);
  const results = await Promise.all(
    Array.from({ length: dispatchCount }, () => dispatchNetlifyAgentRunWakeup()),
  );
  const dispatched = results.filter(Boolean).length;
  if (dispatched !== dispatchCount) {
    console.error('[netlify-agent-recovery] Some worker invocations could not be dispatched.', {
      pending, requested: dispatchCount, dispatched,
    });
    return Response.json({ pending, requested: dispatchCount, dispatched }, { status: 503 });
  }
  return Response.json({ pending, dispatched });
}
