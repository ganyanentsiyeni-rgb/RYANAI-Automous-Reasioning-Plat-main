-- Serialize HumanGate decisions and enforce the one-review state machine in PostgreSQL.
-- The API already accepts one reviewer decision per gate. This guard makes that
-- invariant hold for concurrent requests and any future direct database writer.
CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_decisions()
RETURNS TRIGGER LANGUAGE plpgsql AS $human_gate_single_decision$
DECLARE
  assigned_reviewer TEXT;
  gate_owner TEXT;
  gate_status TEXT;
  gate_expires_at TIMESTAMPTZ;
  latest_review_actor TEXT;
  latest_review_decision TEXT;
BEGIN
  SELECT reviewer_user_id, owner_user_id, status, expires_at
    INTO assigned_reviewer, gate_owner, gate_status, gate_expires_at
    FROM public.human_gates
   WHERE id = NEW.human_gate_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HumanGate does not exist' USING ERRCODE = '23503';
  END IF;

  IF gate_expires_at <= now() THEN
    RAISE EXCEPTION 'HumanGate has expired' USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'human_gate_reviews' THEN
    IF gate_status IS DISTINCT FROM 'pending_review' THEN
      RAISE EXCEPTION 'HumanGate is not awaiting reviewer decision'
        USING ERRCODE = '23514';
    END IF;
    IF assigned_reviewer IS NULL OR NEW.actor_user_id IS DISTINCT FROM assigned_reviewer THEN
      RAISE EXCEPTION 'HumanGate review must be submitted by its assigned independent reviewer'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.actor_user_id = gate_owner THEN
      RAISE EXCEPTION 'HumanGate owner cannot review their own request'
        USING ERRCODE = '23514';
    END IF;
    -- The row lock above serializes competing reviewer requests. A gate has
    -- exactly one immutable reviewer decision; retries must use the API's
    -- idempotent response rather than append a second decision.
    IF EXISTS (
      SELECT 1 FROM public.human_gate_reviews r
       WHERE r.human_gate_id = NEW.human_gate_id
    ) THEN
      RAISE EXCEPTION 'HumanGate already has a reviewer decision'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'human_gate_approvals' THEN
    IF gate_status IS DISTINCT FROM 'pending_approval' THEN
      RAISE EXCEPTION 'HumanGate is not awaiting owner approval'
        USING ERRCODE = '23514';
    END IF;
    IF assigned_reviewer IS NULL THEN
      RAISE EXCEPTION 'HumanGate requires an assigned independent reviewer before owner approval'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.actor_user_id IS DISTINCT FROM gate_owner THEN
      RAISE EXCEPTION 'HumanGate approval must be submitted by the request owner'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.actor_user_id = assigned_reviewer THEN
      RAISE EXCEPTION 'HumanGate reviewer cannot approve the same request'
        USING ERRCODE = '23514';
    END IF;

    SELECT r.actor_user_id, r.decision
      INTO latest_review_actor, latest_review_decision
      FROM public.human_gate_reviews r
     WHERE r.human_gate_id = NEW.human_gate_id
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT 1;

    IF latest_review_actor IS DISTINCT FROM assigned_reviewer
       OR latest_review_decision IS DISTINCT FROM 'accept_for_approval' THEN
      RAISE EXCEPTION 'HumanGate approval requires the latest accepted review from its assigned reviewer'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$human_gate_single_decision$;

COMMENT ON FUNCTION public.guard_human_gate_reviewer_decisions() IS
  'Serializes HumanGate review and approval transitions; requires one assigned independent reviewer decision, an unexpired gate, and the latest accepted reviewer decision before owner approval.';
