# RyanAI Documents — Canonical Index

**Last reconciled:** 10 December 2026  
**Canonical repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`

This index is a navigation aid, not evidence of implementation or production health. Source code, migrations, workflow definitions, runbooks, and exact-SHA CI results remain authoritative.

## 1. Start here

| Document | Purpose |
|---|---|
| [README.md](README.md) | Product overview and repository entry point |
| [Installation and operations](docs/INSTALLATION.md) | Local setup, Docker Compose, mobile, verification, shutdown and Netlify release |
| [AGENTS.md](AGENTS.md) | Mandatory engineering, safety, review and evidence contract |
| [agent.md](agent.md) | Agent authority, task lifecycle and handoff |
| [RyanAI.agent.skills.md](RyanAI.agent.skills.md) | Agent skill boundaries |
| [test.md](test.md) | Test layers, regression matrix and release acceptance |
| [Architecture overview](docs/ARCHITECTURE.md) | System boundaries and core responsibilities |
| [Architecture, security and patch policy](RyanAI%20architecture,%20security%20and%20patches.md) | Contributor policy and safe change protocol |
| [SECURITY.md](SECURITY.md) | Security reporting and disclosure |

## 2. Architecture and governance

- [Canonical topology and hosting contract](docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md)
- [Runtime-role capability matrix](docs/architecture/runtime-role-capability-matrix.md)
- [API control-plane contract](docs/architecture/API_CONTROL_PLANE_CONTRACT.md)
- [Agent governance engine](docs/architecture/AGENT_GOVERNANCE_ENGINE.md)
- [12-module Agent workforce](docs/architecture/RYANAI-12-MODULE-AGENT-WORKFORCE.md)
- [Agent execution contract](docs/agent-architecture-execution-contract.md)
- [Jarvis internal control plane](docs/architecture/internal-jarvis-control-plane.md)
- [MCP delegated runtime](docs/architecture/MCP_DELEGATED_RUNTIME.md)
- [Specialist adapter contract](docs/architecture/SPECIALIST-ADAPTER-CONTRACT.md)
- [Governed provider gateway](docs/architecture/GOVERNED_PROVIDER_GATEWAY_CONTRACT.md)
- [Model registry](docs/architecture/RIIP-MODEL-REGISTRY.md)

## 3. Data, memory and migrations

- [Database contract](database.yml)
- [Supabase migration ownership and local setup](supabase/README.md)
- [Database runbook](docs/RUNBOOK-DB-001.md)
- [Database branching and CI](docs/database-branching-cicd.md)
- [Database migration ownership and reproducibility](docs/operations/DATABASE_MIGRATION_OWNERSHIP_AND_REPRODUCIBILITY.md)
- [Startup backups](docs/startup-backups.md)

## 4. Hosting, CI and operations

- [Netlify deployment runbook](docs/netlify-deployment.md)
- [Netlify hosting boundary](docs/architecture/netlify-hosting-boundary.md)
- [Docker/database boundaries](docs/architecture/docker-database-boundaries.md)
- [Governed production release](docs/governed-production-release.md)
- [Deployment and quota runbook](docs/DEPLOYMENT_AND_QUOTA_RUNBOOK.md)
- [Release control plane](docs/release-control-plane.md)
- [Engineering evidence workbench](docs/engineering-evidence-workbench.md)

**Hosting policy:** Netlify is the sole approved application deployment target. Docker Web/API image builds are separate validation artifacts. Render, Railway, and Vercel configuration and historical outcomes are retained for traceability only; they are not active targets or fallbacks.

## 5. Agents, integrations and communications

- [Plugin integrations centre](docs/PLUGIN_INTEGRATIONS_CENTRE.md)
- [AI engineering tools registry](docs/ai-engineering-tools-registry.md)
- [Communications Gateway](docs/communications-gateway.md)
- [Owner communications production setup](docs/owner-communications-production-setup.md)
- [Durable queue execution planner](docs/durable-queue-execution-planner.md)
- [Targeted execution reliability](docs/targeted-execution-reliability.md)
- [Agent runtime recovery](docs/operations/agent-runs-runtime-recovery.md)
- [Private attachment storage](docs/SECURE_ATTACHMENT_STORAGE.md)
- [Attachment malware scanning](docs/ATTACHMENT_MALWARE_SCANNING.md)

## 6. Product workspaces

- [Studio lifecycle](docs/studio/README.md)
- [Studio worker service](docs/studio/WORKER_SERVICE.md)
- [PhoneLink](docs/phonelink/README.md)
- [Audiobook render worker](docs/AUDIOBOOK_RENDER_WORKER.md)
- [Quant Engine](quant-engine/README.md)
- [Mobile application](apps/mobile/README.md)

## 7. Documentation rules

- Mark dated audit snapshots as historical; do not leave them as the current state.
- Separate implemented behavior, target architecture, and unverified capability.
- Do not copy secrets or personal data into documentation.
- Link to the owning runbook instead of duplicating operational procedures.
- Update this index whenever a canonical document is added, renamed, or retired.
