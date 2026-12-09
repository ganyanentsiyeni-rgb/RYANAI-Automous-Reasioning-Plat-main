export const config = { schedule: '* * * * *' };

export default async function studioTaskRecovery() {
  if (process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED !== 'true') {
    return Response.json({ skipped: true, reason: 'studio_workers_disabled' });
  }
  if (!process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim()
    || !(process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim())) {
    return Response.json({ skipped: true, reason: 'worker_dispatch_not_configured' }, { status: 503 });
  }

  process.env.RYANAI_NETLIFY_SERVER = 'true';
  const [
    { recoverExpiredStudioLeases, countReadyStudioTasksForNetlify },
    { RYANAI_WORKER_ROSTER },
    { dispatchNetlifyStudioTaskWakeup },
  ] = await Promise.all([
    import('../../dist/server/server/engineering/studioNativeCore.js'),
    import('../../dist/server/agent/workerRegistry.js'),
    import('../../dist/server/server/engineering/netlifyStudioWorker.js'),
  ]);

  const recovery = await recoverExpiredStudioLeases();
  const recoveredCount = recovery.recovered;
  // Netlify scheduled functions have a 30-second execution ceiling; keep this
  // recovery transaction small and let the next minute's sweep continue backlog.
  const recovery = await recoverExpiredStudioLeases(25);
  const counts = await Promise.all(
    RYANAI_WORKER_ROSTER.map((profile) => countReadyStudioTasksForNetlify(profile.id)),
  );
  const eligible = counts
    .filter((profile) => profile.count > 0)
    .sort((left, right) => {
      const leftTime = left.oldestCreatedAt ? new Date(left.oldestCreatedAt).getTime() : Number.MAX_SAFE_INTEGER;
      const rightTime = right.oldestCreatedAt ? new Date(right.oldestCreatedAt).getTime() : Number.MAX_SAFE_INTEGER;
      return leftTime - rightTime || left.workerProfileId.localeCompare(right.workerProfileId);
    })
    .slice(0, 4);

  const results = await Promise.all(
    eligible.map((profile) => dispatchNetlifyStudioTaskWakeup(profile.workerProfileId)),
  );
  const dispatched = results.filter(Boolean).length;
  if (dispatched !== eligible.length) {
    console.error('[netlify-studio-recovery] Some Studio worker invocations could not be dispatched.', {
      recovered: recoveredCount,
      eligibleProfiles: eligible.map((profile) => profile.workerProfileId),
      dispatched,
    });
    return Response.json({ recovered: recoveredCount, eligible: eligible.length, dispatched }, { status: 503 });
  }
  return Response.json({
    eligible: eligible.length,
    dispatched,
    profiles: eligible.map((profile) => profile.workerProfileId),
    recovered: recovery.recovered
  });
}
