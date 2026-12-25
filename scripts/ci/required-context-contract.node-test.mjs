import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';

// Guards two ways a required check can wait forever on a PR:
//  1. The ruleset workflow must require the exact check name that the HumanGate job reports.
//  2. A required check's producer must not be path-filtered, or a PR that touches no listed path
//     never reports it.

const rootUrl = new URL('../../', import.meta.url);
const readRepo = (relative) => readFile(new URL(relative, rootUrl), 'utf8');

test('the ruleset workflow requires the check name the HumanGate job reports', async () => {
  const gate = parseDocument(await readRepo('.github/workflows/pr-human-approval-gate.yml')).toJS();
  const reportedName = gate.jobs?.['human-approval']?.name;
  assert.equal(reportedName, 'Human approval and review resolution', 'the HumanGate job name must be the reported check name');

  const enforce = await readRepo('.github/workflows/enforce-main-protection.yml');
  assert.ok(
    !enforce.includes('"Human approval gate"') && !enforce.includes("'Human approval gate'"),
    'the ruleset workflow must not require "Human approval gate", a name no job reports',
  );
  assert.ok(enforce.includes(reportedName), `the ruleset workflow must require "${reportedName}"`);
});

test('docker-build runs on every pull request so its required names always report', async () => {
  const workflow = parseDocument(await readRepo('.github/workflows/docker-build.yml')).toJS();
  const triggers = workflow.on ?? workflow[true];
  assert.ok(triggers?.pull_request, 'docker-build must keep its pull_request trigger');
  assert.equal(triggers.pull_request.paths, undefined, 'docker-build pull_request must not be path-filtered');
});
