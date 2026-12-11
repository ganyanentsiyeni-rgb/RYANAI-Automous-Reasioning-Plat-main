-- Normalize active release configuration to Netlify only.
-- Preserve old provider evidence as retired-hosting so audit history remains intact.
-- This migration is additive and must run only through the approved migration pipeline.

UPDATE public.release_manifests
SET provider_order = ARRAY['netlify']::TEXT[]
WHERE provider_order IS DISTINCT FROM ARRAY['netlify']::TEXT[];

UPDATE public.release_approvals
SET provider_order = ARRAY['netlify']::TEXT[]
WHERE provider_order IS DISTINCT FROM ARRAY['netlify']::TEXT[];

UPDATE public.release_evidence
SET provider = 'retired-hosting'
WHERE provider IN ('render', 'railway', 'vercel');

ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifest_provider_order;
ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifest_provider_order
  CHECK (provider_order = ARRAY['netlify']::TEXT[]);

ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approvals_provider_order_check;
ALTER TABLE public.release_approvals
  ADD CONSTRAINT release_approvals_provider_order_check
  CHECK (provider_order = ARRAY['netlify']::TEXT[]);

ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_provider_check;
ALTER TABLE public.release_evidence
  ADD CONSTRAINT release_evidence_provider_check
  CHECK (provider IN ('control-plane', 'retired-hosting', 'netlify'));
