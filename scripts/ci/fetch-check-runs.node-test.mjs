import test from "node:test";
import assert from "node:assert/strict";
import { fetchAllCheckRuns, fetchCheckRunProvenance } from "./fetch-check-runs.mjs";

const repo = "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main";
const sha = "a".repeat(40);
const headers = values => ({ get: name => values[name.toLowerCase()] ?? null });
const response = ({ status = 200, payload = {}, headerValues = {}, body = "" } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: headers(headerValues),
  json: async () => payload,
  text: async () => body,
});
const check = (index, runId = 100 + index) => ({
  id: index, name: "Check " + index,
  details_url: `https://github.com/${repo}/actions/runs/${runId}/job/${200 + index}`,
});

test("check-runs request retries 429 using Retry-After and then succeeds", async () => {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  try {
    let calls = 0;
    const result = await fetchAllCheckRuns({
      repo, expectedSha: sha, token: "test",
      fetchImpl: async () => ++calls === 1
        ? response({ status: 429, headerValues: { "retry-after": "0" } })
        : response({ payload: { check_runs: [{ id: 1 }] } }),
    });
    assert.equal(calls, 2);
    assert.deepEqual(result, [{ id: 1 }]);
  } finally { globalThis.setTimeout = original; }
});

test("provenance request retries HTTP-date Retry-After and x-ratelimit-reset responses", async () => {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  try {
    let calls = 0;
    const result = await fetchCheckRunProvenance({
      repo, checks: [check(1, 123)], token: "test",
      fetchImpl: async url => {
        calls++;
        if (calls === 1) return response({ status: 403, headerValues: { "retry-after": new Date(Date.now()).toUTCString() } });
        if (calls === 2) return response({ status: 429, headerValues: { "x-ratelimit-reset": String(Math.floor(Date.now() / 1000)) } });
        if (url.endsWith("/actions/runs/123")) return response({ payload: { id: 123, path: ".github/workflows/ci.yml", head_sha: sha } });
        return response({ payload: { jobs: [{ id: 201, run_id: 123, name: "Check 1", head_sha: sha }] } });
      },
    });
    assert.equal(calls, 4);
    assert.equal(result[0].provenance_error, undefined);
    assert.equal(result[0].job_id, 201);
  } finally { globalThis.setTimeout = original; }
});

test("provenance retries transient server errors with a bounded attempt count per endpoint", async () => {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  try {
    const callsByUrl = new Map();
    const result = await fetchCheckRunProvenance({
      repo, checks: [check(1, 123)], token: "test", maxRetries: 2,
      fetchImpl: async url => {
        callsByUrl.set(url, (callsByUrl.get(url) ?? 0) + 1);
        return response({ status: 503, body: "temporarily unavailable" });
      },
    });
    assert.equal(callsByUrl.size, 2, "workflow-run and jobs endpoints are fetched independently");
    assert.ok([...callsByUrl.values()].every(calls => calls === 3), "each endpoint gets one initial attempt and two retries");
  } finally { globalThis.setTimeout = original; }
});

test("provenance retries transient server errors and fails after bounded attempts", async () => {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  try {
    let calls = 0;
    const result = await fetchCheckRunProvenance({
      repo, checks: [check(1, 123)], token: "test", maxRetries: 2,
      fetchImpl: async () => { calls++; return response({ status: 503, body: "temporarily unavailable" }); },
    });
    assert.equal(calls, 6, "workflow-run and jobs endpoints each get one initial attempt and two retries");
    assert.match(result[0].provenance_error, /503/);
  } finally { globalThis.setTimeout = original; }
});

test("provenance concurrency is bounded across distinct workflow runs", async () => {
  let active = 0;
  let maximum = 0;
  const checks = Array.from({ length: 12 }, (_, index) => check(index, 900 + index));
  const result = await fetchCheckRunProvenance({
    repo, checks, token: "test", concurrency: 2,
    fetchImpl: async url => {
      active++;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      const parsed = new URL(url);
      const runId = Number(parsed.pathname.match(/runs\/(\d+)/)?.[1]);
      if (parsed.pathname.endsWith("/jobs")) {
        return response({ payload: { jobs: [{ id: 200 + (runId - 900), run_id: runId, name: "Check " + (runId - 900), head_sha: sha }] } });
      }
      return response({ payload: { id: runId, path: ".github/workflows/ci.yml", head_sha: sha } });
    },
  });
  assert.equal(result.length, 12);
  assert.ok(maximum <= 4, "two checks at a time may each request a run and jobs endpoint");
  assert.ok(maximum > 1, "test must observe overlapping requests");
  assert.ok(result.every(item => item.provenance_error === undefined));
});

test("provenance caches workflow-run and jobs requests for checks sharing a run", async () => {
  let calls = 0;
  const shared = check(1, 123);
  const result = await fetchCheckRunProvenance({
    repo, checks: Array.from({ length: 8 }, () => shared), token: "test",
    fetchImpl: async url => {
      calls++;
      if (url.endsWith("/actions/runs/123")) {
        return response({ payload: { id: 123, path: ".github/workflows/ci.yml", head_sha: sha } });
      }
      return response({ payload: { jobs: [{ id: 201, run_id: 123, name: "Check 1", head_sha: sha }] } });
    },
  });
  assert.equal(calls, 2, "one workflow-run request and one jobs request should serve all checks");
  assert.equal(result.length, 8);
  assert.ok(result.every(item => item.provenance_error === undefined));
});

test("in-flight provenance requests remain shared across the full batch for nonterminal runs", async () => {
  let calls = 0;
  const checks = Array.from({ length: 8 }, (_, index) => check(index, 123));
  const jobs = checks.map((item, index) => ({
    id: 200 + index, run_id: 123, name: item.name, head_sha: sha,
  }));
  const result = await fetchCheckRunProvenance({
    repo, checks, token: "test", concurrency: 3,
    fetchImpl: async url => {
      calls++;
      if (url.endsWith("/actions/runs/123")) {
        return response({ payload: { id: 123, status: "in_progress", path: ".github/workflows/ci.yml", head_sha: sha } });
      }
      return response({ payload: { jobs } });
    },
  });
  assert.equal(calls, 2, "one workflow-run request and one jobs request should serve every check in the batch");
  assert.equal(result.length, 8);
  assert.ok(result.every((item, index) => item.provenance_error === undefined && item.job_id === 200 + index));
});

test("non-rate-limited client errors are not retried", async () => {
  const callsByUrl = new Map();
  const result = await fetchCheckRunProvenance({
    repo, checks: [check(1, 123)], token: "test",
    fetchImpl: async url => {
      callsByUrl.set(url, (callsByUrl.get(url) ?? 0) + 1);
      return response({ status: 404, body: "not found" });
    },
  });
  assert.equal(callsByUrl.size, 2, "both provenance endpoints are requested");
  assert.ok([...callsByUrl.values()].every(calls => calls === 1), "ordinary 404 responses are not retried");
});

test("rejects invalid concurrency and preserves pagination origin/path checks", async () => {
  await assert.rejects(fetchCheckRunProvenance({ repo, checks: [], token: "test", concurrency: 0 }), /concurrency/);
  await assert.rejects(fetchAllCheckRuns({
    repo, expectedSha: sha, token: "test",
    fetchImpl: async () => response({ payload: { check_runs: [] }, headerValues: {
      link: '<https://attacker.example/repos/x/y/commits/a/check-runs?page=2>; rel="next"',
    } }),
  }), /unexpected origin or path/);
});


test("ETag revalidation reuses a cached check-runs response on HTTP 304", async () => {
  const responseCache = new Map();
  let calls = 0;
  let conditionalHeader;
  const fetchImpl = async (_url, options) => {
    calls++;
    conditionalHeader = options.headers["if-none-match"];
    if (calls === 1) return response({ payload: { check_runs: [{ id: 7 }] }, headerValues: { etag: "\"checks-v1\"" } });
    return response({ status: 304 });
  };
  const first = await fetchAllCheckRuns({ repo, expectedSha: sha, token: "test", fetchImpl, responseCache });
  const second = await fetchAllCheckRuns({ repo, expectedSha: sha, token: "test", fetchImpl, responseCache });
  assert.deepEqual(first, [{ id: 7 }]);
  assert.deepEqual(second, first);
  assert.equal(conditionalHeader, "\"checks-v1\"");
  assert.equal(calls, 2);
});

test("terminal workflow provenance is cached across polling invocations", async () => {
  const provenanceCache = new Map();
  let calls = 0;
  const fetchImpl = async url => {
    calls++;
    if (url.endsWith("/actions/runs/123")) return response({ payload: { id: 123, status: "completed", path: ".github/workflows/ci.yml", head_sha: sha } });
    return response({ payload: { jobs: [{ id: 201, run_id: 123, name: "Check 1", head_sha: sha, status: "completed" }] } });
  };
  const first = await fetchCheckRunProvenance({ repo, checks: [check(1, 123)], token: "test", fetchImpl, provenanceCache });
  const second = await fetchCheckRunProvenance({ repo, checks: [check(1, 123)], token: "test", fetchImpl, provenanceCache });
  assert.equal(calls, 2);
  assert.equal(provenanceCache.size, 1);
  assert.equal(first[0].job_id, second[0].job_id);
});

test("secondary rate limits without headers wait at least 60 seconds", async () => {
  const original = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (fn, ms) => { delays.push(ms); fn(); return 0; };
  try {
    let calls = 0;
    await fetchAllCheckRuns({
      repo, expectedSha: sha, token: "test", maxRetries: 1,
      fetchImpl: async () => {
        calls++;
        return calls === 1 ? response({ status: 403, body: "secondary rate limit" }) : response({ payload: { check_runs: [] } });
      },
    });
    assert.deepEqual(delays, [60000]);
  } finally { globalThis.setTimeout = original; }
});
