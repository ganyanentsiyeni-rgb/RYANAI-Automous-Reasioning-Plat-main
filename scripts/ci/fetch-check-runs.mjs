const API_ORIGIN = "https://api.github.com";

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
  if (parts.length !== 7 || (parts[0] + "/" + parts[1]).toLowerCase() !== repo.toLowerCase()
      || parts[2] !== "actions" || parts[3] !== "runs" || !/^\d+$/.test(parts[4])
      || parts[5] !== "job" || !/^\d+$/.test(parts[6])) {
    throw new Error("Actions job URL does not identify a job in the expected repository");
  }
  return { runId: Number(parts[4]), jobId: Number(parts[6]) };
}

export async function fetchAllCheckRuns({ repo, expectedSha, token, fetchImpl = fetch, requestTimeoutMs = 15000 }) {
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
    const response = await fetchImpl(url, {
      headers: { accept: "application/vnd.github+json", authorization: "Bearer " + token, "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!response.ok) throw new Error("GitHub check-runs API returned " + response.status);
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.check_runs)) throw new Error("GitHub check-runs API returned an invalid response");
    runs.push(...payload.check_runs);
    const next = nextPageUrl(response.headers.get("link"), endpoint);
    if (next && visited.has(next.toString())) throw new Error("GitHub check-runs pagination loop detected");
    pageUrl = next;
  }
  return runs;
}

export async function fetchCheckRunProvenance({
  repo,
  checks,
  token,
  fetchImpl = fetch,
  requestTimeoutMs = 15_000,
}) {
  if (!/^[^/]+\/[^/]+$/.test(repo ?? "")) throw new Error("Invalid GITHUB_REPOSITORY");
  if (!token) throw new Error("GitHub token is required");
  const cache = new Map();
  const request = async (url) => {
    const parsed = new URL(url, API_ORIGIN);
    if (parsed.origin !== API_ORIGIN || !parsed.pathname.startsWith("/repos/" + repo + "/actions/")) {
      throw new Error("Check provenance URL has an unexpected origin or repository path");
    }
    const response = await fetchImpl(parsed.toString(), {
export async function fetchCheckRunProvenance({ repo, checks, token, fetchImpl = fetch, requestTimeoutMs = 15000 }) {
  validateRequestOptions(repo, token, requestTimeoutMs);
  const cache = new Map();
  async function request(path) {
    const url = new URL(path, API_ORIGIN);
    if (url.origin !== API_ORIGIN || !url.pathname.startsWith("/repos/" + repo + "/actions/")) {
      throw new Error("Check provenance URL has an unexpected origin or repository path");
    }
    const response = await fetchImpl(url.toString(), {
      headers: { accept: "application/vnd.github+json", authorization: "Bearer " + token, "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!response.ok) throw new Error("GitHub Actions provenance API returned " + response.status);
    return response.json();
  };
  return Promise.all(checks.map(async (check) => {
    let details;
    try { details = new URL(check.details_url ?? ""); } catch { return { ...check, provenance_error: "missing or invalid Actions job URL" }; }
    const match = details.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)\/job\/(\d+)$/);
    if (details.origin !== "https://github.com" || !match || match[1] + "/" + match[2] !== repo) {
      return { ...check, provenance_error: "missing or invalid Actions job URL" };
    }
    const [, , , runId, jobId] = match;
    let data = cache.get(runId);
    if (!data) {
      data = (async () => {
        const [run, jobs] = await Promise.all([
          request(API_ORIGIN + "/repos/" + repo + "/actions/runs/" + runId),
          request(API_ORIGIN + "/repos/" + repo + "/actions/runs/" + runId + "/jobs?per_page=100"),
        ]);
        return { run, jobs };
      })();
      cache.set(runId, data);
    }
    const { run, jobs } = await data;
    const job = Array.isArray(jobs.jobs) ? jobs.jobs.find(item => String(item.id) === jobId) : null;
    if (!job) return { ...check, provenance_error: "job ID is absent from workflow run" };
    return {
      ...check,
      workflow_path: run.path,
      workflow_run_sha: run.head_sha,
      workflow_run_id: run.id,
      job_id: job.id,
      job_name: job.name,
      job_run_id: job.run_id,
      job_head_sha: job.head_sha,
    };
  }
  return Promise.all(checks.map(async check => {
    let identity;
    try { identity = parseDetailsUrl(check.details_url, repo); }
    catch (error) { return { ...check, provenance_error: error.message }; }
    try {
      let pending = cache.get(identity.runId);
      if (!pending) {
        pending = Promise.all([
          request("/repos/" + repo + "/actions/runs/" + identity.runId),
          request("/repos/" + repo + "/actions/runs/" + identity.runId + "/jobs?per_page=100"),
        ]);
        cache.set(identity.runId, pending);
      }
      const [workflowRun, jobsPayload] = await pending;
      const job = Array.isArray(jobsPayload.jobs) ? jobsPayload.jobs.find(item => Number(item.id) === identity.jobId) : null;
      if (!job) throw new Error("job ID from check details URL is absent from workflow run");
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
  }));
}
