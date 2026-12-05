import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const baseEnv = {
  ...process.env,
  DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'disposable-guard-test-placeholder',
  RYANAI_DISPOSABLE_DB: '1',
  RYANAI_DISPOSABLE_SUPABASE: '1',
};

const cases = [
  {
    name: 'lease concurrency integration guard',
    args: ['scripts/test-comms-attachment-leases.integration.mjs'],
  },
  {
    name: 'scanner integration guard',
    args: ['--import', 'tsx/esm', 'scripts/test-comms-attachment-scanner.integration.ts'],
  },
];

for (const testCase of cases) {
  const result = spawnSync(process.execPath, testCase.args, {
    cwd: process.cwd(),
    env: baseEnv,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0, `${testCase.name} must reject PostgreSQL port 5432`);
  assert.match(
    result.stderr,
    /DATABASE_URL must target (?:loopback disposable Supabase PostgreSQL on its dynamically assigned port|the local disposable Supabase PostgreSQL service on loopback, using its allocated port and postgres database)\./,
    `${testCase.name} must explain the required disposable database port`,
  );
}

process.stdout.write('Disposable database port guards rejected the wrong PostgreSQL port in both integration scripts.\n');
