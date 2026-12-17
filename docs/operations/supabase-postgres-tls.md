# Supabase PostgreSQL TLS trust for Netlify Functions

RyanAI's Netlify API Functions connect to Supabase PostgreSQL through the configured TLS endpoint. Use the Supabase connection URI and the required CA trust configuration for the project's current certificate chain.

## Runtime configuration

Set the database connection URI and any required CA certificate material through Netlify's protected runtime environment configuration. Do not place credentials or private certificate material in Git, browser bundles, build logs, or deployment artifacts.

## Verification

1. Confirm the configured database hostname, port, TLS mode, and database name without printing credentials.
2. Verify the CA chain against the current Supabase certificate authority.
3. Confirm API health and readiness after a controlled staging release.
4. Verify connection pooling and statement timeout behavior.
5. Keep production migration execution separate from the application deployment.

Do not disable certificate verification to bypass TLS failures. A successful TCP connection is not proof of a valid authenticated TLS session.
