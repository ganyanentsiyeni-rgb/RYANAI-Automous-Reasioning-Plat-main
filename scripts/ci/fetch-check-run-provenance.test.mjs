import test from "node:test";
import assert from "node:assert/strict";
import { fetchCheckRunProvenance } from "./fetch-check-runs.mjs";

const repo = "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main";
const sha = "a".repeat(40);
const context = "Validate (typecheck, lint, test, build)";
const check = {
  id: 99,
  name: context,
  details_url: "https://github.com/" + repo + "/actions/runs/123/job/456",
};

test("resolves workflow and job provenance for an exact GitHub Actions job URL", async () => {
  const calls = [];
  const result = await fetchCheckRunProvenance({
    repo,
    checks: [check],
    token: "test-token",
    fetchImpl: async url => {
      calls.push(url);
      if (url.endsWith("/actions/runs/123")) {
        return { ok: true, json: async () => ({ id: 123, path: ".github/workflows/ci.yml", head_sha: sha }) };
      }
      if (url.endsWith("/actions/runs/123/jobs?per_page=100")) {
        return { ok: true, json: async () => ({ jobs: [{ id: 456, name: context, run_id: 123, head_sha: sha }] }) };
      }
      throw new Error("unexpected URL: " + url);
    },
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].workflow_path, ".github/workflows/ci.yml");
  assert.equal(result[0].workflow_run_sha, sha);
  assert.equal(result[0].workflow_run_id, 123);
  assert.equal(result[0].job_id, 456);
  assert.equal(result[0].job_name, context);
  assert.equal(result[0].job_run_id, 123);
  assert.equal(result[0].job_head_sha, sha);
  assert.equal(calls.length, 2);
});

test("rejects an Actions job URL for another repository without making API calls", async () => {
  let calls = 0;
  const result = await fetchCheckRunProvenance({
    repo,
    checks: [{ ...check, details_url: "https://github.com/attacker/repo/actions/runs/123/job/456" }],
    token: "test-token",
    fetchImpl: async () => { calls += 1; throw new Error("must not be called"); },
  });
  assert.match(result[0].provenance_error, /invalid Actions job URL/);
  assert.equal(calls, 0);
});

test("rejects non-GitHub job URLs without making API calls", async () => {
  let calls = 0;
  const result = await fetchCheckRunProvenance({
    repo,
    checks: [{ ...check, details_url: "https://attacker.example/" + repo + "/actions/runs/123/job/456" }],
    token: "test-token",
    fetchImpl: async () => { calls += 1; throw new Error("must not be called"); },
  });
  assert.match(result[0].provenance_error, /invalid Actions job URL/);
  assert.equal(calls, 0);
});

test("fails closed when the workflow run does not contain the referenced job", async () => {
  const result = await fetchCheckRunProvenance({
    repo,
    checks: [check],
    token: "test-token",
    fetchImpl: async url => ({
      ok: true,
      json: async () => url.endsWith("/actions/runs/123")
        ? { id: 123, path: ".github/workflows/ci.yml", head_sha: sha }
        : { jobs: [] },
    }),
  });
  assert.match(result[0].provenance_error, /job ID is absent/);
});

test("rejects malformed repository identifiers", async () => {
  await assert.rejects(fetchCheckRunProvenance({
    repo: "owner/repo/extra",
    checks: [],
    token: "test-token",
  }), /Invalid GITHUB_REPOSITORY/);
});
