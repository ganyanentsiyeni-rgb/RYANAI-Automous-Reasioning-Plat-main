import { describe, expect, it } from 'vitest';
import {
  evaluateRyanAICommsAuthorization,
  RYANAI_COMMS_POLICY_RULE_ID,
} from './authorizationPolicy.js';

const owner = { ownerId: 'owner-test', ownerAuthenticated: true } as const;

describe('RyanAI-only Comms authorization policy', () => {
  it('keeps a verified send request pending until explicit owner approval', () => {
    expect(evaluateRyanAICommsAuthorization({
      ...owner, action: 'request', destinationVerified: true,
    })).toMatchObject({ decision: 'REQUIRE_APPROVAL', ruleId: RYANAI_COMMS_POLICY_RULE_ID });
  });

  it('denies approval requests for unverified destinations', () => {
    expect(evaluateRyanAICommsAuthorization({
      ...owner, action: 'request', destinationVerified: false,
    }).decision).toBe('DENY');
  });

  it('allows only an explicit owner decision on a live pending approval', () => {
    expect(evaluateRyanAICommsAuthorization({
      ...owner, action: 'approve', ownerConfirmed: true,
      approvalStatus: 'pending', approvalUnexpired: true,
    })).toMatchObject({ decision: 'ALLOW', ruleId: RYANAI_COMMS_POLICY_RULE_ID });
    expect(evaluateRyanAICommsAuthorization({
      ...owner, action: 'approve', ownerConfirmed: false,
      approvalStatus: 'pending', approvalUnexpired: true,
    }).decision).toBe('DENY');
    expect(evaluateRyanAICommsAuthorization({
      ...owner, action: 'reject', ownerConfirmed: true,
      approvalStatus: 'approved', approvalUnexpired: true,
    }).decision).toBe('DENY');
  });

  it('requires exact payload, verified destination and live approval before dispatch', () => {
    const allowed = {
      ...owner, action: 'authorize_dispatch' as const, destinationVerified: true,
      payloadMatches: true, approvalStatus: 'approved', approvalUnexpired: true,
    };
    expect(evaluateRyanAICommsAuthorization(allowed).decision).toBe('ALLOW');
    expect(evaluateRyanAICommsAuthorization({ ...allowed, payloadMatches: false }).decision).toBe('DENY');
    expect(evaluateRyanAICommsAuthorization({ ...allowed, destinationVerified: false }).decision).toBe('DENY');
    expect(evaluateRyanAICommsAuthorization({ ...allowed, approvalUnexpired: false }).decision).toBe('DENY');
    expect(evaluateRyanAICommsAuthorization({ ...allowed, approvalStatus: 'pending' }).decision).toBe('DENY');
  });

  it('allows replay authorization but not a second one-time claim', () => {
    const replay = {
      ...owner, action: 'authorize_dispatch' as const, destinationVerified: true,
      payloadMatches: true, approvalStatus: 'dispatching',
    };
    expect(evaluateRyanAICommsAuthorization(replay).decision).toBe('ALLOW');
    expect(evaluateRyanAICommsAuthorization({
      ...replay, action: 'claim_dispatch',
    }).decision).toBe('DENY');
  });

  it('fails closed when owner authentication is absent', () => {
    expect(evaluateRyanAICommsAuthorization({
      action: 'request', ownerId: 'owner-test', ownerAuthenticated: false, destinationVerified: true,
    }).decision).toBe('DENY');
  });
});
