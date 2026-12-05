#!/usr/bin/env node
import fs from "node:fs";
import { fetchAllCheckRuns } from "./fetch-check-runs.mjs";
import { fetchCheckProvenance } from "./fetch-check-provenance.mjs";
import { EXPECTED_CHECK_APP_SLUG, loadRequiredChecks, latestChecksByName, validateChecks } from "./require-latest-exact-sha-checks.mjs";
import { fetchAllCheckRuns, fetchCheckRunProvenance } from "./fetch-check-runs.mjs";
import { EXPECTED_CHECK_APP_SLUG, loadRequiredChecks, validateChecks } from "./require-latest-exact-sha-checks.mjs";

const [catalogPath, expectedSha, maxWaitSeconds = "1800"] = process.argv.slice(2);
if (!catalogPath || !/^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
  console.error("Usage: node verify-ci-execution.mjs <catalog.json> <expected-sha> [max-wait-seconds]");
  process.exit(2);
}

const required = loadRequiredChecks(catalogPath);
const inventoryPath = new URL("./required-release-check-producers.json", import.meta.url);
const inventory = JSON.parse(fs.readFileSync(inventoryPath, "utf8"));
if (!Array.isArray(inventory.contexts) || inventory.version !== 1) throw new Error("Invalid trusted producer inventory");
for (const item of inventory.contexts) {
  if (!item || typeof item.name !== "string" || !item.name.trim() || typeof item.workflow !== "string" || !item.workflow.startsWith(".github/workflows/") || typeof item.job !== "string" || !item.job.trim()) {
    throw new Error("Trusted producer inventory entries require name, workflow path, and job identifier");
  }
}
const producers = new Map(inventory.contexts.map(item => [item.name, item]));
for (const name of required) {
  if (!producers.has(name)) throw new Error("Required check has no trusted workflow producer mapping: " + name);
}
const producerPath = new URL("./required-release-check-producers.json", import.meta.url);
const producerInventory = JSON.parse(fs.readFileSync(producerPath, "utf8"));
const expectedProducers = Object.fromEntries(producerInventory.contexts.map(({ name, workflow }) => [name, { workflow }]));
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
  const report = JSON.stringify({ expectedSha, expectedProducerApp: EXPECTED_CHECK_APP_SLUG, totalObserved: runs.length, required: required.length, failures });
  if (report !== lastReport) { console.log(report); lastReport = report; }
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

  if (failures.length === 0) {
    const latest = latestChecksByName(runs);
    const provenanceFailures = [];
    for (const name of required) {
      const check = latest.get(name);
      const producer = producers.get(name);
      try {
        const errors = await fetchCheckProvenance({ check, repo, token, expectedContext: producer.name, expectedWorkflow: producer.workflow, expectedSha });
        for (const error of errors) provenanceFailures.push(name + ": " + error);
      } catch (error) {
        provenanceFailures.push(name + ": provenance lookup failed: " + error.message);
      }
    }
    if (provenanceFailures.length === 0) {
      console.log("CI execution completeness PASS: " + required.length + " required contexts have trusted workflow/job provenance on " + expectedSha);
      process.exit(0);
    }
    for (const failure of provenanceFailures) console.error("::error::" + failure);
    console.error("CI execution completeness BLOCKED: runtime workflow provenance did not validate");
    process.exit(1);
  }

  if (Date.now() >= deadline) {
    for (const failure of failures) console.error("::error::" + failure);
    console.error("CI execution completeness BLOCKED: required contexts did not all complete successfully on " + expectedSha);
    process.exit(1);
  }
  await sleep(20000);
}
