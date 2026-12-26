import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const workflowPath = new URL('../../.github/workflows/pr-human-approval-gate.yml', import.meta.url);
const policyPath = new URL('../../docs/governance/MAIN_BRANCH_REVIEW_AND_CI_ENFORCEMENT.md', import.meta.url);
const evaluatorPath = new URL('./human-gate-review-check.mjs', import.meta.url);
const workflowText = await readFile(workflowPath, 'utf8');
// GitHub Actions uses the literal `on` mapping key; parse as YAML 1.2 so
// YAML 1.1 boolean-key coercion cannot turn it into `true`.
const workflow = parse(workflowText, { version: '1.2' });
const policy = await readFile(policyPath, 'utf8');
const evaluator = await readFile(evaluatorPath, 'utf8');
const job = workflow.jobs?.['human-approval'];

test('HumanGate merge workflow runs on main PR lifecycle and review changes', () => {
  assert.deepEqual(workflow.on?.pull_request?.branches, ['main']);
  assert.ok(workflow.on.pull_request.types.includes('opened'));
  assert.ok(workflow.on.pull_request.types.includes('synchronize'));
  assert.equal(workflow.on.pull_request_target, undefined);
  assert.ok(workflow.on.pull_request_review.types.includes('submitted'));
  assert.ok(workflow.on.pull_request_review.types.includes('edited'));
  assert.ok(workflow.on.pull_request_review.types.includes('dismissed'));
  assert.equal(workflow.on.pull_request, undefined);
});

test('HumanGate check is read-only and executes only trusted base-branch code', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read', 'pull-requests': 'read' });
  assert.equal(job?.['runs-on'], 'ubuntu-latest');
  assert.match(workflowText, /actions\/checkout@11bd71901bbe5b1630ceea73d27597364c9af683/);
  assert.match(workflowText, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(workflowText, /persist-credentials: false/);
  assert.match(workflowText, /node --test scripts\/ci\/human-gate-review-check\.test\.mjs/);
  assert.match(workflowText, /node scripts\/ci\/human-gate-review-check\.mjs/);
  assert.doesNotMatch(workflowText, /pull_request\.head\.ref|github\.head_ref/);
});

test('HumanGate counts only a latest non-author human approval on the exact live head', () => {
  assert.match(evaluator, /review\.user\?\.type !== 'User'/);
  assert.match(evaluator, /login\.toLowerCase\(\) === authorLogin\.toLowerCase\(\)/);
  assert.match(evaluator, /review\.commit_id/);
  assert.match(evaluator, /submitted_at/);
  assert.match(evaluator, /state === 'CHANGES_REQUESTED'/);
  assert.match(evaluator, /state === 'APPROVED'/);
  assert.match(evaluator, /eventSha\.toLowerCase\(\) !== currentSha\.toLowerCase\(\)/);
  assert.match(evaluator, /currentPull\.head\?\.repo\?\.full_name !== CANONICAL_REPOSITORY/);
});

test('HumanGate blocks unresolved threads, API failures, and head changes during evaluation', () => {
  assert.match(evaluator, /reviewThreads\(first: 100, after: \$after\)/);
  assert.match(evaluator, /thread\?\.isResolved !== true/);
  assert.match(evaluator, /if \(unresolved\)/);
  assert.match(evaluator, /payload\?\.errors\?\.length/);
  assert.match(evaluator, /PR head changed while HumanGate evidence was being evaluated/);
  assert.match(evaluator, /pagination exceeded the safety limit/);
});

test('governance documentation says repository ruleset enforcement is separately required', () => {
  assert.match(policy, /not an enforced merge gate until an administrator adds its check context to the `main-protection` ruleset/);
  assert.match(policy, /Keep bypass actors empty/);
  assert.match(policy, /HumanGate remains separate/);
});
