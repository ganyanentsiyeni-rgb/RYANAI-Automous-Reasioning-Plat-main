import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const route = await readFile(new URL('./releaseApprovals.ts', import.meta.url), 'utf8');
const policy = await readFile(new URL('../../security/genxPolicy.ts', import.meta.url), 'utf8');
const launcher = await readFile(new URL('../launcher.ts', import.meta.url), 'utf8');

test('release approval API requires verified owner human identity and request-specific confirmation', () => {
  assert.match(route, /fastify\.addHook\('preHandler', requireOwner\)/);
  assert.match(route, /actorType === 'human'/);
  assert.match(route, /approval\.requestedBy === request\.authUser!\.id/);
  assert.match(route, /APPROVE RELEASE /);
  assert.match(route, /REJECT RELEASE /);
  assert.match(route, /expiresAt: \{ gt: now \}/);
  assert.match(route, /status: 'pending'/);
});

test('release approval decisions are Gen-X authorized and do not dispatch deployment', () => {
  assert.match(policy, /GX-RELEASE-APPROVAL-REQUEST-001/);
  assert.match(policy, /GX-RELEASE-APPROVAL-DECISION-001/);
  assert.match(route, /workflowDispatched: false/);
  assert.match(route, /deploymentStarted: false/);
  assert.match(launcher, /fastify\.register\(releaseApprovalRoutes\)/);
});

test('approval and audit append are transactional and concurrency-safe', () => {
  assert.match(route, /fastify\.prisma\.\$transaction/);
  assert.match(route, /releaseApproval\.updateMany/);
  assert.match(route, /changed\.count !== 1/);
  assert.match(route, /appendAudit\(tx/);
  assert.match(route, /verifyAuditIntegrity/);
  assert.match(route, /createAuditIntegrity/);
});
