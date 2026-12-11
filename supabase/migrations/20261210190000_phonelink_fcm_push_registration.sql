-- FCM registration is opt-in per paired device. The native token is encrypted
-- at rest by the API; only its digest is indexed for duplicate detection.
ALTER TABLE public.phonelink_devices
  ADD COLUMN IF NOT EXISTS push_provider TEXT,
  ADD COLUMN IF NOT EXISTS push_token_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS push_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS push_opted_in_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'phonelink_devices_push_provider_check'
      AND conrelid = 'public.phonelink_devices'::regclass
  ) THEN
    ALTER TABLE public.phonelink_devices
      ADD CONSTRAINT phonelink_devices_push_provider_check
      CHECK (push_provider IS NULL OR push_provider = 'fcm');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS phonelink_devices_push_token_hash_idx
  ON public.phonelink_devices(push_token_hash)
  WHERE push_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.phonelink_push_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.phonelink_events(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES public.phonelink_devices(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider = 'fcm'),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  provider_message_id TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, device_id)
);

CREATE INDEX IF NOT EXISTS phonelink_push_deliveries_status_created_idx
  ON public.phonelink_push_deliveries(status, created_at);

ALTER TABLE public.phonelink_push_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY phonelink_push_deliveries_owner_select
  ON public.phonelink_push_deliveries FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.phonelink_devices d
    WHERE d.id = phonelink_push_deliveries.device_id AND d.user_id = auth.uid()
  ));
