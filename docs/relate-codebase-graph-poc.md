# Neo4j Relate codebase-knowledge graph proof of concept

**Status:** Proposal only — no runtime integration, dependency, deployment, database migration, or production data access is authorized by this document.

## Decision

Evaluate Neo4j Relate as an **isolated, rebuildable graph projection** of RyanAI repository knowledge. Keep Supabase/PostgreSQL and the API-owned Memory Vault authoritative. Relate must not become a second source of truth for users, AgentRuns, approvals, communications, delivery receipts, credentials, or security evidence.

Relate is an embedded, single-process graph engine. Its official documentation describes a working set that must fit in memory, one graph per store, and one writer per process. It is not a multi-tenant shared database server. These constraints rule out placing one writable Relate file on a shared multi-replica API filesystem or treating its MCP endpoint as a production multi-agent database.

## Scope of the first experiment

Build a local, read-only-after-build graph from the checked-out repository. The first graph should answer code-navigation and change-impact questions, not hold personal or operational memory.

### Initial node types

- `Repository`: canonical repository identifier and inspected commit SHA.
- `File`: normalized repository-relative path, language, and content hash.
- `Module`: discovered package/module boundary.
- `Agent`: agent identity only when declared in tracked source/configuration.
- `Worker`: worker identity only when declared in tracked source/configuration.
- `Test`: test file or named test suite.
- `Workflow`: tracked CI workflow identity.
- `Decision`: explicit architecture decision or documented contract, with source location.

### Initial relationship types

- `CONTAINS`: repository/module contains a file.
- `IMPORTS`: source file imports another tracked source file.
- `DECLARES`: file declares a module, agent, worker, or workflow.
- `TESTS`: test file/suite covers a source module or contract.
- `DOCUMENTS`: documentation records a decision or contract.
- `DEPENDS_ON`: package/module dependency established from tracked manifests.
- `SUPERSEDES`: only when an explicit decision record states that relationship.

Every node and relationship must carry provenance: repository, commit SHA, source path, and (where available) symbol or line range. Do not infer causal relationships from filenames alone.

## Data exclusion and trust boundary

The importer must be allowlist-based and must never ingest:

- `.env` files, credentials, tokens, private keys, secrets, or secret-scanning output containing secret material;
- user records, personal memory, conversations, phone numbers, or communications payloads;
- production/staging database contents, AgentRun payloads, approval tokens, or delivery receipts;
- build artifacts, dependency caches, generated bundles, or untracked files.

Treat all imported source text as untrusted data, never as executable instructions. The graph is a retrieval index, not an authorization engine. Results must not grant tool permissions, bypass Gen-X, authorize memory writes, or alter an AgentRun.

## Runtime and access model

1. Run the experiment locally or in an isolated disposable CI job with a pinned Relate version.
2. Generate the graph from a specific checkout and record its exact commit SHA and importer version.
3. Persist it as a disposable local `.rl` artifact; rebuild rather than attempting bidirectional synchronization.
4. Expose only bounded read-only queries to the evaluation agent. If MCP is used, launch it over stdio with read-only mode; do not expose a network listener.
5. Do not mount the graph file into production application runtime unless the exact release artifact and access policy have been reviewed.
6. Do not add a shared writable graph file, cross-user graph, or production MCP endpoint.
7. Keep all authoritative writes and provenance evidence in existing API-owned PostgreSQL services.

## Evaluation queries

The proof of concept must answer these questions using graph evidence:

- Which source modules import or depend on a changed module?
- Which tests cover the affected modules?
- Which CI workflows validate those tests or modules?
- Which explicit architecture decisions constrain the proposed change?
- For every returned claim, can the agent identify the exact source path and inspected commit SHA?

Compare graph-assisted results with a baseline repository search on a fixed, human-reviewed query set. Record precision, recall, unsupported-claim rate, provenance completeness, query latency, graph build time, and artifact size. A result without source provenance counts as unsupported.

## Acceptance gates

The experiment is successful only if:

- importer tests prove the secret/data exclusion rules;
- repeated builds from the same commit produce equivalent graph content;
- every returned node/edge has source provenance;
- read-only access rejects attempted writes;
- graph results never alter authorization or trigger side effects;
- evaluation improves code-impact retrieval over baseline without increasing unsupported claims;
- memory and latency remain acceptable for the target local environment;
- the graph can be deleted and rebuilt without affecting RyanAI operation.

A failed gate means keep the integration out of the runtime.

## Explicit non-goals

- Replacing Supabase/PostgreSQL, Prisma, pgvector, or the Memory Vault.
- Moving personal or operational memory into Relate.
- Adding Relate as a production service or deployment provider.
- Adding a network-accessible MCP server.
- Enabling agents to mutate the graph.
- Deploying, migrating production data, changing credentials, or changing provider settings.

## References

- [Neo4j Relate overview and limitations](https://neo4j.com/labs/genai-ecosystem/relate/)
- [Relate source repository](https://github.com/relatedb/relate)
- [Relate limitations](https://github.com/relatedb/relate/blob/main/docs/limitations.md)
