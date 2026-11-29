-- Make provider media identity concurrency-safe and retain metadata deletion history.
-- Multiple webhook retries can race between findFirst and create; the unique index
-- is the database authority for one provider media ID per owner/source.
DO $
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.communication_attachments
    WHERE provider_media_id IS NOT NULL
    GROUP BY owner_user_id, source, provider_media_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate Comms provider media identities exist; reconcile metadata before applying the uniqueness migration';
  END IF;
END;
$;

CREATE UNIQUE INDEX IF NOT EXISTS communication_attachments_provider_media_identity_key
  ON public.communication_attachments(owner_user_id, source, provider_media_id);

CREATE OR REPLACE FUNCTION public.audit_ryanai_comms_attachment_metadata_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.communication_attachment_audit
    (communication_attachment_id, owner_user_id, event, metadata)
  VALUES
    (OLD.id, OLD.owner_user_id, 'metadata_removed',
     jsonb_build_object(
       'bucket_id', OLD.bucket_id,
       'object_name', OLD.object_name,
       'source', OLD.source,
       'provider_media_id', OLD.provider_media_id
     ));
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_ryanai_comms_attachment_metadata_delete()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ryanai_comms_attachment_metadata_delete_audit
  ON public.communication_attachments;
CREATE TRIGGER ryanai_comms_attachment_metadata_delete_audit
AFTER DELETE ON public.communication_attachments
FOR EACH ROW EXECUTE FUNCTION public.audit_ryanai_comms_attachment_metadata_delete();
