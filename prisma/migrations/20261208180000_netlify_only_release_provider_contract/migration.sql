-- Netlify is the only provider in new release manifests and approvals.
-- Historical Render/Railway/Vercel order rows and evidence remain auditable.
-- Schema-only: no data updates, external connection, or migration execution here.

ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifest_provider_order;
ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifest_provider_order
  CHECK (
    provider_order = ARRAY['render','railway','vercel']::TEXT[]
    OR provider_order = ARRAY['render','railway','netlify']::TEXT[]
    OR provider_order = ARRAY['netlify']::TEXT[]
  );

ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approvals_provider_order_check;
ALTER TABLE public.release_approvals
  ADD CONSTRAINT release_approvals_provider_order_check
  CHECK (
    provider_order = ARRAY['render','railway','vercel']::TEXT[]
    OR provider_order = ARRAY['render','railway','netlify']::TEXT[]
    OR provider_order = ARRAY['netlify']::TEXT[]
  );

ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_provider_check;
ALTER TABLE public.release_evidence
  ADD CONSTRAINT release_evidence_provider_check
  CHECK (provider IN ('control-plane','render','railway','vercel','netlify'));
