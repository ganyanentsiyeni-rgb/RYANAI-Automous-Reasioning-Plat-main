-- Assign a distinct authenticated human reviewer to each HumanGate.
-- The gate owner remains the approval authority; reviewer and approver cannot be the same user.
ALTER TABLE public.human_gates
  ADD COLUMN reviewer_user_id TEXT
  REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE public.human_gates
  ADD CONSTRAINT human_gates_reviewer_distinct_from_owner
  CHECK (reviewer_user_id IS NULL OR reviewer_user_id <> owner_user_id);

CREATE INDEX human_gates_reviewer_status_created_idx
  ON public.human_gates(reviewer_user_id, status, created_at DESC)
  WHERE reviewer_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_decisions()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  assigned_reviewer TEXT;
  gate_owner TEXT;
BEGIN
  SELECT reviewer_user_id, owner_user_id
    INTO assigned_reviewer, gate_owner
    FROM public.human_gates
   WHERE id = NEW.human_gate_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HumanGate does not exist' USING ERRCODE = '23503';
  END IF;

  IF TG_TABLE_NAME = 'human_gate_reviews' THEN
    IF assigned_reviewer IS NULL OR NEW.actor_user_id IS DISTINCT FROM assigned_reviewer THEN
      RAISE EXCEPTION 'HumanGate review must be submitted by its assigned independent reviewer'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.actor_user_id = gate_owner THEN
      RAISE EXCEPTION 'HumanGate owner cannot review their own request'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'human_gate_approvals' THEN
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

CREATE TRIGGER human_gate_reviews_assigned_reviewer_guard
  BEFORE INSERT ON public.human_gate_reviews
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_reviewer_decisions();

CREATE TRIGGER human_gate_approvals_owner_guard
  BEFORE INSERT ON public.human_gate_approvals
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_reviewer_decisions();


CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_assignment_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $reviewer_assignment_guard$
BEGIN
  IF NEW.reviewer_user_id IS DISTINCT FROM OLD.reviewer_user_id
     AND EXISTS (SELECT 1 FROM public.human_gate_reviews r WHERE r.human_gate_id = OLD.id) THEN
    RAISE EXCEPTION 'HumanGate reviewer assignment is immutable after the first review'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$reviewer_assignment_guard$;

CREATE TRIGGER human_gates_reviewer_assignment_immutable
  BEFORE UPDATE OF reviewer_user_id ON public.human_gates
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_reviewer_assignment_update();

COMMENT ON COLUMN public.human_gates.reviewer_user_id IS
  'Assigned independent human reviewer. Must differ from owner_user_id; approval remains owner-only.';
