#!/usr/bin/env node
import fs from "node:fs";
import { fetchAllCheckRuns, fetchCheckRunProvenance } from "./fetch-check-runs.mjs";
import { EXPECTED_CHECK_APP_SLUG, loadRequiredChecks, validateChecks } from "./require-latest-exact-sha-checks.mjs";
import { EXPECTED_CHECK_APP_SLUG, loadRequiredChecks, latestChecksByName, validateChecks } from "./require-latest-exact-sha-checks.mjs";

const [catalogPath, expectedSha, maxWaitSeconds = "1800"] = process.argv.slice(2);
if (!catalogPath || !/^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
  console.error("Usage: node verify-ci-execution.mjs <catalog.json> <expected-sha> [max-wait-seconds]");
  process.exit(2);
}
const required = loadRequiredChecks(catalogPath);
const producerPath = new URL("./required-release-check-producers.json", import.meta.url);
const producerInventory = JSON.parse(fs.readFileSync(producerPath, "utf8"));
const expectedProducers = Object.fromEntries(producerInventory.contexts.filter(({ name }) => required.includes(name)).map(({ name, workflow }) => [name, { workflow }]));
if (required.some(name => !expectedProducers[name])) {
  throw new Error("Required CI catalog contains a context without a canonical workflow producer mapping");
}
const inventory = JSON.parse(fs.readFileSync(new URL("./required-release-check-producers.json", import.meta.url), "utf8"));
if (inventory.version !== 1 || !Array.isArray(inventory.contexts)) throw new Error("Invalid trusted producer inventory");
const producers = new Map();
for (const item of inventory.contexts) {
  if (!item || typeof item.name !== "string" || !item.name.trim()
      || typeof item.workflow !== "string" || !item.workflow.startsWith(".github/workflows/")
      || typeof item.job !== "string" || !item.job.trim()
      || typeof item.job_name !== "string" || !item.job_name.trim()) {
    throw new Error("Trusted producer inventory entries require name, workflow path, and job identifier");
  }
  if (producers.has(item.name)) throw new Error("Duplicate trusted producer context: " + item.name);
  producers.set(item.name, item);
}
for (const name of required) if (!producers.has(name)) throw new Error("Required check has no trusted workflow producer mapping: " + name);
const expectedProducers = Object.fromEntries([...producers.entries()].map(([name, item]) => [name, { workflow: item.workflow, job_name: item.job_name }]));
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GH_TOKEN are required");
const waitSeconds = Number(maxWaitSeconds);
if (!Number.isSafeInteger(waitSeconds) || waitSeconds < 0) throw new Error("max-wait-seconds must be a non-negative integer");
const deadline = Date.now() + waitSeconds * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let lastReport = "";
while (true) {
  const observedRuns = await fetchAllCheckRuns({ repo, expectedSha, token });
  const runs = await fetchCheckRunProvenance({ repo, checks: observedRuns, token });
  const failures = validateChecks(runs, required, expectedSha, EXPECTED_CHECK_APP_SLUG, expectedProducers);
  const report = JSON.stringify({
    expectedSha,
    expectedProducerApp: EXPECTED_CHECK_APP_SLUG,
    workflowProvenanceRequired: true,
    totalObserved: runs.length,
    required: required.length,
    failures,
  });
  if (report !== lastReport) {
    console.log(report);
    lastReport = report;
  }

while (true) {
  const checkRuns = await fetchAllCheckRuns({ repo, expectedSha, token });
  const latest = latestChecksByName(checkRuns);
  const requiredLatest = required.map(name => latest.get(name)).filter(Boolean);
  const enriched = await fetchCheckRunProvenance({ repo, checks: requiredLatest, token });
  const failures = validateChecks(enriched, required, expectedSha, EXPECTED_CHECK_APP_SLUG, expectedProducers);
  const report = JSON.stringify({ expectedSha, expectedProducerApp: EXPECTED_CHECK_APP_SLUG, workflowProvenanceRequired: true, totalObserved: checkRuns.length, required: required.length, failures });
  if (report !== lastReport) { console.log(report); lastReport = report; }
  if (failures.length === 0) {
    console.log("CI execution completeness PASS: " + required.length + " required contexts have trusted workflow/job provenance on " + expectedSha);
    process.exit(0);
  }
  if (Date.now() >= deadline) {
    for (const failure of failures) console.error("::error::" + failure);
    console.error("CI execution completeness BLOCKED: required checks and runtime provenance did not all validate on " + expectedSha);
    process.exit(1);
  }
  await sleep(20000);
}
