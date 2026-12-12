# RyanAI Comms acceptance gates

## Purpose and scope

This document defines the evidence required before the RyanAI Self-Patch subsystem may report Comms as functional. RyanAI only. Gen-X and Jarvis are excluded from this subsystem. This is an acceptance contract, not a declaration that any provider is configured or that a message was delivered.

## Current code findings (repository inspection)

- The Comms plugin contains Twilio-backed WhatsApp, SMS and voice dispatch paths.
- Outbound Twilio dispatch requires a configured HTTPS status callback URL and requires it to match the URL used for webhook signature verification. If this check fails, the handler returns before sending a provider request.
- The Twilio status webhook updates the durable communication history and the approval's provider status. A successful API response or provider acceptance is not proof of final delivery.
- The Comms authorization module now uses a RyanAI-owned, deny-by-default policy contract. New requests remain pending until an authenticated owner explicitly approves or rejects them; dispatch additionally requires a verified destination, exact payload digest, unexpired approval, and an atomic one-time database claim. The Comms authorization module does not import or invoke Gen-X or Jarvis.
- The RyanAI event receiver validates HMAC-authenticated, versioned event envelopes and publishes sanitized metadata through the RyanAI-only PA event bridge. The launcher observer only emits/logs those events; this is observation, not a tool capability or execution path. The launcher's separate Gen-X use for reasoning-provider authorization is outside the Comms authorization module and remains unchanged.
- Outbound email now uses the Resend API with a provider idempotency key and a server-reserved dispatch record. The same signed Resend webhook endpoint handles inbound email and outbound delivery events.
- Resend delivery events are appended as immutable Comms receipts; API acceptance alone remains `accepted_by_provider`, never `delivered`. The code path is not production-verified until a signed live callback is reconciled against the exact deployment SHA.

## Acceptance matrix

| Channel | Current implementation evidence | Required proof before marked functional |
| --- | --- | --- |
| WhatsApp | Twilio dispatch path; HTTPS status callback required | Verified owner destination; separately authorized test; signed callback; provider message ID; final delivered/read or terminal failure status recorded |
| SMS | Twilio dispatch path; HTTPS status callback required | Verified owner destination; separately authorized test; signed callback; provider message ID; final delivered or terminal failure status recorded |
| Voice | Twilio call path; callback and voice action URL configuration required | Verified owner phone; separately authorized test call; signed status callback; call lifecycle and terminal status recorded |
| Email | Resend API dispatch with idempotency key; signed `email.sent`, `email.delivered`, `email.bounced`, `email.failed` and related webhook events map to durable receipts | Verify sender domain and owner destination; separately authorize one test; prove signed callbacks, provider ID binding, delivery/bounce/failure state and persistent history; do not infer delivery from API acceptance |

## RyanAI-only PA bridge and authorization requirements

1. The RyanAI-owned, versioned event contract is implemented for audit findings and Comms delivery receipts; keep schema validation strict and reject unknown fields.
2. The internal event receiver authenticates HMAC transport and validates schema, repository identity, commit SHA and event identity before publishing to the PA bridge.
3. The PA bridge remains observation-only: it may emit sanitized event metadata but cannot dispatch tools, trigger patches, mutate policy or execute communications.
4. The Comms authorization contract is now RyanAI-owned and deny-by-default. Preserve explicit owner decisions, verified destinations, exact payload binding, expiry and atomic one-time claims; never substitute permissive allow logic.
5. Continue to persist delivery attempts and receipts with idempotency, correlation IDs, timestamps and terminal states.
6. Treat missing callbacks, timeouts and ambiguous provider outcomes as unknown—not delivered.
7. Keep all provider credentials outside reports and logs; inventory variable names/configuration presence only.

## Required end-to-end evidence

For each configured environment (development, preview/staging, production only if already configured), record:

- Environment identifier and provider service/project identity.
- Presence-only configuration inventory; never copy secret values.
- Health/readiness and webhook reachability checks.
- Owner destination verification result without exposing the destination.
- Explicit test authorization reference and timestamp.
- Provider request/correlation ID, redacted.
- Authenticated callback verification result.
- Durable history record and final provider status.
- Negative tests: missing credentials, invalid signature, unverified destination, expired approval, duplicate idempotency key, callback timeout, provider rejection and unsupported email delivery.
- Exact source commit SHA, test run IDs and artifact references.

No test should send a live WhatsApp, SMS, voice call or email unless the owner separately authorizes that specific test and the destination is verified. Do not send test messages as part of CI.

## Status vocabulary

Use only these distinct states: `not_configured`, `blocked_by_policy_boundary`, `blocked_by_provider`, `queued`, `accepted_by_provider`, `delivered`, `failed`, `unknown`, `not_tested`.

Only an authenticated provider callback mapped to a durable record may establish `delivered`. `accepted_by_provider`, a configured environment variable, a healthy route, or a successful HTTP response must never be promoted to `delivered`.

## Safety boundary

This acceptance work does not authorize production deployments, database migrations, secret changes, paid upgrades, automatic merges, or live communications. Keep changes in a reviewable branch/PR. No Gen-X or Jarvis code may be imported, invoked, configured, or modified by the RyanAI Self-Patch subsystem.
