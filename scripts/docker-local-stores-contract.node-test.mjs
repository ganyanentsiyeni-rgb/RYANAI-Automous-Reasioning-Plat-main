import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const base = parse(readFileSync(new URL('docker-compose.yml', root), 'utf8'));
const local = parse(readFileSync(new URL('docker-compose.local-stores.yml', root), 'utf8'));
const dockerfile = readFileSync(new URL('Dockerfile.database', root), 'utf8');
const dockerWorkflow = parse(readFileSync(new URL('.github/workflows/docker.yml', root), 'utf8'));

test('Dockerfile.database optional store images are explicitly profiled and isolated', () => {
  assert.deepEqual(base.services['audiobook-postgres'].profiles, ['optional-stores']);
  assert.deepEqual(base.services.mongodb.profiles, ['optional-stores']);
  assert.equal(base.services['audiobook-postgres'].build.dockerfile, 'Dockerfile.database');
  assert.equal(base.services['audiobook-postgres'].build.target, 'neon-postgres');
  assert.equal(base.services.mongodb.build.dockerfile, 'Dockerfile.database');
  assert.equal(base.services.mongodb.build.target, 'mongodb');
});

test('local-store overlay wires API and Comms to both optional stores only when explicitly selected', () => {
  for (const serviceName of ['api', 'comms']) {
    const service = local.services[serviceName];
    assert.equal(service.depends_on['audiobook-postgres'].condition, 'service_healthy');
    assert.equal(service.depends_on.mongodb.condition, 'service_healthy');
    if (serviceName === 'api') assert.equal(service.environment.RYANAI_REQUIRE_THREE_DATABASES, 'true');
    if (serviceName === 'api') assert.equal(service.environment.MONGODB_URI.includes('mongodb://'), true);
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL, /^postgresql:\/\/audiobook:.*@audiobook-postgres:5432\/audiobook$/);
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED, /^postgresql:\/\/audiobook:.*@audiobook-postgres:5432\/audiobook$/);
    assert.match(service.environment.MONGODB_URI, /^mongodb:\/\/.*@mongodb:27017\/\?authSource=admin$/);
    assert.equal(service.environment.AUDIOBOOK_DATABASE_URL.includes('${AUDIOBOOK_DATABASE_URL'), false);
    assert.equal(service.environment.AUDIOBOOK_DATABASE_URL.includes('${NEON_DATABASE_URL'), false);
    assert.equal(service.environment.MONGODB_URI.includes('${MONGODB_URI'), false);
    assert.match(service.environment.MONGODB_URI, /authSource=admin/);
  }
});

test('explicit local three-store profile cannot inherit hosted database URLs', () => {
  for (const serviceName of ['api', 'comms']) {
    const env = local.services[serviceName].environment;
    assert.equal(env.AUDIOBOOK_DATABASE_URL.includes('${AUDIOBOOK_DATABASE_URL'), false);
    assert.equal(env.AUDIOBOOK_DATABASE_URL.includes('${NEON_DATABASE_URL'), false);
    assert.equal(env.AUDIOBOOK_DATABASE_URL_UNPOOLED.includes('${AUDIOBOOK_DATABASE_URL_UNPOOLED'), false);
    assert.equal(env.MONGODB_URI.includes('${MONGODB_URI'), false);
    assert.match(env.AUDIOBOOK_DATABASE_URL, /@audiobook-postgres:5432\/audiobook$/);
    assert.match(env.MONGODB_URI, /@mongodb:27017\/\?authSource=admin$/);
  }
});

test('the normal Compose API does not silently depend on optional database containers', () => {
  assert.equal(base.services.api.depends_on['audiobook-postgres'], undefined);
  assert.equal(base.services.api.depends_on.mongodb, undefined);
  assert.equal(base.services.api.environment.AUDIOBOOK_DATABASE_URL, '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}');
  assert.equal(base.services.api.environment.MONGODB_URI, '${MONGODB_URI:-}');
});


test('explicit three-store startup migrates local audiobook storage before API readiness', async () => {
  const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const script = packageJson.scripts['docker:up:three-stores'];
  assert.ok(script, 'A dedicated three-store startup command must exist.');
  assert.equal(
    packageJson.scripts['docker:up'],
    'docker compose --profile migrations run --build --rm migrate && docker compose up --build --detach --wait',
    'The default Docker startup must preserve the existing optional-store contract.',
  );
  assert.match(script, /docker-compose\.local-stores\.yml/);
  assert.match(script, /--profile migrations run --build --rm migrate/);
  assert.match(script, /--profile optional-stores up --build --detach --wait audiobook-postgres mongodb/);
  assert.match(script, /--profile optional-stores --profile migrations run --build --rm migrate-audiobook/);
  assert.match(script, /--profile optional-stores up --build --detach --wait$/);

  const migration = local.services['migrate-audiobook'];
  assert.deepEqual(migration.profiles, ['migrations']);
  assert.equal(migration.build.dockerfile, 'Dockerfile');
  assert.equal(migration.build.target, 'migrate');
  assert.deepEqual(migration.command, [
    'node',
    'node_modules/prisma/build/index.js',
    'migrate',
    'deploy',
    '--schema=prisma/audiobook/schema.prisma',
  ]);
  assert.equal(migration.environment.NODE_ENV, 'test');
  assert.match(migration.environment.AUDIOBOOK_DATABASE_URL, /audiobook-postgres:5432\/audiobook/);
  assert.match(migration.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED, /audiobook-postgres:5432\/audiobook/);
  // Only the local AUDIOBOOK_DB_PASSWORD may be interpolated; any other ${...} would be a hosted override.
  const localOnly = (url) => url.replace(/\$\{AUDIOBOOK_DB_PASSWORD:\?[^}]*\}/g, '<local-password>');
  assert.equal(localOnly(migration.environment.AUDIOBOOK_DATABASE_URL).includes('${'), false, 'Audiobook migration must ignore hosted URL overrides.');
  assert.equal(localOnly(migration.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED).includes('${'), false, 'Audiobook migration direct URL must stay local.');
  assert.equal(migration.depends_on['audiobook-postgres'].condition, 'service_healthy');
  assert.equal(migration.restart, 'no');
});


test('Dockerfile.database defines all three expected engine targets and the Supabase auth bootstrap', () => {
  assert.match(dockerfile, /FROM pgvector\/pgvector:pg16 AS supabase-postgres/);
  assert.match(dockerfile, /COPY scripts\/docker-init\/01-supabase-auth-compat\.sql \/docker-entrypoint-initdb\.d\/01-supabase-auth-compat\.sql/);
  assert.match(dockerfile, /FROM postgres:16 AS neon-postgres/);\n  assert.doesNotMatch(dockerfile, /FROM (?:supabase-postgres|postgres) AS neon-postgres/, 'Neon must not inherit the Supabase Auth bootstrap.');
  assert.match(dockerfile, /FROM mongo:9 AS mongodb/);
});

test('Docker CI boots all three local database targets, migrates PostgreSQL schemas and verifies each engine', () => {
  const job = dockerWorkflow.jobs['three-database-runtime'];
  assert.ok(job, 'Docker CI must run a real three-database startup smoke test.');
  assert.deepEqual(job.needs, ['compose-config']);
  const commands = job.steps.map((step) => step.run ?? '').join('\\n');
  assert.match(commands, /docker-compose\.local-stores\.yml/);
  assert.match(commands, /up --build --detach --wait[\s\\\\]+postgres audiobook-postgres mongodb/);
  assert.match(commands, /run --build --rm migrate/);
  assert.match(commands, /run --build --rm migrate-audiobook/);
  assert.match(commands, /public\.users/);
  assert.match(commands, /public\.audiobook_projects/);
  assert.match(commands, /mongosh/);
  assert.match(commands, /up --build --detach --wait api/);
  assert.ok(
    job.steps.some((step) => step.name === 'Verify API and AgentRun three-store readiness'),
    'The three-store readiness verification step must keep its reported label.',
  );
  assert.match(commands, /databaseStores\?\.ready === true/);
  assert.match(commands, /databases\?\.audiobook\?\.schemaReady === true/);
  assert.match(commands, /databases\?\.documents\?\.connected === true/);
  assert.match(commands, /services\?\.agentQueueContract === true/);
  assert.match(commands, /services\?\.paRuntime === true/);
  assert.match(commands, /down --volumes --remove-orphans/);
});


test('AgentRun three-store integration exercises the worker probe helper and reports per-store latency', () => {
  const integration = readFileSync(new URL('scripts/agent-run-three-store.integration.mjs', root), 'utf8');
  assert.match(integration, /import\('\.\.\/dist\/server\/agent\/agentRunDatabaseStores\.js'\)/);
  assert.match(integration, /probeAgentRunDatabaseStores\(\{ primary, audiobook, documents \}\)/);
  assert.match(integration, /workerStoreProbes/);
  assert.match(integration, /Number\.isFinite\(probe\.latencyMs\)/);
  assert.match(integration, /parallel_read_only_round_trip/);
});

test('Docker CI cleanup and failure logs select the optional-store profiles the overlay depends on', () => {
  const job = dockerWorkflow.jobs['three-database-runtime'];
  const cleanup = job.steps.find((step) => step.name === 'Remove disposable database containers and volumes');
  const logs = job.steps.find((step) => step.name === 'Show database and API logs on failure');
  assert.ok(cleanup, 'Cleanup step must exist.');
  assert.ok(logs, 'Failure log step must exist.');
  // Without these profiles Compose rejects the overlay: api depends on profile-gated audiobook-postgres/mongodb.
  assert.match(cleanup.run, /--profile optional-stores --profile migrations[\s\S]*down --volumes --remove-orphans/);
  assert.match(logs.run, /--profile optional-stores/);
  // Scratch credentials must be removed even when teardown itself fails.
  assert.match(cleanup.run, /set \+e/);
  assert.match(cleanup.run, /rm -f \.env/);
});

test('local Prisma runner records the baseline marker only for explicitly disposable local databases', () => {
  const runner = readFileSync(new URL('src/db/migrate.ts', root), 'utf8');
  const marker = '20261014000000_supabase_platform_baseline';
  // The guard is the verified bootstrap-only state: Supabase auth exists, no Prisma ledger, no public tables.
  assert.match(runner, /RYANAI_DISPOSABLE_DB !== '1'/, 'The baseline requires an explicit disposable-database marker.');
  assert.match(runner, /127\.0\.0\.1.*localhost.*::1.*postgres/, 'The baseline accepts only loopback or the private Compose Postgres service.');
  assert.equal(base.services.migrate.environment.RYANAI_DISPOSABLE_DB, '1', 'Compose migration service must explicitly identify its disposable target.');
  assert.match(runner, /to_regclass\('auth\.users'\) is not null/);
  assert.match(runner, /to_regclass\('public\._prisma_migrations'\) is null/);
  assert.match(runner, /not exists \(select 1 from pg_tables where schemaname = 'public'\)/);
  assert.match(runner, new RegExp(`SUPABASE_BASELINE_MIGRATION = '${marker}'`));
  assert.match(runner, /\['migrate', 'resolve', '--applied', SUPABASE_BASELINE_MIGRATION\]/);

  // Ordering: the guarded resolve must run before deploy, and only inside the non-production branch.
  const branchStart = runner.indexOf("if (process.env.NODE_ENV !== 'production') {");
  const branchEnd = runner.indexOf('return;', branchStart);
  assert.ok(branchStart >= 0 && branchEnd > branchStart, 'Non-production branch must exist.');
  const branch = runner.slice(branchStart, branchEnd);
  const resolveIndex = branch.indexOf('recordSupabaseBaselineIfBootstrapOnly(originalDatabaseUrl)');
  const deployIndex = branch.indexOf('runPrismaMigration(undefined)');
  assert.ok(resolveIndex >= 0, 'Non-production branch must record the baseline before deploying.');
  assert.ok(deployIndex > resolveIndex, 'Baseline recording must precede migrate deploy.');
  assert.equal(runner.includes('recordSupabaseBaselineIfBootstrapOnly(resolution'), false, 'Production path must never record the baseline.');

  // The marker must stay DDL-free, otherwise recording it could hide schema changes.
  const markerSql = readFileSync(new URL(`prisma/migrations/${marker}/migration.sql`, root), 'utf8');
  assert.doesNotMatch(markerSql, /\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|GRANT|REVOKE)\b/i);
});

test('compose migrate service keeps the image CMD so the CA-verification wrapper still runs', () => {
  assert.equal(base.services.migrate.command, undefined, 'Overriding command would bypass scripts/verify-node-ca.sh.');
});
