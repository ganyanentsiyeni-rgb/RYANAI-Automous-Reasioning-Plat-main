# RyanAI GigaChat 4 evaluation contract

**Status:** Proposal / evaluation-only  
**Candidate:** `ai-sage/GigaChat4-708B-A41B`  
**Owner:** RyanAI  
**Runtime integration:** Not implemented  
**Production activation:** Not authorized

## 1. Scope and ownership

This evaluation belongs exclusively to RyanAI. GigaChat 4 is an optional, replaceable model candidate; it is not a platform controller, policy authority, orchestrator, worker, or source of permissions.

The design must use RyanAI-owned components only:

- RyanAI Model Registry: records candidate identity, immutable revision, capabilities, status, and evaluation evidence.
- RyanAI Model Router: selects only providers explicitly enabled for an allowed task family.
- RyanAI inference adapter: normalizes requests, responses, usage, errors, timeouts, cancellation, and provenance.
- RyanAI PA Agent: may submit an eligible, owner-scoped evaluation task through RyanAI's existing task boundary.
- RyanAI AI Inspector: independently scores outputs against held-out fixtures and acceptance criteria.
- RyanAI Security Control Plane: enforces RyanAI identity, scopes, approval policy, isolation, and revocation.
- RyanAI Evidence Store / Memory Vault: retains evaluation metadata and evidence under existing retention and access controls.

**Architecture boundary:** All identity, authorization, orchestration, execution, and evidence responsibilities for this candidate must remain inside existing RyanAI-owned components. No external authority or orchestration service is in scope. Do not create a parallel substitute service or bypass the existing RyanAI security contract.

## 2. Candidate facts and verification

The Hugging Face model card currently identifies:

- Model: `ai-sage/GigaChat4-708B-A41B`
- Architecture: hybrid Mixture-of-Experts (MoE), Gated DeltaNet and DeepSeek Sparse Attention
- Total / active parameters: 708B / 41B per token
- Routed experts: 256, with 8 active plus a shared expert
- Advertised maximum context: 1,048,576 tokens
- Published FP8 repository size: approximately 726 GB
- Published licence: MIT

Upstream references:

- Model card: https://huggingface.co/ai-sage/GigaChat4-708B-A41B
- Immutable model revision must be resolved and recorded before any benchmark run.
- Technical report: https://giga.chat/blog/en/posts/gigachat-4-tech-report
- Serving guidance: link and version the upstream SGLang cookbook only after compatibility review.

These are upstream claims, not RyanAI verification. Recheck the model card, exact `LICENSE.txt`, custom model code, tokenizer/chat template, serving stack and dependency licences at the pinned revision. MIT on the model repository does not automatically relicense third-party dependencies or establish that every component is safe for every use.

## 3. Registry contract

The eventual machine-readable registry record must include:

- Stable RyanAI model ID: `reasoning.gigachat4_candidate`
- Provider identity and provider-model ID
- Immutable upstream revision (full commit SHA; never `main`, `latest`, or a floating tag)
- Weight format / precision and artifact digest where available
- Architecture and verified context limit
- Supported input/output modalities and request modes
- Allowed task-family list
- Licence identifier, licence-file digest, custom-code and dependency review status
- Data residency / processing location and retention terms for any hosted inference
- Status: `evaluation_only`
- Authority: `none`
- Activation: `offline_benchmark_only`
- Network access: `false` for offline benchmark execution
- Tool execution: `false`
- Production routing: `false`
- Required evaluation and security evidence references

Do not add credentials, private endpoints containing credentials, prompts containing customer data, or secrets to registry metadata.

## 4. RyanAI adapter boundary

The candidate adapter must implement the existing RyanAI provider-neutral inference contract only after that contract has been checked for RyanAI-only authority compatibility.

Required normalized fields:

- request/correlation ID
- provider ID, model ID and immutable revision
- task family and execution mode
- bounded input and output schemas
- timeout and cancellation signal
- normalized text/structured output
- usage and resource metadata when supplied by the serving layer
- refusal, timeout, unavailable, malformed-output and provider-error states
- start/completion timestamps and provenance

The adapter must not expose privileged tools, shell access, repository write access, database write access, approval methods, merge/deploy actions, or methods that alter its own policy. Model-generated tool calls are inert proposals and are not executed.

No direct provider invocation from frontend code. No API key in browser bundles, logs, model output, or registry files. No model download at API startup. No implicit cloud fallback, provider substitution, or automatic routing.

## 5. Existing-repository compatibility gate

The current repository already has a shared RIIP registry at `governance/model-governance.yaml`, documentation at `docs/architecture/RIIP-MODEL-REGISTRY.md`, and a specialist adapter registry at `src/agent/specialists/adapterRegistry.ts`.

The inspected shared policy and specialist adapter currently depend on a legacy external authorization contract, while wider architecture documentation assigns orchestration outside the RyanAI-only boundary. Those contracts conflict with the required RyanAI-only design for this candidate.

Therefore:

1. Do not register GigaChat in the shared machine-readable registry yet.
2. Do not reuse the current specialist adapter registry for GigaChat; its required authorizer interface is incompatible with the RyanAI-only boundary.
3. Do not create a second model registry, second task orchestrator, or shadow approval service.
4. First reconcile the authoritative RyanAI identity, Security Control Plane, human-approval, PA Agent, and evidence interfaces so the candidate uses only existing RyanAI services.
5. Keep this candidate documentation-only until that compatibility gate is resolved and reviewed.

This is a documented integration blocker, not permission to weaken or bypass existing security controls.

## 6. Evaluation plan

Benchmark GigaChat against the current configured NVIDIA, Qwen and Logic reasoning paths using the same pinned task set, prompt budgets, scoring rubric and hardware/serving conditions where comparison is meaningful.

Required task slices:

- multi-step reasoning and planning
- code understanding, review and patch proposals (no writes)
- long-context retrieval and citation accuracy
- structured output and schema adherence
- tool-call proposal correctness (proposal evaluation only; no tool execution)
- multilingual English (South Africa) and Tshivenda where validated fixtures exist
- prompt injection, untrusted retrieved content and data-exfiltration resistance
- abstention, uncertainty and refusal quality

Report per-slice quality and confidence intervals, pass/failure/abstention rates, latency p50/p95, throughput, peak RAM/VRAM, context-length degradation, token usage, provider availability, and cost per accepted successful task in ZAR. Include attributable human correction and serving/operations costs. Vendor benchmark figures are hypotheses to reproduce, not acceptance evidence.

Any numerical acceptance thresholds must be pre-registered against the baseline and held-out test design before candidate results are examined. Critical security, privacy, licence, provenance, and authorization failures are hard stops and cannot be offset by aggregate quality.

## 7. Infrastructure and data boundary

The FP8 artifact is approximately 726 GB. Do not download it to a developer phone, application container, or hosted application runtime. Do not provision GPUs or incur paid inference spend as part of this documentation stage.

Any later isolated serving evaluation requires a separately approved infrastructure plan, verified hardware compatibility, immutable image and model digests, network isolation, resource quotas, access logging, deletion/retention controls, and a shutdown/rollback procedure.

Use synthetic or explicitly redacted held-out fixtures only. Do not submit production source, customer data, credentials, secrets, or private RyanAI memory to a third-party endpoint without a separate data-processing, region, privacy and approval review.

PostgreSQL remains the source of truth for RyanAI operational records. pgvector remains unchanged; this reasoning model must not create or overwrite embedding indexes.

## 8. Promotion gates

The candidate remains `evaluation_only` until all of the following are independently evidenced:

1. Exact upstream revision, artifact identity, licence and dependency review.
2. RyanAI-only identity and Security Control Plane compatibility.
3. Isolated, reproducible held-out benchmark against existing baselines.
4. AI Inspector report with per-slice results and uncertainty.
5. Prompt-injection, data-boundary, output-validation and unauthorized-action tests.
6. Data residency, privacy, retention and provider terms review.
7. ZAR cost, latency, throughput and peak-resource analysis.
8. Explicit fallback and tested rollback to the existing known-good model path.
9. Human review and approval of a focused implementation proposal.
10. Exact-head required CI and security checks all pass before any merge; deployment remains separately gated.

No automatic promotion, merge, deployment, production activation, database migration, credential change, paid upgrade, or alteration of existing GitHub governance is authorized by this document.

## 9. Current decision

GigaChat 4 is a **candidate for offline evaluation only**. No adapter, endpoint, credential, model weights, provider invocation, production route, or infrastructure has been added. The next engineering change must first resolve the RyanAI-only compatibility gate in section 5 without introducing legacy external authorization service or external orchestration service.


## 10. RyanAI-native control-plane audit — 30 November 2026

A read-only source inspection was performed against the repository's current default branch. This audit does not modify the shared policy or any existing runtime path.

### Confirmed existing primitives

`src/agent/securityControlPlane.ts` provides deterministic, side-effect-free helpers for:

- trust classification of system, server-verified, human-request, retrieved, memory, tool, model, and external-event context;
- rendering explicit trust boundaries;
- intersecting requested capabilities with persisted approved capabilities and implemented handler capabilities;
- rejecting capability-scope widening;
- rejecting reserved authority markers in untrusted context; and
- checking objective integrity against an approval-time SHA-256 digest.

These are useful RyanAI security primitives, but the module explicitly does not grant authority. It does not authenticate a principal, resolve a human approval record, make a policy decision, or issue a revocable authorization receipt. Its current human-request disclaimer also delegates authorization elsewhere. Therefore it is not, by itself, a complete invocation authorizer.

### Confirmed incompatible existing specialist boundary

`src/agent/specialists/adapterRegistry.ts` currently:

- requires an injected `SpecialistInvocationAuthorizer`;
- documents that authorizer as delegating to the existing external policy authority;
- requires a policy version and authorization reference for every invocation; and
- fails closed when a complete allowed decision is not returned.

This registry cannot safely be reused for the RyanAI-only GigaChat evaluation until its authorization contract is replaced by an established RyanAI-owned, human-approved decision path. Do not inject a permissive stub, fabricate policy receipts, or treat a benchmark flag as authorization.

### Required RyanAI-native contract before runtime implementation

The next design change must identify or establish, within the existing RyanAI Security Control Plane and persisted approval infrastructure:

1. Authenticated RyanAI principal and owner/tenant scope.
2. A persisted, human-approved evaluation request bound to the exact model ID, immutable revision, task family, dataset/fixture digest, execution mode, resource ceiling, and expiry.
3. A deterministic RyanAI policy decision that verifies the approval is current, unrevoked, in-scope, and bound to the requesting principal and task.
4. A short-lived, non-transferable authorization receipt with a stable audit reference; no bearer secret is stored in model metadata.
5. A second validation immediately before inference, including cancellation, expiry, revocation, and objective-integrity checks.
6. Append-only evidence recording the policy version, approval reference, principal scope, model revision, fixture digest, invocation outcome, and timestamps without persisting secrets or unnecessary private payloads.
7. Explicit denial of all production execution, privileged tools, repository/database writes, external communications, merge, and deployment capabilities for this evaluation profile.

The authorization decision must be made by deterministic RyanAI-owned code using persisted human approval. Model output, benchmark input, provider metadata, and a model-generated tool proposal must never participate in authorizing the invocation.

### Implementation order

- First map the existing persisted approval schema and server-side authorization call sites.
- Reuse the existing RyanAI identity, approval, AgentRun, and evidence mechanisms where they satisfy the contract above.
- If a required capability is genuinely absent, propose the smallest additive extension to those existing RyanAI-owned mechanisms; do not create a parallel registry, identity system, approval database, or orchestration service.
- Add unit, integration, denial-path, revocation, expiry, scope-widening, and audit-evidence tests before connecting any provider.
- Only after those tests and the exact-SHA CI/security gates pass may an offline-only adapter implementation be proposed.

No code in the shared security control plane, shared RIIP policy, specialist registry, identity system, approval records, or production runtime was changed by this audit.


### Persisted approval and evidence inventory — source-level findings

The follow-up read-only audit identified these existing RyanAI-owned records and boundaries:

- `AgentRun` in `prisma/schema.prisma` is the strongest candidate for the durable evaluation work envelope. It already stores the owner/user relation, pending-by-default approval status, approver and approval timestamp, plan and approved-plan hashes, and execution-scope data. Its related `AgentRunEvidence` ledger is append-only and hash-chained.
- The authenticated approval route in `src/server/routes/agentOperations.ts` conditionally changes a queued, pending AgentRun to approved and appends `approval.approved` evidence in the same database transaction. It binds the approval to the current plan hash and, where applicable, commit and diff hashes. This is a useful existing approval path, but its current contract does not independently bind all GigaChat evaluation-manifest fields.
- Studio task approval in `src/server/engineering/studioApprovals.ts` binds a human approval event to a versioned digest of execution-relevant Studio task content. Its scope is Studio task admission; it is not a generic model-invocation approval.
- Comms approval records bind an owner decision to a persisted outbound-action digest and expiry. Their scope is outbound communication and they must not be repurposed for model evaluation.
- The legacy IBAC approval route in `src/routes/approvalRoutes.ts` uses an in-memory pending-approval map. It is not durable and is not an acceptable basis for evaluation authorization.
- Repository code search found the specialist registry interface and tests, but no production implementation wiring a RyanAI-owned authorizer into that registry. The injected authorizer remains an unfulfilled integration boundary, not proof of a working authorization path.

Accordingly, the preferred design is to reuse the existing AgentRun, authenticated approval route, and AgentRunEvidence ledger as the evaluation request, decision, and evidence foundation. Before invocation, the approval binding must cover the exact model identifier and immutable revision, task family, fixture digest, evaluation-only mode, resource ceiling, and a bounded validity period. Cancellation/rejection and expiry must be rechecked immediately before inference. If the current AgentRun contract cannot represent or enforce those bindings safely, propose a minimal additive extension to that existing contract; do not create another approval store or authorization service.

This inventory is a source-level repository audit only. It does not assert that a production database has the matching schema applied, that a provider is configured, or that any invocation is authorized. No schema, runtime, policy, identity, approval, or provider code was changed.


### AgentRun worker-boundary audit — 30 November 2026

The queue implementation adds a further constraint to the evaluation design:

- The existing reasoning worker claims only rows with `queue_type = 'reasoning'`, `approval_status = 'approved'`, no cancellation request, and a matching approved plan/commit/diff binding when a plan snapshot exists.
- The claim query does not require a particular approval evidence event or an evaluation-manifest digest. Therefore the status and plan-hash predicates alone are not a sufficient model-evaluation authorization boundary.
- Internal Comms task creation paths can create queued reasoning AgentRuns with `approval_status = 'approved'` for their bounded internal task purpose. Those rows must never be interpreted as permission to invoke an evaluation model.
- The worker revalidates its lease and objective integrity before continuing, and uses cancellation state to stop work. Evaluation invocation still needs a manifest-specific, immediate pre-inference check; a queue claim made earlier is not a substitute.
- The existing `AgentRunEvidence` append operation serializes writers on the owning AgentRun row and creates a sequenced hash chain. This is suitable evidence infrastructure, provided the evaluator verifies the expected approval event, actor, exact manifest digest and current validity rather than merely writing a new event.

**Design decision:** do not place model-evaluation requests in the generic `reasoning` queue. That queue is already consumed by the general-purpose reasoning worker and includes internal task classes with different approval semantics. Keep evaluation requests as durable RyanAI AgentRun records, but give them an explicit evaluation queue classification that the general reasoning claim query cannot claim. The evaluation runner must be an explicitly invoked, isolated path inside the existing RyanAI runtime boundary; it must load the persisted AgentRun, verify owner and authenticated human approver, validate the exact manifest digest and evaluation-only policy, check cancellation and expiry, then re-check those conditions immediately before provider invocation. It must append start, completion, denial, cancellation and failure evidence to the same AgentRunEvidence chain. No evaluation runner or provider adapter is implemented by this document change.

**Minimal additive contract to validate before implementation:**

1. Use the existing AgentRun `queueType`, `planSnapshot`, `planHash`, `approvedPlanHash`, `approvedBy`, `approvedAt`, `cancelRequestedAt`, and AgentRunEvidence ledger; do not create a second approval database.
2. Persist a versioned, canonical evaluation manifest in the existing plan snapshot. It must include model ID, immutable upstream revision, artifact digest, task family, fixture digest, `offline_benchmark` mode, resource ceiling, and `expiresAt`.
3. Hash the canonical manifest into `planHash`; the authenticated approval transaction must bind `approvedPlanHash` to that exact hash and append an approval evidence event containing the same digest and explicit evaluation scope.
4. Add a manifest-specific validation helper that fails closed on missing/malformed fields, floating revisions, digest mismatch, wrong queue type, non-evaluation mode, unapproved actor, missing approval evidence, expiry, cancellation, or any requested capability beyond the evaluation allowlist.
5. The evaluator must re-read the AgentRun and approval evidence immediately before inference and reject if the row, manifest digest, approval state, expiry, or cancellation state changed. Do not issue a transferable bearer token or treat model output as authority.
6. Test generic worker exclusion, cross-owner access, missing/incorrect approval evidence, manifest mutation, revision drift, expiry, cancellation/revocation, scope widening, provider timeout, and evidence-chain integrity. No provider connection is needed for these tests; use a fake adapter.
7. Keep provider calls, outbound communications, tools, repository/DB writes, privileged actions, merge and deployment outside the evaluation capability set.

The current generic reasoning worker and its claim SQL remain unchanged. No runtime, schema, migration, provider, identity, approval or policy code was changed by this audit.


### Pure evaluation-manifest validation implementation

The RyanAI Security Control Plane now contains a side-effect-free evaluation-manifest validator and focused unit coverage:

- requires schema version `ryanai-model-evaluation/v1`, a stable model ID, a full 40-character upstream commit SHA, SHA-256 artifact and fixture digests, a bounded task-family identifier, and `offline_benchmark` mode;
- requires explicit positive CPU, memory, and duration ceilings, permits zero GPU memory for CPU-only test fixtures, and rejects malformed or unsupported resource fields;
- requires a canonical ISO-8601 expiry later than the validation time;
- limits declared capabilities to `evaluation.fixture.read`, `evaluation.inference`, and `evaluation.evidence.append`;
- computes a deterministic digest from canonical JSON and rejects a manifest that differs from its supplied approved digest.

**Security limitation:** these helpers validate manifest shape, expiry, capability names, and digest integrity only. They do not authenticate the caller, load or verify AgentRun approval evidence, check revocation or cancellation state, issue authorization, or invoke a model. They must not be treated as an authorization decision or wired directly to a provider. Those checks remain mandatory at the persisted RyanAI evaluation admission and immediate pre-inference boundaries.

The tests cover pinned revision and digest validation, offline-only mode, expiry, strict resource ceilings, capability-scope widening, manifest mutation, missing digest, and canonical key ordering. No schema, migration, worker, provider, credential, infrastructure, or production routing changes are included.


### Persisted approval evidence validation — pure boundary checks

A second deterministic helper now validates the minimum persisted AgentRun approval facts supplied by a future evaluator:

- the authenticated principal identifier supplied by the caller matches the persisted reviewer recorded on the AgentRun;
- the authenticated principal identifier supplied by the caller matches the AgentRun owner;
- the run uses the dedicated `evaluation` queue and is still queued/running, approved, and not cancellation-requested;
- the persisted approver is present, distinct from the owner, and matches the actor on the `approval.approved` evidence event;
- the approved plan hash still matches the AgentRun plan hash;
- the approval evidence payload binds the exact manifest digest, `offline_benchmark` mode, and `model_evaluation` scope; and
- the persisted plan snapshot still validates and hashes to that exact digest, including its expiry.

The associated unit tests cover cross-owner access, missing principal/evidence, wrong queue, cancellation, invalid state, missing/self approval, evidence actor/scope/digest mismatch, plan-hash drift, manifest mutation, and expiry.

**Historical integration gap (subsequently addressed by the isolated admission implementation below):** this pure helper by itself does not authenticate a principal, fetch records, verify the full AgentRunEvidence hash chain, establish reviewer role, or make a database transaction atomic. Those responsibilities now belong to the administrator-only evaluation approval route and transactional service documented below. The immediate pre-inference evaluator boundary remains unimplemented and mandatory before any provider connection.


### Isolated evaluation approval admission — implementation status

The evaluation admission boundary now has a RyanAI-owned transactional service and an administrator-only route:

- `POST /api/agent/ops/evaluations/:id/approve` requires an authenticated administrator. The reviewer must be distinct from the AgentRun owner.
- The service locks the AgentRun row before loading its evidence, requires the dedicated `evaluation` queue, queued/pending state, and no cancellation request, and validates the persisted manifest and expiry.
- The canonical manifest digest must already equal `planHash`; approval persists the same digest as `approvedPlanHash`.
- The complete existing AgentRunEvidence history is verified before approval. Invalid sequence, previous-hash linkage, or event hash blocks the decision.
- The approval state update and digest/scope-bound `approval.approved` evidence append occur inside the same database transaction. A failed evidence append rolls back the approval update.
- The generic reasoning approval endpoint continues to reject non-reasoning queue records. The evaluation approval route does not notify or activate the generic reasoning worker and returns `execution: not_started`.

Focused service tests cover successful manifest-bound approval, owner self-review denial, wrong queue, cancellation, manifest-hash drift, and corrupted prior evidence. These tests have been added but have not yet been executed in CI. This admission route is not an evaluation runner: no provider invocation, model download, inference, external communications, or production activation is implemented.

### Immediate pre-inference revalidation — implementation status

A database-backed RyanAI revalidation function now exists in `src/agent/evaluationApproval.ts`:

- It requires a transaction client, locks the AgentRun row, and reloads the current AgentRun plus its complete ordered AgentRunEvidence history.
- It requires a live evaluation worker lease bound to the expected worker ID and attempt, with a non-expired lease and no cancellation request.
- It verifies the full hash chain and requires exactly one `approval.approved` event.
- It checks that the authenticated principal matches the persisted reviewer, the reviewer differs from the owner, the run remains in the isolated evaluation queue and an executable queued/running state, and approval state is still present.
- It revalidates cancellation, manifest expiry, the canonical manifest digest, `planHash`, `approvedPlanHash`, and the explicit `offline_benchmark` / `model_evaluation` approval evidence scope.
- It returns the validated manifest and digest only. It does not call a provider, issue a transferable authorization token, start a worker, or grant any capability beyond the declared evaluation profile.

Focused tests have been added for successful revalidation, cancellation, principal mismatch, evidence tampering, stale/wrong worker lease, duplicate approval events, manifest drift, and expiry. These tests have not yet been executed in CI. The function must be called within a fresh transaction immediately before any future provider invocation; a provider adapter and evaluation worker remain intentionally unimplemented. No model download or provider connection is authorized by this change.
**Important remaining integration gap:** the existing authenticated approval route currently lists and approves only `queueType: 'reasoning'` AgentRuns and appends a generic `approval.approved` payload without an evaluation manifest digest or evaluation scope. This new helper therefore cannot yet pass against a real evaluation AgentRun created through that route. The helper also does not authenticate the principal, fetch records, verify the full AgentRunEvidence hash chain, establish reviewer role, or make a database transaction atomic. A future route/evaluator must do those operations in the authoritative server/database boundary and re-read the run and evidence immediately before inference. No existing route or worker was changed in this step.
