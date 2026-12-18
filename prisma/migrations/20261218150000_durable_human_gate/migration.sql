-- Durable HumanGate records. This migration defines the contract only;
-- it is not permission to apply it to a hosted database.
CREATE TABLE public.human_gates (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  requester_kind TEXT NOT NULL CHECK (requester_kind IN ('human', 'agent')),
  requester_agent_run_id TEXT REFERENCES public.agent_runs(id) ON DELETE RESTRICT,
  scope TEXT NOT NULL CHECK (scope IN ('engineering', 'comms')),
  action TEXT NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 160),
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review','reviewed','pending_approval','approved','rejected',
      'expired','invalidated','blocked','executing','completed','failed')),
  binding JSONB NOT NULL CHECK (jsonb_typeof(binding) = 'object'),
  binding_hash CHAR(64) NOT NULL CHECK (binding_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key TEXT NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 200),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ(6) NOT NULL,
  invalidated_at TIMESTAMPTZ(6),
  consumed_at TIMESTAMPTZ(6),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT human_gates_requester_binding_check CHECK (
    (requester_kind = 'agent' AND requester_agent_run_id IS NOT NULL) OR
    (requester_kind = 'human' AND requester_agent_run_id IS NULL)
  ),
  CONSTRAINT human_gates_scope_binding_check CHECK (
    (scope = 'engineering' AND binding->>'kind' = 'engineering') OR
    (scope = 'comms' AND binding->>'kind' = 'comms')
  ),
  CONSTRAINT human_gates_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT human_gates_invalidation_check CHECK (
    (status = 'invalidated' AND invalidated_at IS NOT NULL) OR
    (status <> 'invalidated')
  ),
  CONSTRAINT human_gates_consumption_check CHECK (
    (status IN ('executing','completed','failed') AND consumed_at IS NOT NULL) OR
    (status NOT IN ('executing','completed','failed'))
  )
);
CREATE UNIQUE INDEX human_gates_owner_idempotency_key
  ON public.human_gates(owner_user_id, idempotency_key);
CREATE INDEX human_gates_owner_status_created_idx
  ON public.human_gates(owner_user_id, status, created_at DESC);
CREATE INDEX human_gates_requester_run_created_idx
  ON public.human_gates(requester_agent_run_id, created_at DESC)
  WHERE requester_agent_run_id IS NOT NULL;
CREATE INDEX human_gates_status_expiry_idx
  ON public.human_gates(status, expires_at);

CREATE TABLE public.human_gate_reviews (
  id TEXT PRIMARY KEY,
  human_gate_id TEXT NOT NULL REFERENCES public.human_gates(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('accept_for_approval','request_changes')),
  note TEXT,
  evidence JSONB,
  policy_rule_id TEXT,
  session_provenance_hash CHAR(64) NOT NULL
    CHECK (session_provenance_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW()
);
CREATE INDEX human_gate_reviews_gate_created_idx
  ON public.human_gate_reviews(human_gate_id, created_at);
CREATE INDEX human_gate_reviews_actor_created_idx
  ON public.human_gate_reviews(actor_user_id, created_at);

CREATE TABLE public.human_gate_approvals (
  id TEXT PRIMARY KEY,
  human_gate_id TEXT NOT NULL REFERENCES public.human_gates(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  note TEXT,
  evidence JSONB,
  policy_rule_id TEXT,
  session_provenance_hash CHAR(64) NOT NULL
    CHECK (session_provenance_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX human_gate_approvals_gate_unique
  ON public.human_gate_approvals(human_gate_id);
CREATE INDEX human_gate_approvals_gate_created_idx
  ON public.human_gate_approvals(human_gate_id, created_at);
CREATE INDEX human_gate_approvals_actor_created_idx
  ON public.human_gate_approvals(actor_user_id, created_at);

CREATE TABLE public.human_gate_events (
  id TEXT PRIMARY KEY,
  human_gate_id TEXT NOT NULL REFERENCES public.human_gates(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (length(btrim(event_type)) BETWEEN 1 AND 120),
  payload JSONB NOT NULL,
  previous_hash CHAR(64) CHECK (previous_hash IS NULL OR previous_hash ~ '^[0-9a-f]{64}$'),
  hash CHAR(64) NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW()
);
CREATE INDEX human_gate_events_gate_created_idx
  ON public.human_gate_events(human_gate_id, created_at);

CREATE OR REPLACE FUNCTION public.reject_human_gate_history_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'HumanGate decision and event history is append-only'
    USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER human_gate_reviews_immutable
  BEFORE UPDATE OR DELETE ON public.human_gate_reviews
  FOR EACH ROW EXECUTE FUNCTION public.reject_human_gate_history_mutation();
CREATE TRIGGER human_gate_approvals_immutable
  BEFORE UPDATE OR DELETE ON public.human_gate_approvals
  FOR EACH ROW EXECUTE FUNCTION public.reject_human_gate_history_mutation();
CREATE TRIGGER human_gate_events_immutable
  BEFORE UPDATE OR DELETE ON public.human_gate_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_human_gate_history_mutation();

CREATE OR REPLACE FUNCTION public.guard_human_gate_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  transition_allowed BOOLEAN := FALSE;
BEGIN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     OR NEW.requester_kind IS DISTINCT FROM OLD.requester_kind
     OR NEW.requester_agent_run_id IS DISTINCT FROM OLD.requester_agent_run_id
     OR NEW.scope IS DISTINCT FROM OLD.scope
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.binding IS DISTINCT FROM OLD.binding
     OR NEW.binding_hash IS DISTINCT FROM OLD.binding_hash
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'HumanGate request identity and binding are immutable; create a new gate'
      USING ERRCODE = '55000';
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  transition_allowed := CASE OLD.status
    WHEN 'pending_review' THEN NEW.status IN ('reviewed','blocked','expired','invalidated')
    WHEN 'reviewed' THEN NEW.status IN ('pending_approval','pending_review','blocked','expired','invalidated')
    WHEN 'pending_approval' THEN NEW.status IN ('approved','rejected','blocked','expired','invalidated')
    WHEN 'approved' THEN NEW.status IN ('executing','invalidated')
    WHEN 'executing' THEN NEW.status IN ('completed','failed','invalidated')
    ELSE FALSE
  END;
  IF NOT transition_allowed THEN
    RAISE EXCEPTION 'Illegal HumanGate transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('reviewed','pending_approval','approved','rejected','executing','completed','failed')
     AND NOT EXISTS (SELECT 1 FROM public.human_gate_reviews r
                     WHERE r.human_gate_id = OLD.id AND r.decision = 'accept_for_approval') THEN
    RAISE EXCEPTION 'HumanGate requires an accepted human review before approval progression'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status IN ('approved','executing','completed','failed')
     AND NOT EXISTS (SELECT 1 FROM public.human_gate_approvals a
                     WHERE a.human_gate_id = OLD.id AND a.decision = 'approve') THEN
    RAISE EXCEPTION 'HumanGate approval transition requires an immutable approve decision'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'rejected'
     AND NOT EXISTS (SELECT 1 FROM public.human_gate_approvals a
                     WHERE a.human_gate_id = OLD.id AND a.decision = 'reject') THEN
    RAISE EXCEPTION 'HumanGate rejection transition requires an immutable reject decision'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER human_gates_update_guard
  BEFORE UPDATE ON public.human_gates
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_update();

COMMENT ON TABLE public.human_gates IS
  'Owner-scoped durable human decision requests; delivery receipts are not decisions.';
COMMENT ON TABLE public.human_gate_reviews IS
  'Append-only authenticated human review decisions, separate from approval.';
COMMENT ON TABLE public.human_gate_approvals IS
  'Append-only authenticated human approval/rejection decisions.';
COMMENT ON TABLE public.human_gate_events IS
  'Append-only hash-linked HumanGate audit events.';
