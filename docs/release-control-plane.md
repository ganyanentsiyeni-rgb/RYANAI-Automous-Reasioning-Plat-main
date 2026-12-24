# RyanAI Release Control Plane

**Status:** Netlify is the sole active application deployment target. The release workflow is manually dispatched with the exact confirmation phrase `PUSH DEPLOY`, verifies the exact current `main` SHA, and requires the canonical CI/security checks to pass on that SHA. `AGENTS.md` requires independent human review on every PR and before any release. The active release workflow does not itself enforce or record that review, so it is a required process gate the operator must confirm before dispatch and record outside this workflow; a green workflow run is not evidence of that review. This document describes the source contract; it does not authorize a deployment or database operation.

## Trust model

The control plane separates three records:

1. **Release manifest** — immutable declaration of one release candidate: repository, exact 40-character source SHA, target environment, operator-dispatch authorization mode, required exact-SHA check results, provider order, and the Netlify application source/build contract.
2. **Release evidence** — append-only events describing what actually happened. Evidence is never inferred from workflow dispatch acceptance.
3. **Deployment outcomes** — Netlify deployment and health events, recorded against the exact source SHA.

A new active manifest must have `gate_status: PASSED`, `authorization_mode: operator_dispatch`, `provider_order: ["netlify"]`, successful uniquely named required checks on the same exact SHA, and an application artifact with `provider: "netlify"`, `source_commit_sha` equal to the manifest source SHA, and `build_contract: "netlify.toml"`. It must not contain unused container-image artifacts. The validator retains legacy image-manifest validation for historical compatibility; that does not make image publication part of the Netlify release path.

## Operator dispatch authorization

The active release workflow does not request a reviewer, approver, approval UUID, or separate approval record, so independent human review required by `AGENTS.md` must be confirmed by the operator before dispatch and recorded outside the workflow. The operator starts it from `main` with the exact current 40-character commit SHA and the explicit `PUSH DEPLOY` input. The workflow re-runs reusable exact-SHA CI/CD validation and checks the canonical required CI/security producers before it creates a manifest.

The `release_approvals` table and its legacy migration are retained as historical schema/audit artifacts only. New release manifests use `governance.authorization_mode = "operator_dispatch"`; they do not consume a release-approval row. The follow-up schema migration makes the old manifest approval columns nullable and removes the approval-consumption trigger without deleting historical approval records.

## Netlify application build contract

The release manifest binds the application to the exact source SHA and `netlify.toml`. The release workflow checks out that SHA, installs the locked dependencies and pinned Netlify CLI, runs `netlify build --context production`, verifies that `dist/index.html` exists, and only then runs the production Netlify deploy command. The Netlify build configuration compiles the Vite frontend and Fastify server for the Netlify application runtime.

The active Netlify release workflow does not log in to GHCR, publish API/web container images, or scan newly published GHCR images. Dockerfile build and security validation remain a separate CI concern; no container publication is implied by a Netlify source-build manifest.

Netlify is the only authorized application hosting and deployment target. No alternate hosting path or fallback is part of the RyanAI release architecture.

## Runtime boundary

The Netlify application path covers the static frontend and the compatible Fastify server runtime. It does not mean the entire Docker Compose topology runs on Netlify. Background workers, MCP workloads, Redis-dependent coordination, and always-on polling require separate compatible designs and remain incomplete until their adapters, durability, and readiness checks are verified. Existing Supabase, audiobook PostgreSQL, and MongoDB data remain under their current ownership.

## Hashing and evidence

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

A successful CI run does not deploy anything. The only active production release command is the manual Netlify workflow with exact-SHA validation and the explicit `PUSH DEPLOY` confirmation. The workflow's manifest/evidence database operations are release-time actions and remain behind that gate; no hosted database write or migration is performed by ordinary CI or by this documentation change.

No deployment, GHCR publication, hosted migration, hosted schema write, secret change, DNS change, or production traffic cutover is authorized by this document.
