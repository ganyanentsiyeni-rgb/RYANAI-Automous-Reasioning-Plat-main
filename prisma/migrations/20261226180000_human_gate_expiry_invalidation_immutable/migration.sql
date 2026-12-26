-- HumanGate authorization lifetime and invalidation are one-way security facts.
-- Do not permit same-status updates to extend expiry or clear an invalidation.
CREATE OR REPLACE FUNCTION public.guard_human_gate_expiry_invalidation()
RETURNS TRIGGER LANGUAGE plpgsql AS $human_gate_expiry_invalidation$
BEGIN
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'HumanGate expiry is immutable; create a new request to change its lifetime'
      USING ERRCODE = '55000';
  END IF;

  IF OLD.invalidated_at IS NOT NULL
     AND NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at THEN
    RAISE EXCEPTION 'HumanGate invalidation is permanent and cannot be cleared or rewritten'
      USING ERRCODE = '55000';
  END IF;

  IF NEW.status = 'invalidated' THEN
    IF NEW.invalidated_at IS NULL THEN
      NEW.invalidated_at := clock_timestamp();
    END IF;
  ELSIF NEW.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'HumanGate invalidation timestamp requires invalidated status'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$human_gate_expiry_invalidation$;

CREATE TRIGGER human_gates_expiry_invalidation_guard
  BEFORE UPDATE ON public.human_gates
  FOR EACH ROW EXECUTE FUNCTION public.guard_human_gate_expiry_invalidation();

COMMENT ON FUNCTION public.guard_human_gate_expiry_invalidation() IS
  'Makes HumanGate expiry immutable and invalidation monotonic; an invalidated gate cannot be reactivated by clearing its timestamp.';
