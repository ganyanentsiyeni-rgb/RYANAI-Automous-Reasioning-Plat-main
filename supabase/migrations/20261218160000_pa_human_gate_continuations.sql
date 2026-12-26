-- Durable, owner/delegation-bound PA continuation outbox.
-- Approval creates a claimable row in the same transaction as the HumanGate decision.
-- Rejection creates a terminal row and can never be claimed.
CREATE TABLE public.pa_human_gate_continuations (
  id TEXT PRIMARY KEY,
  human_gate_id TEXT NOT NULL UNIQUE REFERENCES public.human_gates(id) ON DELETE RESTRICT,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  agent_run_id TEXT NOT NULL REFERENCES public.agent_runs(id) ON DELETE RESTRICT,
  delegation_id UUID NOT NULL REFERENCES public.pa_delegations(id) ON DELETE RESTRICT,
  binding_hash CHAR(64) NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'claimed', 'completed', 'closed', 'failed')),
  available_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ(6),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT pa_human_gate_continuations_lease_pair
    CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
  CONSTRAINT pa_human_gate_continuations_decision_status
    CHECK ((decision = 'approve' AND status <> 'closed') OR (decision = 'reject' AND status = 'closed'))
);

CREATE INDEX pa_human_gate_continuations_claim_idx
  ON public.pa_human_gate_continuations(status, available_at, lease_expires_at);
CREATE INDEX pa_human_gate_continuations_owner_created_idx
  ON public.pa_human_gate_continuations(owner_user_id, created_at);
