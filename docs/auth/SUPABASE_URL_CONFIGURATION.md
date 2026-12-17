# Supabase Auth URL Configuration — RyanAI Netlify deployment

## Hosted project

Project ref: `omqavyppdoniehseokvx`

Set **Authentication → URL Configuration → Site URL** to the canonical HTTPS origin assigned to the RyanAI Netlify site. Do not guess the site hostname; copy the production URL from the Netlify site settings after provisioning.

## Redirect URLs

Add the exact canonical production site origin and the OAuth consent route:

- `https://YOUR-CANONICAL-NETLIFY-SITE/oauth/consent`

Replace the placeholder with the actual Netlify production hostname before saving. Do not leave the placeholder in the Supabase allow-list.

Local development redirects:

- `http://localhost:1420/**`
- `http://127.0.0.1:1420/**`
- `http://localhost:3000/**`
- `http://127.0.0.1:3000/**`
- `http://localhost:5173/**`
- `http://127.0.0.1:5173/**`
- `http://localhost:9090/**`
- `http://127.0.0.1:9090/**`

The browser OAuth callback uses `window.location.origin`; it must return to the frontend origin, not an API origin. Do not add a hash suffix such as `/#/` to the OAuth redirect.

## OAuth Server relationship

The OAuth Server authorization path is `/oauth/consent`. Supabase combines the Site URL with this path. The third-party OAuth client's own callback URI is a separate setting and must be registered exactly in **Authentication → OAuth Apps**.

## Verification

After the canonical Netlify URL is known and saved:

1. Sign in with Google or GitHub from the production site.
2. Confirm the callback returns to the exact production origin.
3. Open the OAuth authorization endpoint and confirm the consent route loads.
4. Approve and deny a test authorization.
5. Confirm the OAuth client receives its exact registered callback URI.
6. Confirm no redirect lands on an API-only route.

Supabase distinguishes general Auth Redirect URLs from OAuth client redirect URIs. General Auth Redirect URLs may use wildcards; OAuth client callback URIs must be exact matches.
