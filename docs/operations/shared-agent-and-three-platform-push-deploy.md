# Shared PA, Darkside Copilot, Comms, and Netlify-only release contract

**Status:** implementation contract; no deployment is authorized by this document alone.

## Shared agent control plane

PA Agent, Darkside Copilot, and the Admin Console use the same PA delegation component and capability vocabulary. The UI is a shared operator surface, not an authorization boundary. Every operation remains owner-scoped and is checked by the server and Gen-X at proposal and execution time.

The shared surface includes internal Comms task creation. A PA-to-Comms handoff creates a durable child task directly from the PA objective; it does not require an existing Comms conversation. The task is idempotent, linked to its parent delegation, and internal-only. It does not send WhatsApp, SMS, voice, or email and cannot claim provider delivery.

## Push Deploy contract

The only active application-hosting release path is the manually dispatched
**Push Deploy - Netlify** workflow. It requires the exact current `main` SHA
and the explicit `PUSH DEPLOY` input. Before Netlify deployment, it:

1. Runs reusable CI/CD validation against that exact SHA.
2. Confirms the requested SHA is still the current `main` commit.
3. Requires every named CI and security check to complete successfully on
   that SHA. Missing, queued, skipped, cancelled, neutral, stale, or failed
   checks block release.
4. Builds and deploys the exact gated SHA to Netlify, then verifies the
   configured health and readiness endpoints.

Render, Railway, and Vercel are excluded from all active RyanAI deployment,
repair, retry, secret-sync, migration, and fallback operations. Their workflow
files and results are retained only as historical audit evidence. Docker
image builds remain independent CI validation; they do not publish to those
providers or substitute for Netlify deployment evidence.

The Netlify workflow reads credentials and runtime configuration from
protected GitHub secrets and variables. It does not create, expose, or rotate
credentials. Missing Netlify credentials, site identity, health URL, or
required runtime configuration blocks the Netlify deployment and remains
visible in the workflow result.

## Future Comms message-trigger contract

A future Comms trigger may route messages tagged with `@RyanAI`, `@PA Agents`, `@Comms`, `@Security`, `@updates`, and `@self-patches` into the release coordinator. These tags are routing metadata, not permissions. The message must also contain the explicit `PUSH DEPLOY` command and resolve to an exact current-main SHA. The release gate above remains mandatory.
## Current implementation boundary

The current Push Deploy path is the fixed GitHub `workflow_dispatch` Netlify release workflow. PA may be governed to dispatch it only through the owner-scoped GitHub connection and Gen-X policy path. The workflow itself remains the final release gate for exact-SHA CI/security evidence, Netlify deployment, and health/readiness verification.

The tagged Comms trigger described below is **not** implemented merely by documenting the tags. Until its authenticated event adapter exists and is verified, a tagged message must not be treated as a deployment command. The durable Comms child task can report a release request/result without becoming an outbound provider sender.



A future Comms trigger may route messages tagged with \`@RyanAI\`, \`@PA Agents\`, \`@Comms\`, \`@Security\`, \`@updates\`, and \`@self-patches\` into the release coordinator. These tags are routing metadata, not permissions. The message must also contain the explicit \`PUSH DEPLOY\` command and resolve to an exact current-main SHA. The release gate above remains mandatory.

The Comms event handler must be authenticated, owner-scoped, idempotent by provider/message ID, and append an audit record linking the source message, PA task, exact commit SHA, workflow run, and Netlify deployment evidence. Duplicate webhook deliveries must not dispatch a second release. No outbound message is considered sent without a provider receipt. This event-trigger adapter is a separate implementation step; the current workflow_dispatch release path does not yet subscribe to tagged Comms conversations.

## Boundaries

- No automatic deployment merely because CI completed; the explicit Push Deploy command is required.
- No agent may bypass Gen-X, grant itself capabilities, approve its own privileged action, merge code, or mutate secrets.
- No production database migration is included in Push Deploy.
- No deployment result is inferred from a build, dispatch acceptance, or historical provider outcome.
- Netlify deployment identity and runtime health are reported separately.
