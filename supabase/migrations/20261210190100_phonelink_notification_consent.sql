-- Provider-neutral PhoneLink notification consent. No provider token or credential is stored here.
ALTER TABLE public.phonelink_devices
  ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS notifications_opted_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notifications_opted_out_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS phonelink_devices_notifications_enabled_idx
  ON public.phonelink_devices(user_id, notifications_enabled)
  WHERE status = 'paired' AND notifications_enabled = TRUE;
