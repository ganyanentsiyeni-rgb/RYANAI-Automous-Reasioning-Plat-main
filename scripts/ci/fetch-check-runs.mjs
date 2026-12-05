const API_ORIGIN = "https://api.github.com";

function nextPageUrl(linkHeader, expectedUrl) {
  if (!linkHeader) return null;
  const entries = linkHeader.split(/,(?=\\s*<)/);
  for (const entry of entries) {
    const match = entry.match(/<([^>]+)>\\s*;\\s*rel="([^"]+)"/);
    if (!match || match[2] !== "next") continue;
    const candidate = new URL(match[1], expectedUrl);
    if (candidate.origin !== API_ORIGIN || candidate.pathname !== new URL(expectedUrl).pathname) {
      throw new Error("GitHub pagination link has an unexpected origin or path");
    }
    return candidate;
  }
  return null;
}

export async function fetchAllCheckRuns({
  repo,
  expectedSha,
  token,
  fetchImpl = fetch,
  requestTimeoutMs = 15_000,
}) {
  if (!/^[^/]+\\/[^/]+$/.test(repo ?? "")) throw new Error("Invalid GITHUB_REPOSITORY");
  if (!/^[0-9a-f]{40}$/.test(expectedSha ?? "")) throw new Error("Invalid expected commit SHA");
  if (!token) throw new Error("GitHub token is required");
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 60_000) {
    throw new Error("GitHub request timeout must be an integer between 1 and 60000 milliseconds");
  }

  const endpoint = new URL(`/repos/${repo}/commits/${expectedSha}/check-runs?per_page=100`, API_ORIGIN);
  const runs = [];
  const visited = new Set();
  let pageUrl = endpoint;

  while (pageUrl) {
    const url = pageUrl.toString();
    if (visited.has(url)) throw new Error("GitHub check-runs pagination loop detected");
    visited.add(url);

    const response = await fetchImpl(url, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!response.ok) throw new Error(`GitHub check-runs API returned ${response.status}`);

    const payload = await response.json();
    if (!payload || !Array.isArray(payload.check_runs)) {
      throw new Error("GitHub check-runs API returned an invalid response");
    }
    runs.push(...payload.check_runs);
    const next = nextPageUrl(response.headers.get("link"), endpoint);
    pageUrl = next && !visited.has(next.toString()) ? next : next ? (() => { throw new Error("GitHub check-runs pagination loop detected"); })() : null;
  }

  return runs;
}
