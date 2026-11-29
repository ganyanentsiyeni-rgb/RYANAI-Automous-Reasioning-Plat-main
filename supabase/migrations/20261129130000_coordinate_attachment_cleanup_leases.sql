-- Coordinate orphan deletion and malware scanning with mutually exclusive,
-- expiring leases. This is forward-only so upgraded databases receive the same
-- contract as fresh installs without rewriting historical migrations.
ALTER TABLE public.ryanai_attachment_scans
  ADD COLUMN IF NOT EXISTS orphan_cleanup_lease_token uuid,
  ADD COLUMN IF NOT EXISTS orphan_cleanup_lease_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS ryanai_attachment_scans_orphan_lease_idx
  ON public.ryanai_attachment_scans (orphan_cleanup_lease_expires_at)
  WHERE orphan_purged_at IS NULL AND status <> 'infected';

DROP FUNCTION IF EXISTS public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer);

CREATE FUNCTION public.claim_ryanai_orphan_attachment_cleanup(
  p_created_before timestamptz,
  p_limit integer DEFAULT 100
)
RETURNS TABLE(id bigint, bucket_id text, object_name text, lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_created_before IS NULL OR p_created_before > now() - interval '1 day' THEN
    RAISE EXCEPTION 'Orphan cleanup cutoff must be at least one day old' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH candidates AS (
    SELECT s.id
    FROM public.ryanai_attachment_scans s
    WHERE s.bucket_id IN ('ryanai-attachments', 'ryanai-comms-attachments')
      AND s.status <> 'infected'
      AND s.orphan_purged_at IS NULL
      AND s.created_at < p_created_before
      AND s.orphan_cleanup_attempts < 5
      AND (s.orphan_cleanup_last_attempt_at IS NULL
        OR s.orphan_cleanup_last_attempt_at < now() - interval '6 hours')
      AND (s.orphan_cleanup_lease_expires_at IS NULL OR s.orphan_cleanup_lease_expires_at <= now())
      AND NOT (s.status = 'scanning' AND s.lease_expires_at > now())
      AND split_part(s.object_name, '/', 1) = s.user_id::text
      AND split_part(s.object_name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND split_part(s.object_name, '/', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (
        (s.bucket_id = 'ryanai-attachments' AND NOT EXISTS (
          SELECT 1 FROM public.messages m
          WHERE m.id::text = split_part(s.object_name, '/', 3)
            AND m.conversation_id::text = split_part(s.object_name, '/', 2)
        ))
        OR
        (s.bucket_id = 'ryanai-comms-attachments' AND NOT EXISTS (
          SELECT 1 FROM public.communication_messages m
          WHERE m.id = split_part(s.object_name, '/', 3)
            AND m.conversation_id = split_part(s.object_name, '/', 2)
        ))
      )
    ORDER BY s.created_at, s.id
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100)
  )
  UPDATE public.ryanai_attachment_scans s
  SET orphan_cleanup_attempts = s.orphan_cleanup_attempts + 1,
      orphan_cleanup_last_attempt_at = now(),
      orphan_cleanup_last_error = NULL,
      orphan_cleanup_lease_token = gen_random_uuid(),
      orphan_cleanup_lease_expires_at = now() + interval '15 minutes'
  FROM candidates c
  WHERE s.id = c.id
  RETURNING s.id, s.bucket_id, s.object_name, s.orphan_cleanup_lease_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(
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
    RAISE EXCEPTION 'Cleanup id, lease token, and result are required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ryanai_attachment_scans s
  SET orphan_purged_at = CASE WHEN p_purged THEN now() ELSE s.orphan_purged_at END,
      orphan_cleanup_last_error = CASE WHEN p_purged THEN NULL ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      orphan_cleanup_lease_token = NULL,
      orphan_cleanup_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.orphan_cleanup_lease_token = p_lease_token
    AND s.orphan_purged_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachment orphan cleanup lease was lost or expired';
  END IF;
END;
$$;

-- Scanner and cleanup claims serialize on the same scan row and respect each
-- other's live lease. A stale cleanup lease is reclaimable after expiry.
CREATE OR REPLACE FUNCTION public.claim_ryanai_attachment_scan_v2()
RETURNS TABLE(bucket_id text, object_name text, attempt integer, lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT s.id
    FROM public.ryanai_attachment_scans s
    WHERE (
      s.status IN ('pending', 'failed')
      OR (s.status = 'scanning'
        AND COALESCE(s.lease_expires_at, s.updated_at + interval '5 minutes') <= now())
    )
      AND s.attempts < 5
      AND (s.orphan_cleanup_lease_expires_at IS NULL OR s.orphan_cleanup_lease_expires_at <= now())
    ORDER BY s.created_at, s.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE public.ryanai_attachment_scans s
  SET status = 'scanning',
      attempts = s.attempts + 1,
      lease_token = gen_random_uuid(),
      lease_expires_at = now() + interval '10 minutes',
      updated_at = now(),
      last_error = NULL
  FROM candidate c
  WHERE s.id = c.id
  RETURNING s.bucket_id, s.object_name, s.attempts, s.lease_token;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(bigint, uuid, boolean, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ryanai_attachment_scan_v2()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(bigint, uuid, boolean, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ryanai_attachment_scan_v2()
  TO service_role;

COMMENT ON COLUMN public.ryanai_attachment_scans.orphan_cleanup_lease_token IS
  'Per-claim orphan cleanup generation; only its holder may finalize deletion or failure.';
COMMENT ON COLUMN public.ryanai_attachment_scans.orphan_cleanup_lease_expires_at IS
  'Expiry for the orphan cleanup claim; expired claims can be safely retried.';
