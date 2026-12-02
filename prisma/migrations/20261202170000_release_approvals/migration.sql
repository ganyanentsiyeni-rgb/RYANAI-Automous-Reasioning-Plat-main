-- Dedicated human approval contract for provider releases.
-- Separate from SecurityApproval: phase-1 security approvals explicitly exclude production.
-- Schema only; this migration does not apply itself to any hosted database.

CREATE TABLE IF NOT EXISTS public.release_approvals (
  approval_id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL,
  commit_sha CHAR(40) NOT NULL CHECK (commit_sha ~ '^[0-9a-f]{40}$'),
  branch TEXT NOT NULL,
  target_environment TEXT NOT NULL CHECK (target_environment IN ('staging', 'production')),
  provider_order TEXT[] NOT NULL CHECK (provider_order = ARRAY['render','railway','vercel']::TEXT[]),
  request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reason TEXT,
  requested_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  CONSTRAINT release_approval_expiry_after_request CHECK (expires_at > requested_at),
  CONSTRAINT release_approval_decision_shape CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL AND consumed_at IS NULL)
    OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL
        AND (status <> 'rejected' OR consumed_at IS NULL))
  ),
  CONSTRAINT release_approval_separation_of_duties CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

CREATE INDEX IF NOT EXISTS release_approvals_status_expiry_idx
  ON public.release_approvals (status, expires_at);
CREATE INDEX IF NOT EXISTS release_approvals_release_commit_idx
  ON public.release_approvals (release_id, commit_sha);

ALTER TABLE public.release_manifests
  ADD CONSTRAINT release_manifests_approval_ref_fkey
  FOREIGN KEY (approval_ref) REFERENCES public.release_approvals(approval_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE OR REPLACE FUNCTION public.guard_release_approval_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'release_approvals are retained for audit; deletion is prohibited'
      USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.decided_by IS NOT NULL
       OR NEW.decided_at IS NOT NULL OR NEW.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'release approval requests must begin pending'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'pending' AND NEW.status IN ('approved','rejected')
     AND OLD.approval_id = NEW.approval_id
     AND OLD.release_id = NEW.release_id
     AND OLD.commit_sha = NEW.commit_sha
     AND OLD.branch = NEW.branch
     AND OLD.target_environment = NEW.target_environment
     AND OLD.provider_order = NEW.provider_order
     AND OLD.request_hash = NEW.request_hash
     AND OLD.requested_by = NEW.requested_by
     AND OLD.requested_at = NEW.requested_at
     AND OLD.expires_at = NEW.expires_at
     AND OLD.consumed_at IS NULL
     AND NEW.decided_by IS NOT NULL AND NEW.decided_at IS NOT NULL
     AND NEW.consumed_at IS NULL
  THEN RETURN NEW; END IF;
  IF OLD.status = 'approved' AND NEW.status = 'approved'
     AND OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL
     AND OLD.approval_id = NEW.approval_id
     AND OLD.release_id = NEW.release_id
     AND OLD.commit_sha = NEW.commit_sha
     AND OLD.branch = NEW.branch
     AND OLD.target_environment = NEW.target_environment
     AND OLD.provider_order = NEW.provider_order
     AND OLD.request_hash = NEW.request_hash
     AND OLD.requested_by = NEW.requested_by
     AND OLD.decided_by = NEW.decided_by
     AND OLD.reason IS NOT DISTINCT FROM NEW.reason
     AND OLD.requested_at = NEW.requested_at
     AND OLD.expires_at = NEW.expires_at
     AND OLD.decided_at = NEW.decided_at
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'release approval mutation is not an allowed state transition'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS release_approval_mutation_guard ON public.release_approvals;
CREATE TRIGGER release_approval_mutation_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.release_approvals
  FOR EACH ROW EXECUTE FUNCTION public.guard_release_approval_mutation();

CREATE OR REPLACE FUNCTION public.consume_release_approval_for_manifest()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  approval_record public.release_approvals%ROWTYPE;
  expected_request_hash TEXT;
BEGIN
  SELECT * INTO approval_record FROM public.release_approvals
    WHERE approval_id = NEW.approval_ref FOR UPDATE;
  expected_request_hash := encode(digest(
    NEW.release_id || E'\n' || lower(NEW.commit_sha) || E'\n' ||
    NEW.branch || E'\n' || NEW.target_environment || E'\n' ||
    array_to_string(NEW.provider_order, ','),
    'sha256'
  ), 'hex');
  IF NOT FOUND
     OR approval_record.status <> 'approved'
     OR approval_record.expires_at <= NOW()
     OR approval_record.consumed_at IS NOT NULL
     OR approval_record.release_id <> NEW.release_id
     OR approval_record.commit_sha <> NEW.commit_sha
     OR approval_record.branch <> NEW.branch
     OR approval_record.target_environment <> NEW.target_environment
     OR approval_record.provider_order <> NEW.provider_order
     OR approval_record.request_hash <> expected_request_hash
     OR approval_record.decided_by IS DISTINCT FROM NEW.approved_by
  THEN
    RAISE EXCEPTION 'release manifest requires a valid, unused, exact-candidate human approval'
      USING ERRCODE = '23514';
  END IF;
  UPDATE public.release_approvals SET consumed_at = NOW()
    WHERE approval_id = approval_record.approval_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS release_manifest_approval_consume ON public.release_manifests;
CREATE TRIGGER release_manifest_approval_consume
  BEFORE INSERT ON public.release_manifests
  FOR EACH ROW EXECUTE FUNCTION public.consume_release_approval_for_manifest();

ALTER TABLE public.release_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.release_approvals FROM PUBLIC;
DO $release_approval_roles$
DECLARE role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.release_approvals FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE public.release_approvals TO service_role;
  END IF;
END;
$release_approval_roles$;
