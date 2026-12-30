import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaClient as AudiobookPrismaClient } from '../src/generated/audiobook-prisma/index.js';
import { MongoClient } from 'mongodb';

const required = ['DATABASE_URL', 'AUDIOBOOK_DATABASE_URL', 'MONGODB_URI'];
for (const name of required) {
  if (!process.env[name]) throw new Error(name + ' is required for the disposable three-store integration test.');
}

const primary = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const audiobook = new AudiobookPrismaClient({ datasources: { db: { url: process.env.AUDIOBOOK_DATABASE_URL } } });
const documents = new MongoClient(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000,
  maxPoolSize: 3,
});
const userId = randomUUID();
const runId = randomUUID();
const email = 'agent-run-three-store-' + runId + '@integration.invalid';
const collection = documents.db('ryanai').collection('agent_run_integration_fixtures');
const { probeAgentRunDatabaseStores } = await import('../dist/server/agent/agentRunDatabaseStores.js');
let createdUser = false;
let createdIdentity = false;
let createdProject = false;
let createdDocument = false;

try {
  await Promise.all([primary.$connect(), audiobook.$connect(), documents.connect()]);

  // Exercise the same parallel read-only probe used at the AgentRun worker boundary.
  const workerStoreProbes = await probeAgentRunDatabaseStores({ primary, audiobook, documents });
  const observedStores = workerStoreProbes.map((probe) => probe.store).sort();
  if (JSON.stringify(observedStores) !== JSON.stringify(['mongodb', 'neon', 'supabase'])) {
    throw new Error('AgentRun worker database probe did not verify all three injected stores.');
  }
  if (workerStoreProbes.some((probe) => probe.status !== 'connected'
    || !Number.isFinite(probe.latencyMs) || probe.latencyMs < 0 || probe.errorCode !== null)) {
    throw new Error('AgentRun worker database probe did not verify every store with a valid latency measurement.');
  }

  // A terminal fixture is deliberately not eligible for queue claiming.
  await primary.user.create({ data: { id: userId, email, name: 'RyanAI disposable integration fixture' } });
  createdUser = true;
  await primary.agentRun.create({
    data: {
      id: runId,
      userId,
      objective: 'Disposable CI verification of authorized AgentRun store access.',
      status: 'completed',
      approvalStatus: 'approved',
      approvedBy: userId,
      approvedAt: new Date(),
      planHash: createHash('sha256').update(runId).digest('hex'),
      result: { integrationFixture: true, stores: ['supabase', 'neon', 'mongodb'] },
      completedAt: new Date(),
    },
  });
  await primary.agentRunEvidence.create({
    data: {
      runId,
      sequence: 1,
      eventType: 'integration.three_store_fixture_created',
      actorId: userId,
      payload: { ownerId: userId, fixture: true },
      hash: createHash('sha256').update('agent-run-fixture:' + runId).digest('hex'),
    },
  });

  await audiobook.supabaseIdentity.create({ data: { id: userId } });
  createdIdentity = true;
  await audiobook.audiobookProject.create({
    data: { id: runId, userId, title: 'RyanAI disposable AgentRun fixture', language: 'en-ZA' },
  });
  createdProject = true;

  await collection.insertOne({
    _id: runId,
    ownerId: userId,
    agentRunId: runId,
    fixture: true,
    createdAt: new Date(),
  });
  createdDocument = true;

  const [storedRun, storedEvidence, storedProject, storedDocument] = await Promise.all([
    primary.agentRun.findUnique({ where: { id: runId }, select: { id: true, userId: true, status: true, approvalStatus: true } }),
    primary.agentRunEvidence.findUnique({ where: { hash: createHash('sha256').update('agent-run-fixture:' + runId).digest('hex') }, select: { runId: true, actorId: true } }),
    audiobook.audiobookProject.findUnique({ where: { id: runId }, select: { id: true, userId: true } }),
    collection.findOne({ _id: runId }),
  ]);

  if (!storedRun || storedRun.userId !== userId || storedRun.status !== 'completed' || storedRun.approvalStatus !== 'approved') {
    throw new Error('Supabase AgentRun owner/state read-back failed.');
  }
  if (!storedEvidence || storedEvidence.runId !== runId || storedEvidence.actorId !== userId) {
    throw new Error('Supabase AgentRun evidence read-back failed.');
  }
  if (!storedProject || storedProject.userId !== userId) {
    throw new Error('Neon audiobook project owner read-back failed.');
  }
  if (!storedDocument || storedDocument.ownerId !== userId || storedDocument.agentRunId !== runId) {
    throw new Error('MongoDB document owner/run read-back failed.');
  }

  console.log(JSON.stringify({
    status: 'passed',
    fixture: 'terminal-non-claimable',
    workerProbe: {
      execution: 'parallel_read_only_round_trip',
      stores: workerStoreProbes,
    },
    stores: {
      supabase: { agentRun: 'create+read', evidence: 'create+read', ownerBound: true },
      neon: { audiobookProject: 'create+read', identityAnchor: 'create', ownerBound: true },
      mongodb: { document: 'insert+read', ownerBound: true },
    },
  }));
} finally {
  // Clean up in reverse dependency order, including partially-created fixtures.
  if (createdDocument) await collection.deleteOne({ _id: runId }).catch(() => undefined);
  if (createdProject) await audiobook.audiobookProject.deleteMany({ where: { id: runId } }).catch(() => undefined);
  if (createdIdentity) await audiobook.supabaseIdentity.deleteMany({ where: { id: userId } }).catch(() => undefined);
  if (createdUser) {
    await primary.agentRun.deleteMany({ where: { id: runId } }).catch(() => undefined);
    await primary.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
  }
  await Promise.allSettled([primary.$disconnect(), audiobook.$disconnect(), documents.close()]);
}
