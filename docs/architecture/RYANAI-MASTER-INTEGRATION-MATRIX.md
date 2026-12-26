# RyanAI Master Integration Matrix

**Snapshot date:** 26 December 2026.
**Base:** `main` at `7d5d68a` (includes PR #2408).
**Status of this document:** dated, static evidence snapshot. It does not state that any component is live. A component counts as live only when a dated runtime record names the environment, the exact SHA, the command and the sanitized result. This snapshot contains no such record.

**Method and limits**

- Sources: files and string matches on `main` at `7d5d68a`, read from a shallow clone. Environment variables are listed by name only. No values were read.
- No tests were executed in this snapshot. The session had no package installs, no Docker daemon and no database connection.
- CI and PR facts come from the GitHub REST API on 26 December 2026, and from dated CI reports in `docs/status/`.
- No secret was read, created or changed. No merge, deploy, ruleset change, workflow dispatch or production database change was made.

---

## 1. Status terms

| Term | Meaning |
| --- | --- |
| `DECLARED` | Named in docs or a registry only. |
| `SOURCE` | Implementation files exist on `main`. No live evidence. |
| `PENDING_CERTIFICATION` | `config/providers/provider-certification-matrix.yaml` states this status. |
| `EVALUATION_ONLY` | The same YAML restricts the provider to evaluation. |
| `BLOCKED` | A named blocker is recorded in repository evidence. |
| `NOT VERIFIED` | Nothing in this snapshot establishes the claim either way. |
| `LIVE-VERIFIED` | No component meets this in this snapshot. |

---

## 2. Data stores (three databases plus Redis)

Compose services listed below start by default. A service with no `profiles:` key starts on `docker compose up`. Each database name is the compose service name. The "Local" column refers to the Compose stack, not to hosted services.

| Component | Role (from repo) | Compose (default start) | Source | Tests | Runtime evidence | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Supabase PostgreSQL (primary) | System of record. Prisma owns the app schema (`public`, `auth`); Supabase SQL migrations own Supabase objects. `pgvector` is used for memory retrieval. | `postgres` | `prisma/schema.prisma`, `prisma/migrations/`, `supabase/migrations/` (44 files), `src/db/migrate.ts` | `scripts/docker-local-stores-contract.node-test.mjs` (15 Dec: 9 pass on the Docker branch) | None for hosted Supabase. | `SOURCE`. The bootstrap-only Prisma baseline marker is implemented for non-production only (owner-approved 15 Dec, `docs/status/ryanai-ci-verification-2026-12-15.md` §5 D1). |
| Neon PostgreSQL (audiobook) | Separate audiobook store with its own schema and migration chain. | `audiobook-postgres` | `prisma/audiobook/schema.prisma`, `prisma/audiobook/migrations/` | Same contract file. | None. | `SOURCE`. Any Neon work is limited to the `audiobook-staging` branch (AGENTS.md). Never `main`. |
| MongoDB Atlas (document) | Separate document store. Connection is by `MONGODB_URI` name. | `mongodb` | `src/server/mongoRuntime.ts`, `src/config/databaseConfig.ts` | `src/server/mongoRuntime.test.ts` | None. Recap reports an M0 auto-pause on 21 Dec; this is not in repo docs and is not verified here. | `BLOCKED`. `src/server/launcher.ts` line 349 sets `mongoSchemaReady = mongoConnected && mongoInspection.schemaReady`. The 20 Dec report records that the schema flag stays `false` until a real schema inventory exists (`docs/status/ryanai-ci-verification-2026-12-20.md` §6). |
| Redis | Cache and queue acceleration only. Compose comment: "Redis is the cache/queue store." Not authoritative for memory, approvals or tasks. | `redis` (`redis:7-alpine`) | `src/server/connectRedis.test.ts`, `src/server/readiness.ts`, `src/server/redisCredentialConsistency.ts` | Present. | None. | `SOURCE` |

**Topology discrepancy (needs one authoritative statement):**

- `docs/INSTALLATION.md` line 116 says audiobook PostgreSQL and MongoDB are "optional in the default configuration."
- `docs/INSTALLATION.md` line 163 says the default Compose stack starts them, and the API waits for them.
- `docker-compose.yml` gives them no profile, so they start by default. This matches line 163, not line 116.

**Superseded evidence:** `docs/status/ryanai-ci-verification-2026-12-15.md` §3.3 describes a `docker-compose.local-stores.yml` overlay and an `optional-stores` profile. Neither exists on `main`. Two tests now assert that both names are absent: `scripts/ci/docker-topology-contract.node-test.mjs` (line 39) and `scripts/docker-local-stores-contract.node-test.mjs` (line 114).

---

## 3. Firebase, FCM and PhoneLink (Android)

| Component | Role | Config (names only) | Source | Tests | CI / runtime evidence | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Firebase Cloud Messaging (server push) | Device push for PhoneLink. Not a RyanAI database. Supabase remains the identity provider. | `FIREBASE_SERVICE_ACCOUNT_JSON`, `PHONELINK_FCM_ENABLED`, `PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY` | `src/server/phoneLink/fcm.ts`: returns `false` unless `PHONELINK_FCM_ENABLED === 'true'` and a service account is present. | `src/server/phoneLink/fcm.test.ts` | None. | `SOURCE`. FCM is off unless explicitly enabled. |
| Firebase Android client config | Android client registration (`co.ryanganyane.ryanai` per recap). | `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64` (named in the recap; **not** in `.env.example`) | Not verified in source. | None. | Recap says the earlier Firebase project check found no Android app registered. That is not in repo docs. | `NOT VERIFIED` |
| PhoneLink companion (Android APK) | Pairing and notification companion. Host is pinned at build time. | `RYANAI_PHONE_LINK_HOST` (repo variable) or Gradle `phonelinkRyanaiHost` | `src/server/routes/phoneLink.ts`, `docs/phonelink/README.md` | `src/server/routes/phoneLink.test.ts` | Android build failed with TS7016 on `react-native` declarations at `56df47f4` (`docs/status/ryanai-ci-verification-2026-12-20.md` table row). A re-run on `ebb20a3` was needed and is not recorded. | `BLOCKED` (build). Physical device not verified. |

---

## 4. Brains and providers

**Important limit:** `config/providers/provider-certification-matrix.yaml` is read by only one repository script, `scripts/create-ryanai-artifact-manifest.mjs`. No provider runtime file reads it. So the certification statuses below are documentation and manifest state. This matrix does not establish that the runtime enforces them.

| Provider | Role in registry | Defaults (source) | Credential names | Certification status (YAML) |
| --- | --- | --- | --- | --- |
| NVIDIA NIM | Primary brain | Endpoint `https://integrate.api.nvidia.com/v1`; model `nvidia/nemotron-3-ultra-550b-a55b` (`src/agent/providerRegistry.ts`) | `NVIDIA_API_KEY`, `NVIDIA_API_ENDPOINT` | `PENDING_CERTIFICATION` |
| Qwen | Secondary brain | Endpoint family Together, `https://api.together.xyz/v1` (fallback `TOGETHER_API_ENDPOINT`); model `Qwen/Qwen3-235B-A22B-Instruct-2507-tput` | `QWEN_API_KEY`, `QWEN_API_ENDPOINT` | `PENDING_CERTIFICATION` |
| OpenAI-compatible Logic | Logic brain | Model `gpt-4o-mini` when `LOGIC_REASONING_MODEL`, `LM_STUDIO_MODEL` and `OPENAI_MODEL` are unset (`src/agent/providerConfig.ts` line 213). The registry's `defaultModels` lists `gpt-6.3-astra` first (`providerRegistry.ts` line 64). | `LOGIC_API_KEY`, falling back to `OPENAI_API_KEY` | `PENDING_CERTIFICATION` (provider `openai`) |
| Ollama | Explicit local adapter for a selected role. No automatic fallback in YAML. | `OLLAMA_BASE_URL` (fallback `OLLAMA_URL`) | `OLLAMA_AUTH_TOKEN` (optional for loopback) | `PENDING_CERTIFICATION` |
| GigaChat | Evaluation only. OAuth adapter. Blocked in staging and production. | `GIGACHAT_API_ENDPOINT`, `GIGACHAT_AUTH_KEY`, `GIGACHAT_EVAL_APPROVED` | `GIGACHAT_AUTH_KEY` | `EVALUATION_ONLY`. The YAML says no PII and no production traffic. |
| DeepSeek | Additional adapter | `DEEPSEEK_API_ENDPOINT` | `DEEPSEEK_API_KEY` | `PENDING_CERTIFICATION` |
| Anthropic | Additional adapter | `ANTHROPIC_API_ENDPOINT` | `ANTHROPIC_API_KEY` | `PENDING_CERTIFICATION` |
| OpenRouter | Additional adapter | `OPENROUTER_API_ENDPOINT` | `OPENROUTER_API_KEY` | `PENDING_CERTIFICATION` |
| xAI / Grok | Additional adapter | `GROK_API_ENDPOINT` (fallback `XAI_BASE_URL`) | `GROK_API_KEY` (fallback `XAI_API_KEY`) | `PENDING_CERTIFICATION` |

The YAML's routing matrix sets `allowed_fallbacks: []` for primary, secondary and logic. The fail-closed behaviour in code was not verified in this snapshot.

---

## 5. Module agents: 13 in code, 12 in the spec

| # | Registry id (`src/agent/moduleAgentRegistry.ts`) | Name | In the 12-module spec? |
| --- | --- | --- | --- |
| 1 | `admin-module-agent` | Admin Steward | Yes (Admin Console) |
| 2 | `operator-module-agent` | Operations Operator | Yes (Operator Console) |
| 3 | `cockpit-module-agent` | Cockpit Observer | Yes (Command Cockpit) |
| 4 | `quant-module-agent` | Quant Researcher | Yes (Quant Lab) |
| 5 | `audiobook-module-agent` | Audiobook Producer | Yes (Audiobook Studio) |
| 6 | `comms-module-agent` | Communications Steward | Yes (Communications) |
| 7 | `github-module-agent` | Repository Engineer | Yes (GitHub Engineering) |
| 8 | `inference-module-agent` | Inference Analyst | Yes (Inference Console) |
| 9 | `memory-module-agent` | Memory Curator | Yes (Memory Vault) |
| 10 | `voice-module-agent` | Voice Quality Analyst | Yes (Voice) |
| 11 | `studio-module-agent` | Studio Builder | Yes (RyanAI Studio) |
| 12 | `operations-module-agent` | Reliability Coordinator | Yes (Operations Center) |
| 13 | `ai-inspector-module-agent` | AI Inspector | **No. Code only.** |

**Conflicting statements in the repository:**

- `RYANAI-12-MODULE-AGENT-WORKFORCE.md` says: "Exactly twelve unique module agents and module IDs are defined."
- `src/agent/moduleAgentRegistry.ts` sets `RYANAI_MODULE_AGENT_COUNT = 13`. `src/agent/missionControl.test.ts` line 8 asserts 13.
- `src/agent/workforceRuntime.ts` header comment says "twelve module agents," but its checks compare against `RYANAI_MODULE_AGENT_COUNT`. The comment is stale.
- `docs/CI-CD_githubworkflows/SYSTEM_ARCHITECTURE.md` line 70 says 13.
- `src/components/admin/AdminSettingsHub.tsx` says "twelve primary RyanAI UI areas." That counts UI areas, not agents, and is a different concept.

---

## 6. Specialist workers: 10 declared

Source: `src/agent/workerRegistry.ts`, which declares `RYANAI_WORKER_COUNT = 10`. Consumers: `src/agent/workforceRuntime.ts`, `src/server/routes/internalJarvisRoutes.ts`, `src/server/routes/engineeringEvidenceRoutes.ts`, and the Studio worker files.

| # | Worker id | Name | Task types (registry) |
| --- | --- | --- | --- |
| 1 | `coordinator` | Coordinator | planning, triage, coordination |
| 2 | `repository-auditor` | Repository Auditor | repository-audit, inventory, documentation-audit, ai-inspector.audit, ai-inspector.report |
| 3 | `ci-diagnostics` | CI Diagnostics | ci-failure, test-failure, build-failure |
| 4 | `security-auditor` | Security Auditor | security-audit, dependency-audit, container-audit |
| 5 | `runtime-infrastructure` | Runtime and Infrastructure | runtime-audit, infrastructure-audit, health-check |
| 6 | `data-queue` | Database and Queue | database-audit, queue-audit, worker-recovery |
| 7 | `provider-verification` | Provider Verification | provider-audit, brain-health, inference-verification |
| 8 | `communications` | Communications and Identity | communications-audit, identity-audit, localization-audit |
| 9 | `frontend-accessibility` | Frontend and Accessibility | frontend-audit, accessibility-audit, ui-regression |
| 10 | `release-readiness` | Documentation and Release Readiness | release-audit, documentation, readiness-review |

**Liveness:** `docs/CI-CD_githubworkflows/SYSTEM_ARCHITECTURE.md` line 70 states that a worker is live "only when a real process has a fresh healthy persisted heartbeat." No heartbeat record exists in the repository. Status: `SOURCE` for definitions. Live: `NOT VERIFIED`.

---

## 7. Subsystems

| Subsystem | Source (on `main`) | Tests | Current evidence | Status |
| --- | --- | --- | --- | --- |
| Jarvis (orchestration) | `src/agent/jarvisRegistry.ts`, `src/integrations/jarvis/`, `src/server/routes/internalJarvisRoutes.ts` | `src/integrations/jarvis/client.test.ts` | Source only. | `SOURCE` |
| PA Agent (delegation) | `src/agent/paJarvisHandshake.ts`, `src/agent/agentRunExecution.ts` (`PA_WORKER_IMPLEMENTED_CAPABILITIES`) | `agentRunExecution` tests | Implements four capabilities: `repository.inspect`, `diagnostics.run`, `ai-inspector.inspect`, `comms.task.create` (12-20 report §5). Broader capabilities are not implemented and must stay disabled. | `SOURCE` |
| Gen-X (authorization) | `src/security/genxPolicy.ts`, `src/security/genxSecurityAgent.ts`, `src/server/engineering/studioGenXPolicy.ts` | Present. | Side-effect coverage not verified. | `SOURCE` |
| HumanGate (approval) | `src/server/routes/humanGates.ts`, `src/server/comms/paHumanGate*.ts`, migrations `20261218150000` through `20261226140000` | `src/server/routes/humanGates.test.ts`, `src/server/comms/paHumanGate*.test.ts`. `scripts/test-pa-human-gate-continuations.mjs` is the PostgreSQL integration test. | That integration test has never been executed against PostgreSQL in any recorded environment. Six zero-review merges (#2399, #2401, #2402, #2403, #2404, #2405) are recorded as governance exceptions in `docs/governance/MAIN_BRANCH_REVIEW_AND_CI_ENFORCEMENT.md`. PR #2408 itself merged with zero reviews and is not yet in that record. | `SOURCE`; E2E `NOT VERIFIED` |
| AgentRun (durable execution) | `src/agent/operations.ts`, `src/agent/agentRunLease.ts`, `src/agent/agentRunPersistence.ts`, `netlify/functions/agent-run-background.mjs`, `agent-run-recovery.mjs` | `src/agent/agentRunDatabaseStores.test.ts`, `src/server/comms/agentRuns.test.ts`, `scripts/agent-run-approval-contract.node-test.mjs` | The approval-contract test regex repair merged to `main` in #2409. Worker runtime behaviour not verified live. Netlify worker flag `RYANAI_NETLIFY_WORKERS_ENABLED` is read as enabled only when `'true'` (`src/server/launcher.ts` line 1265). It is blank in `.env.example` and not set in `netlify.toml`, so it is disabled by default, not by explicit configuration. | `SOURCE`; live `NOT VERIFIED` |
| MCP (governed tools) | `mcp-server/`, `src/mcp/canonical-tool-registry.json`, `src/server/routes/mcpDelegation.ts`, `governance/agent-governance-policy.json` | `scripts/agent-governance.node-test.mjs`, `scripts/validate-agent-governance.mjs` | PR #2409 merged to `main` on 26 Dec at 05:18:14Z (`563ee5f`) with zero recorded reviews. It declares `openai_web_search` with decision `ALLOW_IF_OPERATOR_ALLOWLISTED_AND_DELEGATED`. The owner has not confirmed that posture in a review. | `SOURCE`; posture needs owner confirmation |
| Comms (SMS, WhatsApp, email, voice) | `src/server/comms/` (Twilio SMS, httpSMS, Resend email, governed dispatch, delivery receipts) | Many `*.test.ts` files, including `index.postgres.integration.test.ts` | No live provider receipt recorded. Open decision: an inbound voice turn is persisted before the `RYANAI_COMMS_TEST_AUTHORIZED` gate, and the test says it must not be (12-20 report §6). | `SOURCE`; delivery `NOT VERIFIED`; `BLOCKED` by the open decision |
| PhoneLink | `src/server/routes/phoneLink.ts`, `src/server/phoneLink/fcm.ts` | As §3 | As §3 | `SOURCE`; `BLOCKED` (Android build) |
| Memory Vault | `src/server/routes/memory.ts`, `src/agent/memoryContext.ts` | Present. | Provenance coverage incomplete per recap; not verified here. | `SOURCE` |
| AI Inspector | Module agent 13 and worker `repository-auditor` task types | `src/agent/moduleAgentRegistry.test.ts` | Not verified live. | `SOURCE` |
| Studio | `src/server/engineering/studioWorker.ts`, `studioNativeCore.ts`, `netlify/functions/studio-task-background.mjs`, `studio-task-recovery.mjs` | `src/server/engineering/netlifyStudioWorker.test.ts`, `src/server/engineering/ryanaiStudioWorkerRuntime.test.ts` | Netlify Studio worker flag `RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED` is unset in `.env.example`. | `SOURCE` |
| Quant Lab | `src/server/quant/paperRisk.ts`, `src/server/quant/alpacaMarketData.ts` | Not verified in this snapshot. | The paper-only boundary is stated in the recap but was not verified here. A market-data adapter is present. | `NOT VERIFIED` (paper-only boundary) |
| Voice | `src/server/voice/realtimeVoiceTicket.ts` | Present. | Provider and device E2E not verified. | `SOURCE` |
| Release Control Plane | `src/server/routes/engineeringEvidenceRoutes.ts` | Present. | Immutable manifest integration incomplete per recap; not verified here. | `SOURCE` |

---

## 8. Readiness assessment (completes the blank table in the recap)

| Area | Assessment at 26 Dec 2026 | Evidence | Needed to reach `LIVE-VERIFIED` |
| --- | --- | --- | --- |
| Three-database architecture | `SOURCE` and local Compose topology. Topology statement is inconsistent (§2). | §2 | One authoritative topology statement. Hosted proof. |
| Three hosted databases running together | `NOT VERIFIED` | Atlas pause (21 Dec) is in the recap only. | Live probe of all three on one SHA. |
| Redis runtime coordination | `SOURCE` | §2 | Live probe. |
| Firebase / FCM | `SOURCE`; off unless enabled | §3 | Android registration, server credential proof, physical-device push, revocation test. |
| Three canonical brain roles | `DECLARED` and `PENDING_CERTIFICATION` | §4 | Authenticated inference per role with exact model identity. |
| NVIDIA live certification | `PENDING_CERTIFICATION` | §4 | Live probe record. |
| Qwen live certification | `PENDING_CERTIFICATION` | §4 | Live probe record. |
| OpenAI Logic integration | `PENDING_CERTIFICATION`. Default-model statements differ (§4). | §4 | Live probe record; one default. |
| Ollama | `PENDING_CERTIFICATION` | §4 | Installed-model inventory and live inference challenge. |
| GigaChat | `EVALUATION_ONLY`. The block in staging and production is declared in YAML; runtime enforcement not verified. | §4 | Test of the block. |
| Other provider adapters | `PENDING_CERTIFICATION` | §4 | Per-provider certification. |
| Twelve operational module assignments | `DECLARED` (spec exists; all 12 are in code) | §5 | Runtime dispatch evidence. |
| Module agent count consistency | **Inconsistent**: code and test say 13; spec says 12. | §5 | Owner decision on the authoritative count. |
| Ten shared worker definitions | `SOURCE` | §6 | None for definitions. |
| Ten workers running and reporting heartbeats | `NOT VERIFIED` | §6 | Fresh persisted heartbeats per worker. |
| AgentRun and queue recovery | `SOURCE`; live DB and worker not verified | §7 | Durable claim, lease, retry and recovery run on a live database. |
| HumanGate | `SOURCE`. PostgreSQL E2E never run. Six HumanGate zero-review merges are recorded as exceptions. #2408 and #2409 merged with zero reviews and are not yet recorded. | §7 | PostgreSQL E2E run; independent review of the recorded merges. |
| Full MCP verification | `SOURCE`. The governance declaration reached `main` through #2409 with zero reviews; its posture needs owner confirmation. | §7 | Owner confirmation of the `openai_web_search` posture (or a revert, which is an owner decision); live tool coverage. |
| Comms live delivery | `SOURCE`. No live receipt recorded. | §7 | Provider receipts, distinct from provider acceptance. |
| Frontend and mobile E2E | **Not green.** Android APK build failed at `56df47f4` (TS7016). Desktop Tauri build succeeded on `bfab9ec` (15 Dec). Frontend functional checks not run. | §3, `docs/status/ryanai-ci-verification-2026-12-15.md` §2 | Android re-run on current head; frontend and device checks. |
| Netlify production readiness | `NOT VERIFIED`. Netlify-only boundary checks passed on `bfab9ec` (15 Dec). `RYANAI_REQUIRE_THREE_DATABASES=true` is set for production, so MongoDB `schemaReady` blocks readiness. | §2, 20 Dec report §6 | Schema inventory for MongoDB; exact-SHA CI; runtime probe. |

---

## 9. Operational observations (26 Dec 2026, this session)

- The repository had about 390 queued Actions runs at the time of inspection, on GitHub-hosted runners. The cause was not determined.
- `pr-human-approval-gate.yml` and `triage.yml` (both `pull_request_target`) showed `startup_failure` on recent heads. The cause is not established from the repository. The owner should check a run page in the Actions UI. The checkout pin `actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683` could not be checked from this session.
- The most recent CI report in the repository is `docs/status/ryanai-ci-verification-2026-12-20.md` (base `ebb20a3`). The recap cited the 15 December report.

---

## 10. Discrepancies and stale evidence

| # | Item | Where | Resolution needed |
| --- | --- | --- | --- |
| 1 | Module agents: 13 in code and tests; "exactly twelve" in spec; "twelve" in a runtime comment. | §5 | Owner decision; then align spec, comment and count. |
| 2 | Audiobook PostgreSQL and MongoDB: optional (INSTALLATION line 116) vs. default-start (INSTALLATION line 163, Compose). | §2 | Owner decision; one statement. |
| 3 | 15 Dec report's overlay file and `optional-stores` profile do not exist on `main`. Tests forbid them. | §2 | Mark the 15 Dec §3.3 section superseded. |
| 4 | Provider certification YAML is read only by the artifact manifest generator. | §4 | Decide whether runtime should read it. |
| 5 | Logic default model: `gpt-4o-mini` in `providerConfig.ts` vs `gpt-6.3-astra` first in the registry's default list. | §4 | Align one default. |
| 6 | Netlify worker flags are unset, not explicitly disabled. | §7 | Set explicitly if intended. |
| 7 | Recap statement: Atlas M0 auto-paused on 21 Dec. Not in repo docs. | §2, §8 | Attach the dated source or drop the claim. |
| 8 | Recap statement: Firebase project had no Android app registered. Not in repo docs. | §3 | Attach the dated source or drop the claim. |
| 9 | `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64` is named in the recap but absent from `.env.example`. | §3 | Add the name to `.env.example` if it is required. |
| 10 | PR #2408 and PR #2409 merged to `main` with zero reviews and are not in the governance exception record. | §7 | Add both to the record, with retrospective review requests (separate docs PR). |
| 11 | The `openai_web_search` posture on `main` (from #2409, merged with zero reviews) is not confirmed by the owner. | §7 | Owner confirms, amends or reverts it. Revert is an owner decision. |

---

## 11. Owner decisions

1. Authoritative module-agent count (12 or 13), and the matching spec update.
2. Whether audiobook PostgreSQL and MongoDB start by default, and the single topology statement.
3. The `openai_web_search` policy entry, now on `main` through #2409: confirm the posture or change it.
4. Whether an unauthorized inbound voice call may write a message record before the test-authorization gate (12-20 report §6).
5. MongoDB `schemaReady`: a real schema inventory is required. The flag must not be flipped to pass readiness.
6. Whether the certification YAML should gate provider runtime.
7. Independent reviewers for the six recorded merges and for #2408 and #2409. Reverts remain an owner decision; none were made.
8. Root cause of the `pr-human-approval-gate.yml` and `triage.yml` `startup_failure` runs.

---

## 12. Authorization boundary

Nothing in this document authorizes a merge, a revert, a ruleset change, a workflow dispatch (including `enforce-main-protection.yml`), a `PUSH DEPLOY`, a production database write, or access to a secret value. Neon work is limited to the `audiobook-staging` branch.
