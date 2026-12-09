import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const base = parse(readFileSync(new URL('docker-compose.yml', root), 'utf8'));
const local = parse(readFileSync(new URL('docker-compose.local-stores.yml', root), 'utf8'));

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
  assert.equal(migration.environment.AUDIOBOOK_DATABASE_URL.includes('${'), false, 'Audiobook migration must ignore hosted URL overrides.');
  assert.equal(migration.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED.includes('${'), false, 'Audiobook migration direct URL must stay local.');
  assert.equal(migration.depends_on['audiobook-postgres'].condition, 'service_healthy');
  assert.equal(migration.restart, 'no');
});
