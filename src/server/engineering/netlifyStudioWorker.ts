export async function dispatchNetlifyStudioTaskWakeup(workerProfileId: string): Promise<boolean> {
  if (process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED !== 'true') return false;
  const siteUrl = process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim();
  const token = process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim();
  if (!siteUrl || !token || !workerProfileId) return false;

  try {
    const endpoint = new URL('/.netlify/functions/studio-task-background', siteUrl);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ workerProfileId }),
      signal: AbortSignal.timeout(5_000),
    });
    return response.status === 202;
  } catch {
    return false;
  }
}
