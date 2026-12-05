-- Serialize scanner completion before evaluating the lease deadline.
-- An UPDATE predicate containing clock_timestamp() can be evaluated before
-- PostgreSQL finishes waiting for a conflicting row lock. Lock the row first,
-- then read wall-clock time and validate the exact lease while holding it.
--
-- Forward-only: preserve the historical scanner lease migrations.

CREATE OR REPLACE FUNCTION public.finish_ryanai_attachment_scan_v2(
  p_bucket_id text,
  p_object_name text,
  p_status text,
  p_error text,
  p_lease_token uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_scan public.ryanai_attachment_scans%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('clean', 'infected', 'failed') THEN
    RAISE EXCEPTION 'Invalid attachment scan result' USING ERRCODE = '22023';
  END IF;

  IF p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Attachment scan lease token is required' USING ERRCODE = '22023';
  END IF;

  -- The SELECT may wait. Its row is returned only after the conflicting lock
  -- is released, so the following clock read happens after lock acquisition.
  SELECT s.*
    INTO v_scan
  FROM public.ryanai_attachment_scans AS s
  WHERE s.bucket_id = p_bucket_id
    AND s.object_name = p_object_name
    AND s.status = 'scanning'
    AND s.lease_token = p_lease_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachment scan lease was lost or expired';
  END IF;

  v_now := clock_timestamp();

  IF v_scan.lease_expires_at IS NULL OR v_scan.lease_expires_at <= v_now THEN
    RAISE EXCEPTION 'Attachment scan lease was lost or expired';
  END IF;

  -- The row remains locked. Keep the exact state and wall-clock deadline in
  -- the UPDATE as defense in depth; no concurrent worker can rotate this lease.
  UPDATE public.ryanai_attachment_scans AS s
  SET status = p_status,
      last_error = CASE WHEN p_error IS NULL THEN NULL ELSE left(p_error, 500) END,
      updated_at = v_now,
      scanned_at = CASE
        WHEN p_status IN ('clean', 'infected') THEN v_now
        ELSE s.scanned_at
      END,
      lease_token = NULL,
      lease_expires_at = NULL
  WHERE s.id = v_scan.id
    AND s.status = 'scanning'
    AND s.lease_token = p_lease_token
    AND s.lease_expires_at = v_scan.lease_expires_at
    AND s.lease_expires_at > v_now;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachment scan lease was lost or expired';
  END IF;
END;
$$;

-- Reassert the worker-only execution boundary after replacing this
-- SECURITY DEFINER function. Browser-facing roles cannot invoke the RPC.
REVOKE ALL ON FUNCTION public.finish_ryanai_attachment_scan_v2(text, text, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_ryanai_attachment_scan_v2(text, text, text, text, uuid)
  TO service_role;

COMMENT ON FUNCTION public.finish_ryanai_attachment_scan_v2(text, text, text, text, uuid) IS
  'Locks the exact scanner lease row before checking wall-clock expiry and finalizing; stale workers cannot mark attachments clean.';
