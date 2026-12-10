# RyanAI PhoneLink Android companion

This Android module pairs a phone with the authenticated RyanAI account and provides a native mobile inbox.

## Pairing and trust
1. Open the authenticated RyanAI PhoneLink workspace and generate a QR code.
2. Scan it with this companion. QR decoding happens on-device; camera frames are not uploaded.
3. The browser opens the RyanAI pairing page. Sign in to the same account and explicitly approve the phone and its capability scopes.
4. The browser offers an app handoff using a two-minute, single-use exchange code.
5. The app exchanges that code for a random device bearer token. Only the SHA-256 token digest is stored by RyanAI; the token itself is encrypted locally using an Android Keystore AES-GCM key.
6. Revoking the device in RyanAI disables the token immediately.

## Mobile inbox
- The foreground companion refreshes the event inbox every 30 seconds while the inbox screen is open.
- WorkManager performs best-effort background inbox checks on Android's 15-minute minimum periodic interval.
- Native notifications require two separate approvals: the user explicitly enables PhoneLink notifications in the app, and Android notification permission is granted. Pairing never triggers the Android permission prompt automatically. Turning notifications off revokes the server-side consent and removes the `notifications.receive` capability for that device.
- The provider-neutral consent API stores only the per-device enabled state and consent timestamps. No push-provider token, API key, service-account credential or provider secret is stored in the APK or database by this increment. The API reports the provider as unconfigured; the current delivery path remains best-effort inbox polling, not real-time push.
- Events are acknowledged only after a notification can be posted or after the user acknowledges them in the app. Background delivery checks stop before posting or acknowledging events unless the server confirms notification consent.
- Device tokens are scoped to one paired device and only receive event types permitted by the device's current capabilities.

## Build
Open the `android` directory in Android Studio with JDK 17 and Android SDK 35. Set the approved RyanAI Netlify hostname using the Gradle property `phonelinkRyanaiHost` or environment variable `RYANAI_PHONE_LINK_HOST`; supply the hostname only, without scheme or path. The CI workflow reads the GitHub Actions repository variable `RYANAI_PHONE_LINK_HOST` and fails closed when it is absent.

The workflow assembles a **debug APK** and uploads it as the `ryanai-phonelink-android-debug` workflow artifact for 14 days. This is a test artifact, not a signed production release. A signed release APK/AAB, signing-secret configuration, versioning and release publication are separate release tasks.

## Privacy and limitations
- Camera permission is requested only for QR scanning. QR decoding is local.
- The app does not read SMS, call logs, contacts, clipboard, location or notification contents from other apps.
- Live RyanAI voice is a separate opt-in PhoneLink capability (`voice.live`). The user must start it from the visible companion app after granting Android microphone permission. Android runs it as a microphone foreground service with an ongoing notification and Stop action; it is not a wake-word or always-listening service.
- The service requests a short-lived single-use RyanAI voice ticket using the paired device token. The API rejects devices that have not been granted `voice.live`.
- No remote phone control or automatic message dispatch is implemented.
- File transfer, Android share-sheet intake, offline media sync, push-provider delivery, voice/camera uploads and Android App Links domain verification remain separate increments.
- Background checks are best-effort Android WorkManager jobs, not a guaranteed real-time push channel. Provider adapter selection, server-side credential storage, token registration and actual push delivery remain a later increment.
