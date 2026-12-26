import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertCanonicalMcpTool } from '../../mcp/canonicalToolRegistry.js';
import {
  hasValidMcpServiceToken,
  issueMcpDelegationToken,
  verifyMcpDelegationToken,
} from './mcpDelegation.js';

const secret = 'test-only-delegation-signing-secret-32';
const scopes = ['tool_registry', 'platform_health'] as const;

function signedClaims(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
  return input + '.' + createHmac('sha256', secret).update(input).digest('base64url');
}

describe('MCP delegation and canonical registry alignment', () => {
  it('maps every delegated scope to a canonical MCP tool and capability', () => {
    const expected = {
      tool_registry: ['tool_registry', 'mcp.registry.read'],
      repository_status: ['repository_status', 'repository.status.read'],
      platform_health: ['platform_health', 'platform.health.read'],
      ryanai_stack_manifest: ['ryanai_stack_manifest', 'platform.stack.read'],
      reasoning_request: ['reasoning_route', 'reasoning.request'],
      openai_web_search: ['openai_web_search', 'reasoning.openai.web_search'],
    } as const;

    for (const [toolName, capability] of Object.values(expected)) {
      const tool = assertCanonicalMcpTool(toolName);
      expect(tool.capability).toBe(capability);
      expect(tool.audit).toBe('required');
    }
    expect(Object.keys(expected)).toEqual(expect.arrayContaining([
      'tool_registry', 'repository_status', 'platform_health',
      'ryanai_stack_manifest', 'reasoning_request', 'openai_web_search',
    ]));
  });
});

describe('API-issued MCP delegated identity', () => {
  it('issues a short-lived audience-bound identity with only requested scopes', () => {
    const issued = issueMcpDelegationToken({ subject: 'supabase-user-123', role: 'user', actorType: 'human', scopes, secret, nowSeconds: 1_800_000_000, ttlSeconds: 60 });
    const verified = verifyMcpDelegationToken(issued.token, secret, 1_800_000_030);
    expect(verified).toMatchObject({ iss: 'ryanai-api', aud: 'ryanai-mcp', sub: 'supabase-user-123', role: 'user', actorType: 'human', scope: scopes, iat: 1_800_000_000, exp: 1_800_000_060 });
    expect(issued.expiresAt).toBe(1_800_000_060);
  });
  it('rejects expired tokens and signatures from another service secret', () => {
    const issued = issueMcpDelegationToken({ subject: 'supabase-user-123', role: 'admin', actorType: 'human', scopes, secret, nowSeconds: 100 });
    expect(() => verifyMcpDelegationToken(issued.token, secret, 161)).toThrow(/expired/);
    expect(() => verifyMcpDelegationToken(issued.token, 'another-test-secret-with-32-bytes', 101)).toThrow(/signature/);
  });
  it('issues a bounded reasoning scope separately from read-only diagnostic scopes', () => {
    const issued = issueMcpDelegationToken({ subject: 'verified-user', role: 'user', actorType: 'human', scopes: ['reasoning_request'], secret, nowSeconds: 1_800_000_000 });
    expect(verifyMcpDelegationToken(issued.token, secret, 1_800_000_001).scope).toEqual(['reasoning_request']);
  });
  it('rejects unknown scopes and excessive token lifetimes', () => {
    expect(() => issueMcpDelegationToken({ subject: 'user', role: 'user', actorType: 'human', scopes: ['shell'], secret })).toThrow(/not allowlisted/);
    expect(() => issueMcpDelegationToken({ subject: 'user', role: 'user', actorType: 'human', scopes, secret, ttlSeconds: 300 })).toThrow(/between 1 and 120/);
  });
  it('rejects duplicate scopes in a correctly signed delegated token', () => {
    const issued = issueMcpDelegationToken({ subject: 'verified-user', role: 'user', actorType: 'human', scopes, secret, nowSeconds: 1_800_000_000 });
    const claims = { ...issued.claims, scope: ['reasoning_request', 'reasoning_request'] };
    expect(() => verifyMcpDelegationToken(signedClaims(claims), secret, 1_800_000_001)).toThrow(/invalid or expired/);
  });

  it('rejects blank subjects and oversized token identifiers in signed claims', () => {
    const issued = issueMcpDelegationToken({ subject: 'verified-user', role: 'user', actorType: 'human', scopes, secret, nowSeconds: 1_800_000_000 });
    expect(() => verifyMcpDelegationToken(signedClaims({ ...issued.claims, sub: '   ' }), secret, 1_800_000_001)).toThrow(/invalid or expired/);
    expect(() => verifyMcpDelegationToken(signedClaims({ ...issued.claims, jti: 'x'.repeat(201) }), secret, 1_800_000_001)).toThrow(/invalid or expired/);
  });

  it('compares service credentials without timing-sensitive string equality', () => {
    expect(hasValidMcpServiceToken('service-token-value-123456789012', 'service-token-value-123456789012')).toBe(true);
    expect(hasValidMcpServiceToken('wrong-service-token-value-123456789', 'service-token-value-123456789012')).toBe(false);
    expect(hasValidMcpServiceToken(undefined, 'service-token-value-123456789012')).toBe(false);
  });
});
