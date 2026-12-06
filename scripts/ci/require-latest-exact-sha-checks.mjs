#!/usr/bin/env node
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { fetchCheckRunProvenance } from "./fetch-check-runs.mjs";
import { loadTrustedCheckProducers } from "./trusted-check-producers.mjs";

export const EXPECTED_CHECK_APP_ID = 15368;
export const EXPECTED_CHECK_APP_SLUG = "github-actions";

export function latestChecksByName(checks) {
  const latestByName = new Map();
  for (const check of checks) {
    if (!check || typeof check.name !== "string" || !Number.isSafeInteger(check.id)) continue;
    const previous = latestByName.get(check.name);
    const timestamp = Date.parse(check.started_at ?? check.created_at ?? 0) || 0;
    const previousTimestamp = previous ? (Date.parse(previous.started_at ?? previous.created_at ?? 0) || 0) : -1;
    if (!previous || timestamp > previousTimestamp || (timestamp === previousTimestamp && check.id > previous.id)) latestByName.set(check.name, check);
  }
  return latestByName;
}

export function parseCheckRuns(ndjson) {
  return ndjson.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error("Invalid check-run JSON on line " + (index + 1)); }
  });
}

/**
 * Fail-closed validation of the latest attempt for each required context.
 * Producer app identity is always enforced. Supplying expectedProducers also
 * requires exact workflow, run, job and job-name provenance.
 */
export function validateChecks(checks, required, expectedSha, expectedAppSlug = EXPECTED_CHECK_APP_SLUG, expectedProducers = null) {
  const latest = latestChecksByName(checks);
  const failures = [];
  for (const name of required) {
    const check = latest.get(name);
    if (!check) { failures.push(name + ": missing"); continue; }
    if (check.head_sha !== expectedSha) { failures.push(name + ": latest attempt is for a different SHA"); continue; }
    const appId = Number(check.app?.id);
    if (appId !== EXPECTED_CHECK_APP_ID) {
      failures.push(name + ": unexpected check producer app.id=" + (check.app?.id ?? "missing") + ", expected=" + EXPECTED_CHECK_APP_ID);
      continue;
    }
    if (check.app?.slug !== expectedAppSlug) {
      failures.push(name + ": unexpected check producer app=" + (check.app?.slug ?? "missing") + ", expected=" + expectedAppSlug);
      continue;
    }
    const provenanceFailure = expectedProducers ? workflowProvenanceFailure(check, expectedSha, expectedProducers[name]) : null;
    if (provenanceFailure) failures.push(name + ": " + provenanceFailure);
    else if (check.status !== "completed" || check.conclusion !== "success") {
      failures.push(name + ": latest attempt status=" + check.status + ", conclusion=" + (check.conclusion ?? "none"));
    }
  }
  return failures;
}

function workflowProvenanceFailure(check, expectedSha, producer) {
  if (!producer) return "no canonical workflow producer mapping";
  if (check.provenance_error || !check.workflow_path) return check.provenance_error ?? "missing or invalid Actions job URL";
  if (check.workflow_path !== producer.workflow) return "workflow path mismatch (observed=" + check.workflow_path + ", expected=" + producer.workflow + ")";
  if (check.workflow_run_sha !== expectedSha || check.job_head_sha !== expectedSha) return "workflow run or job SHA mismatch";
  if (String(check.workflow_run_id) !== String(check.job_run_id)) return "job belongs to a different workflow run";
  if (check.job_name !== check.name) return "workflow job name does not match check context";
  if (producer.job_name !== undefined && check.job_name !== producer.job_name) {
    return "trusted job-name mismatch (observed=" + (check.job_name ?? "missing") + ", expected=" + producer.job_name + ")";
  }
  if (!jobIdentityMatchesDetailsUrl(check)) return "job/run identity does not match check details URL";
  return null;
}

function jobIdentityMatchesDetailsUrl(check) {
  let path = "";
  try { path = new URL(check.details_url).pathname; } catch {}
  const parts = path.split("/").filter(Boolean);
  return parts.length === 7 && parts[2] === "actions" && parts[3] === "runs" && parts[5] === "job"
    && String(check.workflow_run_id) === parts[4] && String(check.job_id) === parts[6];
}

export function loadRequiredChecks(catalogPath) {
  const required = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  if (!Array.isArray(required) || required.length === 0 || required.some(name => typeof name !== "string" || !name.trim())) throw new Error("Required CI check catalog is empty or invalid");
  if (new Set(required).size !== required.length) throw new Error("Required CI check catalog contains duplicate contexts");
  return required;
}

async function main() {
  const [inputPath, expectedSha, catalogPath = new URL("./required-release-checks.json", import.meta.url)] = process.argv.slice(2);
  if (!inputPath || !/^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
    console.error("Usage: node scripts/ci/require-latest-exact-sha-checks.mjs <check-runs.ndjson> <full-commit-sha> [catalog.json]");
    process.exit(2);
  }
  const required = loadRequiredChecks(catalogPath);
  const producerPath = new URL("./required-release-check-producers.json", import.meta.url);
  const expectedProducers = loadTrustedCheckProducers(producerPath);
  for (const name of required) {
    if (!expectedProducers[name]) throw new Error("Required check has no trusted workflow producer mapping: " + name);
  }
  const checks = parseCheckRuns(fs.readFileSync(inputPath, "utf8"));
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GH_TOKEN are required for workflow/job provenance validation");
  const latest = latestChecksByName(checks);
  const requiredLatest = required.map(name => latest.get(name)).filter(Boolean);
  const enriched = await fetchCheckRunProvenance({ repo, checks: requiredLatest, token });
  const failures = validateChecks(enriched, required, expectedSha, EXPECTED_CHECK_APP_SLUG, expectedProducers);
  if (failures.length) { for (const failure of failures) console.error("::error::" + failure); process.exit(1); }
  console.log("All " + required.length + " required check contexts have successful latest attempts on " + expectedSha + " from app " + EXPECTED_CHECK_APP_ID + " (" + EXPECTED_CHECK_APP_SLUG + ") with trusted workflow/job provenance");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
