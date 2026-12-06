#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildManifestEnvelope, storeManifest, PROVIDER_ORDER } from './release-control-plane.mjs';

const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (process.env.RYANAI_DISPOSABLE_DB !== '1') {
  throw new Error('Refusing release-manifest PostgreSQL tests unless RYANAI_DISPOSABLE_DB=1.');
}
if (!connectionString) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required.');
const databaseUrl = new URL(connectionString);
if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
    || !['127.0.0.1', 'localhost', '::1'].includes(databaseUrl.hostname.replace(/^\[|\]$/g, ''))
    || !Number.isInteger(Number(databaseUrl.port))
    || Number(databaseUrl.port) <= 1024
    || Number(databaseUrl.port) === 5432
    || databaseUrl.pathname !== '/postgres') {
  throw new Error('Refusing release-manifest tests: expected the loopback disposable Supabase PostgreSQL service on its allocated port and postgres database.');
}

const { Pool } = pg;
const pool = new Pool({ connectionString, max: 4 });
const commitSha = 'a'.repeat(40);

function manifestFor(overrides = {}) {
  const manifest = {
    schema_version: '1.0.0',
    release_id: 'release-' + randomUUID(),
    created_at: new Date().toISOString(),
    source: {
      repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
      commit_sha: commitSha,
      branch: 'main',
      target_environment: 'staging',
    },
    gate_status: 'PASSED',
    governance: {
      policy_engine: 'RyanAI',
      authorization_mode: 'operator_dispatch',
      provider_order: [...PROVIDER_ORDER],
    },
    artifacts: {
      images: {
        api: {
          ref: 'ghcr.io/ryanai/api@sha256:' + 'b'.repeat(64),
          digest: 'sha256:' + 'b'.repeat(64),
        },
      },
    },
    required_checks: [{
      name: 'postgres-release-manifest-integration',
      conclusion: 'success',
      commit_sha: commitSha,
    }],
    ...overrides,
  };
  return manifest;
}

test('operator-dispatch manifest persists with exact SHA and no separate approval record', async () => {
  const manifest = manifestFor();
  const expected = buildManifestEnvelope(manifest);
  const stored = await storeManifest(pool, manifest);
  assert.equal(stored.release_id, manifest.release_id);
  assert.equal(stored.manifest_sha256, expected.manifestSha256);

  const result = await pool.query(
    `SELECT release_id, manifest_sha256, commit_sha, approved_by, approval_ref,
            manifest_payload, canonical_payload
       FROM public.release_manifests WHERE release_id = $1`,
    [manifest.release_id],
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].release_id, manifest.release_id);
  assert.equal(result.rows[0].manifest_sha256.trim(), expected.manifestSha256);
  assert.equal(result.rows[0].commit_sha.trim(), commitSha);
  assert.equal(result.rows[0].approved_by, null);
  assert.equal(result.rows[0].approval_ref, null);
  assert.equal(result.rows[0].manifest_payload.governance.authorization_mode, 'operator_dispatch');
  assert.equal(result.rows[0].canonical_payload, expected.canonicalPayload);
});

test('manifest rejects any required check that does not match the candidate SHA', async () => {
  const manifest = manifestFor({
    required_checks: [{
      name: 'postgres-release-manifest-integration',
      conclusion: 'success',
      commit_sha: 'c'.repeat(40),
    }],
  });
  await assert.rejects(
    () => storeManifest(pool, manifest),
    /every uniquely named required check must be successful on the exact source SHA/,
  );
  const result = await pool.query(
    'SELECT count(*)::int AS count FROM public.release_manifests WHERE release_id = $1',
    [manifest.release_id],
  );
  assert.equal(result.rows[0].count, 0, 'invalid candidate must not create a release manifest');
});

test('manifest identity is immutable and duplicate release IDs are rejected', async () => {
  const manifest = manifestFor();
  await storeManifest(pool, manifest);
  await assert.rejects(() => storeManifest(pool, manifest));
});

test.after(async () => {
  await pool.end();
});
