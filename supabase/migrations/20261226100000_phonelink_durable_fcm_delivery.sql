-- Durable PhoneLink FCM delivery attempts. The authenticated inbox remains authoritative.
ALTER TABLE public.phonelink_push_deliveries
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lease_token UUID,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;

ALTER TABLE public.phonelink_push_deliveries DROP CONSTRAINT IF EXISTS phonelink_push_deliveries_status_check;
ALTER TABLE public.phonelink_push_deliveries
  ADD CONSTRAINT phonelink_push_deliveries_status_check
  CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped'));
ALTER TABLE public.phonelink_push_deliveries
  DROP CONSTRAINT IF EXISTS phonelink_push_deliveries_attempts_check;
ALTER TABLE public.phonelink_push_deliveries
  ADD CONSTRAINT phonelink_push_deliveries_attempts_check CHECK (attempts >= 0 AND attempts <= 8);

-- Recover legacy failed rows only when the same opted-in device still has a
-- valid registration. Invalid or revoked registrations are closed as skipped.
UPDATE public.phonelink_push_deliveries pd
SET status = CASE
      WHEN d.status = 'paired' AND d.notifications_enabled = TRUE
       AND d.push_provider = 'fcm' AND d.push_opted_in_at IS NOT NULL
       AND d.push_token_ciphertext IS NOT NULL THEN 'queued'
      ELSE 'skipped'
    END,
    attempts = 0,
    next_attempt_at = NOW(),
    error_code = CASE
      WHEN d.status = 'paired' AND d.notifications_enabled = TRUE
       AND d.push_provider = 'fcm' AND d.push_opted_in_at IS NOT NULL
       AND d.push_token_ciphertext IS NOT NULL THEN 'LEGACY_RETRY'
      ELSE 'NO_VALID_REGISTRATION'
    END,
    updated_at = NOW()
FROM public.phonelink_devices d
WHERE pd.device_id = d.id AND pd.status = 'failed';
CREATE INDEX IF NOT EXISTS phonelink_push_deliveries_recovery_idx
  ON public.phonelink_push_deliveries(status, next_attempt_at, lease_expires_at, created_at)
  WHERE status IN ('queued', 'sending');
