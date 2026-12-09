import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const compose = readFileSync(new URL('docker-compose.yml', root), 'utf8');
const migrationRunner = readFileSync(new URL('src/db/migrate.ts', root), 'utf8');
const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8');

test('docker:up applies committed migrations to the isolated Compose database before API startup', () => {
  assert.equal(
    packageJson.scripts['docker:up'],
    'docker compose --profile migrations run --build --rm migrate && docker compose up --build --detach --wait',
  );
  const migrationService = compose.split(/^  migrate:\\s*$/m)[1]?.split(/^  api:\\s*$/m)[0] ?? '';
  assert.match(migrationService, /profiles:\\s*\\[migrations, workers\\]/);
  assert.match(migrationService, /NODE_ENV:\\s*test/);
  assert.match(migrationService, /DATABASE_URL:\\s*postgresql:\\/\\/ryanai:\\$\\{DB_PASSWORD[^\\n]*@postgres:5432\\/ryanai_db/);
  assert.match(migrationService, /condition: service_healthy/);
  assert.match(dockerfile, /FROM node:24-alpine AS migrate/);
  assert.match(dockerfile, /target: migrate|CMD \\["sh", "-c", "exec sh scripts\\/verify-node-ca\\.sh node dist\\/migrate\\/db\\/migrate\\.js"\\]/);
});

test('application startup remains DDL-free; migration is a separate one-shot container', () => {
  assert.match(migrationRunner, /Application startup performs read-only schema readiness checks and never\\s+\\* applies DDL/);
  assert.match(migrationRunner, /if \\(process\\.env\\.NODE_ENV !== 'production'\\) \\{\\s+await runPrismaMigration\\(undefined\\);/);
  assert.doesNotMatch(packageJson.scripts.start, /migrate deploy|db:migrate/);
});
