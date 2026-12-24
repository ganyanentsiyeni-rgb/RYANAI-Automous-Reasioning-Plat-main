import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const compose = parse(readFileSync(new URL('docker-compose.yml', root), 'utf8'));
const dockerfile = readFileSync(new URL('Dockerfile.database', root), 'utf8');
const dockerWorkflow = parse(readFileSync(new URL('.github/workflows/docker.yml', root), 'utf8'));
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

test('the canonical Compose topology starts all three database engines by default', () => {
  for (const [name, target] of [
    ['postgres', 'supabase-postgres'],
    ['audiobook-postgres', 'neon-postgres'],
    ['mongodb', 'mongodb'],
  ]) {
    const service = compose.services[name];
    assert.ok(service, name + ' must exist in the canonical Compose file');
    assert.equal(service.profiles, undefined, name + ' must not require an opt-in profile');
    assert.equal(service.build.dockerfile, 'Dockerfile.database');
    assert.equal(service.build.target, target);
    assert.ok(service.healthcheck, name + ' must have a runtime health check');
  }
});

test('API and Comms wait for all three stores and use only their local Compose endpoints', () => {
  for (const name of ['api', 'comms']) {
    const service = compose.services[name];
    for (const dependency of ['postgres', 'audiobook-postgres', 'mongodb']) {
      assert.equal(service.depends_on[dependency].condition, 'service_healthy',
        name + ' must wait for healthy ' + dependency);
    }
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL, /^postgresql:\/\/audiobook:.*@audiobook-postgres:5432\/audiobook$/);
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED, /^postgresql:\/\/audiobook:.*@audiobook-postgres:5432\/audiobook$/);
    assert.match(service.environment.MONGODB_URI, /^mongodb:\/\/.*@mongodb:27017\/\?authSource=admin$/);
    assert.equal(service.environment.AUDIOBOOK_DATABASE_URL.includes('${NEON_DATABASE_URL'), false);
    assert.equal(service.environment.MONGODB_URI.includes('${MONGODB_URI'), false);
    if (name === 'api') assert.equal(service.environment.RYANAI_REQUIRE_THREE_DATABASES, 'true');
  }
});

test('Firebase PhoneLink credentials remain runtime-only in the API service', () => {
  const api = compose.services.api.environment;
  assert.equal(api.PHONELINK_FCM_ENABLED, '${PHONELINK_FCM_ENABLED:-false}');
  assert.equal(api.FIREBASE_SERVICE_ACCOUNT_JSON, '${FIREBASE_SERVICE_ACCOUNT_JSON:-}');
  assert.equal(api.PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY, '${PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY:-}');
  const dockerfiles = [
    'Dockerfile', 'Dockerfile.api', 'Dockerfile.database', 'Dockerfile.mcp',
    'Dockerfile.web', 'Dockerfile.UI', 'Dockerfile.studio-worker',
    'Dockerfile.Environment_secrets', 'Dockerfile.CI', 'Dockerfile.ryanai_artifact',
  ].map((name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(dockerfiles, /FIREBASE_SERVICE_ACCOUNT_JSON\s*=/,
    'Firebase service-account values must never be assigned in Dockerfile layers.');
  assert.doesNotMatch(dockerfiles, /(?:ARG|ENV)\s+(?:FIREBASE|PHONELINK)/i,
    'Firebase and PhoneLink configuration must never be baked into Docker build args or environment layers.');
  const databaseDockerfile = readFileSync(new URL('../Dockerfile.database', import.meta.url), 'utf8');
  // Policy applies to executable Dockerfile instructions, not explanatory comments.
  // Comments may document that credentials are intentionally excluded from database images.
  const databaseDockerfileInstructions = databaseDockerfile
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  assert.doesNotMatch(databaseDockerfileInstructions, /FIREBASE|google-services\.json|PHONELINK/i,
    'Database image instructions must remain independent of Firebase and PhoneLink runtime credentials.');
});
test('the local audiobook migration job is in the same Compose topology and profile-gated', () => {
  const migration = compose.services['migrate-audiobook'];
  assert.ok(migration);
  assert.deepEqual(migration.profiles, ['migrations']);
  assert.equal(migration.build.dockerfile, 'Dockerfile');
  assert.equal(migration.build.target, 'migrate');
  assert.deepEqual(migration.command, [
    'sh', 'scripts/verify-node-ca.sh',
    'node', 'node_modules/prisma/build/index.js', 'migrate', 'deploy',
    '--schema=prisma/audiobook/schema.prisma',
  ]);
  assert.equal(migration.environment.NODE_ENV, 'test');
  assert.match(migration.environment.AUDIOBOOK_DATABASE_URL, /audiobook-postgres:5432\/audiobook/);
  assert.equal(migration.depends_on['audiobook-postgres'].condition, 'service_healthy');
  assert.equal(migration.restart, 'no');
});

test('the PostgreSQL 19 MCPJungle volume uses the PostgreSQL 18+ parent data directory', () => {
  assert.deepEqual(compose.services['mcpjungle-db'].volumes, [
    'mcpjungle_data:/var/lib/postgresql',
  ]);
});

test('Dockerfile.database defines the Supabase, Neon audiobook and MongoDB targets with native health checks', () => {
  assert.match(dockerfile, /FROM pgvector\/pgvector:pg17 AS supabase-postgres/);
  assert.match(dockerfile, /FROM postgres:18 AS neon-postgres/);
  assert.match(dockerfile, /FROM mongo:9.0 AS mongodb/);
  assert.match(dockerfile, /COPY scripts\/docker-healthchecks\/postgres\.sh/);
  assert.match(dockerfile, /HEALTHCHECK .*ryanai-postgres-healthcheck/);
  assert.match(dockerfile, /COPY scripts\/docker-healthchecks\/mongodb\.sh/);
  assert.match(dockerfile, /HEALTHCHECK .*ryanai-mongodb-healthcheck/);
  assert.deepEqual(compose.services.postgres.healthcheck.test, ['CMD', 'sh', '/usr/local/bin/ryanai-postgres-healthcheck']);
  assert.deepEqual(compose.services['audiobook-postgres'].healthcheck.test, ['CMD', 'sh', '/usr/local/bin/ryanai-postgres-healthcheck']);
  assert.deepEqual(compose.services.mongodb.healthcheck.test, ['CMD', 'sh', '/usr/local/bin/ryanai-mongodb-healthcheck']);
  const postgresProbe = readFileSync(new URL('scripts/docker-healthchecks/postgres.sh', root), 'utf8');
  const mongoProbe = readFileSync(new URL('scripts/docker-healthchecks/mongodb.sh', root), 'utf8');
  assert.match(postgresProbe, /PGPASSWORD=.*POSTGRES_PASSWORD/);
  assert.match(postgresProbe, /ON_ERROR_STOP=1/);
  assert.match(mongoProbe, /--authenticationDatabase admin/);
  assert.match(mongoProbe, /quit\(db\.adminCommand/);
  assert.match(dockerfile, /COPY scripts\/docker-init\/01-supabase-auth-compat\.sql/);
});

test('Docker CI boots and verifies all three stores and AgentRun in the default topology', () => {
  const job = dockerWorkflow.jobs['three-database-runtime'];
  assert.ok(job);
  const commands = job.steps.map((step) => step.run ?? '').join('\n');
  assert.doesNotMatch(commands, /docker-compose\.local-stores\.yml|optional-stores/);
  assert.match(commands, /up --build --detach --wait[\s\\]+postgres audiobook-postgres mongodb/);
  assert.match(commands, /run --build --rm migrate/);
  assert.match(commands, /run --build --rm migrate-audiobook/);
  assert.match(commands, /public\.users/);
  assert.match(commands, /public\.audiobook_projects/);
  assert.match(commands, /mongosh/);
  assert.match(commands, /up --build --detach --wait api/);
  assert.match(commands, /databaseStores\?\.ready === true/);
  assert.match(commands, /databases\?\.audiobook\?\.schemaReady === true/);
  assert.match(commands, /databases\?\.documents\?\.connected === true/);
  assert.match(commands, /services\?\.agentQueueContract === true/);
  assert.match(commands, /services\?\.paRuntime === true/);
  assert.match(commands, /down --volumes --remove-orphans/);
});

test('the explicit three-store startup command is a compatibility alias for the default full topology', () => {
  assert.match(packageJson.scripts['docker:up'], /run --build --rm migrate/);
  assert.match(packageJson.scripts['docker:up'], /run --build --rm migrate-audiobook/);
  assert.match(packageJson.scripts['docker:up'], /docker compose up --build --detach --wait/);
  assert.equal(packageJson.scripts['docker:up:three-stores'], 'npm run docker:up');
});

test('AgentRun three-store integration measures per-store round-trip latency', () => {
  const integration = readFileSync(new URL('scripts/agent-run-three-store.integration.mjs', root), 'utf8');
  assert.match(integration, /probeAgentRunDatabaseStores\(\{ primary, audiobook, documents \}\)/);
  assert.match(integration, /workerStoreProbes/);
  assert.match(integration, /Number\.isFinite\(probe\.latencyMs\)/);
  assert.match(integration, /parallel_read_only_round_trip/);
});
