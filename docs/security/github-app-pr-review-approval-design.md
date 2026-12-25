# RyanAI Comms — GitHub App PR inspection design

## Status and decision

Preparation only. The GitHub App remains suspended. This document does not enable the App, create credentials, change runtime configuration, submit a GitHub review, merge, or deploy anything.

The App is **not a human reviewer**. It must never submit an `APPROVE` review or otherwise impersonate an independent human. The PR HumanGate workflow is a read-only verifier: a qualifying review must be submitted by a non-author human through GitHub under that person's own account.

## Canonical target

- Repository: `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`
- GitHub App: `RyanAI Comms GitHub Approvals`
- App ID: `5864885`
- Installation ID: unverified; do not hard-code or guess an installation ID.
- Expected installation permissions, if later activated: repository Metadata (read) and Pull requests (read) only.
- Repository selection: only the canonical repository.
- Installation state at last recorded check: suspended by the owner.

## Read-only inspection boundary

If the owner separately authorizes activation, the App may be used only for read-only inspection of the canonical repository's PR metadata, current head SHA, review history, and review threads.

1. Verify the App installation ID from the GitHub App installation details. Do not reuse an unverified ID from an earlier draft or assume that an App ID is an installation ID.
2. Authenticate with an App JWT and request a short-lived installation token limited to the read-only permissions above. Never use the user's OAuth token or the separate ChatGPT GitHub connector token for this purpose.
3. Hard-bind every operation to the canonical repository. Do not accept arbitrary repository names or installation IDs from inbound messages.
4. Fetch the PR and review evidence from GitHub. Treat missing, stale, incomplete, paginated, or malformed evidence as unavailable; fail closed.
5. Re-read the PR head after collecting evidence. If the head changed during inspection, discard the result and retry only from a fresh event.
6. Return a factual inspection result only. Do not post reviews, approve, request changes, merge, or deploy.

## Human approval is not an App action

- An in-app RyanAI owner decision is an application authorization record. It is not a GitHub PR review.
- A GitHub App installation identity is not a human identity. An App-authored review is excluded from the PR HumanGate even if GitHub labels it `APPROVED`.
- A qualifying GitHub review must be submitted by a non-author human using that person's own GitHub account and must be bound to the exact current PR head SHA.
- The PR HumanGate workflow independently checks the latest non-author human decision, exact-head binding, and review-thread resolution. It fails closed on missing or unverifiable evidence.
- The GitHub PR merge gate is separate from RyanAI's in-app Human Review / Human Approval flow through PA Agent and Comms. Neither system substitutes for the other.

## Security and operational boundaries

- Fail closed on missing/malformed App ID, unverified installation ID, private key, token, repository identity, PR metadata, or review evidence.
- Store App private-key material only in an encrypted secret store after separate owner authorization. Never paste it into chat, source files, logs, PR descriptions, or test fixtures.
- Keep the App suspended until the read-only implementation and tests are independently reviewed and the owner explicitly authorizes activation.
- No production environment changes, database migrations, production DB writes, Comms dispatch, paid upgrades, or live messages are part of this design.
- No GitHub review-submission endpoint or write permission is permitted.

## Implementation checklist, only if separately authorized

- [ ] Verify the installation ID in GitHub App installation details.
- [ ] Implement an isolated read-only App JWT and installation-token client with bounded timeouts and strict response validation.
- [ ] Add read-only PR/head/review/thread inspection against the fixed repository.
- [ ] Add tests for wrong repository, unverified installation, suspended/unauthorized installation, closed PR, stale SHA, pagination errors, malformed responses, and GitHub API failures.
- [ ] Assert in tests that no code path sends a POST to the GitHub reviews endpoint.
- [ ] Independently review exact-head CI/security evidence before any owner-authorized activation.

## Existing integration boundary

The current `src/server/githubAppOAuth.ts` and `src/server/routes/githubIntegration.ts` implement a user OAuth connection and read-only repository/workflow inspection. They are not the GitHub App installation-token flow and must not be repurposed by treating a user OAuth token as an App installation token. Existing Comms owner verification in `src/server/comms/authorization.ts` remains the inbound authorization boundary for in-app actions; it does not authorize the App to create GitHub reviews.
