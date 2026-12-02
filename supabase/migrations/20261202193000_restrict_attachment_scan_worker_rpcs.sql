-- Restrict privileged attachment-scan worker RPCs to the backend service role.
-- These SECURITY DEFINER functions mutate durable scan leases/results and must
-- never be callable by unauthenticated or user-authenticated API clients.
-- Trigger functions are intentionally untouched; PostgreSQL invokes them via
-- their attached triggers, not as client RPCs.

REVOKE ALL ON FUNCTION public.claim_ryanai_attachment_scan()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_ryanai_attachment_scan(text, text, text, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_ryanai_attachment_scan()
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_ryanai_attachment_scan(text, text, text, text)
  TO service_role;
