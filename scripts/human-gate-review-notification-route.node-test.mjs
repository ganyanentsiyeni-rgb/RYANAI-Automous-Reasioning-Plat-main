import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Structural contracts for the owner review-notice path. Behaviour that needs
// PostgreSQL, Twilio or Resend is verified in the integration suites, not here.
const route = await readFile(
  fileURLToPath(new URL('../src/server/routes/paHumanGateRoutes.ts', import.meta.url)),
  'utf8',
);
const dispatch = await readFile(
  fileURLToPath(new URL('../src/server/comms/humanGateReviewNotificationDispatch.ts', import.meta.url)),
  'utf8',
);

test('the create route no longer reports a notification it never sent', () => {
  assert.doesNotMatch(route, /notification: 'pending'/, 'a pending literal would claim a notice that may never exist');
});

test('owner notices are inserted already approved under the narrow review rule, never as pending', () => {
  assert.match(route, /'approved', NOW\(\), NOW\(\) \+ INTERVAL '10 minutes'/);
  assert.doesNotMatch(route, /'pending', NOW\(\) \+ INTERVAL/);
  assert.match(route, /policy_rule_id|REVIEW_NOTIFICATION_POLICY_RULE_ID/);
});

test('the route plans notices with the pure planner and reads both destination kinds', () => {
  assert.match(route, /planOwnerReviewNotifications\(/);
  assert.match(route, /channel = 'phone'/);
  assert.match(route, /channel = 'email'/);
  assert.match(route, /commsEnabled: isCommunicationsEnabled\(\)/);
  assert.match(route, /testAuthorized: isCommunicationsTestAuthorized\(\)/);
});

test('notices are dispatched after commit through the shared governed boundary', () => {
  const commit = route.indexOf('await fastify.prisma.$transaction');
  const dispatchCall = route.indexOf('dispatchOwnerReviewNotice(fastify.prisma');
  assert.ok(commit >= 0 && dispatchCall > commit, 'provider I/O must come after the reservation transaction');
  assert.match(dispatch, /reserveGovernedCommsDispatch\(/);
  assert.match(dispatch, /executeGovernedProviderLifecycle\(/);
  assert.match(dispatch, /sendGovernedCommsProvider\(/);
});

test('a replayed gate does not resend a notice', () => {
  assert.match(route, /notification: \{ status: 'not_repeated', channels: \[\] \}/);
});

test('the dispatch module never retries an ambiguous provider outcome', () => {
  assert.doesNotMatch(dispatch, /while\s*\(/, 'no retry loop may resend a notice');
  assert.match(dispatch, /status: 'uncertain'/);
});

test('voice is not a channel the route can send notices on', () => {
  assert.doesNotMatch(route, /'voice'\s*\)\s*\?\s*'voice'/);
  assert.doesNotMatch(dispatch, /'voice'/);
});
