# RyanAI Comms — GitHub App PR inspection design

## Status

Preparation only. This document does not enable the GitHub App, create credentials, change runtime configuration, submit a review, or deploy anything.

## Canonical target

- Repository: `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`
- GitHub App: `RyanAI Comms GitHub Approvals`
- App ID: `5864885`
- Installation ID: not yet independently verified; retrieve it from the GitHub App installation details before configuring the backend.
- Expected installation permissions: repository Metadata (read) and Pull requests (read) only. The App is not a human reviewer.
- Repository selection: only the canonical repository.
- Installation state at preparation time: suspended by the owner.

## Required execution sequence

1. Accept only a Comms approval event that has passed the existing Twilio signature verification and owner-destination verification. The event must be bound to the configured owner identity; do not accept an agent-supplied owner ID, phone number, repository, PR number, or SHA as authority.
2. Resolve a pending approval record created by RyanAI. Require a one-time approval identifier, an unexpired pending state, and an explicit owner decision of APPROVE. Reject replay, expired, already-decided, or mismatched requests.
3. The installation ID is not verified. Do not hard-code or guess one. If the owner later authorizes read-only App activation, first verify the installation ID in the GitHub App installation details, then request a short-lived installation access token using an App JWT. Never use the user's OAuth token or the separate ChatGPT GitHub connector token for this purpose.
4. Hard-bind every operation to the canonical repository. Do not accept arbitrary repository names or installation IDs from inbound messages.
5. Fetch the pull request from GitHub immediately before review submission. Require that it is open, belongs to the canonical repository, and that its current head SHA exactly equals the SHA recorded in the pending approval and explicitly confirmed by the owner.
6. Do not submit a GitHub pull-request review. An App-authored `APPROVE` is not independent human approval and must never be used to satisfy HumanGate. A human reviewer must submit their own review through GitHub under their own account. The App may only perform explicitly authorized read-only inspection.
7. If read-only inspection is later authorized, persist only the minimum audit metadata needed to record which PR/head/review evidence was inspected and when. Do not record a submitted review ID because the App does not submit reviews. Never store access tokens or private-key material in the audit record.
8. Return a truthful result to Comms. Distinguish submitted, rejected, stale-head, unavailable, and configuration-blocked outcomes. A queued or failed provider request is never reported as approved.

## Security and operational boundaries

- Fail closed on missing/malformed App ID, installation ID, private key, owner identity, pending approval, exact head SHA, or repository mismatch.
- Store the App private key only in the hosting provider's encrypted secret store after the owner explicitly authorizes credential provisioning. Never paste it into chat, source files, logs, PR descriptions, or test fixtures.
- Keep the GitHub App installation suspended until the backend implementation and tests are reviewed and the owner explicitly authorizes activation.
- No production environment changes, database migrations, deployments, paid upgrades, or live Comms messages are part of this change.
- Do not auto-merge the pull request being reviewed. A review approval is not a merge authorization.

## Implementation checklist

- [ ] Add isolated GitHub App JWT and installation-token client with bounded timeouts and strict response validation.
- [ ] Add read-only PR/head verification against the fixed repository.
- [ ] Do not implement GitHub review submission. The App identity is not a human reviewer.
- [ ] Keep Comms owner approval and GitHub human review as separate evidence. Do not translate an in-app owner decision into an App-authored GitHub review.
- [ ] Add tests for wrong repository, unverified installation, suspended/unauthorized installation, closed PR, stale SHA, GitHub API errors, and read-only inspection using mocked HTTP. Assert that no code path sends a POST to the GitHub reviews endpoint.
- [ ] Add audit/idempotency persistence using an existing schema only if its semantics fit; otherwise propose a separate migration for review, never apply it without separate approval.
- [ ] Verify CI/security results on the exact PR head and require independent human review before merge.

## Independent human review boundary

The GitHub App installation identity is not a human identity. An App-authored review is excluded from the PR Human Approval Gate even if its event is `APPROVE`. RyanAI owner consent and a GitHub human review are separate evidence: the former records an application decision; the latter must be submitted by a non-author human through GitHub under that person's own account. The PR gate is a read-only verifier and never submits reviews, merges, or deploys.

## Existing integration boundary

The current `src/server/githubAppOAuth.ts` and `src/server/routes/githubIntegration.ts` implement a user OAuth connection and read-only repository/workflow inspection. They are not the GitHub App installation-token flow and must not be repurposed by treating an OAuth user token as an App installation token. Existing Comms owner verification in `src/server/comms/authorization.ts` is the required inbound authorization boundary.
