-- Close the concurrent-review window in the independent HumanGate flow.
-- The decision trigger locks the parent gate row and rechecks its state after
-- acquiring that lock, so concurrent requests cannot append competing reviews.
CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_decisions()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  assigned_reviewer TEXT;
  gate_owner TEXT;
  gate_status TEXT;
BEGIN
  SELECT reviewer_user_id, owner_user_id, status
    INTO assigned_reviewer, gate_owner, gate_status
    FROM public.human_gates
   WHERE id = NEW.human_gate_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HumanGate does not exist' USING ERRCODE = '23503';
  END IF;

  IF TG_TABLE_NAME = 'human_gate_reviews' THEN
    IF gate_status <> 'pending_review' THEN
      RAISE EXCEPTION 'HumanGate review is only allowed while the gate is pending review'
        USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.human_gate_reviews r
       WHERE r.human_gate_id = NEW.human_gate_id
    ) THEN
      RAISE EXCEPTION 'HumanGate already has a review decision'
        USING ERRCODE = '23505';
    END IF;
    IF assigned_reviewer IS NULL OR NEW.actor_user_id IS DISTINCT FROM assigned_reviewer THEN
      RAISE EXCEPTION 'HumanGate review must be submitted by its assigned independent reviewer'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.actor_user_id = gate_owner THEN
      RAISE EXCEPTION 'HumanGate owner cannot review their own request'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'human_gate_approvals' THEN
    IF gate_status <> 'pending_approval' THEN
      RAISE EXCEPTION 'HumanGate approval is only allowed after the owner approval transition'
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
    IF NOT EXISTS (
      SELECT 1 FROM public.human_gate_reviews r
       WHERE r.human_gate_id = NEW.human_gate_id
         AND r.actor_user_id = assigned_reviewer
         AND r.decision = 'accept_for_approval'
    ) THEN
      RAISE EXCEPTION 'HumanGate approval requires an accepted review from its assigned reviewer'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_human_gate_reviewer_decisions() IS
  'Serializes HumanGate review and approval inserts on the parent gate row and enforces one review while pending_review.';
