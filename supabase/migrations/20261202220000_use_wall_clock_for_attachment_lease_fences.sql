-- Tighten lease completion fencing to use wall-clock time at the UPDATE predicate.
-- now() is fixed at transaction start in PostgreSQL; a transaction that begins
-- before expiry but waits on a row lock could otherwise complete after expiry.
-- Keep this as a new forward-only migration; never rewrite an applied migration.

CREATE OR REPLACE FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(
  p_id bigint,
  p_lease_token uuid,
  p_purged boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL OR p_purged IS NULL THEN
    RAISE EXCEPTION 'Cleanup id, lease token, and result are required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ryanai_attachment_scans s
  SET orphan_purged_at = CASE WHEN p_purged THEN clock_timestamp() ELSE s.orphan_purged_at END,
      orphan_cleanup_last_error = CASE WHEN p_purged THEN NULL
        ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      orphan_cleanup_lease_token = NULL,
      orphan_cleanup_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.orphan_cleanup_lease_token = p_lease_token
    AND s.orphan_cleanup_lease_expires_at > clock_timestamp()
    AND s.orphan_purged_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachment orphan cleanup lease was lost or expired';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_ryanai_quarantine_purge_v1(
  p_id bigint,
  p_lease_token uuid,
  p_purged boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL OR p_purged IS NULL THEN
    RAISE EXCEPTION 'Purge id, lease token, and result are required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ryanai_attachment_scans s
  SET purged_at = CASE WHEN p_purged THEN clock_timestamp() ELSE s.purged_at END,
      quarantine_purge_last_error = CASE WHEN p_purged THEN NULL
        ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      quarantine_purge_lease_token = NULL,
      quarantine_purge_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.status = 'infected'
    AND s.quarantine_purge_lease_token = p_lease_token
    AND s.quarantine_purge_lease_expires_at > clock_timestamp()
    AND s.purged_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quarantine purge lease was lost or expired';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(bigint, uuid, boolean, text) IS
  'Finalizes orphan cleanup only while its matching lease is unexpired at the database write.';
COMMENT ON FUNCTION public.finish_ryanai_quarantine_purge_v1(bigint, uuid, boolean, text) IS
  'Finalizes quarantine purge only while its matching lease is unexpired at the database write.';
