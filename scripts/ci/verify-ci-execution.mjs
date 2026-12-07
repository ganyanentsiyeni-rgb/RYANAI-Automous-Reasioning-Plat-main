#!/usr/bin/env node
import { fetchAllCheckRuns, fetchCheckRunProvenance } from "./fetch-check-runs.mjs";
import { EXPECTED_CHECK_APP_ID, EXPECTED_CHECK_APP_SLUG, latestChecksByName, loadRequiredChecks, validateChecks } from "./require-latest-exact-sha-checks.mjs";
import { loadTrustedCheckProducers } from "./trusted-check-producers.mjs";

const [catalogPath, expectedSha, maxWaitSeconds = "1800"] = process.argv.slice(2);
if (!catalogPath || !/^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
  console.error("Usage: node verify-ci-execution.mjs <catalog.json> <expected-sha> [max-wait-seconds]");
  process.exit(2);
}
const required = loadRequiredChecks(catalogPath);
const producerPath = new URL("./required-release-check-producers.json", import.meta.url);
const expectedProducers = loadTrustedCheckProducers(producerPath);
for (const name of required) if (!expectedProducers[name]) throw new Error("Required check has no trusted workflow producer mapping: " + name);
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GH_TOKEN are required");
const waitSeconds = Number(maxWaitSeconds);
if (!Number.isSafeInteger(waitSeconds) || waitSeconds < 0) throw new Error("max-wait-seconds must be a non-negative integer");
const deadline = Date.now() + waitSeconds * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let lastReport = "";
let apiFailureCount = 0;
const provenanceCache = new Map();
const responseCache = new Map();
while (true) {
  let failures;
  try {
    const checkRuns = await fetchAllCheckRuns({ repo, expectedSha, token, deadlineAt: deadline, responseCache });
    const latest = latestChecksByName(checkRuns);
    const requiredLatest = required.map(name => latest.get(name)).filter(Boolean);
    const enriched = await fetchCheckRunProvenance({ repo, checks: requiredLatest, token, provenanceCache, responseCache, deadlineAt: deadline });
    failures = validateChecks(enriched, required, expectedSha, EXPECTED_CHECK_APP_SLUG, expectedProducers);
    apiFailureCount = 0;
    const report = JSON.stringify({ expectedSha, expectedProducerAppId: EXPECTED_CHECK_APP_ID, expectedProducerApp: EXPECTED_CHECK_APP_SLUG, workflowProvenanceRequired: true, totalObserved: checkRuns.length, required: required.length, cachedTerminalWorkflowRuns: provenanceCache.size, failures });
    if (report !== lastReport) { console.log(report); lastReport = report; }
  } catch (error) {
    apiFailureCount += 1;
    failures = ["GitHub evidence retrieval unavailable; verification remains blocked: " + (error?.message ?? String(error))];
    const report = JSON.stringify({ expectedSha, workflowProvenanceRequired: true, required: required.length, cachedTerminalWorkflowRuns: provenanceCache.size, apiFailureCount, failures });
    if (report !== lastReport) { console.error(report); lastReport = report; }
  }
  if (failures.length === 0) {
    console.log("CI execution completeness PASS: " + required.length + " required contexts have trusted workflow/job provenance on " + expectedSha);
    process.exit(0);
  }
  if (Date.now() >= deadline) {
    for (const failure of failures) console.error("::error::" + failure);
    console.error("CI execution completeness BLOCKED: required checks and runtime provenance did not all validate on " + expectedSha);
    process.exit(1);
  }
  const pollDelay = apiFailureCount ? Math.min(60000, 1000 * (2 ** Math.min(apiFailureCount, 6))) : 20000;
  await sleep(Math.min(pollDelay, Math.max(0, deadline - Date.now())));
}
