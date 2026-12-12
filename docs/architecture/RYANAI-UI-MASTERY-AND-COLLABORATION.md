# RyanAI UI Mastery and Real-Time Collaboration

**Status:** Foundational UI-awareness increment; end-to-end agent reasoning integration remains pending verification.

## Goal

Give Darkside Copilot and PA Agent a common, live understanding of the active RyanAI interface while preserving their distinct roles. The Web, Tauri Desktop and Android WebView surfaces must be identified separately; route names alone are not proof that their controls behave identically.

## Implemented in this increment

- The application publishes the active route, route label, route path, platform and responsive viewport.
- A read-only DOM observer inventories accessible buttons, links, tabs, forms and input controls.
- Click, change and submit observations record only control labels and interaction types. Field values, typed text, credentials and message contents are not collected.
- Control inventory refreshes when the rendered interface changes.
- Darkside Copilot and PA Agent display the same shared UI context.
- A bounded in-process collaboration event contract is available for Copilot, PA Agent and Observer events, including observation, reasoning, handoff, action, verification and blocker phases.
- The UI explicitly reports when no verified agent reasoning events have arrived; it does not fabricate collaboration.

## Responsibility boundaries

- **Darkside Copilot:** platform-wide context, cross-workspace reasoning, mission coordination and recommendations.
- **PA Agent:** current-screen task interpretation, module selection, permitted execution and result reporting.
- **Observer:** independent verification of event sequence, task progress, evidence and completion.
- **Shared UI awareness:** publishes interface facts and interaction metadata; it is not an authorization service and cannot execute controls.

## Safety and privacy

- The observer is read-only. It does not click, type, submit, upload, navigate or dispatch messages.
- It never reads input values, selected values, message bodies, credentials or page text outside accessible control labels.
- Only same-origin link destinations are retained; query strings are removed.
- Consequential actions still require server-side authorization and any required human approval immediately before execution.
- A UI label is not proof that an action succeeded. Success must come from verified application state or a trusted receipt.

## Platform coverage

- Web: route and responsive viewport are published.
- Desktop: Tauri runtime is identified.
- Android: Android WebView user-agent markers are recognized. Native shell events and device-specific controls still require explicit bridge instrumentation and physical APK tests.
- Shared route inventory does not imply identical controls across platforms.

## Remaining integration gates

1. Feed this context into PA task-planning and persisted AgentRun context with per-user/session isolation and bounded payloads. The normal three-brain streaming reasoning request now receives the bounded, untrusted UI snapshot.
2. Emit collaboration events from real model handoffs, PA task lifecycle transitions and independent Observer checks. Never synthesize a reasoning event from a UI render or heartbeat.
3. Add an authenticated server event stream for cross-route, cross-tab and cross-device collaboration; this browser event bus is same-document only.
4. Instrument native Tauri and Android shell controls through narrow, typed bridges.
5. Add route-by-route component and interaction inventories, role/access tests, responsive browser tests and physical APK/Desktop acceptance tests.
6. Verify each actionable control against its server-side capability and approval policy; keep unsupported actions read-only.

## Acceptance criteria

- Changing routes updates the shared context without a page reload.
- Copilot and PA Agent display the same active route and control inventory.
- UI interaction events contain no form values or user-entered content.
- Agent collaboration appears only when backed by an actual event and evidence reference where applicable.
- Observer can report missing/stale events and independently verify completion.
- Web, Desktop and Android differences are tested on their actual runtimes.

## Current runtime boundary

The authenticated Command Center streaming path now attaches the bounded UI snapshot to the three-brain reasoning request. The server validates the route/platform/control contract and passes it into the durable reasoning objective as untrusted descriptive metadata. The PA delegation task planner has not yet been wired to consume this snapshot; the shared UI panel and observation feed do not by themselves make that planner context-aware.
