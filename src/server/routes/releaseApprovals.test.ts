import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';

const routeSource = await readFile(new URL('./releaseApprovals.ts', import.meta.url), 'utf8');
const launcherSource = await readFile(new URL('../launcher.ts', import.meta.url), 'utf8');

describe('release approval API safety contract', () => {
  it('requires verified owner human identity and request-specific confirmation', () => {
    expect(routeSource).toContain("fastify.addHook('preHandler', requireOwner)");
    expect(routeSource).toContain("actorType === 'human'");
    expect(routeSource).toContain('approval.requestedBy === request.authUser!.id');
    expect(routeSource).toContain('APPROVE RELEASE ');
    expect(routeSource).toContain('REJECT RELEASE ');
    expect(routeSource).toContain('expiresAt: { gt: now }');
  });

  it('allows only explicitly scoped Gen-X owner request and decision records', () => {
    expect(evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: 'human-owner',
      toolName: 'ryanai_provider_release_approval', action: 'CREATE',
      target: 'release-approval-request:11111111-1111-4111-8111-111111111111',
      environment: 'production', actorType: 'human', ownerAuthorized: true,
    })).toMatchObject({ decision: 'ALLOW', ruleId: 'GX-RELEASE-APPROVAL-REQUEST-001' });

    expect(evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: 'agent',
      toolName: 'ryanai_provider_release_approval', action: 'CREATE',
      target: 'release-approval-request:11111111-1111-4111-8111-111111111111',
      environment: 'production', actorType: 'agent', ownerAuthorized: true,
    }).decision).not.toBe('ALLOW');

    expect(evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: 'human-owner',
      toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
      target: 'release-approval-decision:11111111-1111-4111-8111-111111111111',
      environment: 'production', actorType: 'human', ownerAuthorized: true, ownerConfirmed: true,
    })).toMatchObject({ decision: 'ALLOW', ruleId: 'GX-RELEASE-APPROVAL-DECISION-001' });

    expect(evaluateGenXSecurityEvent({
      agentId: 'ryanai-release-control-plane', principal: 'human-owner',
      toolName: 'ryanai_provider_release_approval', action: 'UPDATE',
      target: 'release-approval-decision:11111111-1111-4111-8111-111111111111',
      environment: 'production', actorType: 'human', ownerAuthorized: true, ownerConfirmed: false,
    }).decision).not.toBe('ALLOW');
  });

  it('validates exact release approval route schemas and rate limits', () => {
    const shaPattern = '^[0-9a-fA-F]{40}
    expect(routeSource).toContain('fastify.prisma.$transaction');
    expect(routeSource).toContain('releaseApproval.updateMany');
    expect(routeSource).toContain('changed.count !== 1');
    expect(routeSource).toContain('appendAudit(tx');
    expect(routeSource).toContain('verifyAuditIntegrity');
    expect(routeSource).toContain('createAuditIntegrity');
    expect(routeSource).toContain('workflowDispatched: false');
    expect(routeSource).toContain('deploymentStarted: false');
    expect(launcherSource).toContain('fastify.register(releaseApprovalRoutes)');
  });
});
;
    const approvalIdPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}
    expect(routeSource).toContain('fastify.prisma.$transaction');
    expect(routeSource).toContain('releaseApproval.updateMany');
    expect(routeSource).toContain('changed.count !== 1');
    expect(routeSource).toContain('appendAudit(tx');
    expect(routeSource).toContain('verifyAuditIntegrity');
    expect(routeSource).toContain('createAuditIntegrity');
    expect(routeSource).toContain('workflowDispatched: false');
    expect(routeSource).toContain('deploymentStarted: false');
    expect(launcherSource).toContain('fastify.register(releaseApprovalRoutes)');
  });
});
;

    expect(routeSource).toContain("pattern: '" + shaPattern + "'");
    expect(routeSource).toContain("pattern: '" + approvalIdPattern + "'");
    expect(routeSource.match(/rateLimit: \{ max: 5, timeWindow: '15 minutes' \}/g)).toHaveLength(2);
    expect(routeSource.match(/schema: \{/g)).toHaveLength(2);

    const isValidSha = new RegExp(shaPattern);
    expect(isValidSha.test('a'.repeat(40))).toBe(true);
    expect(isValidSha.test('a'.repeat(40) + 'x')).toBe(false);
    expect(isValidSha.test('x' + 'a'.repeat(40))).toBe(false);

    const isValidApprovalId = new RegExp(approvalIdPattern);
    expect(isValidApprovalId.test('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isValidApprovalId.test('11111111-1111-0111-8111-111111111111')).toBe(false);
    expect(isValidApprovalId.test('11111111-1111-4111-7111-111111111111')).toBe(false);
    expect(isValidApprovalId.test('11111111-1111-4111-8111-111111111111-extra')).toBe(false);
  });

  it('records decisions transactionally and never dispatches deployment', () => {
    expect(routeSource).toContain('fastify.prisma.$transaction');
    expect(routeSource).toContain('releaseApproval.updateMany');
    expect(routeSource).toContain('changed.count !== 1');
    expect(routeSource).toContain('appendAudit(tx');
    expect(routeSource).toContain('verifyAuditIntegrity');
    expect(routeSource).toContain('createAuditIntegrity');
    expect(routeSource).toContain('workflowDispatched: false');
    expect(routeSource).toContain('deploymentStarted: false');
    expect(launcherSource).toContain('fastify.register(releaseApprovalRoutes)');
  });
});
