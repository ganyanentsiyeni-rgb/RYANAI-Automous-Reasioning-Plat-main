# Netlify production web deployment

Netlify is the sole active deployment target in the governed RyanAI release path for its static web frontend. The API runtime host and persistent-workload host remain unselected. Render, Railway and Vercel deployment outcomes are historical, non-blocking provider records and are excluded from new deployment execution. The release order is Netlify only.

The production deployment is manual and exact-SHA gated. A successful CI run does not deploy anything. The operator must dispatch **Push Deploy** from `main`, supply the exact current 40-character `main` SHA, and select the exact confirmation phrase `PUSH DEPLOY`. The workflow re-runs the reusable exact-SHA CI/CD validation, checks every required CI/security producer, creates the immutable release manifest, then deploys providers in the declared order.

## Netlify configuration

Create or connect the RyanAI static site in Netlify and set these GitHub Actions values in the repository's production environment:

- `NETLIFY_SITE_ID`: the existing Netlify site ID
- `NETLIFY_HEALTH_URL`: the site's canonical HTTPS URL (used for post-deploy health verification)
- `NETLIFY_CLI_VERSION`: an explicitly pinned Netlify CLI version
- `VITE_API_BASE_URL`: the canonical HTTPS API origin
- `VITE_COMMS_BASE_URL`: the canonical HTTPS Comms origin
- `VITE_SUPABASE_URL`: the public Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the public browser publishable key

Store `NETLIFY_AUTH_TOKEN` as a GitHub Actions production-environment secret. Never place it in repository variables, source files, or the frontend build.

The workflow checks out the exact SHA from the immutable release manifest, installs the lockfile dependencies, runs `npm run build:web`, verifies `dist/index.html`, and uploads the built `dist/` directory using the pinned Netlify CLI with `--prod --no-build`. It then checks the configured HTTPS health URL and appends a Netlify release-evidence event.

## Safety and billing

- No Netlify site is created, linked, or deployed by this repository change. The API and persistent workloads remain host-pending.
- No token, site ID, domain, or public environment value is invented or committed.
- No deploy occurs on pull requests or ordinary pushes.
- Netlify's Free plan remains the intended no-subscription target; monitor its monthly credit allowance and pause behavior. No paid upgrade or auto-recharge is authorized.
- Legacy Render, Railway and Vercel resources are left untouched. Their workflows are archived; no deployment, repair, migration or secret sync is triggered.
