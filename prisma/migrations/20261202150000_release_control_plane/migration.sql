-- Immutable release manifests and tamper-evident, append-only release evidence.
-- This migration only defines the schema. Applying it to any hosted database
-- requires the separately governed migration process.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.release_manifests (
  release_id TEXT PRIMARY KEY,
  manifest_sha256 CHAR(64) NOT NULL UNIQUE,
  commit_sha CHAR(40) NOT NULL,
  branch TEXT NOT NULL,
  target_environment TEXT NOT NULL,
  provider_order TEXT[] NOT NULL,
  approved_by TEXT NOT NULL,
  approval_ref TEXT NOT NULL,
  gate_status TEXT NOT NULL CHECK (gate_status IN ('PASSED')),
  manifest_payload JSONB NOT NULL,
  canonical_payload TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT release_manifest_commit_sha_format CHECK (commit_sha ~ '^[0-9a-f]{40}$'),
  CONSTRAINT release_manifest_hash_format CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT release_manifest_provider_order CHECK (provider_order = ARRAY['render','railway','vercel']::TEXT[]),
  CONSTRAINT release_manifests_release_hash_key UNIQUE (release_id, manifest_sha256)
);

CREATE INDEX IF NOT EXISTS release_manifests_commit_sha_idx
  ON public.release_manifests (commit_sha);
CREATE INDEX IF NOT EXISTS release_manifests_created_at_idx
  ON public.release_manifests (created_at DESC);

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
     OR NEW.manifest_payload#>>'{governance,approved_by}' IS DISTINCT FROM NEW.approved_by
     OR NEW.manifest_payload#>>'{governance,approval_ref}' IS DISTINCT FROM NEW.approval_ref
     OR NEW.manifest_payload->>'gate_status' IS DISTINCT FROM 'PASSED'
     OR NEW.manifest_payload#>'{governance,provider_order}' IS DISTINCT FROM to_jsonb(NEW.provider_order) THEN
    RAISE EXCEPTION 'release manifest columns do not match its payload'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_release_manifest_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'release_manifests are immutable; create a new release candidate'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS release_manifest_insert_guard ON public.release_manifests;
CREATE TRIGGER release_manifest_insert_guard
  BEFORE INSERT ON public.release_manifests
  FOR EACH ROW EXECUTE FUNCTION public.verify_release_manifest_insert();
DROP TRIGGER IF EXISTS release_manifest_immutable ON public.release_manifests;
CREATE TRIGGER release_manifest_immutable
  BEFORE UPDATE OR DELETE ON public.release_manifests
  FOR EACH ROW EXECUTE FUNCTION public.prevent_release_manifest_mutation();

CREATE TABLE IF NOT EXISTS public.release_evidence (
  evidence_id UUID PRIMARY KEY,
  seq_no BIGINT GENERATED ALWAYS AS IDENTITY,
  release_id TEXT NOT NULL REFERENCES public.release_manifests(release_id) ON DELETE RESTRICT,
  manifest_sha256 CHAR(64) NOT NULL,
  commit_sha CHAR(40) NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('control-plane','render','railway','vercel')),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'gate_evaluated','approval_verified','artifact_built','artifact_scanned',
    'deploy_started','health_verified','deploy_failed','rollback_triggered','comms_notified'
  )),
  actor TEXT NOT NULL,
  prev_evidence_hash CHAR(64),
  record_hash CHAR(64) NOT NULL,
  canonical_payload TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT release_evidence_hash_format CHECK (record_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT release_evidence_prev_hash_format CHECK (prev_evidence_hash IS NULL OR prev_evidence_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT release_evidence_manifest_hash_fkey
    FOREIGN KEY (release_id, manifest_sha256)
    REFERENCES public.release_manifests(release_id, manifest_sha256)
    ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX IF NOT EXISTS release_evidence_release_seq_idx
  ON public.release_evidence (release_id, seq_no);
CREATE INDEX IF NOT EXISTS release_evidence_commit_sha_idx
  ON public.release_evidence (commit_sha);

-- Browser/client roles receive no direct access to release-control records.
ALTER TABLE public.release_manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_evidence ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.verify_release_evidence_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  latest_hash CHAR(64);
  manifest_commit CHAR(40);
  payload JSONB;
BEGIN
  -- Serialize concurrent appends for the same release before checking the head.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.release_id, 0));

  SELECT record_hash INTO latest_hash
    FROM public.release_evidence
    WHERE release_id = NEW.release_id
    ORDER BY seq_no DESC
    LIMIT 1;

  IF NEW.prev_evidence_hash IS DISTINCT FROM latest_hash THEN
    RAISE EXCEPTION 'release evidence chain head mismatch'
      USING ERRCODE = '23514';
  END IF;
  IF encode(digest(NEW.canonical_payload, 'sha256'), 'hex') <> NEW.record_hash THEN
    RAISE EXCEPTION 'release evidence SHA-256 does not match canonical payload'
      USING ERRCODE = '23514';
  END IF;
  payload := NEW.canonical_payload::jsonb;
  IF payload->>'release_id' IS DISTINCT FROM NEW.release_id
     OR payload->>'manifest_sha256' IS DISTINCT FROM btrim(NEW.manifest_sha256)
     OR payload->>'commit_sha' IS DISTINCT FROM btrim(NEW.commit_sha)
     OR payload->>'provider' IS DISTINCT FROM NEW.provider
     OR payload->>'event_type' IS DISTINCT FROM NEW.event_type
     OR payload->>'actor' IS DISTINCT FROM NEW.actor
     OR payload->'details' IS DISTINCT FROM NEW.details
     OR NULLIF(payload->>'prev_evidence_hash', '') IS DISTINCT FROM btrim(NEW.prev_evidence_hash)
     OR (payload->>'recorded_at')::timestamptz IS DISTINCT FROM NEW.recorded_at THEN
    RAISE EXCEPTION 'release evidence columns do not match canonical payload'
      USING ERRCODE = '23514';
  END IF;

  SELECT commit_sha INTO manifest_commit
    FROM public.release_manifests
    WHERE release_id = NEW.release_id
      AND manifest_sha256 = NEW.manifest_sha256;
  IF manifest_commit IS NULL OR manifest_commit <> NEW.commit_sha THEN
    RAISE EXCEPTION 'release evidence source SHA does not match immutable manifest'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_release_evidence_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'release_evidence is append-only; append a correction event instead'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS release_evidence_insert_guard ON public.release_evidence;
CREATE TRIGGER release_evidence_insert_guard
  BEFORE INSERT ON public.release_evidence
  FOR EACH ROW EXECUTE FUNCTION public.verify_release_evidence_insert();
DROP TRIGGER IF EXISTS release_evidence_immutable ON public.release_evidence;
CREATE TRIGGER release_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.release_evidence
  FOR EACH ROW EXECUTE FUNCTION public.prevent_release_evidence_mutation();
