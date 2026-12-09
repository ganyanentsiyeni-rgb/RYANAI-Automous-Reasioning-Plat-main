import { timingSafeEqual } from 'node:crypto';

export const config = { background: true };

function isAuthorized(request, token) {
  const supplied = request.headers.get('authorization') ?? '';
  const expected = `Bearer ${token}`;
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return suppliedBytes.length === expectedBytes.length
    && timingSafeEqual(suppliedBytes, expectedBytes);
}

export default async function studioTaskBackground(request) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const token = process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim();
  if (!token || !isAuthorized(request, token)) {
    console.warn('[netlify-studio-worker] Rejected unauthenticated invocation.');
    return new Response('Unauthorized', { status: 401 });
  }
  if (process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED !== 'true') {
    return new Response('Netlify Studio workers are disabled.', { status: 503 });
  }

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    return new Response('Invalid JSON body.', { status: 400 });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || typeof payload.workerProfileId !== 'string'
    || payload.workerProfileId.length < 1
    || payload.workerProfileId.length > 128) {
    return new Response('Invalid Studio worker profile.', { status: 400 });
  }

  process.env.RYANAI_NETLIFY_SERVER = 'true';
  process.env.RYANAI_REPOSITORY_ROOT = process.env.RYANAI_REPOSITORY_ROOT?.trim() || process.cwd();
  const { processOneStudioTaskForNetlify } = await import('../../dist/server/server/engineering/studioWorker.js');
  const result = await processOneStudioTaskForNetlify(payload.workerProfileId);
  console.info('[netlify-studio-worker] Invocation completed.', {
    state: result.state,
    taskId: result.taskId ?? null,
    workerProfileId: result.workerProfileId,
  });
  return new Response(null, { status: 204 });
}
