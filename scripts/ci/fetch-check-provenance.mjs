const API_ORIGIN = "https://api.github.com";

export function parseJobDetailsUrl(detailsUrl, repo) {
  let url;
  try { url = new URL(detailsUrl); } catch { throw new Error("check has no valid Actions job details URL"); }
  if (url.origin !== "https://github.com") throw new Error("check details URL has an untrusted origin");
  const match = url.pathname.match(/^\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/job\/(\d+)\/?$/);
  if (!match || match[1].toLowerCase() !== repo.toLowerCase()) {
    throw new Error("check details URL does not identify a job in the expected repository");
  }
  return { runId: Number(match[2]), jobId: Number(match[3]) };
}

export function validateRuntimeProvenance({ check, job, workflowRun, expectedContext, expectedWorkflow, expectedSha, expectedRunId, expectedJobId }) {
  const failures = [];
  if (check.name !== expectedContext) failures.push("check context does not match trusted producer inventory");
  if (job.id !== expectedJobId) failures.push("Actions job ID does not match check details URL");
  if (job.run_id !== expectedRunId) failures.push("job run ID does not match check details URL");
  if (workflowRun.id !== expectedRunId) failures.push("workflow run ID does not match check details URL");
  if (job.name !== check.name) failures.push("Actions job name does not match required check context");
  if (workflowRun.head_sha !== expectedSha) failures.push("workflow run SHA does not match candidate SHA");
  if (workflowRun.path !== expectedWorkflow) failures.push("workflow path does not match trusted producer inventory");
  return failures;
}

export async function fetchCheckProvenance({ check, repo, token, expectedContext, expectedWorkflow, expectedSha, fetchImpl = fetch }) {
  const { runId, jobId } = parseJobDetailsUrl(check.details_url, repo);
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token,
    "x-github-api-version": "2022-11-28",
  };
  async function get(path) {
    const response = await fetchImpl(API_ORIGIN + path, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("GitHub Actions provenance API returned " + response.status + " for " + path);
    return response.json();
  }
  const job = await get("/repos/" + repo + "/actions/jobs/" + jobId);
  const workflowRun = await get("/repos/" + repo + "/actions/runs/" + runId);
  return validateRuntimeProvenance({ check, job, workflowRun, expectedContext: expectedContext ?? check.name, expectedWorkflow, expectedSha, expectedRunId: runId, expectedJobId: jobId });
}
