-- Keep AgentRun access behind the trusted RyanAI API.
-- AgentRun is a backend-owned queue; browser roles must not access it directly.
-- The service_role remains the backend access path and bypasses RLS in Supabase.

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.agent_runs FROM PUBLIC;

DO $agent_runs_isolation$
DECLARE
  browser_role TEXT;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = browser_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.agent_runs FROM %I', browser_role);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE public.agent_runs TO service_role;
  END IF;
END;
$agent_runs_isolation$;
