#!/usr/bin/env node
/**
 * Real PostgreSQL integration coverage for PA HumanGate continuation leases.
 * Requires DATABASE_URL to point to a disposable CI database. No provider calls.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../dist/server/lib/prisma.js';
import {
  claimNextPaHumanGateContinuation,
  processOnePaHumanGateContinuation,
  RetryableHumanGateContinuationError,
} from '../dist/server/server/comms/paHumanGateContinuationWorker.js';
import { appendCommsDeliveryReceipt } from '../dist/server/server/comms/deliveryReceipts.js';
import { markOutboundCommsDispatchUncertain } from '../dist/server/server/comms/outboundDispatch.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must target a disposable PostgreSQL database.');

const ids = [];
const userId = randomUUID();
const reviewerUserId = randomUUID();
const evidenceRunId = randomUUID();
const delegationId = randomUUID();

async function insert(overrides = {}) {
  const id = randomUUID();
  const humanGateId = randomUUID();
  ids.push(id);
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, requester_kind, scope, action, status, binding,
       binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, 'human', 'engineering', 'ci_pa_continuation_test',
       'pending_review', $3::jsonb, $4, $5, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
    humanGateId, userId, JSON.stringify({ kind: 'engineering' }), 'a'.repeat(64),
    'ci-pa-human-gate-' + id,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.pa_human_gate_continuations
      (id, human_gate_id, owner_user_id, agent_run_id, delegation_id, binding_hash,
       decision, status, available_at, attempt_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::uuid, $6, 'approve', 'pending', $7, $8, NOW(), NOW())`,
    id, humanGateId, userId, evidenceRunId, delegationId, 'a'.repeat(64),
    overrides.availableAt ?? new Date(Date.now() - 1_000), overrides.attemptCount ?? 0,
  );
  return id;
}
async function state(id) {
  const rows = await prisma.$queryRawUnsafe(
    'SELECT status, attempt_count, lease_token, lease_expires_at, available_at, last_error FROM public.pa_human_gate_continuations WHERE id = $1',
    id,
  );
  return rows[0];
}

// The worker claims by available_at. A failed attempt is retried after 1s
// (1s * 2^(attempt - 1)) and an expired lease becomes claimable again, so a
// leftover fixture would be picked ahead of the row a later block asserts on.
// Close every fixture still open before those blocks run.
async function closeOpenFixtureContinuations() {
  if (!ids.length) return;
  await prisma.$executeRawUnsafe(
    `UPDATE public.pa_human_gate_continuations
        SET status = 'failed', last_error = 'ci_fixture_isolated',
            completed_at = NOW(), updated_at = NOW()
      WHERE id = ANY($1::text[]) AND status IN ('pending', 'claimed')`,
    ids,
  );
}

try {
  await prisma.$executeRawUnsafe(
    'INSERT INTO public.users (id, email, created_at, updated_at) VALUES ($1, $2, NOW(), NOW())',
    userId, 'pa-continuation-ci-' + userId + '@example.invalid',
  );
  await prisma.$executeRawUnsafe(
    "INSERT INTO public.agent_runs (id, user_id, objective, status) VALUES ($1, $2, 'PA continuation integration fixture', 'queued')",
    evidenceRunId, userId,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.pa_delegations
      (id, owner_user_id, objective, requested_capabilities, status, trace_id, created_at, updated_at)
     VALUES ($1::uuid, $2, 'PA continuation CI fixture', '[]'::jsonb, 'queued', $3, NOW(), NOW())`,
    delegationId, userId, randomUUID(),
  );

  // Exercise the real PostgreSQL reviewer-assignment and one-decision triggers.
  // This is deliberately a database test: API/static contract tests cannot prove
  // row-lock serialization or reject a direct SQL writer that bypasses the API.
  await prisma.$executeRawUnsafe(
    'INSERT INTO public.users (id, email, created_at, updated_at) VALUES ($1, $2, NOW(), NOW())',
    reviewerUserId, 'pa-reviewer-ci-' + reviewerUserId + '@example.invalid',
  );
  const reviewerGateId = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, reviewer_user_id, requester_kind, scope, action, status,
       binding, binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'human', 'engineering', 'ci_reviewer_guard_test',
       'pending_review', '{}'::jsonb, $4, $5, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
    reviewerGateId, userId, reviewerUserId, 'b'.repeat(64), 'ci-reviewer-' + reviewerGateId,
  );
  const reviewRowId = randomUUID();
  const provenanceHash = 'c'.repeat(64);
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `INSERT INTO public.human_gate_reviews
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, 'accept_for_approval', $4, NOW())`,
      reviewRowId, reviewerGateId, userId, provenanceHash,
    ),
    (error) => String(error?.message ?? '').includes('assigned independent reviewer'),
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gate_reviews
      (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
     VALUES ($1, $2, $3, 'accept_for_approval', $4, NOW())`,
    reviewRowId, reviewerGateId, reviewerUserId, provenanceHash,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      'UPDATE public.human_gates SET reviewer_user_id = $2, updated_at = NOW() WHERE id = $1',
      reviewerGateId, userId,
    ),
    (error) => String(error?.message ?? '').includes('reviewer assignment is immutable'),
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `INSERT INTO public.human_gate_reviews
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, 'request_changes', $4, NOW())`,
      randomUUID(), reviewerGateId, reviewerUserId, provenanceHash,
    ),
    (error) => String(error?.message ?? '').includes('already has a reviewer decision'),
  );
  await prisma.$executeRawUnsafe(
    "UPDATE public.human_gates SET status = 'reviewed', updated_at = NOW() WHERE id = $1",
    reviewerGateId,
  );
  await prisma.$executeRawUnsafe(
    "UPDATE public.human_gates SET status = 'pending_approval', updated_at = NOW() WHERE id = $1",
    reviewerGateId,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `INSERT INTO public.human_gate_approvals
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, 'approve', $4, NOW())`,
      randomUUID(), reviewerGateId, reviewerUserId, provenanceHash,
    ),
    (error) => String(error?.message ?? '').includes('approval must be submitted by the request owner'),
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gate_approvals
      (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
     VALUES ($1, $2, $3, 'approve', $4, NOW())`,
    randomUUID(), reviewerGateId, userId, provenanceHash,
  );
  const acceptedReviewCount = await prisma.$queryRawUnsafe(
    'SELECT count(*)::int AS count FROM public.human_gate_reviews WHERE human_gate_id = $1',
    reviewerGateId,
  );
  const ownerApprovalCount = await prisma.$queryRawUnsafe(
    'SELECT count(*)::int AS count FROM public.human_gate_approvals WHERE human_gate_id = $1',
    reviewerGateId,
  );
  assert.equal(acceptedReviewCount[0].count, 1);
  assert.equal(ownerApprovalCount[0].count, 1);

  // Expired gates must reject reviewer decisions at the database boundary.
  const expiredGateId = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, reviewer_user_id, requester_kind, scope, action, status,
       binding, binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'human', 'engineering', 'ci_expired_gate_test',
       'pending_review', '{}'::jsonb, $4, $5,
       NOW() - INTERVAL '1 minute', NOW() - INTERVAL '2 hours', NOW())`,
    expiredGateId, userId, reviewerUserId, 'd'.repeat(64), 'ci-expired-' + expiredGateId,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `INSERT INTO public.human_gate_reviews
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, 'accept_for_approval', $4, NOW())`,
      randomUUID(), expiredGateId, reviewerUserId, provenanceHash,
    ),
    (error) => String(error?.message ?? '').includes('HumanGate has expired'),
  );

  // A rejected reviewer decision cannot be converted into owner approval.
  const rejectedGateId = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, reviewer_user_id, requester_kind, scope, action, status,
       binding, binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'human', 'engineering', 'ci_rejected_gate_test',
       'pending_review', '{}'::jsonb, $4, $5, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
    rejectedGateId, userId, reviewerUserId, 'e'.repeat(64), 'ci-rejected-' + rejectedGateId,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gate_reviews
      (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
     VALUES ($1, $2, $3, 'request_changes', $4, NOW())`,
    randomUUID(), rejectedGateId, reviewerUserId, provenanceHash,
  );
  // A rejected review cannot be promoted to owner approval. The state
  // machine must reject the attempted transition before an approval row can
  // even be submitted; approval insertion is independently gated on
  // pending_approval and the latest accepted reviewer decision.
  await assert.rejects(
    prisma.$executeRawUnsafe(
      "UPDATE public.human_gates SET status = 'pending_approval', updated_at = NOW() WHERE id = $1",
      rejectedGateId,
    ),
    (error) => String(error?.message ?? '').includes('Illegal HumanGate transition'),
  );
  // A direct owner approval row is refused while the gate is still pending_review,
  // so the rejected review cannot reach the approval table by any path.
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `INSERT INTO public.human_gate_approvals
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, 'approve', $4, NOW())`,
      randomUUID(), rejectedGateId, userId, provenanceHash,
    ),
    (error) => String(error?.message ?? '').includes('not awaiting owner approval'),
  );
  const rejectedApprovalCount = await prisma.$queryRawUnsafe(
    'SELECT count(*)::int AS count FROM public.human_gate_approvals WHERE human_gate_id = $1',
    rejectedGateId,
  );
  assert.equal(rejectedApprovalCount[0].count, 0);

  // Two simultaneous reviewer writes serialize on the HumanGate row lock:
  // exactly one decision commits and the competing direct SQL write is rejected.
  const concurrentGateId = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, reviewer_user_id, requester_kind, scope, action, status,
       binding, binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'human', 'engineering', 'ci_concurrent_review_test',
       'pending_review', '{}'::jsonb, $4, $5, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
    concurrentGateId, userId, reviewerUserId, 'f'.repeat(64), 'ci-concurrent-' + concurrentGateId,
  );
  let reviewTransactionsReady = 0;
  let releaseReviewTransactions;
  const reviewStartBarrier = new Promise((resolve) => {
    releaseReviewTransactions = resolve;
  });
  const insertCompetingReview = (decision) => prisma.$transaction(async (tx) => {
    reviewTransactionsReady += 1;
    if (reviewTransactionsReady === 2) releaseReviewTransactions();
    await reviewStartBarrier;
    return tx.$executeRawUnsafe(
      `INSERT INTO public.human_gate_reviews
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      randomUUID(), concurrentGateId, reviewerUserId, decision, provenanceHash,
    );
  });
  const competingReviews = await Promise.allSettled([
    insertCompetingReview('accept_for_approval'),
    insertCompetingReview('request_changes'),
  ]);
  assert.equal(reviewTransactionsReady, 2);
  assert.equal(competingReviews.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(competingReviews.filter((result) => result.status === 'rejected').length, 1);
  const committedReviewCount = await prisma.$queryRawUnsafe(
    'SELECT count(*)::int AS count FROM public.human_gate_reviews WHERE human_gate_id = $1',
    concurrentGateId,
  );
  assert.equal(committedReviewCount[0].count, 1);

  // Concurrent owner approvals must serialize and the unique gate constraint
  // must reject the second decision, even when both transactions observed the
  // same pending_approval state before attempting their inserts.
  const concurrentApprovalGateId = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gates
      (id, owner_user_id, reviewer_user_id, requester_kind, scope, action, status,
       binding, binding_hash, idempotency_key, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'human', 'engineering', 'ci_concurrent_approval_test',
       'pending_review', '{}'::jsonb, $4, $5, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
    concurrentApprovalGateId, userId, reviewerUserId, '9'.repeat(64),
    'ci-concurrent-approval-' + concurrentApprovalGateId,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.human_gate_reviews
      (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
     VALUES ($1, $2, $3, 'accept_for_approval', $4, NOW())`,
    randomUUID(), concurrentApprovalGateId, reviewerUserId, provenanceHash,
  );
  await prisma.$executeRawUnsafe(
    "UPDATE public.human_gates SET status = 'reviewed', updated_at = NOW() WHERE id = $1",
    concurrentApprovalGateId,
  );
  await prisma.$executeRawUnsafe(
    "UPDATE public.human_gates SET status = 'pending_approval', updated_at = NOW() WHERE id = $1",
    concurrentApprovalGateId,
  );
  // Hold both transactions open until both have reached the write point;
  // this forces a real overlap instead of relying on scheduler timing.
  let approvalTransactionsReady = 0;
  let releaseApprovalTransactions;
  const approvalStartBarrier = new Promise((resolve) => {
    releaseApprovalTransactions = resolve;
  });
  const insertCompetingApproval = (decision) => prisma.$transaction(async (tx) => {
    approvalTransactionsReady += 1;
    if (approvalTransactionsReady === 2) releaseApprovalTransactions();
    await approvalStartBarrier;
    return tx.$executeRawUnsafe(
      `INSERT INTO public.human_gate_approvals
        (id, human_gate_id, actor_user_id, decision, session_provenance_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      randomUUID(), concurrentApprovalGateId, userId, decision, provenanceHash,
    );
  });
  const competingApprovals = await Promise.allSettled([
    insertCompetingApproval('approve'),
    insertCompetingApproval('reject'),
  ]);
  assert.equal(approvalTransactionsReady, 2);
  const successfulApprovals = competingApprovals.filter((result) => result.status === 'fulfilled');
  const rejectedApprovals = competingApprovals.filter((result) => result.status === 'rejected');
  assert.equal(successfulApprovals.length, 1);
  assert.equal(rejectedApprovals.length, 1);
  // The losing write must fail specifically because the gate already has an
  // approval. A trigger/auth/state error must not masquerade as a concurrency pass.
  assert.match(
    String(rejectedApprovals[0].reason?.message ?? rejectedApprovals[0].reason),
    /23505|unique constraint|duplicate key/i,
  );
  const committedApprovals = await prisma.$queryRawUnsafe(
    'SELECT decision FROM public.human_gate_approvals WHERE human_gate_id = $1',
    concurrentApprovalGateId,
  );
  assert.equal(committedApprovals.length, 1);
  const committedDecision = committedApprovals[0].decision;
  assert.ok(['approve', 'reject'].includes(committedDecision));
  // The immutable winning decision determines the only legal terminal transition.
  await prisma.$executeRawUnsafe(
    'UPDATE public.human_gates SET status = $1, updated_at = NOW() WHERE id = $2',
    committedDecision === 'approve' ? 'approved' : 'rejected',
    concurrentApprovalGateId,
  );

  // Two transactions contend for one row. SKIP LOCKED must yield one winner.
  const concurrentId = await insert();
  const claims = await Promise.all([
    claimNextPaHumanGateContinuation(prisma, { leaseMs: 30_000 }),
    claimNextPaHumanGateContinuation(prisma, { leaseMs: 30_000 }),
  ]);
  assert.equal(claims.filter((item) => item?.id === concurrentId).length, 1);
  assert.equal(claims.filter(Boolean).length, 1);
  await prisma.$executeRawUnsafe(
    "UPDATE public.pa_human_gate_continuations SET status = 'failed', completed_at = NOW() WHERE id = $1",
    concurrentId,
  );

  // Expired leases are reclaimed with a fresh fencing token.
  const expiredId = await insert();
  const first = await claimNextPaHumanGateContinuation(prisma, { leaseMs: 30_000 });
  assert.equal(first?.id, expiredId);
  await prisma.$executeRawUnsafe(
    'UPDATE public.pa_human_gate_continuations SET lease_expires_at = $2 WHERE id = $1',
    expiredId, new Date(Date.now() - 1_000),
  );
  const recovered = await claimNextPaHumanGateContinuation(prisma, { leaseMs: 30_000 });
  assert.equal(recovered?.id, expiredId);
  assert.notEqual(recovered?.leaseToken, first?.leaseToken);
  assert.equal(recovered?.attemptCount, 2);

  // A stale worker cannot complete after another worker takes over its lease.
  const staleId = await insert();
  let entered;
  let release;
  const enteredPromise = new Promise((resolve) => { entered = resolve; });
  const releasePromise = new Promise((resolve) => { release = resolve; });
  const staleWorker = processOnePaHumanGateContinuation({
    db: prisma,
    leaseMs: 30_000,
    resumeApprovedAction: async () => {
      entered();
      await releasePromise;
      return 'replayed';
    },
  });
  await enteredPromise;
  assert.equal((await state(staleId)).status, 'claimed');
  await prisma.$executeRawUnsafe(
    'UPDATE public.pa_human_gate_continuations SET lease_expires_at = $2 WHERE id = $1',
    staleId, new Date(Date.now() - 1_000),
  );
  const newOwner = await claimNextPaHumanGateContinuation(prisma, { leaseMs: 30_000 });
  assert.equal(newOwner?.id, staleId);
  release();
  assert.equal((await staleWorker).status, 'lease_lost');
  const afterStale = await state(staleId);
  assert.equal(afterStale.status, 'claimed');
  assert.equal(afterStale.lease_token, newOwner.leaseToken);

  // Only explicitly classified pre-provider errors may schedule a retry.
  const retryId = await insert();
  const retry = await processOnePaHumanGateContinuation({
    db: prisma,
    maxAttempts: 3,
    resumeApprovedAction: async () => {
      throw new RetryableHumanGateContinuationError('ci_pre_dispatch_retry');
    },
  });
  assert.equal(retry.status, 'retry_scheduled');
  const retryState = await state(retryId);
  assert.equal(retryState.status, 'pending');
  assert.equal(retryState.attempt_count, 1);
  assert.ok(retryState.available_at > new Date());
  await closeOpenFixtureContinuations();

  // Exhausted approved work is terminally failed (approve rows may not be closed), not left in the poll queue.
  const exhaustedId = await insert({ attemptCount: 8 });
  const exhaustedClaim = await claimNextPaHumanGateContinuation(prisma, { maxAttempts: 8 });
  assert.equal(exhaustedClaim, null);
  const exhausted = await state(exhaustedId);
  assert.equal(exhausted.status, 'failed');
  assert.equal(exhausted.last_error, 'max_attempts_exhausted');
  const exhaustedEvidence = await prisma.$queryRawUnsafe(
    `SELECT event_type, payload
       FROM public.agent_run_evidence
      WHERE run_id = $1 AND event_type = 'human_gate.continuation.failed'
        AND payload->>'continuationId' = $2`,
    evidenceRunId, exhaustedId,
  );
  assert.equal(exhaustedEvidence.length, 1);
  assert.equal(exhaustedEvidence[0].payload.reason, 'max_attempts_exhausted');
  assert.equal(exhaustedEvidence[0].payload.humanGateId, (await prisma.$queryRawUnsafe(
    'SELECT human_gate_id FROM public.pa_human_gate_continuations WHERE id = $1',
    exhaustedId,
  ))[0].human_gate_id);

  // Provider receipt correlation is derived from the dispatch row, not callback input.
  const conversationId = randomUUID();
  const messageId = randomUUID();
  const dispatchId = randomUUID();
  const providerMessageId = 'ci-provider-' + randomUUID();
  await prisma.$executeRawUnsafe(
    'INSERT INTO public.communication_conversations (id, channel, external_address, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())',
    conversationId, 'sms', '+27000000000',
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.communication_messages
      (id, conversation_id, direction, body, provider_message_id, status, created_at)
     VALUES ($1, $2, 'outbound', 'CI receipt correlation', $3, 'accepted', NOW())`,
    messageId, conversationId, providerMessageId,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO public.outbound_comms_dispatches
      (id, communication_message_id, agent_run_id, channel, recipient, idempotency_key,
       provider, provider_message_id, state, created_at, updated_at)
     VALUES ($1, $2, $3, 'sms', '+27000000000', $4, 'twilio', $5, 'accepted', NOW(), NOW())`,
    dispatchId, messageId, evidenceRunId, 'ci-receipt-' + randomUUID(), providerMessageId,
  );
  // An uncertain provider result completes the continuation but leaves
  // uncertainty on the durable dispatch record for later reconciliation.
  const uncertainContinuationId = await insert();
  const uncertainResult = await processOnePaHumanGateContinuation({
    db: prisma,
    resumeApprovedAction: async () => {
      await prisma.$executeRawUnsafe(
        "UPDATE public.outbound_comms_dispatches SET state = 'dispatching', updated_at = NOW() WHERE id = $1",
        dispatchId,
      );
      await markOutboundCommsDispatchUncertain(
        prisma, dispatchId, 'provider_outcome_uncertain',
      );
      return 'uncertain';
    },
  });
  assert.equal(uncertainResult.status, 'completed');
  const uncertainContinuation = await state(uncertainContinuationId);
  assert.equal(uncertainContinuation.status, 'completed');
  assert.equal(uncertainContinuation.last_error, 'provider_outcome_uncertain');
  const uncertainDispatchRows = await prisma.$queryRawUnsafe(
    'SELECT state, uncertain_at, reconciliation_reason FROM public.outbound_comms_dispatches WHERE id = $1',
    dispatchId,
  );
  assert.equal(uncertainDispatchRows[0].state, 'uncertain');
  assert.ok(uncertainDispatchRows[0].uncertain_at);
  assert.equal(uncertainDispatchRows[0].reconciliation_reason, 'provider_outcome_uncertain');

  const receiptInput = {
    dispatchId,
    communicationMessageId: messageId,
    providerMessageId,
    providerStatus: 'delivered',
    deliveryState: 'delivered',
  };
  const receiptOne = await appendCommsDeliveryReceipt(prisma, receiptInput);
  const receiptReplay = await appendCommsDeliveryReceipt(prisma, receiptInput);
  assert.equal(receiptOne.receiptId, receiptReplay.receiptId);
  const linkedReceiptEvidence = await prisma.$queryRawUnsafe(
    `SELECT id, payload FROM public.agent_run_evidence
      WHERE run_id = $1 AND event_type = 'comms.delivery.receipt'
        AND payload->>'receiptId' = $2`,
    evidenceRunId, receiptOne.receiptId,
  );
  assert.equal(linkedReceiptEvidence.length, 1);
  assert.equal(linkedReceiptEvidence[0].payload.dispatchId, dispatchId);
  assert.equal(linkedReceiptEvidence[0].payload.providerMessageId, providerMessageId);

  // Durable polling discovers pending work without relying on NOTIFY delivery.
  await closeOpenFixtureContinuations();
  const polledId = await insert();
  const polled = await claimNextPaHumanGateContinuation(prisma);
  assert.equal(polled?.id, polledId);

  console.log('PA HumanGate continuation, AgentRun evidence and Comms receipt PostgreSQL integration passed.');
} finally {
  // Fixture rows are retained, not deleted. HumanGate reviews, approvals and
  // events reject UPDATE and DELETE by trigger, human_gates is ON DELETE RESTRICT
  // from them and from continuations, and Comms receipts are append-only by
  // migration. Every fixture uses fresh UUIDs in a disposable CI database, so
  // deleting parents after children would only fail and hide the test result.
  await prisma.$disconnect();
}
