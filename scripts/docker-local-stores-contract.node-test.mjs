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
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL, /AUDIOBOOK_DATABASE_URL:-\$\{NEON_DATABASE_URL:-postgresql:\/\/audiobook:/);
    assert.match(service.environment.AUDIOBOOK_DATABASE_URL_UNPOOLED, /AUDIOBOOK_DATABASE_URL_UNPOOLED:-postgresql:\/\/audiobook:/);
    assert.match(service.environment.MONGODB_URI, /MONGODB_URI:-mongodb:\/\//);
    assert.match(service.environment.MONGODB_URI, /authSource=admin/);
  }
});

test('local-store defaults preserve explicitly configured hosted store URLs', () => {
  for (const serviceName of ['api', 'comms']) {
    const env = local.services[serviceName].environment;
    assert.match(env.AUDIOBOOK_DATABASE_URL, /^\$\{AUDIOBOOK_DATABASE_URL:-/);
    assert.match(env.AUDIOBOOK_DATABASE_URL, /\$\{NEON_DATABASE_URL:-/);
    assert.match(env.MONGODB_URI, /^\$\{MONGODB_URI:-/);
  }
});

test('the normal Compose API does not silently depend on optional database containers', () => {
  assert.equal(base.services.api.depends_on['audiobook-postgres'], undefined);
  assert.equal(base.services.api.depends_on.mongodb, undefined);
  assert.equal(base.services.api.environment.AUDIOBOOK_DATABASE_URL, '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}');
  assert.equal(base.services.api.environment.MONGODB_URI, '${MONGODB_URI:-}');
});
