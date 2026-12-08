import test from "node:test";
import assert from "node:assert/strict";
import { latestStatusesByContext, validateCommitStatuses } from "./require-latest-successful-commit-statuses.mjs";

const required = ["RyanAI required CI"];
const status = (id, context, created_at, state) => ({ id, context, created_at, state });

test("required repository CI status must pass", () => {
  assert.deepEqual(validateCommitStatuses([
    status(1, required[0], "2026-11-29T10:00:00Z", "success")
  ], required), []);
});

test("latest required CI failure blocks even when an older attempt succeeded", () => {
  const statuses = [
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, required[0], "2026-11-29T11:00:00Z", "failure")
  ];
  assert.match(validateCommitStatuses(statuses, required)[0], /failure/);
});

test("missing required CI context blocks", () => {
  assert.match(validateCommitStatuses([], required)[0], /missing/);
});

test("Vercel, Render, and Railway deployment failures are isolated from CI", () => {
  const statuses = [
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, "Vercel – ryanai-web", "2026-11-29T10:00:00Z", "failure"),
    status(3, "Render – ryanai-api-u2eb", "2026-11-29T10:00:00Z", "failure"),
    status(4, "Railway – ryanai-api", "2026-11-29T10:00:00Z", "error")
  ];
  assert.deepEqual(validateCommitStatuses(statuses, required), []);
});

test("legacy required inventories cannot re-introduce Vercel, Render, or Railway deployment gates", () => {
  const legacyRequired = [
    "Vercel – ryanai-web",
    "Render – ryanai-api-u2eb",
    "Railway – ryanai-api",
    "RyanAI required CI"
  ];
  const statuses = [
    status(1, legacyRequired[0], "2026-11-29T10:00:00Z", "failure"),
    status(2, legacyRequired[1], "2026-11-29T10:00:00Z", "failure"),
    status(3, legacyRequired[2], "2026-11-29T10:00:00Z", "error"),
    status(4, legacyRequired[3], "2026-11-29T10:00:00Z", "success")
  ];
  assert.deepEqual(validateCommitStatuses(statuses, legacyRequired), []);
});

test("unknown additional provider failure remains blocking", () => {
  const statuses = [
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, "unknown-provider", "2026-11-29T10:00:00Z", "failure")
  ];
  assert.match(validateCommitStatuses(statuses, required).join(" "), /unknown-provider/);
});

test("latest timestamp wins and id breaks ties", () => {
  const latest = latestStatusesByContext([
    status(1, required[0], "2026-11-29T10:00:00Z", "failure"),
    status(2, required[0], "2026-11-29T10:00:00Z", "success")
  ]);
  assert.equal(latest.get(required[0]).id, 2);
});

test("hosting deployment contexts are not catalogued as required release statuses", async () => {
  const fs = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { dirname, resolve } = await import("node:path");
  const here = dirname(fileURLToPath(import.meta.url));
  const contexts = JSON.parse(fs.readFileSync(resolve(here, "required-release-status-contexts.json"), "utf8"));
  assert.deepEqual(contexts, []);
});
