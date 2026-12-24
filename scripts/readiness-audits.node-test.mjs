import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { auditDeploymentTargets } from './audit-deployment-readiness.mjs';
import { auditAgentReadiness } from './audit-agent-readiness.mjs';

test('deployment targets remain disabled unless explicitly enabled', () => {
  const results = auditDeploymentTargets({});
  assert.equal(results.length, 1);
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
  // Keep each cloud credential scoped to its selected brain while allowing
  // the shared LM Studio key only when that brain has no explicit cloud endpoint.
  assert.ok(workflow.includes("matrix.provider == 'primary' && (secrets.NVIDIA_API_KEY ||"));
  assert.ok(workflow.includes("matrix.provider == 'secondary' && (secrets.QWEN_API_KEY ||"));
  assert.ok(workflow.includes("matrix.provider == 'logic' && (secrets.LOGIC_API_KEY || secrets.OPENAI_API_KEY ||"));
  assert.ok(workflow.includes("secrets.LM_STUDIO_API_KEY"));
  assert.ok(workflow.includes("!(vars.NVIDIA_API_ENDPOINT || secrets.NVIDIA_API_ENDPOINT)"));
  assert.ok(workflow.includes("vars.QWEN_API_ENDPOINT || secrets.QWEN_API_ENDPOINT"));
  assert.ok(workflow.includes("vars.LOGIC_API_ENDPOINT || secrets.LOGIC_API_ENDPOINT"));
});


test('Netlify is the sole application deployment workflow', async () => {
  const deploy = await readFile(new URL('../.github/workflows/deploy-platforms.yml', import.meta.url), 'utf8');
  assert.ok(deploy.includes('  netlify:'));
  assert.ok(deploy.includes("inputs.push_deploy == 'PUSH DEPLOY'"));
  assert.ok(deploy.includes('provider_order:["netlify"]'));
});

test('Netlify readiness is blocked without required configuration and never deploys during audit', () => {
  const results = auditDeploymentTargets({ NETLIFY_DEPLOY_ENABLED: 'true' });
  assert.deepEqual(results.map((target) => target.name), ['Netlify']);
  assert.equal(results[0].status, 'BLOCKED');
  assert.equal(results[0].deploymentAttempted, false);
});

test('production migration remains single-owner and exact-SHA gated', async () => {
  const { readFile } = await import('node:fs/promises');
  const migration = await readFile(new URL('../.github/workflows/migrate-production.yml', import.meta.url), 'utf8');

  assert.ok(migration.includes('environment: production-migrations'));
  assert.ok(migration.includes('checks: read'));
  assert.ok(migration.includes('inputs.confirmation'));
  assert.ok(migration.includes('== "APPLY"'));
  assert.ok(migration.includes('TARGET_SHA'));
  assert.ok(migration.includes('require-latest-exact-sha-checks.mjs'));
  assert.ok(migration.includes('PRODUCTION_DATABASE_URL'));
  assert.ok(migration.includes('SUPABASE_SESSION_POOLER_HOST'));
  assert.ok(!migration.includes('deployments: read'));

  const policy = await readFile(new URL('../docs/governed-production-release.md', import.meta.url), 'utf8');
  assert.match(policy, /independent required reviewer/i);
  assert.match(policy, /self-review prevention/i);
  assert.match(policy, /Until an\s+administrator verifies those settings/i);

  for (const relativePath of [
    '../docs/operations/production-migrations.md',
    '../docs/CI-CD_githubworkflows/production-migrations.md',
  ]) {
    const operatorGuide = await readFile(new URL(relativePath, import.meta.url), 'utf8');
    assert.match(operatorGuide, /at least one independent reviewer/i);
    assert.match(operatorGuide, /self-review prevention/i);
    assert.doesNotMatch(operatorGuide, /must not require a reviewer/i);
    assert.doesNotMatch(operatorGuide, /Configure no required reviewers/i);
  }

  const legacyRunner = await readFile(new URL('./deploy_production.py', import.meta.url), 'utf8');
  assert.match(legacyRunner, /Direct production release execution is disabled/);
  assert.match(legacyRunner, /Direct database migration execution is disabled/);

  const migrationRunner = await readFile(new URL('../src/db/migrate.ts', import.meta.url), 'utf8');
  assert.ok(migrationRunner.includes("searchParams.get('sslmode') !== 'verify-full'"));
  assert.ok(migrationRunner.includes("searchParams.get('sslaccept') !== 'strict'"));
});

test('Netlify is the only active default deployment target', () => {
  const results = auditDeploymentTargets({});
  const defaults = results.filter((target) => target.default);
  assert.deepEqual(defaults.map((target) => target.name), ['Netlify']);
  assert.deepEqual(defaults.map((target) => target.role), ['sole-application-hosting-target']);
  assert.ok(defaults.every((target) => target.status === 'DISABLED'));
});

test('Netlify publishes the static app and compiled Fastify server without shadowing API routes', async () => {
  const netlify = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  const command = netlify.match(/^\s*command\s*=\s*"([^"]+)"/m)?.[1] ?? '';
  assert.ok(command.includes('npm run build:web'));
  assert.ok(command.indexOf('npm run build:server') > command.indexOf('npm run build:web'));
  assert.ok(netlify.includes('publish = "dist"'));
  assert.ok(netlify.includes('includedFiles = ['));
  assert.ok(netlify.includes('"dist/index.html"'));
  assert.equal(netlify.includes('from = "/*"'), false);
});


test('Netlify release builds its exact source before deploy and never publishes unused GHCR images', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy-platforms.yml', import.meta.url), 'utf8');
  const netlifyJob = workflow.slice(workflow.indexOf('  netlify:'));
  const buildIndex = netlifyJob.indexOf('netlify build --context production');
  const outputCheckIndex = netlifyJob.indexOf('test -s dist/index.html');
  const deployIndex = netlifyJob.indexOf('netlify deploy --prod');
  assert.ok(buildIndex >= 0, 'Netlify build must execute');
  assert.equal(netlifyJob.includes('netlify build --context production --site'), false, 'build command must not use unsupported --site flag');
  assert.equal(netlifyJob.split('netlify build').length - 1, 1, 'production build must execute exactly once');
  assert.ok(outputCheckIndex > buildIndex, 'built static output must be checked after build');
  assert.ok(deployIndex > outputCheckIndex, 'deployment must occur only after successful build and output check');
  assert.equal(workflow.includes('docker/build-push-action'), false);
  assert.equal(workflow.includes('docker/login-action'), false);
  assert.equal(workflow.includes('ghcr.io/'), false);
  assert.equal(workflow.includes('packages: write'), false);
  assert.equal(workflow.includes('artifacts.images'), false);
  assert.ok(workflow.includes('artifacts:{application:{provider:"netlify"'));
});
