# RyanAI architecture, security and patch policy

**Documentation checkpoint:** 10 December 2026  
**Canonical repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`

This policy is a contributor and operator summary. The implementation and detailed contracts linked below are authoritative. It does not certify production readiness.

## 1. Architecture and authority

RyanAI is a modular, human-governed platform. Its authority chain is:

**Human owner/operator → Gen-X policy and authorization → Jarvis coordination → scoped agents/tools → systems of record → evidence and memory.**

- Gen-X enforces authorization; model output cannot authorize itself.
- Jarvis coordinates approved tasks; it cannot grant permissions or approve its own actions.
- Agents use authenticated, least-privilege identities and typed capability contracts.
- Humans retain approval authority for consequential, privileged, financial, external, and production actions.
- Tool and provider results are untrusted input until validated and recorded.
- The 12-Agent / 10-Worker architecture is a contract target, not proof that all components are live or credentialed.

See [architecture overview](docs/ARCHITECTURE.md) and [canonical topology](docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md).

## 2. Approved hosting and build boundaries

**Netlify is the sole approved application hosting target.**

- The Netlify application consists of static Vite web assets plus the canonical Fastify API through Netlify Server.
- Same-origin browser API paths are `/api` and `/api/comms`.
- Selected bounded AgentRun and Studio tasks use Netlify Background Functions and durable PostgreSQL claims/leases; scheduled functions are bounded recovery triggers, not resident workers.
- Resident scheduler/alert loops, standalone MCP workloads, attachment scanning, and other long-running services are not assumed to have been ported merely because Netlify configuration exists.
- `Dockerfile.web` and `Dockerfile.api` are local/CI build-validation contracts. Docker build success is independent of Netlify deployment and health.
- Render, Railway, and Vercel files/statuses are historical only. Do not trigger, repair, configure, or use those providers as a target or fallback.

## 3. Release and review controls

- Work on a focused branch and pull request; do not commit directly to `main`.
- Require exact-candidate CI and security checks to reach terminal passing results.
- Queued, pending, skipped, cancelled, missing, and provider-blocked checks are not passes.
- Require independent human review on every PR. Authors and automation must not substitute for reviewer approval.
- Do not self-merge, enable auto-merge, bypass branch protections, or weaken governance to make a release green.
- Production deployment is a separate manual operation through **Push Deploy - Netlify**. It requires the exact current `main` SHA and explicit `PUSH DEPLOY` selection after the release gate.
- PR merge, successful CI, Docker image creation, or APK artifact upload does not authorize production deployment.
- Production database migrations, secret mutation, paid upgrades, DNS changes, and hosted infrastructure mutations each require their own explicit authorization.

## 4. Data and migration safety

- `database.yml` defines the runtime database contract.
- `supabase/migrations/` owns Supabase-managed Auth, Storage, RLS/grants, and Supabase-specific objects.
- `prisma/migrations/` owns RyanAI primary application schema.
- `prisma/audiobook/migrations/` owns the separate audiobook schema.
- Keep these histories separate. Do not use `db push`, reset, or edits to historical migrations to hide drift.
- Application startup must not execute DDL or migrations.
- Local Compose migrations must target only the isolated local Compose databases.
- Production migration execution requires separate approval, exact-target preflight, migration allowlisting, and staging/disposable evidence.

See [database setup and migration ownership](supabase/README.md) and [installation guide](docs/INSTALLATION.md).

## 5. Comms and durable execution

- RyanAI Comms is connected to the PA Agent workflow. Exclude Gen-X and Jarvis from the Comms workflow itself.
- Human approval is required before consequential outbound communication.
- Inbound provider admission must be durable and idempotent.
- An interrupted `in_flight` operation must be reconciled; never assume it is safe to replay.
- AgentRun execution state is distinct from dispatch and delivery state.
- Provider delivery callbacks append receipt evidence and update delivery projections; they must never rewrite AgentRun execution status.
- Validate provider signatures, owner/destination, replay protection, and idempotency before accepting callbacks.

## 6. Secrets and identity

- Never commit `.env`, `.env.local`, private keys, service-role keys, provider credentials, worker tokens, or database URLs.
- Never put server secrets in `VITE_*` or `EXPO_PUBLIC_*` variables.
- Do not print secrets in logs, PRs, issues, test snapshots, or handoffs.
- Use verified TLS; never disable certificate validation to make a connection succeed.
- Treat uploads, retrieved content, provider payloads, and model outputs as untrusted.

## 7. Patch workflow

1. Inspect the exact current branch/SHA, relevant implementation, tests, docs, and migration owner.
2. State scope, non-goals, acceptance criteria, security/data impact, and rollback.
3. Reproduce the defect and add a regression test before implementation where practical.
4. Make the smallest cohesive change; do not suppress unrelated failures.
5. Run focused checks and record exact commands/results.
6. Review the complete diff for correctness, security, documentation, and scope.
7. Open a PR with changed files, evidence, risks, and rollback; obtain independent human review.
8. Merge only after the exact PR head satisfies required CI/security and review gates.
9. Deploy only through the separately authorized Netlify workflow.

## 8. Required handoff

Every task reports repository, branch, base/head SHA, PR URL, changed paths, behavior, tests actually run, observed outcomes, review/merge state, deployment state (if separately authorized), blockers, risks, rollback, and next action.

Never describe planned, configured, queued, skipped, or unverified behavior as complete.
