import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import agentRunBackground from '../netlify/functions/agent-run-background.mjs';
import studioTaskBackground from '../netlify/functions/studio-task-background.mjs';
import agentRunRecoveryHandler, { config as agentRunRecoveryConfig } from '../netlify/functions/agent-run-recovery.mjs';
import studioTaskRecoveryHandler, { config as studioTaskRecoveryConfig } from '../netlify/functions/studio-task-recovery.mjs';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

const [netlifyToml, serverEntry, launcher, databaseConfig, packageJson, frontendEnv, authFetch, deployWorkflow, runtimeStateStore, databaseSchema, phoneLink, realtimeVoice, quantStreaming, websocket, agentRunWorker, agentRunRecovery, queueNotifications, agentOperations, agentOperationsRoute, diagnostics, netlifyQueueRecovery, studioTaskWorker, studioTaskRecovery, studioWorker, studioNativeCore, studioDispatch, studioApprovals, studioWorkerRuntime, netlifyDeploymentDocs, runtimeBootstrap] = await Promise.all([
  read('netlify.toml'),
  read('netlify/server/index.mjs'),
  read('src/server/launcher.ts'),
  read('src/config/databaseConfig.ts'),
  read('package.json').then(JSON.parse),
  read('src/config/frontendEnv.ts'),
  read('src/lib/authenticatedFetch.ts'),
  read('.github/workflows/deploy-platforms.yml'),
  read('src/server/runtimeStateStore.ts'),
  read('src/server/databaseSchema.ts'),
  read('src/server/routes/phoneLink.ts'),
  read('src/server/routes/realtimeVoice.ts'),
  read('src/server/routes/quantStreamingRoutes.ts'),
  read('src/api/websocket.ts'),
  read('netlify/functions/agent-run-background.mjs'),
  read('netlify/functions/agent-run-recovery.mjs'),
  read('src/agent/queueNotifications.ts'),
  read('src/agent/operations.ts'),
  read('src/server/routes/agentOperations.ts'),
  read('src/agent/diagnostics.ts'),
  read('src/agent/netlifyQueueRecovery.ts'),
  read('netlify/functions/studio-task-background.mjs'),
  read('netlify/functions/studio-task-recovery.mjs'),
  read('src/server/engineering/studioWorker.ts'),
  read('src/server/engineering/studioNativeCore.ts'),
  read('src/server/engineering/netlifyStudioWorker.ts'),
  read('src/server/engineering/studioApprovals.ts'),
  read('src/server/engineering/ryanaiStudioWorkerRuntime.ts'),
  read('docs/netlify-deployment.md'),
  read('netlify/runtime-bootstrap.mjs'),
]);

test('Netlify builds static assets before the server output that shares dist/', () => {
  const command = netlifyToml.match(/^\s*command\s*=\s*"([^"]+)"/m)?.[1] ?? '';
  assert.ok(command.indexOf('npm run build:web') >= 0);
  assert.ok(command.indexOf('npm run build:server') > command.indexOf('npm run build:web'));
  assert.equal(netlifyToml.includes('from = "/*"'), false, 'a catch-all rewrite must not shadow the API server');
  assert.equal(netlifyToml.includes('from = "/*"'), false);
  assert.match(netlifyToml, /\[server\.scale\][\s\S]*?max = 1/);
  assert.equal(netlifyToml.split('[server]').length - 1, 1, 'Netlify server table must be declared exactly once');
  assert.equal(netlifyToml.split('[server.scale]').length - 1, 1, 'Netlify server scale table must be declared exactly once');
});

test('Netlify Server bootstraps the canonical Fastify runtime and awaits its listener', () => {
  assert.match(serverEntry, /RYANAI_NETLIFY_SERVER\s*=\s*'true'/);
  assert.match(serverEntry, /RYANAI_DATABASE_MANIFEST_PATH/);
  assert.match(serverEntry, /RYANAI_NETLIFY_SPA_FILE/);
  assert.match(serverEntry, /dist\/server\/server\/launcher\.js/);
  assert.match(serverEntry, /await serverStarted/);
  assert.match(launcher, /process\.env\.PORT/);
  assert.match(launcher, /fastify\.listen\(\{ port: config\.port, host: config\.host \}\)/);
  assert.match(launcher, /export const serverStarted = start\(\)/);
  assert.match(launcher, /await fastify\.close\(\);[\s\S]*?if \(dbPool\) await dbPool\.end\(\)/, 'Fastify must drain requests and WebSockets before shared stores close');
  assert.doesNotMatch(launcher, /process\.exit\(0\)/, 'Netlify graceful shutdown must not force process exit');
  assert.match(launcher, /let shutdownPromise: Promise<void> \| undefined/, 'SIGTERM and SIGINT must share one shutdown operation');
});

test('Netlify SPA fallback never converts API, health, WebSocket, or asset 404s into HTML', () => {
  assert.match(launcher, /fastify\.setNotFoundHandler/);
  assert.match(launcher, /pathname === '\/api' \|\| pathname\.startsWith\('\/api\/'\)/);
  assert.match(launcher, /'\/livez', '\/health', '\/readyz', '\/studio-worker\/readyz', '\/ws'/);
  assert.match(launcher, /Boolean\(extname\(pathname\)\)/);
  assert.match(launcher, /request\.method === 'GET' \|\| request\.method === 'HEAD'/);
  assert.match(launcher, /Scheduler remains disabled on the request-scaled Netlify Server/);
  assert.match(launcher, /Alert polling remains disabled on the request-scaled Netlify Server/);
  assert.match(netlifyToml, /"dist\/index\.html"/);
  assert.match(netlifyToml, /"dist\/index\.html"/);
});

test('Netlify runtime cannot start uncoordinated scheduler or alert polling', () => {
  assert.match(launcher, /Scheduler remains disabled on the request-scaled Netlify Server/);
  assert.match(launcher, /Alert polling remains disabled on the request-scaled Netlify Server/);
});

test('hosted frontend API and Comms traffic use same-origin paths and the release builds the server', () => {
  assert.match(frontendEnv, /hostedDeployment \? '\/api'/);
  assert.match(frontendEnv, /hostedDeployment \? '\/api\/comms'/);
  assert.match(authFetch, /new URL\(baseUrl, requestOrigin\)/);
  assert.match(deployWorkflow, /VITE_API_BASE_URL: \/api/);
  assert.match(deployWorkflow, /VITE_COMMS_BASE_URL: \/api\/comms/);
  assert.match(deployWorkflow, /netlify deploy --prod --site/);
  assert.match(deployWorkflow, /NETLIFY_READINESS_URL/);
  assert.match(deployWorkflow, /netlify env:list --plain --context production --scope functions/);
  assert.match(deployWorkflow, /'DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SESSION_POOLER_HOST', 'AUDIOBOOK_DATABASE_URL', 'MONGODB_URI'/);
  assert.match(deployWorkflow, /values were not printed/);
  assert.match(deployWorkflow, /NETLIFY_WORKER_TOKEN/);
  assert.match(deployWorkflow, /netlify env:set RYANAI_REQUIRE_THREE_DATABASES true/);
  assert.match(deployWorkflow, /netlify env:set RYANAI_SERVICE_ROLE api/);
  assert.match(deployWorkflow, /RYANAI_SERVICE_ROLE=api in production Functions scope/);
  assert.match(deployWorkflow, /PHONE_LINK_ROUTE_STATUS.*== "401"/);
  assert.match(deployWorkflow, /PhoneLink mobile inbox route is registered/);
  // Background workers stay explicitly disabled in production until their independent
  // three-store schema, ownership, producer/consumer and readiness gates pass.
  assert.match(deployWorkflow, /netlify env:set RYANAI_NETLIFY_WORKERS_ENABLED false --context production/);
  assert.match(deployWorkflow, /netlify env:set RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED false --context production/);
  assert.doesNotMatch(deployWorkflow, /netlify env:set RYANAI_NETLIFY_(?:STUDIO_)?WORKERS_ENABLED true/);
  assert.match(deployWorkflow, /netlify env:set RYANAI_NETLIFY_WORKER_TOKEN .*--secret/);
  assert.match(deployWorkflow, /u\.pathname !== "\/readyz"/);
  assert.doesNotMatch(deployWorkflow, /netlify deploy --prod --no-build/);
});

test('Netlify production deploy step declares each environment key exactly once', () => {
  const deployStep = deployWorkflow.match(/- name: Build then deploy the exact gated Netlify application \(web and API\)[\s\S]*?(?=\n      - name:)/)?.[0] ?? '';
  assert.ok(deployStep, 'the production deployment step must exist');
  for (const key of ['NETLIFY_AUTH_TOKEN', 'NETLIFY_SITE_ID', 'NETLIFY_HEALTH_URL']) {
    assert.equal((deployStep.match(new RegExp('^\\s+' + key + ':', 'gm')) ?? []).length, 1, key + ' must be declared exactly once');
  }
  assert.match(deployWorkflow, /secrets\\.NETLIFY_SITE_ID \\|\\| vars\\.NETLIFY_SITE_ID/);
  assert.match(deployWorkflow, /secrets\\.VITE_SUPABASE_PUBLISHABLE_KEY \\|\\| vars\\.VITE_SUPABASE_PUBLISHABLE_KEY/);
  assert.ok(deployWorkflow.includes('gh api --paginate --slurp "repos/${GITHUB_REPOSITORY}/actions/secrets'));
  assert.match(deployWorkflow, /NETLIFY_WORKER_TOKEN="\$\(openssl rand -hex 32\)"/);
  assert.match(deployWorkflow, /netlify env:set "\$key" "\$\{!key\}" --context production --scope functions --secret/);
});

test('Netlify AgentRun recovery is bounded and documented as non-resident', () => {
  assert.equal(typeof agentRunBackground, 'function');
  assert.match(agentRunWorker, /config = \{ background: true \}/);
  assert.match(agentRunRecovery, /schedule: '\* \* \* \* \*'/);
  assert.match(netlifyDeploymentDocs, /maximum execution duration of 15 minutes/);
  assert.match(netlifyDeploymentDocs, /not a permanently resident 24\/7 worker/);
  assert.match(netlifyDeploymentDocs, /resumable checkpoints/);
});

test('Netlify runtime can resolve the committed database contract without relying on cwd', () => {
  assert.match(databaseConfig, /RYANAI_DATABASE_MANIFEST_PATH/);
  assert.match(serverEntry, /database\.yml/);
  assert.match(netlifyToml, /"database\.yml"/);
});

test('the Netlify runtime contract test is part of the repository validation command', () => {
  assert.ok(packageJson.scripts['test:netlify-server']?.includes('scripts/netlify-server-contract.node-test.mjs'));
  assert.match(packageJson.scripts.validate, /npm run test:netlify-server/);
});

test('Netlify replaces Redis ticket and rate-limit state with atomic PostgreSQL storage', () => {
  assert.match(launcher, /new PostgresRuntimeStateStore\(dbPool\)/);
  assert.match(launcher, /store: createPostgresRateLimitStore\(dbPool\)/);
  assert.match(launcher, /const canMonitorBrains = !isNetlifyServerRuntime/);
  assert.match(launcher, /agentQueueListenerRequired: !isNetlifyServerRuntime/);
  assert.match(launcher, /agentQueueBackgroundRequired: isNetlifyServerRuntime/);
  assert.match(launcher, /agentQueueBackgroundConfigured: serviceStatus\.agentQueueBackgroundConfigured/);
  assert.match(launcher, /RYANAI_REQUIRE_THREE_DATABASES/);
  assert.match(launcher, /threeDatabaseStoresReady = areThreeDatabaseStoresReady\(/);
  assert.match(launcher, /primarySchemaReady: serviceStatus\.database[\s\S]*?audiobookSchemaReady: audiobookStatus\.schemaReady[\s\S]*?documentsConnected: mongoConnected/);
  assert.match(launcher, /databaseStores: \{[\s\S]*?required: threeDatabaseStoresRequired[\s\S]*?ready: threeDatabaseStoresReady/);
  assert.match(launcher, /studioWorkerBackgroundRequired: isNetlifyServerRuntime/);
  assert.match(launcher, /studioWorkerBackgroundConfigured: serviceStatus\.studioWorkerBackgroundConfigured/);
  assert.match(launcher, /background_configured/);
  assert.match(launcher, /if \(!isNetlifyServerRuntime\) stopRuntimeTrend/);
  assert.match(launcher, /if \(!isNetlifyServerRuntime\) \{\s*const paObserver/);
  assert.match(launcher, /!isNetlifyServerRuntime && process\.env\.INTELLIGENCE_EVENT_WORKER_ENABLED/);
  assert.match(launcher, /!isNetlifyServerRuntime && process\.env\.ATTACHMENT_SCANNER_ENABLED/);
  assert.match(launcher, /if \(isNetlifyServerRuntime\) \{[\s\S]*?serviceStatus\.redis = false/);
  assert.match(runtimeStateStore, /ON CONFLICT \(key\) DO UPDATE/);
  assert.match(runtimeStateStore, /WHERE public\.runtime_state\.expires_at <= NOW\(\)/);
  assert.match(runtimeStateStore, /DELETE FROM public\.runtime_state[\s\S]*?RETURNING value/);
  assert.match(runtimeStateStore, /runtime_rate_limits\.count \+ 1/);
  assert.match(runtimeStateStore, /read\(key: string, callback: RateLimitCallback/);
  assert.match(databaseSchema, /to_regclass\('public\.runtime_state'\)/);
  assert.match(databaseSchema, /to_regclass\('public\.runtime_rate_limits'\)/);
  for (const route of [phoneLink, realtimeVoice, quantStreaming, websocket]) {
    assert.match(route, /fastify\.runtimeStateStore/);
    assert.doesNotMatch(route, /fastify\.redis/);
  }
});


test('Netlify AgentRun recovery fails closed when workers are disabled', async (context) => {
  const previousEnabled = process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
  const previousToken = process.env.RYANAI_NETLIFY_WORKER_TOKEN;
  const previousUrl = process.env.URL;
  const previousDeployUrl = process.env.DEPLOY_PRIME_URL;
  delete process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
  process.env.RYANAI_NETLIFY_WORKER_TOKEN = 'contract-test-worker-token';
  process.env.URL = 'https://ryanai.invalid';
  delete process.env.DEPLOY_PRIME_URL;
  context.after(() => {
    if (previousEnabled === undefined) delete process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
    else process.env.RYANAI_NETLIFY_WORKERS_ENABLED = previousEnabled;
    if (previousToken === undefined) delete process.env.RYANAI_NETLIFY_WORKER_TOKEN;
    else process.env.RYANAI_NETLIFY_WORKER_TOKEN = previousToken;
    if (previousUrl === undefined) delete process.env.URL;
    else process.env.URL = previousUrl;
    if (previousDeployUrl === undefined) delete process.env.DEPLOY_PRIME_URL;
    else process.env.DEPLOY_PRIME_URL = previousDeployUrl;
  });

  const response = await agentRunRecoveryHandler();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { skipped: true, reason: 'workers_disabled' });
});

test('Netlify AgentRun recovery reports missing dispatch configuration without querying or claiming work', async (context) => {
  const previousEnabled = process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
  const previousToken = process.env.RYANAI_NETLIFY_WORKER_TOKEN;
  const previousUrl = process.env.URL;
  const previousDeployUrl = process.env.DEPLOY_PRIME_URL;
  process.env.RYANAI_NETLIFY_WORKERS_ENABLED = 'true';
  delete process.env.RYANAI_NETLIFY_WORKER_TOKEN;
  delete process.env.URL;
  delete process.env.DEPLOY_PRIME_URL;
  context.after(() => {
    if (previousEnabled === undefined) delete process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
    else process.env.RYANAI_NETLIFY_WORKERS_ENABLED = previousEnabled;
    if (previousToken === undefined) delete process.env.RYANAI_NETLIFY_WORKER_TOKEN;
    else process.env.RYANAI_NETLIFY_WORKER_TOKEN = previousToken;
    if (previousUrl === undefined) delete process.env.URL;
    else process.env.URL = previousUrl;
    if (previousDeployUrl === undefined) delete process.env.DEPLOY_PRIME_URL;
    else process.env.DEPLOY_PRIME_URL = previousDeployUrl;
  });

  const response = await agentRunRecoveryHandler();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { skipped: true, reason: 'worker_dispatch_not_configured' });
});

test('Netlify scheduled recovery modules are importable and run on the documented minute cadence', () => {
  assert.equal(typeof agentRunRecoveryHandler, 'function');
  assert.equal(typeof studioTaskRecoveryHandler, 'function');
  assert.equal(agentRunRecoveryConfig.schedule, '* * * * *');
  assert.equal(studioTaskRecoveryConfig.schedule, '* * * * *');
});

test('Netlify Studio recovery reports the committed lease-recovery result without an undefined variable', () => {
  assert.equal((studioTaskRecovery.match(/const recovery = await recoverExpiredStudioLeases/g) ?? []).length, 1, 'the scheduled recovery must declare exactly one bounded recovery result');
  assert.match(studioTaskRecovery, /const recovery = await recoverExpiredStudioLeases\(25\)/);
  assert.match(studioTaskRecovery, /recovered: recovery\.recovered/);
  assert.doesNotMatch(studioTaskRecovery, /(?:^|[{,]\s*)recovered\s*,/m);
  assert.match(studioNativeCore, /return \{ inspected: expired\.length, recovered, failed \}/);
});

test('Netlify AgentRun work is event-triggered and recoverable without resident Redis workers', () => {
  assert.match(netlifyToml, /directory = "netlify\/functions"/);
  assert.match(agentRunWorker, /background: true/);
  assert.match(agentRunWorker, /RYANAI_NETLIFY_WORKER_TOKEN/);
  assert.match(agentRunWorker, /timingSafeEqual/);
  assert.match(agentRunWorker, /processOneAgentRunForNetlify/);
  assert.ok(netlifyToml.includes('"src/**"'));
  assert.ok(netlifyToml.includes('"scripts/**"'));
  assert.match(agentRunWorker, /import ['"]\.\.\/runtime-bootstrap\.mjs['"]/);
  assert.match(agentRunRecovery, /schedule: '\* \* \* \* \*'/);
  assert.match(agentRunRecovery, /countReadyAgentRunsForNetlify/);
  assert.match(agentRunRecovery, /worker_dispatch_not_configured/);
  assert.match(agentRunRecovery, /RYANAI_NETLIFY_WORKER_TOKEN/);
  assert.match(agentRunRecovery, /import ['"]\.\.\/runtime-bootstrap\.mjs['"]/);
  assert.match(runtimeBootstrap, /process\.env\.RYANAI_REPOSITORY_ROOT/);
  assert.match(netlifyQueueRecovery, /export async function countReadyAgentRunsForNetlify/);
  assert.match(netlifyQueueRecovery, /approval_status = 'approved'/);
  assert.match(agentRunRecovery, /Math\.min\(4, pending\)/);
  assert.match(queueNotifications, /RYANAI_NETLIFY_WORKERS_ENABLED/);
  assert.match(queueNotifications, /agent-run-background/);
  assert.match(queueNotifications, /RYANAI_NETLIFY_SERVER/);
  assert.match(agentOperations, /export async function processOneAgentRunForNetlify/);
  assert.match(agentOperations, /createAudiobookPrismaClient\(audiobookUrl\)/, 'each Netlify invocation must own its Neon Prisma client');
  assert.match(agentOperations, /audiobook\.\$connect\(\)/, 'Neon must connect before claiming work');
  assert.match(agentOperations, /audiobook\.\$disconnect\(\)/, 'the invocation-owned Neon client must be closed on every exit path');
  assert.match(agentOperations, /createMongoRuntimeClient\(environment\)/, 'Netlify AgentRun must resolve the MongoDB documents client');
  assert.match(agentOperations, /await Promise\.all\(\[audiobook\.\$connect\(\), documents\.connect\(\)\]\);[\s\S]*?const run = await claimNextAgentRun\(/, 'Neon and MongoDB must both connect before claiming work');
  assert.match(agentOperations, /processAgentRun\(run, undefined, \{[\s\S]*?primary: prisma,[\s\S]*?audiobook,[\s\S]*?documents,/,
    'the background processor must receive Supabase, Neon, and MongoDB clients');
  assert.match(agentOperations, /documents\.close\(\)/, 'invocation-scoped MongoDB connections must be closed');

  assert.match(agentOperations, /FOR UPDATE SKIP LOCKED/);
  assert.match(agentOperations, /\$3::text IS NULL OR "id" = \$3/);
  assert.match(agentOperationsRoute, /publishAgentTaskNotification\(request\.params\.id/);
  assert.match(diagnostics, /REDIS_NOT_REQUIRED_ON_NETLIFY/);
});

test('Netlify Studio worker delegates exactly one mandatory Gen-X admission check to the native core', () => {
  assert.match(studioNativeCore, /authorizeStudioTaskWithGenX\(task, workerId\)/);
  assert.match(studioWorker, /runStudioWorkerOnce\(workerId, profile\.id, leaseSeconds\)/);
  assert.doesNotMatch(studioWorker, /const authorize = async \(task\).*?authorizeStudioTaskWithGenX/s);
});

test('Docker Studio runtime delegates Gen-X admission exactly once to the native core', () => {
  assert.match(studioNativeCore, /authorizeStudioTaskWithGenX\(task, workerId\)/);
  assert.match(studioWorkerRuntime, /runStudioWorkerOnce\(id, profileId, seconds, undefined, signal\)/);
  assert.doesNotMatch(studioWorkerRuntime, /authorizeStudioTaskWithGenX/);
});

test('Netlify Studio execution uses profile-scoped background workers and durable lease recovery', () => {
  assert.match(netlifyToml, /\[functions\."studio-task-background"\]/);
  assert.match(studioTaskWorker, /background: true/);
  assert.match(studioTaskWorker, /timingSafeEqual/);
  assert.match(studioTaskWorker, /processOneStudioTaskForNetlify/);
  assert.match(studioTaskWorker, /RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED/);
  assert.doesNotMatch(agentRunWorker, /if \(payload && typeof payload !== 'object'\)\s*\{\s*if \(!payload/, 'valid AgentRun payload processing must not be nested under the invalid-payload guard');
  assert.match(agentRunWorker, /const result = await processOneAgentRunForNetlify\(runId\)/);
  assert.match(studioTaskRecovery, /schedule: '\* \* \* \* \*'/);
  assert.match(studioTaskRecovery, /recoverExpiredStudioLeases/);
  assert.match(studioTaskRecovery, /countReadyStudioTasksForNetlify/);
  assert.match(studioTaskRecovery, /slice\(0, 4\)/);
  assert.match(studioWorker, /export function registerStudioTaskHandlers/);
  assert.match(studioWorker, /export async function processOneStudioTaskForNetlify/);
  assert.match(studioWorker, /RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED/);
  assert.match(studioWorker, /process\.env\.RYANAI_NETLIFY_SERVER !== 'true'/);
  assert.match(studioNativeCore, /FOR UPDATE SKIP LOCKED/);
  assert.match(studioNativeCore, /export async function countReadyStudioTasksForNetlify/);
  assert.match(studioNativeCore, /FROM public\.studio_tasks AS studio_task[\s\S]*?unnest\(studio_task\.depends_on_ids\)[\s\S]*?dependency\.status <> 'completed'/, 'recovery counts must exclude tasks waiting on live dependencies');
  assert.match(studioNativeCore, /dependency\.status IN \('failed', 'cancelled'\)/, 'terminal dependencies must remain visible so the claim path can persist failure');
  assert.equal((studioNativeCore.match(/export async function countReadyStudioTasksForNetlify/g) ?? []).length, 1);
  assert.match(studioNativeCore, /Studio task lease was lost during handler execution/);
  assert.match(studioDispatch, /RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED/);
  assert.match(studioApprovals, /dispatchNetlifyStudioTaskWakeup\(result\.workerProfileId\)/);
});


test('Netlify background dispatch endpoints return the accepted status expected by their callers', () => {
  assert.match(agentRunWorker, /return new Response\(null, \{ status: 202 \}\)/);
  assert.match(studioTaskWorker, /return new Response\(null, \{ status: 202 \}\)/);
  assert.match(queueNotifications, /return response\.status === 202/);
  assert.match(studioDispatch, /return response\.status === 202/);
});

test('Netlify AgentRun background rejects null and array JSON payloads before processing', async (context) => {
  const previousToken = process.env.RYANAI_NETLIFY_WORKER_TOKEN;
  const previousEnabled = process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
  process.env.RYANAI_NETLIFY_WORKER_TOKEN = 'contract-test-worker-token';
  process.env.RYANAI_NETLIFY_WORKERS_ENABLED = 'true';
  context.after(() => {
    if (previousToken === undefined) delete process.env.RYANAI_NETLIFY_WORKER_TOKEN;
    else process.env.RYANAI_NETLIFY_WORKER_TOKEN = previousToken;
    if (previousEnabled === undefined) delete process.env.RYANAI_NETLIFY_WORKERS_ENABLED;
    else process.env.RYANAI_NETLIFY_WORKERS_ENABLED = previousEnabled;
  });

  for (const body of ['null', '[]']) {
    const response = await agentRunBackground(new Request('https://ryanai.invalid/.netlify/functions/agent-run-background', {
      method: 'POST',
      headers: {
        authorization: 'Bearer contract-test-worker-token',
        'content-type': 'application/json',
      },
      body,
    }));
    assert.equal(response.status, 400, 'invalid JSON object shapes must be rejected before loading the worker');
    assert.equal(await response.text(), 'Invalid worker payload.');
  }
});


test('Netlify Studio background rejects null and array payloads before worker loading', async (context) => {
  const previousToken = process.env.RYANAI_NETLIFY_WORKER_TOKEN;
  const previousEnabled = process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED;
  process.env.RYANAI_NETLIFY_WORKER_TOKEN = 'contract-test-worker-token';
  process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED = 'true';
  context.after(() => {
    if (previousToken === undefined) delete process.env.RYANAI_NETLIFY_WORKER_TOKEN;
    else process.env.RYANAI_NETLIFY_WORKER_TOKEN = previousToken;
    if (previousEnabled === undefined) delete process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED;
    else process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED = previousEnabled;
  });

  for (const body of ['null', '[]']) {
    const response = await studioTaskBackground(new Request('https://ryanai.invalid/.netlify/functions/studio-task-background', {
      method: 'POST',
      headers: {
        authorization: 'Bearer contract-test-worker-token',
        'content-type': 'application/json',
      },
      body,
    }));
    assert.equal(response.status, 400, 'invalid JSON object shapes must be rejected before loading the worker');
    assert.equal(await response.text(), 'Invalid Studio worker profile.');
  }
});


test('Netlify production runtime sync carries Ollama credentials and provider routing configuration', () => {
  const start = deployWorkflow.indexOf('- name: Validate and synchronize Netlify production runtime configuration');
  const end = deployWorkflow.indexOf('\n      - name:', start + 1);
  const syncStep = start >= 0 && end > start ? deployWorkflow.slice(start, end) : '';
  assert.ok(syncStep, 'the production runtime synchronization step must exist');
  for (const line of [
    'OLLAMA_AUTH_TOKEN: ${{ secrets.OLLAMA_AUTH_TOKEN }}',
    'OLLAMA_API_KEY: ${{ secrets.OLLAMA_API_KEY }}',
    'OLLAMA_BASE_URL: ${{ secrets.OLLAMA_BASE_URL || vars.OLLAMA_BASE_URL }}',
    'OLLAMA_URL: ${{ secrets.OLLAMA_URL || vars.OLLAMA_URL }}',
    'OLLAMA_MODEL: ${{ secrets.OLLAMA_MODEL || vars.OLLAMA_MODEL }}',
    'OLLAMA_MODEL_ALLOWLIST: ${{ secrets.OLLAMA_MODEL_ALLOWLIST || vars.OLLAMA_MODEL_ALLOWLIST }}',
    'OLLAMA_PRIMARY_ENABLED: ${{ secrets.OLLAMA_PRIMARY_ENABLED || vars.OLLAMA_PRIMARY_ENABLED }}',
    'PRIMARY_REASONING_PROVIDER: ${{ secrets.PRIMARY_REASONING_PROVIDER || vars.PRIMARY_REASONING_PROVIDER }}',
    'SECONDARY_REASONING_PROVIDER: ${{ secrets.SECONDARY_REASONING_PROVIDER || vars.SECONDARY_REASONING_PROVIDER }}',
    'LOGIC_REASONING_PROVIDER: ${{ secrets.LOGIC_REASONING_PROVIDER || vars.LOGIC_REASONING_PROVIDER }}',
  ]) assert.ok(syncStep.includes(line), 'missing Netlify provider configuration: ' + line);
  assert.ok(syncStep.includes('OLLAMA_AUTH_TOKEN OLLAMA_API_KEY'), 'Ollama credential aliases must be copied');
  assert.ok(syncStep.includes('netlify env:set "$key" "$value" --context production --scope functions --secret'), 'provider configuration must be stored in Functions scope without plaintext downgrade');
  assert.equal(syncStep.includes('GIGACHAT_AUTH_KEY'), false, 'GigaChat remains evaluation-only and is not copied into production');
});
