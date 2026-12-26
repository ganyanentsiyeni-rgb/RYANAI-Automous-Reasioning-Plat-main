# RyanAI Plugin Provider Write Capabilities

**Status:** implementation added to the existing plugin-settings feature branch. This is a source-level implementation report, not evidence of live provider connectivity or a production release.

## Provider capability matrix

| Provider | OAuth / authorization contract | Implemented write capability | Payload limits and current boundaries |
|---|---|---|---|
| Google Calendar | Google OAuth; `calendar.events` | `events.write`: create/update events | Summary, description, location, start/end and time zone. Event update requires an event ID. |
| Microsoft 365 Calendar | Microsoft OAuth; `User.Read`, `Calendars.ReadWrite` | `events.write`: create/update events | Same bounded event fields; event update requires an event ID. |
| Gmail | Google OAuth; `gmail.readonly`, `gmail.compose` | `messages.draft`, `messages.send` | Plain-text message payloads with recipient, subject and body; send is a separate approved action. |
| GitHub | GitHub OAuth; `public_repo`; expiring user tokens and refresh-token rotation required | `pull_requests.write`: update existing PR title/body | Restricted to the canonical RyanAI repository and `main` base for creation. New PR creation is blocked by the current repository instruction in both UI and API. No PR has been created by this implementation. |
| Slack | Slack OAuth v2; bot scope `chat:write`; PKCE and token rotation required | `messages.post` | Text-only post to an owner-authorized channel/conversation ID. The bot must be a member of the target conversation. |
| Notion | Notion public integration OAuth; page content read/write capabilities must be enabled in the Notion integration configuration | `pages.write`: create page, update title, append a text paragraph | Creates beneath a parent page. Updates perform one operation at a time: title update or text-block append. The internal `pages.read` / `pages.write` values are RyanAI capability contracts, not OAuth scope parameters. Notion's access token may have no expiry timestamp; that exception is explicit and provider-specific. |
| Asana | Asana OAuth; `tasks:read`, `tasks:write`, `projects:read` | `tasks.write`: create/update tasks | Create requires project GID and name. Update supports name, notes, due date, assignee and completion state. |
| Linear | Linear OAuth; `read,write` | `issues.write`: create/update issues | Create requires team UUID and title. Update supports title, description, assignee, priority and workflow state. |

All mutating capabilities are declared as approval-required in the plugin manifest. The server registry exposes them as adapter-ready only when the adapter is actually registered.

## Governed write lifecycle

1. The owner connects the provider through `POST /api/plugins/:provider/connect`; the OAuth callback stores owner-bound encrypted credentials.
2. The owner enables the provider preference in Settings. A preference is not an OAuth grant or execution permission.
3. The Settings write panel builds an exact payload and computes its canonical SHA-256 hash.
4. The panel creates a `plugin.execute` HumanGate binding containing exactly the provider ID, capability ID, owner connection UUID and payload hash.
5. An independent reviewer must accept the review. The owner must then make the separate approval decision in **Communications Center → HumanGate Desk**.
6. The owner returns to the plugin panel, refreshes or recovers the matching approval, and explicitly selects **Execute approved action**.
7. The API revalidates the payload before approval consumption, checks the owner-bound connection and provider preference, evaluates Gen-X, verifies/consumes the exact HumanGate approval, resolves the encrypted credential server-side and dispatches the adapter.
8. The consumed HumanGate is finalized as `completed` or `failed`. A failed or uncertain outcome is not silently retried or treated as success.

No provider write is dispatched when a preference is merely enabled, when an OAuth connection is absent, when the payload hash differs, or when the HumanGate has not reached `approved`.

### GitHub PR safeguard

The GitHub adapter contains create and update implementations so the provider contract is complete. However, the current user instruction pauses opening new PRs. The Settings panel rejects `operation: create`, and `POST /api/plugins/execute` returns HTTP 409 for that operation. Existing PR updates remain subject to the full HumanGate lifecycle. This safeguard must not be removed without an explicit instruction.

## API and implementation map

- `src/server/plugins/providerAuthorizationRoutes.ts` — OAuth connect/callback/refresh/disconnect for the supported provider set; provider-specific token types, PKCE, scope separators, token request formats and revocation behavior.
- `src/server/plugins/providerCredentialVault.ts` — owner/provider/connection-bound credential resolution, scope checks, expiry checks and server-side decryption. Null access-token expiry is accepted only for Notion's documented non-expiring token contract.
- `src/server/plugins/providerReadAdapters.ts` — read adapters and write adapters for Calendar, Gmail, GitHub, Slack, Notion, Asana and Linear; strict payload validation and provider-specific API calls.
- `src/server/plugins/executionRoutes.ts` — generic execution endpoint, provider/capability matching, preflight validation, GitHub PR-creation block, Gen-X checks and HumanGate terminal outcome handling.
- `src/server/plugins/pluginHumanGate.ts` — exact provider/capability/connection/payload binding and one-time approval consumption.
- `src/server/plugins/providerHealth.ts` and `providerHealthRoutes.ts` — authenticated provider-specific health probes for all implemented providers.
- `src/server/plugins/providerCapabilityState.ts` — separates adapter registration, OAuth state, live health and execution readiness.
- `src/components/PluginIntegrationsSettings.tsx` — OAuth connection entry points, provider descriptions and read-only Calendar/Gmail discovery panels.
- `src/components/PluginWriteActionPanel.tsx` — generic write-action panel: payload editor, independent reviewer assignment, approval recovery/status refresh and explicit execution.
- `src/components/PluginWriteActionPanel.test.tsx` — UI regression coverage for payload-bound approval, explicit execution and the GitHub PR-creation pause.

## OAuth environment configuration

The following names are documented in `.env.example` and `.env.production.example`. Configure actual values only in the approved deployment secret/configuration store; do not commit credentials.

- Shared: `RYANAI_PLUGIN_TOKEN_ENCRYPTION_KEY`
- Google Calendar: `RYANAI_PLUGIN_GOOGLE_CALENDAR_CLIENT_ID`, `RYANAI_PLUGIN_GOOGLE_CALENDAR_CLIENT_SECRET`, `RYANAI_PLUGIN_GOOGLE_CALENDAR_REDIRECT_URI`
- Microsoft Calendar: `RYANAI_PLUGIN_MICROSOFT_365_CLIENT_ID`, `RYANAI_PLUGIN_MICROSOFT_365_CLIENT_SECRET`, `RYANAI_PLUGIN_MICROSOFT_365_REDIRECT_URI`
- Gmail: `RYANAI_PLUGIN_GMAIL_CLIENT_ID`, `RYANAI_PLUGIN_GMAIL_CLIENT_SECRET`, `RYANAI_PLUGIN_GMAIL_REDIRECT_URI`
- GitHub: `RYANAI_PLUGIN_GITHUB_CLIENT_ID`, `RYANAI_PLUGIN_GITHUB_CLIENT_SECRET`, `RYANAI_PLUGIN_GITHUB_REDIRECT_URI`
- Slack: `RYANAI_PLUGIN_SLACK_CLIENT_ID`, `RYANAI_PLUGIN_SLACK_CLIENT_SECRET`, `RYANAI_PLUGIN_SLACK_REDIRECT_URI`
- Notion: `RYANAI_PLUGIN_NOTION_CLIENT_ID`, `RYANAI_PLUGIN_NOTION_CLIENT_SECRET`, `RYANAI_PLUGIN_NOTION_REDIRECT_URI`
- Asana: `RYANAI_PLUGIN_ASANA_CLIENT_ID`, `RYANAI_PLUGIN_ASANA_CLIENT_SECRET`, `RYANAI_PLUGIN_ASANA_REDIRECT_URI`
- Linear: `RYANAI_PLUGIN_LINEAR_CLIENT_ID`, `RYANAI_PLUGIN_LINEAR_CLIENT_SECRET`, `RYANAI_PLUGIN_LINEAR_REDIRECT_URI`

The token encryption key is 32 bytes represented as 64 hexadecimal characters. GitHub must be configured for expiring user tokens. Slack must have PKCE and token rotation enabled. Notion page content capabilities and the relevant Asana/Linear scopes must be enabled in their provider app configurations.

## Validation and evidence boundaries

The branch adds mocked/unit coverage for provider OAuth, token vault scope/ownership, payload validation, provider adapter requests, health probes, Gen-X decisions, HumanGate routing and the write-action UI. These tests do not contact real provider accounts.

A provider is not live-connected merely because its adapter is registered. Live readiness requires: provider OAuth configuration, a successful owner callback, a valid owner-bound connection, a successful authenticated provider health probe and green exact-SHA CI.

No live provider secrets were added, no production database was written, no deployment was triggered, and no new PR was opened by this implementation. The existing PR/branch must still pass exact-SHA CI and independent human review before merge or release.
