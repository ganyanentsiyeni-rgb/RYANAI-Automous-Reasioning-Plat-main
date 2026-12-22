import test from "node:test";
import assert from "node:assert/strict";
import { EXPECTED_CHECK_APP_ID, EXPECTED_CHECK_APP_SLUG, latestChecksByName, loadRequiredChecks, parseCheckRuns, validateChecks } from "./require-latest-exact-sha-checks.mjs";
import { parseTrustedCheckProducers } from "./trusted-check-producers.mjs";
const sha = "a".repeat(40);
const name = "Validate (typecheck, lint, test, build)";
const run = (id, started_at, overrides = {}) => ({ id, name, started_at, head_sha: sha, status: "completed", conclusion: "success", app: { id: EXPECTED_CHECK_APP_ID, slug: EXPECTED_CHECK_APP_SLUG }, ...overrides });

test("new successful attempt supersedes older failure", () => assert.deepEqual(validateChecks([run(10, "2026-11-26T10:00:00Z", { conclusion: "failure" }), run(11, "2026-11-26T11:00:00Z")], [name], sha), []));
test("new pending attempt blocks despite older success", () => assert.match(validateChecks([run(10, "2026-11-26T10:00:00Z"), run(11, "2026-11-26T11:00:00Z", { status: "in_progress", conclusion: null })], [name], sha)[0], /in_progress/));
test("wrong SHA and missing context fail closed", () => {
  assert.match(validateChecks([run(10, "2026-11-26T11:00:00Z", { head_sha: "b".repeat(40) })], [name], sha)[0], /different SHA/);
  assert.match(validateChecks([], [name], sha)[0], /missing/);
});
test("same-name check from an untrusted GitHub App slug is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: { id: EXPECTED_CHECK_APP_ID, slug: "untrusted-check-publisher" } })];
  assert.match(validateChecks(checks, [name], sha)[0], /unexpected check producer app=untrusted-check-publisher/);
});
test("same-name check with spoofed numeric app ID is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: { id: 424242, slug: EXPECTED_CHECK_APP_SLUG } })];
  assert.match(validateChecks(checks, [name], sha)[0], /app.id=424242/);
});
test("string-valued app ID is rejected rather than coerced", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: { id: String(EXPECTED_CHECK_APP_ID), slug: EXPECTED_CHECK_APP_SLUG } })];
  assert.match(validateChecks(checks, [name], sha)[0], /app.id=15368/);
});
test("missing numeric app ID is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: { slug: EXPECTED_CHECK_APP_SLUG } })];
  assert.match(validateChecks(checks, [name], sha)[0], /app.id=missing/);
});
test("missing check producer identity is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: null })];
  assert.match(validateChecks(checks, [name], sha)[0], /unexpected check producer app.id=missing/);
});
test("workflow path, run SHA, job SHA and job identity must match inventory", () => {
  const producer = { [name]: { workflow: ".github/workflows/ci.yml" } };
  const valid = run(10, "2026-11-26T11:00:00Z", {
    details_url: "https://github.com/org/repo/actions/runs/100/job/200",
    workflow_path: ".github/workflows/ci.yml", workflow_run_sha: sha, workflow_run_id: 100,
    job_id: 200, job_name: name, job_run_id: 100, job_head_sha: sha,
  });
  assert.deepEqual(validateChecks([valid], [name], sha, EXPECTED_CHECK_APP_SLUG, producer), []);
  assert.match(validateChecks([{ ...valid, workflow_path: ".github/workflows/untrusted.yml" }], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /workflow path mismatch/);
  assert.match(validateChecks([{ ...valid, job_head_sha: "b".repeat(40) }], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /SHA mismatch/);
  assert.match(validateChecks([{ ...valid, job_run_id: 101 }], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /different workflow run/);
  assert.match(validateChecks([{ ...valid, job_name: "unrelated job" }], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /job name does not match/);
  assert.match(validateChecks([valid], [name], sha, EXPECTED_CHECK_APP_SLUG, { [name]: { workflow: ".github/workflows/ci.yml", job_name: "unexpected job" } })[0], /trusted job-name mismatch/);
  assert.match(validateChecks([{ ...valid, job_id: 201 }], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /identity does not match/);
});
test("missing workflow provenance fails closed", () => {
  const producer = { [name]: { workflow: ".github/workflows/ci.yml" } };
  assert.match(validateChecks([run(10, "2026-11-26T11:00:00Z")], [name], sha, EXPECTED_CHECK_APP_SLUG, producer)[0], /missing or invalid Actions job URL/);
});
test("equal timestamps use the greater check-run ID", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { conclusion: "failure" }), run(11, "2026-11-26T11:00:00Z")];
  assert.equal(latestChecksByName(checks).get(name).id, 11);
  assert.deepEqual(validateChecks(checks, [name], sha), []);
});
test("trusted producer inventory preserves version-1 contexts and rejects malformed or duplicate entries", () => {
  const entry = { name, workflow: ".github/workflows/ci.yml", job: "validate", job_name: name };
  assert.deepEqual(parseTrustedCheckProducers({ version: 1, contexts: [entry] })[name], { workflow: entry.workflow, job: "validate", job_name: name });
  assert.throws(() => parseTrustedCheckProducers(null), /Invalid trusted producer inventory/);
  assert.throws(() => parseTrustedCheckProducers({ version: 2, contexts: [entry] }), /Invalid trusted producer inventory/);
  assert.throws(() => parseTrustedCheckProducers({ version: 1, contexts: [] }), /Invalid trusted producer inventory/);
  assert.throws(() => parseTrustedCheckProducers({ version: 1, contexts: [entry, entry] }), /Duplicate trusted producer context/);
  assert.throws(() => parseTrustedCheckProducers({ version: 1, contexts: [{ ...entry, workflow: "../untrusted.yml" }] }), /require unique name/);
});
test("parses newline-delimited check runs", () => {
  const checks = [run(10, "2026-11-26T10:00:00Z"), run(11, "2026-11-26T11:00:00Z")];
  assert.deepEqual(parseCheckRuns(checks.map(check => JSON.stringify(check)).join("\n")), checks);
});
test("staging catalog excludes release-only hosting API audit", () => {
  const staging = loadRequiredChecks(new URL("./required-staging-checks.json", import.meta.url));
  assert.equal(staging.includes("Audit hosting API configuration (read-only)"), false);
  assert.equal(staging.length, 27);
  for (const required of ["Build api", "Build web", "Validate local Compose configuration", "Validate (typecheck, lint, test, build)", "Test agent API contracts", "Scan api image", "Scan web image"]) assert.ok(staging.includes(required));
  for (const obsolete of ["Scan standalone-api image", "Scan mcp image", "Scan web-runtime image", "Validate Docker Compose configuration"]) assert.equal(staging.includes(obsolete), false);
  assert.equal(new Set(staging).size, staging.length);
});
