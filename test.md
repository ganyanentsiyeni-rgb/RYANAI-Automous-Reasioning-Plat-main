# RyanAI test and verification plan

**Documentation checkpoint:** 10 December 2026  
**Purpose:** define what each verification layer proves and what evidence is required before merge or release.

## 1. Verification layers

| Layer | What it proves | Does not prove |
|---|---|---|
| Static analysis / typecheck | Source conforms to configured static rules | Runtime correctness |
| Unit tests | Covered isolated behavior | Database/provider integration |
| Contract tests | API, event, schema, runtime and adapter compatibility | External provider delivery |
| Integration tests | Components work together against controlled dependencies | Production readiness |
| Migration validation | Migration chain applies to disposable/staging target | Production migration approval |
| Security checks | Executed scanners did not report their covered findings | Absence of all vulnerabilities |
| Web/API build | Application artifacts compile | Deployment or runtime health |
| Docker image build | `Dockerfile.web` or `Dockerfile.api` can produce an image | Netlify deployment or container runtime correctness |
| Netlify deploy | Netlify accepts a specific artifact/revision | Full product acceptance |
| Runtime smoke / health | Target responds to defined probes | Every user journey or integration works |
| Mobile APK build | Android package is produced and signature/package checks pass | Installation, login, permissions, or device runtime |

## 2. Primary local checks

Run from the repository root:

```sh
npm ci --include=dev --legacy-peer-deps
npm run typecheck
npm run lint
npm run test:netlify-server
npm run build:web
npm run build:server
```

The broad repository gate is `npm run validate`. It includes many governance, test, database, workflow, and build checks and may require Docker, Python, or disposable services. Record unavailable prerequisites as blocked/not run.

Docker image builds are separate:

```sh
docker build -f Dockerfile.web --target web -t ryanai-web:ci .
docker build -f Dockerfile.api --target api -t ryanai-api:ci .
```

These builds do not deploy images or exercise Netlify.

## 3. CI and release evidence

The approved application deployment path is Netlify only. The required evidence is determined by the current workflow files and exact-SHA release catalogue. At minimum, review:

- application validation (typecheck, lint, unit/contract tests and builds);
- Agent API regression tests;
- Netlify runtime and hosting-boundary contract;
- Docker Web and API image build/scan jobs;
- database schema and disposable migration validation;
- CodeQL, Codacy, secret scanning, container security, SBOM and supply-chain checks where required by the exact-SHA gate;
- CI execution completeness and release-governance checks.

A missing, pending, queued, skipped, cancelled, failed, stale-SHA, or provider-blocked check is not a pass. A newer commit invalidates evidence tied only to an earlier SHA.

Render, Railway, and Vercel are not deployment targets. Their historical statuses must not be retried or used as fallback evidence. MCP has its own build/authentication/health contracts and is not a second hosting provider.

## 4. AgentRun and Comms regression matrix

Required behavior includes:

- Duplicate inbound provider event returns the original admission/result and does not create duplicate execution.
- Concurrent duplicate admission is serialized by a durable uniqueness/idempotency boundary.
- Worker crash before admission commit does not leave a phantom accepted operation.
- Worker crash while `in_flight` enters an explicit uncertain/reconciliation path; it is not blindly replayed.
- Provider reconciliation records accepted, rejected, delivered, undelivered, or unknown outcomes without fabricating certainty.
- AgentRun state and outbound dispatch/delivery state remain separate.
- Delivery callbacks append receipts and update dispatch projections without rewriting message or AgentRun execution state.
- Duplicate callbacks are idempotent.
- Invalid signatures, stale timestamps, replayed callbacks, unknown dispatch IDs, and cross-owner callbacks are rejected.
- Sensitive message bodies, phone numbers, email addresses, and credentials are not exposed in logs.
- Cancellation, retry, timeout, lease expiry, and terminal-state transitions are covered.

## 5. Database and migration validation

- Identify the owning migration system before changing schema.
- Validate against a clean disposable database or isolated staging branch.
- Test upgrade from the committed predecessor, not only a generated fresh schema.
- Verify foreign keys, indexes, constraints, RLS/grants, and migration ledger ownership.
- Keep Supabase, primary Prisma, and audiobook Prisma histories separate.
- Never use production data in fixtures.
- Never use schema push, reset, or rewritten historical migrations to conceal drift.
- Production migrations require separate explicit approval and staging evidence.

## 6. Release acceptance

A candidate is eligible for human review only when:

1. Scope and acceptance criteria are met.
2. Relevant regression tests pass.
3. Required CI and security checks pass on the exact PR head SHA.
4. Docker Web/API validation is complete where required by CI.
5. Database changes are validated against the correct owner and migration history.
6. No unresolved critical security or data-integrity issue remains.
7. The complete diff has been reviewed and an independent human review is recorded.

Merge and deployment are separate approval events. Production deployment requires the manual **Push Deploy - Netlify** workflow, exact current `main` SHA, explicit `PUSH DEPLOY` selection, and successful release gate. Production migration approval remains separate.

## 7. Status vocabulary

- **Passed:** terminal successful result on the exact candidate SHA.
- **Failed:** terminal unsuccessful result; identify job and logs.
- **Queued / pending / in progress:** not a pass.
- **Skipped:** not a pass unless explicitly documented as not applicable and accepted by policy.
- **Cancelled:** not a pass.
- **Missing:** no evidence found.
- **Blocked:** prerequisite, permission, capacity, or provider limitation prevented execution.
- **Built:** artifact was produced; no deployment implied.
- **Merged:** change is on the target branch; no deployment implied.
- **Deployed:** provider confirms deployment of the exact artifact/commit.
- **Runtime-verified:** required health and smoke checks passed against that deployment.
