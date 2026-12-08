<!-- Consolidated copy from `docs/release-control-plane.md`; source remains authoritative. -->

# RyanAI Release Control Plane

**Status:** legacy approval-based foundation retained for historical audit only; not production-enabled. The active provider deployment workflow uses the operator's explicit `PUSH DEPLOY` dispatch after exact-SHA CI/security validation. No second-person reviewer or separate approval record is part of the active release path.

## Trust model

The control plane separates three records:

1. **Release manifest** — immutable declaration of one release candidate: repository, exact 40-character source SHA, target environment, operator-dispatch authorization mode, required exact-SHA check results, provider order, and digest-pinned build artifacts.
2. **Release evidence** — append-only events describing what actually happened. Evidence is never inferred from workflow dispatch acceptance.
3. **Provider outcomes** — independent Render, Railway, and Vercel deployment/health events. One provider result never substitutes for another.

Only a manifest with `gate_status: PASSED`, `authorization_mode: operator_dispatch`, successful required checks on the same SHA, the exact provider order `render, railway, vercel`, and digest-pinned artifacts is accepted.

## Operator dispatch authorization

The active provider workflow does not request a reviewer, approver, approval UUID, or separate approval record. The operator starts it with the explicit `PUSH DEPLOY` input. The workflow then verifies the exact current `main` SHA and mandatory exact-SHA CI/security checks before building and recording the immutable manifest.

The `release_approvals` table and its legacy migration are retained as historical schema/audit artifacts only. New release manifests use `governance.authorization_mode = "operator_dispatch"`; new manifests do not reference or consume a release-approval row. The follow-up migration makes the old manifest approval columns nullable and removes the approval-consumption trigger without deleting historical approval records.

## Hashing

Manifest and evidence hashes are SHA-256 over deterministic canonical JSON. Object keys are recursively sorted; array order is preserved; undefined, cyclic, non-finite, and non-JSON values are rejected. The database independently recomputes SHA-256 over the submitted canonical payload.

Evidence appends acquire a transaction-scoped advisory lock per release, read the current chain head, and insert the next event. A database trigger independently checks the previous hash and immutable manifest/source binding. UPDATE and DELETE are rejected for both tables.

## Commands

- `node scripts/release-control-plane.mjs validate-manifest path/to/manifest.json`
- `node scripts/release-control-plane.mjs create-manifest path/to/manifest.json`
- `RELEASE_EVIDENCE_DATABASE_URL=... node scripts/release-control-plane.mjs store-manifest path/to/manifest.json`
- `RELEASE_EVIDENCE_DATABASE_URL=... node scripts/release-control-plane.mjs append-evidence path/to/event.json`
- `RELEASE_EVIDENCE_DATABASE_URL=... node scripts/release-control-plane.mjs verify-chain <release_id>`

The connection string must point to a dedicated, approved evidence database or an approved schema on an existing PostgreSQL deployment. Prefer a least-privilege runtime role that can INSERT/SELECT but cannot UPDATE/DELETE. Migration ownership must remain separate from the runtime writer.

## Release safety

The current provider workflows still deploy provider-native builds from the exact source SHA. They do not yet consume one shared OCI digest across all three providers: Vercel is not an OCI container runtime, and Render/Railway target configuration must be migrated deliberately before replacing source builds with image deployments. The manifest records image digests as candidate build artifacts; provider events must record the actual deployed source SHA and, where supported, deployed artifact digest. Do not claim identical artifacts are live until the provider runtime confirms them.

This foundation is not an authorization to apply the migration or deploy. The release workflow must be wired to the manifest/evidence store, and the environment secrets/variables and database credentials must be configured and tested before activation.
