import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const workflowPath = new URL('../../.github/workflows/pr-human-approval-gate.yml', import.meta.url);
const policyPath = new URL('../../docs/governance/MAIN_BRANCH_REVIEW_AND_CI_ENFORCEMENT.md', import.meta.url);
const workflowText = await readFile(workflowPath, 'utf8');
const workflow = parse(workflowText);
const policy = await readFile(policyPath, 'utf8');
const job = workflow.jobs?.['human-approval'];
const script = workflowText.slice(workflowText.indexOf('node --input-type=module'));

test('HumanGate merge workflow runs on main PR lifecycle and review changes', () => {
  assert.deepEqual(workflow.on?.pull_request_target?.branches, ['main']);
  assert.ok(workflow.on.pull_request_target.types.includes('opened'));
  assert.ok(workflow.on.pull_request_target.types.includes('synchronize'));
  assert.ok(workflow.on.pull_request_review.types.includes('submitted'));
  assert.ok(workflow.on.pull_request_review.types.includes('edited'));
  assert.ok(workflow.on.pull_request_review.types.includes('dismissed'));
});

test('HumanGate check is read-only and never checks out or executes PR code', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read', 'pull-requests': 'read' });
  assert.equal(job?.['runs-on'], 'ubuntu-latest');
  assert.match(workflowText, /Verify current-head human approval and resolved review threads/);
  assert.doesNotMatch(workflowText, /actions\/checkout|pull_request\.head\.ref|github\.head_ref/);
});

test('HumanGate binds an independent human approval to the exact current head SHA', () => {
  assert.match(script, /const currentHead = pull\.head\.sha/);
  assert.match(script, /review\.commit_id === currentHead && review\.state === 'APPROVED'/);
  assert.match(script, /review\.commit_id === currentHead && review\.state === 'CHANGES_REQUESTED'/);
  assert.match(script, /login\.toLowerCase\(\) === pull\.user\.login\.toLowerCase\(\)/);
  assert.match(script, /review\.user\?\.type === 'Bot'/);
  assert.match(script, /currentHeadApprovals\.length === 0/);
});

test('HumanGate blocks unresolved review threads and fails closed on query errors', () => {
  assert.match(script, /reviewThreads\(first: 100, after: \$after\)/);
  assert.match(script, /threads\.nodes\.filter\(thread => !thread\.isResolved\)/);
  assert.match(script, /if \(unresolved > 0\)/);
  assert.match(script, /Fail closed: review-thread query failed/);
  assert.match(script, /Fail closed: GitHub did not return review-thread data/);
});

test('governance documentation says repository ruleset enforcement is separately required', () => {
  assert.match(policy, /not an enforced merge gate until an administrator adds its check context to the `main-protection` ruleset/);
  assert.match(policy, /Keep bypass actors empty/);
  assert.match(policy, /HumanGate remains separate/);
});
