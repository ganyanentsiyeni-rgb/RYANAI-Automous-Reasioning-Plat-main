
# Targets: api (production API), web (nginx frontend), migrate (one-shot Prisma deploy).
# Keep Node 24 and the root lockfile consistent across build and runtime stages.
FROM node:24-alpine AS api-deps
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN apk add --no-cache libc6-compat \
    && apk upgrade --no-cache \
    && apk add --no-cache 'libexpat>=2.10.0-r0'
COPY package.json package-lock.json ./
RUN npm ci --include=dev --legacy-peer-deps

# Build the server and prune development-only dependencies before runtime copy.
FROM api-deps AS api-builder
COPY database.yml ./database.yml
COPY tsconfig*.json ./
COPY src ./src
COPY scripts ./scripts
COPY models/catalog.json ./models/catalog.json
COPY app/routes.json ./app/routes.json
COPY prisma ./prisma
# Bundle Supabase SQL migrations alongside Prisma migrations for explicit, reviewed rollout.
# The Prisma runner below applies only prisma/migrations; Supabase SQL is not auto-executed here.
COPY supabase/migrations ./supabase/migrations
COPY stacks ./stacks
RUN npm run db:generate \
    && npm run build:server \
    && npx tsc -p tsconfig.migrate.json \
    && npm prune --omit=dev --legacy-peer-deps

# One-shot migration image is isolated from the application's development toolchain.
# Compile the migration runner in api-builder, then install only production packages
# plus the exact Prisma CLI required by the explicitly approved migration workflow.
FROM node:24-alpine AS migrate
WORKDIR /app
ENV NODE_ENV=production \
    NODE_USE_SYSTEM_CA=1 \
    NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt \
    SUPABASE_SSL_ROOT_CERT_PATH=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt \
    PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json ./
# Keep npm's content-addressed cache outside the final image and install
# only the pinned Prisma CLI, not the application's development dependency tree.
# The latter pulled node-gyp/tar into the migration image and left large cache
# archives for secret scanning to inspect.
RUN npm ci --omit=dev --legacy-peer-deps --cache=/tmp/npm-cache \
    && rm -rf /tmp/npm-cache /root/.npm
COPY prisma ./prisma
# Bundle Supabase SQL migrations for explicit, reviewed rollout; Prisma runner does not execute them.
COPY supabase/migrations ./supabase/migrations
# Install the pinned Prisma CLI in a clean temporary npm prefix. The root package marks
# Prisma as a devDependency, so adding it to the production install in /app would omit it.
# Copy only that isolated CLI dependency tree into the runtime image, then remove npm.
RUN mkdir -p /tmp/prisma-cli \
    && printf '%s\n' '{"private":true,"overrides":{"@prisma/config":{"deepmerge-ts":"8.0.2"},"effect":"3.22.1"}}' > /tmp/prisma-cli/package.json \
    && npm install --prefix /tmp/prisma-cli --no-save --package-lock=false --omit=dev --legacy-peer-deps --cache=/tmp/npm-cache prisma@6.19.3 \
    && mkdir -p /app/node_modules \
    && cp -a /tmp/prisma-cli/node_modules/. /app/node_modules/ \
    && rm -rf /tmp/prisma-cli /tmp/npm-cache /root/.npm \
    && rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx
COPY certs/supabase/prod-ca-2021.crt /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt
RUN apk add --no-cache ca-certificates postgresql-client age \
    && apk upgrade --no-cache \
    && update-ca-certificates \
    && test -s /etc/ssl/cert.pem \
    && test -s /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt
COPY --from=api-builder /app/dist/migrate ./dist/migrate
COPY scripts/verify-node-ca.sh ./scripts/verify-node-ca.sh
RUN set -eux; \
    find dist/migrate -maxdepth 5 -type f -print; \
    test -s supabase/migrations/20261108020000_studio_artifact_storage.sql; \
    test -s supabase/migrations/20261108020000_studio_artifact_storage.sql; \
    test -s dist/migrate/db/migrate.js || { echo "Missing compiled migration runner: dist/migrate/db/migrate.js" >&2; exit 1; }; \
    test -s node_modules/prisma/build/index.js || { echo "Missing isolated pinned Prisma CLI entrypoint: node_modules/prisma/build/index.js" >&2; find node_modules/prisma -maxdepth 3 -type f -name 'index.js' -print 2>/dev/null || true; exit 1; }; \
    node --check dist/migrate/db/migrate.js; \
    node node_modules/prisma/build/index.js --version; \
    sh -n scripts/verify-node-ca.sh
USER node
CMD ["sh", "-c", "exec sh scripts/verify-node-ca.sh node dist/migrate/db/migrate.js"]

# Keep the API runtime contract aligned with Dockerfile.api.
# pg_dump is required by the optional, non-blocking startup backup.
# The npm CLI is deliberately absent; runtime startup uses this image's default CMD.
FROM node:24-alpine AS api
LABEL org.opencontainers.image.description="RyanAI API runtime image"
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    NODE_USE_SYSTEM_CA=1 \
    NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt \
    SUPABASE_SSL_ROOT_CERT_PATH=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt

# Keep provider defaults aligned with Dockerfile.Environment_secrets.
# These are non-secret routing/model defaults only; credentials are injected at runtime.
ENV PRIMARY_REASONING_PROVIDER="nvidia" \
    SECONDARY_REASONING_PROVIDER="qwen" \
    LOGIC_REASONING_PROVIDER="openai" \
    NVIDIA_API_ENDPOINT="https://integrate.api.nvidia.com/v1" \
    NVIDIA_MODEL="nvidia/nemotron-3-ultra-550b-a55b" \
    QWEN_API_ENDPOINT="https://api.together.xyz/v1" \
    QWEN_MODEL="Qwen/Qwen3-235B-A22B-Instruct-2507-tput" \
    LOGIC_API_ENDPOINT="https://api.openai.com/v1" \
    LOGIC_REASONING_MODEL="gpt-4o-mini" \
    NVIDIA_API_KEY="" \
    QWEN_API_KEY="" \
    TOGETHER_API_KEY="" \
    OPENROUTER_API_KEY="" \
    DASHSCOPE_API_KEY="" \
    LOGIC_API_KEY="" \
    OPENAI_API_KEY="" \
    GIGACHAT_AUTH_KEY="" \
    RYANAI_INFERENCE_MODE="cloud" \
    OLLAMA_BASE_URL="http://host.docker.internal:11434/v1" \
    OLLAMA_URL="http://host.docker.internal:11434/v1" \
    OLLAMA_MODEL="qwen2.5:1.5b" \
    OLLAMA_AUTH_TOKEN="" \
    GIGACHAT_API_ENDPOINT="https://api.giga.chat/v1" \
    GIGACHAT_SCOPE="GIGACHAT_API_PERS" \
    GIGACHAT_MODEL="GigaChat" \
    GIGACHAT_EVAL_APPROVED="false"

COPY certs/supabase/prod-ca-2021.crt /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt
RUN apk add --no-cache ca-certificates dumb-init libstdc++ libc6-compat postgresql-client python3 'libexpat>=2.10.0-r0' \
    && apk upgrade --no-cache \
    && update-ca-certificates \
    && test -s /etc/ssl/cert.pem \
    && test -s /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt \
    && rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir -p /app/logs \
    && chown -R node:node /app
COPY --from=api-builder --chown=node:node /app/package.json ./package.json
COPY --from=api-builder --chown=node:node /app/package-lock.json ./package-lock.json
COPY --from=api-builder --chown=node:node /app/database.yml ./database.yml
COPY --from=api-builder --chown=node:node /app/node_modules ./node_modules
COPY --from=api-builder --chown=node:node /app/dist/server ./dist/server
COPY --from=api-builder --chown=node:node /app/src ./src
COPY --from=api-builder --chown=node:node /app/scripts ./scripts
COPY --from=api-builder --chown=node:node /app/dist/app ./dist/app
COPY --from=api-builder --chown=node:node /app/dist/models ./dist/models
COPY --from=api-builder --chown=node:node /app/dist/stacks ./dist/stacks
COPY --chown=node:node quant-engine ./quant-engine
COPY --chown=node:node scripts/backup-on-startup.mjs ./scripts/backup-on-startup.mjs
COPY --chown=node:node scripts/verify-node-ca.sh ./scripts/verify-node-ca.sh
# Fail the API image build if required runtime artifacts or utilities are missing.
RUN test -s dist/server/server/launcher.js \
    && test -s dist/server/server/engineering/studioWorker.js \
    && test -s scripts/backup-on-startup.mjs \
    && test -s scripts/verify-node-ca.sh \
    && node --check scripts/backup-on-startup.mjs \
    && sh -n scripts/verify-node-ca.sh \
    && pg_dump --version >/dev/null \
    && node --version
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/livez',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["sh", "-c", "exec sh scripts/verify-node-ca.sh sh -c 'node scripts/backup-on-startup.mjs; exec node dist/server/server/launcher.js'"]

# Independently runnable Studio worker target; no HTTP healthcheck is exposed.
FROM api AS studio-worker
HEALTHCHECK NONE
CMD ["node", "dist/server/server/engineering/studioWorker.js"]

# Build-time Vite configuration contains public browser values only.
FROM node:24-alpine AS web-builder
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json ./
RUN npm ci --include=dev --legacy-peer-deps
COPY tsconfig*.json ./
COPY vite.config.ts postcss.config.js tailwind.config.js index.html ./
COPY src ./src
COPY app/page.tsx app/routes.json ./app/
COPY store/useLogStore.ts ./store/useLogStore.ts
COPY models/catalog.json ./models/catalog.json
ARG VITE_APP_ENV="production"
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_PUBLISHABLE_KEY=""
ARG VITE_SUPABASE_ANON_KEY=""
ARG VITE_API_BASE_URL="/api"
ARG VITE_COMMS_BASE_URL="/api/comms"
ENV VITE_APP_ENV=$VITE_APP_ENV \
    VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_COMMS_BASE_URL=$VITE_COMMS_BASE_URL
RUN npm run build:web

# nginx serves the SPA and proxies API/WebSocket requests to the API service.
FROM nginx:alpine AS web
# Pull patched packages from the current Alpine repository before shipping nginx.
RUN apk upgrade --no-cache \
    && apk add --no-cache ca-certificates 'libexpat>=2.10.0-r0' 'libxml2>=2.13.9-r3' \
    && update-ca-certificates
ENV PORT=8080 \
    API_HOST=api \
    API_PORT=3000 \
    API_SCHEME=http
COPY --from=web-builder /app/dist /usr/share/nginx/html
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY docker-entrypoint.sh /usr/local/bin/ryanai-web-entrypoint.sh
RUN mkdir -p /etc/nginx/conf.d /var/cache/nginx /var/run /tmp \
    && chown -R nginx:nginx /etc/nginx/conf.d /var/cache/nginx /var/run /tmp \
    && sed -i 's/\r$//' /usr/local/bin/ryanai-web-entrypoint.sh \
    && chmod 0755 /usr/local/bin/ryanai-web-entrypoint.sh \
    && sh -n /usr/local/bin/ryanai-web-entrypoint.sh
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider "http://127.0.0.1:${PORT}/health" || exit 1
ENTRYPOINT ["/usr/local/bin/ryanai-web-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]

# Keep the API as the default final stage so a generic root-Dockerfile build
# cannot accidentally ship the nginx-only web image.
# Explicit Compose targets (api, web, migrate, studio-worker) remain unchanged.
FROM api AS default-api
