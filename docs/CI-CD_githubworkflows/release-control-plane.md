# RyanAI release control plane

The release control plane governs one application deployment target: Netlify.

## Release evidence

1. **Candidate identity** — exact 40-character current-main SHA.
2. **Validation** — required CI, security, database, Docker, SBOM and provenance checks on that SHA.
3. **Authorization** — explicit human PUSH DEPLOY confirmation.
4. **Manifest** — immutable release manifest with Netlify as the sole application target.
5. **Deployment** — Netlify build and production deployment from the gated SHA.
6. **Runtime verification** — configured health and readiness endpoints must pass.
7. **Audit** — deployment and health evidence is appended to the release evidence ledger.

A workflow dispatch, queued run, build artifact, or manifest alone does not prove deployment success. No merge or deployment may bypass the exact-SHA validation and independent review requirements.
