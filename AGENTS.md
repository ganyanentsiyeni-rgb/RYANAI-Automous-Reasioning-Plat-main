# RyanAI Engineering Contract

This repository uses an alignment-first, evidence-driven engineering workflow. These rules apply to Jarvis, RyanAI coding agents, human contributors, and delegated workers.

## Authority and safety
- RyanAI remains the permission and execution authority. Jarvis coordinates engineering; it does not grant itself permissions.
- Work in a scoped branch and isolated, disposable workspace. Never mount a developer home directory or production data into an agent sandbox.
- Never expose, copy, or log credentials. CI/agent identities must be least-privilege and short-lived where supported.
- Agents may propose code, migrations, PRs and plans. They must not merge, deploy, change secrets, provision paid resources, or apply production migrations.
- Human review and required CI/security checks remain mandatory. A PR, green unit test, or healthy process is not proof of end-to-end readiness.

## Alignment before implementation
For every non-trivial feature, bug fix, migration, or infrastructure change:
1. Inspect the relevant code, tests, architecture and current main commit before proposing edits.
2. Summarize the requested outcome, current behavior, constraints, non-goals and acceptance criteria.
3. Identify unresolved decisions, assumptions, dependencies, data/security impact and rollback.
4. Ask one consolidated set of material questions only where the answer changes implementation. Do not ask again for decisions already recorded.
5. When enough is known, record a concise spec/decision record and proceed. Do not turn every minor detail into a question.
6. Re-open alignment only when new evidence invalidates an assumption, scope materially changes, or a destructive/high-risk decision is required.

No implementation begins while a material, user-owned decision remains unresolved. If no such decision exists, state the assumptions and proceed.

## Engineering loop
- TDD: write a failing test for each meaningful behavior before implementation; demonstrate red, then green, then refactor.
- Bugs: reproduce, minimise, form a falsifiable hypothesis, instrument, fix, and add a regression test.
- Architecture: prefer deep modules and narrow interfaces; document durable domain terms and decisions.
- Review: review the diff against both repository standards and the agreed spec. Do not review only for style.
- Handoff: leave branch, commit, changed files, decisions, tests, evidence, risks and next action.
- PRs must state scope, tests/evidence, migration and rollback risks, and explicit non-goals.

## Evidence and reporting
Report only commands actually run and results actually observed. Distinguish implemented, locally tested, CI-passed, reviewed, merged, deployed and runtime-verified states. A skipped test is not a pass. A configured provider is not authenticated. Never manufacture success evidence.

## Neon database workflow
RyanAI uses Neon only in an explicitly selected environment and branch. The current approved audiobook staging target is:
- Project: `neon-byzantium-bucket` (`ancient-frost-85604914`)
- Region / PostgreSQL: `aws-us-east-1` / PostgreSQL 18
- Staging branch: `audiobook-staging` (`br-rapid-frog-bbi455gu`)

Rules:
- Use only the `audiobook-staging` branch for RyanAI audiobook schema, migration, fixture and integration-test work. The project's `main` branch is the protected production source; do not target it for application migrations, test writes, data imports, schema changes or cleanup.
- The staging branch is isolated from `main`, but it is not a substitute for a disposable test branch. Before each migration test that writes schema/data, create a short-lived child branch from `audiobook-staging`, run the test there, record the result, and clean up only after confirming the branch is disposable and no work needs preserving.
- Do not copy production data, secrets, personal data or real user audio into staging. Use synthetic or sanitized fixtures.
- Install project-level Neon tooling with Node.js 22.20 or newer (this repository declares Node.js 24.x): `npx neon@latest init -y --skill neon --mcp-auth oauth --mcp-config-location project --no-link --no-config`. This configures skills and the hosted MCP server without linking a database, writing a `neon.ts`, or pulling database credentials.
- After CLI authentication, link the workspace to the approved branch without writing credentials to dotenv files: `npx neon@latest link --project-id ancient-frost-85604914 --branch audiobook-staging --no-env-pull -y`. Keep the generated `.neon` context local and git-ignored. Never run `neon env pull` in this repository unless the user explicitly approves a secure secret-injection method.
- Use pooled `DATABASE_URL` for normal application traffic. Use the direct, unpooled connection for Prisma migrations, schema migration tooling, dumps/restores, logical replication and session-level operations. Keep TLS certificate verification enabled; never use `rejectUnauthorized: false`.
- Prefer read-only Neon diagnostics (`neon inspect db`) and schema diffs (`neon diff`) before and after migration work. Treat schema changes and data writes as staging-only unless a separately approved production change exists.
- Never commit connection strings, passwords, API keys, `.env`, `.env.local`, or `.neon`. Do not print secrets in logs, PRs, issues or handoffs. Use OAuth for interactive MCP access; use a project-scoped API key only for approved automation.
- Do not reset roles, rotate credentials, change Neon project settings, alter Neon Auth, create paid resources, deploy services, or modify the protected production `main` branch without explicit user approval.
- Before running destructive SQL, deleting branches, importing data, or applying migrations, explain the target branch, impact and rollback plan and obtain explicit approval. Never run schema/data mutations against `main`.


## Current RyanAI execution and release contract (10 December 2026)

- **Hosting:** Netlify is the sole approved application deployment target. It hosts the Vite static frontend and the canonical Fastify API through Netlify Server, with selected bounded Background/Scheduled Function adapters. Render, Railway, and Vercel configuration/statuses are historical only; do not trigger, repair, configure, or use them as deployment targets or fallbacks.
- **Docker:** `Dockerfile.web` and `Dockerfile.api` are independent local/CI build-validation contracts. A Docker image build does not deploy to Netlify and does not prove runtime health.
- **Release:** Production deployment is a separate manual GitHub Actions workflow, **Push Deploy - Netlify**. It requires the exact current `main` SHA and the explicit `PUSH DEPLOY` input, then validates the exact SHA and required CI/security checks before deployment. Ordinary pushes, PR merges, and successful CI do not deploy production.
- A release is not green until all required checks have terminal passing results on the exact candidate SHA, independent human review is recorded, Netlify identifies the deployed revision, and required runtime health checks pass. Queued, pending, skipped, cancelled, missing, stale-SHA, or provider-blocked evidence is not a pass.
- Do not push documentation or application changes directly to `main`. Use a focused branch and pull request. Require independent human review on every PR. Never self-merge, enable auto-merge, bypass review/checks, or weaken governance to make a release green.
- Netlify production deployment does not authorize production database migrations, secret creation/modification/rotation, paid upgrades, DNS changes, or unrelated production infrastructure mutations; those remain separately approved.
- Netlify Server is request-scaled, not a permanently resident daemon. Do not describe scheduler loops, alert polling, resident worker loops, attachment scanning, or standalone MCP workloads as migrated unless their own supported runtime path is implemented and verified.
- Comms inbound admission must be durable/idempotent. An interrupted `in_flight` operation is not silently marked failed or retried as safe: reconcile with the provider and record an explicit uncertain/reconciled outcome.
- Keep AgentRun execution lifecycle separate from outbound dispatch and provider delivery receipts. Delivery callbacks are append-only evidence and may update dispatch projections; they must not overwrite execution state.
- Follow the migration owner for each schema object. Supabase, primary Prisma, and audiobook Prisma migration histories are separate; do not use `db push`, reset, or edited historical migrations to conceal drift. Application startup must not run DDL.
- Live external communications require verified provider callback signatures, verified owner/destination, and explicit authorization for the test action. Credentials stay in protected runtime settings and never enter docs, source, logs, or chat.
- Report the exact branch, base/head SHA, changed paths, commands/tests actually run, and observed results. Distinguish not-run, queued, skipped, failed, passed, blocked, built, merged, deployed, and runtime-verified.

## Documentation maintenance

- Keep README concise and current; place installation procedures in `docs/INSTALLATION.md` and link from the README.
- Keep `docs/ARCHITECTURE.md` as the architecture overview and `docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md` as the detailed topology contract.
- Update `RyanAI Documents.md` whenever canonical documents are added or moved.
- Date audit snapshots and clearly mark historical evidence. Do not leave an old provider or deployment baseline presented as current.
- Separate implemented behavior, target architecture, and unverified capability. Link to the owning runbook rather than duplicating operational procedures.
