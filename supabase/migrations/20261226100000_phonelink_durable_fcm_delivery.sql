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
  ADD CONSTRAINT phonelink_push_deliveries_attempts_check CHECK (attempts >= 0 AND attempts <= 8);
CREATE INDEX IF NOT EXISTS phonelink_push_deliveries_recovery_idx
  ON public.phonelink_push_deliveries(status, next_attempt_at, lease_expires_at, created_at)
  WHERE status IN ('queued', 'sending');
