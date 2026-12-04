# Authenticated Gen-X release approval API

The provider release approval API is deliberately a decision-recording boundary, not a deploy endpoint.

## Routes

- \`GET /api/release-approvals\`: verified owner-only view of pending, unexpired requests.
- \`POST /api/release-approvals\`: creates a 15-minute pending request for one exact 40-character SHA on \`main\`, target environment, and canonical provider order (Render, Railway, Vercel).
- \`POST /api/release-approvals/:approvalId/decision\`: a different verified owner may approve or reject with a reason and a request-specific typed phrase (\`APPROVE RELEASE <releaseId>\` or \`REJECT RELEASE <releaseId>\`).

Both operations require a Supabase-verified human owner session. An agent/service actor is rejected even if it has owner metadata. Gen-X has explicit rules for recording these owner actions; those rules do not authorize GitHub workflow dispatch or provider deployment.

## Atomicity and evidence

The approval row mutation and append-only \`jarvis_audit_events\` hash-chain event are committed in one Prisma transaction. Decision uses a conditional update on pending status, requester inequality, expiry and unused state; concurrent or replayed decisions lose the compare-and-set and return conflict.

The release-manifest database trigger remains the final authority: it locks the matching approved row, checks the exact request hash/candidate/approver/expiry and consumes it in the same transaction as manifest insertion.

## Operational boundary

This API does not dispatch workflows, create manifests, apply migrations, or deploy providers. It does not establish that a candidate SHA is currently main; the existing GitHub dispatch verifier must still perform that exact-main check. The provider release workflow and evidence integration remain separate required work.


## Push Deploy workflow preflight

The production Push Deploy workflow now requires the approval UUID and runs `scripts/verify-release-approval.mjs` before the exact-SHA release gate. It checks the approval record read-only against the workflow's requested SHA and production target. Missing database credentials/table, invalid status, expiry, prior consumption, SHA mismatch, incorrect provider order/hash, or missing independent approver fails the job.

This does **not** consume the approval and therefore is not a single-use deployment authorization. A later workflow run could reuse the same approved row until manifest insertion atomically consumes it. The current provider-native source builds are also not proven to share immutable OCI digests. Keep production activation blocked pending manifest-backed artifact/evidence integration and replay/concurrency tests.


## Workflow dispatch input semantics

The `approval_id` dispatch input is optional at the form level so a non-deploy (`NO`) workflow run does not require an approval UUID. When `PUSH DEPLOY` is selected, the approval verification job is enabled and the verifier rejects an absent or malformed UUID. The exact-SHA gate depends on both CI/CD and approval verification; each provider job depends on that gate.
