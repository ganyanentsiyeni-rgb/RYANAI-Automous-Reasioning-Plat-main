#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CANONICAL_REPOSITORY =
  'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main';

const SHA = /^[a-f0-9]{40}$/i;

function latestHumanReviews(reviews, authorLogin) {
  const latest = new Map();
  for (const review of reviews) {
    const login = review?.user?.login;
    // Unknown actor types are not humans. Bot, GitHub App and author reviews
    // can never satisfy the independent-human requirement.
    if (!login || review.user?.type !== 'User' ||
        login.toLowerCase() === authorLogin.toLowerCase()) continue;
    const state = String(review.state ?? '').toUpperCase();
    if (state === 'PENDING') continue;
    const submittedAt = Date.parse(String(review.submitted_at ?? ''));
    if (!Number.isFinite(submittedAt)) {
      throw new Error('Fail closed: a human review has no valid submitted_at timestamp.');
    }
    const prior = latest.get(login.toLowerCase());
    if (!prior || submittedAt > prior.submittedAt) {
      latest.set(login.toLowerCase(), { state, commitId: review.commit_id, submittedAt });
    }
  }
  return [...latest.values()];
}

/**
 * Pure decision function shared by the live gate and adversarial unit tests.
 * Only a latest, non-author GitHub User approval on the exact current head counts.
 */
export function evaluateHumanGateEvidence({ eventPull, currentPull, reviews, reviewThreads }) {
  const fail = reason => ({ pass: false, reason });
  const number = eventPull?.number;
  const eventSha = eventPull?.head?.sha;
  const currentSha = currentPull?.head?.sha;
  const author = currentPull?.user?.login;
  if (!Number.isSafeInteger(number) || number < 1 || currentPull?.number !== number || !SHA.test(String(eventSha ?? '')) ||
      !SHA.test(String(currentSha ?? '')) || !author) {
    return fail('PR identity, author, or full head SHA is missing.');
  }
  if (currentPull.state !== 'open') return fail('The pull request is not open.');
  if (currentPull.draft === true) return fail('Draft pull requests cannot pass the human approval gate.');
  if (currentPull.base?.ref !== 'main' ||
      currentPull.head?.repo?.full_name !== CANONICAL_REPOSITORY) {
    return fail('The pull request base or head repository is not canonical.');
  }
  if (eventSha.toLowerCase() !== currentSha.toLowerCase()) {
    return fail('The event head is stale; a fresh event for the current PR head is required.');
  }

  let humanReviews;
  try {
    humanReviews = latestHumanReviews(reviews, author);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Human review provenance is incomplete.');
  }
  const currentHead = currentSha.toLowerCase();
  const latestChanges = humanReviews.filter(review =>
    review.commitId?.toLowerCase() === currentHead && review.state === 'CHANGES_REQUESTED');
  if (latestChanges.length) {
    return fail(`${latestChanges.length} independent human reviewer(s) requested changes on the current head.`);
  }
  const approvals = humanReviews.filter(review =>
    review.commitId?.toLowerCase() === currentHead && review.state === 'APPROVED');
  if (!approvals.length) {
    return fail(`One independent human approval on exact head SHA ${currentSha} is required.`);
  }
  if (!Array.isArray(reviewThreads)) return fail('Review-thread evidence is missing.');
  const unresolved = reviewThreads.filter(thread => thread?.isResolved !== true).length;
  if (unresolved) return fail(`${unresolved} review thread(s) remain unresolved.`);
  return { pass: true, headSha: currentSha, approvingReviewers: approvals.length, resolvedThreads: reviewThreads.length };
}

async function apiJson(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status}).`);
  return payload;
}

async function fetchAllReviews(repo, number, token) {
  const reviews = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = await apiJson(
      `https://api.github.com/repos/${repo}/pulls/${number}/reviews?per_page=100&page=${page}`,
      token,
    );
    if (!Array.isArray(batch)) throw new Error('Fail closed: GitHub returned malformed review data.');
    reviews.push(...batch);
    if (batch.length < 100) return reviews;
  }
  throw new Error('Fail closed: review pagination exceeded the safety limit.');
}

async function fetchAllReviewThreads(repo, number, token) {
  const [owner, name] = repo.split('/');
  const query = `
    query($owner: String!, $repo: String!, $number: Int!, $after: String) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          reviewThreads(first: 100, after: $after) {
            nodes { isResolved }
            pageInfo { hasNextPage endCursor }
          }
        }
      }
    }
  `;
  const threads = [];
  let after = null;
  for (let page = 0; page < 20; page += 1) {
    const payload = await apiJson('https://api.github.com/graphql', token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { owner, repo: name, number, after } }),
    });
    if (payload?.errors?.length) throw new Error('Fail closed: GitHub review-thread query returned errors.');
    const connection = payload?.data?.repository?.pullRequest?.reviewThreads;
    if (!connection || !Array.isArray(connection.nodes) || !connection.pageInfo) {
      throw new Error('Fail closed: GitHub review-thread evidence is unavailable.');
    }
    threads.push(...connection.nodes);
    if (!connection.pageInfo.hasNextPage) return threads;
    if (!connection.pageInfo.endCursor) throw new Error('Fail closed: review-thread pagination cursor is missing.');
    after = connection.pageInfo.endCursor;
  }
  throw new Error('Fail closed: review-thread pagination exceeded the safety limit.');
}

export async function verifyHumanGate({ event, repository, token }) {
  if (repository !== CANONICAL_REPOSITORY || !token) {
    throw new Error('Fail closed: canonical repository or read-only GitHub token is unavailable.');
  }
  const eventPull = event?.pull_request;
  if (!eventPull?.number || !eventPull?.head?.sha) {
    throw new Error('Fail closed: pull-request event payload is incomplete.');
  }
  const base = `https://api.github.com/repos/${CANONICAL_REPOSITORY}`;
  const number = eventPull.number;
  const currentPull = await apiJson(`${base}/pulls/${number}`, token);
  const [reviews, reviewThreads] = await Promise.all([
    fetchAllReviews(CANONICAL_REPOSITORY, number, token),
    fetchAllReviewThreads(CANONICAL_REPOSITORY, number, token),
  ]);
  // Re-read after collecting evidence to close the push-during-evaluation race.
  const finalPull = await apiJson(`${base}/pulls/${number}`, token);
  if (finalPull?.head?.sha?.toLowerCase() !== currentPull?.head?.sha?.toLowerCase()) {
    throw new Error('Fail closed: PR head changed while HumanGate evidence was being evaluated.');
  }
  const result = evaluateHumanGateEvidence({ eventPull, currentPull: finalPull, reviews, reviewThreads });
  if (!result.pass) throw new Error(`BLOCKED: ${result.reason}`);
  return result;
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!eventPath || !repository || !token) {
    throw new Error('Fail closed: GitHub Actions event, repository, or token context is missing.');
  }
  const event = JSON.parse(await readFile(eventPath, 'utf8'));
  const result = await verifyHumanGate({ event, repository, token });
  console.log(`PASS: ${result.approvingReviewers} independent human approval(s) are bound to exact head ${result.headSha}; all ${result.resolvedThreads} review thread(s) are resolved.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'HumanGate failed closed.');
    process.exitCode = 1;
  });
}
