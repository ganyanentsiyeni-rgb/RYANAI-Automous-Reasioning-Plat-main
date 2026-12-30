/**
 * Owner review notifications for HumanGate requests created by PA agents.
 *
 * A notice tells the owner that a review is waiting. It is never an approval,
 * it never carries the requested action, and it only goes to a verified owner
 * destination. Voice is excluded because its adapter opens a speech prompt,
 * which turns a notice into a conversation.
 *
 * This module is pure and dependency-free so it can be verified directly.
 */

export const REVIEW_NOTIFICATION_POLICY_RULE_ID = 'RYANAI-COMMS-OWNER-REVIEW-NOTIFY-001';

export type ReviewNotificationChannel = 'whatsapp' | 'sms' | 'email';

export type ReviewNotificationStatus =
  | 'not_requested'
  | 'comms_disabled'
  | 'no_verified_destination'
  | 'queued';

export interface ReviewNotificationPlan {
  channel: ReviewNotificationChannel;
  recipient: string;
}

export interface ReviewNotificationPlanResult {
  status: ReviewNotificationStatus;
  plans: ReviewNotificationPlan[];
}

export interface ReviewNotificationPlanInput {
  requestedChannels: unknown;
  phoneDestinations: readonly string[];
  emailDestinations: readonly string[];
  commsEnabled: boolean;
  testAuthorized: boolean;
}

const ALLOWED_CHANNELS: readonly string[] = ['whatsapp', 'sms', 'email'];

function isAllowedChannel(value: unknown): value is ReviewNotificationChannel {
  return typeof value === 'string' && ALLOWED_CHANNELS.includes(value);
}

/**
 * Decide which owner notices to send. Only the first verified destination of
 * each kind is used, and each channel is planned at most once.
 */
export function planOwnerReviewNotifications(
  input: ReviewNotificationPlanInput,
): ReviewNotificationPlanResult {
  const requested: ReviewNotificationChannel[] = [];
  if (Array.isArray(input.requestedChannels)) {
    for (const value of input.requestedChannels) {
      if (isAllowedChannel(value) && !requested.includes(value)) requested.push(value);
    }
  }
  if (requested.length === 0) return { status: 'not_requested', plans: [] };
  if (!input.commsEnabled || !input.testAuthorized) return { status: 'comms_disabled', plans: [] };

  const plans: ReviewNotificationPlan[] = [];
  for (const channel of requested) {
    const recipient = channel === 'email' ? input.emailDestinations[0] : input.phoneDestinations[0];
    if (recipient) plans.push({ channel, recipient });
  }
  if (plans.length === 0) return { status: 'no_verified_destination', plans: [] };
  return { status: 'queued', plans };
}

/**
 * Fixed notice text. Only the gate identifier is interpolated, and only its
 * safe characters survive, so no request content can leak into the message.
 */
export function buildOwnerReviewNotificationBody(gateId: string): string {
  const safeId = gateId.replace(/[^A-Za-z0-9_-]/g, '');
  return `RyanAI needs your review. Request: ${safeId}. Open the HumanGate Desk to review it. This message is not an approval, and no action has been executed.`;
}
