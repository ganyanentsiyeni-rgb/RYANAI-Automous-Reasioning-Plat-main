-- Add the independent reviewer assignment contract omitted from the
-- original durable HumanGate table migration. This is a schema change only;
-- CI applies it to disposable databases. It is not permission to mutate a
-- hosted database.
ALTER TABLE public.human_gates
  ADD COLUMN reviewer_user_id TEXT;

ALTER TABLE public.human_gates
  ADD CONSTRAINT human_gates_reviewer_user_fk
  FOREIGN KEY (reviewer_user_id) REFERENCES public.users(id)
  ON DELETE RESTRICT;

ALTER TABLE public.human_gates
  ADD CONSTRAINT human_gates_reviewer_must_differ_from_owner
  CHECK (reviewer_user_id IS NULL OR reviewer_user_id <> owner_user_id);

CREATE INDEX human_gates_reviewer_status_created_idx
  ON public.human_gates(reviewer_user_id, status, created_at DESC)
  WHERE reviewer_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_human_gate_reviewer_assignment()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reviewer_user_id IS NOT NULL
     AND NEW.reviewer_user_id = NEW.owner_user_id THEN
    RAISE EXCEPTION 'HumanGate owner cannot review their own request'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.reviewer_user_id IS NOT NULL
     AND NEW.reviewer_user_id IS DISTINCT FROM OLD.reviewer_user_id THEN
    RAISE EXCEPTION 'HumanGate reviewer assignment is immutable'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER human_gates_reviewer_assignment_guard
  BEFORE UPDATE OF reviewer_user_id ON public.human_gates
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_reviewer_assignment();

COMMENT ON COLUMN public.human_gates.reviewer_user_id IS
  'The single independent human reviewer assigned by the gate owner; immutable once set.';
