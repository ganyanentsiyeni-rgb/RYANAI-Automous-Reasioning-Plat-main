#!/usr/bin/env node
import { fetchAllCheckRuns } from "./fetch-check-runs.mjs";
import { EXPECTED_CHECK_APP_SLUG, loadRequiredChecks, validateChecks } from "./require-latest-exact-sha-checks.mjs";

const [catalogPath, expectedSha, maxWaitSeconds = "1800"] = process.argv.slice(2);
if (!catalogPath || !/^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
  console.error("Usage: node verify-ci-execution.mjs <catalog.json> <expected-sha> [max-wait-seconds]");
  process.exit(2);
}

const required = loadRequiredChecks(catalogPath);
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GH_TOKEN are required");

const waitSeconds = Number(maxWaitSeconds);
if (!Number.isSafeInteger(waitSeconds) || waitSeconds < 0) throw new Error("max-wait-seconds must be a non-negative integer");
const deadline = Date.now() + waitSeconds * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let lastReport = "";
while (true) {
  const runs = await fetchAllCheckRuns({ repo, expectedSha, token });
  const failures = validateChecks(runs, required, expectedSha, EXPECTED_CHECK_APP_SLUG);
  const report = JSON.stringify({
    expectedSha,
    expectedProducerApp: EXPECTED_CHECK_APP_SLUG,
    totalObserved: runs.length,
    required: required.length,
    failures,
  });
  if (report !== lastReport) {
    console.log(report);
    lastReport = report;
  }

  if (failures.length === 0) {
    console.log(`CI execution completeness PASS: ${required.length} required contexts completed successfully on ${expectedSha} from ${EXPECTED_CHECK_APP_SLUG}`);
    process.exit(0);
  }

  if (Date.now() >= deadline) {
    for (const failure of failures) console.error("::error::" + failure);
    console.error(`CI execution completeness BLOCKED: required contexts did not all complete successfully on ${expectedSha}`);
    process.exit(1);
  }

  await sleep(20000);
}
