# Legacy release-approval API — not part of active Push Deploy

**Status:** retained as a legacy application API and historical schema contract. It is not used to authorize provider deployment.

The active `PUSH DEPLOY` workflow does not request an approval UUID, call `scripts/verify-release-approval.mjs`, read `release_approvals`, or require a reviewer/approver. The operator's explicit workflow dispatch is the release command. Exact current-main SHA validation and mandatory exact-SHA CI/security checks remain required before provider artifact creation and rollout.

The existing routes and `release_approvals` table may contain historical records. They are not consumed by new release manifests. New manifests use `governance.authorization_mode = "operator_dispatch"`. The follow-up schema migration makes legacy manifest attribution columns nullable and removes the manifest trigger that consumed approval rows; it does not delete historical approval records.

Do not re-enable this API as a deployment gate or add reviewer/approver requirements to the production environments.
