import { mkdirSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { invokeConfiguredProvider } from '../src/agent/providerInvocation.ts';
import { resolveProviderRuntime } from '../src/agent/providerRegistry.ts';

const challenge = 'RYANAI_GIGACHAT_EVALUATION_READY';
const brain = 'gigachat-evaluation';
const model = process.env.GIGACHAT_MODEL?.trim() || 'GigaChat';
const prisma = new PrismaClient();
const startedAt = Date.now();
let record;

try {
  if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging' ||
      process.env.GIGACHAT_EVAL_APPROVED !== 'true') {
    throw new Error('GigaChat evaluation policy blocks this environment.');
  }
  resolveProviderRuntime('gigachat', model);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Evaluation timed out.')), 25_000);
  try {
    const result = await invokeConfiguredProvider({ providerId: 'gigachat', model, prompt: 'Reply with exactly this text and nothing else: ' + challenge }, controller.signal);
    if (result.response.trim() !== challenge) throw new Error('GigaChat returned an unexpected evaluation response.');
    record = { brain, model, status: 'HEALTHY', latencyMs: Date.now() - startedAt, lastSuccessAt: new Date(), lastError: null };
  } finally {
    clearTimeout(timeout);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  const safe = /unconfigured|credential/i.test(message)
    ? 'GigaChat evaluation credential or model configuration is incomplete.'
    : /401|403|authorization|rejected/i.test(message)
      ? 'GigaChat authentication was rejected.'
      : /timed out|abort/i.test(message)
        ? 'GigaChat evaluation timed out.'
        : /policy blocks/i.test(message)
          ? 'GigaChat evaluation policy blocked this environment.'
          : 'GigaChat authenticated inference evaluation failed.';
  record = { brain, model, status: safe.includes('incomplete') ? 'UNCONFIGURED' : 'DEGRADED', latencyMs: Date.now() - startedAt, lastSuccessAt: null, lastError: safe };
}

try {
  await prisma.agentBrainHealth.upsert({ where: { brain }, create: record, update: { ...record, checkedAt: new Date() } });
  const persisted = await prisma.agentBrainHealth.findUnique({ where: { brain } });
  if (!persisted || persisted.brain !== brain || persisted.model !== model || persisted.status !== record.status || persisted.lastError !== record.lastError) {
    throw new Error('Persisted GigaChat evaluation evidence did not match the probe result.');
  }
  const evidence = { provider: 'gigachat', evidenceKey: brain, model, status: persisted.status, responseValidated: persisted.status === 'HEALTHY', latencyMs: persisted.latencyMs, checkedAt: persisted.checkedAt.toISOString(), diagnostic: persisted.lastError, persistenceVerified: true, commitSha: process.env.GITHUB_SHA || null, workflowRunId: process.env.GITHUB_RUN_ID || null };
  mkdirSync('provider-evidence', { recursive: true });
  writeFileSync('provider-evidence/gigachat-evaluation.json', JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(evidence));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['## GigaChat evaluation evidence', '', '| Field | Result |', '|---|---|', ...Object.entries(evidence).map(([key, value]) => '| ' + key + ' | ' + String(value ?? 'None') + ' |'), ''].join('\n'));
  }
} finally {
  await prisma.$disconnect();
}
if (record.status !== 'HEALTHY') process.exitCode = 1;
