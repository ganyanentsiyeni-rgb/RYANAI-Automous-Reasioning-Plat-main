-- Re-evaluate exhausted scan leases after acquiring each row lock.
-- now() is fixed at transaction start and can be stale after lock contention.
-- This forward-only migration protects renewed leases from delayed recovery.

CREATE OR REPLACE FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_scan record;
  v_now timestamptz;
  v_rows integer;
  v_finalized integer := 0;
BEGIN
  FOR v_scan IN
    SELECT s.id, s.status, s.attempts, s.lease_token,
           s.lease_expires_at, s.updated_at
    FROM public.ryanai_attachment_scans AS s
    WHERE s.bucket_id IN ('ryanai-attachments', 'ryanai-comms-attachments')
      AND s.status IN ('pending', 'scanning')
      AND s.attempts >= 5
      AND (
        s.status = 'pending'
        OR COALESCE(
          s.lease_expires_at,
          s.updated_at + interval '5 minutes'
        ) <= clock_timestamp()
      )
    ORDER BY s.id
    FOR UPDATE
  LOOP
    -- The cursor returns a row only after its lock is acquired. Check again
    -- with wall-clock time and fence the update against the fetched row state.
    v_now := clock_timestamp();

    IF v_scan.status = 'pending'
       OR COALESCE(
         v_scan.lease_expires_at,
         v_scan.updated_at + interval '5 minutes'
       ) <= v_now
    THEN
      UPDATE public.ryanai_attachment_scans AS s
      SET status = 'failed',
          last_error = CASE
            WHEN v_scan.attempts >= 5 THEN 'Attachment scan retry limit exhausted.'
            ELSE 'Attachment scan lease expired and requires retry.'
          END,
          lease_token = NULL,
          lease_expires_at = NULL,
          updated_at = clock_timestamp()
      WHERE s.id = v_scan.id
        AND s.status = v_scan.status
        AND s.attempts = v_scan.attempts
        AND s.lease_token IS NOT DISTINCT FROM v_scan.lease_token
        AND s.lease_expires_at IS NOT DISTINCT FROM v_scan.lease_expires_at
        AND s.updated_at = v_scan.updated_at;

      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_finalized := v_finalized + v_rows;
    END IF;
  END LOOP;

  RETURN v_finalized;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1()
  TO service_role;

COMMENT ON FUNCTION public.finalize_ryanai_attachment_scan_exhausted_v1() IS
  'Marks exhausted pending scans and expired final scan leases failed only after a wall-clock expiry check under row lock; never marks an attachment clean.';
