-- Convert exhausted or abandoned attachment scan claims into an explicit
-- terminal failure. These objects remain unreadable because only clean scans
-- are eligible for Storage reads and signed downloads.
CREATE OR REPLACE FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_finalized integer;
BEGIN
  UPDATE public.ryanai_attachment_scans AS s
  SET status = 'failed',
      last_error = CASE
        WHEN s.attempts >= 5 THEN 'Attachment scan retry limit exhausted.'
        ELSE 'Attachment scan lease expired and requires retry.'
      END,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE s.bucket_id IN ('ryanai-attachments', 'ryanai-comms-attachments')
    AND s.status IN ('pending', 'scanning')
    AND s.attempts >= 5
    AND (
      s.status = 'pending'
      OR COALESCE(s.lease_expires_at, s.updated_at + interval '5 minutes') <= now()
    );

  GET DIAGNOSTICS v_finalized = ROW_COUNT;
  RETURN v_finalized;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1() TO service_role;

COMMENT ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1() IS
  'Marks exhausted pending scans and expired final scan leases failed; never marks an attachment clean.';
