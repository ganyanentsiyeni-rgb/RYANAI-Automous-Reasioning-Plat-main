-- Add Netlify to the release control-plane contract without invalidating
-- immutable historical manifests, legacy approval rows, or their evidence.
-- Schema-only migration: no hosted database is modified by this file.

ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifest_provider_order;
ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifest_provider_order
  CHECK (
    provider_order = ARRAY['render','railway','vercel']::TEXT[]
    OR provider_order = ARRAY['render','railway','netlify']::TEXT[]
  );

ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approvals_provider_order_check;
ALTER TABLE public.release_approvals
  ADD CONSTRAINT release_approvals_provider_order_check
  CHECK (
    provider_order = ARRAY['render','railway','vercel']::TEXT[]
    OR provider_order = ARRAY['render','railway','netlify']::TEXT[]
  );

ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_provider_check;
ALTER TABLE public.release_evidence
  ADD CONSTRAINT release_evidence_provider_check
  CHECK (provider IN ('control-plane','render','railway','vercel','netlify'));
