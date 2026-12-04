# Provider and reasoning degradation telemetry — 4 December 2026

## Finding

The worker persists provider success/failure events, while the three-brain planner can complete in degraded mode after one or more brain calls fail. The provider-attempt report previously queried only provider-attempt event types, so a degraded reasoning run could be presented without an explicit run-level degradation record.

## Patch

- Classify degraded planner outcomes as `standalone_logic`, `specialists_without_logic`, `partial_specialist_synthesis`, or `verification_failed`.
- Persist an append-only `reasoning.degraded` AgentRun evidence event with failed brain roles, available brain roles, strategy, and verification state. No raw provider error text or credentials are included.
- Extend the read-only provider-attempt report to return provider attempts, reasoning degradation events, and actual fallback-strategy events separately.
- Keep `AgentRun.status` authoritative and unchanged by reporting evidence.

## Interpretation

A degraded event records the reasoning plan's state; it does not assert that a provider retry or provider switch occurred. `verification_failed` is a degraded run but is not counted as a fallback. Other classified strategies are counted as fallback events.

## Validation boundary

This is a draft source patch. Exact-head CI, security checks, route-level regression coverage, independent review, and runtime verification are still required. No merge, deployment, production migration, or provider-live claim is authorized by this change.