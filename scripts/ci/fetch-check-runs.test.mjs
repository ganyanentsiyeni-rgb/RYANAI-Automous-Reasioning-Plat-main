import test from "node:test";
import assert from "node:assert/strict";
import { fetchAllCheckRuns, fetchCheckRunProvenance } from "./fetch-check-runs.mjs";

const repo = "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main";
const sha = "a".repeat(40);
const endpoint = "https://api.github.com/repos/" + repo + "/commits/" + sha + "/check-runs?per_page=100";
const response = (runs, link = null) => ({ ok: true, headers: { get: name => name.toLowerCase() === "link" ? link : null }, json: async () => ({ check_runs: runs }) });

test("returns check runs from one page", async () => {
  const calls = [];
  const runs = await fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", fetchImpl: async url => { calls.push(url); return response([{ id: 1 }]); } });
  assert.deepEqual(runs, [{ id: 1 }]);
  assert.deepEqual(calls, [endpoint]);
});

test("retries GitHub secondary rate limits and succeeds when the API recovers", async () => {
  let calls = 0;
  const runs = await fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return {
        ok: false, status: 403,
        headers: { get: name => name.toLowerCase() === "retry-after" ? "0.001" : null },
        text: async () => "You have exceeded a secondary rate limit.",
      };
      return response([{ id: 99 }]);
    },
  });
  assert.deepEqual(runs, [{ id: 99 }]);
  assert.equal(calls, 2);
});

test("does not retry a GitHub permission-denied 403", async () => {
  let calls = 0;
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async () => {
      calls += 1;
      return {
        ok: false, status: 403,
        headers: { get: () => null },
        text: async () => "Resource not accessible by integration",
      };
    },
  }), /403: Resource not accessible by integration/);
  assert.equal(calls, 1);
});

test("follows pagination and rejects untrusted pagination links", async () => {
  const second = endpoint + "&page=2";
  const calls = [];
  const runs = await fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", fetchImpl: async url => {
    calls.push(url);
    return url === endpoint ? response([{ id: 1 }], "<" + second + '>; rel="next"') : response([{ id: 2 }]);
  }});
  assert.deepEqual(runs, [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(calls, [endpoint, second]);
  await assert.rejects(fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", fetchImpl: async () => response([], '<https://attacker.example/steal>; rel="next"') }), /unexpected origin or path/);
});

test("rejects malformed payloads, loops and invalid timeouts", async () => {
  await assert.rejects(fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", fetchImpl: async () => ({ ok: true, headers: { get: () => null }, json: async () => ({}) }) }), /invalid response/);
  await assert.rejects(fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", fetchImpl: async () => response([], "<" + endpoint + '>; rel="next"') }), /pagination loop/);
  await assert.rejects(fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", requestTimeoutMs: 0 }), /timeout must be an integer/);
});

test("aborts stalled check-run requests", async () => {
  // AbortSignal.timeout does not keep the event loop alive, so hold a referenced timer for the test's duration.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(fetchAllCheckRuns({ repo, expectedSha: sha, token: "test-token", requestTimeoutMs: 5, fetchImpl: async (_url, options) => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true })) }), { name: "TimeoutError" });
  } finally {
    clearTimeout(keepAlive);
  }
});

test("loads the workflow job matching the trusted check details URL", async () => {
  const check = { id: 1, name: "Validate", details_url: "https://github.com/" + repo + "/actions/runs/123/job/456" };
  const calls = [];
  const enriched = await fetchCheckRunProvenance({ repo, checks: [check], token: "test-token", fetchImpl: async url => {
    calls.push(url);
    const payload = url.endsWith("/actions/runs/123") ? { id: 123, head_sha: sha, path: ".github/workflows/ci.yml" } : { jobs: [{ id: 456, run_id: 123, head_sha: sha, name: "Validate" }] };
    return { ok: true, json: async () => payload };
  }});
  assert.equal(enriched[0].workflow_path, ".github/workflows/ci.yml");
  assert.equal(enriched[0].workflow_run_sha, sha);
  assert.equal(enriched[0].job_name, "Validate");
  assert.equal(calls.length, 2);
});

test("fails closed for external and wrong-repository job URLs", async () => {
  const checks = [
    { id: 1, name: "External", details_url: "https://attacker.example/actions/runs/1/job/2" },
    { id: 2, name: "Wrong repo", details_url: "https://github.com/other/repo/actions/runs/1/job/2" },
  ];
  const enriched = await fetchCheckRunProvenance({ repo, checks, token: "test-token", fetchImpl: async () => { throw new Error("must not fetch"); } });
  assert.match(enriched[0].provenance_error, /untrusted origin/);
  assert.match(enriched[1].provenance_error, /expected repository/);
});


test("enriches checks with workflow and job provenance and caches each run", async () => {
  const calls = [];
  const check = (id, name) => ({
    id, name, details_url: `https://github.com/${repo}/actions/runs/12/job/${id}`,
  });
  const enriched = await fetchCheckRunProvenance({
    repo, token: "test-token",
    checks: [check(34, "Validate"), check(35, "Integration")],
    fetchImpl: async url => {
      calls.push(url);
      const payload = url.endsWith("/jobs?per_page=100")
        ? { jobs: [
            { id: 34, name: "Validate", run_id: 12, head_sha: sha },
            { id: 35, name: "Integration", run_id: 12, head_sha: sha },
          ] }
        : { id: 12, path: ".github/workflows/ci.yml", head_sha: sha };
      return { ok: true, json: async () => payload };
    },
  });
  assert.equal(enriched[0].workflow_path, ".github/workflows/ci.yml");
  assert.equal(enriched[0].workflow_run_sha, sha);
  assert.equal(enriched[0].job_head_sha, sha);
  assert.equal(enriched[0].job_id, 34);
  assert.equal(enriched[1].job_name, "Integration");
  assert.equal(calls.length, 2, "one run lookup and one jobs lookup per unique workflow run");
});

test("fails closed for an Actions job URL from another repository", async () => {
  const [result] = await fetchCheckRunProvenance({
    repo, token: "test-token",
    checks: [{ id: 1, name: "Validate", details_url: "https://github.com/attacker/repo/actions/runs/12/job/34" }],
    fetchImpl: async () => { throw new Error("must not make a request"); },
  });
  assert.match(result.provenance_error, /invalid Actions job URL/);
});

test("fails closed when the workflow run does not contain the referenced job", async () => {
  const [result] = await fetchCheckRunProvenance({
    repo, token: "test-token",
    checks: [{ id: 1, name: "Validate", details_url: `https://github.com/${repo}/actions/runs/12/job/34` }],
    fetchImpl: async url => ({
      ok: true,
      json: async () => url.endsWith("/jobs?per_page=100")
        ? { jobs: [] }
        : { id: 12, path: ".github/workflows/ci.yml", head_sha: sha },
    }),
  });
  assert.match(result.provenance_error, /job ID is absent/);
});
