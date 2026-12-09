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

export default async function agentRunBackground(request) {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const token = process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim();
  if (!token || !isAuthorized(request, token)) {
    console.warn('[netlify-agent-worker] Rejected unauthenticated invocation.');
    return new Response('Unauthorized', { status: 401 });
  }
  if (process.env.RYANAI_NETLIFY_WORKERS_ENABLED !== 'true') {
    return new Response('Netlify AgentRun workers are disabled.', { status: 503 });
  }

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    return new Response('Invalid JSON body.', { status: 400 });
  }
  if (payload && typeof payload !== 'object') {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return new Response('Invalid worker payload.', { status: 400 });
  }
  const runId = payload.runId;
  if (runId !== undefined && (typeof runId !== 'string' || runId.length < 1 || runId.length > 128)) {
    return new Response('Invalid AgentRun identifier.', { status: 400 });
  }

  process.env.RYANAI_NETLIFY_SERVER = 'true';
  process.env.RYANAI_REPOSITORY_ROOT = process.env.RYANAI_REPOSITORY_ROOT?.trim() || process.cwd();
  const { processOneAgentRunForNetlify } = await import('../../dist/server/agent/operations.js');
  const result = await processOneAgentRunForNetlify(runId);
  console.info('[netlify-agent-worker] Invocation completed.', {
    claimed: result.claimed,
    runId: result.runId,
    status: result.status,
  });
  return new Response(null, { status: 204 });
}
