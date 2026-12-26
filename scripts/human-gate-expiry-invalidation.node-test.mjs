import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../prisma/migrations/20261226180000_human_gate_expiry_invalidation_immutable/migration.sql', import.meta.url),
  'utf8',
);

test('HumanGate expiry cannot be extended or rewritten after creation', () => {
  assert.match(migration, /NEW\.expires_at IS DISTINCT FROM OLD\.expires_at/);
  assert.match(migration, /HumanGate expiry is immutable/);
  assert.match(migration, /BEFORE UPDATE ON public\.human_gates/);
});

test('HumanGate invalidation is permanent and cannot be cleared or rewritten', () => {
  assert.match(migration, /OLD\.invalidated_at IS NOT NULL[\s\S]*?NEW\.invalidated_at IS DISTINCT FROM OLD\.invalidated_at/);
  assert.match(migration, /HumanGate invalidation is permanent/);
  assert.match(migration, /NEW\.status = 'invalidated'/);
  assert.match(migration, /NEW\.invalidated_at := clock_timestamp\(\)/);
  assert.match(migration, /NEW\.invalidated_at IS NOT NULL/);
  assert.match(migration, /invalidated status/);
});
