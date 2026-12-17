-- Enforce Netlify for newly written release records without rewriting immutable history.
-- PostgreSQL NOT VALID preserves existing rows but checks every new or updated row.

ALTER TABLE public.release_manifests
  DROP CONSTRAINT IF EXISTS release_manifest_provider_order;
ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifest_provider_order
  CHECK (provider_order = ARRAY['netlify']::TEXT[]) NOT VALID;

ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approvals_provider_order_check;
ALTER TABLE public.release_approvals
  ADD CONSTRAINT release_approvals_provider_order_check
  CHECK (provider_order = ARRAY['netlify']::TEXT[]) NOT VALID;

ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_provider_check;
ALTER TABLE public.release_evidence
  ADD CONSTRAINT release_evidence_provider_check
  CHECK (provider IN ('control-plane', 'netlify')) NOT VALID;
