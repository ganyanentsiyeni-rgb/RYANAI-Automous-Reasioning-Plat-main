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
