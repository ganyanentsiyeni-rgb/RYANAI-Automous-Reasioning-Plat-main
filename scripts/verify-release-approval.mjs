import { createHash } from "node:crypto";

const [approvalId, commitSha, targetEnvironment, workflowRunId] = process.argv.slice(2);
const fail = (message) => { console.error("Release approval rejected: " + message); process.exit(1); };
if (!/^[0-9a-f-]{36}$/i.test(approvalId ?? "")) fail("approval_id must be a UUID");
if (!/^[0-9a-f]{40}$/.test(commitSha ?? "")) fail("commit_sha must be a full lowercase 40-character SHA");
if (targetEnvironment !== "production") fail("this workflow only deploys production; approval must target production");
if (!/^\d+$/.test(workflowRunId ?? "")) fail("workflow run ID is required");
if (!process.env.RELEASE_EVIDENCE_DATABASE_URL) fail("RELEASE_EVIDENCE_DATABASE_URL secret is missing");

const { Pool } = await import("pg");
const pool = new Pool({
  connectionString: process.env.RELEASE_EVIDENCE_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10000,
  ssl: process.env.RELEASE_EVIDENCE_SSL === "require" ? { rejectUnauthorized: true } : undefined,
});
try {
  const result = await pool.query(
    `SELECT approval_id, release_id, commit_sha, branch, target_environment, provider_order,
            request_hash, requested_by, decided_by, status, expires_at, consumed_at
       FROM public.release_approvals WHERE approval_id = $1`,
    [approvalId],
  );
  if (result.rowCount !== 1) fail("approval does not exist (or approval migration is not applied)");
  const approval = result.rows[0];
  const expectedHash = createHash("sha256")
    .update([
      approval.release_id,
      String(commitSha).toLowerCase(),
      "main",
      targetEnvironment,
      "render,railway,vercel",
    ].join("\n"), "utf8")
    .digest("hex");
  const problems = [];
  if (approval.status !== "approved") problems.push("status is not approved");
  if (approval.consumed_at !== null) problems.push("approval has already been consumed");
  if (new Date(approval.expires_at).getTime() <= Date.now()) problems.push("approval has expired");
  if (String(approval.commit_sha).trim() !== commitSha) problems.push("source SHA does not match");
  if (approval.branch !== "main") problems.push("branch is not main");
  if (approval.target_environment !== targetEnvironment) problems.push("target environment does not match");
  if (JSON.stringify(approval.provider_order) !== JSON.stringify(["render", "railway", "vercel"])) problems.push("provider order does not match");
  if (String(approval.request_hash).trim() !== expectedHash) problems.push("canonical request hash does not match");
  if (!approval.decided_by || approval.decided_by === approval.requested_by) problems.push("independent human decision is missing");
  if (problems.length) fail(problems.join("; "));
  console.log(JSON.stringify({
    valid: true,
    approval_id: approval.approval_id,
    release_id: approval.release_id,
    commit_sha: String(approval.commit_sha).trim(),
    approved_by: approval.decided_by,\n    requested_by: approval.requested_by,\n    decision_model: "single-owner",
    target_environment: approval.target_environment,
    workflow_run_id: workflowRunId,
    single_use_consumption: "NOT_PERFORMED — manifest insertion must consume approval",
  }));
} finally {
  await pool.end();
}
