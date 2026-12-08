import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { auditDeploymentTargets } from './audit-deployment-readiness.mjs';
import { auditAgentReadiness } from './audit-agent-readiness.mjs';

test('deployment targets remain disabled unless explicitly enabled', () => {
  const results = auditDeploymentTargets({});
  assert.equal(results.length, 3);
  assert.ok(results.every((target) => target.status === 'DISABLED'));
  assert.ok(results.every((target) => target.deploymentAttempted === false));
});

test('enabled Netlify deployment with missing configuration is blocked', () => {
  const results = auditDeploymentTargets({ NETLIFY_DEPLOY_ENABLED: 'true' });
  const netlify = results.find((target) => target.name === 'Netlify');
  assert.equal(netlify.status, 'BLOCKED');
  assert.deepEqual(netlify.missing, ['NETLIFY_AUTH_TOKEN', 'NETLIFY_SITE_ID', 'NETLIFY_HEALTH_URL', 'NETLIFY_CLI_VERSION']);
  assert.equal(netlify.deploymentAttempted, false);
});

test('fully configured Netlify target reports ready without deploying', () => {
  const env = {
    NETLIFY_DEPLOY_ENABLED: 'true',
    NETLIFY_AUTH_TOKEN: 'test-only',
    NETLIFY_SITE_ID: 'test-site',
    NETLIFY_HEALTH_URL: 'https://netlify.example.test/health',
    NETLIFY_CLI_VERSION: 'test-version',
  };
  const netlify = auditDeploymentTargets(env).find((target) => target.name === 'Netlify');
  assert.equal(netlify.status, 'READY');
  assert.equal(netlify.deploymentAttempted, false);
});

test('agent audit distinguishes code definitions from verified live agents', () => {
  const report = auditAgentReadiness({ env: {}, sourceRoot: process.cwd() });
  assert.equal(report.summary.brainRolesAudited, 3);
  assert.equal(report.summary.configuredBrainRoles, 0);
  assert.equal(report.summary.credentialConfiguredBrains, 0);
  assert.ok(report.summary.codeDefinedAgents >= 7);
  assert.equal(report.summary.liveAgentsVerified, 0);
  assert.equal(report.summary.runtimeTelemetryAvailable, false);
  assert.ok(report.agents.every((agent) => agent.runtimeState === 'UNKNOWN'));
});

test('brain credentials are reported as presence only, never values', () => {
  const report = auditAgentReadiness({
    env: { NVIDIA_API_KEY: 'do-not-print-this' },
    sourceRoot: process.cwd(),
  });
  const primary = report.brains.find((brain) => brain.id === 'primary');
  assert.equal(primary.status, 'CONFIGURED_NOT_PROBED');
  assert.equal(JSON.stringify(report).includes('do-not-print-this'), false);
});

test('brain credentials are attributed only to providers actually used by each brain', () => {
  const report = auditAgentReadiness({
    env: {
      RYANAI_NVIDIA_KEY_CONFIGURED: 'true',
      RYANAI_QWEN_KEY_CONFIGURED: 'false',
      RYANAI_LOGIC_KEY_CONFIGURED: 'false',
      RYANAI_OPENAI_KEY_CONFIGURED: 'false',
    },
    sourceRoot: process.cwd(),
  });
  const primary = report.brains.find((brain) => brain.id === 'primary');
  const secondary = report.brains.find((brain) => brain.id === 'secondary');
  const logic = report.brains.find((brain) => brain.id === 'logic');
  assert.equal(primary.credentialPresent, true);
  assert.equal(secondary.credentialPresent, false);
  assert.equal(logic.credentialPresent, false);
  assert.equal(report.summary.credentialConfiguredBrains, 1);
  assert.equal(report.summary.configuredBrainRoles, 1);
  assert.equal(report.summary.brainRolesAudited, 3);
});

test('explicit Logic cloud endpoints never inherit the shared LM Studio credential', () => {
  const logicEndpoint = auditAgentReadiness({
    env: {
      LOGIC_API_ENDPOINT: 'https://api.openai.com/v1',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-key',
      RYANAI_LOGIC_USES_LM_STUDIO: 'true',
    },
    sourceRoot: process.cwd(),
  });
  assert.deepEqual(logicEndpoint.brains.map((brain) => brain.credentialPresent), [true, true, false]);

  const openAiBaseUrl = auditAgentReadiness({
    env: {
      OPENAI_BASE_URL: 'https://api.openai.com/v1',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-key',
    },
    sourceRoot: process.cwd(),
  });
  assert.deepEqual(openAiBaseUrl.brains.map((brain) => brain.credentialPresent), [true, true, false]);
});

test('Qwen and OpenAI credentials do not falsely configure the other brain roles', () => {
  const qwen = auditAgentReadiness({ env: { QWEN_API_KEY: 'qwen-test-key' }, sourceRoot: process.cwd() });
  assert.deepEqual(qwen.brains.map((brain) => brain.credentialPresent), [false, true, false]);
  const openai = auditAgentReadiness({ env: { OPENAI_API_KEY: 'openai-test-key' }, sourceRoot: process.cwd() });
  assert.deepEqual(openai.brains.map((brain) => brain.credentialPresent), [false, false, true]);
});

test('local LM Studio credentials are shared only by brains routed to that local endpoint', () => {
  const local = auditAgentReadiness({
    env: { LM_STUDIO_URL: 'http://localhost:1234/v1', LM_STUDIO_API_KEY: 'local-test-key' },
    sourceRoot: process.cwd(),
  });
  assert.deepEqual(local.brains.map((brain) => brain.credentialPresent), [true, true, true]);

  const ollama = auditAgentReadiness({
    env: { OLLAMA_URL: 'http://localhost:11434/v1', LM_STUDIO_API_KEY: 'local-test-key' },
    sourceRoot: process.cwd(),
  });
  assert.deepEqual(ollama.brains.map((brain) => brain.credentialPresent), [true, false, false]);

  const explicitCloud = auditAgentReadiness({
    env: {
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-key',
    },
    sourceRoot: process.cwd(),
  });
  assert.deepEqual(explicitCloud.brains.map((brain) => brain.credentialPresent), [false, true, true]);

  const explicitCloudByRole = auditAgentReadiness({
    env: {
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-key',
    },
    sourceRoot: process.cwd(),
  });
  assert.equal(explicitCloudByRole.brains[0].credentialPresent, false);
});


test('provider verification supports one brain or all three isolated brains in parallel', async () => {
  const { readFile } = await import('node:fs/promises');
  const workflow = await readFile(new URL('../.github/workflows/provider-verification.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('- all'));
  assert.ok(workflow.includes('fail-fast: false'));
  assert.ok(workflow.includes("inputs.provider == 'all'"));
  assert.ok(workflow.includes('RYANAI_PROBE_BRAIN: ${{ matrix.provider }}'));
  assert.ok(workflow.includes("matrix.provider == 'primary' && secrets.NVIDIA_API_KEY"));
  assert.ok(workflow.includes("matrix.provider == 'secondary' && secrets.QWEN_API_KEY"));
  assert.ok(workflow.includes("matrix.provider == 'logic' && (secrets.LOGIC_API_KEY || secrets.OPENAI_API_KEY)"));
});


test('Render API configuration audit is read-only and repair remains separately guarded', async () => {
  const { readFile } = await import('node:fs/promises');
  const ci = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const repair = await readFile(new URL('../.github/workflows/guarded-render-api-source-repair.yml', import.meta.url), 'utf8');
  const blueprint = await readFile(new URL('../render.yaml', import.meta.url), 'utf8');

  assert.ok(ci.includes('render-api-config-audit:'));
  assert.ok(ci.includes('name: Audit Render API configuration (read-only)'));
  assert.ok(ci.includes('needs: [validate, subprojects, integration, issue-435-supabase]'));
  assert.ok(ci.includes("if: \${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}"));
  assert.ok(ci.includes('Read current API service settings (GET only)'));
  assert.ok(ci.includes('Report configuration drift without changing the service'));
  assert.ok(ci.includes('No production service settings were changed'));
  assert.ok(!ci.includes('render-api-config-repair:'));
  assert.ok(!ci.includes('/deploys'));
  assert.ok(!ci.includes('--request PATCH'));

  assert.ok(repair.includes('workflow_dispatch:'));
  assert.ok(repair.includes("inputs.confirmation == 'REPAIR-ONLY'"));
  assert.ok(repair.includes('environment: production'));
  assert.ok(repair.includes('--request PATCH'));
  assert.ok(!repair.includes('workflow_run:'));
  assert.ok(!repair.includes('/deploys'));

  assert.ok(blueprint.includes('projects:'));
  assert.ok(blueprint.includes('name: ryanai-api-u2eb'));
  assert.ok(blueprint.includes('name: ryanai-web-u2eb'));
  assert.ok(blueprint.includes('name: ryanai-redis-u2eb'));
  assert.ok(blueprint.includes('repo: https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main'));
  assert.ok(blueprint.includes('branch: main'));
  assert.ok(blueprint.includes('runtime: docker'));
  assert.ok(blueprint.includes('runtime: static'));
  assert.ok(blueprint.includes('buildCommand: npm ci --legacy-peer-deps && npm run build:web'));
  assert.ok(blueprint.includes('staticPublishPath: ./dist'));
  assert.ok(!blueprint.includes('dockerTarget:'));
  assert.ok(blueprint.includes('ipAllowList: []'));
  assert.ok(blueprint.includes('healthCheckPath: /health'));
  assert.ok(blueprint.includes('value: https://ryanai-api-u2eb.onrender.com'));
  assert.ok(blueprint.includes('autoDeployTrigger: checksPass'));
  assert.ok(blueprint.includes('region: oregon'));
  assert.ok(blueprint.includes('key: SUPABASE_SESSION_POOLER_HOST'));
  assert.ok(blueprint.includes('key: DATABASE_URL'));
  assert.ok(blueprint.includes('key: COMMUNICATIONS_ENABLED'));
  assert.ok(blueprint.includes('key: COMMUNICATION_ATTACHMENTS_ENABLED'));
  assert.ok(blueprint.includes('value: "false"'));
  assert.ok(!blueprint.includes('preDeployCommand:'));
  assert.ok(!blueprint.includes('prisma migrate deploy'));
  assert.ok(!blueprint.includes('aws-1-eu-west-1.pooler.supabase.com'));
});

test('Render staging is blocked until a separate isolated staging service is configured', () => {
  const missing = auditDeploymentTargets({ RENDER_STAGING_DEPLOY_ENABLED: 'true' }).find((target) => target.name === 'Render');
  assert.equal(missing.status, 'BLOCKED');
  assert.deepEqual(missing.missing, ['RENDER_API_KEY', 'RENDER_STAGING_SERVICE_ID', 'RENDER_STAGING_API_URL', 'RENDER_STAGING_ISOLATION_CONFIRMED']);
  const ready = auditDeploymentTargets({
    RENDER_STAGING_DEPLOY_ENABLED: 'true',
    RENDER_API_KEY: 'test-only',
    RENDER_STAGING_SERVICE_ID: 'staging-service-id',
    RENDER_STAGING_API_URL: 'https://staging.example.test',
    RENDER_STAGING_ISOLATION_CONFIRMED: 'true',
  }).find((target) => target.name === 'Render');
  assert.equal(ready.status, 'READY');
  assert.equal(ready.deploymentAttempted, false);
});

test('Railway staging is blocked until an isolated project and environment are configured', () => {
  const missing = auditDeploymentTargets({ RAILWAY_STAGING_DEPLOY_ENABLED: 'true' }).find((target) => target.name === 'Railway');
  assert.equal(missing.status, 'BLOCKED');
  assert.deepEqual(missing.missing, ['RAILWAY_STAGING_TOKEN', 'RAILWAY_STAGING_PROJECT_ID', 'RAILWAY_STAGING_SERVICE_ID', 'RAILWAY_STAGING_ENVIRONMENT_ID', 'RAILWAY_STAGING_ISOLATION_CONFIRMED']);
});


test('boolean false secret-presence indicators are treated as missing', () => {
  const result = auditDeploymentTargets({
    RENDER_STAGING_DEPLOY_ENABLED: 'true',
    RENDER_API_KEY: 'false',
    RENDER_STAGING_SERVICE_ID: 'staging-service-id',
    RENDER_STAGING_API_URL: 'https://staging.example.test',
    RENDER_STAGING_ISOLATION_CONFIRMED: 'true',
  }).find((target) => target.name === 'Render');
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(result.missing, ['RENDER_API_KEY']);
});



test('production migration follows single-owner authorization; Render staging is not production', async () => {
  const { readFile } = await import('node:fs/promises');
  const migration = await readFile(new URL('../.github/workflows/migrate-production.yml', import.meta.url), 'utf8');
  const stagingDeployment = await readFile(new URL('../.github/workflows/deploy-render.yml', import.meta.url), 'utf8');
  const productionRelease = await readFile(new URL('../.github/workflows/production-release.yml', import.meta.url), 'utf8');

  assert.ok(migration.includes('environment: production-migrations'));
  assert.ok(migration.includes('checks: read'));
  assert.ok(migration.includes('inputs.confirmation'));
  assert.ok(migration.includes('== "APPLY"'));
  assert.ok(migration.includes('TARGET_SHA'));
  assert.ok(migration.includes('require-latest-exact-sha-checks.mjs'));
  assert.ok(migration.includes('PRODUCTION_DATABASE_URL'));
  assert.ok(migration.includes('SUPABASE_SESSION_POOLER_HOST'));
  assert.ok(!migration.includes('required_reviewers'));
  assert.ok(!migration.includes('prevent_self_review'));
  assert.ok(!migration.includes('independently reviewed'));
  assert.ok(!/reviewer|approver/i.test(migration));
  assert.ok(!migration.includes('deployments: read'));

  assert.ok(stagingDeployment.includes('name: Deploy API to Render staging'));
  assert.ok(stagingDeployment.includes('environment: staging'));
  assert.ok(stagingDeployment.includes("inputs.confirmation == 'STAGE'"));
  assert.ok(!stagingDeployment.includes('environment: production'));
  assert.ok(!stagingDeployment.includes("== 'DEPLOY'"));

  assert.ok(productionRelease.includes('name: production'));
  assert.ok(productionRelease.includes("inputs.confirm == 'RELEASE'"));
  assert.ok(!productionRelease.includes('production_migration_approval'));
  assert.ok(!/reviewer|approver|separate owner approval/i.test(productionRelease));

  const migrationRunner = await readFile(new URL('../src/db/migrate.ts', import.meta.url), 'utf8');
  assert.ok(migrationRunner.includes("searchParams.get('sslmode') !== 'verify-full'"));
  assert.ok(migrationRunner.includes("searchParams.get('sslaccept') !== 'strict'"));
});

test('Render, Railway, and Netlify are the only default deployment providers with distinct priorities', () => {
  const results = auditDeploymentTargets({});
  const defaults = results.filter((target) => target.default);
  assert.deepEqual(defaults.map((target) => target.name), ['Render', 'Railway', 'Netlify']);
  assert.deepEqual(defaults.map((target) => target.role), [
    'priority-1-production-deployment',
    'priority-2-production-deployment',
    'priority-3-production-deployment',
  ]);
  assert.ok(defaults.every((target) => target.status === 'DISABLED'));
});

test('Render API deployment health check uses application readiness, not process liveness', async () => {
  const blueprint = await readFile(new URL('../render.yaml', import.meta.url), 'utf8');
  assert.ok(blueprint.includes('healthCheckPath: /health'));
  assert.match(blueprint, /name: ryanai-api-u2eb[\s\S]*?healthCheckPath: \/health/);
});
