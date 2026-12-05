import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for attachment lease integration tests.`);
  return value;
}

function assertDisposableTargets() {
  if (process.env.RYANAI_DISPOSABLE_DB !== '1' || process.env.RYANAI_DISPOSABLE_SUPABASE !== '1') {
    throw new Error('Attachment lease tests require both disposable-database safety flags.');
  }
  const databaseUrl = new URL(required('DATABASE_URL'));
  const databaseHost = databaseUrl.hostname.replace('[', '').replace(']', '').toLowerCase();
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
      || !['127.0.0.1', 'localhost', '::1'].includes(databaseHost)
      || !Number.isInteger(Number(databaseUrl.port))
      || Number(databaseUrl.port) <= 1024
      || Number(databaseUrl.port) > 65535
      || Number(databaseUrl.port) === 5432
      || databaseUrl.pathname !== '/postgres') {
    throw new Error('DATABASE_URL must target loopback disposable Supabase PostgreSQL on its dynamically assigned port.');
  }
  const supabaseUrl = new URL(required('SUPABASE_URL'));
  const apiHost = supabaseUrl.hostname.replace('[', '').replace(']', '').toLowerCase();
  if (!['http:', 'https:'].includes(supabaseUrl.protocol)
      || !['127.0.0.1', 'localhost', '::1'].includes(apiHost)
      || !Number.isInteger(Number(supabaseUrl.port))
      || Number(supabaseUrl.port) <= 1024
      || Number(supabaseUrl.port) > 65535
      || supabaseUrl.username || supabaseUrl.password) {
    throw new Error('SUPABASE_URL must target the loopback disposable Supabase API on its dynamically assigned port.');
  }
  required('SUPABASE_SERVICE_ROLE_KEY');
}

let pool;
const fixtures = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fixture({ bucket = 'ryanai-comms-attachments', status = 'pending', attempts = 0, age = '500 years', infected = false } = {}) {
  const owner = randomUUID();
  const objectName = `${owner}/${randomUUID()}/${randomUUID()}/${randomUUID()}.txt`;
  const result = await pool.query(
    `INSERT INTO public.ryanai_attachment_scans
      (bucket_id, object_name, user_id, status, attempts, created_at, updated_at, scanned_at)
     VALUES ($1, $2, $3, $4, $5, clock_timestamp() - $6::interval,
       clock_timestamp() - $6::interval, CASE WHEN $7 THEN clock_timestamp() - interval '500 years' ELSE NULL END)
     RETURNING id, bucket_id, object_name`,
    [bucket, objectName, owner, infected ? 'infected' : status, attempts, age, infected],
  );
  fixtures.push(objectName);
  return result.rows[0];
}

async function expectRejected(promise, message) {
  await assert.rejects(promise, /lease was lost or expired|lease was lost|expired/i, message);
}

async function waitUntilBlocked(pid, label) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await pool.query(
      'SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1',
      [pid],
    );
    if (result.rows[0]?.wait_event_type === 'Lock') return;
    await delay(25);
  }
  throw new Error(`Timed out waiting for the expected PostgreSQL row-lock wait: ${label}`);
}


async function retireFixtures() {
  if (!fixtures.length) return;
  await pool.query(
    `UPDATE public.ryanai_attachment_scans
     SET status = 'clean', attempts = 5,
         lease_token = NULL, lease_expires_at = NULL,
         orphan_cleanup_lease_token = NULL, orphan_cleanup_lease_expires_at = NULL,
         quarantine_purge_lease_token = NULL, quarantine_purge_lease_expires_at = NULL,
         orphan_purged_at = COALESCE(orphan_purged_at, clock_timestamp()),
         purged_at = COALESCE(purged_at, clock_timestamp())
     WHERE object_name = ANY($1::text[])`,
    [fixtures],
  );
}

async function testScannerCompetingClaims() {
  const a = await fixture();
  const b = await fixture();
  const [left, right] = await Promise.all([
    pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()'),
    pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()'),
  ]);
  const claimed = [...left.rows, ...right.rows];
  assert.equal(claimed.length, 2, 'two concurrent scanner claims should claim both eligible fixtures');
  assert.deepEqual(new Set(claimed.map((row) => row.object_name)), new Set([a.object_name, b.object_name]));
  assert.equal(new Set(claimed.map((row) => row.lease_token)).size, 2, 'each claim must receive a unique token');
  for (const row of claimed) {
    await pool.query(
      'SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)',
      [row.bucket_id, row.object_name, 'clean', null, row.lease_token],
    );
  }
}


async function testScannerSkipsLockedCandidate() {
  const first = await fixture();
  const second = await fixture();
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM public.ryanai_attachment_scans WHERE object_name = $1 FOR UPDATE', [first.object_name]);
    const skipped = await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()');
    assert.equal(skipped.rows.length, 1);
    assert.equal(skipped.rows[0].object_name, second.object_name,
      'scanner claim must skip the first candidate while another session holds its row lock');
    await holder.query('COMMIT');
    const reclaimed = await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()');
    assert.ok(reclaimed.rows.some((row) => row.object_name === first.object_name),
      'locked candidate must remain claimable after the lock is released');
    for (const row of [...skipped.rows, ...reclaimed.rows]) {
      await pool.query(
        'SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)',
        [row.bucket_id, row.object_name, 'clean', null, row.lease_token],
      );
    }
  } catch (error) {
    await holder.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    holder.release();
  }
}

async function testScannerLeaseReclamationAndTokenFencing() {
  const row = await fixture();
  const first = (await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()')).rows
    .find((claim) => claim.object_name === row.object_name);
  assert.ok(first, 'scanner should claim the isolated fixture');
  await pool.query(
    'UPDATE public.ryanai_attachment_scans SET lease_expires_at = clock_timestamp() - interval \'1 second\' WHERE id = $1',
    [row.id],
  );
  const second = (await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()')).rows
    .find((claim) => claim.object_name === row.object_name);
  assert.ok(second, 'expired scanner lease should be reclaimable');
  assert.notEqual(second.lease_token, first.lease_token, 'reclamation must rotate the lease token');
  await expectRejected(
    pool.query('SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)', [
      row.bucket_id, row.object_name, 'clean', null, first.lease_token,
    ]),
    'stale token must not finalize a reclaimed lease',
  );
  await pool.query(
    'UPDATE public.ryanai_attachment_scans SET lease_expires_at = clock_timestamp() - interval \'1 second\' WHERE id = $1',
    [row.id],
  );
  await expectRejected(
    pool.query('SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)', [
      row.bucket_id, row.object_name, 'clean', null, second.lease_token,
    ]),
    'completion after lease expiry must be rejected',
  );
  await pool.query(
    'UPDATE public.ryanai_attachment_scans SET attempts = 5, lease_expires_at = clock_timestamp() + interval \'10 minutes\' WHERE id = $1',
    [row.id],
  );
}

async function testScannerFinishWallClockAfterLockWait() {
  const row = await fixture();
  const claim = (await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()')).rows
    .find((item) => item.object_name === row.object_name);
  assert.ok(claim, 'scanner should claim lock-wait fixture');
  const holder = await pool.connect();
  const waiter = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM public.ryanai_attachment_scans WHERE id = $1 FOR UPDATE', [row.id]);
    const pid = (await waiter.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const completion = waiter.query(
      'SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)',
      [row.bucket_id, row.object_name, 'clean', null, claim.lease_token],
    );
    await waitUntilBlocked(pid, 'scanner completion');
    await holder.query(
      'UPDATE public.ryanai_attachment_scans SET lease_expires_at = clock_timestamp() - interval \'1 second\' WHERE id = $1',
      [row.id],
    );
    await holder.query('COMMIT');
    await expectRejected(completion, 'completion that resumes after expiry must be rejected');
    const state = await pool.query('SELECT status, lease_token FROM public.ryanai_attachment_scans WHERE id = $1', [row.id]);
    assert.equal(state.rows[0].status, 'scanning');
    assert.equal(state.rows[0].lease_token, claim.lease_token);
    await pool.query(
      'UPDATE public.ryanai_attachment_scans SET attempts = 5, lease_expires_at = clock_timestamp() + interval \'10 minutes\' WHERE id = $1',
      [row.id],
    );
  } catch (error) {
    await holder.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    holder.release();
    waiter.release();
  }
}

async function testScannerOrphanMutualExclusion() {
  const scannerFirst = await fixture({ age: '500 years' });
  const scannerClaim = (await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()')).rows
    .find((item) => item.object_name === scannerFirst.object_name);
  assert.ok(scannerClaim, 'scanner should claim the orphan candidate first');
  const orphanAfterScanner = await pool.query(
    'SELECT * FROM public.claim_ryanai_orphan_attachment_cleanup(clock_timestamp() - interval \'1 day\', 100)',
  );
  assert.ok(!orphanAfterScanner.rows.some((item) => item.object_name === scannerFirst.object_name),
    'orphan cleanup must skip a live scanner lease');
  await pool.query(
    'SELECT public.finish_ryanai_attachment_scan_v2($1,$2,$3,$4,$5)',
    [scannerClaim.bucket_id, scannerClaim.object_name, 'failed', 'fixture complete', scannerClaim.lease_token],
  );
  await pool.query('UPDATE public.ryanai_attachment_scans SET orphan_purged_at = clock_timestamp() WHERE id = $1', [scannerFirst.id]);

  const orphanFirst = await fixture({ age: '2 days' });
  const orphanClaim = (await pool.query(
    'SELECT * FROM public.claim_ryanai_orphan_attachment_cleanup(clock_timestamp() - interval \'1 day\', 100)',
  )).rows.find((item) => item.object_name === orphanFirst.object_name);
  assert.ok(orphanClaim, 'orphan cleanup should claim the isolated candidate');
  const scannerAfterOrphan = await pool.query('SELECT * FROM public.claim_ryanai_attachment_scan_v2()');
  assert.ok(!scannerAfterOrphan.rows.some((item) => item.object_name === orphanFirst.object_name),
    'scanner must skip a live orphan-cleanup lease');
  await pool.query(
    'SELECT public.finish_ryanai_orphan_attachment_cleanup_v1($1,$2,true,NULL)',
    [orphanClaim.id, orphanClaim.lease_token],
  );
}

async function testOrphanCompetingClaims() {
  const a = await fixture({ age: '2 days' });
  const b = await fixture({ age: '2 days' });
  const [left, right] = await Promise.all([
    pool.query('SELECT * FROM public.claim_ryanai_orphan_attachment_cleanup(clock_timestamp() - interval \'1 day\', 1)'),
    pool.query('SELECT * FROM public.claim_ryanai_orphan_attachment_cleanup(clock_timestamp() - interval \'1 day\', 1)'),
  ]);
  const claimed = [...left.rows, ...right.rows].filter((row) => [a.object_name, b.object_name].includes(row.object_name));
  assert.equal(claimed.length, 2, 'concurrent orphan claims should own distinct fixtures');
  assert.equal(new Set(claimed.map((row) => row.id)).size, 2);
}

async function testQuarantineCompetingClaims() {
  const a = await fixture({ status: 'infected', infected: true, age: '500 years' });
  const b = await fixture({ status: 'infected', infected: true });
  const [left, right] = await Promise.all([
    pool.query('SELECT * FROM public.claim_ryanai_quarantine_purge_v1(clock_timestamp(), 1)'),
    pool.query('SELECT * FROM public.claim_ryanai_quarantine_purge_v1(clock_timestamp(), 1)'),
  ]);
  const claimed = [...left.rows, ...right.rows].filter((row) => [a.object_name, b.object_name].includes(row.object_name));
  assert.equal(claimed.length, 2, 'concurrent quarantine claims should own distinct fixtures');
  assert.equal(new Set(claimed.map((row) => row.id)).size, 2);
}

async function testExhaustedFinalizerDoesNotOverrideRenewedLease() {
  const row = await fixture({ status: 'scanning', attempts: 5 });
  const renewalToken = randomUUID();
  await pool.query(
    'UPDATE public.ryanai_attachment_scans SET lease_token = $2, lease_expires_at = clock_timestamp() - interval \'1 second\' WHERE id = $1',
    [row.id, renewalToken],
  );
  const holder = await pool.connect();
  const waiter = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM public.ryanai_attachment_scans WHERE id = $1 FOR UPDATE', [row.id]);
    const pid = (await waiter.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const finalizer = waiter.query('SELECT public.finalize_ryanai_attachment_scan_exhausted_v1() AS finalized');
    await waitUntilBlocked(pid, 'exhausted scanner finalizer');
    await holder.query(
      'UPDATE public.ryanai_attachment_scans SET lease_expires_at = clock_timestamp() + interval \'10 minutes\', updated_at = clock_timestamp() WHERE id = $1',
      [row.id],
    );
    await holder.query('COMMIT');
    const result = await finalizer;
    assert.equal(Number(result.rows[0].finalized), 0, 'a renewed lease must not be marked exhausted after a lock wait');
    const state = await pool.query('SELECT status, lease_token, lease_expires_at FROM public.ryanai_attachment_scans WHERE id = $1', [row.id]);
    assert.equal(state.rows[0].status, 'scanning');
    assert.equal(state.rows[0].lease_token, renewalToken, 'recovery must preserve the active lease fencing token');
    assert.ok(new Date(state.rows[0].lease_expires_at) > new Date());
  } catch (error) {
    await holder.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    holder.release();
    waiter.release();
  }
}

async function testBrowserRolesCannotExecuteWorkerRpcs() {
  const result = await pool.query(`
    SELECT
      has_function_privilege('anon', 'public.claim_ryanai_attachment_scan_v2()', 'EXECUTE') AS anon_scanner_claim,
      has_function_privilege('authenticated', 'public.claim_ryanai_attachment_scan_v2()', 'EXECUTE') AS authenticated_scanner_claim,
      has_function_privilege('anon', 'public.claim_ryanai_orphan_attachment_cleanup(timestamp with time zone,integer)', 'EXECUTE') AS anon_orphan_claim,
      has_function_privilege('authenticated', 'public.claim_ryanai_quarantine_purge_v1(timestamp with time zone,integer)', 'EXECUTE') AS authenticated_quarantine_claim
  `);
  for (const [name, allowed] of Object.entries(result.rows[0])) {
    assert.equal(allowed, false, `browser role unexpectedly has worker RPC execution: ${name}`);
  }
}

async function main() {
  assertDisposableTargets();
  pool = new Pool({ connectionString: required('DATABASE_URL'), max: 8 });
  try {
    await pool.query('SELECT 1');
    await testBrowserRolesCannotExecuteWorkerRpcs();
    await testScannerCompetingClaims();
    await retireFixtures();
    await testScannerSkipsLockedCandidate();
    await retireFixtures();
    await testScannerLeaseReclamationAndTokenFencing();
    await retireFixtures();
    await testScannerFinishWallClockAfterLockWait();
    await retireFixtures();
    await testScannerOrphanMutualExclusion();
    await retireFixtures();
    await testOrphanCompetingClaims();
    await retireFixtures();
    await testQuarantineCompetingClaims();
    await retireFixtures();
    await testExhaustedFinalizerDoesNotOverrideRenewedLease();
    await retireFixtures();
    process.stdout.write(JSON.stringify({
      result: 'passed',
      tests: [
        'browser-role RPC denial',
        'scanner competing claims',
        'scanner SKIP LOCKED candidate selection',
        'lease reclamation and stale-token fencing',
        'completion after expiry',
        'scanner completion after row-lock wait',
        'scanner/orphan mutual exclusion',
        'orphan cleanup competing claims',
        'quarantine purge competing claims',
        'exhausted finalizer respects renewed lease after row-lock wait',
      ],
      fixtures: fixtures.length,
    }) + String.fromCharCode(10));
  } finally {
    if (fixtures.length) {
      await pool.query(
        'DELETE FROM public.ryanai_attachment_scans WHERE object_name = ANY($1::text[])',
        [fixtures],
      ).catch(() => undefined);
    }
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[comms-attachment-lease-integration] failed', error);
  process.exitCode = 1;
});
