import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const migration = await readFile(new URL('../prisma/migrations/20261218150000_durable_human_gate/migration.sql', import.meta.url), 'utf8');
const pluginScopeMigration = await readFile(new URL('../prisma/migrations/20261226160000_plugin_human_gate_scope/migration.sql', import.meta.url), 'utf8');
const pluginHumanGate = await readFile(new URL('../src/server/plugins/pluginHumanGate.ts', import.meta.url), 'utf8');
const pluginHumanGateTests = await readFile(new URL('../src/server/plugins/pluginHumanGate.test.ts', import.meta.url), 'utf8');
const continuationMigration = await readFile(new URL('../prisma/migrations/20261218160000_pa_human_gate_continuations/migration.sql', import.meta.url), 'utf8');
const humanGateRoutes = await readFile(new URL('../src/server/routes/humanGates.ts', import.meta.url), 'utf8');
const continuationStart = schema.indexOf('model PaHumanGateContinuation {');
const continuation = continuationStart < 0 ? '' : schema.slice(continuationStart, schema.indexOf('\n}', continuationStart) + 2);
const gate = schema.match(/^model HumanGate \{[\s\S]*?^\}/m)?.[0] ?? '';
const review = schema.match(/^model HumanGateReview \{[\s\S]*?^\}/m)?.[0] ?? '';
const approval = schema.match(/^model HumanGateApproval \{[\s\S]*?^\}/m)?.[0] ?? '';
const events = schema.match(/^model HumanGateEvent \{[\s\S]*?^\}/m)?.[0] ?? '';

test('HumanGate is owner-scoped, idempotent, bound to its requester run, and expiry-indexed', () => {
  assert.match(gate, /ownerUserId\s+String/);
  assert.match(gate, /requesterAgentRunId\s+String\?/);
  assert.match(gate, /bindingHash\s+String/);
  assert.match(gate, /@@unique\(\[ownerUserId, idempotencyKey\]/);
  assert.match(migration, /REFERENCES public\.users/);
  assert.match(migration, /human_gates_status_expiry_idx/);
});

test('review and approval are distinct append-only human decisions with session provenance', () => {
  assert.match(review, /decision\s+String/);
  assert.match(approval, /decision\s+String/);
  assert.match(review, /sessionProvenanceHash/);
  assert.match(approval, /sessionProvenanceHash/);
  assert.match(approval, /humanGateId\s+String\s+@unique\(map: \"human_gate_approvals_gate_unique\"\)/);
  assert.match(gate, /approvals\s+HumanGateApproval\?/);
  assert.match(migration, /human_gate_reviews_immutable/);
  assert.match(migration, /human_gate_approvals_immutable/);
});

test('audit evidence is append-only and state changes cannot rewrite the request binding', () => {
  assert.match(events, /previousHash/);
  assert.match(events, /hash\s+String/);
  assert.match(migration, /human_gate_events_immutable/);
  assert.match(migration, /request identity and binding are immutable/);
  assert.match(migration, /Illegal HumanGate transition/);
});

test('review decision storage satisfies the database transition guard and Prisma index remains migration-owned', () => {
  const reviewCreate = humanGateRoutes.indexOf('tx.humanGateReview.create');
  const gateUpdate = humanGateRoutes.indexOf("data: { status: decision === 'accept' ? 'reviewed' : 'blocked' }");
  assert.ok(reviewCreate >= 0 && gateUpdate > reviewCreate, 'immutable accepted review must exist before status becomes reviewed');
  assert.match(humanGateRoutes, /decision: persistedDecision/);
  assert.match(humanGateRoutes, /review\.decision !== 'accept_for_approval'/);
  assert.match(humanGateRoutes, /persistedDecision = decision === 'accept' \? 'accept_for_approval' : 'request_changes'/);
  assert.match(migration, /decision IN \('accept_for_approval','request_changes'\)/);
  assert.match(migration, /ON public\.human_gates\(requester_agent_run_id, created_at DESC\)\s+WHERE requester_agent_run_id IS NOT NULL/);
  assert.doesNotMatch(gate, /@@index\(\[requesterAgentRunId, createdAt/);
  assert.match(schema, /Prisma 6 cannot represent this PostgreSQL partial index/);
});

test('approval cannot be reached without accepted review and matching immutable decision', () => {
  assert.match(migration, /accepted human review/);
  assert.match(migration, /immutable approve decision/);
  assert.match(migration, /immutable reject decision/);
  assert.match(migration, /human_gate_approvals_gate_unique/);
});



 
test('PA HumanGate decisions create a durable owner/run/delegation-bound continuation in the decision transaction', () => {
  assert.match(continuation, /humanGateId\s+String\s+@unique/);
  assert.match(continuation, /ownerUserId\s+String/);
  assert.match(continuation, /owner\s+User/);
  assert.match(continuation, /humanGate\s+HumanGate/);
  assert.match(continuation, /agentRun\s+AgentRun/);
  assert.match(continuation, /delegation\s+PaDelegation/);
  assert.match(continuation, /agentRunId\s+String/);
  assert.match(continuation, /delegationId\s+String/);
  assert.match(continuation, /bindingHash\s+String/);
  assert.ok(continuationMigration.includes('UNIQUE REFERENCES public.human_gates'));
  assert.ok(continuationMigration.includes('REFERENCES public.pa_delegations'));
  assert.ok(continuationMigration.includes("decision = 'reject' AND status = 'closed'"));
  assert.equal((humanGateRoutes.match(/tx\.paHumanGateContinuation\.create\(/g) ?? []).length, 1, 'one owner decision must create exactly one continuation row');
  assert.ok(humanGateRoutes.includes('tx.paHumanGateContinuation.create'));
  assert.ok(humanGateRoutes.includes("status: decision === 'approve' ? 'pending' : 'closed'"));
  assert.ok(humanGateRoutes.includes("pg_notify('pa_human_gate_continuation'"));
  assert.ok(humanGateRoutes.includes('continuationId: continuation.id'));
  assert.ok(humanGateRoutes.includes('requester_delegation_missing'));
});

test('HumanGate continuation wake-ups are supplementary to durable rows', () => {
  assert.ok(humanGateRoutes.includes('Durable row is authoritative; PostgreSQL NOTIFY is only a wake-up'));
  assert.ok(continuationMigration.includes('pa_human_gate_continuations_claim_idx'));
  assert.ok(continuationMigration.includes('lease_token'));
  assert.ok(continuationMigration.includes('lease_expires_at'));
});

const independentReviewerMigration = await readFile(new URL('../prisma/migrations/20261225100000_human_gate_independent_reviewer/migration.sql', import.meta.url), 'utf8');
const singleDecisionMigration = await readFile(new URL('../prisma/migrations/20261226120000_human_gate_single_decision_guard/migration.sql', import.meta.url), 'utf8');

test('database guard serializes one unexpired reviewer decision and gates approval on the latest accepted review', () => {
  assert.match(independentReviewerMigration, /CREATE TRIGGER human_gate_reviews_assigned_reviewer_guard[\s\S]*?BEFORE INSERT ON public\.human_gate_reviews/);
  assert.match(independentReviewerMigration, /CREATE TRIGGER human_gate_approvals_owner_guard[\s\S]*?BEFORE INSERT ON public\.human_gate_approvals/);
  assert.match(singleDecisionMigration, /FROM public\.human_gates[\s\S]*?FOR UPDATE/);
  assert.match(singleDecisionMigration, /gate_expires_at <= now\(\)/);
  assert.match(singleDecisionMigration, /gate_status IS DISTINCT FROM 'pending_review'/);
  assert.match(singleDecisionMigration, /actor_user_id IS DISTINCT FROM assigned_reviewer/);
  assert.match(singleDecisionMigration, /WHERE r\.human_gate_id = NEW\.human_gate_id[\s\S]*?\)/);
  assert.match(singleDecisionMigration, /ORDER BY r\.created_at DESC, r\.id DESC/);
  assert.match(singleDecisionMigration, /latest_review_decision IS DISTINCT FROM 'accept_for_approval'/);
  assert.match(singleDecisionMigration, /gate_status IS DISTINCT FROM 'pending_approval'/);
});


test('plugin approvals have a dedicated scope and cannot reuse Comms or engineering bindings', () => {
  assert.ok(pluginScopeMigration.includes("scope IN ('engineering', 'comms', 'plugin')"));
  assert.ok(pluginScopeMigration.includes("scope = 'plugin' AND binding->>'kind' = 'plugin'"));
  assert.ok(humanGateRoutes.includes("scope !== 'plugin'"));
  assert.ok(humanGateRoutes.includes("action !== 'plugin.execute'"));
  assert.ok(humanGateRoutes.includes('connection_id'));
  assert.ok(humanGateRoutes.includes('pluginProviderConnection.findFirst'));
});

test('plugin approval consumption verifies the independent reviewer, owner, exact payload and live owner connection', () => {
  assert.ok(pluginHumanGate.includes("scope: 'plugin'"));
  assert.ok(pluginHumanGate.includes("status: 'approved'"));
  assert.ok(pluginHumanGate.includes("review.actorUserId !== gate.reviewerUserId"));
  assert.ok(pluginHumanGate.includes("gate.approvals.actorUserId !== ownerUserId"));
  assert.ok(pluginHumanGate.includes("digest(canonical(expected.payload))"));
  assert.ok(pluginHumanGate.includes("providerId: expected.providerId"));
  assert.ok(pluginHumanGate.includes("status: 'executing', consumedAt: now"));
  assert.ok(pluginHumanGate.includes("plugin_execution_claimed"));
  assert.ok(pluginHumanGate.includes("`plugin_execution_${outcome}`"));
  assert.ok(pluginHumanGateTests.includes("rejects concurrent replay"));
  assert.ok(pluginHumanGateTests.includes("rejects a different payload"));
});
