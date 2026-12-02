-- Preserve the v2 lease-only scanner contract after the legacy RPC hardening.
-- PR #1271 re-granted service_role on the old scan claim/finish functions even
-- though the v2 worker uses generation tokens and the earlier lease migration
-- intentionally removed service_role access to those legacy entry points.
REVOKE ALL ON FUNCTION public.claim_ryanai_attachment_scan() FROM service_role;
REVOKE ALL ON FUNCTION public.finish_ryanai_attachment_scan(text, text, text, text) FROM service_role;

-- A lease token alone is not sufficient after expiry: a stale worker must not
-- finalize after its lease deadline, even if no replacement worker has claimed
-- the row yet. The token is rotated on reclaim; expiry is an independent fence.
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
  SET orphan_purged_at = CASE WHEN p_purged THEN now() ELSE s.orphan_purged_at END,
      orphan_cleanup_last_error = CASE WHEN p_purged THEN NULL ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      orphan_cleanup_lease_token = NULL,
      orphan_cleanup_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.orphan_cleanup_lease_token = p_lease_token
    AND s.orphan_cleanup_lease_expires_at > now()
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
  SET purged_at = CASE WHEN p_purged THEN now() ELSE s.purged_at END,
      quarantine_purge_last_error = CASE WHEN p_purged THEN NULL
        ELSE left(COALESCE(p_error, 'Storage removal failed'), 300) END,
      quarantine_purge_lease_token = NULL,
      quarantine_purge_lease_expires_at = NULL
  WHERE s.id = p_id
    AND s.status = 'infected'
    AND s.quarantine_purge_lease_token = p_lease_token
    AND s.quarantine_purge_lease_expires_at > now()
    AND s.purged_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quarantine purge lease was lost or expired';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.finish_ryanai_orphan_attachment_cleanup_v1(bigint, uuid, boolean, text) IS
  'Finalizes an orphan cleanup only while the matching lease token is unexpired.';
COMMENT ON FUNCTION public.finish_ryanai_quarantine_purge_v1(bigint, uuid, boolean, text) IS
  'Finalizes a quarantine purge only while the matching lease token is unexpired.';
