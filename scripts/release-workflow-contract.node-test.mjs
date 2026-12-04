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
  const job = (name) => workflow.match(new RegExp('  ' + name + ':\\n([\\s\\S]*?)(?=\\n  [a-z_]+:|$)'))?.[1] ?? '';
  // Providers consume the manifest job, which only runs after the gate succeeds,
  // so the gate is an ancestor of every provider job.
  assert.match(job('manifest'), /needs: gate/, 'manifest must depend on the release gate');
  assert.match(job('manifest'), /needs\.gate\.result == 'success'/, 'manifest must require a successful gate');
  for (const provider of ['render', 'railway', 'vercel']) {
    const block = job(provider);
    assert.match(block, /needs: manifest/, provider + ' must depend on the manifest job');
    assert.match(block, /needs\.manifest\.result == 'success'/, provider + ' must require a successful manifest');
  }
});
