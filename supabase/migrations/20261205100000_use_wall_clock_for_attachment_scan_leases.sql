-- Use wall-clock time for scanner lease acquisition and completion fences.
-- PostgreSQL now() is fixed at transaction start. A transaction that begins
-- before expiry but waits on a row lock must not claim or finish using stale time.
-- Forward-only correction: preserve the existing v2 RPC signatures and grants.

CREATE OR REPLACE FUNCTION public.claim_ryanai_attachment_scan_v2()
RETURNS TABLE(bucket_id text, object_name text, attempt integer, lease_token uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT s.id
    FROM public.ryanai_attachment_scans AS s
    WHERE (
      s.status IN ('pending', 'failed')
      OR (
        s.status = 'scanning'
        AND COALESCE(s.lease_expires_at, s.updated_at + interval '5 minutes') <= clock_timestamp()
      )
    )
      AND s.attempts < 5
    ORDER BY s.created_at, s.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE public.ryanai_attachment_scans AS s
  SET status = 'scanning',
      attempts = s.attempts + 1,
      lease_token = gen_random_uuid(),
      lease_expires_at = clock_timestamp() + interval '10 minutes',
      updated_at = clock_timestamp(),
      last_error = NULL
  FROM candidate AS c
  WHERE s.id = c.id
  RETURNING s.bucket_id, s.object_name, s.attempts, s.lease_token;
END;
$$;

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
BEGIN
  IF p_status NOT IN ('clean', 'infected', 'failed') THEN
    RAISE EXCEPTION 'Invalid attachment scan result' USING ERRCODE = '22023';
  END IF;
  IF p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Attachment scan lease token is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ryanai_attachment_scans AS s
  SET status = p_status,
      last_error = CASE WHEN p_error IS NULL THEN NULL ELSE left(p_error, 500) END,
      updated_at = clock_timestamp(),
      scanned_at = CASE WHEN p_status IN ('clean', 'infected') THEN clock_timestamp() ELSE scanned_at END,
      lease_token = NULL,
      lease_expires_at = NULL
  WHERE s.bucket_id = p_bucket_id
    AND s.object_name = p_object_name
    AND s.status = 'scanning'
    AND s.lease_token = p_lease_token
    AND s.lease_expires_at > clock_timestamp();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachment scan lease was lost or expired';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.claim_ryanai_attachment_scan_v2() IS
  'Claims scanner work using wall-clock lease expiry and a fresh generation token.';
COMMENT ON FUNCTION public.finish_ryanai_attachment_scan_v2(text, text, text, text, uuid) IS
  'Finishes scanner work only while the matching generation token remains unexpired at the database write.';
