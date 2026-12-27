# Immutable, local-only image used by the real Docker patch-verifier integration tests.
# It contains only the repository's locked dependency tree; no source, .env files,
# provider credentials, Docker socket, or runtime network access are included.
FROM node:24-bookworm-slim AS dependencies
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/patch-deps
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

FROM node:24-bookworm-slim AS verifier
WORKDIR /opt/patch-deps
COPY --from=dependencies --chown=65534:65534 /opt/patch-deps/package.json ./package.json
COPY --from=dependencies --chown=65534:65534 /opt/patch-deps/package-lock.json ./package-lock.json
COPY --from=dependencies --chown=65534:65534 /opt/patch-deps/node_modules ./node_modules
USER 65534:65534
