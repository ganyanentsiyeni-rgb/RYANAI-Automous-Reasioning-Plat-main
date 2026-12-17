# RyanAI PhoneLink

PhoneLink is the first-party, account-authenticated device bridge between Android and RyanAI.

## Current vertical slice
- Authenticated device inventory, short-lived single-use pairing codes, same-account pairing claim, capability scopes and device revocation.
- The server stores only SHA-256 pairing-code digests. Codes expire after five minutes and are consumed atomically.
- The web workspace exposes locally generated QR pairing links, trusted-device controls, per-device capability scopes and a polling Comms event inbox.
- Browser pairing requires the user's existing Supabase-authenticated RyanAI session. The approved phone exchanges a two-minute one-time code for a revocable device token; RyanAI stores only the token digest and Android encrypts the token with an Android Keystore AES-GCM key.

## Security boundaries
- Pairing requires the phone to authenticate to the same RyanAI account as the dashboard that created the pairing code.
- A pairing code is single-use, expires after five minutes, and is never a permanent bearer credential.
- Revocation marks a device unusable in the registry and immediately invalidates its bearer token.
- Capabilities are opt-in scopes; the server filters unknown scope names.
- No background SMS/call/notification/clipboard/location surveillance or remote phone control.
- Outbound SMS, WhatsApp, email and voice dispatch remain governed by RyanAI Comms' existing human-review checkpoint.
- No third-party QR rendering service is used; QR generation and scanning are local.

## Migration
The SQL migration is intentionally included but not applied. Production database migration requires separate approval.

Until `202611080001_phonelink_device_registry.sql` is applied to the database the API actually uses, the workspace shows a 503 "PhoneLink storage is not ready" message when generating a QR code or claiming a pairing, rather than a generic server error.

## QR pairing troubleshooting
The QR payload is generated locally in `src/lib/phoneLinkQr.ts`. A canonical pairing URL has been independently decoded back to its exact text (OpenCV `QRCodeDetector`, 34 of 34 randomized payloads, including the 106-byte limit), so a failing QR is almost never the encoder. Check in this order:

1. **"PhoneLink storage is not ready"** on *Generate pairing QR*: the PhoneLink migration is not applied to the API's database. Apply the reviewed migration with approval, then retry.
2. **"This QR was made for `<host>`, but this PhoneLink companion only trusts `<host>`"** on the phone: the companion APK was built for a different RyanAI deployment. The trusted host is `phonelinkRyanaiHost` (Gradle property). The Android build is pinned to the Netlify production hostname: set the repository variable `RYANAI_PHONE_LINK_HOST` to the approved Netlify production hostname, or pass the Gradle property `phonelinkRyanaiHost` when building locally. The host is pinned at build time and must be a hostname only. Either generate the QR from that deployment or rebuild the companion for the deployment that issued the QR. Host pinning is intentionally strict: a QR must not send the phone to an arbitrary site.
3. **"This QR code is not a valid RyanAI PhoneLink pairing link"**: the scan was not a PhoneLink pairing URL (wrong fragment or no `code` parameter). Regenerate the code; codes expire after five minutes.

## Remaining native integration
- Android companion package and deep-link registration beyond the pairing scanner.
- Native QR camera scanner and locally generated QR rendering.
- Android Keystore-backed device-bound credential exchange.
- Android share-sheet target, scoped media/document pickers and push-notification provider. Foreground inbox polling runs while the app is open; WorkManager provides best-effort 15-minute background checks, not guaranteed real-time push.
- End-to-end tests on a physical Android device.
