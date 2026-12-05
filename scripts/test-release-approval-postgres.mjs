#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { buildManifestEnvelope, PROVIDER_ORDER } from './release-control-plane.mjs';

const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (process.env.RYANAI_DISPOSABLE_DB !== '1') {
  throw new Error('Refusing release-approval PostgreSQL tests unless RYANAI_DISPOSABLE_DB=1.');
}
if (!connectionString) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required.');
const databaseUrl = new URL(connectionString);
if (!['127.0.0.1', 'localhost', '::1'].includes(databaseUrl.hostname) || databaseUrl.pathname !== '/postgres') {
  throw new Error('Refusing release-approval tests: expected the disposable loopback Supabase postgres database.');
}

const { Pool } = pg;
const pool = new Pool({ connectionString, max: 6 });
const sha = 'a'.repeat(40);
const ownerActor = 'ryanai-owner-test-actor';

function hashRequest(releaseId, commitSha = sha, environment = 'staging') {
  return createHash('sha256')
    .update([releaseId, commitSha.toLowerCase(), 'main', environment, PROVIDER_ORDER.join(',')].join('\n'), 'utf8')
    .digest('hex');
}

async function createApproval({ releaseId = 'release-' + randomUUID(), commitSha = sha, expired = false, requestHash = null } = {}) {
  const id = randomUUID();
  // Keep the schema invariant (expires_at > requested_at) even for an
  // already-expired fixture: both timestamps are in the past, in order.
  const requestedAt = new Date(Date.now() - (expired ? 120_000 : 0));
  const expiresAt = new Date(requestedAt.getTime() + (expired ? 60_000 : 15 * 60_000));
  const digest = requestHash ?? hashRequest(releaseId, commitSha);
  await pool.query(
    `INSERT INTO public.release_approvals
      (approval_id, release_id, commit_sha, branch, target_environment, provider_order,
       request_hash, requested_by, status, requested_at, expires_at)
     VALUES ($1,$2,$3,'main','staging',$4,$5,$8,'pending',$6,$7)`,
    [id, releaseId, commitSha, [...PROVIDER_ORDER], digest, requestedAt, expiresAt, ownerActor],
  );
  await pool.query(
    `UPDATE public.release_approvals
       SET status='approved', decided_by=$2, decided_at=clock_timestamp(),
           reason='RyanAI owner authorized exact candidate.'
     WHERE approval_id=$1`,
    [id, ownerActor],
  );
  return { id, releaseId, commitSha, expiresAt };
}

function manifestFor(approval, overrides = {}) {
  const releaseId = overrides.releaseId ?? approval.releaseId;
  const commitSha = overrides.commitSha ?? approval.commitSha;
  const manifest = {
    schema_version: '1.0.0',
    release_id: releaseId,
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
      approval_status: 'APPROVED',
      approved_by: ownerActor,
      approval_ref: approval.id,
      provider_order: [...PROVIDER_ORDER],
    },
    artifacts: {
      images: {
        api: {
          ref: 'registry.example/ryanai-api@sha256:' + 'b'.repeat(64),
          digest: 'sha256:' + 'b'.repeat(64),
        },
      },
    },
    required_checks: [{
      name: 'postgres-release-approval-integration',
      conclusion: 'success',
      commit_sha: commitSha,
    }],
    ...overrides.payload,
  };
  const envelope = buildManifestEnvelope(manifest);
  return { manifest, envelope };
}

async function insertManifest(approval, overrides = {}) {
  const { manifest, envelope } = manifestFor(approval, overrides);
  await pool.query(
    `INSERT INTO public.release_manifests
      (release_id, manifest_sha256, commit_sha, branch, target_environment, provider_order,
       approved_by, approval_ref, gate_status, manifest_payload, canonical_payload, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PASSED',$9::jsonb,$10,$11::timestamptz)`,
    [
      manifest.release_id, envelope.manifestSha256, manifest.source.commit_sha,
      manifest.source.branch, manifest.source.target_environment, [...PROVIDER_ORDER],
      manifest.governance.approved_by, manifest.governance.approval_ref,
      JSON.stringify(envelope.payload), envelope.canonicalPayload, manifest.created_at,
    ],
  );
}

test('database trigger consumes an exact approved manifest exactly once', async () => {
  const approval = await createApproval();
  await insertManifest(approval);
  const result = await pool.query(
    'SELECT status, consumed_at, commit_sha, request_hash, requested_by, decided_by FROM public.release_approvals WHERE approval_id=$1',
    [approval.id],
  );
  assert.equal(result.rows[0].status, 'approved');
  assert.ok(result.rows[0].consumed_at instanceof Date);
  assert.equal(result.rows[0].commit_sha.trim(), sha);
  assert.equal(result.rows[0].request_hash.trim(), hashRequest(approval.releaseId));
  assert.equal(result.rows[0].requested_by, ownerActor);
  assert.equal(result.rows[0].decided_by, ownerActor, 'single owner may request and authorize the release');
  await assert.rejects(() => insertManifest(approval), /valid, unused, exact-candidate human approval/);
});

test('two concurrent inserts cannot consume the same approval twice', async () => {
  const approval = await createApproval();
  const { manifest, envelope } = manifestFor(approval);
  const values = [
    manifest.release_id, envelope.manifestSha256, manifest.source.commit_sha,
    manifest.source.branch, manifest.source.target_environment, [...PROVIDER_ORDER],
    manifest.governance.approved_by, manifest.governance.approval_ref,
    JSON.stringify(envelope.payload), envelope.canonicalPayload, manifest.created_at,
  ];
  const sql = `INSERT INTO public.release_manifests
    (release_id, manifest_sha256, commit_sha, branch, target_environment, provider_order,
     approved_by, approval_ref, gate_status, manifest_payload, canonical_payload, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PASSED',$9::jsonb,$10,$11::timestamptz)`;
  const clients = await Promise.all([pool.connect(), pool.connect()]);
  try {
    const outcomes = await Promise.allSettled(clients.map(client => client.query(sql, values)));
    assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter(x => x.status === 'rejected').length, 1);
    const rejected = outcomes.find(x => x.status === 'rejected');
    assert.match(String(rejected.reason?.message), /valid, unused, exact-candidate human approval/);
    const state = await pool.query('SELECT consumed_at FROM public.release_approvals WHERE approval_id=$1', [approval.id]);
    assert.ok(state.rows[0].consumed_at instanceof Date);
  } finally {
    clients.forEach(client => client.release());
  }
});

test('manifest with a different source SHA is rejected without consuming approval', async () => {
  const approval = await createApproval();
  await assert.rejects(() => insertManifest(approval, { commitSha: 'c'.repeat(40) }), /valid, unused, exact-candidate human approval/);
  const state = await pool.query('SELECT consumed_at FROM public.release_approvals WHERE approval_id=$1', [approval.id]);
  assert.equal(state.rows[0].consumed_at, null);
});

test('expired approval cannot authorize a manifest', async () => {
  const approval = await createApproval({ expired: true });
  await assert.rejects(() => insertManifest(approval), /valid, unused, exact-candidate human approval/);
  const state = await pool.query('SELECT consumed_at FROM public.release_approvals WHERE approval_id=$1', [approval.id]);
  assert.equal(state.rows[0].consumed_at, null);
});

test('consumed approval remains immutable except for the trigger-owned consumption transition', async () => {
  const approval = await createApproval();
  await insertManifest(approval);
  await assert.rejects(
    () => pool.query('UPDATE public.release_approvals SET reason=\'tampered\' WHERE approval_id=$1', [approval.id]),
    /release approval mutation is not an allowed state transition/,
  );
  await assert.rejects(
    () => pool.query('DELETE FROM public.release_approvals WHERE approval_id=$1', [approval.id]),
    /release_approvals are retained for audit; deletion is prohibited/,
  );
});

test.after(async () => {
  await pool.end();
});
