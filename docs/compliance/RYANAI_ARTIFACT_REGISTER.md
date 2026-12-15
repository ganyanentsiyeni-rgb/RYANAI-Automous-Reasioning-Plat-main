# RyanAI Master Artifact Register

Tracking: #1319, #1330. Status is repository/evidence state, not a production certification.

| Domain | ID | Deliverable | Path / evidence | Status |
|---|---|---|---|---|
| Control plane | ART-101 | Five-provider contract and three-brain routing | config/providers/provider-certification-matrix.yaml; src/agent/providerConfig.ts | Added; routing semantics aligned to runtime; exact-SHA CI and live certification pending |
| Control plane | ART-102 | Durable provider probes and Ollama live inference | src/agent/providerHealth.ts; POST /api/agent/ops/providers/probe; public.system_telemetry | Code added: opt-in append-only sanitized probe records behind RYANAI_PROVIDER_PROBE_EVIDENCE_ENABLED=true; default OFF; schema already exists; CI and live runtime evidence pending; no DB writes/migrations executed |
| Control plane | ART-103 | Logic no-fallback and deterministic challenge proof | src/agent/providerConfig.test.ts; src/agent/providerHealth.test.ts | Routing/no-fallback test cases added; exact-SHA CI pending; live challenge evidence remains pending |
| Supply chain | ART-201 | SBOM, vulnerability and provenance workflow | .github/workflows/supply-chain-provenance.yml; CycloneDX SBOM; npm audit JSON; exact-SHA evidence manifest; GitHub artifact attestation | PR #1503 open; exact-SHA CI and SBOM attestation verification pending; SBOM attestation is for generated SBOM, not container image |
| Supply chain | ART-202 | Signed manifest and immutable API digest | .github/workflows/docker-publish.yml; ryanai.api-image-evidence/v1; GHCR digest attestation | RETIRED 2026-12-15 (owner decision D2): GHCR publish and digest attestation no longer required under the Netlify-only policy; deployment digest verification remains ART-601 |
| Identity | ART-301 | Zero-trust and HITL policy | policies/rego/ryanai_zero_trust.rego; policies/rego/ryanai_zero_trust.test.ts | PR #1505 open; policy now maps eight registered workload IDs and requires active identity status; exact-SHA Vitest/OPA validation pending |
| Identity | ART-302 | Workload identity, credential lifecycle and revocation registry | docs/security/WORKLOAD_IDENTITY_REGISTRY.md | Expanded in ART-302 PR; all environment identities remain UNVERIFIED pending principal, binding, permission and revocation evidence |
| Identity | ART-301 | Zero-trust and HITL policy | policies/rego/ryanai_zero_trust.rego; policies/rego/ryanai_zero_trust.test.ts | PR #1505 open; policy maps eight registered workload IDs and requires active identity status; exact-SHA Vitest/OPA validation pending |
| Identity | ART-302 | Workload identity, credential lifecycle and revocation registry | docs/security/WORKLOAD_IDENTITY_REGISTRY.md | PR #1507 open; all environment identities remain UNVERIFIED pending principal, binding, permission and revocation evidence |
| Privacy | ART-401 | Data classification, retention and disaster recovery targets | docs/governance/DATA_PROTECTION_AND_DR_POLICY.md | Expanded in ART-401 PR; data-domain lifecycle, deletion/legal-hold, processor, backup and restore evidence requirements defined; enforcement and measured recovery remain UNVERIFIED |
| Privacy | ART-402 | Pre-inference and incident runbook | docs/governance/INCIDENT_RESPONSE_RUNBOOK.md | Existing runbook; implementation-level redaction proof and incident exercise evidence pending |
| Supply chain | ART-201 | SBOM, vulnerability and provenance workflow | .github/workflows/supply-chain-provenance.yml; CycloneDX SBOM; npm audit JSON; exact-SHA evidence manifest; GitHub artifact attestation | Added; PR CI pending; SBOM attestation is for the generated SBOM, not a container image; high/critical dependency findings block the job |
| Supply chain | ART-202 | Signed manifest and immutable API digest | Exact-SHA build/attestation output | INCOMPLETE for the GHCR publish path, which is RETIRED 2026-12-15 (owner decision D2) |
| Supply chain | ART-201 | SBOM, vulnerability and provenance workflow | .github/workflows/supply-chain-provenance.yml | NOT ADDED; workflow must match npm ecosystem and attest actual build subject |
| Supply chain | ART-202 | Signed manifest and immutable API digest | .github/workflows/docker-publish.yml; ryanai.api-image-evidence/v1; GHCR digest attestation | RETIRED 2026-12-15 (owner decision D2): workflow absent from the repository; GHCR publish and digest attestation no longer required; deployment digest verification remains ART-601 |
| Identity | ART-301 | Zero-trust and HITL policy | policies/rego/ryanai_zero_trust.rego | Added in PR branch; OPA validation pending |
| Identity | ART-302 | Workload identity registry | docs/security/WORKLOAD_IDENTITY_REGISTRY.md | INCOMPLETE |
| Privacy | ART-401 | Data classification, retention and DR targets | docs/governance/DATA_PROTECTION_AND_DR_POLICY.md | INCOMPLETE |
| Privacy | ART-402 | Pre-inference and incident runbook | src/server/logger.ts; src/server/logger.test.ts; docs/governance/INCIDENT_RESPONSE_RUNBOOK.md | Request-log privacy hardening and regression tests added in PR branch; provider-dispatch redaction, non-Fastify sink coverage and incident tabletop evidence remain INCOMPLETE |
| Database | ART-501 | Read-only schema reconciliation | Prisma-first schema and migration audit | INCOMPLETE; no Alembic implementation assumed |
| Database | ART-502 | Staging PITR restore rehearsal | Isolated staging restore evidence | INCOMPLETE; no restore rehearsal claimed; manifest metadata is not a restore test |
| Deployment | ART-601 | Netlify deployment evidence | Exact source SHA, deployment identity, health and readiness | INCOMPLETE |
| Testing | ART-701 | API, CommsReceipt and lease-recovery suite | Exact-SHA CI reports | INCOMPLETE |

Completion requires exact commit SHA, CI run URL, workflow/job, environment, timestamp, result and immutable evidence digest. Do not substitute sample JSON or mocked probes for live evidence. No production DB writes, migrations, provider probes or deployments are authorized by this register.

| Build artifacts | ART-801 | Exact-SHA topology artifact bundle and migration inventory | Dockerfile.ryanai_artifact; all nine root Dockerfiles; scripts/create-ryanai-artifact-manifest.mjs; scripts/validate-ryanai-artifact-bundle.mjs; stacks/ryanai.stack.json; stacks/ryanai.stack.schema.json; .github/workflows/docker.yml | PR #1714 corrected the artifact export and Caddy topology payload; PR #1715 added the complete Dockerfile inventory including the provider environment overlay, removed duplicate Studio Worker and artifact-export work, and strengthened bundle validation; branch fix/exact-sha-docker-artifact-gate-20261208 stages the 43-context exact-SHA gate for all Docker builds, Compose validation, artifact export, database checks and image scans; no hosted migrations or artifact transfers executed |

## ART-102 evidence contract

The provider probe route can append one `system_telemetry` row per provider using
`status=provider_probe` and payload schema `ryanai-provider-probe/v1`. The payload
contains provider/model identity, outcome, server probe timestamp, latency, normalized
error, Ollama reachability/model-list facts where applicable, and
`fallbackPerformed=false`. It deliberately excludes endpoint URLs, credentials,
request/response bodies, and raw transport errors.

Persistence is disabled unless the target environment explicitly sets
`RYANAI_PROVIDER_PROBE_EVIDENCE_ENABLED=true`. This change does not set that flag,
run a migration, perform a database write, or claim live provider certification.
Activation requires explicit authorization for writes in the selected environment,
followed by exact-SHA CI and target-runtime verification.
