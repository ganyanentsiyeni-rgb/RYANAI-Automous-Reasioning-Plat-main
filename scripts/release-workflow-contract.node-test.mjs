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
  assert.match(workflow, /\n  netlify:/);
  for (const provider of ['netlify']) {
    const block = job(provider);
    assert.match(block, /needs: manifest/, provider + ' must depend on the manifest job');
    assert.match(block, /needs\.manifest\.result == 'success'/, provider + ' must require a successful manifest');
  }
});

const frontendGate = await readFile(new URL('../.github/workflows/frontend-gate.yml', import.meta.url), 'utf8');
const ciWorkflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');

test('frontend verification builds pass the same-origin /api path, not a cross-origin placeholder', () => {
  for (const [name, text] of [['frontend-gate.yml', frontendGate], ['ci.yml', ciWorkflow]]) {
    assert.doesNotMatch(text, /VITE_API_BASE_URL: https:\/\/api\.ryanai\.invalid/, name + ' must not pass a cross-origin API URL');
    assert.match(text, /VITE_API_BASE_URL: \/api$/m, name + ' must pass the same-origin /api path');
  }
});

test('Netlify sync maps and synchronizes the server Supabase key and the FCM runtime settings', () => {
  const syncStep = workflow.match(/- name: Validate and synchronize Netlify production runtime configuration[\s\S]*?(?=\n      - name:)/)?.[0] ?? '';
  assert.ok(syncStep, 'the Netlify runtime synchronization step must exist');
  const lineWith = (needle) => syncStep.split('\n').find((line) => line.includes(needle)) ?? '';
  const requiredLoop = lineWith('for key in NETLIFY_AUTH_TOKEN');
  const optionalLoop = lineWith('for key in REDIS_URL SUPABASE_SECRET_KEY');
  assert.ok(requiredLoop && optionalLoop, 'the required and optional synchronization loops must exist');
  assert.doesNotMatch(syncStep, /AUDIOBOOK_DATABASE_URL_UNPOOLED/, 'the direct audiobook migration URL must never enter Netlify runtime synchronization');
  assert.match(syncStep, /^\s+SUPABASE_PUBLISHABLE_KEY: \$\{\{ secrets\.SUPABASE_PUBLISHABLE_KEY/m, 'SUPABASE_PUBLISHABLE_KEY must be mapped from GitHub configuration');
  assert.match(requiredLoop, /\bSUPABASE_PUBLISHABLE_KEY\b/, 'SUPABASE_PUBLISHABLE_KEY must be verified as a required Netlify runtime value');
  assert.match(lineWith('for key in DATABASE_URL SUPABASE_URL'), /\bSUPABASE_PUBLISHABLE_KEY\b/, 'SUPABASE_PUBLISHABLE_KEY must be written to Netlify Functions scope, not only checked');
  for (const key of ['PHONELINK_FCM_ENABLED', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY']) {
    assert.match(syncStep, new RegExp('^\\s+' + key + ': \\$\\{\\{', 'm'), key + ' must be mapped from GitHub configuration');
    assert.match(optionalLoop, new RegExp('\\b' + key + '\\b'), key + ' must be synchronized to Netlify Functions scope');
  }
});
