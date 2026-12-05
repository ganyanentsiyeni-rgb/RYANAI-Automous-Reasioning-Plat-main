import test from "node:test";
import assert from "node:assert/strict";
import { fetchAllCheckRuns } from "./fetch-check-runs.mjs";

const repo = "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main";
const sha = "a".repeat(40);
const endpoint = `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`;
const response = (runs, link = null) => ({
  ok: true,
  headers: { get: name => name.toLowerCase() === "link" ? link : null },
  json: async () => ({ check_runs: runs }),
});

test("returns check runs from a single page", async () => {
  const calls = [];
  const runs = await fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async url => { calls.push(url); return response([{ id: 1 }]); },
  });
  assert.deepEqual(runs, [{ id: 1 }]);
  assert.deepEqual(calls, [endpoint]);
});

test("follows Link rel=next and collects every page", async () => {
  const second = endpoint + "&page=2";
  const calls = [];
  const runs = await fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async url => {
      calls.push(url);
      return url === endpoint
        ? response([{ id: 1 }], `<${second}>; rel="next", <${endpoint}>; rel="first"`)
        : response([{ id: 2 }]);
    },
  });
  assert.deepEqual(runs, [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(calls, [endpoint, second]);
});

test("does not silently accept a pagination link to another host or path", async () => {
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async () => response([], '<https://attacker.example/steal>; rel="next"'),
  }), /unexpected origin or path/);
});

test("rejects malformed API payloads", async () => {
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async () => ({ ok: true, headers: { get: () => null }, json: async () => ({}) }),
  }), /invalid response/);
});

test("rejects pagination loops", async () => {
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token",
    fetchImpl: async () => response([], `<${endpoint}>; rel="next"`),
  }), /pagination loop/);
});

test("aborts a stalled GitHub check-runs request at the configured deadline", async () => {
  await assert.rejects(fetchAllCheckRuns({
    repo,
    expectedSha: sha,
    token: "test-token",
    requestTimeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }),
  }), { name: "TimeoutError" });
});

test("rejects unbounded or invalid request timeouts", async () => {
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test-token", requestTimeoutMs: 0,
  }), /timeout must be an integer/);
});
