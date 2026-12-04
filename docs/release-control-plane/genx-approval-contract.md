# Gen-X provider release approval contract

## Why this is separate
The phase-1 SecurityApproval contract is restricted to kali_lab_scan and remediation_review, with environments limited to isolated Kali and staging. It explicitly excludes production. It must not be repurposed for provider deployment authorization.

Provider releases therefore use a separate ReleaseApproval record. This additive schema contract does not apply migrations, issue approvals, or enable deployments.

## Approval binding
A release approval binds the release ID, exact source SHA, branch, target environment (staging or production), canonical provider order (render, railway, vercel), SHA-256 request hash, requesting human, distinct deciding human, expiry and one-time consumption timestamps.

The request hash is SHA-256 over UTF-8 values separated by LF:
release_id\ncommit_sha\nbranch\ntarget_environment\nrender,railway,vercel

## Database invariants
- New approval rows must start pending.
- A decision is one-way: pending to approved or rejected.
- The requester cannot approve their own request.
- Decisions cannot be edited after they are made.
- A manifest insert must reference an approved, unexpired, unused approval whose candidate fields and request hash exactly match the manifest.
- The manifest insert locks and consumes the approval in the same transaction. A failed manifest insert rolls back consumption.
- Approval records are retained for audit and inaccessible to browser roles.

## Still required before release activation
1. Add authenticated owner request and independent human decision routes with Gen-X policy evaluation and audit events.
2. Add atomic server-side approval consumption and evidence-ledger approval_verified event integration.
3. Add negative and concurrency integration tests against disposable PostgreSQL.
4. Wire the immutable manifest into all three provider jobs and close alternate deployment paths.
5. Run required CI/security checks on the exact candidate SHA.

No production migration, approval issuance, workflow dispatch, provider configuration, or deployment is authorized by this schema change.
