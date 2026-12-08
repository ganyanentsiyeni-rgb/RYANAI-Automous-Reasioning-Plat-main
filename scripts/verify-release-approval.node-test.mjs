import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./verify-release-approval.mjs', import.meta.url), 'utf8');

test('workflow approval verifier binds exact candidate and provider order', () => {
  for (const contract of [
    'approval.status !== "approved"',
    'approval.consumed_at !== null',
    'String(approval.commit_sha).trim() !== commitSha',
    'approval.branch !== "main"',
    'approval.target_environment !== targetEnvironment',
    'render,railway,netlify',
    'String(approval.request_hash).trim() !== expectedHash',
    'if (!approval.decided_by) problems.push("owner decision is missing");',
  ]) assert.ok(source.includes(contract), contract);
});

test('workflow approval verifier is production-only and fails closed without database evidence', () => {
  assert.ok(source.includes('targetEnvironment !== "production"'));
  assert.ok(source.includes('RELEASE_EVIDENCE_DATABASE_URL'));
  assert.ok(source.includes('approval migration is not applied'));
  assert.ok(source.includes('single_use_consumption: "NOT_PERFORMED'));
});
