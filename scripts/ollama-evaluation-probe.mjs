import { mkdirSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { invokeConfiguredProvider } from '../src/agent/providerInvocation.ts';
import { isOllamaModelAvailable, resolveProviderRuntime } from '../src/agent/providerRegistry.ts';

const challenge = 'RYANAI_OLLAMA_EVALUATION_READY';
const evidenceKey = 'ollama-evaluation';
const model = process.env.OLLAMA_MODEL?.trim() || '';
const prisma = new PrismaClient();
const startedAt = Date.now();
let record;

try {
  if (process.env.NODE_ENV !== 'test') throw new Error('Ollama CI verification is restricted to the disposable test environment.');
  if (!process.env.OLLAMA_AUTH_TOKEN?.trim()) throw new Error('Ollama authentication token is not configured.');
  if (!process.env.OLLAMA_BASE_URL?.trim()) throw new Error('Remote Ollama endpoint is not configured.');
  const runtime = resolveProviderRuntime('ollama', model);
  const tagsUrl = new URL('/api/tags', runtime.endpoint);
  const tagsResponse = await fetch(tagsUrl, {
    headers: { authorization: 'Bearer ' + runtime.credential },
    signal: AbortSignal.timeout(15_000),
  });
  if (!tagsResponse.ok) throw new Error('Ollama model inventory request was rejected.');
  const tags = await tagsResponse.json();
  const models = Array.isArray(tags.models) ? tags.models.flatMap((entry) => typeof entry?.name === 'string' ? [entry.name] : []) : [];
  if (!isOllamaModelAvailable(model, models)) throw new Error('Configured Ollama model is not available on the selected endpoint.');
  const result = await invokeConfiguredProvider({ providerId: 'ollama', model, prompt: 'Reply with exactly this text and nothing else: ' + challenge }, AbortSignal.timeout(25_000));
  if (result.response.trim() !== challenge) throw new Error('Ollama returned an unexpected evaluation response.');
  record = { brain: evidenceKey, model, status: 'HEALTHY', latencyMs: Date.now() - startedAt, lastSuccessAt: new Date(), lastError: null };
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  const safe = /token|credential|unconfigured/i.test(message)
    ? 'Ollama authentication or endpoint configuration is incomplete.'
    : /model is not available/i.test(message)
      ? 'Configured Ollama model is not installed or unavailable.'
      : /timed out|abort/i.test(message)
        ? 'Ollama evaluation timed out.'
        : /rejected/i.test(message)
          ? 'Ollama endpoint rejected the authenticated request.'
          : 'Ollama authenticated inference evaluation failed.';
  record = { brain: evidenceKey, model: model || 'unconfigured', status: safe.includes('incomplete') ? 'UNCONFIGURED' : 'DEGRADED', latencyMs: Date.now() - startedAt, lastSuccessAt: null, lastError: safe };
}

try {
  await prisma.agentBrainHealth.upsert({ where: { brain: evidenceKey }, create: record, update: { ...record, checkedAt: new Date() } });
  const persisted = await prisma.agentBrainHealth.findUnique({ where: { brain: evidenceKey } });
  if (!persisted || persisted.brain !== evidenceKey || persisted.model !== record.model || persisted.status !== record.status || persisted.lastError !== record.lastError) {
    throw new Error('Persisted Ollama evaluation evidence did not match the probe result.');
  }
  const evidence = { provider: 'ollama', evidenceKey, model: persisted.model, status: persisted.status, modelAvailable: record.status === 'HEALTHY', responseValidated: record.status === 'HEALTHY', latencyMs: persisted.latencyMs, checkedAt: persisted.checkedAt.toISOString(), diagnostic: persisted.lastError, persistenceVerified: true, commitSha: process.env.GITHUB_SHA || null, workflowRunId: process.env.GITHUB_RUN_ID || null };
  mkdirSync('provider-evidence', { recursive: true });
  writeFileSync('provider-evidence/ollama-evaluation.json', JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(evidence));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['## Ollama authenticated evaluation evidence', '', '| Field | Result |', '|---|---|', ...Object.entries(evidence).map(([key, value]) => '| ' + key + ' | ' + String(value ?? 'None') + ' |'), ''].join('\n'));
  }
} finally {
  await prisma.$disconnect();
}
if (record.status !== 'HEALTHY') process.exitCode = 1;
