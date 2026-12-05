import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

const { Client } = pg;
const connectionString = process.env.DB_URL;
assert.ok(connectionString, 'DB_URL must point to the disposable local Supabase database');

const owner = '10000000-0000-4000-8000-0000000000a1';
const conversation = '20000000-0000-4000-8000-0000000000a1';
const objectId = '30000000-0000-4000-8000-0000000000a1';
const objectName = `${owner}/${conversation}/${objectId}`;
const bucket = 'ryanai-attachments';
const token = '40000000-0000-4000-8000-0000000000a1';

const setup = new Client({ connectionString });
const lockHolder = new Client({ connectionString });
const staleFinisher = new Client({ connectionString });

let rowId;
let claimRowId;
let lockOpen = false;
let finisherOpen = false;

try {
  await Promise.all([setup.connect(), lockHolder.connect(), staleFinisher.connect()]);

  const inserted = await setup.query(
    `INSERT INTO public.ryanai_attachment_scans
       (bucket_id, object_name, user_id, status, attempts, lease_token, lease_expires_at)
     VALUES ($1, $2, $3, 'scanning', 1, $4::uuid, clock_timestamp() + interval '1200 milliseconds')
     RETURNING id`,
    [bucket, objectName, owner, token],
  );
  rowId = inserted.rows[0].id;

  // Session A holds the row lock while Session B begins its finish transaction
  // before expiry. Session B must evaluate expiry after it finally obtains the row.
  await lockHolder.query('BEGIN');
  lockOpen = true;
  await lockHolder.query(
    'SELECT id FROM public.ryanai_attachment_scans WHERE id = $1 FOR UPDATE',
    [rowId],
  );

  await staleFinisher.query('BEGIN');
  finisherOpen = true;
  const finishAttempt = staleFinisher.query(
    'SELECT public.finish_ryanai_attachment_scan_v2($1, $2, $3, $4, $5::uuid)',
    [bucket, objectName, 'clean', null, token],
  );

  // Observe Session B blocked on the target row before waiting beyond expiry.
  let blocked = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const activity = await setup.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
          AND query ILIKE '%finish_ryanai_attachment_scan_v2%'
      ) AS blocked
    `);
    if (activity.rows[0].blocked) {
      blocked = true;
      break;
    }
    await delay(100);
  }
  assert.equal(blocked, true, 'The finisher must be observed waiting on the row lock.');
  await delay(1300);
  await lockHolder.query('COMMIT');
  lockOpen = false;

  let rejected = false;
  let finishError = '';
  try {
    await finishAttempt;
  } catch (error) {
    finishError = String(error?.message ?? error);
    rejected = /lease was lost or expired/i.test(finishError);
  }

  assert.equal(
    rejected,
    true,
    `A finisher that waited past lease expiry must be rejected; transaction-start now() is not an acceptable expiry fence. Observed: ${finishError || 'finish RPC returned successfully'}`,
  );

  await staleFinisher.query('ROLLBACK');
  finisherOpen = false;

  const finalState = await setup.query(
    'SELECT status, lease_token FROM public.ryanai_attachment_scans WHERE id = $1',
    [rowId],
  );
  assert.equal(finalState.rows[0].status, 'scanning', 'A stale finisher must not mark the attachment clean.');
  assert.equal(finalState.rows[0].lease_token, token, 'A rejected stale finisher must not clear or replace the active token.');

  // Remove the finisher fixture so the claimant test has exactly one eligible
  // queue row. An EXCLUSIVE table lock blocks the claimant before its candidate
  // scan despite FOR UPDATE SKIP LOCKED; the transaction starts before expiry
  // and resumes only after the lease has expired.
  await setup.query('DELETE FROM public.ryanai_attachment_scans WHERE id = $1', [rowId]);
  rowId = undefined;
  const claimObjectName = `${owner}/${conversation}/${objectId}-claim`;
  const claimToken = '50000000-0000-4000-8000-0000000000a1';
  const claimInserted = await setup.query(
    `INSERT INTO public.ryanai_attachment_scans
       (bucket_id, object_name, user_id, status, attempts, lease_token, lease_expires_at)
     VALUES ($1, $2, $3, 'scanning', 1, $4::uuid, clock_timestamp() + interval '1200 milliseconds')
     RETURNING id`,
    [bucket, claimObjectName, owner, claimToken],
  );
  claimRowId = claimInserted.rows[0].id;

  await lockHolder.query('BEGIN');
  lockOpen = true;
  await lockHolder.query('LOCK TABLE public.ryanai_attachment_scans IN EXCLUSIVE MODE');

  await staleFinisher.query('BEGIN');
  finisherOpen = true;
  const claimAttempt = staleFinisher.query(
    'SELECT * FROM public.claim_ryanai_attachment_scan_v2()',
  );

  let claimBlocked = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const activity = await setup.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
          AND query ILIKE '%claim_ryanai_attachment_scan_v2%'
      ) AS blocked
    `);
    if (activity.rows[0].blocked) {
      claimBlocked = true;
      break;
    }
    await delay(100);
  }
  assert.equal(claimBlocked, true, 'The claimant must be observed waiting on the table lock.');
  await delay(1300);
  await lockHolder.query('COMMIT');
  lockOpen = false;

  const claimed = await claimAttempt;
  assert.equal(claimed.rows.length, 1, 'A claimant resuming after expiry must reclaim the eligible row.');
  assert.equal(claimed.rows[0].object_name, claimObjectName);
  assert.equal(claimed.rows[0].attempt, 2);
  assert.notEqual(claimed.rows[0].lease_token, claimToken, 'A reclaimed scan must rotate its lease token.');

  await staleFinisher.query('COMMIT');
  finisherOpen = false;
  const claimedState = await setup.query(
    'SELECT status, attempts, lease_token FROM public.ryanai_attachment_scans WHERE id = $1',
    [claimRowId],
  );
  assert.equal(claimedState.rows[0].status, 'scanning');
  assert.equal(claimedState.rows[0].attempts, 2);
  assert.notEqual(claimedState.rows[0].lease_token, claimToken);

  console.log('PASS: scanner finish and claim paths enforce wall-clock lease expiry after lock waits.');
} finally {
  if (lockOpen) await lockHolder.query('ROLLBACK').catch(() => {});
  if (finisherOpen) await staleFinisher.query('ROLLBACK').catch(() => {});
  for (const id of [rowId, claimRowId]) {
    if (id !== undefined) {
      await setup.query('DELETE FROM public.ryanai_attachment_scans WHERE id = $1', [id]).catch(() => {});
    }
  }
  await Promise.all([setup.end(), lockHolder.end(), staleFinisher.end()]);
}
