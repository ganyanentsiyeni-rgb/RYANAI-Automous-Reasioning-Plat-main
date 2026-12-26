import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { decryptFcmToken, sendFcmNotification } from './fcm.js';

const MAX_ATTEMPTS = 8;
const LEASE_SECONDS = 90;

type ClaimedDelivery = { id: string; event_id: string; device_id: string; event_type: string; push_token_ciphertext: string; push_token_hash: string; attempts: number; lease_token: string };

/** One bounded Netlify invocation; PostgreSQL SKIP LOCKED and lease fencing coordinate overlapping schedules. */
export async function processPhoneLinkPushDeliveryBatch(limit = 8): Promise<{ claimed: number; sent: number; retried: number; terminal: number; skipped: number }> {
  const safeLimit = Math.max(1, Math.min(20, Math.trunc(limit)));
  // Close queued or abandoned deliveries that can no longer be sent. Keep
  // cleanup bounded so one scheduled invocation cannot monopolize the DB.
  const skipped = await prisma.$executeRawUnsafe(
    `WITH stale AS (
       SELECT pd.id, pd.event_id, pd.device_id
       FROM phonelink_push_deliveries pd
       JOIN phonelink_events e ON e.id = pd.event_id
       JOIN phonelink_devices d ON d.id = pd.device_id
       WHERE (pd.status = 'queued' OR (pd.status = 'sending' AND pd.lease_expires_at <= NOW()))
         AND (
           e.status <> 'queued' OR e.expires_at <= NOW()
           OR d.status <> 'paired'
           OR d.notifications_enabled IS DISTINCT FROM TRUE
           OR d.push_provider IS DISTINCT FROM 'fcm'
           OR d.push_opted_in_at IS NULL
           OR d.push_token_ciphertext IS NULL
           OR d.push_token_hash IS NULL
         )
       ORDER BY pd.created_at ASC
       LIMIT $1 FOR UPDATE OF pd SKIP LOCKED
     )
     UPDATE phonelink_push_deliveries pd
     SET status = 'skipped',
         error_code = CASE
           WHEN e.expires_at <= NOW() OR e.status = 'expired' THEN 'EVENT_EXPIRED'
           WHEN e.status <> 'queued' THEN 'EVENT_NOT_PENDING'
           WHEN d.status <> 'paired' THEN 'DEVICE_NOT_PAIRED'
           WHEN d.notifications_enabled IS DISTINCT FROM TRUE THEN 'NOTIFICATIONS_DISABLED'
           WHEN d.push_provider IS DISTINCT FROM 'fcm'
             OR d.push_opted_in_at IS NULL
             OR d.push_token_ciphertext IS NULL
             OR d.push_token_hash IS NULL THEN 'FCM_NOT_REGISTERED'
           ELSE 'DELIVERY_NOT_ELIGIBLE'
         END,
         lease_token = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = NOW()
     FROM stale s
     JOIN phonelink_events e ON e.id = s.event_id
     JOIN phonelink_devices d ON d.id = s.device_id
     WHERE pd.id = s.id`,
    safeLimit,
  );
  // A process may disappear after taking its final lease. Close that row on
  // the next tick rather than leaving an exhausted delivery stuck as sending.
  await prisma.$executeRawUnsafe(
    `UPDATE phonelink_push_deliveries
     SET status = 'failed', error_code = 'RETRY_LIMIT_EXCEEDED',
         lease_token = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = NOW()
     WHERE status = 'sending' AND attempts >= $1 AND lease_expires_at <= NOW()`,
    MAX_ATTEMPTS,
  );
  const claims = await prisma.$queryRawUnsafe<ClaimedDelivery[]>(
    `WITH candidates AS (
       SELECT pd.id FROM phonelink_push_deliveries pd
       JOIN phonelink_events e ON e.id = pd.event_id
       JOIN phonelink_devices d ON d.id = pd.device_id
       WHERE pd.attempts < $1
         AND (pd.status = 'queued' OR (pd.status = 'sending' AND pd.lease_expires_at <= NOW()))
         AND (pd.next_attempt_at IS NULL OR pd.next_attempt_at <= NOW())
         AND e.status = 'queued' AND e.expires_at > NOW() AND d.status = 'paired'
         AND d.notifications_enabled = TRUE AND d.push_provider = 'fcm'
         AND d.push_opted_in_at IS NOT NULL AND d.push_token_ciphertext IS NOT NULL AND d.push_token_hash IS NOT NULL
       ORDER BY pd.created_at ASC LIMIT $2 FOR UPDATE OF pd SKIP LOCKED
     ), claimed AS (
       UPDATE phonelink_push_deliveries pd
       SET status = 'sending', attempts = pd.attempts + 1, lease_token = $3::uuid,
           lease_expires_at = NOW() + ($4::int * INTERVAL '1 second'), updated_at = NOW()
       FROM candidates c WHERE pd.id = c.id
       RETURNING pd.id, pd.event_id, pd.device_id, pd.attempts, pd.lease_token
     )
     SELECT c.id, c.event_id, c.device_id, e.event_type, d.push_token_ciphertext,
            d.push_token_hash, c.attempts, c.lease_token
     FROM claimed c JOIN phonelink_events e ON e.id = c.event_id
     JOIN phonelink_devices d ON d.id = c.device_id`,
    MAX_ATTEMPTS, safeLimit, randomUUID(), LEASE_SECONDS,
  );
  let sent = 0, retried = 0, terminal = 0;
  for (const item of claims) {
    try {
      // Re-check event and device consent after the lease is claimed. A user
      // may acknowledge an event, revoke a device, or rotate its token while
      // the row waits in this batch.
      const eligibility = await prisma.$queryRawUnsafe<Array<{ eligible: boolean }>>(
        `SELECT EXISTS (
           SELECT 1
           FROM phonelink_push_deliveries pd
           JOIN phonelink_events e ON e.id = pd.event_id
           JOIN phonelink_devices d ON d.id = pd.device_id
           WHERE pd.id = $1 AND pd.status = 'sending'
             AND pd.lease_token = $2::uuid AND pd.lease_expires_at > NOW()
             AND e.status = 'queued' AND e.expires_at > NOW()
             AND d.status = 'paired' AND d.notifications_enabled = TRUE
             AND d.push_provider = 'fcm' AND d.push_opted_in_at IS NOT NULL
             AND d.push_token_ciphertext IS NOT NULL AND d.push_token_hash = $3
         ) AS eligible`,
        item.id, item.lease_token, item.push_token_hash,
      );
      if (eligibility[0]?.eligible !== true) {
        await prisma.$executeRawUnsafe(
          `UPDATE phonelink_push_deliveries
           SET status = 'skipped', error_code = 'ELIGIBILITY_CHANGED',
               lease_token = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = NOW()
           WHERE id = $1 AND status = 'sending' AND lease_token = $2::uuid
             AND lease_expires_at > NOW()`,
          item.id, item.lease_token,
        );
        terminal += 1;
        continue;
      }
      const token = decryptFcmToken(item.push_token_ciphertext);
      const result = await sendFcmNotification({ token, eventId: item.event_id, eventType: item.event_type });
      const updated = await prisma.$executeRawUnsafe(
        `UPDATE phonelink_push_deliveries SET status = 'sent', provider_message_id = $1, error_code = NULL,
         lease_token = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = NOW()
         WHERE id = $2 AND status = 'sending' AND lease_token = $3::uuid`,
        result.messageId, item.id, item.lease_token,
      );
      if (updated) sent += 1;
    } catch (cause) {
      const code = typeof cause === 'object' && cause !== null && 'code' in cause
        ? String((cause as { code?: unknown }).code ?? 'FCM_SEND_FAILED').slice(0, 80) : 'FCM_SEND_FAILED';
      if (code === 'UNREGISTERED') {
        await prisma.$executeRawUnsafe(
          `UPDATE phonelink_devices SET notifications_enabled = FALSE,
           notifications_opted_out_at = COALESCE(notifications_opted_out_at, NOW()),
           push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL,
           push_opted_in_at = NULL, updated_at = NOW() WHERE id = $1 AND push_token_hash = $2`,
          item.device_id, item.push_token_hash,
        );
      }
      const exhausted = item.attempts >= MAX_ATTEMPTS || code === 'UNREGISTERED';
      const backoffSeconds = Math.min(3600, 15 * (2 ** Math.max(0, item.attempts - 1)));
      const updated = await prisma.$executeRawUnsafe(
        `UPDATE phonelink_push_deliveries SET status = $1, error_code = $2,
         next_attempt_at = CASE WHEN $1 = 'queued' THEN NOW() + ($3::int * INTERVAL '1 second') ELSE NULL END,
         lease_token = NULL, lease_expires_at = NULL, updated_at = NOW()
         WHERE id = $4 AND status = 'sending' AND lease_token = $5::uuid`,
        exhausted ? 'failed' : 'queued', code, backoffSeconds, item.id, item.lease_token,
      );
      if (updated) { if (exhausted) terminal += 1; else retried += 1; }
    }
  }
  return { claimed: claims.length, sent, retried, terminal, skipped };
}
