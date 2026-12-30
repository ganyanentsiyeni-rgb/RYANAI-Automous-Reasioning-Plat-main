import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REVIEW_NOTIFICATION_POLICY_RULE_ID,
  buildOwnerReviewNotificationBody,
  planOwnerReviewNotifications,
} from '../src/server/comms/humanGateReviewNotifications.ts';

// Fixture destinations are reserved, non-routable values.
const PHONE = '+15555550100';
const PHONE_2 = '+15555550101';
const MAIL = 'owner@example.test';
const MAIL_2 = 'second@example.test';
const enabled = { commsEnabled: true, testAuthorized: true };

test('the review notification policy rule is a stable, named RyanAI rule', () => {
  assert.equal(REVIEW_NOTIFICATION_POLICY_RULE_ID, 'RYANAI-COMMS-OWNER-REVIEW-NOTIFY-001');
});

test('nothing is planned when the request names no channel', () => {
  for (const requestedChannels of [undefined, [], 'sms', null]) {
    assert.deepEqual(
      planOwnerReviewNotifications({ requestedChannels, phoneDestinations: [PHONE], emailDestinations: [MAIL], ...enabled }),
      { status: 'not_requested', plans: [] },
    );
  }
});

test('voice is never planned because it opens a speech prompt, not a notice', () => {
  assert.deepEqual(
    planOwnerReviewNotifications({ requestedChannels: ['voice'], phoneDestinations: [PHONE], emailDestinations: [MAIL], ...enabled }),
    { status: 'not_requested', plans: [] },
  );
  const mixed = planOwnerReviewNotifications({ requestedChannels: ['voice', 'sms'], phoneDestinations: [PHONE], emailDestinations: [MAIL], ...enabled });
  assert.deepEqual(mixed.plans.map((plan) => plan.channel), ['sms']);
});

test('nothing is planned while the communications kill switches are off', () => {
  const destinations = { phoneDestinations: [PHONE], emailDestinations: [MAIL] };
  assert.deepEqual(
    planOwnerReviewNotifications({ requestedChannels: ['sms'], ...destinations, commsEnabled: false, testAuthorized: true }),
    { status: 'comms_disabled', plans: [] },
  );
  assert.deepEqual(
    planOwnerReviewNotifications({ requestedChannels: ['sms'], ...destinations, commsEnabled: true, testAuthorized: false }),
    { status: 'comms_disabled', plans: [] },
  );
});

test('whatsapp and sms go to the first verified phone; email goes to the first verified email', () => {
  const result = planOwnerReviewNotifications({
    requestedChannels: ['whatsapp', 'sms', 'email'],
    phoneDestinations: [PHONE, PHONE_2],
    emailDestinations: [MAIL, MAIL_2],
    ...enabled,
  });
  assert.equal(result.status, 'queued');
  assert.deepEqual(result.plans, [
    { channel: 'whatsapp', recipient: PHONE },
    { channel: 'sms', recipient: PHONE },
    { channel: 'email', recipient: MAIL },
  ]);
});

test('a repeated channel is planned once', () => {
  const result = planOwnerReviewNotifications({
    requestedChannels: ['sms', 'sms', 'email', 'email'],
    phoneDestinations: [PHONE],
    emailDestinations: [MAIL],
    ...enabled,
  });
  assert.deepEqual(result.plans.map((plan) => plan.channel), ['sms', 'email']);
});

test('a channel with no verified destination is skipped without hiding the others', () => {
  const partial = planOwnerReviewNotifications({
    requestedChannels: ['sms', 'email'],
    phoneDestinations: [],
    emailDestinations: [MAIL],
    ...enabled,
  });
  assert.equal(partial.status, 'queued');
  assert.deepEqual(partial.plans, [{ channel: 'email', recipient: MAIL }]);
});

test('no verified destination for any requested channel is reported honestly', () => {
  assert.deepEqual(
    planOwnerReviewNotifications({ requestedChannels: ['sms', 'email'], phoneDestinations: [], emailDestinations: [], ...enabled }),
    { status: 'no_verified_destination', plans: [] },
  );
});

test('the notice names the review request and states that it is not an approval', () => {
  const body = buildOwnerReviewNotificationBody('gate-123');
  assert.match(body, /gate-123/);
  assert.match(body, /not an approval/i);
  assert.match(body, /no action has been executed/i);
});
