-- Enforce the sole supported application release provider going forward.
-- NOT VALID preserves immutable historical evidence while PostgreSQL enforces
-- the Netlify-only contract for all new and subsequently modified rows.
-- This file defines a migration only; it does not execute against hosted DBs.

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
