import test from "node:test";
import assert from "node:assert/strict";
import { fetchCheckProvenance, parseJobDetailsUrl, validateRuntimeProvenance } from "./fetch-check-provenance.mjs";

const repo = "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main";
const sha = "a".repeat(40);
const check = { name: "Build and test", details_url: `https://github.com/${repo}/actions/runs/123/job/456` };
const job = { id: 456, run_id: 123, name: check.name };
const workflowRun = { id: 123, head_sha: sha, path: ".github/workflows/ci.yml" };

test("parses only same-repository Actions job URLs", () => {
  assert.deepEqual(parseJobDetailsUrl(check.details_url, repo), { runId: 123, jobId: 456 });
  assert.throws(() => parseJobDetailsUrl("https://attacker.example/" + repo + "/actions/runs/123/job/456", repo), /untrusted origin/);
  assert.throws(() => parseJobDetailsUrl("https://github.com/other/repo/actions/runs/123/job/456", repo), /expected repository/);
});

test("accepts matching workflow, job and exact SHA provenance", () => {
  assert.deepEqual(validateRuntimeProvenance({ check, job, workflowRun, expectedContext: check.name, expectedWorkflow: ".github/workflows/ci.yml", expectedSha: sha, expectedRunId: 123, expectedJobId: 456 }), []);
});

test("rejects wrong job identity, workflow path, run ID and SHA", () => {
  const failures = validateRuntimeProvenance({
    check, job: { ...job, name: "Impostor", run_id: 999 },
    workflowRun: { ...workflowRun, path: ".github/workflows/other.yml", head_sha: "b".repeat(40) },
    expectedContext: check.name, expectedWorkflow: ".github/workflows/ci.yml", expectedSha: sha, expectedRunId: 123, expectedJobId: 456,
  });
  assert.equal(failures.length, 4);
});

test("fetches job and workflow run from API and validates both", async () => {
  const calls = [];
  const result = await fetchCheckProvenance({
    check, repo, token: "test-token", expectedContext: check.name, expectedWorkflow: ".github/workflows/ci.yml", expectedSha: sha,
    fetchImpl: async url => {
      calls.push(url);
      return { ok: true, json: async () => url.endsWith("/jobs/456") ? job : workflowRun };
    },
  });
  assert.deepEqual(result, []);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].endsWith("/actions/jobs/456"));
  assert.ok(calls[1].endsWith("/actions/runs/123"));
});
