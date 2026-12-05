# RyanAI Master Artifact Register

Tracking: #1319, #1330. Status is repository/evidence state, not a production certification.

| Domain | ID | Deliverable | Path / evidence | Status |
|---|---|---|---|---|
| Control plane | ART-101 | Five-provider contract and three-brain routing | config/providers/provider-certification-matrix.yaml; src/agent/providerConfig.ts | Added; routing semantics aligned to runtime; CI pending |
| Control plane | ART-102 | Durable provider probes and Ollama live inference | Existing provider health engine plus persistence | INCOMPLETE; live target-runtime evidence not authorized |
| Control plane | ART-103 | Logic no-fallback and deterministic challenge proof | src/agent/providerConfig.test.ts; src/agent/providerHealth.test.ts | Routing/no-fallback test cases added; exact-SHA CI pending; live challenge evidence remains pending |
| Supply chain | ART-201 | SBOM, vulnerability and provenance workflow | .github/workflows/supply-chain-provenance.yml | NOT ADDED; workflow must match npm ecosystem and attest actual build subject |
| Supply chain | ART-202 | Signed manifest and immutable API digest | Exact-SHA build/attestation output | INCOMPLETE |
| Identity | ART-301 | Zero-trust and HITL policy | policies/rego/ryanai_zero_trust.rego | Added in PR branch; OPA validation pending |
| Identity | ART-302 | Workload identity registry | docs/security/WORKLOAD_IDENTITY_REGISTRY.md | INCOMPLETE |
| Privacy | ART-401 | Data classification, retention and DR targets | docs/governance/DATA_PROTECTION_AND_DR_POLICY.md | INCOMPLETE |
| Privacy | ART-402 | Pre-inference and incident runbook | docs/governance/INCIDENT_RESPONSE_RUNBOOK.md | INCOMPLETE |
| Database | ART-501 | Read-only schema reconciliation | Prisma-first schema and migration audit | INCOMPLETE; no Alembic implementation assumed |
| Database | ART-502 | Staging PITR restore rehearsal | Isolated staging restore evidence | INCOMPLETE; manifest metadata is not a restore test |
| Deployment | ART-601 | Render/Railway/Vercel digest map | Exact environment deployment evidence | INCOMPLETE |
| Testing | ART-701 | API, CommsReceipt and lease-recovery suite | Exact-SHA CI reports | INCOMPLETE |

Completion requires exact commit SHA, CI run URL, workflow/job, environment, timestamp, result and immutable evidence digest. Do not substitute sample JSON or mocked probes for live evidence. No production DB writes, migrations, provider probes or deployments are authorized by this register.
