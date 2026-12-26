#!/usr/bin/env node
import { readFileSync } from 'node:fs';

export function validateMainRuleset(ruleset, requiredChecks, requiredStatusContexts = []) {
  const errors = [];
  const fail = (message) => errors.push(message);

  if (!ruleset || typeof ruleset !== 'object') return ['Ruleset JSON must be an object'];
  if (ruleset.id !== 27357206) fail('Unexpected ruleset ID; expected 27357206');
  if (ruleset.name !== 'main-protection') fail('Ruleset name must be main-protection');
  if (ruleset.target !== 'branch') fail('Ruleset target must be branch');
  if (ruleset.enforcement !== 'active') fail('Ruleset must be active');
  const refs = ruleset.conditions?.ref_name?.include ?? [];
  if (!refs.includes('refs/heads/main')) fail('Ruleset must target refs/heads/main');
  if (!Array.isArray(ruleset.bypass_actors) || ruleset.bypass_actors.length !== 0) {
    fail('Bypass actors must be an explicitly empty array');
  }
  if (ruleset.current_user_can_bypass !== 'never') {
    fail('Connected actor must have current_user_can_bypass=never');
  }

  const rules = Array.isArray(ruleset.rules) ? ruleset.rules : [];
  const byType = new Map(rules.map((rule) => [rule?.type, rule?.parameters ?? {}]));
  for (const type of ['deletion', 'non_fast_forward', 'required_linear_history', 'pull_request', 'required_status_checks']) {
    if (!rules.some((rule) => rule?.type === type)) fail(`Missing required rule: ${type}`);
  }

  const pr = byType.get('pull_request');
  if (pr) {
    if (!Number.isInteger(pr.required_approving_review_count) || pr.required_approving_review_count < 1) {
      fail('At least one approving review must be required');
    }
    if (pr.dismiss_stale_reviews_on_push !== true) fail('Stale approvals must be dismissed after pushes');
    if (pr.required_review_thread_resolution !== true) fail('Review threads must be resolved before merge');
    if (pr.require_last_push_approval !== true) fail('Approval of the latest push must be required');
  }

  const status = byType.get('required_status_checks');
  if (status) {
    if (status.strict_required_status_checks_policy !== true) fail('Strict required-status-check policy must be enabled');
    const actual = (status.required_status_checks ?? []).map((item) => item?.context).filter(Boolean);
    if (new Set(actual).size !== actual.length) fail('Required status-check contexts contain duplicates');
    const expected = [...new Set([...requiredChecks, ...requiredStatusContexts, 'Human approval and review resolution'])].sort();
    const sortedActual = [...actual].sort();
    if (JSON.stringify(sortedActual) !== JSON.stringify(expected)) {
      const missing = expected.filter((name) => !actual.includes(name));
      const unexpected = actual.filter((name) => !expected.includes(name));
      fail(`Required contexts differ from canonical inventory; missing=[${missing.join(', ')}], unexpected=[${unexpected.join(', ')}]`);
    }
  }
  return errors;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [rulesetPath = 'ruleset-final.json', checksPath = 'scripts/ci/required-release-checks.json',
    statusesPath = 'scripts/ci/required-release-status-contexts.json'] = process.argv.slice(2);
  try {
    const errors = validateMainRuleset(readJson(rulesetPath), readJson(checksPath), readJson(statusesPath));
    if (errors.length) {
      for (const error of errors) console.error(`::error::${error}`);
      process.exitCode = 1;
    } else {
      console.log('main-protection matches the canonical independent-review and exact-check contract.');
    }
  } catch (error) {
    console.error(`::error::Unable to verify main-protection: ${error.message}`);
    process.exitCode = 1;
  }
}
