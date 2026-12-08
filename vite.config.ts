import { defineConfig, loadEnv } from 'vite';
import { validateFrontendEnvironment } from './src/config/frontendEnv.js';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageMetadata = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

const LOOPBACK_URL_PATTERN =
  /https?:\/\/(?:localhost|[^/]*\.localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0)(?::\d+)?/g;

function traceProductionLoopbacks() {
  // The dependency rewrite is a production-build invariant. Only verbose
  // diagnostics are optional; CI workflows must not control whether the
  // development-only Supabase URL is removed from browser output.
  const traceEnabled = process.env.RYANAI_TRACE_FRONTEND_LOOPBACKS === '1';

  // @supabase/auth-js ships a development-only default URL
  // (http://localhost:9999) in its DEFAULT_OPTIONS. RyanAI always supplies
  // the real Supabase URL at client construction time, so that fallback must
  // never be emitted into a hosted browser bundle. Rewrite only that exact
  // dependency literal to an intentionally unusable sentinel; this preserves
  // explicit runtime configuration while preventing a local service endpoint
  // from being shipped as production browser code.
  const SUPABASE_AUTH_DEV_URL = 'http://localhost:9999';
  const SUPABASE_AUTH_PRODUCTION_SENTINEL = 'https://supabase.invalid';

  return {
    name: 'ryanai-trace-production-loopbacks',
    apply: 'build' as const,
    transform(code: string, id: string) {
      const isSupabaseAuthModule =
        id.includes('/node_modules/@supabase/auth-js/') ||
        id.includes('\\node_modules\\@supabase\\auth-js\\');
      const transformedCode = isSupabaseAuthModule
        ? code.replaceAll(SUPABASE_AUTH_DEV_URL, SUPABASE_AUTH_PRODUCTION_SENTINEL)
        : code;
      const matches = traceEnabled
        ? [...transformedCode.matchAll(LOOPBACK_URL_PATTERN)].map((match) => match[0])
        : [];
      if (matches.length > 0) {
        const unique = [...new Set(matches)];
        console.error(
          `[frontend-loopback-trace] source module: ${id} -> ${unique.join(', ')}`,
        );
      }
      return transformedCode === code ? null : { code: transformedCode, map: null };
    },
    // Final chunk-level safeguard: the exact development fallback is never
    // valid in the browser bundle, even if Vite changes dependency module IDs.
    renderChunk(code: string) {
      const transformedCode = code.replaceAll(
        SUPABASE_AUTH_DEV_URL,
        SUPABASE_AUTH_PRODUCTION_SENTINEL,
      );
      return transformedCode === code ? null : { code: transformedCode, map: null };
    },
    generateBundle(_options: unknown, bundle: Record<string, { type?: string; fileName?: string; code?: string }>) {
      if (!traceEnabled) return;
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk' || typeof item.code !== 'string') continue;
        const matches = [...item.code.matchAll(LOOPBACK_URL_PATTERN)].map((match) => match[0]);
        if (matches.length > 0) {
          const unique = [...new Set(matches)];
          console.error(
            `[frontend-loopback-trace] emitted chunk: ${item.fileName ?? '<unknown>'} -> ${unique.join(', ')}`,
          );
        }
      }
    },
  };
}

function normalizeApiUrl(value: string): string {
  const trimmed = value.trim();
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }

  let protocol = 'https';
  try {
    const candidate = new URL(`http://${trimmed}`);
    const hostname = candidate.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      /^127(?:\.\d{1,3}){3}$/.test(hostname)
    ) {
      protocol = 'http';
    }
  } catch {
    // Hosted hostnames default to HTTPS; malformed values fail at URL parsing.
  }
  return `${protocol}://${trimmed}`.replace(/\/+$/, '');
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  validateFrontendEnvironment({ ...env, ...process.env }, mode);
  const forbiddenClientSecrets = [
    'VITE_OPENAI_API_KEY',
    'VITE_NVIDIA_API_KEY',
    'VITE_QWEN_API_KEY',
    'VITE_TOGETHER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_MODEL_GATEWAY_API_KEY',
    'VITE_LOCAL_API_KEY',
  ];
  const exposedSecretNames = forbiddenClientSecrets.filter(
    (name) => Boolean(env[name]?.trim() || process.env[name]?.trim()),
  );
  if (exposedSecretNames.length > 0) {
    throw new Error(
      `Refusing to build with provider credentials in browser-exposed variables: ${exposedSecretNames.join(', ')}. Configure these as server-only variables without the VITE_ prefix.`,
    );
  }

  const primaryApiUrl =
    env.VITE_API_BASE_URL?.trim() ||
    process.env.VITE_API_BASE_URL?.trim();

  const legacyApiUrl =
    env.VITE_API_URL?.trim() ||
    process.env.VITE_API_URL?.trim();

  const configuredApiUrl = primaryApiUrl || legacyApiUrl;

  const frontendEnvironment =
    env.VITE_APP_ENV?.trim() || process.env.VITE_APP_ENV?.trim();
  const isHostedProductionBuild =
    frontendEnvironment === 'production' ||
    frontendEnvironment === 'staging' ||
    (mode === 'production' && process.env.VERCEL === '1');

  // Hosted production builds must not silently publish a sign-in page with no
  // Supabase client or an API URL that falls back to the frontend origin.
  if (isHostedProductionBuild) {
    const supabaseUrl =
      env.VITE_SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
    const supabaseKey =
      env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
      env.VITE_SUPABASE_ANON_KEY?.trim() ||
      process.env.VITE_SUPABASE_ANON_KEY?.trim();
    const missing = [
      !configuredApiUrl && 'VITE_API_BASE_URL',
      !supabaseUrl && 'VITE_SUPABASE_URL',
      !supabaseKey && 'VITE_SUPABASE_PUBLISHABLE_KEY (or legacy VITE_SUPABASE_ANON_KEY)',
    ].filter(Boolean);
    if (missing.length) {
      throw new Error(
        `Hosted frontend configuration is incomplete: ${missing.join(', ')}. Refusing to publish an unusable sign-in/API build.`,
      );
    }
    if (supabaseKey!.startsWith('sb_secret_')) {
      throw new Error(
        'VITE_SUPABASE_PUBLISHABLE_KEY must be a browser-safe publishable/anon key, never an sb_secret_ key.',
      );
    }

    const apiUrl = new URL(normalizeApiUrl(configuredApiUrl!));
    const authUrl = new URL(supabaseUrl!);
    if (apiUrl.protocol !== 'https:' || authUrl.protocol !== 'https:') {
      throw new Error(
        'Hosted frontend API and Supabase URLs must both use HTTPS.',
      );
    }
  }

  const targetApiUrl = configuredApiUrl
    ? normalizeApiUrl(configuredApiUrl)
    : 'http://127.0.0.1:3001';

  const targetWsUrl =
    env.VITE_WS_URL ||
    process.env.VITE_WS_URL ||
    targetApiUrl.replace(/^http/, 'ws');

  const serverPort = Number(
    env.VITE_PORT || process.env.VITE_PORT || 1420,
  );

  return {
    define: { __RYANAI_PACKAGE_VERSION__: JSON.stringify(packageMetadata.version) },
    plugins: [react(), traceProductionLoopbacks()].filter(Boolean),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    test: {
      globals: true,
      environment: 'node',
      setupFiles: ['./scripts/vitest-ci-env.setup.ts'],
      // This test needs a live database and imports ../server.js, which no longer
      // exists. It cannot pass until it is rewritten against src/server/launcher.ts.
      exclude: [
        ...configDefaults.exclude,
        'src/tests/auth.test.ts',
        // Written for node:test and run by `npm run test:stack-validator`.
        'scripts/validate-stack-manifest.test.mjs',
        // Written for node:test and run explicitly with `node --test` in CI.
        'scripts/redis-probe.test.mjs',
        // PostgreSQL dump environment contracts use node:test and run explicitly in CI.
        'scripts/pg-dump-connection.test.mjs',
        // Migration-readiness tests use node:test and run via `npm run test:migration:audit`.
        'scripts/audit-prisma-migration-readiness.test.mjs',
        // These audit and CI contract suites use node:test and run in their dedicated Node workflows.
        'scripts/audit-application-layers.test.mjs',
        'scripts/audit-deployment-readiness.test.mjs',
        'scripts/ci/require-latest-exact-sha-checks.test.mjs',
        // Uses node:test and is executed by the dedicated exact-SHA CI gate.
        'scripts/ci/fetch-check-runs.test.mjs',
        // Uses node:test and is executed by the dedicated exact-SHA CI gate.
        'scripts/ci/fetch-check-provenance.test.mjs',
        // PostgreSQL URL contracts use node:test and run via `npm run test:ci-postgres-url`.
        'scripts/ci/postgres-url.test.mjs',
      ],
      env: {
        RYAN_PATCH_VERIFIER_IMAGE:
          'ryanai/verifier@sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
    },
    server: {
      host: '0.0.0.0',
      port: serverPort,
      strictPort: true,
      watch: {
        usePolling: true,
      },
      proxy: {
        '/api': {
          target: targetApiUrl,
          changeOrigin: true,
          secure: true,
        },
        '/health': {
          target: targetApiUrl,
          changeOrigin: true,
          secure: true,
        },
        '/ws': {
          target: targetWsUrl,
          changeOrigin: true,
          ws: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: mode !== 'production',
    },
  };
});
