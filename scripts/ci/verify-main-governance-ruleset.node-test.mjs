import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMainRuleset } from './verify-main-governance-ruleset.mjs';

const required = ['Build web', 'Build api'];
const base = () => ({
  id: 27357206,
  name: 'main-protection',
  target: 'branch',
  enforcement: 'active',
  conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
  bypass_actors: [],
  current_user_can_bypass: 'never',
  rules: [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'required_linear_history' },
    { type: 'pull_request', parameters: {
      required_approving_review_count: 1,
      dismiss_stale_reviews_on_push: true,
      required_review_thread_resolution: true,
      require_last_push_approval: true
    }},
    { type: 'required_status_checks', parameters: {
      strict_required_status_checks_policy: true,
      required_status_checks: [
        { context: 'Human approval and review resolution' },
        { context: 'Build web' },
        { context: 'Build api' }
      ]
    }}
  ]
});

test('accepts a fully compliant main ruleset', () => {
  assert.deepEqual(validateMainRuleset(base(), required), []);
});

test('rejects zero approvals, missing contexts, stale approvals and unresolved threads', () => {
  const ruleset = base();
  const pr = ruleset.rules.find((rule) => rule.type === 'pull_request').parameters;
  pr.required_approving_review_count = 0;
  pr.dismiss_stale_reviews_on_push = false;
  pr.required_review_thread_resolution = false;
  const status = ruleset.rules.find((rule) => rule.type === 'required_status_checks').parameters;
  status.required_status_checks = [{ context: 'Build web' }];
  const errors = validateMainRuleset(ruleset, required);
  assert.ok(errors.some((error) => error.includes('At least one approving review')));
  assert.ok(errors.some((error) => error.includes('Stale approvals')));
  assert.ok(errors.some((error) => error.includes('Review threads')));
  assert.ok(errors.some((error) => error.includes('Required contexts differ')));
});

test('rejects bypass actors and approval that does not cover latest push', () => {
  const ruleset = base();
  ruleset.bypass_actors = [{ actor_id: 123, actor_type: 'Integration', bypass_mode: 'always' }];
  ruleset.rules.find((rule) => rule.type === 'pull_request').parameters.require_last_push_approval = false;
  const errors = validateMainRuleset(ruleset, required);
  assert.ok(errors.some((error) => error.includes('Bypass actors')));
  assert.ok(errors.some((error) => error.includes('latest push')));
});

test('rejects missing, duplicate, or non-strict check evidence', () => {
  const ruleset = base();
  const status = ruleset.rules.find((rule) => rule.type === 'required_status_checks').parameters;
  status.strict_required_status_checks_policy = false;
  status.required_status_checks.push({ context: 'Build web' });
  const errors = validateMainRuleset(ruleset, required);
  assert.ok(errors.some((error) => error.includes('Strict')));
  assert.ok(errors.some((error) => error.includes('duplicates')));
});

test('fails closed for malformed input', () => {
  assert.ok(validateMainRuleset(null, required).length > 0);
});
