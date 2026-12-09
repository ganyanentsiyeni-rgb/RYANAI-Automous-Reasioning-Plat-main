# RyanAI Docker service topology

## Canonical image boundaries

- `Dockerfile.api`: Fastify API, Comms and Studio Worker targets. Its existing `mcp-server` target remains as a compatibility target for older consumers.
- `Dockerfile.web`: Nginx-hosted Vite frontend.
- `Dockerfile.mcp`: dedicated MCP HTTP service image, built from the same repository revision and canonical tool registry as the API.
- `Dockerfile.database`: local PostgreSQL, audiobook PostgreSQL, MongoDB, MCPJungle, Caddy proxy and MCPJungle database targets. It does not replace hosted Supabase, Neon or MongoDB services.

## Local Compose communication

The API, web, MCP server and local data services join the private `ryanai-net` bridge network. Containers use Compose service DNS, not host loopback addresses:

- API to MCP health: `http://mcp-server:8765/health`.
- MCP to API readiness: `http://api:3000/readyz`.
- MCP to API base URL: `http://api:3000`.
- Web reverse proxy to API: `api:3000` over the private network.

The MCP container waits for API health before starting. The API waits for its configured local database and Redis dependencies. Web waits for API health. Optional MCP gateway and worker services remain profile-controlled.

## CI contract

The Docker workflow builds the API, web, dedicated MCP and every declared database image target from the same checked-out commit. The MCP matrix uses `Dockerfile.mcp`; database targets continue to use `Dockerfile.database`. Builds are validation-only unless the separately gated image-publish workflow is explicitly authorized.

## Data and deployment safety

This Compose topology is a local and CI container stack, not a hosted container deployment. Its named volumes are local and must never be pointed at hosted U2EB, staging or production data. No hosted schema migration or database write is part of image construction. Netlify is the sole application hosting target. The Vite frontend is published statically and the canonical Fastify API is being adapted to Netlify Server; workers, MCP gateway, Redis-dependent features and scheduled workloads must be converted to Netlify-native runtimes before the complete topology is declared ready. Netlify does not execute these Docker images as Compose services.
This Compose topology is a local and CI container stack, not a hosted container deployment. Its named volumes are local and must never be pointed at hosted U2EB, staging or production data. No hosted schema migration or database write is part of image construction. Netlify is the sole application hosting target. The Vite frontend is published statically and the canonical Fastify API is adapted to Netlify Server; workers, MCP gateway, Redis-dependent features and scheduled workloads must be converted to Netlify-native runtimes before the complete topology is declared ready. Netlify does not execute these Docker images as Compose services.
