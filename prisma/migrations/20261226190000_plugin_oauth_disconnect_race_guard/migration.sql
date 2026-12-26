ALTER TABLE public.plugin_oauth_states
  ADD COLUMN IF NOT EXISTS expected_connection_updated_at timestamptz(6);
