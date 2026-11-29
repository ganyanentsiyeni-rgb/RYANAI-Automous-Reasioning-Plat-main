-- Durable, per-object quarantine purge claims. Scan rows remain as audit records.
ALTER TABLE public.ryanai_attachment_scans
  ADD COLUMN IF NOT EXISTS quarantine_purge_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS quarantine_purge_last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS quarantine_purge_last_error text,
  ADD COLUMN IF NOT EXISTS quarantine_purge_lease_token uuid,
  ADD COLUMN IF NOT EXISTS quarantine_purge_lease_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS ryanai_attachment_scans_quarantine_claim_idx
  ON public.ryanai_attachment_scans (scanned_at, quarantine_purge_lease_expires_at)
  WHERE status = 'infected' AND purged_at IS NULL AND quarantine_purge_attempts < 5;

CREATE OR REPLACE FUNCTION public.claim_ryanai_quarantine_purge_v1(
  p_scanned_before timestamptz,
  p_limit integer DEFAULT 25
)
RETURNS TABLE(id bigint, bucket_id text, object_name text, lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_scanned_before IS NULL OR p_scanned_before > now() THEN
    RAISE EXCEPTION 'Quarantine cutoff must not be in the future' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH candidates AS (
    SELECT s.id
    FROM public.ryanai_attachment_scans s
    WHERE s.bucket_id IN ('ryanai-attachments', 'ryanai-comms-attachments')
      AND s.status = 'infected'
      AND s.scanned_at IS NOT NULL
      AND s.scanned_at < p_scanned_before
      AND s.purged_at IS NULL
      AND s.quarantine_purge_attempts < 5
      AND (s.quarantine_purge_last_attempt_at IS NULL
        OR s.quarantine_purge_last_attempt_at < now() - interval '6 hours')
      AND (s.quarantine_purge_lease_expires_at IS NULL
        OR s.quarantine_purge_lease_expires_at <= now())
    ORDER BY s.scanned_at, s.id
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 25)
  )
  UPDATE public.ryanai_attachment_scans s
  SET quarantine_purge_attempts = s.quarantine_purge_attempts + 1,
      quarantine_purge_last_attempt_at = now(),
      quarantine_purge_last_error = NULL,
      quarantine_purge_lease_token = gen_random_uuid(),
      quarantine_purge_lease_expires_at = now() + interval '15 minutes'
  FROM candidates c
  WHERE s.id = c.id
  RETURNING s.id, s.bucket_id, s.object_name, s.quarantine_purge_lease_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_ryanai_quarantine_purge_v1(
  p_id bigint,
  p_lease_token uuid,
  p_purged boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL OR p_purged IS NULL THEN
    RAISE EXCEPTION 'Purge id, lease token, and result are required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ryanai_attachment_scans s
  SET purged_at = CASE WHEN p_purged THEN now() ELSE s.purged_at END,
      quarantine_purge_last_error = CASE WHEN p_purged THEN NULL
        ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      quarantine_purge_lease_token = NULL,
      quarantine_purge_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.status = 'infected'
    AND s.quarantine_purge_lease_token = p_lease_token
    AND s.purged_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quarantine purge lease was lost or expired';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ryanai_quarantine_purge_v1(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_ryanai_quarantine_purge_v1(bigint, uuid, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ryanai_quarantine_purge_v1(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_ryanai_quarantine_purge_v1(bigint, uuid, boolean, text)
  TO service_role;

COMMENT ON COLUMN public.ryanai_attachment_scans.quarantine_purge_lease_token IS
  'Token fencing one worker claim for infected-object byte retention purge.';
COMMENT ON COLUMN public.ryanai_attachment_scans.purged_at IS
  'Timestamp when infected object bytes were removed; scan row remains as immutable audit evidence.';
