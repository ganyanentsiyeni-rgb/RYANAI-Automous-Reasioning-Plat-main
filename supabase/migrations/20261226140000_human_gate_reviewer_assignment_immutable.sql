-- Reviewer assignment is a one-time governance decision, not a mutable owner preference.
-- Locking the parent human_gates row in the UPDATE trigger serializes concurrent
-- assignment attempts: only the first NULL -> reviewer transition can succeed.
CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_assignment_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $reviewer_assignment_immutable$
BEGIN
  IF NEW.reviewer_user_id IS DISTINCT FROM OLD.reviewer_user_id THEN
    IF OLD.reviewer_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'HumanGate reviewer assignment is immutable once assigned'
        USING ERRCODE = '55000';
    END IF;

    IF NEW.reviewer_user_id IS NOT NULL
       AND (NEW.status IS DISTINCT FROM 'pending_review' OR NEW.expires_at <= now()) THEN
      RAISE EXCEPTION 'HumanGate reviewer can only be assigned to an unexpired pending review'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$reviewer_assignment_immutable$;

COMMENT ON FUNCTION public.guard_human_gate_reviewer_assignment_update() IS
  'Allows exactly one reviewer assignment while pending_review and unexpired; prevents reviewer shopping and concurrent reassignment.';
