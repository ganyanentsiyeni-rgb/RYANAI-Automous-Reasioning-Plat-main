import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../.github/workflows/deploy-platforms.yml', import.meta.url), 'utf8');

test('approval is required only for an explicit Push Deploy run', () => {
  const approvalInput = workflow.match(/approval_id:\n([\s\S]*?)(?=\n\s{6}[a-z_]+:|\n\npermissions:)/)?.[1] ?? '';
  assert.match(approvalInput, /required: false/);
  assert.match(workflow, /inputs\.push_deploy == 'PUSH DEPLOY'/);
  assert.match(workflow, /node scripts\/verify-release-approval\.mjs "\$APPROVAL_ID"/);
});

test('approval and exact-SHA gate are mandatory ancestors of all provider jobs', () => {
  assert.match(workflow, /gate:\n[\s\S]*?needs: \[ci_cd, approval\]/);
  for (const provider of ['render', 'railway', 'vercel']) {
    const block = workflow.match(new RegExp('  ' + provider + ':\\n([\\s\\S]*?)(?=\\n  [a-z_]+:|$)'))?.[1] ?? '';
    assert.match(block, /needs: gate/, provider + ' must depend on the release gate');
    assert.match(block, /needs\.gate\.result == 'success'/, provider + ' must require successful gate');
  }
});
