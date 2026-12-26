import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { assertCanonicalMcpTool } from '../../mcp/canonicalToolRegistry.js';

export const MCP_READ_ONLY_SCOPES = [
  'tool_registry',
  'repository_status',
  'platform_health',
  'ryanai_stack_manifest',
  'database_health',
] as const;

export const MCP_DELEGATED_SCOPES = [...MCP_READ_ONLY_SCOPES, 'reasoning_request', 'openai_web_search'] as const;

const MCP_SCOPE_TO_CANONICAL_TOOL: Record<McpDelegatedScope, string> = {
  tool_registry: 'tool_registry',
  repository_status: 'repository_status',
  platform_health: 'platform_health',
  ryanai_stack_manifest: 'ryanai_stack_manifest',
  database_health: 'database_health',
  reasoning_request: 'reasoning_route',
  openai_web_search: 'openai_web_search',
};

const MCP_SCOPE_TO_CAPABILITY: Record<McpDelegatedScope, string> = {
  tool_registry: 'mcp.registry.read',
  repository_status: 'repository.status.read',
  platform_health: 'platform.health.read',
  ryanai_stack_manifest: 'platform.stack.read',
  database_health: 'database.health.read',
  reasoning_request: 'reasoning.request',
  openai_web_search: 'reasoning.openai.web_search',
};

// The delegation contract is intentionally checked against the canonical MCP
// registry at module load. A new/renamed scope cannot silently become an
// executable capability without first updating the canonical registry.
for (const scope of MCP_DELEGATED_SCOPES) {
  const tool = assertCanonicalMcpTool(MCP_SCOPE_TO_CANONICAL_TOOL[scope]);
  if (tool.capability !== MCP_SCOPE_TO_CAPABILITY[scope]) {
    throw new Error(`[mcp-delegation] Canonical registry capability mismatch for ${scope}.`);
  }
}
export type McpReadOnlyScope = (typeof MCP_READ_ONLY_SCOPES)[number];
export type McpDelegatedScope = (typeof MCP_DELEGATED_SCOPES)[number];
export type DelegatedRole = 'user' | 'admin';
export type DelegatedActorType = 'human' | 'agent' | 'service';

interface DelegationClaims {
  iss: 'ryanai-api';
  aud: 'ryanai-mcp';
  sub: string;
  role: DelegatedRole;
  actorType: DelegatedActorType;
  scope: McpDelegatedScope[];
  iat: number;
  exp: number;
  jti: string;
}

const MAX_TTL_SECONDS = 120;
const DEFAULT_TTL_SECONDS = 60;

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signature(input: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(input).digest();
}

export function hasValidMcpServiceToken(
  suppliedToken: unknown,
  expectedToken: string,
): boolean {
  if (typeof suppliedToken !== 'string' || expectedToken.length < 32) return false;
  const supplied = Buffer.from(suppliedToken);
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function issueMcpDelegationToken(input: {
  subject: string;
  role: DelegatedRole;
  actorType: DelegatedActorType;
  scopes: readonly string[];
  secret: string;
  nowSeconds?: number;
  ttlSeconds?: number;
}): { token: string; expiresAt: number; claims: DelegationClaims } {
  const subject = input.subject.trim();
  if (!subject) throw new Error('A verified subject is required.');
  if (input.secret.length < 32) throw new Error('MCP delegation signing secret is not configured.');
  if (!['user', 'admin'].includes(input.role)) throw new Error('Unsupported delegated role.');
  if (!Array.isArray(input.scopes) || input.scopes.length < 1 || input.scopes.length > MCP_DELEGATED_SCOPES.length) {
    throw new Error('One or more allowlisted MCP scopes are required.');
  }

  const scopes = [...new Set(input.scopes)];
  if (scopes.length !== input.scopes.length || scopes.some((scope) => !MCP_DELEGATED_SCOPES.includes(scope as McpDelegatedScope))) {
    throw new Error('Requested MCP scope is not allowlisted.');
  }

  const ttlSeconds = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new Error('MCP delegation lifetime must be between 1 and 120 seconds.');
  }

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const claims: DelegationClaims = {
    iss: 'ryanai-api',
    aud: 'ryanai-mcp',
    sub: subject,
    role: input.role,
    actorType: input.actorType,
    scope: scopes as McpDelegatedScope[],
    iat: now,
    exp: now + ttlSeconds,
    jti: randomUUID(),
  };
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode(claims);
  const signingInput = header + '.' + payload;
  const token = signingInput + '.' + signature(signingInput, input.secret).toString('base64url');
  return { token, expiresAt: claims.exp, claims };
}

/** Shared verification contract for the MCP service; no database lookup or side effect. */
export function verifyMcpDelegationToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): DelegationClaims {
  if (secret.length < 32) throw new Error('MCP delegation verification is not configured.');
  if (typeof token !== 'string' || token.length > 8_192) throw new Error('Invalid delegated identity token.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid delegated identity token.');
  const signingInput = parts[0] + '.' + parts[1];
  const expected = signature(signingInput, secret);
  let supplied: Buffer;
  try {
    supplied = Buffer.from(parts[2], 'base64url');
  } catch {
    throw new Error('Invalid delegated identity signature.');
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error('Invalid delegated identity signature.');
  }

  let header: unknown;
  let claims: unknown;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid delegated identity token payload.');
  }
  if (!header || typeof header !== 'object' || (header as { alg?: string }).alg !== 'HS256' || (header as { typ?: string }).typ !== 'JWT') {
    throw new Error('Unsupported delegated identity token header.');
  }
  if (!claims || typeof claims !== 'object') throw new Error('Invalid delegated identity claims.');
  const value = claims as Partial<DelegationClaims>;
  if (
    value.iss !== 'ryanai-api' || value.aud !== 'ryanai-mcp' ||
    typeof value.sub !== 'string' || !value.sub.trim() ||
    !['user', 'admin'].includes(value.role ?? '') ||
    !['human', 'agent', 'service'].includes(value.actorType ?? '') ||
    !Array.isArray(value.scope) || value.scope.length < 1 ||
    value.scope.length > MCP_DELEGATED_SCOPES.length ||
    new Set(value.scope).size !== value.scope.length ||
    value.scope.some((scope) => !MCP_DELEGATED_SCOPES.includes(scope)) ||
    !Number.isInteger(value.iat) || !Number.isInteger(value.exp) ||
    typeof value.jti !== 'string' || !value.jti.trim() || value.jti.length > 200 ||
    (value.exp as number) <= nowSeconds ||
    (value.iat as number) > nowSeconds + 5 ||
    (value.exp as number) - (value.iat as number) > MAX_TTL_SECONDS
  ) {
    throw new Error('Delegated identity claims are invalid or expired.');
  }
  return value as DelegationClaims;
}
