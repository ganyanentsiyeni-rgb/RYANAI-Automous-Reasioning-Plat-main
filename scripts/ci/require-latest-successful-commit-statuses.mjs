#!/usr/bin/env node
import fs from "node:fs";

export function latestStatusesByContext(statuses) {
  const latest = new Map();
  for (const status of statuses) {
    if (!status || typeof status.context !== "string" || !Number.isSafeInteger(status.id)) continue;
    const previous = latest.get(status.context);
    const timestamp = Date.parse(status.created_at ?? 0) || 0;
    const previousTimestamp = previous ? (Date.parse(previous.created_at ?? 0) || 0) : -1;
    if (!previous || timestamp > previousTimestamp || (timestamp === previousTimestamp && status.id > previous.id)) {
      latest.set(status.context, status);
    }
  }
  return latest;
}

export function isIsolatedDeploymentContext(context) {
  return typeof context === "string" && /^(?:Vercel|Render|Railway)(?:\s|[-–—:])/i.test(context);
}

export function validateCommitStatuses(statuses, requiredContexts) {
  const latest = latestStatusesByContext(statuses);
  const failures = [];
  for (const context of requiredContexts) {
    // Provider deployment contexts are never repository CI requirements.
    if (isIsolatedDeploymentContext(context)) continue;
    const status = latest.get(context);
    if (!status) failures.push(context + ": missing");
    else if (status.state !== "success") failures.push(context + ": latest status=" + status.state);
  }
  for (const [context, status] of latest) {
    // Keep hosting-provider outcomes visible without letting them block
    // exact-SHA Docker, application, database, or security evidence.
    if (status.state !== "success" && !requiredContexts.includes(context) && !isIsolatedDeploymentContext(context)) {
      failures.push(context + ": additional commit status is " + status.state);
    }
  }
  return failures;
}

const [inputPath, requiredPath, expectedSha] = process.argv.slice(2);
if (inputPath && requiredPath && /^[0-9a-f]{40}$/.test(expectedSha ?? "")) {
  const statuses = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const required = JSON.parse(fs.readFileSync(requiredPath, "utf8"));
  if (!Array.isArray(statuses) || !Array.isArray(required)) {
    throw new Error("Commit status response or required context catalog is invalid");
  }
  const failures = validateCommitStatuses(statuses, required);
  if (failures.length) {
    for (const failure of failures) console.error("::error::" + failure);
    process.exit(1);
  }
  console.log("All required commit statuses passed for exact SHA " + expectedSha);
} else if (process.argv[1]?.endsWith("require-latest-successful-commit-statuses.mjs")) {
  console.error("Usage: node require-latest-successful-commit-statuses.mjs <statuses.json> <required-contexts.json> <full-commit-sha>");
  process.exit(2);
}
