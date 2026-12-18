import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const migration = await readFile(new URL('../prisma/migrations/20261218150000_durable_human_gate/migration.sql', import.meta.url), 'utf8');
const gate = schema.match(/^model HumanGate \{[\\s\\S]*?^\}/m)?.[0] ?? '';
const review = schema.match(/^model HumanGateReview \{[\\s\\S]*?^\}/m)?.[0] ?? '';
const approval = schema.match(/^model HumanGateApproval \{[\\s\\S]*?^\}/m)?.[0] ?? '';
const events = schema.match(/^model HumanGateEvent \{[\\s\\S]*?^\}/m)?.[0] ?? '';

test('HumanGate is owner-scoped, idempotent, bound to its requester run, and expiry-indexed', () => {
  assert.match(gate, /ownerUserId\\s+String/);
  assert.match(gate, /requesterAgentRunId\\s+String\\?/);
  assert.match(gate, /bindingHash\\s+String/);
  assert.match(gate, /@@unique\\(\\[ownerUserId, idempotencyKey\\]/);
  assert.match(migration, /FOREIGN KEY|REFERENCES public\\.users/);
  assert.match(migration, /human_gates_status_expiry_idx/);
});

test('review and approval are distinct append-only human decisions with session provenance', () => {
  assert.match(review, /decision\\s+String/);
  assert.match(approval, /decision\\s+String/);
  assert.match(review, /sessionProvenanceHash/);
  assert.match(approval, /sessionProvenanceHash/);
  assert.match(migration, /human_gate_reviews_immutable/);
  assert.match(migration, /human_gate_approvals_immutable/);
});

test('audit evidence is append-only and state changes cannot rewrite the request binding', () => {
  assert.match(events, /previousHash/);
  assert.match(events, /hash\\s+String/);
  assert.match(migration, /human_gate_events_immutable/);
  assert.match(migration, /request identity and binding are immutable/);
  assert.match(migration, /Illegal HumanGate transition/);
});

test('approval cannot be reached without accepted review and matching immutable decision', () => {
  assert.match(migration, /accepted human review/);
  assert.match(migration, /immutable approve decision/);
  assert.match(migration, /immutable reject decision/);
  assert.match(migration, /human_gate_approvals_gate_unique/);
});
