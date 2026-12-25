import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHumanGateEvidence, CANONICAL_REPOSITORY } from './human-gate-review-check.mjs';

const sha = 'a'.repeat(40);
const staleSha = 'b'.repeat(40);
const eventPull = { number: 7, head: { sha } };
const currentPull = {
  number: 7, state: 'open', draft: false, base: { ref: 'main' },
  head: { sha, repo: { full_name: CANONICAL_REPOSITORY } },
  user: { login: 'pr-author' },
};
const humanApproval = (login = 'independent-reviewer', commitId = sha, state = 'APPROVED', submittedAt = '2026-12-25T08:00:00Z') => ({
  user: { login, type: 'User' }, commit_id: commitId, state, submitted_at: submittedAt,
});

test('accepts one non-author human approval on the exact current head with resolved threads', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull, reviews: [humanApproval()], reviewThreads: [{ isResolved: true }],
  });
  assert.equal(result.pass, true);
  assert.equal(result.headSha, sha);
  assert.equal(result.approvingReviewers, 1);
});

test('rejects approvals on older commits as stale', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull, reviews: [humanApproval('independent-reviewer', staleSha)],
    reviewThreads: [],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /exact head SHA/);
});

test('rejects an approval when the event itself refers to an old head', () => {
  const result = evaluateHumanGateEvidence({
    eventPull: { number: 7, head: { sha: staleSha } }, currentPull,
    reviews: [humanApproval()], reviewThreads: [],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /event head is stale/);
});

test('does not count the PR author or a GitHub App/bot as the independent human', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull,
    reviews: [
      humanApproval('pr-author'),
      { ...humanApproval('review-bot'), user: { login: 'review-bot', type: 'Bot' } },
      { ...humanApproval('review-app'), user: { login: 'review-app', type: 'App' } },
    ],
    reviewThreads: [],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /independent human approval/);
});

test('latest reviewer decision on the same SHA controls; later changes-requested blocks', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull,
    reviews: [
      humanApproval('reviewer', sha, 'APPROVED', '2026-12-25T08:00:00Z'),
      humanApproval('reviewer', sha, 'CHANGES_REQUESTED', '2026-12-25T08:01:00Z'),
    ],
    reviewThreads: [],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /requested changes/);
});

test('a later approval supersedes an earlier changes-requested review on the same SHA', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull,
    reviews: [
      humanApproval('reviewer', sha, 'CHANGES_REQUESTED', '2026-12-25T08:00:00Z'),
      humanApproval('reviewer', sha, 'APPROVED', '2026-12-25T08:01:00Z'),
    ],
    reviewThreads: [],
  });
  assert.equal(result.pass, true);
});

test('rejects any unresolved review thread', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull, reviews: [humanApproval()],
    reviewThreads: [{ isResolved: true }, { isResolved: false }],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /unresolved/);
});

test('rejects missing review-thread evidence and unknown actor provenance', () => {
  const missing = evaluateHumanGateEvidence({
    eventPull, currentPull, reviews: [humanApproval()], reviewThreads: null,
  });
  assert.equal(missing.pass, false);
  const unknownActor = evaluateHumanGateEvidence({
    eventPull, currentPull,
    reviews: [{ ...humanApproval(), user: { login: 'unknown-reviewer', type: 'Unknown' } }],
    reviewThreads: [],
  });
  assert.equal(unknownActor.pass, false);
});

test('rejects closed, draft, and non-canonical pull requests', () => {
  for (const patch of [
    { state: 'closed' },
    { draft: true },
    { head: { sha, repo: { full_name: 'attacker/fork' } } },
    { base: { ref: 'develop' } },
  ]) {
    const result = evaluateHumanGateEvidence({
      eventPull, currentPull: { ...currentPull, ...patch },
      reviews: [humanApproval()], reviewThreads: [],
    });
    assert.equal(result.pass, false);
  }
});

test('rejects malformed review timestamps rather than guessing ordering', () => {
  const result = evaluateHumanGateEvidence({
    eventPull, currentPull,
    reviews: [{ ...humanApproval(), submitted_at: 'not-a-date' }],
    reviewThreads: [],
  });
  assert.equal(result.pass, false);
  assert.match(result.reason, /valid submitted_at/);
});
