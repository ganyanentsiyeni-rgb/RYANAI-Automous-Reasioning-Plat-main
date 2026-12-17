-- Reconciliation source for the already-recorded Supabase CLI migration.
-- This migration is idempotent and preserves existing rows and schema objects.
-- The corresponding Prisma migration remains separately gated in the Prisma ledger.

CREATE TABLE IF NOT EXISTS public.runtime_state (
  key text PRIMARY KEY,
  value text NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS runtime_state_expires_at_idx
  ON public.runtime_state (expires_at);

CREATE TABLE IF NOT EXISTS public.runtime_rate_limits (
  key text PRIMARY KEY,
  count bigint NOT NULL DEFAULT 0,
  expires_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS runtime_rate_limits_expires_at_idx
  ON public.runtime_rate_limits (expires_at);

ALTER TABLE public.runtime_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.runtime_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.runtime_state FROM PUBLIC;
REVOKE ALL ON TABLE public.runtime_rate_limits FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.runtime_state FROM anon';
    EXECUTE 'REVOKE ALL ON TABLE public.runtime_rate_limits FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.runtime_state FROM authenticated';
    EXECUTE 'REVOKE ALL ON TABLE public.runtime_rate_limits FROM authenticated';
  END IF;
END
$$;
