-- Add a first-class plugin HumanGate scope without reusing Comms or engineering approvals.
-- Existing gates remain unchanged; all new plugin gates are owner-scoped and payload-bound.
ALTER TABLE public.human_gates
  DROP CONSTRAINT IF EXISTS human_gates_scope_check,
  DROP CONSTRAINT IF EXISTS human_gates_scope_binding_check;

ALTER TABLE public.human_gates
  ADD CONSTRAINT human_gates_scope_check
    CHECK (scope IN ('engineering', 'comms', 'plugin')),
  ADD CONSTRAINT human_gates_scope_binding_check
    CHECK (
      (scope = 'engineering' AND binding->>'kind' = 'engineering') OR
      (scope = 'comms' AND binding->>'kind' = 'comms') OR
      (scope = 'plugin' AND binding->>'kind' = 'plugin')
    );

COMMENT ON CONSTRAINT human_gates_scope_binding_check ON public.human_gates IS
  'Each HumanGate scope has a distinct binding profile; plugin approvals cannot reuse Comms or engineering bindings.';
