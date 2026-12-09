/**
 * RyanAI-owned Comms authorization contract.
 *
 * This policy is intentionally independent of Gen-X and Jarvis. It never
 * authorizes a provider call by itself: authenticated owner intent, a verified
 * destination, an exact payload-bound approval, expiry and a one-time database
 * claim are all required at the route/dispatch boundary.
 */
export const RYANAI_COMMS_POLICY_RULE_ID = 'RYANAI-COMMS-OWNER-APPROVAL-001';

export type RyanAICommsPolicyDecision = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY';
export type RyanAICommsPolicyAction =
  | 'request'
  | 'approve'
  | 'reject'
  | 'authorize_dispatch'
  | 'claim_dispatch';

export interface RyanAICommsPolicyInput {
  action: RyanAICommsPolicyAction;
  ownerId: string;
  ownerAuthenticated: boolean;
  ownerConfirmed?: boolean;
  destinationVerified?: boolean;
  approvalStatus?: string;
  payloadMatches?: boolean;
  approvalUnexpired?: boolean;
}

export interface RyanAICommsPolicyResult {
  decision: RyanAICommsPolicyDecision;
  ruleId: string;
  reason: string;
}

const DENY_RULE_ID = 'RYANAI-COMMS-DENY-001';

function deny(reason: string): RyanAICommsPolicyResult {
  return { decision: 'DENY', ruleId: DENY_RULE_ID, reason };
}

/**
 * Evaluate one narrowly scoped Comms operation. Callers must still enforce
 * database predicates atomically; this pure policy is not a replacement for
 * verified authentication, destination lookups, payload hashes or SQL claims.
 */
export function evaluateRyanAICommsAuthorization(
  input: RyanAICommsPolicyInput,
): RyanAICommsPolicyResult {
  if (input.ownerAuthenticated !== true || typeof input.ownerId !== 'string' || !input.ownerId.trim()) {
    return deny('An authenticated RyanAI owner is required.');
  }

  switch (input.action) {
    case 'request':
      if (input.destinationVerified !== true) return deny('The requested destination is not verified.');
      return {
        decision: 'REQUIRE_APPROVAL',
        ruleId: RYANAI_COMMS_POLICY_RULE_ID,
        reason: 'A verified destination may receive a pending request; an explicit owner decision is still required.',
      };

    case 'approve':
    case 'reject':
      if (input.ownerConfirmed !== true || input.approvalStatus !== 'pending' || input.approvalUnexpired !== true) {
        return deny('Only an explicit owner decision on a live pending approval is accepted.');
      }
      return {
        decision: 'ALLOW',
        ruleId: RYANAI_COMMS_POLICY_RULE_ID,
        reason: 'The authenticated owner explicitly decided a live, pending RyanAI Comms approval.',
      };

    case 'authorize_dispatch':
      if (input.destinationVerified !== true || input.payloadMatches !== true) {
        return deny('A verified destination and exact approved payload are required.');
      }
      if (!['approved', 'dispatching', 'accepted', 'unknown'].includes(input.approvalStatus ?? '')) {
        return deny('The approval is not in a dispatchable or replayable state.');
      }
      if (input.approvalStatus === 'approved' && input.approvalUnexpired !== true) {
        return deny('The approved action has expired.');
      }
      return {
        decision: 'ALLOW',
        ruleId: RYANAI_COMMS_POLICY_RULE_ID,
        reason: 'The exact payload is bound to a live owner approval or an existing dispatch replay.',
      };

    case 'claim_dispatch':
      if (input.destinationVerified !== true || input.payloadMatches !== true
        || input.approvalStatus !== 'approved' || input.approvalUnexpired !== true) {
        return deny('A verified destination and unexpired, exact, approved action are required for the one-time claim.');
      }
      return {
        decision: 'ALLOW',
        ruleId: RYANAI_COMMS_POLICY_RULE_ID,
        reason: 'The exact owner-approved action may attempt its atomic one-time dispatch claim.',
      };
  }
}
