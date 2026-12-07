const API_ORIGIN = "https://api.github.com";
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_PROVENANCE_CONCURRENCY = 3;

function nextPageUrl(linkHeader, expectedUrl) {
  if (!linkHeader) return null;
  for (const entry of linkHeader.split(/,(?=\s*<)/)) {
    const match = entry.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/);
    if (!match || match[2] !== "next") continue;
    const candidate = new URL(match[1], expectedUrl);
    if (candidate.origin !== API_ORIGIN || candidate.pathname !== new URL(expectedUrl).pathname) {
      throw new Error("GitHub pagination link has an unexpected origin or path");
    }
    return candidate;
  }
  return null;
}

function validateRequestOptions(repo, token, timeout) {
  if (!/^[^/]+\/[^/]+$/.test(repo ?? "")) throw new Error("Invalid GITHUB_REPOSITORY");
  if (!token) throw new Error("GitHub token is required");
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60000) {
    throw new Error("GitHub request timeout must be an integer between 1 and 60000 milliseconds");
  }
}

function parseDetailsUrl(detailsUrl, repo) {
  let url;
  try { url = new URL(detailsUrl ?? ""); } catch { throw new Error("missing or invalid Actions job URL"); }
  if (url.origin !== "https://github.com") throw new Error("Actions job URL has an untrusted origin");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 7 || parts[2] !== "actions" || parts[3] !== "runs" || !/^\d+$/.test(parts[4])
      || parts[5] !== "job" || !/^\d+$/.test(parts[6])) {
    throw new Error("missing or invalid Actions job URL: it does not identify a job");
  }
  if ((parts[0] + "/" + parts[1]).toLowerCase() !== repo.toLowerCase()) {
    throw new Error("missing or invalid Actions job URL: it does not identify a job in the expected repository");
  }
  return { runId: Number(parts[4]), jobId: Number(parts[6]) };
}

function retryDelayMs(response, attempt, now = Date.now(), body = "") {
  const retryAfter = response?.headers?.get?.("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  const reset = Number(response?.headers?.get?.("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now);
  if (response?.status === 403 && /secondary rate limit|abuse detection/i.test(body)) return Math.max(60000, 1000 * (2 ** attempt));
  return Math.min(1000 * (2 ** attempt), 8000);
}

function isRetryableResponse(response, body = "") {
  const status = response?.status;
  if (status === 429 || status >= 500) return true;
  if (status !== 403) return false;
  const remaining = response.headers?.get?.("x-ratelimit-remaining");
  const retryAfter = response.headers?.get?.("retry-after");
  return remaining === "0" || Boolean(retryAfter)
    || /secondary rate limit|rate limit exceeded|abuse detection/i.test(body);
}

async function requestJson(url, { token, fetchImpl, requestTimeoutMs, maxRetries = DEFAULT_MAX_RETRIES, deadlineAt, responseCache }) {
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) {
    throw new Error("GitHub request maxRetries must be an integer between 0 and 5");
  }
  const cached = responseCache?.get(url);
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token,
    "x-github-api-version": "2022-11-28",
    ...(cached?.etag ? { "if-none-match": cached.etag } : {}),
  };
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(requestTimeoutMs) });
    } catch (error) {
      // A caller-configured timeout is a terminal failure, not a transient
      // network condition. Preserve the native TimeoutError for callers/tests.
      if (error?.name === "TimeoutError" || error?.name === "AbortError") throw error;
      lastError = error;
      if (attempt === maxRetries) break;
      const delay = Math.min(1000 * (2 ** attempt), 8000);
      if (Number.isFinite(deadlineAt) && Date.now() + delay >= deadlineAt) throw new Error("GitHub API network retry would exceed the CI evidence verification deadline");
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }
    if (response.status === 304 && cached) return { response: { ...response, headers: { get: name => response.headers?.get?.(name) ?? (name.toLowerCase() === "link" ? cached.link ?? null : null) } }, payload: cached.payload };
    if (response.ok) {
      const payload = await response.json();
      const etag = response.headers?.get?.("etag");
      if (etag && responseCache) responseCache.set(url, { etag, payload, link: response.headers?.get?.("link") ?? null });
      return { response, payload };
    }
    let body = "";
    try { if (typeof response.text === "function") body = await response.text(); } catch {}
    if (!isRetryableResponse(response, body) || attempt === maxRetries) {
      throw new Error("GitHub API returned " + response.status + (body ? ": " + body.slice(0, 500) : ""));
    }
    const delay = retryDelayMs(response, attempt, Date.now(), body);
    if (Number.isFinite(deadlineAt) && Date.now() + delay >= deadlineAt) throw new Error("GitHub API retry would exceed the CI evidence verification deadline");
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  throw new Error("GitHub API request failed after retries: " + (lastError?.message ?? "unknown network error"));
}

async function mapWithConcurrency(items, concurrency, mapper) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
    throw new Error("Provenance concurrency must be an integer between 1 and 10");
  }
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export async function fetchAllCheckRuns({ repo, expectedSha, token, fetchImpl = fetch, requestTimeoutMs = 15000, maxRetries = DEFAULT_MAX_RETRIES, deadlineAt, responseCache }) {
  if (!/^[0-9a-f]{40}$/.test(expectedSha ?? "")) throw new Error("Invalid expected commit SHA");
  validateRequestOptions(repo, token, requestTimeoutMs);
  const endpoint = new URL("/repos/" + repo + "/commits/" + expectedSha + "/check-runs?per_page=100", API_ORIGIN);
  const runs = [];
  const visited = new Set();
  let pageUrl = endpoint;
  while (pageUrl) {
    const url = pageUrl.toString();
    if (visited.has(url)) throw new Error("GitHub check-runs pagination loop detected");
    visited.add(url);
    const { response, payload } = await requestJson(url, { token, fetchImpl, requestTimeoutMs, maxRetries, deadlineAt, responseCache });
    if (!payload || !Array.isArray(payload.check_runs)) throw new Error("GitHub check-runs API returned an invalid response");
    runs.push(...payload.check_runs);
    const next = nextPageUrl(response.headers?.get?.("link"), endpoint);
    if (next && visited.has(next.toString())) throw new Error("GitHub check-runs pagination loop detected");
    pageUrl = next;
  }
  return runs;
}

export async function fetchCheckRunProvenance({
  repo, checks, token, fetchImpl = fetch, requestTimeoutMs = 15000,
  maxRetries = DEFAULT_MAX_RETRIES, concurrency = DEFAULT_PROVENANCE_CONCURRENCY,
  provenanceCache = new Map(), deadlineAt, responseCache,
}) {
  validateRequestOptions(repo, token, requestTimeoutMs);
  if (!Array.isArray(checks)) throw new Error("Checks must be an array");
  const inFlight = new Map();
  async function request(path) {
    const url = new URL(path, API_ORIGIN);
    if (url.origin !== API_ORIGIN || !url.pathname.startsWith("/repos/" + repo + "/actions/")) {
      throw new Error("Check provenance URL has an unexpected origin or repository path");
    }
    return (await requestJson(url.toString(), { token, fetchImpl, requestTimeoutMs, maxRetries, deadlineAt, responseCache })).payload;
  }
  return mapWithConcurrency(checks, concurrency, async check => {
    let identity;
    try { identity = parseDetailsUrl(check.details_url, repo); }
    catch (error) { return { ...check, provenance_error: error.message }; }
    try {
      let evidence = provenanceCache.get(identity.runId);
      if (!evidence) {
        let pending = inFlight.get(identity.runId);
        if (!pending) {
          pending = Promise.all([
            request("/repos/" + repo + "/actions/runs/" + identity.runId),
            request("/repos/" + repo + "/actions/runs/" + identity.runId + "/jobs?per_page=100"),
          ]);
          inFlight.set(identity.runId, pending);
        }
        try {
          const [workflowRun, jobsPayload] = await pending;
          evidence = { workflowRun, jobsPayload };
          const jobs = Array.isArray(jobsPayload.jobs) ? jobsPayload.jobs : [];
          if (workflowRun.status === "completed" && jobs.length > 0 && jobs.every(item => item.status === "completed")) provenanceCache.set(identity.runId, evidence);
        } finally {
          inFlight.delete(identity.runId);
        }
      }
      const { workflowRun, jobsPayload } = evidence;
      const job = Array.isArray(jobsPayload.jobs) ? jobsPayload.jobs.find(item => Number(item.id) === identity.jobId) : null;
      if (!job) throw new Error("job ID is absent from workflow run");
      return {
        ...check,
        workflow_path: workflowRun.path,
        workflow_run_sha: workflowRun.head_sha,
        workflow_run_id: workflowRun.id,
        job_id: job.id,
        job_name: job.name,
        job_run_id: job.run_id,
        job_head_sha: job.head_sha,
      };
    } catch (error) {
      return { ...check, provenance_error: error.message };
    }
  });
}
