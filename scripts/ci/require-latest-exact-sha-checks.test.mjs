import test from "node:test";
import assert from "node:assert/strict";
import { EXPECTED_CHECK_APP_SLUG, latestChecksByName, loadRequiredChecks, parseCheckRuns, validateChecks } from "./require-latest-exact-sha-checks.mjs";

const sha = "a".repeat(40);
const name = "Validate (typecheck, lint, test, build)";
const run = (id, started_at, overrides = {}) => ({
  id, name, started_at, head_sha: sha, status: "completed", conclusion: "success",
  app: { slug: EXPECTED_CHECK_APP_SLUG }, ...overrides
});

test("new successful attempt supersedes an older failure", () => {
  const checks = [run(10, "2026-11-26T10:00:00Z", { conclusion: "failure" }), run(11, "2026-11-26T11:00:00Z")];
  assert.deepEqual(validateChecks(checks, [name], sha), []);
});

test("new pending attempt blocks despite an older success", () => {
  const checks = [run(10, "2026-11-26T10:00:00Z"), run(11, "2026-11-26T11:00:00Z", { status: "in_progress", conclusion: null })];
  assert.match(validateChecks(checks, [name], sha)[0], /in_progress/);
});

test("latest attempt on a different SHA is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { head_sha: "b".repeat(40) })];
  assert.match(validateChecks(checks, [name], sha)[0], /different SHA/);
});

test("missing required context is rejected", () => {
  assert.match(validateChecks([], [name], sha)[0], /missing/);
});

test("same-name check from an untrusted GitHub App is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: { slug: "untrusted-check-publisher" } })];
  assert.match(validateChecks(checks, [name], sha)[0], /unexpected check producer app=untrusted-check-publisher/);
});

test("missing check producer identity is rejected", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { app: null })];
  assert.match(validateChecks(checks, [name], sha)[0], /unexpected check producer app=missing/);
});

test("equal timestamps use the greater check-run ID", () => {
  const checks = [run(10, "2026-11-26T11:00:00Z", { conclusion: "failure" }), run(11, "2026-11-26T11:00:00Z")];
  assert.equal(latestChecksByName(checks).get(name).id, 11);
  assert.deepEqual(validateChecks(checks, [name], sha), []);
});

test("parses newline-delimited check runs", () => {
  const checks = [run(10, "2026-11-26T10:00:00Z"), run(11, "2026-11-26T11:00:00Z")];
  const ndjson = checks.map((check) => JSON.stringify(check)).join("\n");
  assert.deepEqual(parseCheckRuns(ndjson), checks);
});

test("staging catalog is separate from the main-release catalog", () => {
  const staging = loadRequiredChecks(new URL("./required-staging-checks.json", import.meta.url));
  assert.equal(staging.includes("Audit Render API configuration (read-only)"), false);
  assert.equal(staging.length, 18);
  assert.equal(new Set(staging).size, staging.length);
});
