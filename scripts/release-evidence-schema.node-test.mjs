import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const releaseEvidence = schema.match(/^model ReleaseEvidence \{[\s\S]*?^\}/m)?.[0] ?? '';
const ALIGNMENT_MIGRATION = '../prisma/migrations/20261204100000_release_evidence_schema_alignment/migration.sql';

test('ReleaseEvidence declares the TEXT columns the control-plane migration created', () => {
  assert.match(releaseEvidence, /provider\s+String\s+@db\.Text\b/);
  assert.match(releaseEvidence, /eventType\s+String\s+@map\("event_type"\)\s+@db\.Text\b/);
});

test('ReleaseEvidence manifest relation keeps the constraint name the migration created', () => {
  assert.match(releaseEvidence, /@relation\(fields: \[releaseId, manifestSha256\][^)]*map: "release_evidence_manifest_hash_fkey"\)/);
});

test('a forward migration removes the redundant single-column release_id foreign key', async () => {
  const sql = await readFile(new URL(ALIGNMENT_MIGRATION, import.meta.url), 'utf8');
  assert.match(sql, /ALTER TABLE public\.release_evidence\s+DROP CONSTRAINT IF EXISTS release_evidence_release_id_fkey;/);
  assert.doesNotMatch(sql, /DROP CONSTRAINT IF EXISTS release_evidence_manifest_hash_fkey/);
});
