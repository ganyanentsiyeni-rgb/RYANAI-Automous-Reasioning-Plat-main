import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const workflowPath = new URL('../../.github/workflows/ryanai-sha-ci-ledger.yml', import.meta.url);
const workflow = fs.readFileSync(workflowPath, 'utf8');

test('SHA ledger runs on PR lifecycle, main pushes and manual dispatch', () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /pull_request:[\s\S]*types:.*closed/);
  assert.match(workflow, /push:[\s\S]*branches: \[main\]/);
});

test('SHA lineage inventories base, merge-base, PR commits, synthetic merge and final merge', () => {
  for (const marker of [
    '.base.sha',
    '.head.sha',
    '.merge_commit_sha',
    '.merge_base_commit.sha',
    'refs/pull/$pr/merge',
    'pulls/$pr/commits?per_page=100',
    'commits/$sha',
    '.parents[]?.sha',
  ]) {
    assert.ok(workflow.includes(marker), `Missing lineage source: ${marker}`);
  }
});

test('CI evidence collection paginates all three evidence families and enumerates attempts', () => {
  assert.match(workflow, /actions\/runs\?head_sha=\$sha&per_page=100/);
  assert.match(workflow, /actions\/runs\/\$run_id\/attempts\/\$attempt/);
  assert.match(workflow, /commits\/\$sha\/statuses\?per_page=100/);
  assert.match(workflow, /commits\/\$sha\/check-runs\?per_page=100&filter=all/);
});

test('ledger reports separate evidence totals and preserves an artifact', () => {
  assert.ok(workflow.includes('evidence/summary.json'));
  assert.ok(workflow.includes('evidence/ci-ledger.jsonl'));
  assert.ok(workflow.includes('evidence/ci-ledger.md'));
  assert.ok(workflow.includes('retention-days: 90'));
  assert.ok(workflow.includes('Workflow runs, commit statuses, and check runs'));
});
