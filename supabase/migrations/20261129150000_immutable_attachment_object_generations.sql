-- Preserve scan verdicts and serialize object replacement with scanner and cleanup leases.
-- New uploads must use a fresh object path; an existing object may be finalized from
-- its signed-upload reservation only while no scan row exists.
CREATE OR REPLACE FUNCTION public.guard_ryanai_attachment_object_generation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
  v_purged_at timestamptz;
  v_orphan_lease_expires_at timestamptz;
  v_quarantine_lease_expires_at timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.bucket_id NOT IN ('ryanai-attachments', 'ryanai-comms-attachments')
       AND NEW.bucket_id NOT IN ('ryanai-attachments', 'ryanai-comms-attachments') THEN
      RETURN NEW;
    END IF;

    IF OLD.bucket_id <> NEW.bucket_id OR OLD.name <> NEW.name THEN
      RAISE EXCEPTION 'Attachment object paths are immutable; upload a new object generation'
        USING ERRCODE = '22023';
    END IF;

    -- Storage signed-upload reservations may be finalized by an UPDATE before a
    -- scan row exists. Once a scan row exists, lock it against concurrent claimers.
    SELECT s.status, s.purged_at, s.orphan_cleanup_lease_expires_at,
           s.quarantine_purge_lease_expires_at
      INTO v_status, v_purged_at, v_orphan_lease_expires_at,
           v_quarantine_lease_expires_at
    FROM public.ryanai_attachment_scans s
    WHERE s.bucket_id = OLD.bucket_id AND s.object_name = OLD.name
    FOR UPDATE;

    IF FOUND THEN
      IF v_status = 'infected' OR v_purged_at IS NOT NULL THEN
        RAISE EXCEPTION 'An infected or purged attachment generation cannot be replaced'
          USING ERRCODE = '42501';
      END IF;
      IF v_orphan_lease_expires_at > now()
         OR v_quarantine_lease_expires_at > now() THEN
        RAISE EXCEPTION 'An attachment under cleanup lease cannot be replaced'
          USING ERRCODE = '55000';
      END IF;
      RAISE EXCEPTION 'An attachment generation with scan history cannot be replaced; allocate a new object path'
        USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.bucket_id IN ('ryanai-attachments', 'ryanai-comms-attachments') THEN
    -- Scan rows are retained as tombstones after Storage bytes are deleted. Never
    -- allow a later INSERT to reuse that path and erase its prior verdict.
    PERFORM 1
    FROM public.ryanai_attachment_scans s
    WHERE s.bucket_id = NEW.bucket_id AND s.object_name = NEW.name
    FOR UPDATE;
    IF FOUND THEN
      RAISE EXCEPTION 'Attachment path has prior scan history; allocate a new object path'
        USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_ryanai_attachment_object_generation()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ryanai_attachment_object_generation_guard ON storage.objects;
CREATE TRIGGER ryanai_attachment_object_generation_guard
BEFORE INSERT OR UPDATE ON storage.objects
FOR EACH ROW
EXECUTE FUNCTION public.guard_ryanai_attachment_object_generation();

COMMENT ON FUNCTION public.guard_ryanai_attachment_object_generation() IS
  'Preserves attachment scan history: signed-upload finalization is allowed before scan enqueue, but infected/purged paths and active cleanup leases cannot be replaced or reused.';
