import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../lib/prisma.js';
import {
  approvePADelegation,
  createPADelegation,
  linkPACommsRun,
  rejectPADelegation,
} from './paDelegationService.js';

vi.mock('./queueNotifications.js', () => ({
  publishAgentTaskNotification: vi.fn(async () => true),
}));

const enabled = process.env.RUN_PA_DELEGATION_POSTGRES_INTEGRATION === 'true';
const integration = enabled ? describe : describe.skip;
const policyDecisions = [{
  capability: 'repository.inspect',
  decision: 'allow',
  ruleId: 'pa-postgres-integration-test',
}];

type Fixture = {
  ownerUserId: string;
  delegationId: string;
  parentRunId: string;
  childRunIds: string[];
};

const fixtures: Fixture[] = [];

async function createFixture(label: string): Promise<Fixture> {
  const ownerUserId = randomUUID();
  const delegationId = randomUUID();
  await prisma.user.create({
    data: {
      id: ownerUserId,
      email: `pa-${label}-${randomUUID()}@example.test`,
      name: 'PA PostgreSQL integration fixture',
    },
  });
  const created = await createPADelegation({
    ownerUserId,
    delegationId,
    objective: `Disposable PA concurrency fixture: ${label}`,
    capabilities: ['repository.inspect'],
  });
  const fixture: Fixture = {
    ownerUserId,
    delegationId,
    parentRunId: created.run.id,
    childRunIds: [],
  };
  fixtures.push(fixture);
  return fixture;
}

async function createCommsChild(fixture: Fixture): Promise<string> {
  const child = await prisma.agentRun.create({
    data: {
      userId: fixture.ownerUserId,
      objective: 'Internal Comms child fixture; no outbound delivery.',
      executionScope: { kind: 'internal_comms', outboundDispatchAllowed: false },
      status: 'queued',
      approvalStatus: 'not_required',
    },
    select: { id: true },
  });
  fixture.childRunIds.push(child.id);
  return child.id;
}

async function approveAndLink(fixture: Fixture, commsRunId: string) {
  return approvePADelegation(
    fixture.ownerUserId,
    fixture.delegationId,
    fixture.ownerUserId,
    policyDecisions,
    async () => {
      await linkPACommsRun(fixture.ownerUserId, fixture.delegationId, commsRunId);
      return { commsRunId, commsStatus: 'queued' };
    },
  );
}

async function readState(fixture: Fixture) {
  const [delegation, parent, approvalEvidence, approvalAudits, rejectionAudits] = await Promise.all([
    prisma.paDelegation.findUnique({ where: { id: fixture.delegationId } }),
    prisma.agentRun.findUnique({ where: { id: fixture.parentRunId } }),
    prisma.agentRunEvidence.count({
      where: { runId: fixture.parentRunId, eventType: 'pa.delegation.approved' },
    }),
    prisma.jarvisAuditEvent.count({
      where: { resourceId: fixture.delegationId, eventType: 'pa.delegation.approved' },
    }),
    prisma.jarvisAuditEvent.count({
      where: { resourceId: fixture.delegationId, eventType: 'pa.delegation.rejected' },
    }),
  ]);
  return { delegation, parent, approvalEvidence, approvalAudits, rejectionAudits };
}

integration('PA delegation service concurrency with disposable PostgreSQL', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) {
      await prisma.paDelegation.deleteMany({ where: { id: fixture.delegationId } });
      await prisma.jarvisAuditEvent.deleteMany({ where: { resourceId: fixture.delegationId } });
      await prisma.agentRun.deleteMany({
        where: { id: { in: [fixture.parentRunId, ...fixture.childRunIds] } },
      });
      await prisma.user.deleteMany({ where: { id: fixture.ownerUserId } });
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('serializes simultaneous owner approvals to one evidence event and one linked child', async () => {
    const fixture = await createFixture('double-approval');
    const commsRunId = await createCommsChild(fixture);

    const results = await Promise.all([
      approveAndLink(fixture, commsRunId),
      approveAndLink(fixture, commsRunId),
    ]);

    expect(results).toHaveLength(2);
    const state = await readState(fixture);
    expect(state.delegation).toMatchObject({ status: 'approved', commsRunId });
    expect(state.parent).toMatchObject({ status: 'queued', approvalStatus: 'approved' });
    expect(state.approvalEvidence).toBe(1);
    expect(state.approvalAudits).toBe(1);
    expect(await prisma.agentRun.count({ where: { id: commsRunId } })).toBe(1);
  });

  it('keeps the parent pending until the internal Comms child is durably linked', async () => {
    const fixture = await createFixture('pending-until-link');
    const commsRunId = await createCommsChild(fixture);
    let entered!: () => void;
    let release!: () => void;
    const callbackEntered = new Promise<void>((resolve) => { entered = resolve; });
    const callbackGate = new Promise<void>((resolve) => { release = resolve; });

    const approval = approvePADelegation(
      fixture.ownerUserId,
      fixture.delegationId,
      fixture.ownerUserId,
      policyDecisions,
      async () => {
        entered();
        await callbackGate;
        await linkPACommsRun(fixture.ownerUserId, fixture.delegationId, commsRunId);
        return { commsRunId, commsStatus: 'queued' };
      },
    );

    await callbackEntered;
    const beforeLink = await readState(fixture);
    expect(beforeLink.delegation?.status).toBe('approving');
    expect(beforeLink.delegation?.commsRunId).toBeNull();
    expect(beforeLink.parent).toMatchObject({ status: 'queued', approvalStatus: 'pending' });

    release();
    await approval;
    const afterLink = await readState(fixture);
    expect(afterLink.delegation).toMatchObject({ status: 'approved', commsRunId });
    expect(afterLink.parent).toMatchObject({ status: 'queued', approvalStatus: 'approved' });
  });

  it('recovers a failed handoff retry without duplicating approval evidence or audit', async () => {
    const fixture = await createFixture('handoff-retry');
    const commsRunId = await createCommsChild(fixture);

    await expect(approvePADelegation(
      fixture.ownerUserId,
      fixture.delegationId,
      fixture.ownerUserId,
      policyDecisions,
      async () => { throw new Error('synthetic Comms handoff interruption'); },
    )).rejects.toThrow('synthetic Comms handoff interruption');

    const interrupted = await readState(fixture);
    expect(interrupted.delegation?.status).toBe('approving');
    expect(interrupted.parent).toMatchObject({ status: 'queued', approvalStatus: 'pending' });
    expect(interrupted.approvalEvidence).toBe(1);
    expect(interrupted.approvalAudits).toBe(1);

    await approveAndLink(fixture, commsRunId);
    const recovered = await readState(fixture);
    expect(recovered.delegation).toMatchObject({ status: 'approved', commsRunId });
    expect(recovered.parent).toMatchObject({ status: 'queued', approvalStatus: 'approved' });
    expect(recovered.approvalEvidence).toBe(1);
    expect(recovered.approvalAudits).toBe(1);
  });

  it('refuses to replace an already-linked Comms child', async () => {
    const fixture = await createFixture('immutable-child-link');
    const firstChildId = await createCommsChild(fixture);
    const secondChildId = await createCommsChild(fixture);

    await approveAndLink(fixture, firstChildId);
    await expect(linkPACommsRun(
      fixture.ownerUserId,
      fixture.delegationId,
      secondChildId,
    )).rejects.toThrow('PA delegation already links a different Comms task');

    const state = await readState(fixture);
    expect(state.delegation).toMatchObject({ status: 'approved', commsRunId: firstChildId });
    expect(state.parent?.approvalStatus).toBe('approved');
  });

  it('allows exactly one winner when owner approval races owner rejection', async () => {
    const fixture = await createFixture('approval-rejection-race');
    const commsRunId = await createCommsChild(fixture);

    const outcomes = await Promise.allSettled([
      approveAndLink(fixture, commsRunId),
      rejectPADelegation(fixture.ownerUserId, fixture.delegationId, fixture.ownerUserId),
    ]);

    const state = await readState(fixture);
    expect(state.delegation?.status).toMatch(/^(approved|rejected)$/);
    expect(state.approvalAudits + state.rejectionAudits).toBe(1);

    if (state.delegation?.status === 'approved') {
      expect(state.parent).toMatchObject({ status: 'queued', approvalStatus: 'approved' });
      expect(state.delegation.commsRunId).toBe(commsRunId);
      expect(state.approvalEvidence).toBe(1);
      expect(state.approvalAudits).toBe(1);
      expect(state.rejectionAudits).toBe(0);
      expect(outcomes.some((outcome) => outcome.status === 'fulfilled' && outcome.value === true)).toBe(false);
    } else {
      expect(state.parent).toMatchObject({ status: 'cancelled', approvalStatus: 'rejected' });
      expect(state.delegation?.commsRunId).toBeNull();
      expect(state.approvalEvidence).toBe(0);
      expect(state.approvalAudits).toBe(0);
      expect(state.rejectionAudits).toBe(1);
      expect(outcomes.some((outcome) => outcome.status === 'fulfilled' && outcome.value === true)).toBe(true);
    }
  });
  it('rolls back the rejection claim when the parent AgentRun update fails', async () => {
    const fixture = await createFixture('rejection-rollback');
    const functionName = 'ryanai_test_fail_pa_delegation_rejection';
    const triggerName = 'ryanai_test_fail_pa_delegation_rejection';

    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION public.${functionName}()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.error = 'Rejected by the authenticated owner.' THEN
          RAISE EXCEPTION 'synthetic PA rejection update failure';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER ${triggerName}
      BEFORE UPDATE ON public.agent_runs
      FOR EACH ROW
      EXECUTE FUNCTION public.${functionName}()
    `);

    try {
      await expect(rejectPADelegation(
        fixture.ownerUserId,
        fixture.delegationId,
        fixture.ownerUserId,
      )).rejects.toThrow('synthetic PA rejection update failure');

      const state = await readState(fixture);
      expect(state.delegation?.status).toBe('pending_approval');
      expect(state.parent).toMatchObject({ status: 'queued', approvalStatus: 'pending' });
      expect(state.approvalEvidence).toBe(0);
      expect(state.approvalAudits).toBe(0);
      expect(state.rejectionAudits).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${triggerName} ON public.agent_runs`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS public.${functionName}()`);
    }
  });

});
