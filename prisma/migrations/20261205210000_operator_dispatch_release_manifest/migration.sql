-- Release manifests are authorized by the operator's explicit PUSH DEPLOY dispatch
-- after exact-main-SHA CI/security validation. No separate approval record is required.
-- Preserve existing approval records and manifest audit columns as nullable legacy data.

ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifests_approval_ref_fkey;

ALTER TABLE public.release_manifests
  ALTER COLUMN approved_by DROP NOT NULL,
  ALTER COLUMN approval_ref DROP NOT NULL;

DROP TRIGGER IF EXISTS release_manifest_approval_consume ON public.release_manifests;
DROP FUNCTION IF EXISTS public.consume_release_approval_for_manifest();

CREATE OR REPLACE FUNCTION public.verify_release_manifest_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF encode(digest(NEW.canonical_payload, 'sha256'), 'hex') <> NEW.manifest_sha256 THEN
    RAISE EXCEPTION 'release manifest SHA-256 does not match canonical payload'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.manifest_payload->>'release_id' IS DISTINCT FROM NEW.release_id
     OR NEW.manifest_payload#>>'{source,commit_sha}' IS DISTINCT FROM NEW.commit_sha
     OR NEW.manifest_payload#>>'{source,branch}' IS DISTINCT FROM NEW.branch
     OR NEW.manifest_payload#>>'{source,target_environment}' IS DISTINCT FROM NEW.target_environment
     OR NEW.manifest_payload#>>'{governance,authorization_mode}' IS DISTINCT FROM 'operator_dispatch'
     OR NEW.manifest_payload->>'gate_status' IS DISTINCT FROM 'PASSED'
     OR NEW.manifest_payload#>'{governance,provider_order}' IS DISTINCT FROM to_jsonb(NEW.provider_order) THEN
    RAISE EXCEPTION 'release manifest columns do not match its operator-dispatch payload'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
