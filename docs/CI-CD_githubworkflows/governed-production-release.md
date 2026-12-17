# Governed RyanAI production release

The production application release target is Netlify only.

The release workflow requires:
- the exact current main SHA;
- successful required CI and security checks for that SHA;
- the explicit human confirmation PUSH DEPLOY;
- an immutable release manifest;
- a successful Netlify build and production deployment;
- passing health and readiness verification.

The API and web Dockerfiles remain CI/local Compose validation artifacts. Supabase, Neon and MongoDB remain data services. Database migration execution is a separate, explicitly gated operation and is never performed during application startup.
