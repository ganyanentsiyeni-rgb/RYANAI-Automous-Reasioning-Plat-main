-- Include detached Comms metadata in orphan cleanup eligibility.
-- A message may still exist after a reservation is removed (for example, an
-- upload failure with an ambiguous Storage outcome). Its bytes are unreferenced
-- and must not remain indefinitely just because the parent message survives.
CREATE OR REPLACE FUNCTION public.claim_ryanai_orphan_attachment_cleanup(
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
        (s.bucket_id = 'ryanai-comms-attachments' AND (
          NOT EXISTS (
            SELECT 1 FROM public.communication_messages m
            WHERE m.id = split_part(s.object_name, '/', 3)
              AND m.conversation_id = split_part(s.object_name, '/', 2)
          )
          OR NOT EXISTS (
            SELECT 1 FROM public.communication_attachments a
            WHERE a.object_name = s.object_name
              AND a.owner_user_id = s.user_id
              AND a.communication_message_id = split_part(s.object_name, '/', 3)
              AND a.bucket_id = s.bucket_id
          )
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

REVOKE ALL ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)
  TO service_role;
