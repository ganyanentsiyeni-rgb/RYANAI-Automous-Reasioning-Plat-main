-- Normalize release records to the sole approved hosting target.
-- Preserve historical evidence rows under a neutral classification.

-- Remove prior allow-lists before transforming the existing records.
ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifest_provider_order;
ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approvals_provider_order_check;
ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_provider_check;

UPDATE public.release_manifests
SET provider_order = ARRAY['netlify']::TEXT[]
WHERE provider_order IS DISTINCT FROM ARRAY['netlify']::TEXT[];

UPDATE public.release_approvals
SET provider_order = ARRAY['netlify']::TEXT[]
WHERE provider_order IS DISTINCT FROM ARRAY['netlify']::TEXT[];

UPDATE public.release_evidence
SET provider = 'retired-hosting'
WHERE provider NOT IN ('control-plane', 'netlify');

ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifest_provider_order
  CHECK (provider_order = ARRAY['netlify']::TEXT[]);

ALTER TABLE public.release_approvals
  ADD CONSTRAINT release_approvals_provider_order_check
  CHECK (provider_order = ARRAY['netlify']::TEXT[]);

ALTER TABLE public.release_evidence
  ADD CONSTRAINT release_evidence_provider_check
  CHECK (provider IN ('control-plane', 'retired-hosting', 'netlify'));
