import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const packageText = readFileSync(new URL('package.json', root), 'utf8');
const packageJson = JSON.parse(packageText);
const compose = readFileSync(new URL('docker-compose.yml', root), 'utf8');
const migrationRunner = readFileSync(new URL('src/db/migrate.ts', root), 'utf8');
const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8');
const apiDockerfile = readFileSync(new URL('Dockerfile.api', root), 'utf8');
const launcher = readFileSync(new URL('src/server/launcher.ts', root), 'utf8');

function composeServiceBlock(name) {
  const lines = compose.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.ok(start >= 0, `Expected Compose service ${name}.`);
  let end = start + 1;
  while (end < lines.length && !/^  [A-Za-z0-9_-]+:\s*$/.test(lines[end])) end += 1;
  return lines.slice(start, end).join('\n');
}

test('docker:up applies committed migrations to the isolated Compose database before API startup', () => {
  assert.equal(packageText.split('"validate":').length - 1, 1, 'package.json must define the validate script exactly once.');
  assert.equal(
    packageJson.scripts['docker:up'],
    'docker compose --profile migrations run --build --rm migrate && docker compose --profile migrations run --build --rm migrate-audiobook && docker compose up --build --detach --wait',
  );
  const migrationStart = compose.indexOf('  migrate:');
  const apiStart = compose.indexOf('  api:', migrationStart);
  assert.ok(migrationStart >= 0 && apiStart > migrationStart, 'Compose must define the migration service before API.');
  const migrationService = compose.slice(migrationStart, apiStart);
  assert.ok(migrationService.includes('profiles: [migrations, workers]'));
  assert.ok(migrationService.includes('NODE_ENV: test'));
  assert.ok(migrationService.includes('@postgres:5432/ryanai_db'), 'Migration target must be the disposable Compose Postgres service.');
  assert.ok(migrationService.includes('condition: service_healthy'));
  const audiobookMigration = composeServiceBlock('migrate-audiobook');
  assert.ok(audiobookMigration.includes('audiobook-postgres:5432/audiobook'));
  assert.ok(audiobookMigration.includes('RYANAI_DISPOSABLE_DB: "1"'));
  assert.ok(audiobookMigration.includes('scripts/verify-node-ca.sh'));
  assert.ok(audiobookMigration.includes('node_modules/prisma/build/index.js'));
  assert.ok(audiobookMigration.includes('--schema=prisma/audiobook/schema.prisma'));
  assert.ok(audiobookMigration.includes('condition: service_healthy'));
  assert.ok(dockerfile.includes('FROM node:24-alpine AS migrate'));
  assert.ok(dockerfile.includes('dist/migrate/db/migrate.js'));
});

test('local Compose API cannot be redirected from the disposable primary database', () => {
  const databaseDockerfile = readFileSync(new URL('Dockerfile.database', root), 'utf8');
  assert.ok(databaseDockerfile.includes('FROM pgvector/pgvector:pg17 AS supabase-postgres'));
  assert.match(databaseDockerfile, /FROM postgres:18 AS neon-postgres/);
  assert.match(databaseDockerfile, /FROM mongo:8.0 AS mongodb/);
  const mongoHealthcheck = readFileSync(new URL('scripts/docker-healthchecks/mongodb.sh', root), 'utf8');
  assert.match(mongoHealthcheck, /--username "\$MONGO_INITDB_ROOT_USERNAME"/);
  assert.match(mongoHealthcheck, /--password "\$MONGO_INITDB_ROOT_PASSWORD"/);
  assert.match(mongoHealthcheck, /--authenticationDatabase admin/,
    'MongoDB image health must authenticate using runtime credentials.');
  const mongoService = composeServiceBlock('mongodb');
  assert.ok(mongoService.includes('--username "$$MONGO_INITDB_ROOT_USERNAME"') && mongoService.includes('--password "$$MONGO_INITDB_ROOT_PASSWORD"') && mongoService.includes('--authenticationDatabase admin'),
    'Compose MongoDB health must authenticate using container runtime credentials.');

  const apiService = composeServiceBlock('api');
  assert.ok(
    apiService.includes('DATABASE_URL: postgresql://ryanai:${DB_PASSWORD:?Set DB_PASSWORD in .env}@postgres:5432/ryanai_db'),
    'Local API must use the disposable Compose PostgreSQL service.',
  );
  assert.doesNotMatch(
    apiService,
    /RYANAI_PRIMARY_DATABASE_URL|\$\{DATABASE_URL:/,
    'Local Compose must not allow .env overrides to redirect primary database access to a hosted target.',
  );
  assert.ok(apiService.includes('AUDIOBOOK_DATABASE_URL: postgresql://audiobook:'), 'Neon-compatible audiobook store must remain independently configured.');
  assert.ok(apiService.includes('MONGODB_URI: mongodb://'), 'MongoDB documents store must remain independently configured.');
});

test('dedicated Studio worker image includes the canonical database manifest required at runtime', () => {
  const workerDockerfile = readFileSync(new URL('Dockerfile.studio-worker', root), 'utf8');
  const workerRuntimeStart = workerDockerfile.indexOf('FROM node:24-alpine AS studio-worker');
  assert.ok(workerRuntimeStart >= 0, 'Dedicated Studio worker runtime stage must exist.');
  const workerRuntime = workerDockerfile.slice(workerRuntimeStart);
  assert.ok(
    workerRuntime.includes('COPY --chown=node:node database.yml ./database.yml'),
    'Studio worker runtime must include database.yml at /app/database.yml for databaseConfig.ts.',
  );
  const compose = readFileSync(new URL('docker-compose.yml', root), 'utf8');
  const workerServiceStart = compose.indexOf('  studio-worker:');
  const workerServiceEnd = compose.indexOf('\n  mcp-server:', workerServiceStart);
  const workerService = compose.slice(workerServiceStart, workerServiceEnd);
  assert.ok(
    workerService.includes('RYANAI_LOCAL_COMPOSE: "true"'),
    'Studio worker must explicitly opt into the isolated local Compose database URL.',
  );
  assert.ok(
    workerRuntime.includes('CMD ["sh", "-c", "exec sh scripts/verify-node-ca.sh node dist/server/server/engineering/studioWorker.js"]'),
    'Studio worker must retain its verified-CA startup wrapper.',
  );
});

test('Compose dependent services wait for API readiness while liveness remains independently available', () => {
  const apiService = composeServiceBlock('api');
  assert.ok(apiService.includes("fetch('http://127.0.0.1:3000/readyz'"), 'API container health must represent dependency readiness for Compose startup ordering.');
  assert.ok(launcher.includes("fastify.get('/livez', livenessCheck)"));
  assert.ok(launcher.includes("fastify.get('/health', livenessCheck)"));
  assert.ok(launcher.includes("fastify.get('/readyz', healthCheck)"));
  for (const serviceName of ['web:', 'mcp-server:']) {
    const service = composeServiceBlock(serviceName.replace(/:$/, ''));
    assert.ok(service.includes('api:\n        condition: service_healthy'), serviceName + ' must wait for the API readiness health state.');
  }
});

test('dedicated Comms readiness checks only its own durable dependencies', () => {
  const commsService = composeServiceBlock('comms');
  const dockerComms = apiDockerfile.slice(apiDockerfile.indexOf('FROM api-runtime AS comms'));
  assert.ok(launcher.includes("if (runtimeRole === 'comms')"));
  assert.ok(launcher.includes("service: 'ryanai-comms'"));
  assert.ok(launcher.includes('serviceStatus.communications = schema.communications'));
  assert.ok(launcher.includes('!serviceStatus.communications'), 'Comms readiness must require its communication tables.');
  assert.ok(launcher.includes("await dbPool.query('SELECT 1')"));
  assert.ok(launcher.includes('await fastify.runtimeStateStore.ping()'));
  assert.ok(dockerComms.includes("+'/readyz'"), 'Comms health must use role-aware readiness, not liveness.');
  assert.ok(commsService.includes('api:\n        condition: service_started'), 'Comms must not wait for API-only worker readiness.');
  assert.ok(commsService.includes('postgres:\n        condition: service_healthy'));
  assert.ok(commsService.includes('redis:\n        condition: service_healthy'));
});

test('MCPJungle services are isolated to the CI-only Compose profile', () => {
  const proxy = composeServiceBlock('mcp-proxy');
  const database = composeServiceBlock('mcpjungle-db');
  const gateway = composeServiceBlock('mcpjungle');
  const edge = composeServiceBlock('cloudflared');
  for (const service of [proxy, database, gateway]) {
    assert.match(service, /profiles:\s*\[ci-mcp-gateway\]/);
    assert.doesNotMatch(service, /profiles:\s*\[mcp-gateway\]/);
  }
  assert.match(edge, /profiles:\s*\[cloudflare-edge\]/);
  assert.match(edge, /mcpjungle:\n        condition: service_started/);
  assert.match(compose, /Do not activate while MCPJungle uses a static CI token/);
});
test('static MCPJungle proxy is explicitly limited to disposable CI smoke tests', () => {
  const proxyService = composeServiceBlock('mcp-proxy');
  assert.ok(compose.includes('# CI-only smoke-test bridge: it pins one delegated JWT (maximum 120 seconds).'));
  assert.ok(compose.includes('# A refresh-capable broker is required before any persistent MCPJungle runtime.'));
  const caddyfile = readFileSync(new URL('Caddyfile', root), 'utf8');
  assert.ok(caddyfile.includes('{$MCP_PROXY_DELEGATION_TOKEN}'), 'Current Caddy bridge pins one token rather than refreshing per request.');
  const delegation = readFileSync(new URL('mcp-server/delegation.js', root), 'utf8');
  assert.ok(delegation.includes('const MAX_TTL_SECONDS = 120'));
  const readme = readFileSync(new URL('README.md', root), 'utf8');
  assert.ok(readme.includes('refresh-capable delegated-token broker is required'));
  const architecture = readFileSync(new URL('docs/architecture/MCP_DELEGATED_RUNTIME.md', root), 'utf8');
  assert.ok(architecture.includes('It is not a supported persistent local or hosted gateway design'));
});

test('MCP Compose default allowlist contains only tools available in the dedicated image', () => {
  const mcpService = composeServiceBlock('mcp-server');
  const allowlistLine = mcpService.split('\n').find((line) => line.trimStart().startsWith('RYANAI_MCP_ENABLED_TOOLS:'));
  assert.ok(allowlistLine, 'MCP service must declare an explicit default tool allowlist.');
  const defaultTools = allowlistLine.slice(allowlistLine.indexOf(':-') + 2).replaceAll('}', '').split(',');
  assert.deepEqual(
    defaultTools.map((name) => name.trim()).sort(),
    ['platform_health', 'ryanai_stack_manifest'].sort(),
    'The dedicated image has no .git metadata or Git CLI, so repository_status must not be enabled by default.',
  );
  const mcpDockerfile = readFileSync(new URL('Dockerfile.mcp', root), 'utf8');
  const runtime = mcpDockerfile.slice(mcpDockerfile.indexOf('FROM node:24-alpine AS mcp-server'));
  assert.equal(runtime.includes('apk add --no-cache git'), false);
  assert.equal(runtime.includes('.git'), false);
});

test('MCP platform health targets the API service readiness endpoint inside Compose', () => {
  const mcpService = composeServiceBlock('mcp-server');
  assert.ok(mcpService.includes('RYANAI_API_BASE_URL: http://api:3000'));
  assert.ok(
    mcpService.includes('RYANAI_API_HEALTH_URL: http://api:3000/readyz'),
    'MCP platform_health must probe the API readiness endpoint, not localhost inside the MCP container.',
  );
  assert.equal(
    mcpService.split('RYANAI_API_HEALTH_URL:').length - 1,
    1,
    'MCP service must define exactly one API health URL to avoid duplicate YAML environment keys.',
  );
  const healthUrl = readFileSync(new URL('../mcp-server/health-url.js', import.meta.url), 'utf8');
  assert.ok(healthUrl.includes('requested.origin !== configured.origin || requested.pathname !== configured.pathname'));
});

test('application startup remains DDL-free; migration is a separate one-shot container', () => {
  assert.ok(migrationRunner.includes('Application startup performs read-only schema readiness checks and never'));
  assert.ok(migrationRunner.includes("if (process.env.NODE_ENV !== 'production')"));
  assert.ok(migrationRunner.includes('await runPrismaMigration(undefined);'));
  assert.doesNotMatch(packageJson.scripts.start, /migrate deploy|db:migrate/);
});
