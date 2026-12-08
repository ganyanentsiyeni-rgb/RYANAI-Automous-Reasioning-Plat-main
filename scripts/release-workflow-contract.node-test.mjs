import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../.github/workflows/deploy-platforms.yml', import.meta.url), 'utf8');
const job = (name) => workflow.match(new RegExp('  ' + name + ':\n([\\s\\S]*?)(?=\n  [a-z_]+:|$)'))?.[1] ?? '';

test('production deployment requires the explicit PUSH DEPLOY dispatch and exact main SHA', () => {
  const dispatch = workflow.match(/workflow_dispatch:\n([\s\S]*?)(?=\npermissions:)/)?.[1] ?? '';
  assert.match(dispatch, /commit_sha:[\s\S]*?required: true[\s\S]*?type: string/);
  assert.match(dispatch, /push_deploy:[\s\S]*?required: true[\s\S]*?options:[\s\S]*?- NO[\s\S]*?- PUSH DEPLOY/);
  assert.match(workflow, /inputs\.push_deploy == 'PUSH DEPLOY'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /github\.sha == inputs\.commit_sha/);
  assert.doesNotMatch(dispatch, /approval_id:/);
  assert.doesNotMatch(workflow, /verify-release-approval\.mjs/);
});

test('exact-SHA gate is a mandatory ancestor of the manifest and Netlify deployment', () => {
  assert.match(job('ci_cd'), /inputs\.push_deploy == 'PUSH DEPLOY'/);
  assert.match(job('gate'), /needs: ci_cd/);
  assert.match(job('gate'), /inputs\.push_deploy == 'PUSH DEPLOY'/);
  assert.match(job('manifest'), /needs: gate/);
  assert.match(job('manifest'), /needs\.gate\.result == 'success'/);
  assert.match(workflow, /provider_order:\[\"netlify\"\]/);
  assert.doesNotMatch(workflow, /\n  render:/);
  assert.doesNotMatch(workflow, /\n  railway:/);
  assert.doesNotMatch(workflow, /\n  vercel:/);
  for (const provider of ['netlify']) {
    const block = job(provider);
    assert.match(block, /needs: manifest/, provider + ' must depend on the manifest job');
    assert.match(block, /needs\.manifest\.result == 'success'/, provider + ' must require a successful manifest');
  }
});
